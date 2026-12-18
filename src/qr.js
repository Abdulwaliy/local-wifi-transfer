/**
 * Compact, zero-dependency QR Code generator (ISO/IEC 18004).
 * Supports Byte mode, Error Correction Level L, Versions 1–6 (up to 134 bytes).
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Version specs for Error Correction Level L (Versions 1-6)
const VERSION_SPECS = [
  null,
  { version: 1, size: 21, dataBytes: 19, ecPerBlock: 7, blocks: 1, align: [] },
  { version: 2, size: 25, dataBytes: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, dataBytes: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, dataBytes: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { version: 5, size: 37, dataBytes: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { version: 6, size: 41, dataBytes: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] },
];

function selectVersion(byteLen) {
  // 4-bit mode + 8-bit length + byteLen*8 + 4-bit terminator <= dataBytes*8
  const neededBytes = Math.ceil((12 + byteLen * 8) / 8);
  for (let v = 1; v < VERSION_SPECS.length; v++) {
    if (neededBytes <= VERSION_SPECS[v].dataBytes) {
      return VERSION_SPECS[v];
    }
  }
  throw new Error(`QR payload too long (${byteLen} bytes; max 134 bytes)`);
}

function buildDataCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8); // Char count (8 bits for V1-V9)
  for (const b of bytes) pushBits(b, 8);

  const maxBits = spec.dataBytes * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);

  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }

  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < spec.dataBytes) {
    codewords.push(pads[padIdx % 2]);
    padIdx++;
  }

  // Split into blocks and interleave
  const blockDataLen = Math.floor(spec.dataBytes / spec.blocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = Uint8Array.from(codewords.slice(b * blockDataLen, (b + 1) * blockDataLen));
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, spec.ecPerBlock));
  }

  const finalBytes = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) finalBytes.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) finalBytes.push(ecBlocks[b][i]);
  }
  return finalBytes;
}

function createMatrix(size) {
  const modules = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));
  return { size, modules, reserved };
}

function setModule(mat, r, c, val, isReserved = true) {
  mat.modules[r][c] = Boolean(val);
  if (isReserved) mat.reserved[r][c] = true;
}

function placeFinder(mat, top, left) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = top + r;
      const cc = left + c;
      if (rr < 0 || rr >= mat.size || cc < 0 || cc >= mat.size) continue;
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
      const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      setModule(mat, rr, cc, inOuter && (onBorder || inInner), true);
    }
  }
}

function placeAlignment(mat, centerR, centerC) {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const onBorder = Math.abs(r) === 2 || Math.abs(c) === 2;
      const isCenter = r === 0 && c === 0;
      setModule(mat, centerR + r, centerC + c, onBorder || isCenter, true);
    }
  }
}

function placeFunctionPatterns(mat, spec) {
  const s = mat.size;
  placeFinder(mat, 0, 0);
  placeFinder(mat, 0, s - 7);
  placeFinder(mat, s - 7, 0);

  // Timing patterns
  for (let i = 8; i < s - 8; i++) {
    const val = i % 2 === 0;
    if (!mat.reserved[6][i]) setModule(mat, 6, i, val, true);
    if (!mat.reserved[i][6]) setModule(mat, i, 6, val, true);
  }

  // Alignment patterns
  const pts = spec.align;
  for (const r of pts) {
    for (const c of pts) {
      if (mat.reserved[r][c]) continue;
      placeAlignment(mat, r, c);
    }
  }

  // Dark module
  setModule(mat, 4 * spec.version + 9, 8, true, true);

  // Reserve format info areas
  for (let i = 0; i < 9; i++) {
    if (!mat.reserved[8][i]) mat.reserved[8][i] = true;
    if (!mat.reserved[i][8]) mat.reserved[i][8] = true;
  }
  for (let i = s - 8; i < s; i++) {
    mat.reserved[8][i] = true;
    mat.reserved[i][8] = true;
  }
}

function placeDataBits(mat, codewords) {
  const s = mat.size;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let col = s - 1; col > 0; col -= 2) {
    if (col === 6) col--; // Skip vertical timing column
    for (let i = 0; i < s; i++) {
      const row = upward ? s - 1 - i : i;
      for (let cOffset = 0; cOffset < 2; cOffset++) {
        const c = col - cOffset;
        if (!mat.reserved[row][c]) {
          let bit = false;
          if (bitIdx < totalBits) {
            const byte = codewords[bitIdx >> 3];
            bit = ((byte >> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx++;
          }
          mat.modules[row][c] = bit;
        }
      }
    }
    upward = !upward;
  }
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function formatInfoBits(maskId) {
  // EC level L = 01
  const data = (0b01 << 3) | maskId;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function applyMaskAndFormat(baseMat, maskId) {
  const s = baseMat.size;
  const modules = baseMat.modules.map((row, r) =>
    row.map((val, c) => (baseMat.reserved[r][c] ? val : val ^ MASK_FNS[maskId](r, c)))
  );

  const fmt = formatInfoBits(maskId);
  for (let i = 0; i < 15; i++) {
    const bit = ((fmt >> i) & 1) === 1;
    // Vertical
    if (i < 6) modules[i][8] = bit;
    else if (i < 8) modules[i + 1][8] = bit;
    else modules[s - 15 + i][8] = bit;

    // Horizontal
    if (i < 8) modules[8][s - 1 - i] = bit;
    else if (i < 9) modules[8][15 - i] = bit;
    else modules[8][14 - i] = bit;
  }

  return modules;
}

function penaltyScore(modules) {
  const s = modules.length;
  let score = 0;

  // N1: 5+ consecutive same-color modules in row/col
  for (let r = 0; r < s; r++) {
    let runRow = 1;
    let runCol = 1;
    for (let c = 1; c < s; c++) {
      if (modules[r][c] === modules[r][c - 1]) {
        runRow++;
        if (runRow === 5) score += 3;
        else if (runRow > 5) score += 1;
      } else {
        runRow = 1;
      }

      if (modules[c][r] === modules[c - 1][r]) {
        runCol++;
        if (runCol === 5) score += 3;
        else if (runCol > 5) score += 1;
      } else {
        runCol = 1;
      }
    }
  }

  // N2: 2x2 blocks
  for (let r = 0; r < s - 1; r++) {
    for (let c = 0; c < s - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // N3: 1:1:3:1:1:4 pattern
  const matchPattern = (arr, idx) => {
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    let m1 = true;
    let m2 = true;
    for (let k = 0; k < 11; k++) {
      const bit = arr[idx + k] ? 1 : 0;
      if (bit !== p1[k]) m1 = false;
      if (bit !== p2[k]) m2 = false;
    }
    return m1 || m2;
  };

  for (let r = 0; r < s; r++) {
    const colArr = Array.from({ length: s }, (_, k) => modules[k][r]);
    for (let c = 0; c <= s - 11; c++) {
      if (matchPattern(modules[r], c)) score += 40;
      if (matchPattern(colArr, c)) score += 40;
    }
  }

  // N4: dark ratio
  let dark = 0;
  for (let r = 0; r < s; r++) {
    for (let c = 0; c < s; c++) if (modules[r][c]) dark++;
  }
  const pct = (dark * 100) / (s * s);
  const prev5 = Math.floor(pct / 5) * 5;
  const next5 = Math.ceil(pct / 5) * 5;
  score += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5) * 10;

  return score;
}

export function generateQRMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const codewords = buildDataCodewords(bytes, spec);
  const mat = createMatrix(spec.size);

  placeFunctionPatterns(mat, spec);
  placeDataBits(mat, codewords);

  let bestModules = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = applyMaskAndFormat(mat, mask);
    const sc = penaltyScore(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestModules = candidate;
    }
  }

  return { size: spec.size, version: spec.version, modules: bestModules };
}

export function renderQRAscii(text, quietZone = 2) {
  const { size, modules } = generateQRMatrix(text);
  const total = size + quietZone * 2;
  const get = (r, c) => {
    const rr = r - quietZone;
    const cc = c - quietZone;
    if (rr < 0 || rr >= size || cc < 0 || cc >= size) return false;
    return modules[rr][cc];
  };

  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let line = '';
    for (let c = 0; c < total; c++) {
      const top = get(r, c);
      const bottom = r + 1 < total ? get(r + 1, c) : false;
      if (top && bottom) line += '█';
      else if (top && !bottom) line += '▀';
      else if (!top && bottom) line += '▄';
      else line += ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}

export function renderQRSvg(text, quietZone = 3) {
  const { size, modules } = generateQRMatrix(text);
  const total = size + quietZone * 2;
  const rects = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        rects.push(`<rect x="${c + quietZone}" y="${r + quietZone}" width="1" height="1"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><g fill="#0f172a">${rects.join('')}</g></svg>`;
}
