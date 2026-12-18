const $ = (id) => document.getElementById(id);

const state = {
  currentDir: '',
  folders: [],
  files: [],
  selectedPaths: new Set(),
  notes: [],
  info: null,
  eventSource: null,
  soundEnabled: true,
  activeUploads: 0,
};

function playChime() {
  if (!state.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.setValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  } catch {
    // Ignore audio context restrictions
  }
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 2600);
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

function applyInfo(info) {
  state.info = info;
  $('folder-name').textContent = info.shareDirName;
  $('qr-svg-wrap').innerHTML = info.qrSvg;
  $('connect-url-input').value = info.connectUrl;

  const readOnly = Boolean(info.permissions?.readOnly);
  $('upload-card').classList.toggle('hidden', readOnly);

  const altWrap = $('alt-urls');
  altWrap.innerHTML = '';
  const alts = (info.allUrls || []).filter((u) => u.url !== info.connectUrl);
  for (const item of alts) {
    const row = document.createElement('div');
    row.className = 'alt-url-row';

    const label = document.createElement('span');
    label.className = 'alt-url-text';
    label.textContent = `${item.label}: ${item.url}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost';
    btn.textContent = 'Copy';
    btn.addEventListener('click', () => copyText(item.url));

    row.append(label, btn);
    altWrap.appendChild(row);
  }
}

function updateZipButton() {
  const btn = $('download-zip-btn');
  const count = state.selectedPaths.size;
  btn.textContent = count > 0 ? `Download Selected (${count})` : 'Download All (ZIP)';
  btn.disabled = state.folders.length === 0 && state.files.length === 0;
}

function renderBreadcrumbs() {
  const wrap = $('breadcrumbs');
  wrap.innerHTML = '';
  const rootBtn = document.createElement('button');
  rootBtn.type = 'button';
  rootBtn.className = 'crumb-btn';
  rootBtn.textContent = state.info?.shareDirName || 'shared';
  rootBtn.addEventListener('click', () => navigateToDir(''));
  wrap.appendChild(rootBtn);

  if (!state.currentDir) return;
  const parts = state.currentDir.split('/');
  let accum = '';
  for (const part of parts) {
    accum = accum ? `${accum}/${part}` : part;
    const target = accum;
    const sep = document.createElement('span');
    sep.className = 'muted';
    sep.textContent = '/';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'crumb-btn';
    btn.textContent = part;
    btn.addEventListener('click', () => navigateToDir(target));
    wrap.append(sep, btn);
  }
}

function openLightbox(file) {
  const inlineUrl = `/api/download?name=${encodeURIComponent(file.path)}&inline=1`;
  const dlUrl = `/api/download?name=${encodeURIComponent(file.path)}`;
  $('lightbox-title').textContent = file.name;
  $('lightbox-download').href = dlUrl;
  $('lightbox-download').download = file.name;

  const body = $('lightbox-body');
  body.innerHTML = '';

  if (file.mime.startsWith('image/')) {
    const img = document.createElement('img');
    img.src = inlineUrl;
    img.alt = file.name;
    body.appendChild(img);
  } else if (file.mime.startsWith('video/')) {
    const vid = document.createElement('video');
    vid.src = inlineUrl;
    vid.controls = true;
    vid.autoplay = true;
    body.appendChild(vid);
  } else if (file.mime.startsWith('audio/')) {
    const aud = document.createElement('audio');
    aud.src = inlineUrl;
    aud.controls = true;
    aud.autoplay = true;
    body.appendChild(aud);
  } else {
    const frame = document.createElement('iframe');
    frame.src = inlineUrl;
    frame.title = file.name;
    body.appendChild(frame);
  }

  $('lightbox-modal').classList.remove('hidden');
}

function closeLightbox() {
  $('lightbox-modal').classList.add('hidden');
  $('lightbox-body').innerHTML = '';
}

function renderFiles() {
  renderBreadcrumbs();
  const query = $('file-search').value.trim().toLowerCase();
  const filteredFolders = query
    ? state.folders.filter((f) => f.name.toLowerCase().includes(query))
    : state.folders;
  const filteredFiles = query
    ? state.files.filter((f) => f.name.toLowerCase().includes(query))
    : state.files;

  const totalBytes = state.files.reduce((sum, f) => sum + f.size, 0);
  $('files-summary').textContent = `${state.folders.length} folder${state.folders.length === 1 ? '' : 's'} · ${state.files.length} file${state.files.length === 1 ? '' : 's'} · ${formatBytes(totalBytes)}`;
  updateZipButton();

  const list = $('files-list');
  list.innerHTML = '';

  if (filteredFolders.length === 0 && filteredFiles.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted small';
    empty.textContent = query ? 'No items match your filter.' : 'This folder is empty.';
    list.appendChild(empty);
    return;
  }

  const noDelete = Boolean(state.info?.permissions?.noDelete || state.info?.permissions?.readOnly);

  for (const folder of filteredFolders) {
    const row = document.createElement('div');
    row.className = 'file-row';

    const main = document.createElement('div');
    main.className = 'file-main';

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'file-check';
    check.checked = state.selectedPaths.has(folder.path);
    check.addEventListener('change', () => {
      if (check.checked) state.selectedPaths.add(folder.path);
      else state.selectedPaths.delete(folder.path);
      updateZipButton();
    });

    const badge = document.createElement('div');
    badge.className = 'file-badge folder-badge';
    badge.textContent = 'DIR';

    const meta = document.createElement('div');
    meta.className = 'file-meta';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'folder-link';
    btn.textContent = folder.name;
    btn.addEventListener('click', () => navigateToDir(folder.path));

    const subEl = document.createElement('div');
    subEl.className = 'file-sub';
    subEl.textContent = 'Folder';

    meta.append(btn, subEl);
    main.append(check, badge, meta);

    const actions = document.createElement('div');
    actions.className = 'file-actions';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn btn-secondary';
    openBtn.textContent = 'Open';
    openBtn.addEventListener('click', () => navigateToDir(folder.path));

    const zipLink = document.createElement('a');
    zipLink.className = 'btn btn-primary';
    zipLink.href = `/api/download-zip?dir=${encodeURIComponent(folder.path)}`;
    zipLink.textContent = 'ZIP';

    actions.append(openBtn, zipLink);
    row.append(main, actions);
    list.appendChild(row);
  }

  for (const file of filteredFiles) {
    const row = document.createElement('div');
    row.className = 'file-row';

    const main = document.createElement('div');
    main.className = 'file-main';

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'file-check';
    check.checked = state.selectedPaths.has(file.path);
    check.addEventListener('change', () => {
      if (check.checked) state.selectedPaths.add(file.path);
      else state.selectedPaths.delete(file.path);
      updateZipButton();
    });

    let visual;
    if (file.mime.startsWith('image/')) {
      visual = document.createElement('img');
      visual.className = 'file-thumb';
      visual.src = `/api/download?name=${encodeURIComponent(file.path)}&inline=1`;
      visual.alt = file.name;
      visual.loading = 'lazy';
    } else {
      visual = document.createElement('div');
      visual.className = 'file-badge';
      visual.textContent = fileBadgeText(file.name, file.mime);
    }

    const meta = document.createElement('div');
    meta.className = 'file-meta';

    const nameEl = document.createElement('div');
    nameEl.className = 'file-name';
    nameEl.textContent = file.name;

    const subEl = document.createElement('div');
    subEl.className = 'file-sub';
    subEl.textContent = `${formatBytes(file.size)} · ${formatDate(file.mtimeMs)}`;

    meta.append(nameEl, subEl);
    main.append(check, visual, meta);

    const actions = document.createElement('div');
    actions.className = 'file-actions';

    if (isPreviewable(file.mime)) {
      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'btn btn-secondary';
      previewBtn.textContent = 'Preview';
      previewBtn.addEventListener('click', () => openLightbox(file));
      actions.appendChild(previewBtn);
    }

    const dlLink = document.createElement('a');
    dlLink.className = 'btn btn-primary';
    dlLink.href = `/api/download?name=${encodeURIComponent(file.path)}`;
    dlLink.download = file.name;
    dlLink.textContent = 'Download';
    actions.appendChild(dlLink);

    if (!noDelete) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        try {
          await apiJson(`/api/files?name=${encodeURIComponent(file.path)}`, { method: 'DELETE' });
          state.selectedPaths.delete(file.path);
          showToast(`Deleted ${file.name}`);
          await loadFiles();
        } catch (err) {
          showToast(err.message);
        }
      });
      actions.appendChild(delBtn);
    }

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

async function navigateToDir(dir) {
  state.currentDir = dir;
  state.selectedPaths.clear();
  await loadFiles();
}

async function loadFiles() {
  const qs = state.currentDir ? `?dir=${encodeURIComponent(state.currentDir)}` : '';
  const data = await apiJson(`/api/files${qs}`);
  state.folders = data.folders || [];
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
  applyInfo(info);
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
  es.addEventListener('files-updated', (e) => {
    loadFiles().catch(() => {});
    try {
      const payload = JSON.parse(e.data);
      if (payload.action === 'upload' && state.activeUploads === 0) {
        playChime();
        showToast(`Received: ${payload.name}`);
      }
    } catch {
      // Ignore parse error
    }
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
  es.addEventListener('info-updated', (e) => {
    try {
      const payload = JSON.parse(e.data);
      applyInfo(payload);
      showToast('Wi-Fi IP updated');
    } catch {
      loadInfo().catch(() => {});
    }
  });
}

function uploadFile(file, subdir = '') {
  const queue = $('upload-queue');
  const item = document.createElement('div');
  item.className = 'upload-item';

  const top = document.createElement('div');
  top.className = 'upload-item-top';

  const nameEl = document.createElement('span');
  nameEl.className = 'upload-name';
  nameEl.textContent = subdir ? `${subdir}/${file.name}` : file.name;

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
  state.activeUploads++;

  const fullSubdir = [state.currentDir, subdir].filter(Boolean).join('/');
  xhr.open('POST', '/api/upload');
  xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
  if (fullSubdir) {
    xhr.setRequestHeader('X-Subdir', encodeURIComponent(fullSubdir));
  }
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');

  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    const pct = Math.round((e.loaded / e.total) * 100);
    const elapsedSec = Math.max((Date.now() - startedAt) / 1000, 0.1);
    const speed = formatBytes(e.loaded / elapsedSec);
    fill.style.width = `${pct}%`;
    statusEl.textContent = `${pct}% · ${speed}/s`;
  };

  const finishUpload = () => {
    state.activeUploads = Math.max(0, state.activeUploads - 1);
  };

  xhr.onload = () => {
    finishUpload();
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
    finishUpload();
    cancelBtn.remove();
    fill.classList.add('error');
    statusEl.textContent = 'Error';
  };

  xhr.onabort = () => {
    finishUpload();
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
    const rel = file.webkitRelativePath || '';
    const subdir = rel.includes('/') ? rel.split('/').slice(0, -1).join('/') : '';
    uploadFile(file, subdir);
  }
}

async function traverseEntry(entry, prefix = '') {
  if (entry.isFile) {
    await new Promise((resolve) => {
      entry.file(
        (file) => {
          uploadFile(file, prefix);
          resolve();
        },
        () => resolve()
      );
    });
    return;
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const readBatch = () =>
      new Promise((resolve) => {
        reader.readEntries(
          async (entries) => {
            if (entries.length === 0) return resolve();
            for (const child of entries) {
              await traverseEntry(child, nextPrefix);
            }
            await readBatch();
            resolve();
          },
          () => resolve()
        );
      });
    await readBatch();
  }
}

async function initApp() {
  showApp();
  await loadInfo();
  await Promise.all([loadFiles(), loadNotes()]);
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
  const folderInput = $('folder-input');

  $('pick-files-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  $('pick-folder-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    folderInput.click();
  });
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
  folderInput.addEventListener('change', () => {
    if (folderInput.files?.length) {
      handleFileList(folderInput.files);
      folderInput.value = '';
    }
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const items = e.dataTransfer?.items;
    if (items && items.length > 0 && items[0].webkitGetAsEntry) {
      for (const item of items) {
        const entry = item.webkitGetAsEntry();
        if (entry) await traverseEntry(entry);
      }
      return;
    }
    if (e.dataTransfer?.files?.length) {
      handleFileList(e.dataTransfer.files);
    }
  });

  $('file-search').addEventListener('input', renderFiles);
  $('refresh-btn').addEventListener('click', () => loadFiles().then(() => showToast('Refreshed')));

  $('download-zip-btn').addEventListener('click', () => {
    const selected = Array.from(state.selectedPaths);
    let url = '/api/download-zip';
    if (selected.length > 0) {
      url += `?files=${encodeURIComponent(selected.join(','))}`;
    } else if (state.currentDir) {
      url += `?dir=${encodeURIComponent(state.currentDir)}`;
    }
    window.location.href = url;
  });

  $('sound-toggle-btn').addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    $('sound-toggle-btn').textContent = `Sound: ${state.soundEnabled ? 'On' : 'Off'}`;
  });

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

  $('lightbox-close-btn').addEventListener('click', closeLightbox);
  $('lightbox-backdrop').addEventListener('click', closeLightbox);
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
