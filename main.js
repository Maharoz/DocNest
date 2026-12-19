'use strict';

const {
  app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, Menu, Tray, Notification, globalShortcut, clipboard, nativeImage,
} = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { pathToFileURL } = require('url');
const { Zip, ZipPassThrough } = require('fflate');
const { extractText, hashFile } = require('./extract');

const META_DIR = '.docnest';
const META_FILE = 'meta.json';
const INDEX_FILE = 'index.json';
const THUMB_DIR = 'thumbs';
const DEFAULT_CATEGORIES = ['Contracts', 'Invoices', 'Reports', 'HR', 'Personal'];
const DEFAULT_RULES = [
  { category: 'Invoices', keywords: ['invoice', 'receipt', 'bill', 'quotation', 'statement', 'payment'] },
  { category: 'Contracts', keywords: ['contract', 'agreement', 'nda', 'lease', 'mou', 'terms'] },
  { category: 'Reports', keywords: ['report', 'summary', 'minutes', 'analysis', 'review'] },
  { category: 'HR', keywords: ['payslip', 'salary', 'offer letter', 'resume', 'cv', 'appraisal', 'onboarding', 'leave'] },
  { category: 'Personal', keywords: ['passport', 'license', 'licence', 'insurance', 'certificate', 'visa', 'nid'] },
];
const IGNORED_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
const INVALID_NAME = /[<>:"/\\|?*\x00-\x1f]/;
const HOTKEY = 'CommandOrControl+Alt+D';
// Windows picks the right size out of the .ico for the taskbar, Alt+Tab, notifications and tray.
const ICON = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const ICON_SMALL = path.join(__dirname, 'assets', 'icon-256.png');

let win = null;
let tray = null;
let config = {};
let root = null;
let meta = { version: 2, docs: {}, rules: DEFAULT_RULES, autoSort: true };
let index = {}; // rel -> { size, mtime, hash, text }
const lowerCache = new Map();
const savers = {};
let watcher = null;
let watchTimer = null;
let quitting = false;
const indexState = { running: false, done: 0, total: 0, queued: false };

/* ---------------------------------------------------------------- config */

const configPath = () => path.join(app.getPath('userData'), 'config.json');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

/* --------------------------------------------------------------- helpers */

const exists = (p) => fsp.access(p).then(() => true, () => false);
const toRel = (abs) => path.relative(root, abs).split(path.sep).join('/');
const send = (channel, ...args) => win && !win.isDestroyed() && win.webContents.send(channel, ...args);

function isInside(abs) {
  const r = path.relative(root, abs);
  return !!r && !r.startsWith('..') && !path.isAbsolute(r);
}

function resolveInside(rel) {
  const abs = path.resolve(root, String(rel || ''));
  if (!isInside(abs)) throw new Error('That location is outside the library.');
  return abs;
}

function validName(name, what = 'Name') {
  const n = String(name || '').trim();
  if (!n) throw new Error(`${what} cannot be empty.`);
  if (n.length > 120) throw new Error(`${what} is too long.`);
  if (INVALID_NAME.test(n)) throw new Error(`${what} cannot contain < > : " / \\ | ? *`);
  if (n.startsWith('.') || n.endsWith('.')) throw new Error(`${what} cannot start or end with a dot.`);
  return n;
}

function categoryDir(category) {
  return category ? resolveInside(validName(category, 'Category name')) : root;
}

async function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  let candidate = path.join(dir, name);
  for (let i = 1; await exists(candidate); i++) candidate = path.join(dir, `${base} (${i})${ext}`);
  return candidate;
}

function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function newMeta(stat) {
  return {
    addedAt: Date.now(),
    createdAt: stat ? stat.birthtimeMs || stat.mtimeMs : Date.now(),
    tags: [], note: '', favorite: false, lastOpened: 0, expires: '',
  };
}

function rekeyMap(map, oldRel, newRel) {
  for (const key of Object.keys(map)) {
    if (key === oldRel || key.startsWith(oldRel + '/')) {
      const nk = newRel + key.slice(oldRel.length);
      map[nk] = map[key];
      delete map[key];
      lowerCache.delete(key);
    }
  }
}

