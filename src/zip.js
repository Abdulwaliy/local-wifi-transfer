import fs from 'node:fs';

// Precompute CRC32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32Update(crc, buf) {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosTimeDate(mtimeMs) {
  const d = new Date(mtimeMs || Date.now());
  const time =
    ((d.getHours() & 0x1f) << 11) |
    ((d.getMinutes() & 0x3f) << 5) |
    ((d.getSeconds() >> 1) & 0x1f);
  const year = Math.max(1980, d.getFullYear()) - 1980;
  const date = ((year & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

async function writeChunk(res, buf) {
  if (!res.write(buf)) {
    await new Promise((resolve, reject) => {
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onErr = (err) => {
        cleanup();
        reject(err);
      };
      const cleanup = () => {
        res.off('drain', onDrain);
        res.off('error', onErr);
      };
      res.once('drain', onDrain);
      res.once('error', onErr);
    });
  }
}

/**
 * Streams an uncompressed (STORE) ZIP archive to an HTTP response.
 * Uses data descriptors (bit 3) so CRC32 is computed on the fly in a single pass.
 * @param {import('node:http').ServerResponse} res
 * @param {Array<{ zipName: string, fullPath: string, size: number, mtimeMs: number }>} entries
 */
export async function streamZip(res, entries) {
  let offset = 0;
  const centralRecords = [];

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.zipName.replaceAll('\\', '/'), 'utf8');
    const { time, date } = dosTimeDate(entry.mtimeMs);
    // Flags: bit 3 (data descriptor) + bit 11 (UTF-8 filename)
    const flags = 0x0808;
    const localOffset = offset;

    // Local file header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(0, 8); // compression: STORE
    lfh.writeUInt16LE(time, 10);
    lfh.writeUInt16LE(date, 12);
    lfh.writeUInt32LE(0, 14); // crc32 (in data descriptor)
    lfh.writeUInt32LE(0, 18); // compressed size (in data descriptor)
    lfh.writeUInt32LE(0, 22); // uncompressed size (in data descriptor)
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    await writeChunk(res, lfh);
    await writeChunk(res, nameBuf);
    offset += 30 + nameBuf.length;

    // Stream file data & compute CRC32
    let crc = 0;
    let actualSize = 0;
    const stream = fs.createReadStream(entry.fullPath, { highWaterMark: 1024 * 1024 });
    for await (const chunk of stream) {
      crc = crc32Update(crc, chunk);
      actualSize += chunk.length;
      await writeChunk(res, chunk);
    }
    offset += actualSize;

    // Data descriptor (16 bytes)
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(crc >>> 0, 4);
    dd.writeUInt32LE(actualSize >>> 0, 8);
    dd.writeUInt32LE(actualSize >>> 0, 12);
    await writeChunk(res, dd);
    offset += 16;

    centralRecords.push({ nameBuf, time, date, flags, crc, size: actualSize, localOffset });
  }

  const centralStart = offset;
  let centralSize = 0;

  for (const rec of centralRecords) {
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(rec.flags, 8);
    cdh.writeUInt16LE(0, 10); // STORE
    cdh.writeUInt16LE(rec.time, 12);
    cdh.writeUInt16LE(rec.date, 14);
    cdh.writeUInt32LE(rec.crc >>> 0, 16);
    cdh.writeUInt32LE(rec.size >>> 0, 20);
    cdh.writeUInt32LE(rec.size >>> 0, 24);
    cdh.writeUInt16LE(rec.nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE(0, 38); // external attrs
    cdh.writeUInt32LE(rec.localOffset >>> 0, 42);

    await writeChunk(res, cdh);
    await writeChunk(res, rec.nameBuf);
    centralSize += 46 + rec.nameBuf.length;
  }

  // End of central directory (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centralRecords.length, 8);
  eocd.writeUInt16LE(centralRecords.length, 10);
  eocd.writeUInt32LE(centralSize >>> 0, 12);
  eocd.writeUInt32LE(centralStart >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  await writeChunk(res, eocd);
  res.end();
}
