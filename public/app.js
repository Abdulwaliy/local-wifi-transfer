const $ = (id) => document.getElementById(id);

const state = {
  files: [],
  notes: [],
  info: null,
  eventSource: null,
};

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 2400);
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / 1024 ** i;
  return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

function formatDate(ms) {
  return new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fileBadgeText(name, mime) {
  if (mime.startsWith('image/')) return 'IMG';
  if (mime.startsWith('video/')) return 'VID';
  if (mime.startsWith('audio/')) return 'AUD';
  if (mime === 'application/pdf') return 'PDF';
  const ext = name.includes('.') ? name.split('.').pop().slice(0, 4).toUpperCase() : 'FILE';
  return ext || 'FILE';
}

function isPreviewable(mime) {
  return (
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    mime === 'application/pdf' ||
    mime.startsWith('text/')
  );
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast('Copied to clipboard');
  } catch {
    showToast('Could not copy');
  }
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, options);
  if (res.status === 401) {
    showPinGate();
    throw new Error('Unauthorized');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function showPinGate() {
  $('pin-gate').classList.remove('hidden');
  $('app').classList.add('hidden');
  $('pin-input').focus();
}

function showApp() {
  $('pin-gate').classList.add('hidden');
  $('app').classList.remove('hidden');
}

function renderFiles() {
  const query = $('file-search').value.trim().toLowerCase();
  const filtered = query
    ? state.files.filter((f) => f.name.toLowerCase().includes(query))
    : state.files;

  const totalBytes = state.files.reduce((sum, f) => sum + f.size, 0);
  $('files-summary').textContent = `${state.files.length} file${state.files.length === 1 ? '' : 's'} · ${formatBytes(totalBytes)}`;

  const list = $('files-list');
  list.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted small';
    empty.textContent = query ? 'No files match your filter.' : 'No files in shared folder yet. Drop or select files above to send.';
    list.appendChild(empty);
    return;
  }

  for (const file of filtered) {
    const row = document.createElement('div');
    row.className = 'file-row';

    const main = document.createElement('div');
    main.className = 'file-main';

    const badge = document.createElement('div');
    badge.className = 'file-badge';
    badge.textContent = fileBadgeText(file.name, file.mime);

    const meta = document.createElement('div');
    meta.className = 'file-meta';

    const nameEl = document.createElement('div');
    nameEl.className = 'file-name';
    nameEl.textContent = file.name;

    const subEl = document.createElement('div');
    subEl.className = 'file-sub';
    subEl.textContent = `${formatBytes(file.size)} · ${formatDate(file.mtimeMs)}`;

    meta.append(nameEl, subEl);
    main.append(badge, meta);

    const actions = document.createElement('div');
    actions.className = 'file-actions';

    if (isPreviewable(file.mime)) {
      const previewLink = document.createElement('a');
      previewLink.className = 'btn btn-secondary';
      previewLink.href = `/api/download?name=${encodeURIComponent(file.name)}&inline=1`;
      previewLink.target = '_blank';
      previewLink.rel = 'noopener';
      previewLink.textContent = 'Preview';
      actions.appendChild(previewLink);
    }

    const dlLink = document.createElement('a');
    dlLink.className = 'btn btn-primary';
    dlLink.href = `/api/download?name=${encodeURIComponent(file.name)}`;
    dlLink.download = file.name;
    dlLink.textContent = 'Download';
    actions.appendChild(dlLink);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      try {
        await apiJson(`/api/files?name=${encodeURIComponent(file.name)}`, { method: 'DELETE' });
        showToast(`Deleted ${file.name}`);
        await loadFiles();
      } catch (err) {
        showToast(err.message);
      }
    });
    actions.appendChild(delBtn);

    row.append(main, actions);
    list.appendChild(row);
  }
}

function renderNotes() {
  const list = $('notes-list');
  list.innerHTML = '';

  if (state.notes.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted small';
    empty.textContent = 'No shared snippets yet.';
    list.appendChild(empty);
    return;
  }

  for (const note of state.notes) {
    const item = document.createElement('div');
    item.className = 'note-item';

    const textEl = document.createElement('p');
    textEl.className = 'note-text';
    textEl.textContent = note.text;

    const actions = document.createElement('div');
    actions.className = 'note-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-secondary';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => copyText(note.text));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost';
    delBtn.textContent = '✕';
    delBtn.title = 'Remove';
    delBtn.addEventListener('click', async () => {
      try {
        await apiJson(`/api/notes/${encodeURIComponent(note.id)}`, { method: 'DELETE' });
        await loadNotes();
      } catch (err) {
        showToast(err.message);
      }
    });

    actions.append(copyBtn, delBtn);
    item.append(textEl, actions);
    list.appendChild(item);
  }
}

async function loadFiles() {
  const data = await apiJson('/api/files');
  state.files = data.files || [];
  renderFiles();
}

async function loadNotes() {
  const data = await apiJson('/api/notes');
  state.notes = data.notes || [];
  renderNotes();
}

