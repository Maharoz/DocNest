'use strict';

const api = window.docnest;
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const state = {
  lib: null,
  view: 'all', // all | recent | favorites | unsorted | expiring | duplicates | cat:<name>
  query: '',
  hits: new Map(), // content-search hits for hitsQuery: id -> snippet
  hitsQuery: '',
  tag: null,
  type: null,
  sort: localStorage.getItem('sort') || 'added',
  dir: localStorage.getItem('dir') || 'desc',
  layout: localStorage.getItem('layout') || 'grid',
  selected: null, // the focused document
  multi: new Set(), // every selected document, including `selected`
  anchor: null, // start of a Shift+click range
  indexing: null,
};

/* ------------------------------------------------------------- file types */

const TYPES = [
  { exts: ['pdf'], label: 'PDF', color: '#e5484d' },
  { exts: ['doc', 'docx', 'docm', 'odt', 'rtf', 'dot', 'dotx'], label: 'Word', color: '#2f6fe4' },
  { exts: ['xls', 'xlsx', 'xlsm', 'ods', 'csv'], label: 'Excel', color: '#1f9d55' },
  { exts: ['ppt', 'pptx', 'odp', 'pps', 'ppsx'], label: 'Slides', color: '#e8711c' },
  { exts: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'tif', 'tiff', 'heic'], label: 'Image', color: '#9b51e0' },
  { exts: ['txt', 'md', 'log', 'json', 'xml', 'html', 'htm'], label: 'Text', color: '#64748b' },
  { exts: ['zip', 'rar', '7z', 'tar', 'gz'], label: 'Archive', color: '#a16207' },
  { exts: ['msg', 'eml'], label: 'Email', color: '#0891b2' },
];
const OTHER = { label: 'Other', color: '#8a90a2' };
const typeOf = (ext) => TYPES.find((t) => t.exts.includes(ext)) || OTHER;
const isImage = (ext) => ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext);
const isText = (ext) => ['txt', 'md', 'log', 'json', 'xml', 'csv'].includes(ext);

const CAT_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#84cc16'];
function catColor(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CAT_COLORS[h % CAT_COLORS.length];
}

function fileIcon(ext) {
  const t = typeOf(ext);
  const label = esc((ext || '?').slice(0, 4).toUpperCase());
  return `<svg class="ficon" viewBox="0 0 48 60" style="stroke:none">
    <path d="M6 0h26l16 16v38a6 6 0 0 1-6 6H6a6 6 0 0 1-6-6V6a6 6 0 0 1 6-6z" fill="${t.color}"/>
    <path d="M32 0v10a6 6 0 0 0 6 6h10z" fill="#fff" opacity=".35"/>
    <text x="24" y="44" text-anchor="middle" font-family="Segoe UI, sans-serif" font-weight="700" font-size="${label.length > 3 ? 10 : 12}" fill="#fff">${label}</text>
  </svg>`;
}

const ICONS = {
  star: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  wand: '<svg viewBox="0 0 24 24"><path d="M15 4V2M15 10V8M11 6h2M17 6h2M4 20L14 10"/><path d="M19 13v2M18 14h2"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
};

/* ---------------------------------------------------------------- helpers */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function fmtSize(b) {
  if (b < 1024) return `${b} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
  return `${b.toFixed(b < 10 ? 1 : 0)} ${u[i]}`;
}

function fmtDate(ms, long = false) {
  if (!ms) return '—';
  const d = new Date(ms);
  const now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return long ? `Today, ${time}` : time;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return long ? `Yesterday, ${time}` : 'Yesterday';
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts) + (long ? `, ${time}` : '');
}

/** How a document's expiry date stands today. */
function expiryInfo(d) {
  if (!d.expires) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(d.expires + 'T00:00:00') - today) / 864e5);
  const date = new Date(d.expires + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  if (days < 0) return { cls: 'expired', days, short: 'Expired', text: `Expired ${-days} day${days === -1 ? '' : 's'} ago (${date})` };
  if (days === 0) return { cls: 'expired', days, short: 'Expires today', text: `Expires today (${date})` };
  if (days <= 30) return { cls: 'soon', days, short: `${days}d left`, text: `Expires in ${days} day${days === 1 ? '' : 's'} (${date})` };
  return { cls: 'later', days, short: date, text: `Expires ${date}` };
}

function highlight(text, query) {
  let html = esc(text);
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1).map(esc);
  for (const t of terms.sort((a, b) => b.length - a.length)) {
    html = html.replace(new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![^<]*>)`, 'gi'), '<mark>$1</mark>');
  }
  return html;
}

const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

async function run(fn, success) {
  try {
    const out = await fn();
    if (success) toast(typeof success === 'function' ? success(out) : success);
    return out;
  } catch (e) {
    toast(cleanErr(e), 'error');
    return undefined;
  }
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 220); }, kind === 'error' ? 4500 : 2600);
}

const docById = (id) => state.lib?.docs.find((d) => d.id === id);
const currentCategory = () => (state.view.startsWith('cat:') ? state.view.slice(4) : '');
const categoryLabel = (c) => c || 'Unsorted';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const selectedIds = () => [...state.multi].filter((id) => docById(id));

/* ---------------------------------------------------------------- modal */

function modal({ title, text = '', html = '', input = null, ok = 'OK', cancel = 'Cancel', danger = false, validate }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal" role="dialog">
      <h2>${esc(title)}</h2>
      ${text ? `<p>${esc(text)}</p>` : ''}${html}
      ${input ? `<input type="text" spellcheck="false" placeholder="${esc(input.placeholder || '')}"><div class="err"></div>` : ''}
      <div class="modal-actions">
        ${cancel ? `<button class="btn" data-act="cancel">${esc(cancel)}</button>` : ''}
        ${ok ? `<button class="btn ${danger ? 'danger solid' : 'primary'}" data-act="ok">${esc(ok)}</button>` : ''}
      </div></div>`;
    $('#modalRoot').appendChild(back);
    const field = $('input[type=text]', back);
    const close = (val) => { back.remove(); document.removeEventListener('keydown', onKey, true); resolve(val); };
    const submit = () => {
      if (!field) return close(true);
      const v = field.value.trim();
      const err = validate ? validate(v) : (!v ? 'Please enter a name.' : '');
      if (err) { $('.err', back).textContent = err; field.focus(); return; }
      close(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && (field ? document.activeElement === field : true)) { e.preventDefault(); e.stopPropagation(); submit(); }
    };
    document.addEventListener('keydown', onKey, true);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
    back.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'cancel') close(null);
      if (act === 'ok') submit();
    });
    if (field) {
      field.value = input.value || '';
      setTimeout(() => { field.focus(); field.setSelectionRange(0, input.selectEnd ?? field.value.length); });
    } else {
      setTimeout(() => $('[data-act=ok]', back)?.focus());
    }
  });
}

function popupMenu(x, y, items) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon || ''}${esc(it.label)}</button>`).join('');
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  m.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    closeMenu();
    items[+b.dataset.i].run();
  });
  setTimeout(() => document.addEventListener('mousedown', outsideMenu));
}
function outsideMenu(e) { if (!e.target.closest('.menu')) closeMenu(); }
function closeMenu() { $('.menu')?.remove(); document.removeEventListener('mousedown', outsideMenu); }

/* ----------------------------------------------------------------- data */

