'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  clearShipPlacementMarker,
  edgeTouchesSeaForShip,
  markShipPlacedThisOpportunity,
  rulesTreatOuterBoundaryAsSea,
  shipMoveOpportunityKey,
  shipWasPlacedThisOpportunity,
} = require('../server/ship-rules');

function stateFor(scenario, tileTypes, edgeAdjTiles) {
  return {
    rules: { mapMode: 'seafarers', seafarersScenario: scenario },
    geom: {
      tiles: tileTypes.map((type, id) => ({ id, type })),
      edgeAdjTiles,
    },
  };
}

test('all Seafarers maps treat exposed perimeter edges as sea', () => {
  for (const scenario of [
    'four_islands',
    'through_the_desert',
    'fog_island',
    'heading_for_new_shores',
    'six_islands',
    'through_the_desert_56',
    'fog_island_56',
    'test_builder',
    'test_builder_56',
    'test_builder_78',
    'cartographer_4_manual',
    'cartographer_4_random',
    'cartographer_56_manual',
    'cartographer_56_random',
  ]) {
    const state = stateFor(scenario, ['hills'], [[0]]);
    assert.equal(rulesTreatOuterBoundaryAsSea(state.rules), true, scenario);
    assert.equal(edgeTouchesSeaForShip(state, 0, [0]), true, scenario);
  }
});

test('inland, hidden and Classic land edges remain invalid ship edges', () => {
  const internalLandEdge = stateFor('cartographer_4_random', ['hills', 'forest'], [[0, 1]]);
  assert.equal(edgeTouchesSeaForShip(internalLandEdge, 0, [0, 1]), false);

  const boundary = stateFor('four_islands', ['hills'], [[0]]);
  assert.equal(edgeTouchesSeaForShip(boundary, 0, []), false);
  boundary.rules = { mapMode: 'classic' };
  assert.equal(rulesTreatOuterBoundaryAsSea(boundary.rules), false);
  assert.equal(edgeTouchesSeaForShip(boundary, 0, [0]), false);
});

test('explicit and trimmed sea adjacency remain valid for every Seafarers scenario', () => {
  const coastline = stateFor('four_islands', ['hills', 'sea'], [[0, 1]]);
  assert.equal(edgeTouchesSeaForShip(coastline, 0, [0, 1]), true);
  assert.equal(edgeTouchesSeaForShip(coastline, 0, [0]), true);
});


test('newly placed ships stay locked only for the current normal or paired extra-turn opportunity', () => {
  const state = {
    turnNumber: 12,
    currentPlayerId: 'p1',
    paired: { enabled: true, stage: 'p1' },
    shipPlacedOpportunityByEdge: {},
  };

  const marker = markShipPlacedThisOpportunity(state, 7, 'p1');
  assert.equal(marker.opportunityKey, shipMoveOpportunityKey(state, 'p1'));
  assert.equal(shipWasPlacedThisOpportunity(state, 7, 'p1'), true);
  assert.equal(shipWasPlacedThisOpportunity(state, 7, 'p2'), false);

  // A paired extra turn is a distinct action opportunity even if a host or restored
  // game retains the same global turn number.
  state.paired.stage = 'p2';
  assert.equal(shipWasPlacedThisOpportunity(state, 7, 'p1'), false);

  state.paired.stage = 'p1';
  state.turnNumber += 1;
  assert.equal(shipWasPlacedThisOpportunity(state, 7, 'p1'), false);

  clearShipPlacementMarker(state, 7);
  assert.equal(state.shipPlacedOpportunityByEdge['7'], undefined);
});
