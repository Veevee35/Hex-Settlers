'use strict';

// Offline artwork tool. The game serves the checked-in PNGs without Sharp.
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { TEXTURE_PACK_ASSET_REL } = require('../server/texture-packs');
const art = path.resolve(__dirname, '../public/art/v1');
const publicRoot = path.resolve(__dirname, '../public');

const terrain = {
  Desert:     ['#d4ad7e'],
  Field:      ['#f9e56c', 'Ports/grain.webp'],
  Forest:     ['#389957', 'Ports/lumber.webp'],
  GoldFields: ['#f39611', 'gold-resource.webp'],
  Hills:      ['#ce6043', 'Ports/brick.webp'],
  Mountains:  ['#9099a5', 'Ports/ore.webp'],
  Pasture:    ['#a0d16d', 'Ports/wool.webp'],
  Seas:       ['#3079df'],
  Unexplored: ['#a6b9ce'],
};

async function hexFace(name) {
  const [color, icon] = terrain[name];
  // Point-up faces share the exact bounds used by the canvas. A narrow seam
  // distinguishes neighbors of the same color. Keep the icon clear of buildings at the lower vertex.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="416" height="480">
    <polygon points="208,0 416,120 416,360 208,480 0,360 0,120"
      fill="${color}" stroke="#082639" stroke-opacity=".34" stroke-width="4"/>
  </svg>`;
  const face = sharp(Buffer.from(svg));
  if (icon) {
    const input = await sharp(path.join(art, icon)).resize(106, 106).png().toBuffer();
    face.composite([{ input, left: 155, top: 304 }]);
  }
  return face;
}

async function build() {
  const manifestPath = path.resolve(__dirname, '../docs/art-assets.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  // Keep the Default PNG fallback and download tree in sync with its WebPs.
  // The development cards already use their original PNG sources.
  for (const folder of ['texture pack', 'texture-packs/simplified']) {
    for (const rel of TEXTURE_PACK_ASSET_REL) {
      if (rel.startsWith('Dev Cards/')) continue;
      const tile = folder === 'texture-packs/simplified' && rel.startsWith('Resource Hexes/') ? path.basename(rel, '.png') : null;
      const source = tile ? terrain[tile][1] : rel.replace(/\.png$/, '.webp');
      const image = tile ? await hexFace(tile) : sharp(path.join(art, source));
      const bytes = await image.png({ compressionLevel: 9 }).toBuffer();
      fs.writeFileSync(path.join(publicRoot, folder, rel), bytes);
      const origin = source && 'public/art/v1/' + source;
      manifest['public/' + folder + '/' + rel] = {
        source: origin || 'Project terrain palette',
        bytes: bytes.length,
        method: tile ? 'Flat hex ' + terrain[tile][0] + (source ? ' with resource icon' : '') : 'PNG export of project artwork',
        rights: origin ? manifest[origin].rights : 'Original project drawing. No external artwork.',
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    }
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}

build().catch(error => { console.error(error); process.exitCode = 1; });