async function refresh() {
  const lib = await run(() => api.getLibrary());
  if (!lib) return;
  state.lib = lib;
  if (state.view.startsWith('cat:') && !lib.categories.some((c) => c.name === currentCategory())) state.view = 'all';
  if (state.selected && !docById(state.selected)) state.selected = null;
  state.multi = new Set([...state.multi].filter((id) => docById(id)));
  if (state.selected) state.multi.add(state.selected);
  setIndexing(lib.indexing);
  render();
  if (state.query) runSearch();
}

function duplicateGroups() {
  const by = new Map();
  for (const d of state.lib.docs) {
    if (!d.hash || !d.size) continue;
    if (!by.has(d.hash)) by.set(d.hash, []);
    by.get(d.hash).push(d);
  }
  return [...by.values()].filter((g) => g.length > 1).sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1));
}

function recentScore(d) { return Math.max(d.lastOpened || 0, d.added || 0); }

function metaMatches(d, terms) {
  const hay = `${d.name} ${d.category} ${d.folder} ${d.tags.join(' ')} ${d.note} ${typeOf(d.ext).label}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

function docsInView({ ignoreTag = false, ignoreType = false } = {}) {
  if (!state.lib) return [];
  let docs = state.lib.docs;
  const v = state.view;
  if (v === 'favorites') docs = docs.filter((d) => d.favorite);
  else if (v === 'unsorted') docs = docs.filter((d) => !d.category);
  else if (v === 'recent') docs = [...docs].sort((a, b) => recentScore(b) - recentScore(a)).slice(0, 40);
  else if (v === 'expiring') docs = docs.filter((d) => d.expires).sort((a, b) => a.expires.localeCompare(b.expires));
  else if (v === 'duplicates') docs = duplicateGroups().flat();
  else if (v.startsWith('cat:')) docs = docs.filter((d) => d.category === v.slice(4));

  const q = state.query.trim().toLowerCase();
  if (q) {
    const terms = q.split(/\s+/);
    const hits = state.hitsQuery === state.query ? state.hits : new Map();
    docs = docs.filter((d) => metaMatches(d, terms) || hits.has(d.id));
  }
  if (!ignoreTag && state.tag) docs = docs.filter((d) => d.tags.includes(state.tag));
  if (!ignoreType && state.type) docs = docs.filter((d) => typeOf(d.ext).label === state.type);

  if (!['recent', 'expiring', 'duplicates'].includes(v)) {
    const k = state.sort;
    const mul = state.dir === 'asc' ? 1 : -1;
    docs = [...docs].sort((a, b) => {
      let r;
      if (k === 'name') r = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      else if (k === 'type') r = typeOf(a.ext).label.localeCompare(typeOf(b.ext).label) || a.name.localeCompare(b.name);
      else r = (a[k] || 0) - (b[k] || 0);
      return r * mul;
    });
  }
  return docs;
}

/* --------------------------------------------------------- content search */

let searchTimer;
function runSearch() {
  clearTimeout(searchTimer);
  const q = state.query.trim();
  if (!q) { state.hits = new Map(); state.hitsQuery = ''; return; }
  searchTimer = setTimeout(async () => {
    const results = await api.search(q).catch(() => []);
    if (state.query.trim() !== q) return;
    state.hits = new Map(results.map((r) => [r.id, r.snippet]));
    state.hitsQuery = state.query;
    renderFilters();
    renderContent();
  }, 160);
}

function setIndexing(info) {
  state.indexing = info;
  const el = $('#indexStatus');
  if (info && info.running && info.total) {
    el.classList.remove('hidden');
    $('#indexText').textContent = `Reading document contents… ${info.done}/${info.total}`;
  } else {
    el.classList.add('hidden');
  }
}

/* ------------------------------------------------------------ thumbnails */

let pdfjsPromise = null;
const thumbQueue = [];
const thumbFailed = new Set();
let thumbBusy = false;

function loadPdfjs() {
  pdfjsPromise ||= import('./vendor/pdf.min.mjs').then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', location.href).href;
    return m;
  });
  return pdfjsPromise;
}

function queueThumbs(docs) {
  for (const d of docs) {
    if (d.ext === 'pdf' && !d.thumb && d.hash && d.size < 40e6 && !thumbFailed.has(d.hash) && !thumbQueue.includes(d.id)) thumbQueue.push(d.id);
  }
  pumpThumbs();
}

async function pumpThumbs() {
  if (thumbBusy) return;
  thumbBusy = true;
  while (thumbQueue.length) {
    const d = docById(thumbQueue.shift());
    if (!d || d.thumb) continue;
    try {
      const url = await makePdfThumb(d);
      if (url) {
        d.thumb = url;
        for (const d2 of state.lib.docs) if (d2.hash === d.hash) d2.thumb = url;
        $$(`#content [data-id] .thumb`).forEach((t) => {
          const doc = docById(t.parentElement.dataset.id);
          if (doc && doc.thumb === url && !t.querySelector('img.page')) t.innerHTML = thumbFor(doc) + badgeFor(doc);
        });
      } else thumbFailed.add(d.hash);
    } catch (e) {
      console.warn('Thumbnail failed', d.name, e);
      thumbFailed.add(d.hash);
    }
  }
  thumbBusy = false;
}

async function makePdfThumb(d) {
  const pdfjs = await loadPdfjs();
  const data = await api.readBytes(d.id);
  const task = pdfjs.getDocument({ data, isEvalSupported: false });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 360 / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.min(Math.ceil(viewport.height), 480);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return api.saveThumb(d.id, canvas.toDataURL('image/jpeg', 0.82));
  } finally {
    task.destroy();
  }
}

/* --------------------------------------------------------------- render */

function render() {
  renderSidebar();
  renderTopbar();
  renderFilters();
  renderContent();
  renderDetails();
}

