'use strict';

// Pulls plain text out of documents so their contents can be searched, and hashes files for duplicate detection.

const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { unzipSync, strFromU8 } = require('fflate');

const MAX_BYTES = 60 * 1024 * 1024; // don't try to read anything bigger than this
const MAX_CHARS = 50000; // text kept per document
const MAX_PDF_PAGES = 60;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function xmlToText(xml) {
  return decodeEntities(
    xml
      .replace(/<\/(w:p|a:p|text:p|text:h|si|table:table-row)>/g, '\n')
      .replace(/<(w:tab|w:br|text:tab|text:line-break|text:s)\b[^>]*\/?>/g, ' ')
      .replace(/<\/(w:tc|table:table-cell)>/g, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

const naturalNum = (name) => Number((name.match(/(\d+)\.xml$/) || [])[1] || 0);

function officeText(buf, ext) {
  let want;
  if (['docx', 'docm', 'dotx'].includes(ext)) want = (n) => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(n);
  else if (['xlsx', 'xlsm'].includes(ext)) want = (n) => n === 'xl/sharedStrings.xml' || n === 'xl/workbook.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n);
  else if (['pptx', 'ppsx'].includes(ext)) want = (n) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(n);
  else if (['odt', 'ods', 'odp'].includes(ext)) want = (n) => n === 'content.xml';
  else return '';

  const files = unzipSync(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), {
    filter: (f) => want(f.name) && f.originalSize < 40 * 1024 * 1024,
  });
  const names = Object.keys(files).sort((a, b) => (a.replace(/\d+\.xml$/, '') === b.replace(/\d+\.xml$/, '') ? naturalNum(a) - naturalNum(b) : a.localeCompare(b)));

  const parts = [];
  for (const name of names) {
    let xml = strFromU8(files[name]);
    if (name === 'xl/workbook.xml') {
      // Only sheet names are interesting here.
      parts.push([...xml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => decodeEntities(m[1])).join('\n'));
      continue;
    }
    if (/^xl\/worksheets\//.test(name)) {
      // Cells normally point into sharedStrings; only inline strings carry text of their own.
      xml = [...xml.matchAll(/<is>([\s\S]*?)<\/is>/g)].map((m) => m[1] + '</si>').join('');
      if (!xml) continue;
    }
    parts.push(xmlToText(xml));
  }
  return parts.filter(Boolean).join('\n');
}

let pdfjsPromise = null;
async function pdfText(buf) {
  pdfjsPromise ||= import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfjs = await pdfjsPromise;
  const task = pdfjs.getDocument({
    data: new Uint8Array(buf),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    let out = '';
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let p = 1; p <= pages && out.length < MAX_CHARS; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      out += content.items.map((i) => (i.str || '') + (i.hasEOL ? '\n' : ' ')).join('') + '\n';
      page.cleanup();
    }
    return out.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  } finally {
    await task.destroy();
  }
}

const PLAIN = new Set(['txt', 'md', 'csv', 'log', 'json', 'xml', 'html', 'htm', 'rtf', 'tsv']);
const OFFICE = new Set(['docx', 'docm', 'dotx', 'xlsx', 'xlsm', 'pptx', 'ppsx', 'odt', 'ods', 'odp']);

const canExtract = (ext) => ext === 'pdf' || PLAIN.has(ext) || OFFICE.has(ext);

async function extractText(abs, ext, size) {
  if (!canExtract(ext) || size > MAX_BYTES || size === 0) return '';
  let text = '';
  if (PLAIN.has(ext)) {
    const fh = await fsp.open(abs, 'r');
    try {
      const buf = Buffer.alloc(Math.min(size, MAX_CHARS * 4));
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      const raw = buf.subarray(0, bytesRead);
      text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8');
      if (ext === 'html' || ext === 'htm' || ext === 'xml') text = xmlToText(text);
      if (ext === 'rtf') text = text.replace(/\\[a-z]+-?\d* ?|[{}]/gi, ' ');
    } finally {
      await fh.close();
    }
  } else {
    const buf = await fsp.readFile(abs);
    text = ext === 'pdf' ? await pdfText(buf) : officeText(buf, ext);
  }
  return text.replace(/\u0000/g, '').slice(0, MAX_CHARS);
}

function hashFile(abs) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    fs.createReadStream(abs)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

module.exports = { extractText, hashFile, canExtract };
