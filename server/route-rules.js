'use strict';

// A route may end at another player's building, but cannot continue through it.
// Existing pieces on the far side can still extend from their other endpoint.
function routeConnectsAtNode(geom, nodeId, playerId, ownerKey, ignoreEdgeId) {
  const node = geom.nodes[nodeId];
  if (!node) return false;
  if (node.building) return node.building.owner === playerId;
  for (const id of geom.nodeEdges[nodeId]) {
    if (id !== ignoreEdgeId && geom.edges[id][ownerKey] === playerId) return true;
  }
  return false;
}

function edgeConnectsToPlayer({ geom }, edgeId, playerId) {
  const edge = geom.edges[edgeId];
  return routeConnectsAtNode(geom, edge.a, playerId, 'roadOwner') ||
    routeConnectsAtNode(geom, edge.b, playerId, 'roadOwner');
}

function shipEdgeConnectsToPlayer({ geom }, edgeId, playerId, fromEdgeId = null) {
  const edge = geom.edges[edgeId];
  if (!edge) return false;
  return routeConnectsAtNode(geom, edge.a, playerId, 'shipOwner', fromEdgeId) ||
    routeConnectsAtNode(geom, edge.b, playerId, 'shipOwner', fromEdgeId);
}

module.exports = { edgeConnectsToPlayer, shipEdgeConnectsToPlayer };