function renderSidebar() {
  const { docs, categories } = state.lib;
  const exp = docs.map(expiryInfo).filter(Boolean);
  const urgent = exp.filter((e) => e.days <= 30).length;
  const counts = {
    all: docs.length,
    recent: '',
    favorites: docs.filter((d) => d.favorite).length,
    unsorted: docs.filter((d) => !d.category).length,
    expiring: urgent || '',
    duplicates: duplicateGroups().length,
  };
  for (const [k, v] of Object.entries(counts)) $(`[data-count="${k}"]`).textContent = v || '';
  const expEl = $('[data-count="expiring"]');
  expEl.className = exp.some((e) => e.cls === 'expired') ? 'alert' : urgent ? 'warn' : '';
  $$('#smartNav .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));

  $('#catNav').innerHTML = categories.length
    ? categories.map((c) => `
      <button class="nav-item drop-target ${state.view === 'cat:' + c.name ? 'active' : ''}" data-view="cat:${esc(c.name)}" data-category="${esc(c.name)}">
        <i class="cat-dot" style="background:${catColor(c.name)}"></i>
        <span>${esc(c.name)}</span><em>${c.count || ''}</em>
        <span class="cat-menu" data-cat-menu="${esc(c.name)}" title="Category options">${ICONS.dots}</span>
      </button>`).join('')
    : '<div class="lib-stats" style="padding:8px 10px">No categories yet.</div>';

  const total = docs.reduce((s, d) => s + d.size, 0);
  const byType = {};
  for (const d of docs) { const t = typeOf(d.ext); byType[t.label] = byType[t.label] || { color: t.color, size: 0 }; byType[t.label].size += d.size; }
  const bars = Object.values(byType).sort((a, b) => b.size - a.size)
    .map((t) => `<i style="width:${total ? (t.size / total) * 100 : 0}%;background:${t.color}"></i>`).join('');
  $('#libStats').innerHTML = `${plural(docs.length, 'document')} · ${fmtSize(total)}<div class="bar">${bars}</div>`;
}

const VIEW_TITLES = { all: 'All documents', recent: 'Recent', favorites: 'Favorites', unsorted: 'Unsorted', expiring: 'Expiring & due', duplicates: 'Duplicates' };

function renderTopbar() {
  $('#viewTitle').textContent = VIEW_TITLES[state.view] || state.view.slice(4);
  $('#sortSel').value = state.sort;
  $('#sortSel').disabled = ['recent', 'expiring', 'duplicates'].includes(state.view);
  $('#sortDirBtn').style.transform = state.dir === 'asc' ? 'scaleY(-1)' : '';
  $$('#layoutSeg button').forEach((b) => b.classList.toggle('active', b.dataset.layout === state.layout));
}

function renderFilters() {
  const typeCounts = {};
  for (const d of docsInView({ ignoreType: true, ignoreTag: true })) {
    const t = typeOf(d.ext);
    (typeCounts[t.label] ||= { color: t.color, n: 0 }).n++;
  }
  const tagCounts = {};
  for (const d of docsInView({ ignoreTag: true })) for (const t of d.tags) tagCounts[t] = (tagCounts[t] || 0) + 1;
  const types = Object.entries(typeCounts).sort((a, b) => b[1].n - a[1].n);
  const tags = Object.keys(tagCounts).sort();
  if (state.type && !typeCounts[state.type]) state.type = null;
  if (state.tag && !tags.includes(state.tag)) state.tag = null;

  const typeHtml = types.length > 1 || state.type
    ? types.map(([label, t]) => `<button class="chip ${state.type === label ? 'active' : ''}" data-type="${esc(label)}"><i class="sw" style="background:${t.color}"></i>${esc(label)} <span style="opacity:.6">${t.n}</span></button>`).join('')
    : '';
  const tagHtml = tags.map((t) => `<button class="chip ${state.tag === t ? 'active' : ''}" data-tag="${esc(t)}">#${esc(t)} <span style="opacity:.6">${tagCounts[t]}</span></button>`).join('');
  $('#filterBar').innerHTML = typeHtml + (typeHtml && tagHtml ? '<i class="sep"></i>' : '') + tagHtml;
}

function thumbFor(d) {
  if (isImage(d.ext)) return `<img class="photo" loading="lazy" src="${esc(d.url)}" alt="">`;
  if (d.thumb) return `<img class="page" loading="lazy" src="${esc(d.thumb)}" alt="">`;
  return fileIcon(d.ext);
}

function badgeFor(d) {
  const e = expiryInfo(d);
  return e && (e.cls !== 'later' || state.view === 'expiring') ? `<span class="badge ${e.cls}">${esc(e.short)}</span>` : '';
}

function cardHtml(d) {
  const snippet = state.query && state.hits.get(d.id);
  const multi = state.multi.size > 1 && state.multi.has(d.id);
  return `<div class="card ${d.id === state.selected ? 'selected' : ''} ${multi ? 'multi' : ''}" data-id="${esc(d.id)}" draggable="true" title="${esc(d.name)}">
    <div class="thumb">${thumbFor(d)}${badgeFor(d)}</div>
    ${multi ? `<span class="check">${ICONS.check}</span>` : ''}
    <div class="card-name">${state.query ? highlight(d.base, state.query) : esc(d.base)}</div>
    <div class="card-meta">${esc(typeOf(d.ext).label)}<i class="dot"></i>${state.view === 'expiring' && d.expires ? esc(expiryInfo(d).text.replace(/ \(.*\)$/, '')) : `${fmtSize(d.size)}<i class="dot"></i>${state.view === 'all' || state.view === 'recent' || state.view === 'duplicates' ? esc(categoryLabel(d.category)) : fmtDate(d.modified)}`}</div>
    ${snippet ? `<div class="snippet">${highlight(snippet, state.query)}</div>` : ''}
    <button class="fav-btn ${d.favorite ? 'on' : ''}" data-fav title="Favorite">${ICONS.star}</button>
  </div>`;
}

function rowHtml(d) {
  const snippet = state.query && state.hits.get(d.id);
  const e = expiryInfo(d);
  const multi = state.multi.size > 1 && state.multi.has(d.id);
  return `<div class="row ${d.id === state.selected || multi ? 'selected' : ''} ${snippet ? 'has-snippet' : ''}" data-id="${esc(d.id)}" draggable="true">
    ${fileIcon(d.ext)}
    <span class="nm-wrap"><div class="nm" title="${esc(d.name)}">${state.query ? highlight(d.name, state.query) : esc(d.name)}</div>${snippet ? `<div class="snippet">${highlight(snippet, state.query)}</div>` : ''}</span>
    <span class="sub">${esc(categoryLabel(d.category))}${d.folder ? ' / ' + esc(d.folder) : ''}</span>
    <span class="tags">${e && e.cls !== 'later' ? `<span class="exp ${e.cls}">${esc(e.short)}</span>` : ''}${d.tags.map((t) => `<span class="chip">#${esc(t)}</span>`).join('')}</span>
    <span class="sub">${state.view === 'expiring' && e ? esc(e.short) : fmtDate(d.modified)}</span>
    <span class="sub">${fmtSize(d.size)}</span>
    <button class="fav-btn ${d.favorite ? 'on' : ''}" data-fav title="Favorite">${ICONS.star}</button>
  </div>`;
}

function itemsHtml(docs) {
  if (state.layout === 'grid') return `<div class="grid">${docs.map(cardHtml).join('')}</div>`;
  return `<div class="list">
    <div class="row head"><span></span><span>Name</span><span>Category</span><span>Tags</span><span>${state.view === 'expiring' ? 'Expires' : 'Modified'}</span><span>Size</span><span></span></div>
    ${docs.map(rowHtml).join('')}</div>`;
}

function renderContent() {
  const docs = docsInView();
  const el = $('#content');

  if (!state.lib.docs.length) {
    el.innerHTML = `<div class="empty"><div class="empty-box">
      <img src="../assets/logo.svg" alt="">
      <h2>Welcome to DocNest</h2>
      <p>Drag files or folders anywhere into this window, or click below. DocNest copies them into your library folder on this PC, so your documents never leave your computer.</p>
      <button class="btn primary" data-action="import">Add your first documents</button>
    </div></div>`;
    return;
  }

  let banner = '';
  if (state.view === 'unsorted' && !state.query) {
    const sortable = state.lib.docs.filter((d) => !d.category && d.suggest);
    if (sortable.length) {
      banner = `<div class="banner">${ICONS.wand}<div class="grow">DocNest can file <b>${plural(sortable.length, 'document')}</b> into categories, based on their names and contents.</div>
        <button class="btn primary" data-action="autosort">Review &amp; sort</button></div>`;
    }
  }

  if (!docs.length) {
    const msg = state.query || state.tag || state.type ? 'No documents match your search.'
      : state.view === 'favorites' ? 'Star a document to keep it here.'
      : state.view === 'expiring' ? 'No expiry dates yet. Select a contract, licence or policy and set its expiry date, and DocNest will remind you before it runs out.'
      : state.view === 'duplicates' ? (state.indexing?.running ? 'Still checking your documents for duplicates…' : 'No duplicate files found. Your library is tidy.')
      : 'Nothing here yet. Drop files to add them to this category.';
    el.innerHTML = banner + `<div class="empty"><div style="max-width:420px"><p>${esc(msg)}</p></div></div>`;
    return;
  }

  if (state.view === 'duplicates') {
    const visible = new Set(docs.map((d) => d.id));
    const groups = duplicateGroups().map((g) => g.filter((d) => visible.has(d.id))).filter((g) => g.length > 1);
    const wasted = groups.reduce((s, g) => s + g[0].size * (g.length - 1), 0);
    el.innerHTML = `<div class="banner">${ICONS.copy}<div class="grow"><b>${plural(groups.length, 'file')}</b> stored more than once, using <b>${fmtSize(wasted)}</b> of extra space. Keep the copy you want and delete the others.</div></div>` +
      groups.map((g) => `<div class="dup-group">
        <div class="dup-head"><b>${esc(g[0].name)}</b><span>${g.length} identical copies · ${fmtSize(g[0].size)} each</span><span class="spacer"></span>
          <button class="btn" data-keep="${esc(g[0].id)}" data-group="${esc(g[0].hash)}">Keep one, delete ${g.length - 1}</button></div>
        ${itemsHtml(g)}</div>`).join('');
  } else {
    el.innerHTML = banner + itemsHtml(docs);
  }
  queueThumbs(docs.slice(0, 200));
}

function renderDetails() {
  const el = $('#details');
  // Keep the panel as-is while the user is typing in it, so a background refresh doesn't eat their input.
  if (el.contains(document.activeElement) && document.activeElement.matches('input:not([type=date]), textarea')) {
    const key = state.multi.size > 1 ? 'multi:' + [...state.multi].join('|') : state.selected || '';
    if (el.dataset.id === key) return;
  }
  if (state.multi.size > 1) return renderBulk(el);
  const d = docById(state.selected);
  el.dataset.id = d ? d.id : '';
  if (!d) return renderOverview(el);

  const cats = state.lib.categories.map((c) => c.name);
  const exp = expiryInfo(d);
  el.innerHTML = `<div class="d-inner">
    <div class="preview" id="preview">${d.thumb ? `<img class="photo" src="${esc(d.thumb)}" alt="">` : fileIcon(d.ext)}</div>
    <div>
      <div class="d-title">${esc(d.name)}</div>
      <div class="d-sub">${esc(typeOf(d.ext).label)} · ${fmtSize(d.size)} · ${esc(categoryLabel(d.category))}${d.folder ? ' / ' + esc(d.folder) : ''}</div>
    </div>
    <div class="d-actions">
      <button class="btn primary wide" data-action="open">${ICONS.open} Open</button>
    </div>
    <div class="d-tools">
      <button class="icon-btn ${d.favorite ? 'on' : ''}" data-action="fav" title="Favorite">${ICONS.star}</button>
      <button class="icon-btn" data-action="reveal" title="Show in folder">${ICONS.folder}</button>
      <button class="icon-btn" data-action="copy" title="Copy file path">${ICONS.copy}</button>
      <button class="icon-btn" data-action="rename" title="Rename (F2)">${ICONS.edit}</button>
      <button class="icon-btn danger" data-action="delete" title="Move to Recycle Bin (Del)">${ICONS.trash}</button>
    </div>
    <div class="field">
      <label>Category</label>
      <select id="moveSel">
        <option value="">Unsorted</option>
        ${cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
      </select>
      ${d.suggest ? `<div class="suggest">${ICONS.wand}<span class="grow">Looks like <b>${esc(d.suggest.category)}</b> <span style="opacity:.7">(by ${d.suggest.reason})</span></span><button data-action="apply-suggest">Move</button></div>` : ''}
    </div>
    <div class="field">
      <label>Expires / due</label>
      <div class="exp-row">
        <input type="date" class="text-input" id="expInput" value="${esc(d.expires)}">
        ${d.expires ? `<button class="icon-btn" data-action="clear-exp" title="Clear date">${ICONS.x}</button>` : ''}
      </div>
      ${exp ? `<div class="exp-hint ${exp.cls}">${esc(exp.text)}</div>` : '<div class="exp-hint later">For contracts, licences, insurance and bills. DocNest reminds you 7 days before.</div>'}
    </div>
    <div class="field">
      <label>Tags</label>
      <div class="tag-editor" id="tagEditor">
        ${d.tags.map((t) => `<span class="chip">#${esc(t)}<button class="x" data-untag="${esc(t)}" title="Remove tag">${ICONS.x}</button></span>`).join('')}
        <input id="tagInput" placeholder="${d.tags.length ? 'Add tag…' : 'Add tags, press Enter'}" list="tagList">
        <datalist id="tagList">${allTags().filter((t) => !d.tags.includes(t)).map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
      </div>
    </div>
    <div class="field">
      <label>Notes</label>
      <textarea id="noteInput" placeholder="Add a note: who sent it, due dates, what it's for…">${esc(d.note)}</textarea>
    </div>
    <dl class="info">
      <dt>Added</dt><dd>${fmtDate(d.added, true)}</dd>
      <dt>Modified</dt><dd>${fmtDate(d.modified, true)}</dd>
      <dt>Last opened</dt><dd>${d.lastOpened ? fmtDate(d.lastOpened, true) : 'Never'}</dd>
      <dt>Searchable text</dt><dd>${d.hasText ? 'Yes' : state.indexing?.running ? 'Reading…' : 'No'}</dd>
    </dl>
    <div class="path">${esc(d.path)}</div>
  </div>`;
  $('#moveSel').value = d.category;
  loadPreview(d);
}

function renderBulk(el) {
  const ids = selectedIds();
  el.dataset.id = 'multi:' + [...state.multi].join('|');
  const docs = ids.map(docById);
  const size = docs.reduce((s, d) => s + d.size, 0);
  const allFav = docs.every((d) => d.favorite);
  el.innerHTML = `<div class="d-inner">
    <div><div class="bulk-count">${ids.length} selected</div><div class="d-sub">${fmtSize(size)} in total · Ctrl+click to add or remove, Esc to clear</div></div>
    <div class="d-actions"><button class="btn primary wide" data-bulk="open">${ICONS.open} Open all</button></div>
    <div class="d-tools">
      <button class="icon-btn ${allFav ? 'on' : ''}" data-bulk="fav" title="${allFav ? 'Remove from favorites' : 'Add to favorites'}">${ICONS.star}</button>
      <button class="icon-btn" data-bulk="copy" title="Copy file paths">${ICONS.copy}</button>
      <button class="icon-btn danger" data-bulk="delete" title="Move to Recycle Bin">${ICONS.trash}</button>
    </div>
    <div class="field"><label>Move to category</label>
      <div class="inline"><select id="bulkMove"><option value="" disabled selected>Choose a category…</option><option value="__unsorted">Unsorted</option>
        ${state.lib.categories.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('')}</select></div></div>
    <div class="field"><label>Add a tag to all</label>
      <div class="inline"><input class="text-input" id="bulkTag" placeholder="e.g. tax-2026" list="tagList2"><button class="btn" data-bulk="tag">Add</button></div>
      <datalist id="tagList2">${allTags().map((t) => `<option value="${esc(t)}">`).join('')}</datalist></div>
    <div class="field"><label>Set expiry for all</label>
      <div class="inline"><input type="date" class="text-input" id="bulkExp"><button class="btn" data-bulk="exp">Set</button></div></div>
    <div class="field"><label>Selected</label><div class="bulk-list">${docs.map((d) => `<div>${esc(d.name)}</div>`).join('')}</div></div>
  </div>`;
}

async function loadPreview(d) {
  const box = $('#preview');
  if (!box) return;
  if (isImage(d.ext)) {
    box.innerHTML = `<img class="photo" src="${esc(d.url)}" alt="">`;
  } else if (d.ext === 'pdf') {
    box.innerHTML = `<iframe src="${esc(d.url)}#toolbar=0&navpanes=0&view=FitH"></iframe>`;
  } else if (isText(d.ext)) {
    const text = await api.readText(d.id).catch(() => null);
    if (text != null && state.selected === d.id && $('#preview')) $('#preview').innerHTML = `<pre>${esc(text)}</pre>`;
  }
}

function allTags() {
  const s = new Set();
  for (const d of state.lib.docs) d.tags.forEach((t) => s.add(t));
  return [...s].sort();
}

function renderOverview(el) {
  el.dataset.id = '';
  const docs = state.lib.docs;
  const total = docs.reduce((s, d) => s + d.size, 0);
  const byType = {};
  for (const d of docs) { const t = typeOf(d.ext); (byType[t.label] ||= { color: t.color, n: 0 }).n++; }
  const rows = Object.entries(byType).sort((a, b) => b[1].n - a[1].n);
  const max = Math.max(1, ...rows.map((r) => r[1].n));
  const weekAgo = Date.now() - 7 * 864e5;
  const upcoming = docs.filter((d) => d.expires).map((d) => ({ d, e: expiryInfo(d) })).filter((x) => x.e.days <= 30).sort((a, b) => a.e.days - b.e.days).slice(0, 5);
  const dups = duplicateGroups();

  el.innerHTML = `<div class="d-inner overview">
    <div><h3>Library overview</h3><div class="d-sub">Select a document to see its details.</div></div>
    <div class="stat-grid">
      <div class="stat"><b>${docs.length}</b><span>Documents</span></div>
      <div class="stat"><b>${fmtSize(total)}</b><span>Total size</span></div>
      <div class="stat"><b>${state.lib.categories.length}</b><span>Categories</span></div>
      <div class="stat"><b>${docs.filter((d) => d.added > weekAgo).length}</b><span>Added this week</span></div>
    </div>
    ${upcoming.length ? `<div class="field"><label>Coming up</label><div class="type-rows">${upcoming.map(({ d, e }) => `
      <div class="type-row" style="grid-template-columns:1fr auto;cursor:pointer" data-goto="${esc(d.id)}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.name)}</span><span class="exp-hint ${e.cls}" style="margin:0">${esc(e.short)}</span></div>`).join('')}
    </div></div>` : ''}
    ${dups.length ? `<div class="suggest">${ICONS.copy}<span class="grow">${plural(dups.length, 'file')} stored more than once</span><button data-action="goto-dups">Review</button></div>` : ''}
    ${rows.length ? `<div class="field"><label>By type</label><div class="type-rows">${rows.map(([label, t]) => `
      <div class="type-row"><span>${esc(label)}</span><div class="track"><i style="width:${(t.n / max) * 100}%;background:${t.color}"></i></div><em>${t.n}</em></div>`).join('')}
    </div></div>` : ''}
    <div class="field"><label>Shortcuts</label><div class="tips">
      <div><kbd>Ctrl Alt D</kbd> Open DocNest from anywhere</div>
      <div><kbd>Ctrl O</kbd> Add · <kbd>Ctrl F</kbd> Search</div>
      <div><kbd>Ctrl</kbd>/<kbd>Shift</kbd> click to select several · <kbd>Ctrl A</kbd> all</div>
      <div><kbd>Enter</kbd> Open · <kbd>F2</kbd> Rename · <kbd>Del</kbd> Delete</div>
      <div>Drag documents onto a category to move them, or into Outlook, Teams or Explorer to attach or copy.</div>
    </div></div>
    <div class="path">Library: ${esc(state.lib.root)}</div>
  </div>`;
}

/* -------------------------------------------------------------- actions */

function select(id, { toggle = false, range = false } = {}) {
  if (!id) {
    state.selected = null;
    state.multi = new Set();
    state.anchor = null;
  } else if (range && state.anchor) {
    const order = docsInView().map((d) => d.id);
    const a = order.indexOf(state.anchor);
    const b = order.indexOf(id);
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      state.multi = new Set(order.slice(lo, hi + 1));
    }
    state.selected = id;
  } else if (toggle) {
    if (state.multi.has(id)) {
      state.multi.delete(id);
      state.selected = state.multi.size ? [...state.multi].pop() : null;
    } else {
      state.multi.add(id);
      state.selected = id;
    }
    state.anchor = id;
  } else {
    state.selected = id;
    state.multi = new Set([id]);
    state.anchor = id;
  }
  const multi = state.multi.size > 1;
  $$('#content [data-id]').forEach((n) => {
    const on = state.multi.has(n.dataset.id);
    if (n.classList.contains('card')) {
      n.classList.toggle('selected', n.dataset.id === state.selected);
      n.classList.toggle('multi', multi && on);
      const check = n.querySelector('.check');
      if (multi && on && !check) n.insertAdjacentHTML('beforeend', `<span class="check">${ICONS.check}</span>`);
      if ((!multi || !on) && check) check.remove();
    } else {
      n.classList.toggle('selected', on);
    }
  });
  renderDetails();
}

function setView(view) {
  state.view = view;
  state.tag = null;
  state.type = null;
  select(null);
  render();
  $('#content').scrollTop = 0;
}

function describeImport(res, category) {
  const msgs = [];
  if (res.imported) {
    const sorted = Object.entries(res.sorted || {});
    const sortedN = sorted.reduce((s, [, n]) => s + n, 0);
    let m = `Added ${plural(res.imported, 'document')}`;
    if (sortedN) m += `. Auto-sorted ${sortedN} into ${sorted.map(([c]) => c).join(', ')}`;
    else m += ` to ${categoryLabel(category)}`;
    msgs.push([m, '']);
  }
  if (res.moved) msgs.push([`Moved ${plural(res.moved, 'document')} to ${categoryLabel(category)}`, '']);
  if (res.duplicates?.length) {
    const d = res.duplicates;
    msgs.push([d.length === 1 ? `"${d[0].name}" is already in your library, so it was skipped (same as ${d[0].existing})` : `${d.length} files were already in your library and were skipped`, 'error']);
  }
  if (res.skipped) msgs.push([`${plural(res.skipped, 'item')} could not be read and ${res.skipped === 1 ? 'was' : 'were'} skipped`, 'error']);
  msgs.forEach(([m, k]) => toast(m, k));
}

async function importFiles() {
  const category = currentCategory();
  const res = await run(() => api.pickAndImport(category, state.view !== 'unsorted'));
  if (res) {
    describeImport(res, category);
    refresh();
  }
}

async function openDoc(id) {
  await run(() => api.open(id));
  refresh();
}

async function toggleFav(id) {
  const d = docById(id);
  if (!d) return;
  await run(() => api.updateMeta(id, { favorite: !d.favorite }));
  refresh();
}

async function renameDoc(id) {
  const d = docById(id);
  if (!d) return;
  const ext = d.ext ? '.' + d.name.split('.').pop() : '';
  const name = await modal({
    title: 'Rename document',
    input: { value: d.name, selectEnd: d.name.length - ext.length },
    ok: 'Rename',
    validate: (v) => (!v ? 'Name cannot be empty.' : /[<>:"/\\|?*]/.test(v) ? 'Name cannot contain < > : " / \\ | ? *' : ''),
  });
  if (!name || name === d.name) return;
  const newId = await run(() => api.rename(id, name), 'Renamed');
  if (newId) {
    state.selected = newId;
    state.multi = new Set([newId]);
    refresh();
  }
}

async function deleteDocs(ids) {
  ids = ids.filter((id) => docById(id));
  if (!ids.length) return;
  const one = ids.length === 1 ? docById(ids[0]) : null;
  const ok = await modal({
    title: 'Move to Recycle Bin?',
    text: one ? `"${one.name}" will be moved to the Windows Recycle Bin. You can restore it from there.` : `${ids.length} documents will be moved to the Windows Recycle Bin. You can restore them from there.`,
    ok: 'Move to Recycle Bin', danger: true,
  });
  if (!ok) return;
  let n = 0;
  for (const id of ids) if (await run(() => api.remove(id)) !== undefined) n++;
  if (n) toast(`Moved ${plural(n, 'document')} to Recycle Bin`);
  select(null);
  refresh();
}

async function moveDocs(ids, category) {
  let n = 0;
  const renamed = new Map();
  for (const id of ids) {
    const d = docById(id);
    if (!d || (d.category === category && !d.folder)) continue;
    const newId = await run(() => api.move(id, category));
    if (newId) { n++; renamed.set(id, newId); }
  }
  if (n) toast(`Moved ${plural(n, 'document')} to ${categoryLabel(category)}`);
  if (renamed.has(state.selected)) state.selected = renamed.get(state.selected);
  state.multi = new Set([...state.multi].map((id) => renamed.get(id) || id));
  refresh();
}

async function saveTags(id, tags) {
  await run(() => api.updateMeta(id, { tags }));
  await refresh();
  setTimeout(() => $('#tagInput')?.focus());
}

async function autoSortUnsorted() {
  const docs = state.lib.docs.filter((d) => !d.category && d.suggest);
  if (!docs.length) return;
  const by = {};
  for (const d of docs) (by[d.suggest.category] ||= []).push(d);
  const html = `<div class="bulk-list" style="max-height:260px;margin-bottom:6px">${Object.entries(by).map(([c, list]) =>
    `<div style="color:var(--text);font-weight:600;margin-top:6px">${esc(c)} <span style="opacity:.6;font-weight:400">(${list.length})</span></div>${list.map((d) => `<div>${esc(d.name)}</div>`).join('')}`).join('')}</div>`;
  const ok = await modal({ title: `File ${plural(docs.length, 'document')}?`, text: 'DocNest matched these documents to categories using your auto-sort keywords. You can change the keywords in Settings.', html, ok: 'Sort them' });
  if (!ok) return;
  let n = 0;
  for (const d of docs) if (await run(() => api.move(d.id, d.suggest.category))) n++;
  toast(`Sorted ${plural(n, 'document')}`);
  refresh();
}

async function resolveDuplicates(hash, keepId) {
  const group = state.lib.docs.filter((d) => d.hash === hash);
  const rest = group.filter((d) => d.id !== keepId).map((d) => d.id);
  const keep = docById(keepId);
  const ok = await modal({ title: 'Remove duplicate copies?', text: `Keep "${keep.id}" and move the other ${rest.length === 1 ? 'copy' : `${rest.length} copies`} to the Recycle Bin.`, ok: 'Remove copies', danger: true });
  if (!ok) return;
  for (const id of rest) await run(() => api.remove(id));
  toast(`Removed ${plural(rest.length, 'duplicate')}`);
  refresh();
}

const nameRule = (v) => (!v ? 'Please enter a name.' : /[<>:"/\\|?*]/.test(v) || /^\.|\.$/.test(v) ? 'Avoid < > : " / \\ | ? * and leading or trailing dots.' : '');

async function newCategory() {
  const name = await modal({ title: 'New category', text: 'Categories are folders inside your library.', input: { placeholder: 'e.g. Tax 2026' }, ok: 'Create', validate: nameRule });
  if (!name) return;
  if (await run(() => api.createCategory(name), `Created "${name}"`) !== undefined) {
    state.view = 'cat:' + name;
    select(null);
    refresh();
  }
}

async function renameCategory(oldName) {
  const name = await modal({ title: 'Rename category', input: { value: oldName }, ok: 'Rename', validate: nameRule });
  if (!name || name === oldName) return;
  if (await run(() => api.renameCategory(oldName, name), 'Category renamed') !== undefined) {
    if (state.view === 'cat:' + oldName) state.view = 'cat:' + name;
    select(null);
    refresh();
  }
}

async function deleteCategory(name) {
  const count = state.lib.docs.filter((d) => d.category === name).length;
  const ok = await modal({
    title: `Delete "${name}"?`,
    text: count ? `The folder and its ${plural(count, 'document')} will be moved to the Recycle Bin.` : 'This empty category will be removed.',
    ok: 'Delete', danger: true,
  });
  if (!ok) return;
  if (await run(() => api.deleteCategory(name), 'Category deleted') !== undefined) {
    if (state.view === 'cat:' + name) state.view = 'all';
    refresh();
  }
}

async function openSettings() {
  const s = await api.getSettings();
  const cats = state.lib.categories.map((c) => c.name);
  let rules = s.rules.map((r) => ({ category: r.category, keywords: r.keywords.join(', ') }));
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal wide">
    <div class="about"><img src="../assets/logo.svg" alt=""><div><h2 style="margin:0">DocNest</h2><div class="d-sub">Version ${esc(s.version)} · Your documents stay on this PC</div></div></div>

    <div class="settings-section">Library</div>
    <div class="settings-row"><div><div class="lbl">Library folder</div><div class="val" id="libPath">${esc(s.root)}</div></div><button class="btn" id="changeLib">Change…</button></div>
    <div class="settings-row"><div><div class="lbl">Backup</div><div class="val">Save every document, with its tags and notes, to a single ZIP file.</div></div><button class="btn" id="backupBtn">Back up now…</button></div>

    <div class="settings-section">App</div>
    <div class="settings-row"><div><div class="lbl">Appearance</div><div class="val">Follow Windows or choose a theme</div></div>
      <select id="themeSel"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></div>
    <div class="settings-row"><div><div class="lbl">Keep running in the tray</div><div class="val">Closing the window keeps DocNest in the system tray, so reminders and ${s.hotkey ? `<kbd>${esc(s.hotkey)}</kbd>` : 'the hotkey'} keep working.</div></div>
      <label class="switch"><input type="checkbox" id="trayChk" ${s.closeToTray ? 'checked' : ''}><span></span></label></div>

    <div class="settings-section">Auto-sort</div>
    <div class="settings-row"><div><div class="lbl">Sort new documents automatically</div><div class="val">Files added without a category go to the first category whose keywords appear in the file name. DocNest also suggests categories for Unsorted files based on their contents.</div></div>
      <label class="switch"><input type="checkbox" id="autoChk" ${s.autoSort ? 'checked' : ''}><span></span></label></div>
    <div class="rules" id="rules"></div>
    <button class="link-btn" id="addRule">+ Add rule</button>

    <div class="modal-actions"><button class="btn primary" id="closeSettings">Done</button></div>
  </div>`;
  $('#modalRoot').appendChild(back);

  const drawRules = () => {
    $('#rules', back).innerHTML = rules.map((r, i) => `<div class="rule" data-i="${i}">
      <select data-k="category">${[...new Set([...cats, r.category].filter(Boolean))].map((c) => `<option ${c === r.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <input class="text-input" data-k="keywords" value="${esc(r.keywords)}" placeholder="keywords, separated by commas">
      <button class="icon-btn" data-del="${i}" title="Remove rule">${ICONS.x}</button></div>`).join('');
  };
  drawRules();
  $('#rules', back).addEventListener('input', (e) => {
    const row = e.target.closest('.rule');
    if (row) rules[+row.dataset.i][e.target.dataset.k] = e.target.value;
  });
  $('#rules', back).addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) { rules.splice(+del.dataset.del, 1); drawRules(); }
  });
  $('#addRule', back).onclick = () => {
    if (!cats.length) return toast('Create a category first', 'error');
    rules.push({ category: cats[0], keywords: '' });
    drawRules();
    $$('.rule input', back).pop()?.focus();
  };

  const close = async () => {
    back.remove();
    document.removeEventListener('keydown', onKey, true);
    await api.setRules(rules.map((r) => ({ category: r.category, keywords: r.keywords.split(',') })));
    refresh();
  };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $('#closeSettings', back).onclick = close;
  $('#themeSel', back).value = s.theme;
  $('#themeSel', back).onchange = (e) => api.setTheme(e.target.value);
  $('#trayChk', back).onchange = (e) => api.setSetting('closeToTray', e.target.checked);
  $('#autoChk', back).onchange = (e) => api.setSetting('autoSort', e.target.checked);
  $('#backupBtn', back).onclick = async (e) => {
    e.target.disabled = true;
    e.target.textContent = 'Backing up…';
    const res = await run(() => api.backup());
    e.target.disabled = false;
    e.target.textContent = 'Back up now…';
    if (res) toast(`Backed up ${plural(res.count, 'document')}`);
  };
  $('#changeLib', back).onclick = async () => {
    const root = await run(() => api.changeLibrary());
    if (root) {
      $('#libPath', back).textContent = root;
      state.view = 'all';
      state.tag = null;
      state.type = null;
      select(null);
      toast('Library folder changed');
      refresh();
    }
  };
}

/* --------------------------------------------------------------- events */

$('#importBtn').onclick = importFiles;
$('#addCatBtn').onclick = newCategory;
$('#openLibBtn').onclick = () => api.openLibraryFolder();
$('#settingsBtn').onclick = openSettings;

document.querySelector('.sidebar').addEventListener('click', (e) => {
  const menuBtn = e.target.closest('[data-cat-menu]');
  if (menuBtn) {
    e.stopPropagation();
    const name = menuBtn.dataset.catMenu;
    const r = menuBtn.getBoundingClientRect();
    popupMenu(r.left, r.bottom + 4, [
      { label: 'Rename', icon: ICONS.edit, run: () => renameCategory(name) },
      { label: 'Delete', icon: ICONS.trash, danger: true, run: () => deleteCategory(name) },
    ]);
    return;
  }
  const item = e.target.closest('.nav-item[data-view]');
  if (item) setView(item.dataset.view);
});

$('#search').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderFilters();
  renderContent();
  runSearch();
});

$('#sortSel').onchange = (e) => {
  state.sort = e.target.value;
  state.dir = state.sort === 'name' || state.sort === 'type' ? 'asc' : 'desc';
  localStorage.setItem('sort', state.sort);
  localStorage.setItem('dir', state.dir);
  render();
};
$('#sortDirBtn').onclick = () => {
  state.dir = state.dir === 'asc' ? 'desc' : 'asc';
  localStorage.setItem('dir', state.dir);
  render();
};
$('#layoutSeg').onclick = (e) => {
  const b = e.target.closest('[data-layout]');
  if (!b) return;
  state.layout = b.dataset.layout;
  localStorage.setItem('layout', state.layout);
  render();
};

$('#filterBar').onclick = (e) => {
  const tag = e.target.closest('[data-tag]');
  const type = e.target.closest('[data-type]');
  if (tag) state.tag = state.tag === tag.dataset.tag ? null : tag.dataset.tag;
  else if (type) state.type = state.type === type.dataset.type ? null : type.dataset.type;
  else return;
  renderFilters();
  renderContent();
};

const content = $('#content');
content.addEventListener('click', (e) => {
  if (e.target.closest('[data-action=import]')) return importFiles();
  if (e.target.closest('[data-action=autosort]')) return autoSortUnsorted();
  const keep = e.target.closest('[data-keep]');
  if (keep) return resolveDuplicates(keep.dataset.group, keep.dataset.keep);
  const item = e.target.closest('[data-id]');
  if (e.target.closest('[data-fav]') && item) return toggleFav(item.dataset.id);
  if (item) select(item.dataset.id, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
  else if (state.selected && !e.target.closest('button')) select(null);
});
content.addEventListener('dblclick', (e) => {
  const item = e.target.closest('[data-id]');
  if (item && !e.target.closest('[data-fav]')) openDoc(item.dataset.id);
});
content.addEventListener('contextmenu', (e) => {
  const item = e.target.closest('[data-id]');
  if (!item) return;
  e.preventDefault();
  const id = item.dataset.id;
  if (!state.multi.has(id)) select(id);
  const ids = selectedIds();
  if (ids.length > 1) {
    popupMenu(e.clientX, e.clientY, [
      { label: `Open ${ids.length} documents`, icon: ICONS.open, run: () => ids.forEach((i) => api.open(i)) },
      { label: 'Copy file paths', icon: ICONS.copy, run: () => api.copyPath(ids).then(() => toast('Paths copied')) },
      '-',
      { label: `Move ${ids.length} to Recycle Bin`, icon: ICONS.trash, danger: true, run: () => deleteDocs(ids) },
    ]);
    return;
  }
  const d = docById(id);
  popupMenu(e.clientX, e.clientY, [
    { label: 'Open', icon: ICONS.open, run: () => openDoc(id) },
    { label: 'Show in folder', icon: ICONS.folder, run: () => api.reveal(id) },
    { label: 'Copy file path', icon: ICONS.copy, run: () => api.copyPath([id]).then(() => toast('Path copied')) },
    { label: d.favorite ? 'Remove from favorites' : 'Add to favorites', icon: ICONS.star, run: () => toggleFav(id) },
    '-',
    { label: 'Rename', icon: ICONS.edit, run: () => renameDoc(id) },
    { label: 'Move to Recycle Bin', icon: ICONS.trash, danger: true, run: () => deleteDocs([id]) },
  ]);
});

const details = $('#details');
details.addEventListener('click', async (e) => {
  const goto = e.target.closest('[data-goto]');
  if (goto) { setView('expiring'); select(goto.dataset.goto); return; }

  const bulk = e.target.closest('[data-bulk]')?.dataset.bulk;
  if (bulk) {
    const ids = selectedIds();
    if (bulk === 'open') ids.slice(0, 20).forEach((id) => api.open(id));
    if (bulk === 'copy') api.copyPath(ids).then(() => toast('Paths copied'));
    if (bulk === 'delete') deleteDocs(ids);
    if (bulk === 'fav') {
      const fav = !ids.every((id) => docById(id).favorite);
      for (const id of ids) await api.updateMeta(id, { favorite: fav });
      refresh();
    }
    if (bulk === 'tag') {
      const tag = $('#bulkTag').value.trim().replace(/^#/, '');
      if (!tag) return $('#bulkTag').focus();
      for (const id of ids) await api.updateMeta(id, { tags: [...docById(id).tags, tag] });
      toast(`Tagged ${plural(ids.length, 'document')} #${tag.toLowerCase()}`);
      refresh();
    }
    if (bulk === 'exp') {
      const v = $('#bulkExp').value;
      if (!v) return $('#bulkExp').focus();
      for (const id of ids) await api.updateMeta(id, { expires: v });
      toast(`Expiry set for ${plural(ids.length, 'document')}`);
      refresh();
    }
    return;
  }

  const id = state.selected;
  const act = e.target.closest('[data-action]')?.dataset.action;
  if (act === 'goto-dups') return setView('duplicates');
  if (act === 'open') openDoc(id);
  if (act === 'reveal') api.reveal(id);
  if (act === 'copy') api.copyPath([id]).then(() => toast('Path copied'));
  if (act === 'rename') renameDoc(id);
  if (act === 'delete') deleteDocs([id]);
  if (act === 'fav') toggleFav(id);
  if (act === 'apply-suggest') moveDocs([id], docById(id).suggest.category);
  if (act === 'clear-exp') { await api.updateMeta(id, { expires: '' }); refresh(); }
  const untag = e.target.closest('[data-untag]')?.dataset.untag;
  if (untag) saveTags(id, docById(id).tags.filter((t) => t !== untag));
  if (e.target.closest('#tagEditor') && !untag) $('#tagInput')?.focus();
});
details.addEventListener('change', async (e) => {
  if (e.target.id === 'moveSel') moveDocs([state.selected], e.target.value);
  if (e.target.id === 'bulkMove') moveDocs(selectedIds(), e.target.value === '__unsorted' ? '' : e.target.value);
  if (e.target.id === 'expInput') {
    await run(() => api.updateMeta(state.selected, { expires: e.target.value }), e.target.value ? 'Expiry date saved' : null);
    refresh();
  }
});
details.addEventListener('keydown', (e) => {
  if (e.target.id === 'bulkTag' && e.key === 'Enter') { $('[data-bulk=tag]').click(); return; }
  if (e.target.id !== 'tagInput') return;
  const d = docById(state.selected);
  const v = e.target.value.trim().replace(/^#/, '').replace(/,$/, '');
  if ((e.key === 'Enter' || e.key === ',') && v) {
    e.preventDefault();
    saveTags(d.id, [...d.tags, v]);
  } else if (e.key === 'Backspace' && !e.target.value && d.tags.length) {
    saveTags(d.id, d.tags.slice(0, -1));
  }
});
let noteTimer;
details.addEventListener('input', (e) => {
  if (e.target.id !== 'noteInput') return;
  const id = state.selected;
  const note = e.target.value;
  const d = docById(id);
  if (d) d.note = note;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => api.updateMeta(id, { note }), 500);
});

/* ----- drag and drop
 * Dragging a document starts a real Windows file drag, so it can go into Outlook, Teams or Explorer.
 * Dropped on a DocNest category, the same drag moves the file. Files from outside are imported. */

let ownDrag = false;
const clearOwnDrag = () => { ownDrag = false; };
['mousemove', 'mousedown', 'keydown', 'blur'].forEach((ev) => window.addEventListener(ev, clearOwnDrag, true));

content.addEventListener('dragstart', (e) => {
  const item = e.target.closest('[data-id]');
  if (!item) return;
  e.preventDefault();
  const id = item.dataset.id;
  const ids = state.multi.has(id) ? selectedIds() : [id];
  ownDrag = true;
  api.dragOut(ids);
});

const isFileDrag = (e) => e.dataTransfer?.types.includes('Files');
let dragDepth = 0;
const dropTargetFrom = (e) => e.target.closest?.('.drop-target');

document.addEventListener('dragenter', (e) => {
  if (!isFileDrag(e)) return;
  dragDepth++;
  if (!ownDrag) $('#dropOverlay').classList.remove('hidden');
});
document.addEventListener('dragleave', (e) => {
  if (!isFileDrag(e)) return;
  if (--dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').classList.add('hidden'); }
});
document.addEventListener('dragover', (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  const t = dropTargetFrom(e);
  $$('.drop-hover').forEach((n) => n !== t && n.classList.remove('drop-hover'));
  if (t) t.classList.add('drop-hover');
  if (ownDrag) {
    e.dataTransfer.dropEffect = t ? 'move' : 'none';
    return;
  }
  e.dataTransfer.dropEffect = 'copy';
  const cat = t ? t.dataset.category : currentCategory();
  $('#dropTarget').textContent = cat ? cat : t || state.view === 'unsorted' ? 'Unsorted' : 'your library';
  $('#dropSub').textContent = !cat && !t && state.view !== 'unsorted'
    ? 'Files are copied in and auto-sorted into categories by name. Your originals stay where they are.'
    : 'Files are copied into your library. Your originals stay where they are.';
});
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#dropOverlay').classList.add('hidden');
  const t = dropTargetFrom(e);
  $$('.drop-hover').forEach((n) => n.classList.remove('drop-hover'));
  const wasOwn = ownDrag;
  ownDrag = false;

  const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
  if (!paths.length) return;
  const root = state.lib.root.toLowerCase().replace(/[\\/]+$/, '') + '\\';
  const fromLibrary = paths.every((p) => p.toLowerCase().startsWith(root));
  if ((wasOwn || fromLibrary) && !t) return; // a document dropped back onto the list: nothing to do

  const category = t ? t.dataset.category : currentCategory();
  const allowAutoSort = !t && state.view !== 'unsorted';
  const res = await run(() => api.importPaths(paths, category, allowAutoSort));
  if (res) {
    describeImport(res, category);
    refresh();
  }
});

/* ----- keyboard */

document.addEventListener('keydown', (e) => {
  if ($('.modal-back')) return;
  const typing = e.target.matches('input, textarea, select');
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#search').focus(); $('#search').select(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'o') { e.preventDefault(); importFiles(); return; }
  if (e.key === 'Escape') {
    closeMenu();
    if (e.target === $('#search') && state.query) { $('#search').value = ''; state.query = ''; runSearch(); renderFilters(); renderContent(); }
    else if (typing) e.target.blur();
    else select(null);
    return;
  }
  if (typing) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    const docs = docsInView();
    if (!docs.length) return;
    state.multi = new Set(docs.map((d) => d.id));
    state.selected = docs[docs.length - 1].id;
    renderContent();
    renderDetails();
    return;
  }
  const id = state.selected;
  if (id && e.key === 'Enter') openDoc(id);
  if (id && e.key === 'F2') renameDoc(id);
  if (state.multi.size && e.key === 'Delete') deleteDocs(selectedIds());
  if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
    const docs = docsInView();
    if (!docs.length) return;
    e.preventDefault();
    let i = docs.findIndex((d) => d.id === id);
    let step = 1;
    if (state.layout === 'grid' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const grid = $('.grid');
      step = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
    }
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    i = i < 0 ? 0 : Math.max(0, Math.min(docs.length - 1, i + (back ? -step : step)));
    select(docs[i].id, { range: e.shiftKey });
    $(`#content [data-id="${CSS.escape(docs[i].id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }
});

/* ----- messages from the app */

api.onChanged(() => refresh());
api.onIndex((info) => {
  setIndexing(info);
  if (!info.running && state.query) runSearch();
});
api.onCommand((cmd) => {
  if (cmd === 'focus-search') { $('#search').focus(); $('#search').select(); }
  if (cmd === 'import') importFiles();
  if (cmd === 'nav:expiring') setView('expiring');
});

refresh();
