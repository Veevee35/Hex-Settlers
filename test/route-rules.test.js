'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { edgeConnectsToPlayer, shipEdgeConnectsToPlayer } = require('../server/route-rules');

// 0 -- 1 -- 2 -- 3
//      |
//      4
function board(ownerKey) {
  const nodes = Array.from({ length: 5 }, () => ({ building: null }));
  const edges = [[0,1], [1,2], [2,3], [1,4]].map(([a,b], id) => ({ id, a, b }));
  const nodeEdges = [[0], [0,1,3], [1,2], [2], [3]];
  edges[0][ownerKey] = 'red';
  return { geom: { nodes, edges, nodeEdges } };
}

for (const [kind, ownerKey, connects] of [
  ['road', 'roadOwner', edgeConnectsToPlayer],
  ['ship', 'shipOwner', shipEdgeConnectsToPlayer],
]) {
  test(kind + ' cannot continue or branch through an opponent building from either direction', () => {
    const game = board(ownerKey);
    const { nodes, edges } = game.geom;
    assert.equal(connects(game, 1, 'red'), true);
    for (const type of ['settlement', 'city']) {
      nodes[1].building = { owner: 'blue', type };
      assert.equal(connects(game, 1, 'red'), false);
      assert.equal(connects(game, 3, 'red'), false);
      assert.equal(connects(game, 1, 'blue'), true);
      [edges[1].a, edges[1].b] = [edges[1].b, edges[1].a];
      assert.equal(connects(game, 1, 'red'), false);
    }
    // You may build up to a blocked intersection from the other end.
    edges[2][ownerKey] = 'red';
    assert.equal(connects(game, 1, 'red'), true);
  });

  test(kind + ' built before the settlement remains usable beyond the blocked intersection', () => {
    const game = board(ownerKey);
    const { nodes, edges } = game.geom;
    edges[1][ownerKey] = 'red';
    nodes[1].building = { owner: 'blue', type: 'settlement' };
    assert.equal(connects(game, 2, 'red'), true);
    assert.equal(connects(game, 3, 'red'), false);
    assert.equal(edges[0][ownerKey], 'red');
    assert.equal(edges[1][ownerKey], 'red');
  });
}

test('a moved ship cannot use its old edge or connect through an opponent', () => {
  const game = board('shipOwner');
  game.geom.nodes[1].building = { owner: 'blue', type: 'city' };
  game.geom.edges[2].shipOwner = 'red';
  assert.equal(shipEdgeConnectsToPlayer(game, 1, 'red', 2), false);
  assert.equal(shipEdgeConnectsToPlayer(game, 1, 'red', 0), true);
});

test('changing route type still requires your own building', () => {
  const game = board('roadOwner');
  assert.equal(shipEdgeConnectsToPlayer(game, 1, 'red'), false);
  game.geom.nodes[1].building = { owner: 'red', type: 'city' };
  assert.equal(shipEdgeConnectsToPlayer(game, 1, 'red'), true);
});
