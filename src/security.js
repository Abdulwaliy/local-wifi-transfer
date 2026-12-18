import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Resolves a requested relative path inside baseDir and ensures it cannot escape baseDir.
 * Returns null if the path is invalid or attempts directory traversal.
 */
export function resolveSafePath(baseDir, requestedPath) {
  if (!requestedPath || typeof requestedPath !== 'string') return null;
  const decoded = requestedPath.replaceAll('\\', '/');
  if (decoded.includes('\0')) return null;

  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, decoded);

  if (resolvedTarget === resolvedBase) return null;
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  if (!resolvedTarget.startsWith(baseWithSep)) {
    return null;
  }
  return resolvedTarget;
}

/**
 * Resolves a relative directory path inside baseDir (allowing "" or "." for baseDir itself).
 * Returns null if the path attempts directory traversal.
 */
export function resolveSafeDir(baseDir, requestedDir = '') {
  const resolvedBase = path.resolve(baseDir);
  if (!requestedDir || requestedDir === '.' || requestedDir === '/') {
    return resolvedBase;
  }
  return resolveSafePath(resolvedBase, requestedDir);
}

/**
 * Sanitizes a relative subdirectory path (e.g. from folder drag-and-drop).
 * Returns an array of safe path segments.
 */
export function sanitizeSubdirSegments(rawSubdir) {
  if (!rawSubdir || typeof rawSubdir !== 'string') return [];
  return rawSubdir
    .replaceAll('\\', '/')
    .split('/')
    .map((seg) => sanitizeFilename(seg))
    .filter((seg) => seg && seg !== 'file' && seg !== '.' && seg !== '..');
}

/**
 * Sanitizes an uploaded filename to prevent path traversal and invalid OS characters.
 */
export function sanitizeFilename(rawName) {
  if (!rawName || typeof rawName !== 'string') return 'file';
  // Take basename only (handles Windows and POSIX paths)
  let name = rawName.replaceAll('\\', '/').split('/').pop() || 'file';
  // Remove control characters and OS-forbidden characters
  name = name.replace(/[\x00-\x1f<>:"|?*]/g, '_').trim();
  // Prevent dot-only names
  if (!name || name === '.' || name === '..') return 'file';
  // Limit length to 200 chars while preserving extension
  if (name.length > 200) {
    const ext = path.extname(name);
    const base = path.basename(name, ext).slice(0, 200 - ext.length);
    name = `${base}${ext}`;
  }
  return name;
}

/**
 * Finds a non-colliding file path in targetDir by appending " (1)", " (2)", etc.
 */
export async function getUniqueFilePath(targetDir, filename) {
  const safeName = sanitizeFilename(filename);
  const ext = path.extname(safeName);
  const base = path.basename(safeName, ext);

  let candidate = safeName;
  let counter = 1;
  while (true) {
    const fullPath = path.join(targetDir, candidate);
    try {
      await fs.access(fullPath);
      candidate = `${base} (${counter})${ext}`;
      counter++;
    } catch {
      return { filename: candidate, fullPath };
    }
  }
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.zip': 'application/zip',
};

export function getMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}
