'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const fitHelper = appJs.slice(appJs.indexOf('  function fitBoardToViewport('), appJs.indexOf('  function render()'));

test('the initial board fits desktop and phone canvases, including off-center maps', () => {
  const tiles = [{ cx: -4, cy: -3 }, { cx: 5, cy: 6 }, { cx: 100, cy: 100, hidden: true }];
  for (const phase of ['lobby', 'setup1-settlement']) {
    for (const [width, height] of [[880, 650], [390, 540], [760, 400]]) {
      const view = { autoFit: true, scale: 150, ox: 0, oy: 0 };
      const context = vm.createContext({ view, state: { phase, geom: { tiles } }, shouldHideOuterSeaBorderTileClient: tile => !!tile.hidden });
      vm.runInContext(fitHelper, context);
      vm.runInContext(`fitBoardToViewport(${width}, ${height})`, context);
      assert.ok(view.scale > 0 && Number.isFinite(view.scale));
      for (const tile of tiles.filter(tile => !tile.hidden)) {
        for (const dx of [-Math.sqrt(3) / 2, Math.sqrt(3) / 2]) {
          const x = (tile.cx + dx) * view.scale + width / 2 + view.ox;
          assert.ok(x >= 15.99 && x <= width - 15.99, `tile fits width ${width}`);
        }
        for (const dy of [-1, 1]) {
          const y = (tile.cy + dy) * view.scale + height / 2 + view.oy;
          assert.ok(y >= 15.99 && y <= height - 15.99, `tile fits height ${height}`);
        }
      }
    }
  }
});

test('manual board positioning survives renders and an empty preview is safe', () => {
  const view = { autoFit: false, scale: 80, ox: 25, oy: -30 };
  const context = vm.createContext({ view, state: { phase: 'lobby', geom: { tiles: [{ cx: 1, cy: 1 }] } }, shouldHideOuterSeaBorderTileClient: () => false });
  vm.runInContext(fitHelper, context);
  vm.runInContext('fitBoardToViewport(390, 540)', context);
  assert.deepEqual(view, { autoFit: false, scale: 80, ox: 25, oy: -30 });
  vm.runInContext('view.autoFit = true; state = null; fitBoardToViewport(390, 540)', context);
  assert.equal(view.scale, 80);
});


test('Seafarers keeps interior sea hexes visible and trims only outer navigation sea', () => {
  const start = appJs.indexOf('  function shouldHideOuterSeaBorderTileClient(');
  const end = appJs.indexOf('  function edgeAdjTilesAfterOuterSeaTrimClient(', start);
  assert.ok(start >= 0 && end > start);
  const source = appJs.slice(start, end);
  const tiles = [
    { id: 0, type: 'sea' },
    { id: 1, type: 'sea' },
    { id: 2, type: 'forest' },
  ];
  const state = {
    rules: { mapMode: 'seafarers', seafarersScenario: 'through_the_desert' },
    geom: { tiles, tileNeighbors: [
      [1, 2, 3, 4, 5, 6], // playable interior sea hex
      [0, 2, 3],          // navigation-only border sea hex
      [0, 1],             // coast remains visible
    ] },
  };
  const context = vm.createContext({ state });
  vm.runInContext(source, context);
  const hidden = id => vm.runInContext(`shouldHideOuterSeaBorderTileClient(state.geom.tiles[${id}])`, context);
  assert.equal(hidden(0), false, 'interior sea must render');
  assert.equal(hidden(1), true, 'only outside sea border is trimmed');
  assert.equal(hidden(2), false, 'land must render');
  state.rules.seafarersScenario = 'fog_island';
  assert.equal(hidden(0), false, 'Fog Island interior sea must render');
  state.rules.seafarersScenario = 'four_islands_78';
  assert.equal(hidden(1), false, '7-8 player maps retain outer sea');
  state.rules.mapMode = 'classic';
  assert.equal(hidden(1), false, 'classic mode does not trim sea');
});

test('automatic fit includes open-boundary ports on either side of an island', () => {
  for (const sign of [-1, 1]) {
    const port = {edgeId:0, landTileId:0};
    const x = sign * Math.sqrt(3)/2;
    const geom = {
      tiles:[{cx:0,cy:0}], nodes:[{x,y:-.5},{x,y:.5}],
      edges:[{a:0,b:1}], ports:[port],
    };
    const view={autoFit:true};
    const sandbox = vm.createContext({state:{phase:'lobby',geom},view,shouldHideOuterSeaBorderTileClient:()=>false});
    vm.runInContext(fitHelper, sandbox);
    sandbox.fitBoardToViewport(360,640);
    const {portPos} = sandbox.portMarkerPosition(port,.46);
    const center = 180 + portPos.x * view.scale + view.ox;
    assert.ok(sign * portPos.x > .866);
    assert.ok(center - view.scale*.295 >= 15.99);
    assert.ok(center + view.scale*.295 <= 344.01);
  }
});

test('painted ships stay upright without wake lines and wood beams follow the route without flattening custom sprites', () => {
  const extract=(start,end)=>appJs.slice(appJs.indexOf(start),appJs.indexOf(end,appJs.indexOf(start)));
  const calls=[];
  const image={src:'/art/v1/Tokens/tokens_blue.webp'};
  const ctx={save(){},restore(){},translate(){},rotate(){},setLineDash(){},beginPath(){},moveTo(){},lineTo(){},
    stroke(){assert.fail('edge sprites must not draw a line behind the piece');}};
  const sandbox=vm.createContext({view:{scale:60},STRUCT:{ready:true},ctx,pickStructImg:()=>image,
    drawStructureSprite(...args){calls.push(args);return true;}});
  vm.runInContext(extract('  function usesPaintedArt(', '  function drawHarborFrame(')+
    extract('  function drawEdgeStructureSprite(', '  function drawSettlement('),sandbox);
  assert.equal(sandbox.numberCenterY(image, 100, 60), 100);
  assert.equal(sandbox.numberCenterY({src:'/texture-packs/simplified/Resource%20Hexes/Field.png'},100,60),91);
  assert.equal(sandbox.numberCenterY({src:'/__texturepacks/custom/Resource%20Hexes/Field.png'},100,60),100);
  const draw=kind=>sandbox.drawEdgeStructureSprite(kind,1,10,10,10,70);
  draw('ship');draw('road');
  image.src='/texture-packs/simplified/Tokens/tokens_blue.png';
  draw('ship');draw('road');
  assert.deepEqual(calls.slice(2), calls.slice(0,2), 'Simplified uses the same upright ships and road cells');
  image.src='/__texturepacks/custom/Tokens/tokens_blue.png';
  draw('ship');
  assert.equal(calls[0][4],calls[0][5]);
  assert.equal(calls[0][6],0);
  assert.equal(calls[1][6],Math.PI/2);
  assert.deepEqual(calls[4].slice(4),[30,10,Math.PI/2]);
});

test('number images draw once over the tile without a painted disc behind transparent pixels', () => {
  const start = appJs.indexOf('      // A hidden tile gets exactly one counter');
  const end = appJs.indexOf('\n    }', start);
  assert.ok(start > 0 && end > start);
  const paint = new vm.Script(appJs.slice(start, end));
  const calls = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {},
    arc() { calls.push('disc'); }, fill() { calls.push('fill'); }, stroke() { calls.push('rim'); },
    drawImage(...args) { calls.push(args); }, fillText(text) { calls.push(text); },
  };
  const images = {};
  const board = { ctx, images, t: { number: 10 }, fogHidden: false, view: { scale: 150 },
    c: { x: 100, y: 120 }, img: {}, numberCenterY: (_, y) => y, usesPaintedArt: image => !!image.builtin };
  for (const src of ['blob:custom', '/__texturepacks/custom/Numbers/10.png', '/art/v1/Numbers/10.webp']) {
    const builtin = src.startsWith('/art/');
    const image = images.num_10 = { src, builtin };
    calls.length = 0;
    paint.runInNewContext({ ...board });
    const size = builtin ? 106.5 : 100;
    assert.deepEqual(calls, [[image, 100 - size / 2, 120 - size / 2, size, size]]);
  }
  calls.length = 0;
  delete images.num_10;
  paint.runInNewContext({ ...board });
  assert.deepEqual(calls, ['disc', 'fill', 'rim', '10']);
});

