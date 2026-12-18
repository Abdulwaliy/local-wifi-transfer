import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderQRSvg } from './qr.js';
import {
  getMimeType,
  getUniqueFilePath,
  resolveSafeDir,
  resolveSafePath,
  sanitizeSubdirSegments,
} from './security.js';
import { streamZip } from './zip.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const COOKIE_NAME = 'wifi_transfer_session';
const STREAM_HIGH_WATER_MARK = 1024 * 1024; // 1 MB buffer for fast LAN transfers

function parseCookies(header) {
  const map = new Map();
  if (!header) return map;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    map.set(key, decodeURIComponent(val));
  }
  return map;
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createTransferServer({
  shareDir,
  pin = null,
  lanHost = '127.0.0.1',
  allHosts = [],
  mdnsHost = null,
  port = 8080,
  readOnly = false,
  noDelete = false,
  tlsOptions = null,
}) {
  const resolvedShareDir = path.resolve(shareDir);
  const validTokens = new Set();
  const sseClients = new Set();
  const notes = [];
  let currentPort = port;
  let currentLanHost = lanHost;
  let currentAllHosts = allHosts;
  const protocol = tlsOptions ? 'https' : 'http';

  function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  function isAuthenticated(req, urlObj) {
    if (!pin) return true;
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies.get(COOKIE_NAME);
    if (token && validTokens.has(token)) return true;

    const queryPin = urlObj.searchParams.get('pin');
    if (queryPin && timingSafeEqualStr(queryPin, pin)) return true;

    const headerPin = req.headers['x-transfer-pin'];
    if (headerPin && timingSafeEqualStr(headerPin, pin)) return true;

    return false;
  }

  function issueSessionCookie() {
    const token = crypto.randomBytes(24).toString('hex');
    validTokens.add(token);
    return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/`;
  }

  function buildUrlForHost(host) {
    const base = `${protocol}://${host}:${currentPort}`;
    return pin ? `${base}/?pin=${encodeURIComponent(pin)}` : base;
  }

  function getInfoPayload() {
    const connectUrl = buildUrlForHost(currentLanHost);
    const allUrls = [];
    const seen = new Set();
    const addUrl = (label, host) => {
      if (!host || seen.has(host)) return;
      seen.add(host);
      allUrls.push({ label, url: buildUrlForHost(host) });
    };
    addUrl('Primary Wi-Fi', currentLanHost);
    if (mdnsHost) addUrl('mDNS (.local)', mdnsHost);
    for (const entry of currentAllHosts) {
      addUrl(entry.name || 'LAN', entry.address);
    }

    return {
      shareDirName: path.basename(resolvedShareDir) || resolvedShareDir,
      connectUrl,
      allUrls,
      mdnsUrl: mdnsHost ? buildUrlForHost(mdnsHost) : null,
      pinRequired: Boolean(pin),
      permissions: { readOnly, noDelete: readOnly || noDelete },
      qrSvg: renderQRSvg(connectUrl),
    };
  }

  async function listDirectory(relDir = '') {
    const targetDir = resolveSafeDir(resolvedShareDir, relDir);
    if (!targetDir) return null;

    const entries = await fsp.readdir(targetDir, { withFileTypes: true });
    const folders = [];
    const files = [];

    for (const entry of entries) {
      if (entry.name.endsWith('.part.tmp')) continue;
      const fullPath = path.join(targetDir, entry.name);
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        folders.push({ name: entry.name, path: relPath });
        continue;
      }
      if (!entry.isFile()) continue;

      try {
        const stat = await fsp.stat(fullPath);
        files.push({
          name: entry.name,
          path: relPath,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          mime: getMimeType(entry.name),
        });
      } catch {
        // Ignore files that disappeared mid-scan
      }
    }

    folders.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return { dir: relDir, folders, files };
  }

  async function collectZipEntries(relDir, selectedPaths = null) {
    const results = [];

    async function walk(absDir, zipPrefix) {
      const entries = await fsp.readdir(absDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.endsWith('.part.tmp')) continue;
        const fullPath = path.join(absDir, entry.name);
        const zipName = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(fullPath, zipName);
        } else if (entry.isFile()) {
          const stat = await fsp.stat(fullPath);
          results.push({ zipName, fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
        }
      }
    }

    if (selectedPaths && selectedPaths.length > 0) {
      for (const rel of selectedPaths) {
        const safe = resolveSafePath(resolvedShareDir, rel);
        if (!safe) continue;
        try {
          const stat = await fsp.stat(safe);
          const base = path.basename(safe);
          if (stat.isDirectory()) {
            await walk(safe, base);
          } else if (stat.isFile()) {
            results.push({ zipName: base, fullPath: safe, size: stat.size, mtimeMs: stat.mtimeMs });
          }
        } catch {
          // Skip missing
        }
      }
      return results;
    }

    const baseDir = resolveSafeDir(resolvedShareDir, relDir);
    if (!baseDir) return null;
    await walk(baseDir, '');
    return results;
  }

  async function serveStatic(res, fileName) {
    const safe = resolveSafePath(PUBLIC_DIR, fileName);
    if (!safe) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    try {
      const data = await fsp.readFile(safe);
      res.writeHead(200, {
        'Content-Type': getMimeType(fileName),
        'Content-Length': data.length,
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  }

  async function handleDownload(req, res, urlObj) {
    const name = urlObj.searchParams.get('name');
    const inline = urlObj.searchParams.get('inline') === '1';
    const filePath = resolveSafePath(resolvedShareDir, name);
    if (!filePath) {
      return sendJson(res, 400, { error: 'Invalid file name' });
    }

    let stat;
    try {
      stat = await fsp.stat(filePath);
      if (!stat.isFile()) return sendJson(res, 404, { error: 'File not found' });
    } catch {
      return sendJson(res, 404, { error: 'File not found' });
    }

    res.socket?.setNoDelay(true);
    const totalSize = stat.size;
    const mime = getMimeType(filePath);
    const baseName = path.basename(filePath);
    const encodedName = encodeURIComponent(baseName);
    const disposition = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`;

    const rangeHeader = req.headers.range;
    if (rangeHeader && totalSize > 0) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
        return res.end();
      }
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalSize - 1) : totalSize - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
        return res.end();
      }

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': mime,
        'Content-Disposition': disposition,
      });
      fs.createReadStream(filePath, { start, end, highWaterMark: STREAM_HIGH_WATER_MARK }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': totalSize,
      'Content-Type': mime,
      'Content-Disposition': disposition,
    });
    fs.createReadStream(filePath, { highWaterMark: STREAM_HIGH_WATER_MARK }).pipe(res);
  }

  async function handleDownloadZip(req, res, urlObj) {
    const dir = urlObj.searchParams.get('dir') || '';
    const filesParam = urlObj.searchParams.get('files');
    const selected = filesParam
      ? filesParam.split(',').map((s) => s.trim()).filter(Boolean)
      : null;

    const entries = await collectZipEntries(dir, selected);
    if (!entries) {
      return sendJson(res, 400, { error: 'Invalid directory' });
    }
    if (entries.length === 0) {
      return sendJson(res, 404, { error: 'No files to archive' });
    }

    res.socket?.setNoDelay(true);
    const zipLabel = dir ? path.basename(dir) : path.basename(resolvedShareDir) || 'shared';
    const encodedZipName = encodeURIComponent(`${zipLabel}.zip`);

    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodedZipName}`,
      'Cache-Control': 'no-store',
    });

    await streamZip(res, entries);
  }

  async function handleUpload(req, res) {
    if (readOnly) {
      req.resume();
      return sendJson(res, 403, { error: 'Server is in read-only mode' });
    }

    const rawHeaderName = req.headers['x-file-name'];
    if (!rawHeaderName || typeof rawHeaderName !== 'string') {
      return sendJson(res, 400, { error: 'Missing X-File-Name header' });
    }

    let decodedName;
    try {
      decodedName = decodeURIComponent(rawHeaderName);
    } catch {
      decodedName = rawHeaderName;
    }

    let targetDir = resolvedShareDir;
    const rawSubdir = req.headers['x-subdir'];
    if (rawSubdir && typeof rawSubdir === 'string') {
      let decodedSubdir = rawSubdir;
      try {
        decodedSubdir = decodeURIComponent(rawSubdir);
      } catch {
        // Keep raw
      }
      const segments = sanitizeSubdirSegments(decodedSubdir);
      if (segments.length > 0) {
        const candidate = resolveSafeDir(resolvedShareDir, segments.join('/'));
        if (!candidate) return sendJson(res, 400, { error: 'Invalid subdirectory' });
        await fsp.mkdir(candidate, { recursive: true });
        targetDir = candidate;
      }
    }

    const { filename: finalName, fullPath } = await getUniqueFilePath(targetDir, decodedName);
    const tempPath = `${fullPath}.${crypto.randomBytes(4).toString('hex')}.part.tmp`;

    const writeStream = fs.createWriteStream(tempPath, { highWaterMark: STREAM_HIGH_WATER_MARK });
    let bytesWritten = 0;
    let finished = false;

    const cleanupTemp = async () => {
      try {
        await fsp.unlink(tempPath);
      } catch {
        // Ignore
      }
    };

    req.on('data', (chunk) => {
      bytesWritten += chunk.length;
    });

    req.on('aborted', () => {
      if (!finished) {
        writeStream.destroy();
        cleanupTemp();
      }
    });

    writeStream.on('error', async () => {
      if (!finished) {
        finished = true;
        await cleanupTemp();
        if (!res.headersSent) sendJson(res, 500, { error: 'Failed to write file' });
      }
    });

    writeStream.on('finish', async () => {
      if (finished) return;
      finished = true;
      try {
        await fsp.rename(tempPath, fullPath);
        broadcast('files-updated', { action: 'upload', name: finalName, size: bytesWritten });
        sendJson(res, 201, { ok: true, name: finalName, size: bytesWritten });
      } catch {
        await cleanupTemp();
        if (!res.headersSent) sendJson(res, 500, { error: 'Failed to finalize uploaded file' });
      }
    });

    req.pipe(writeStream);
  }

  const requestHandler = async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `${protocol}://${req.headers.host || 'localhost'}`);
      const pathname = urlObj.pathname;

      if (req.method === 'GET' && pathname === '/' && pin) {
        const queryPin = urlObj.searchParams.get('pin');
        if (queryPin && timingSafeEqualStr(queryPin, pin)) {
          res.writeHead(302, {
            Location: '/',
            'Set-Cookie': issueSessionCookie(),
          });
          res.end();
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/') {
        return serveStatic(res, 'index.html');
      }
      if (req.method === 'GET' && (pathname === '/app.js' || pathname === '/styles.css')) {
        return serveStatic(res, pathname.slice(1));
      }
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'GET' && pathname === '/api/auth/status') {
        return sendJson(res, 200, {
          pinRequired: Boolean(pin),
          authenticated: isAuthenticated(req, urlObj),
        });
      }
      if (req.method === 'POST' && pathname === '/api/auth') {
        const body = await readJsonBody(req);
        if (!pin) {
          return sendJson(res, 200, { ok: true, authenticated: true });
        }
        if (body.pin && timingSafeEqualStr(body.pin, pin)) {
          return sendJson(
            res,
            200,
            { ok: true, authenticated: true },
            { 'Set-Cookie': issueSessionCookie() }
          );
        }
        return sendJson(res, 401, { ok: false, error: 'Invalid PIN' });
      }

      if (!isAuthenticated(req, urlObj)) {
        return sendJson(res, 401, { error: 'Authentication required' });
      }

      if (req.method === 'GET' && pathname === '/api/info') {
        return sendJson(res, 200, getInfoPayload());
      }

      if (req.method === 'GET' && pathname === '/api/files') {
        const dir = urlObj.searchParams.get('dir') || '';
        const listing = await listDirectory(dir);
        if (!listing) return sendJson(res, 400, { error: 'Invalid directory' });
        return sendJson(res, 200, listing);
      }

      if (req.method === 'POST' && pathname === '/api/upload') {
        return handleUpload(req, res);
      }

      if (req.method === 'GET' && pathname === '/api/download') {
        return handleDownload(req, res, urlObj);
      }

      if (req.method === 'GET' && pathname === '/api/download-zip') {
        return handleDownloadZip(req, res, urlObj);
      }

      if (req.method === 'DELETE' && pathname === '/api/files') {
        if (readOnly || noDelete) {
          return sendJson(res, 403, { error: 'Deleting files is disabled on this server' });
        }
        const name = urlObj.searchParams.get('name');
        const target = resolveSafePath(resolvedShareDir, name);
        if (!target) return sendJson(res, 400, { error: 'Invalid file name' });
        try {
          const stat = await fsp.stat(target);
          if (!stat.isFile()) return sendJson(res, 404, { error: 'File not found' });
          await fsp.unlink(target);
          broadcast('files-updated', { action: 'delete', name: path.basename(target) });
          return sendJson(res, 200, { ok: true });
        } catch {
          return sendJson(res, 404, { error: 'File not found' });
        }
      }

      if (req.method === 'GET' && pathname === '/api/notes') {
        return sendJson(res, 200, { notes });
      }

      if (req.method === 'POST' && pathname === '/api/notes') {
        const body = await readJsonBody(req);
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) return sendJson(res, 400, { error: 'Note text is required' });
        const note = {
          id: crypto.randomUUID(),
          text: text.slice(0, 10000),
          sender: typeof body.sender === 'string' ? body.sender.slice(0, 40) : 'Device',
          createdAt: Date.now(),
        };
        notes.unshift(note);
        if (notes.length > 30) notes.length = 30;
        broadcast('notes-updated', { notes });
        return sendJson(res, 201, { ok: true, note });
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/notes/')) {
        const id = pathname.slice('/api/notes/'.length);
        const idx = notes.findIndex((n) => n.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'Note not found' });
        notes.splice(idx, 1);
        broadcast('notes-updated', { notes });
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        sseClients.add(res);
        const heartbeat = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(heartbeat);
            sseClients.delete(res);
          }
        }, 25000);
        req.on('close', () => {
          clearInterval(heartbeat);
          sseClients.delete(res);
        });
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { error: err?.message || 'Internal server error' });
      }
    }
  };

  const server = tlsOptions
    ? https.createServer(tlsOptions, requestHandler)
    : http.createServer(requestHandler);

  server.requestTimeout = 0;

  return {
    server,
    updateLanHost(newHost, newAllHosts = []) {
      const changed = newHost !== currentLanHost;
      currentLanHost = newHost;
      currentAllHosts = newAllHosts;
      if (changed) {
        broadcast('info-updated', getInfoPayload());
      }
      return buildUrlForHost(currentLanHost);
    },
    getConnectUrl() {
      return buildUrlForHost(currentLanHost);
    },
    async start() {
      await fsp.mkdir(resolvedShareDir, { recursive: true });
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '0.0.0.0', () => {
          const addr = server.address();
          if (addr && typeof addr === 'object') {
            currentPort = addr.port;
          }
          resolve();
        });
      });
      return {
        port: currentPort,
        protocol,
        shareDir: resolvedShareDir,
        connectUrl: buildUrlForHost(currentLanHost),
      };
    },
    async stop() {
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // Ignore
        }
      }
      sseClients.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