/** Keep tags, notes and the content index attached to a file or folder that moved. */
function rekey(oldRel, newRel) {
  rekeyMap(meta.docs, oldRel, newRel);
  rekeyMap(index, oldRel, newRel);
  saveMeta();
  saveIndex();
}

function dropKeys(rel) {
  for (const map of [meta.docs, index]) {
    for (const key of Object.keys(map)) {
      if (key === rel || key.startsWith(rel + '/')) {
        delete map[key];
        lowerCache.delete(key);
      }
    }
  }
  saveMeta();
  saveIndex();
}

/* --------------------------------------------------------- persistence */

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function scheduleSave(file, getData, delay, immediate) {
  clearTimeout(savers[file]);
  const dir = root;
  const write = () => {
    if (dir && root === dir) writeJsonAtomic(path.join(dir, META_DIR, file), getData());
  };
  if (immediate) write();
  else savers[file] = setTimeout(() => { try { write(); } catch (e) { console.error(e); } }, delay);
}

const saveMeta = (immediate = false) => scheduleSave(META_FILE, () => meta, 250, immediate);
const saveIndex = (immediate = false) => scheduleSave(INDEX_FILE, () => ({ version: 1, files: index }), 3000, immediate);

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(path.join(root, META_DIR, file), 'utf8'));
  } catch {
    return null;
  }
}

async function loadMeta() {
  const data = await readJson(META_FILE);
  meta = {
    version: 2,
    docs: data?.docs || {},
    rules: Array.isArray(data?.rules) ? data.rules : DEFAULT_RULES,
    autoSort: data?.autoSort !== false,
  };
  index = (await readJson(INDEX_FILE))?.files || {};
  lowerCache.clear();
}

/* ------------------------------------------------------------- library */

async function openLibrary(dir) {
  if (root) {
    saveMeta(true);
    saveIndex(true);
  }
  const isNew = !(await exists(path.join(dir, META_DIR, META_FILE)));
  await fsp.mkdir(path.join(dir, META_DIR, THUMB_DIR), { recursive: true });
  if (isNew) {
    const entries = await fsp.readdir(dir);
    // Only seed starter categories into an empty folder, never into an existing one.
    if (entries.filter((e) => e !== META_DIR).length === 0) {
      for (const c of DEFAULT_CATEGORIES) await fsp.mkdir(path.join(dir, c), { recursive: true });
    }
  }
  root = dir;
  await loadMeta();
  if (isNew) saveMeta(true);
  startWatcher();
  runIndexer();
}

async function walk(dir, out) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const lower = e.name.toLowerCase();
    if (e.name.startsWith('.') || e.name.startsWith('~$') || IGNORED_FILES.has(lower)) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) await walk(abs, out);
    else if (e.isFile()) out.push(abs);
  }
}

const normWords = (s) => ' ' + String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';

/** Score each auto-sort rule against some text; keywords match at the start of a word. */
function matchRules(text, categories) {
  const hay = normWords(text);
  let best = null;
  let bestScore = 0;
  for (const rule of meta.rules) {
    if (!categories.has(rule.category)) continue;
    let score = 0;
    for (const kw of rule.keywords) {
      const needle = normWords(kw).trimEnd();
      if (needle.trim().length < 2) continue;
      for (let i = hay.indexOf(needle); i !== -1 && score < 50; i = hay.indexOf(needle, i + 1)) score++;
    }
    if (score > bestScore) {
      best = rule.category;
      bestScore = score;
    }
  }
  return { category: best, score: bestScore };
}

function suggestCategory(rel, name, categories) {
  const byName = matchRules(path.basename(name, path.extname(name)), categories);
  if (byName.category) return { category: byName.category, reason: 'name' };
  const text = index[rel]?.text;
  if (!text) return null;
  const byContent = matchRules(text.slice(0, 20000), categories);
  return byContent.score >= 2 ? { category: byContent.category, reason: 'content' } : null;
}