test('painted sea, fog and land keep their upright artwork at every axial position', () => {
  const start = appJs.indexOf('      if (usesPaintedArt(img)) {');
  const end = appJs.indexOf('      } else {', start);
  assert.ok(start > 0 && end > start);
  const paint = new vm.Script(appJs.slice(start, end) + '}');
  for (const imgKey of ['sea', 'unexplored', 'forest']) {
    for (const q of [-3, 0, 1, 2]) {
      const calls = [], img = { src: '/art/v1/' + imgKey + '.webp' };
      paint.runInNewContext({imgKey, img, t:{q,r:1}, usesPaintedArt:()=>true,
        minDrawX:5, minDrawY:9, maxDrawX:109, maxDrawY:129,
        ctx:{drawImage(...args){ calls.push(args); }}});
      assert.deepEqual(calls, [[img, 5, 9, 104, 120]]);
    }
  }
});

test('piece shadows follow player colors, zoom and display density, including rotated roads', () => {
  const extract = (start, end) => appJs.slice(appJs.indexOf(start), appJs.indexOf(end,appJs.indexOf(start)));
  const draws = [];
  const image = {src: '/art/v1/Tokens/tokens_black.webp'};
  let ratio = 1;
  const ctx = {
    save(){}, restore(){}, translate(){}, rotate(){},
    getTransform(){ return {a: ratio}; },
    drawImage(){ draws.push({color:this.shadowColor, blur:this.shadowBlur, drop:this.shadowOffsetY}); }
  };
  const runtime = vm.createContext({ctx, STRUCT:{ready:true}, structTileSizeForImage:()=>320,
    pickStructImg:()=>image, STRUCT_CELL:{settlement:{c:0,r:0}}});
  vm.runInContext(
    extract('  const BLACK_PIECE_INDEX =', '  const STRUCT_IMG_SRC =') +
    extract('  function playerColorIndex(', '  function tokenBgPosPct(') +
    extract('  function usesPaintedArt(', '  function drawHarborFrame(') +
    extract('  function setPieceShadow(', '  function drawFogCounter(') +
    extract('  function drawStructureSprite(', '  function drawEdgeStructureSprite('), runtime);
  function draw(kind, color, size) {
    draws.length = 0;
    runtime.drawStructureSprite(kind, runtime.playerColorIndex(color), 20, 30, size, size, kind==='road'?Math.PI/2:0);
    return draws[0];
  }
  for (const kind of ['road','ship','settlement','city']) {
    for (const black of ['#111111','#000000','#000','black']) {
      const shadow = draw(kind, black, 80);
      assert.equal(shadow.color, '#ffffff');
      // Preserve both white layers from 1.0.60.
      const blur = 80 * (kind === 'road' ? .135 : .19);
      assert.deepEqual(draws, [
        {color:'#ffffff', blur, drop:blur * .22},
        {color:'#ffffff', blur:blur * .42, drop:0},
      ]);
    }
    for (const color of ['#e74c3c','#3498db','#2ecc71','#f1c40f','#8000f8','#88f8f8','#f8f8f8','#f86800','#ff6ec7']) {
      const cast = draw(kind, color, 80);
      assert.equal(draws.length, 3);
      assert.ok(draws.every(layer => layer.color === 'rgba(0, 0, 0, .98)'));
      assert.ok(cast.drop > 0 && draws[1].drop === 0 && draws[2].drop === 0);
      assert.ok(cast.blur > draws[1].blur && draws[1].blur > draws[2].blur);
    }
    const small = draw(kind, '#3498db', 32);
    const large = draw(kind, '#3498db', 100);
    assert.equal(large.color, 'rgba(0, 0, 0, .98)');
    assert.ok(large.blur > small.blur && large.drop > small.drop);
    ratio = 2;
    const dense = draw(kind, '#3498db', 100);
    assert.equal(dense.blur, 2 * large.blur);
    assert.equal(dense.drop, 2 * large.drop);
    ratio = 1;
  }
  image.src = '/custom/tokens_black.png';
  assert.equal(draw('ship','#111111',60).color,'#ffffff');
  assert.equal(draws.length, 1, 'preserve custom sprite transparency');
  image.src = '/custom/tokens_blue.png';
  draw('settlement','#3498db',60);
  assert.equal(draws.length, 1, 'custom colored pieces are also drawn once');
});
