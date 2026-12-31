'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const app = read('public/app.js');
const html = read('public/index.html');
const guide = app.slice(app.indexOf('  const DEV_CARD_COST ='), app.indexOf('  function appendRulesGuideList'));
const tooltip = app.slice(app.indexOf('  function setupPurchaseCosts()'), app.indexOf('  function renderResources()'));

class Element extends EventTarget {
  children = [];
  style = {};
  appendChild(child) { this.children.push(child); }
  replaceChildren() { this.children = []; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  emit(type, fields) { this.dispatchEvent(Object.assign(new Event(type), fields)); }
}

function setup(mapMode) {
  const button = new Element();
  const tip = new Element();
  tip.hidden = true;
  button.getBoundingClientRect = () => ({ top: 475, bottom: 515, left: 262, width: 44, height: 40 });
  tip.getBoundingClientRect = () => ({ width: 308, height: 218 });
  const document = Object.assign(new Element(), { createElement: () => new Element() });
  const window = Object.assign(new Element(), { innerWidth: 320, innerHeight: 600 });
  vm.runInNewContext(guide + tooltip, {
    document, window, ui: { purchaseCostsBtn: button, purchaseCostsTip: tip },
    state: { rules: { mapMode } }, getTextureAssetUrl: name => '/my-pack/' + name,
  });
  return { button, tip, document };
}

test('costs use the same quantities as the game and the active texture pack', () => {
  const { button, tip } = setup('seafarers');
  button.emit('pointerenter', { pointerType: 'mouse' });
  assert.equal(tip.hidden, false);
  const actual = Object.fromEntries(tip.children.map(({ children: [label, ...items] }) => [
    label.textContent.toLowerCase(),
    Object.fromEntries(items.map(item => {
      const [icon] = item.children;
      assert.equal(icon.src, '/my-pack/Ports/' + icon.alt + '.png');
      return [icon.alt, Number(item.textContent)];
    })),
  ]));
  const definitions = read('server.js').match(/const BUILD_COSTS = [\s\S]*?const DEV_CARD_COST = [^;]+;/)[0];
  const expected = vm.runInNewContext(definitions + ' ({ ...BUILD_COSTS, "development card": DEV_CARD_COST })');
  assert.deepEqual(actual, JSON.parse(JSON.stringify(expected)));
  assert.equal(tip.style.left, '6px', 'clamp tooltip on narrow screens');
  button.emit('pointerleave', { relatedTarget: tip });
  assert.equal(tip.hidden, false);
  tip.emit('pointerleave', { relatedTarget: null });
  assert.equal(tip.hidden, true);
});

test('cost control survives hand redraws and works with focus, Escape and touch', () => {
  assert.match(html, /id="rightSidebarResourcesBody"[^>]*><\/div>\s*<button id="purchaseCostsBtn"[^>]*aria-describedby="purchaseCostsTip"/);
  assert.match(html, /id="purchaseCostsTip" role="tooltip" hidden/);
  assert.doesNotMatch(html + app, /Costs: Road \(brick\+lumber\)/);
  const { button, tip, document } = setup('classic');
  button.emit('focus');
  assert.equal(tip.hidden, false);
  assert.deepEqual(tip.children.map(row => row.children[0].textContent), ['Road', 'Settlement', 'City', 'Development card']);
  document.emit('keydown', { key: 'Escape' });
  assert.equal(tip.hidden, true);
  button.emit('click');
  button.emit('pointerleave', { pointerType: 'touch' });
  assert.equal(tip.hidden, false);
  button.emit('click');
  assert.equal(tip.hidden, true);
  button.emit('click');
  document.emit('pointerdown');
  assert.equal(tip.hidden, true);
});