async function getLibrary() {
  const top = await fsp.readdir(root, { withFileTypes: true });
  const categoryNames = top
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const categorySet = new Set(categoryNames);

  const thumbs = new Set(await fsp.readdir(path.join(root, META_DIR, THUMB_DIR)).catch(() => []));
  const files = [];
  await walk(root, files);

  const seen = new Set();
  let dirty = false;
  const docs = (
    await Promise.all(
      files.map(async (abs) => {
        const st = await fsp.stat(abs).catch(() => null);
        if (!st) return null;
        const rel = toRel(abs);
        seen.add(rel);
        if (!meta.docs[rel]) {
          meta.docs[rel] = newMeta(st);
          dirty = true;
        }
        const m = meta.docs[rel];
        const ix = index[rel];
        const fresh = ix && ix.size === st.size && ix.mtime === st.mtimeMs;
        const hash = fresh ? ix.hash : null;
        const parts = rel.split('/');
        const category = parts.length > 1 ? parts[0] : '';
        const name = path.basename(abs);
        return {
          id: rel,
          name,
          base: path.basename(abs, path.extname(abs)),
          ext: path.extname(abs).slice(1).toLowerCase(),
          category,
          folder: parts.slice(1, -1).join('/'),
          size: st.size,
          modified: st.mtimeMs,
          added: m.addedAt,
          lastOpened: m.lastOpened || 0,
          tags: m.tags || [],
          note: m.note || '',
          favorite: !!m.favorite,
          expires: m.expires || '',
          hash,
          hasText: !!(fresh && ix.text),
          thumb: hash && thumbs.has(hash + '.jpg') ? pathToFileURL(path.join(root, META_DIR, THUMB_DIR, hash + '.jpg')).href : null,
          suggest: category ? null : suggestCategory(rel, name, categorySet),
          path: abs,
          url: pathToFileURL(abs).href,
        };
      })
    )
  ).filter(Boolean);

  // Forget metadata for files that no longer exist on disk.
  for (const key of Object.keys(meta.docs)) {
    if (!seen.has(key)) {
      delete meta.docs[key];
      dirty = true;
    }
  }
  if (dirty) saveMeta();

  const counts = {};
  for (const d of docs) counts[d.category] = (counts[d.category] || 0) + 1;

  return {
    root,
    categories: categoryNames.map((name) => ({ name, count: counts[name] || 0 })),
    docs,
    indexing: { running: indexState.running, done: indexState.done, total: indexState.total },
  };
}

/* ------------------------------------------------------ content indexer */

async function runIndexer() {
  if (indexState.running) {
    indexState.queued = true;
    return;
  }
  indexState.running = true;
  const startRoot = root;
  try {
    const files = [];
    await walk(root, files);
    const present = new Set();
    const todo = [];
    for (const abs of files) {
      const st = await fsp.stat(abs).catch(() => null);
      if (!st) continue;
      const rel = toRel(abs);
      present.add(rel);
      const e = index[rel];
      if (!e || e.size !== st.size || e.mtime !== st.mtimeMs) todo.push({ abs, rel, st });
    }
    for (const key of Object.keys(index)) {
      if (!present.has(key)) {
        delete index[key];
        lowerCache.delete(key);
      }
    }

    indexState.done = 0;
    indexState.total = todo.length;
    if (todo.length) send('index:progress', { ...indexState });

    for (const { abs, rel, st } of todo) {
      if (root !== startRoot) return;
      let hash = null;
      let text = '';
      try {
        hash = await hashFile(abs);
        text = await extractText(abs, path.extname(abs).slice(1).toLowerCase(), st.size);
      } catch {
        // Unreadable or malformed file: keep the hash so duplicates still work, skip the text.
      }
      if (root !== startRoot) return;
      index[rel] = { size: st.size, mtime: st.mtimeMs, hash, text };
      lowerCache.delete(rel);
      indexState.done++;
      if (indexState.done % 5 === 0 || indexState.done === todo.length) {
        send('index:progress', { ...indexState });
        saveIndex();
      }
    }
    saveIndex();
  } catch (e) {
    console.error('Indexer failed', e);
  } finally {
    indexState.running = false;
    if (root === startRoot && indexState.total) {
      send('index:progress', { ...indexState });
      send('lib:changed');
    }
    indexState.total = 0;
    if (indexState.queued) {
      indexState.queued = false;
      runIndexer();
    }
  }
}

