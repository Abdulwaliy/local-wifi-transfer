import assert from 'node:assert/strict';
import test from 'node:test';
import { generateQRMatrix, renderQRAscii, renderQRSvg } from '../src/qr.js';

test('generateQRMatrix produces valid finder patterns and dimensions', () => {
  const qr = generateQRMatrix('http://192.168.1.42:8080/?pin=1234');
  assert.ok(qr.size >= 25 && qr.size <= 41);
  assert.equal(qr.modules.length, qr.size);
  assert.equal(qr.modules[0].length, qr.size);

  // Top-left 7x7 finder pattern outer ring & center
  assert.equal(qr.modules[0][0], true);
  assert.equal(qr.modules[1][1], false);
  assert.equal(qr.modules[3][3], true);
  assert.equal(qr.modules[6][6], true);

  // Dark module at (4 * version + 9, 8)
  assert.equal(qr.modules[4 * qr.version + 9][8], true);
});

test('renderQRAscii and renderQRSvg return non-empty outputs', () => {
  const ascii = renderQRAscii('http://192.168.1.10:8080');
  assert.ok(ascii.includes('\n'));
  assert.ok(ascii.includes('█') || ascii.includes('▀') || ascii.includes('▄'));

  const svg = renderQRSvg('http://192.168.1.10:8080');
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('<rect '));
});

test('generateQRMatrix rejects payloads exceeding version 6 capacity', () => {
  assert.throws(() => generateQRMatrix('a'.repeat(200)), /too long/i);
});
