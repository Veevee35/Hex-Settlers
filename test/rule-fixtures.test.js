'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {verifyReport}=require('../scripts/validate_100_full_games');
const {ALL_MAPS}=require('../scripts/train_neural_ai_all_maps');

// Ordered board results including the opponent-building connection rule (1.1.7).
test('100 seeded boards retain scores, titles, affordability, spacing and connectivity',()=>{
  assert.equal(require('../scripts/board-fixtures').boardDigest(),'2d29441ef94dab054c17b248515c1d155f0e533737ccf8d083d7c97348774828');
});
test('1000 production and 1000 bank cases retain inventories, blocked losses and gold',()=>{
  assert.equal(require('../scripts/cuda-exact/exact_parity').inventoryDigest(),'bbf814acf8977cb023d59b8e363568508115af856993f57eeaf80c15e24ea24d');
});
test('100-game report rejects short/incomplete runs and mismatched neural accounting',()=>{
  const maps=ALL_MAPS.filter(x=>!x.customBuilder);
  const games=Array.from({length:100},(_,i)=>({
    gameId:`game-${i}`, modelTrainedGames:1235 + i, rules:'javascript',
    sessionIndex:i, mapId:maps[i%maps.length].id, players:maps[i%maps.length].players,
    turnNumber:42, winner:'expert',winnerVp:maps[i%maps.length].victoryPoints,
    victoryPointsToWin:maps[i%maps.length].victoryPoints,
  }));
  const report={mode:'neural_net_self_play',requestedGames:100,completedGames:100,
    startingTrainedGames:1234,finalTrainedGames:1334,mapSet:'standard',games};
  assert.equal(verifyReport(report,1234).scenariosCovered,19);
  assert.throws(()=>verifyReport({...report,completedGames:99},1234),/Not a completed/);
  assert.throws(()=>verifyReport({...report,finalTrainedGames:1333},1234),/accounting/);
  assert.throws(()=>verifyReport({...report,games:games.map(g=>({...g,mapId:'classic',players:4,victoryPointsToWin:10,winnerVp:10}))},1234),/duplicate|coverage|scenario/);
});

test('Full-match validation requires a JavaScript receipt in every game', () => {
  const maps = ALL_MAPS.filter(x => !x.customBuilder);
  const games = Array.from({ length: 100 }, (_, i) => ({
    gameId: `game-${i}`, modelTrainedGames: i + 1, rules:i?'javascript':null,
    sessionIndex: i, mapId: maps[i % maps.length].id, players: maps[i % maps.length].players,
    turnNumber: 42, winner: 'Neural', winnerVp: 14, victoryPointsToWin: maps[i % maps.length].victoryPoints,
  }));
  assert.throws(() => verifyReport({
    mode: 'neural_net_self_play', requestedGames: 100, completedGames: 100,
    startingTrainedGames: 0, finalTrainedGames: 100, mapSet: 'standard', games,
  }, 0), /Missing JavaScript receipt/);
});

test('fast self-play shares frozen topology and isolates mutable candidate state', () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  const start = source.indexOf('const simulationTopologies =');
  const end = source.indexOf('function buildGeometry(radius', start);
  assert.ok(start >= 0 && end > start);
  const clone = vm.runInNewContext(source.slice(start, end) + ';cloneGameForSimulation', {
    FAST_SELF_PLAY: true,
    deepClone: value => JSON.parse(JSON.stringify(value)),
    isFogIslandGame: game => game.fog,
  });
  const original = { geom: { nodeEdges: [[0]], nodeAdjTiles: [[0]], edgeAdjTiles: [[0]],
    nodes: [{ building: null }], edges: [{ roadOwner: null }], tiles: [{ type: 'sea' }] } };
  const first = clone(original), second = clone(original);
  assert.equal(first.geom.nodeEdges, second.geom.nodeEdges);
  assert.ok(Object.isFrozen(first.geom.nodeEdges[0]));
  first.geom.nodes[0].building = { owner: 'p1' };
  first.geom.edges[0].roadOwner = 'p1';
  first.geom.tiles[0].type = 'forest';
  for (const state of [original, second]) {
    assert.equal(state.geom.nodes[0].building, null);
    assert.equal(state.geom.edges[0].roadOwner, null);
    assert.equal(state.geom.tiles[0].type, 'sea');
  }
  const route = clone({ ...original, fog: true }, { kind: 'place_ship', edgeId: 0 });
  route.geom.edges[0].shipOwner = 'p1';
  route.geom.tiles[0].type = 'forest';
  assert.equal(original.geom.edges[0].shipOwner, undefined);
  assert.equal(original.geom.tiles[0].type, 'sea');
  const city = clone(original, { kind: 'upgrade_city', nodeId: 0 });
  city.geom.nodes[0].building = { owner: 'p1', type: 'city' };
  assert.equal(original.geom.nodes[0].building, null);
});