function searchContent(query) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!terms.length) return [];
  const results = [];
  for (const [rel, e] of Object.entries(index)) {
    if (!e.text) continue;
    let lower = lowerCache.get(rel);
    if (!lower) {
      lower = e.text.toLowerCase();
      lowerCache.set(rel, lower);
    }
    const m = meta.docs[rel] || {};
    const hay = `${rel} ${(m.tags || []).join(' ')} ${m.note || ''}`.toLowerCase();
    if (!terms.every((t) => hay.includes(t) || lower.includes(t))) continue;
    const term = terms.find((t) => lower.includes(t));
    if (!term) continue; // a pure name/tag match; the window finds those itself
    const i = lower.indexOf(term);
    const start = Math.max(0, i - 50);
    const end = Math.min(e.text.length, i + term.length + 110);
    const snippet = (start > 0 ? '…' : '') + e.text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < e.text.length ? '…' : '');
    results.push({ id: rel, snippet });
    if (results.length >= 1000) break;
  }
  return results;
}

/* --------------------------------------------------------------- import */

async function findDuplicate(abs, size) {
  const candidates = Object.entries(index).filter(([, e]) => e.size === size && e.hash);
  if (!candidates.length) return null;
  const hash = await hashFile(abs);
  const hit = candidates.find(([, e]) => e.hash === hash);
  return hit ? hit[0] : null;
}

async function importPaths(paths, category, allowAutoSort = true) {
  const target = categoryDir(category);
  await fsp.mkdir(target, { recursive: true });
  const result = { imported: 0, skipped: 0, moved: 0, duplicates: [], sorted: {} };
  const categories = new Set((await fsp.readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name));

  for (const src of paths || []) {
    try {
      const abs = path.resolve(String(src));
      const st = await fsp.stat(abs);

      if (isInside(abs) || abs === root) {
        // A file dragged from DocNest itself onto a category: move it there.
        if (!st.isFile() || path.dirname(abs) === target) continue;
        const dest = await uniquePath(target, path.basename(abs));
        await fsp.rename(abs, dest);
        rekey(toRel(abs), toRel(dest));
        result.moved++;
        continue;
      }

      if (st.isDirectory()) {
        const dest = await uniquePath(target, path.basename(abs));
        await fsp.cp(abs, dest, { recursive: true });
        const inner = [];
        await walk(dest, inner);
        for (const f of inner) meta.docs[toRel(f)] = newMeta(await fsp.stat(f).catch(() => null));
        result.imported += inner.length;
        continue;
      }

      const dup = await findDuplicate(abs, st.size);
      if (dup) {
        result.duplicates.push({ name: path.basename(abs), existing: dup });
        continue;
      }

      let dir = target;
      if (!category && meta.autoSort && allowAutoSort) {
        const m = matchRules(path.basename(abs, path.extname(abs)), categories);
        if (m.category) {
          dir = categoryDir(m.category);
          result.sorted[m.category] = (result.sorted[m.category] || 0) + 1;
        }
      }
      const dest = await uniquePath(dir, path.basename(abs));
      await fsp.copyFile(abs, dest);
      meta.docs[toRel(dest)] = newMeta(st);
      result.imported++;
    } catch (e) {
      console.error('Import failed for', src, e);
      result.skipped++;
    }
  }
  saveMeta();
  runIndexer();
  return result;
}

/* --------------------------------------------------------------- backup */

