import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildMdnsResponse } from '../src/mdns.js';
import { getUniqueFilePath, resolveSafeDir, resolveSafePath, sanitizeFilename, sanitizeSubdirSegments } from '../src/security.js';
import { createTransferServer } from '../src/server.js';

test('security helpers block path traversal and sanitize filenames', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wifi-sec-'));
  try {
    assert.equal(resolveSafePath(tmpDir, '../secret.txt'), null);
    assert.equal(resolveSafePath(tmpDir, '..\\secret.txt'), null);
    assert.equal(resolveSafePath(tmpDir, 'bad\0name.txt'), null);
    assert.equal(resolveSafePath(tmpDir, '.'), null);
    assert.equal(resolveSafePath(tmpDir, 'hello.txt'), path.join(tmpDir, 'hello.txt'));

    assert.equal(sanitizeFilename('../../evil:file?.txt'), 'evil_file_.txt');
    assert.equal(sanitizeFilename('..'), 'file');

    await fs.writeFile(path.join(tmpDir, 'photo.jpg'), 'a');
    const unique = await getUniqueFilePath(tmpDir, 'photo.jpg');
    assert.equal(unique.filename, 'photo (1).jpg');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('transfer server enforces PIN auth, streams uploads, supports Range downloads, and syncs notes', async () => {
  const shareDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wifi-share-'));
  const app = createTransferServer({ shareDir, pin: '4321', lanHost: '127.0.0.1', port: 0 });
  const info = await app.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;

  try {
    // 1. Unauthenticated API request is rejected
    const unauthRes = await fetch(`${baseUrl}/api/files`);
    assert.equal(unauthRes.status, 401);

    // 2. Wrong PIN is rejected
    const badAuth = await fetch(`${baseUrl}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '0000' }),
    });
    assert.equal(badAuth.status, 401);

    // 3. Correct PIN issues session cookie
    const goodAuth = await fetch(`${baseUrl}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '4321' }),
    });
    assert.equal(goodAuth.status, 200);
    const setCookie = goodAuth.headers.get('set-cookie');
    assert.ok(setCookie);
    const cookieHeader = setCookie.split(';')[0];

    // 4. Upload a file and verify deduplication on second upload
    const payload = '0123456789ABCDEF';
    const up1 = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'X-File-Name': encodeURIComponent('sample.txt') },
      body: payload,
    });
    assert.equal(up1.status, 201);
    const up1Json = await up1.json();
    assert.equal(up1Json.name, 'sample.txt');

    const up2 = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'X-File-Name': encodeURIComponent('sample.txt') },
      body: payload,
    });
    assert.equal(up2.status, 201);
    const up2Json = await up2.json();
    assert.equal(up2Json.name, 'sample (1).txt');

    // 5. List files
    const listRes = await fetch(`${baseUrl}/api/files`, { headers: { Cookie: cookieHeader } });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.files.length, 2);

    // 6. Full download + Range download
    const dlRes = await fetch(`${baseUrl}/api/download?name=sample.txt`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(dlRes.status, 200);
    assert.equal(await dlRes.text(), payload);

    const rangeRes = await fetch(`${baseUrl}/api/download?name=sample.txt`, {
      headers: { Cookie: cookieHeader, Range: 'bytes=4-9' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 4-9/16');
    assert.equal(await rangeRes.text(), '456789');

    // 7. Path traversal blocked on download
    const travRes = await fetch(`${baseUrl}/api/download?name=../package.json`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(travRes.status, 400);

    // 8. Delete file
    const delRes = await fetch(`${baseUrl}/api/files?name=${encodeURIComponent('sample (1).txt')}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    assert.equal(delRes.status, 200);

    // 9. Notes create, list, delete
    const noteRes = await fetch(`${baseUrl}/api/notes`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'https://example.com' }),
    });
    assert.equal(noteRes.status, 201);
    const { note } = await noteRes.json();

    const notesList = await fetch(`${baseUrl}/api/notes`, { headers: { Cookie: cookieHeader } });
    const notesJson = await notesList.json();
    assert.equal(notesJson.notes.length, 1);
    assert.equal(notesJson.notes[0].text, 'https://example.com');

    const delNote = await fetch(`${baseUrl}/api/notes/${note.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    assert.equal(delNote.status, 200);

    // 10. Subfolder upload (X-Subdir) and directory listing
    const subUp = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-File-Name': encodeURIComponent('nested.txt'),
        'X-Subdir': encodeURIComponent('Vacation/Day1'),
      },
      body: 'hello nested',
    });
    assert.equal(subUp.status, 201);

    const rootList = await fetch(`${baseUrl}/api/files`, { headers: { Cookie: cookieHeader } });
    const rootJson = await rootList.json();
    assert.ok(rootJson.folders.some((f) => f.name === 'Vacation'));

    const subList = await fetch(`${baseUrl}/api/files?dir=${encodeURIComponent('Vacation/Day1')}`, {
      headers: { Cookie: cookieHeader },
    });
    const subJson = await subList.json();
    assert.equal(subJson.files.length, 1);
    assert.equal(subJson.files[0].name, 'nested.txt');

    // 11. Streaming ZIP download (PK local header 0x504B0304 + EOCD 0x504B0506)
    const zipRes = await fetch(`${baseUrl}/api/download-zip`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBuf.readUInt32LE(0), 0x04034b50);
    assert.ok(zipBuf.includes(Buffer.from('Vacation/Day1/nested.txt')));
    assert.ok(zipBuf.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06])));

    // 12. updateLanHost updates connectUrl
    const nextUrl = app.updateLanHost('192.168.1.99');
    assert.ok(nextUrl.includes('192.168.1.99'));
  } finally {
    await app.stop();
    await fs.rm(shareDir, { recursive: true, force: true });
  }
});

test('readOnly and noDelete permissions + mDNS packet builder', async () => {
  const shareDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wifi-ro-'));
  await fs.writeFile(path.join(shareDir, 'existing.txt'), 'keep me');
  const app = createTransferServer({ shareDir, readOnly: true, lanHost: '127.0.0.1', port: 0 });
  const info = await app.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;

  try {
    const up = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'X-File-Name': 'blocked.txt' },
      body: 'nope',
    });
    assert.equal(up.status, 403);

    const del = await fetch(`${baseUrl}/api/files?name=existing.txt`, { method: 'DELETE' });
    assert.equal(del.status, 403);

    assert.equal(resolveSafeDir(shareDir, ''), path.resolve(shareDir));
    assert.equal(resolveSafeDir(shareDir, '../outside'), null);
    assert.deepEqual(sanitizeSubdirSegments('a/../b\\c'), ['a', 'b', 'c']);

    const pkt = buildMdnsResponse('wifidrop.local', '192.168.1.50');
    assert.ok(pkt);
    assert.equal(pkt.readUInt16BE(2), 0x8400);
    assert.deepEqual(Array.from(pkt.subarray(pkt.length - 4)), [192, 168, 1, 50]);
  } finally {
    await app.stop();
    await fs.rm(shareDir, { recursive: true, force: true });
  }
});