async function loadInfo() {
  const info = await apiJson('/api/info');
  state.info = info;
  $('folder-name').textContent = info.shareDirName;
  $('qr-svg-wrap').innerHTML = info.qrSvg;
  $('connect-url-input').value = info.connectUrl;
}

function connectSSE() {
  if (state.eventSource) state.eventSource.close();
  const es = new EventSource('/api/events');
  state.eventSource = es;

  es.onopen = () => {
    $('sse-status').classList.add('connected');
    $('sse-status').title = 'Live sync connected';
  };
  es.onerror = () => {
    $('sse-status').classList.remove('connected');
    $('sse-status').title = 'Reconnecting...';
  };
  es.addEventListener('files-updated', () => {
    loadFiles().catch(() => {});
  });
  es.addEventListener('notes-updated', (e) => {
    try {
      const payload = JSON.parse(e.data);
      state.notes = payload.notes || [];
      renderNotes();
    } catch {
      loadNotes().catch(() => {});
    }
  });
}

function uploadFile(file) {
  const queue = $('upload-queue');
  const item = document.createElement('div');
  item.className = 'upload-item';

  const top = document.createElement('div');
  top.className = 'upload-item-top';

  const nameEl = document.createElement('span');
  nameEl.className = 'upload-name';
  nameEl.textContent = file.name;

  const statusEl = document.createElement('span');
  statusEl.className = 'muted';
  statusEl.textContent = '0%';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-ghost';
  cancelBtn.textContent = 'Cancel';

  top.append(nameEl, statusEl, cancelBtn);

  const track = document.createElement('div');
  track.className = 'progress-track';
  const fill = document.createElement('div');
  fill.className = 'progress-fill';
  track.appendChild(fill);

  item.append(top, track);
  queue.prepend(item);

  const xhr = new XMLHttpRequest();
  const startedAt = Date.now();

  xhr.open('POST', '/api/upload');
  xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');

  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    const pct = Math.round((e.loaded / e.total) * 100);
    const elapsedSec = Math.max((Date.now() - startedAt) / 1000, 0.1);
    const speed = formatBytes(e.loaded / elapsedSec);
    fill.style.width = `${pct}%`;
    statusEl.textContent = `${pct}% · ${speed}/s`;
  };

  xhr.onload = () => {
    cancelBtn.remove();
    if (xhr.status >= 200 && xhr.status < 300) {
      fill.style.width = '100%';
      fill.classList.add('done');
      statusEl.textContent = 'Done';
      loadFiles().catch(() => {});
      setTimeout(() => item.remove(), 3500);
    } else {
      fill.classList.add('error');
      statusEl.textContent = 'Failed';
    }
  };

  xhr.onerror = () => {
    cancelBtn.remove();
    fill.classList.add('error');
    statusEl.textContent = 'Error';
  };

  xhr.onabort = () => {
    cancelBtn.remove();
    fill.classList.add('error');
    statusEl.textContent = 'Cancelled';
    setTimeout(() => item.remove(), 2000);
  };

  cancelBtn.addEventListener('click', () => xhr.abort());
  xhr.send(file);
}

function handleFileList(fileList) {
  for (const file of fileList) {
    uploadFile(file);
  }
}

async function initApp() {
  showApp();
  await Promise.all([loadInfo(), loadFiles(), loadNotes()]);
  connectSSE();
}

function bindEvents() {
  $('pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('pin-input').value.trim();
    const errEl = $('pin-error');
    errEl.classList.add('hidden');
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      if (!res.ok) {
        errEl.textContent = 'Incorrect PIN. Please try again.';
        errEl.classList.remove('hidden');
        return;
      }
      $('pin-input').value = '';
      await initApp();
    } catch {
      errEl.textContent = 'Connection error.';
      errEl.classList.remove('hidden');
    }
  });

  const dropZone = $('drop-zone');
  const fileInput = $('file-input');

  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files?.length) {
      handleFileList(fileInput.files);
      fileInput.value = '';
    }
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) {
      handleFileList(e.dataTransfer.files);
    }
  });

  $('file-search').addEventListener('input', renderFiles);
  $('refresh-btn').addEventListener('click', () => loadFiles().then(() => showToast('Refreshed')));

  $('note-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('note-input');
    const text = input.value.trim();
    if (!text) return;
    try {
      await apiJson('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      input.value = '';
    } catch (err) {
      showToast(err.message);
    }
  });

  $('note-input').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      $('note-form').requestSubmit();
    }
  });

  const openQr = () => $('qr-modal').classList.remove('hidden');
  const closeQr = () => $('qr-modal').classList.add('hidden');
  $('qr-open-btn').addEventListener('click', openQr);
  $('qr-close-btn').addEventListener('click', closeQr);
  $('qr-backdrop').addEventListener('click', closeQr);
  $('copy-url-btn').addEventListener('click', () => copyText($('connect-url-input').value));
}

async function boot() {
  bindEvents();
  try {
    const status = await fetch('/api/auth/status').then((r) => r.json());
    if (status.pinRequired && !status.authenticated) {
      showPinGate();
    } else {
      await initApp();
    }
  } catch {
    showToast('Failed to connect to server');
  }
}

boot();