function zipFiles(files, dest) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    const zip = new Zip();
    let failed = false;
    const fail = (err) => {
      if (failed) return;
      failed = true;
      out.destroy();
      fs.promises.unlink(dest).catch(() => {});
      reject(err);
    };
    zip.ondata = (err, chunk, final) => {
      if (err) return fail(err);
      out.write(chunk);
      if (final) out.end();
    };
    out.on('finish', () => !failed && resolve());
    out.on('error', fail);

    (async () => {
      for (const abs of files) {
        const st = await fsp.stat(abs);
        // Office files and PDFs are already compressed, so store them as-is: fast and safe for big libraries.
        const entry = new ZipPassThrough(toRel(abs));
        entry.mtime = st.mtime;
        zip.add(entry);
        for await (const chunk of fs.createReadStream(abs)) {
          if (failed) return;
          entry.push(chunk);
          if (out.writableNeedDrain) await new Promise((r) => out.once('drain', r));
        }
        entry.push(new Uint8Array(0), true);
      }
      zip.end();
    })().catch(fail);
  });
}

/* ------------------------------------------------------------ reminders */

function checkReminders() {
  if (!root || !Notification.isSupported()) return;
  const today = localDate();
  if (config.lastReminder === today) return;
  const soonLimit = localDate(new Date(Date.now() + 7 * 864e5));
  let expired = 0;
  let soon = 0;
  for (const m of Object.values(meta.docs)) {
    if (!m.expires) continue;
    if (m.expires < today) expired++;
    else if (m.expires <= soonLimit) soon++;
  }
  if (!expired && !soon) return;
  const parts = [];
  if (soon) parts.push(`${soon} document${soon === 1 ? '' : 's'} expire${soon === 1 ? 's' : ''} within 7 days`);
  if (expired) parts.push(`${expired} ${expired === 1 ? 'has' : 'have'} already expired`);
  const n = new Notification({ title: 'DocNest reminder', body: parts.join(' and ') + '.', icon: ICON });
  n.on('click', () => {
    showWindow();
    send('app:command', 'nav:expiring');
  });
  n.show();
  config.lastReminder = today;
  saveConfig();
}

/* -------------------------------------------------------------- watcher */

function startWatcher() {
  if (watcher) watcher.close();
  try {
    watcher = fs.watch(root, { recursive: true }, (_event, filename) => {
      if (filename && String(filename).startsWith(META_DIR)) return;
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        send('lib:changed');
        runIndexer();
      }, 600);
    });
  } catch (e) {
    console.error('Watcher unavailable', e);
  }
}

/* ------------------------------------------------------------------ IPC */

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => fn(...args));
}

