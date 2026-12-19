// Copies the PDF.js browser build into src/vendor so the window can draw PDF thumbnails.
const fs = require('fs');
const path = require('path');

const from = path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'build');
const to = path.join(__dirname, '..', 'src', 'vendor');
fs.mkdirSync(to, { recursive: true });
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) fs.copyFileSync(path.join(from, f), path.join(to, f));
console.log('PDF.js copied to src/vendor');
