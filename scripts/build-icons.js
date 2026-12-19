// Renders the DocNest logo into every icon the app needs:
//   assets/icon.png      512px, used by electron-builder and the window on non-Windows systems
//   assets/icon-256.png  256px, used for the drag image
//   assets/icon.ico      multi-size Windows icon for the .exe, installer, shortcuts, taskbar and tray
// Small sizes (16-32px) use logo-small.svg, a simplified mark that stays crisp in the taskbar and tray.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const assets = path.join(__dirname, '..', 'assets');
const full = path.join(assets, 'logo.svg');
const small = path.join(assets, 'logo-small.svg');

// Rasterize well above the target size, then downscale for clean edges.
const render = (svg, size) => sharp(svg, { density: svg === small ? 288 : 384 }).resize(size, size).png().toBuffer();

/** A 32-bit BMP icon entry: what every Windows component can read, unlike PNG entries below 256px. */
async function bmpEntry(svg, size) {
  const { data } = await sharp(await render(svg, size)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); // header size
  header.writeInt32LE(size, 4); // width
  header.writeInt32LE(size * 2, 8); // height: colour + mask
  header.writeUInt16LE(1, 12); // planes
  header.writeUInt16LE(32, 14); // bits per pixel
  header.writeUInt32LE(size * size * 4, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = ((size - 1 - y) * size + x) * 4; // bottom-up rows
      const dst = (y * size + x) * 4;
      pixels[dst] = data[src + 2]; // B
      pixels[dst + 1] = data[src + 1]; // G
      pixels[dst + 2] = data[src]; // R
      pixels[dst + 3] = data[src + 3]; // A
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskRow * size); // all zero: transparency comes from the alpha channel
  return Buffer.concat([header, pixels, mask]);
}

/** Packs icon entries into a .ico file. */
function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach(({ size, data }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...images.map((im) => im.data)]);
}

(async () => {
  fs.writeFileSync(path.join(assets, 'icon.png'), await render(full, 512));
  fs.writeFileSync(path.join(assets, 'icon-256.png'), await render(full, 256));

  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const images = [];
  for (const size of sizes) {
    const svg = size <= 32 ? small : full;
    images.push({ size, data: size >= 256 ? await render(svg, size) : await bmpEntry(svg, size) });
  }
  fs.writeFileSync(path.join(assets, 'icon.ico'), buildIco(images));
  console.log('Icons written to assets/ (icon.png, icon-256.png, icon.ico)');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