function registerIpc() {
  handle('lib:get', getLibrary);
  handle('lib:search', (q) => searchContent(q));
  handle('lib:import', (paths, category, allowAutoSort) => importPaths(paths, category, allowAutoSort !== false));

  handle('lib:pick-import', async (category, allowAutoSort) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Add documents to DocNest',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Documents', extensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'txt', 'rtf', 'odt', 'ods', 'odp', 'md'] },
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled) return null;
    return importPaths(res.filePaths, category, allowAutoSort !== false);
  });

  handle('doc:open', async (id) => {
    const err = await shell.openPath(resolveInside(id));
    if (err) throw new Error(err);
    if (meta.docs[id]) {
      meta.docs[id].lastOpened = Date.now();
      saveMeta();
    }
  });

  handle('doc:reveal', (id) => shell.showItemInFolder(resolveInside(id)));

  handle('doc:copy-path', (ids) => clipboard.writeText(ids.map(resolveInside).join('\r\n')));

  handle('doc:rename', async (id, newName) => {
    const abs = resolveInside(id);
    const name = validName(newName, 'File name');
    const dest = path.join(path.dirname(abs), name);
    if (dest === abs) return id;
    if (dest.toLowerCase() !== abs.toLowerCase() && (await exists(dest))) throw new Error(`"${name}" already exists here.`);
    await fsp.rename(abs, dest);
    const newId = toRel(dest);
    rekey(id, newId);
    return newId;
  });

  handle('doc:move', async (id, category) => {
    const abs = resolveInside(id);
    const target = categoryDir(category);
    await fsp.mkdir(target, { recursive: true });
    if (path.dirname(abs) === target) return id;
    const dest = await uniquePath(target, path.basename(abs));
    await fsp.rename(abs, dest);
    const newId = toRel(dest);
    rekey(id, newId);
    return newId;
  });

  handle('doc:delete', async (id) => {
    await shell.trashItem(resolveInside(id));
    dropKeys(id);
  });

  handle('doc:meta', (id, patch) => {
    resolveInside(id);
    const m = meta.docs[id] || (meta.docs[id] = newMeta());
    if (Array.isArray(patch.tags)) {
      m.tags = [...new Set(patch.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 30);
    }
    if (typeof patch.note === 'string') m.note = patch.note.slice(0, 10000);
    if (typeof patch.favorite === 'boolean') m.favorite = patch.favorite;
    if (typeof patch.expires === 'string' && (patch.expires === '' || /^\d{4}-\d{2}-\d{2}$/.test(patch.expires))) {
      m.expires = patch.expires;
      if (config.lastReminder) {
        delete config.lastReminder; // re-check reminders with the new date
        saveConfig();
      }
    }
    saveMeta();
  });

  handle('doc:read-text', async (id) => {
    const fh = await fsp.open(resolveInside(id), 'r');
    try {
      const buf = Buffer.alloc(64 * 1024);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await fh.close();
    }
  });

  handle('doc:read-bytes', async (id) => {
    const abs = resolveInside(id);
    const st = await fsp.stat(abs);
    if (st.size > 40 * 1024 * 1024) throw new Error('File too large to preview.');
    return fsp.readFile(abs);
  });

  handle('doc:save-thumb', async (id, dataUrl) => {
    const hash = index[id]?.hash;
    const prefix = 'data:image/jpeg;base64,';
    if (!hash || typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) return null;
    const file = path.join(root, META_DIR, THUMB_DIR, hash + '.jpg');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, Buffer.from(dataUrl.slice(prefix.length), 'base64'));
    return pathToFileURL(file).href;
  });

  ipcMain.on('doc:drag-out', (event, ids) => {
    try {
      const files = (Array.isArray(ids) ? ids : [ids]).map(resolveInside);
      if (!files.length) return;
      const icon = nativeImage.createFromPath(ICON_SMALL).resize({ width: 48, height: 48 });
      event.sender.startDrag({ file: files[0], files, icon });
    } catch (e) {
      console.error('Drag failed', e);
    }
  });

  handle('cat:create', async (name) => {
    const dir = categoryDir(name);
    if (await exists(dir)) throw new Error('A category with that name already exists.');
    await fsp.mkdir(dir);
  });

  handle('cat:rename', async (oldName, newName) => {
    const from = categoryDir(oldName);
    const to = categoryDir(newName);
    if (from === to) return;
    if (from.toLowerCase() !== to.toLowerCase() && (await exists(to))) throw new Error('A category with that name already exists.');
    await fsp.rename(from, to);
    rekey(toRel(from), toRel(to));
    for (const r of meta.rules) if (r.category === oldName) r.category = newName;
    saveMeta();
  });

  handle('cat:delete', async (name) => {
    const dir = categoryDir(name);
    await shell.trashItem(dir);
    dropKeys(toRel(dir));
  });

  handle('app:settings', () => ({
    root,
    theme: config.theme || 'system',
    version: app.getVersion(),
    closeToTray: !!config.closeToTray,
    autoSort: meta.autoSort,
    rules: meta.rules,
    hotkey: config.hotkeyOk === false ? null : 'Ctrl + Alt + D',
  }));

  handle('app:set-setting', (key, value) => {
    if (key === 'closeToTray') {
      config.closeToTray = !!value;
      saveConfig();
    } else if (key === 'autoSort') {
      meta.autoSort = !!value;
      saveMeta();
    }
  });

  handle('app:set-rules', (rules) => {
    if (!Array.isArray(rules)) return;
    meta.rules = rules
      .map((r) => ({
        category: String(r.category || '').trim(),
        keywords: [...new Set((r.keywords || []).map((k) => String(k).trim().toLowerCase()).filter(Boolean))].slice(0, 40),
      }))
      .filter((r) => r.category && r.keywords.length)
      .slice(0, 50);
    saveMeta();
  });

  handle('app:open-library', () => shell.openPath(root));

  handle('app:change-library', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose a folder for your DocNest library',
      defaultPath: root,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    await openLibrary(res.filePaths[0]);
    config.libraryPath = root;
    saveConfig();
    return root;
  });

  handle('app:backup', async () => {
    const res = await dialog.showSaveDialog(win, {
      title: 'Back up your DocNest library',
      defaultPath: path.join(app.getPath('documents'), `DocNest Backup ${localDate()}.zip`),
      filters: [{ name: 'Zip archive', extensions: ['zip'] }],
    });
    if (res.canceled || !res.filePath) return null;
    if (isInside(res.filePath)) throw new Error('Save the backup outside the library folder.');
    saveMeta(true);
    const files = [];
    await walk(root, files);
    files.push(path.join(root, META_DIR, META_FILE));
    await zipFiles(files, res.filePath);
    shell.showItemInFolder(res.filePath);
    return { path: res.filePath, count: files.length - 1 };
  });

  handle('app:set-theme', (theme) => {
    if (!['system', 'light', 'dark'].includes(theme)) return;
    config.theme = theme;
    saveConfig();
    nativeTheme.themeSource = theme;
    updateTitleBar();
  });
}

