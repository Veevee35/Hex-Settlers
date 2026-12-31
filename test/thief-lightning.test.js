'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'table.js'), 'utf8');

function board({ sevens = 0, phase = 'main-await-roll', robber = 0, pirate = 1 } = {}) {
  const tiles = [0, 1, 2, 3].map(id => ({ id, robber: id === robber, pirate: id === pirate }));
  return { id: 'room', players: [], phase, geom: { tiles, edges: [] },
    diceStats: { 7: sevens }, lastRoll: sevens ? { roll: 7 } : null };
}

function setup(reduced = false) {
  let time = 1000;
  const window = {};
  const document = { hidden: false, getElementById: () => ({ addEventListener() {} }) };
  vm.runInNewContext(source, {
    window, document, MutationObserver: class { observe() {} },
    matchMedia: () => ({ matches: reduced }), performance: { now: () => time },
    setTimeout: () => 1,
  });
  function paint(state, elapsed = 250) {
    time += elapsed;
    const lit = [];
    let animating = false;
    for (const tile of state.geom.tiles.filter(t => t.robber || t.pirate)) {
      let segments = 0, drawn = false;
      const ctx = {
        save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, arc() {},
        fillRect() {}, moveTo() {}, lineTo() { segments++; }, stroke() { drawn = true; },
        createRadialGradient: () => ({ addColorStop() {} }),
      };
      window.hexTable.paintThiefLightning(ctx, tile, 100, 80, 28, () => { animating = true; });
      if (drawn) {
        assert.ok(segments > 1, 'lightning should have branching strokes');
        lit.push(tile.id);
      }
    }
    assert.equal(animating, !reduced && lit.length > 0);
    return lit;
  }
  return { update: window.hexTable.update, paint, document };
}

test('each seven lights both pieces once, including consecutive sevens', () => {
  const { update, paint } = setup();
  const six = { ...board({ phase: 'main-actions' }), diceStats: { 6: 1, 7: 0 }, lastRoll: { roll: 6 } };
  update(board(), six);
  assert.deepEqual(paint(six), []);
  const discard = board({ sevens: 1, phase: 'discard' });
  const choice = board({ sevens: 1, phase: 'pirate-or-robber' });
  update(board(), discard);
  assert.deepEqual(paint(discard), [0, 1]);
  assert.deepEqual(paint(discard, 2250), []);
  update(discard, choice);
  assert.deepEqual(paint(choice), []);
  update(board({ sevens: 1 }), choice); // Pre-roll Knight with a previous seven.
  assert.deepEqual(paint(choice), []);
  const again = board({ sevens: 2, phase: 'pirate-or-robber' });
  update(board({ sevens: 1 }), again);
  assert.deepEqual(paint(again), [0, 1]);
  const moved = board({ sevens: 2, phase: 'main-actions', pirate: 3 });
  update(again, moved);
  assert.deepEqual(paint(moved), [3], 'a fast move replaces the roll effect');
});

test('a move lights only the destination, even without a roll', () => {
  for (const piece of ['robber', 'pirate']) {
    const { update, paint } = setup();
    const moved = board({ phase: 'main-actions', [piece]: 2 });
    update(board({ phase: 'pirate-or-robber' }), moved);
    assert.deepEqual(paint(moved), [2]);
  }
});

test('joining and background updates do not replay a seven', () => {
  const { update, paint, document } = setup();
  const rolled = board({ sevens: 1, phase: 'discard' });
  update(null, rolled);
  assert.deepEqual(paint(rolled), []);
  document.hidden = true;
  update(board(), rolled);
  document.hidden = false;
  assert.deepEqual(paint(rolled), []);
});

test('reduced motion gives the Classic robber a static, temporary highlight', () => {
  const { update, paint } = setup(true);
  const rolled = board({ sevens: 1, pirate: null, phase: 'robber-move' });
  update(board({ pirate: null }), rolled);
  assert.deepEqual(paint(rolled), [0]);
  assert.deepEqual(paint(rolled, 2250), []);
});
