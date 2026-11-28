'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function section(file, start, end) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}

const kinds = ['brick', 'lumber', 'wool', 'grain', 'ore'];
const empty = () => Object.fromEntries(kinds.map(kind => [kind, 0]));

function goldChoice(kind, stock, amount = 2) {
  const player = { resources: empty() };
  const game = { bank: { ...empty(), ...stock }, special: { kind, amount, forPlayerId: 'p' }, eventSeq: 1 };
  const handlers = section('server.js', "  if (kind === 'choose_discovery') {", "  if (kind === 'roll_dice') {");
  const choose = vm.runInNewContext('(action) => { const kind = action.kind; ' + handlers + '}', {
    game, RESOURCE_KINDS: kinds, playerId: 'p', playerName: () => 'Player', playerById: () => player,
    ensureBank() {}, pushLog() {},
    grantFromBankStats(g, id, hand, resource, count) {
      assert.ok(count <= g.bank[resource]);
      g.bank[resource] -= count;
      hand[resource] += count;
      return count;
    },
  });
  return { player, game, choose };
}

test('invalid gold picks are atomic and retrying pays exactly once', () => {
  const { game, player, choose } = goldChoice('production_gold', { ore: 1, grain: 1 });
  for (const choices of [['ore', 'invalid'], ['ore', 'ore']]) {
    assert.equal(choose({ kind: 'choose_production_gold', choices }).ok, false);
    assert.deepEqual(player.resources, empty());
    assert.deepEqual(game.bank, { ...empty(), ore: 1, grain: 1 });
    assert.equal(game.special.forPlayerId, 'p');
  }
  const valid = { kind: 'choose_production_gold', choices: ['grain', 'ore'] };
  assert.equal(choose(valid).ok, true);
  assert.equal(choose(valid).ok, false);
  assert.deepEqual(player.resources, { ...empty(), ore: 1, grain: 1 });
  assert.deepEqual(game.bank, empty());
});

test('short and empty banks can resolve production and discovery', () => {
  for (const [stock, choices] of [[1, ['ore']], [1, ['ore', 'ore']], [0, []]]) {
    const { player, game, choose } = goldChoice('production_gold', { ore: stock });
    assert.equal(choose({ kind: 'choose_production_gold', choices }).ok, true);
    assert.equal(game.phase, 'main-actions');
    assert.equal(player.resources.ore, stock);
  }
  for (const stock of [0, 1]) {
    const { game, choose } = goldChoice('discovery_gold', { ore: stock });
    if (stock) assert.equal(choose({ kind: 'choose_discovery', resourceKind: 'brick' }).ok, false);
    assert.equal(choose({ kind: 'choose_discovery', resourceKind: 'ore' }).ok, true);
    assert.equal(game.lastEvent.amount, stock);
    assert.equal(game.special, null);
  }
});

test('a delayed heartbeat gives the socket time to reply, then detects sustained silence', () => {
  let now = 1000, tick;
  const closes = [];
  const ws = { readyState: 1, send() {}, close: (...args) => closes.push(args) };
  const context = vm.createContext({
    Date: { now: () => now }, ws, WebSocket: { OPEN: 1 }, CLIENT_HEARTBEAT_MS: 20000,
    websocketAuthenticated: false, websocketHeartbeatTimer: null, websocketLastMessageAt: 0,
    websocketHeartbeatRttMs: null, setInterval(fn) { tick = fn; return 1; }, clearInterval() {},
  });
  vm.runInContext(section('public/app.js', '  function stopWebsocketHeartbeat()', '  function clearRoomRecoveryState()'), context);
  context.startWebsocketHeartbeat(ws);
  now += 180000;
  tick();
  assert.equal(closes.length, 0);
  for (let i = 0; i < 5; i++) {
    now += 20000;
    context.websocketLastMessageAt = now - 1;
    tick();
  }
  assert.equal(closes.length, 0);
  for (let i = 0; i < 3; i++) { now += 20000; tick(); }
  assert.deepEqual(closes, [[4000, 'Heartbeat timeout']]);
});