/* --------------------------------------------------------------- window */

function titleBarColors() {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#11131a', symbolColor: '#e6e8ef' }
    : { color: '#f6f7fb', symbolColor: '#1f2433' };
}

function updateTitleBar() {
  if (win && !win.isDestroyed()) win.setTitleBarOverlay({ ...titleBarColors(), height: 48 });
}

function showWindow() {
  if (!win || win.isDestroyed()) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 620,
    title: 'DocNest',
    icon: ICON,
    backgroundColor: titleBarColors().color,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...titleBarColors(), height: 48 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true, // built-in PDF viewer for previews
    },
  });

  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    setTimeout(checkReminders, 4000);
  });

  win.on('close', (e) => {
    if (config.closeToTray && !quitting) {
      e.preventDefault();
      win.hide();
    }
  });

  // Never let the app window navigate away or open web pages inside itself.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function createTray() {
  tray = new Tray(process.platform === 'win32' ? ICON : nativeImage.createFromPath(ICON_SMALL).resize({ width: 32, height: 32 }));
  tray.setToolTip('DocNest');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open DocNest', click: showWindow },
      { label: 'Search documents', click: () => { showWindow(); send('app:command', 'focus-search'); } },
      { label: 'Add documents…', click: () => { showWindow(); send('app:command', 'import'); } },
      { type: 'separator' },
      { label: 'Quit DocNest', click: () => { quitting = true; app.quit(); } },
    ])
  );
  tray.on('click', showWindow);
}

/* ------------------------------------------------------------ lifecycle */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.docnest.app');
    Menu.setApplicationMenu(null);
    config = loadConfig();
    nativeTheme.themeSource = config.theme || 'system';
    nativeTheme.on('updated', updateTitleBar);

    const libraryPath = process.env.DOCNEST_LIBRARY || config.libraryPath || path.join(app.getPath('documents'), 'DocNest Library');
    await openLibrary(libraryPath);
    if (!process.env.DOCNEST_LIBRARY) {
      config.libraryPath = root;
      saveConfig();
    }

    registerIpc();
    createWindow();
    createTray();

    const ok = globalShortcut.register(HOTKEY, () => {
      showWindow();
      send('app:command', 'focus-search');
    });
    config.hotkeyOk = ok;
    setInterval(checkReminders, 60 * 60 * 1000);
  });

  app.on('before-quit', () => {
    quitting = true;
    if (root) {
      saveMeta(true);
      saveIndex(true);
    }
    if (watcher) watcher.close();
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
