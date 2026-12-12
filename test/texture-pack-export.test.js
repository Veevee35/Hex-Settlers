'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { TEXTURE_PACK_ASSET_REL } = require('../server/texture-packs');

const root = path.resolve(__dirname, '../public');
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + 1);
  assert.ok(from > 0 && to > from);
  return source.slice(from, to);
}

function browser(saved = new Map()) {
  const context = vm.createContext({
    Blob, TextEncoder, TextDecoder, ASSET_CACHE_SW_BUILD: 'test',
    openTexturePackBrowserCache: async () => ({ match: async url => saved.get(url) }),
    fetch: async url => {
      const file = decodeURIComponent(url.split('?')[0]).slice(1);
      return new Response(fs.readFileSync(path.join(root, file)));
    },
  });
  vm.runInContext(section('  const DEFAULT_TEXTURE_PACK_ID =', '  function texturePackMetaDefaults(') +
    section('  function getBuiltinTexturePackMeta(', '  function validTexturePackId(') +
    section('  function normalizeTextureAssetRelPath(', '  function resolveTextureAssetUrl(') +
    section('  const zipCrcTable =', '  async function importTexturePackZipFile('), context);
  return context;
}

for (const [id, folder] of [['default', 'texture pack'], ['simplified', 'texture-packs/simplified']]) {
  test(id + ' exports every texture including the fog counter in the upload format', async () => {
    const ctx = browser();
    const pack = ctx.getBuiltinTexturePackMeta(id);
    const {blob, filename} = await ctx.exportTexturePack(pack);
    assert.equal(filename, 'Hex-Settlers-' + pack.name + '.zip');
    assert.equal(blob.type, 'application/zip');
    const assets = await ctx.extractTexturePackAssetsFromZip(blob);
    assert.ok(assets['Numbers/fog.png']);
    assert.deepEqual(Object.keys(assets).sort(), [...TEXTURE_PACK_ASSET_REL].sort());
    for (const rel of TEXTURE_PACK_ASSET_REL) {
      const expected = fs.readFileSync(path.join(root, folder, rel));
      assert.ok(expected.equals(Buffer.from(await assets[rel].arrayBuffer())), rel);
    }
  });
}

test('board and preview fog tokens follow the selected pack and fall back for older packs', async () => {
  const ctx = browser();
  vm.runInContext(section('  function resolveTextureAssetUrl(', '  function terrainIcon(') +
    section('  function resolveLegacyTextureUrl(', '  function setTextureImageElementSrc(') +
    section('  const NUM_TOKEN_IMG =', '  const PORT_IMG =') +
    'function activeTexturePackMeta() { return active; }' +
    'function fogUrl() { return resolveLegacyTextureUrl(NUM_TOKEN_IMG.fog); }', ctx);
  ctx.active = ctx.getBuiltinTexturePackMeta('default');
  assert.equal(ctx.fogUrl(), '/art/v1/Numbers/fog.webp');
  ctx.active = ctx.getBuiltinTexturePackMeta('simplified');
  assert.equal(ctx.fogUrl(), '/texture-packs/simplified/Numbers/fog.png');
  ctx.active = { id: 'city', assets: ['Numbers/6.png'] };
  assert.equal(ctx.fogUrl(), '/art/v1/Numbers/fog.webp');
  ctx.active.assets.push('Numbers/fog.png');
  assert.equal(ctx.fogUrl(), '/__texturepacks/city/Numbers/fog.png');
  vm.runInContext("texturePackSessionUrls.city = { 'Numbers/fog.png': 'blob:city-fog' };", ctx);
  assert.equal(ctx.fogUrl(), 'blob:city-fog');
});

test('a slow previous pack cannot replace the selected fog counter', async () => {
  const ctx = browser();
  const pending = new Map();
  Object.assign(ctx, {
    images: {}, TILE_IMG: {}, DEV_IMG: {}, PORT_IMG: {}, THIEF_IMG: {},
    NUM_TOKEN_IMG: { fog: 'texture%20pack/Numbers/fog.png' },
    resolveLegacyTextureUrl: () => ctx.selection,
    window: { hexSettlersBootLoadImage: url => new Promise(resolve => pending.set(url, resolve)) },
  });
  vm.runInContext(section('  // Load images', '  if (!IS_ADMIN_PORTAL) loadImages()'), ctx);
  ctx.selection = '/art/v1/Numbers/fog.webp';
  const first = ctx.loadImages();
  ctx.selection = 'blob:custom-fog';
  const second = ctx.loadImages();
  pending.get(ctx.selection)({ src: ctx.selection });
  await second;
  pending.get('/art/v1/Numbers/fog.webp')({ src: '/art/v1/Numbers/fog.webp' });
  await first;
  assert.equal(ctx.images.num_fog.src, 'blob:custom-fog');
});

test('partial custom packs preserve only saved slots and never silently replace a missing file', async () => {
  const saved = new Map();
  const ctx = browser(saved);
  const rel = 'Resource Hexes/Field.png';
  const pack = {id:'tp-test', name:'My/Pack', assets:[rel,'../other.png']};
  const png = fs.readFileSync(path.join(root, 'texture-packs/simplified', rel));
  const url = ctx.userTextureCacheUrl(pack.id, rel);
  saved.set(url, new Response(png));
  const {blob, filename} = await ctx.exportTexturePack(pack);
  assert.equal(filename, 'Hex-Settlers-My-Pack.zip');
  const assets = await ctx.extractTexturePackAssetsFromZip(blob);
  assert.deepEqual(Object.keys(assets), [rel]);
  assert.ok(png.equals(Buffer.from(await assets[rel].arrayBuffer())));
  saved.clear();
  await assert.rejects(ctx.exportTexturePack(pack), /Missing texture file/);
  saved.set(url, new Response('not a PNG'));
  await assert.rejects(ctx.exportTexturePack(pack), /Invalid PNG/);
});

test('service worker upgrades keep user packs while clearing the last release', async () => {
  const events = {}, deleted = [];
  const prefix = 'hexsettlers-asset-cache-';
  vm.runInNewContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), {
    self: { addEventListener(name, handler){ events[name] = handler; }, clients:{claim(){}} },
    caches: { keys: async () => [prefix+'release-old', prefix+'texturepack-v1', 'unrelated'],
      delete: async name => deleted.push(name) },
  });
  let finished;
  events.activate({waitUntil(promise){ finished = promise; }});
  await finished;
  assert.deepEqual(deleted, [prefix+'release-old']);
});
