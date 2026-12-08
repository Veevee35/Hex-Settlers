'use strict';

// Gold is a virtual summary resource. It never enters a player's hand, but it
// lets postgame statistics represent Gold Field production and robber-blocked
// Gold Field opportunities without pretending they were one of the five cards.
const RESOURCE_KEYS = Object.freeze(['brick', 'lumber', 'wool', 'grain', 'ore', 'gold']);
const RESOURCE_GAIN_SOURCES = Object.freeze(['setup', 'production', 'gold_production', 'discover', 'trade', 'steal', 'dev', 'other']);
const RESOURCE_LOSS_SOURCES = Object.freeze(['build', 'trade', 'steal', 'discard', 'monopoly', 'blocked', 'dev', 'other']);

const TILE_RESOURCE_KINDS = Object.freeze({
  brick: 'brick',
  hill: 'brick',
  hills: 'brick',
  grain: 'grain',
  field: 'grain',
  fields: 'grain',
  wheat: 'grain',
  lumber: 'lumber',
  forest: 'lumber',
  forests: 'lumber',
  wood: 'lumber',
  ore: 'ore',
  mountain: 'ore',
  mountains: 'ore',
  wool: 'wool',
  pasture: 'wool',
  pastures: 'wool',
  sheep: 'wool',
  gold: 'gold',
  goldfield: 'gold',
  goldfields: 'gold',
  gold_field: 'gold',
  gold_fields: 'gold',
});

function emptyResourceMap() {
  return { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, gold: 0 };
}

function ensureResourceMap(value) {
  const map = value && typeof value === 'object' ? value : {};
  for (const key of RESOURCE_KEYS) {
    const amount = Number(map[key] || 0);
    map[key] = Number.isFinite(amount) ? amount : 0;
  }
  return map;
}

function ensurePlayerResourceStats(value = {}) {
  const stats = value && typeof value === 'object' ? value : {};
  stats.gained = ensureResourceMap(stats.gained);
  stats.lost = ensureResourceMap(stats.lost);
  stats.gainedBySource = stats.gainedBySource && typeof stats.gainedBySource === 'object' ? stats.gainedBySource : {};
  stats.lostBySource = stats.lostBySource && typeof stats.lostBySource === 'object' ? stats.lostBySource : {};
  stats.byTurn = stats.byTurn && typeof stats.byTurn === 'object' ? stats.byTurn : {};
  for (const source of RESOURCE_GAIN_SOURCES) stats.gainedBySource[source] = ensureResourceMap(stats.gainedBySource[source]);
  for (const source of RESOURCE_LOSS_SOURCES) stats.lostBySource[source] = ensureResourceMap(stats.lostBySource[source]);
  return stats;
}

function ensureResourceStatsForPlayers(stats, players = []) {
  const target = stats && typeof stats === 'object' ? stats : {};
  target.resources = target.resources && typeof target.resources === 'object' ? target.resources : {};
  target.resources.byPlayer = target.resources.byPlayer && typeof target.resources.byPlayer === 'object'
    ? target.resources.byPlayer
    : {};

  for (const player of (Array.isArray(players) ? players : [])) {
    const playerId = String(player && player.id || '').trim();
    if (!playerId) continue;
    target.resources.byPlayer[playerId] = ensurePlayerResourceStats(target.resources.byPlayer[playerId]);
  }
  return target.resources;
}

function blockedProductionByPlayer(tile, nodes, resourceKind) {
  const kind = String(resourceKind || '');
  if (!tile || !tile.robber || !RESOURCE_KEYS.includes(kind)) return {};

  const losses = {};
  const nodeList = Array.isArray(nodes) ? nodes : [];
  const corners = Array.isArray(tile.cornerNodeIds) ? tile.cornerNodeIds : [];
  for (const nodeId of corners) {
    const building = nodeList[nodeId] && nodeList[nodeId].building;
    const playerId = String(building && building.owner || '').trim();
    if (!playerId) continue;
    if (!losses[playerId]) losses[playerId] = emptyResourceMap();
    losses[playerId][kind] += building.type === 'city' ? 2 : 1;
  }
  return losses;
}

function resourceKindForTileType(tileType) {
  const key = String(tileType || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return TILE_RESOURCE_KINDS[key] || null;
}

function sourceResourceMap(container, source) {
  const key = String(source || 'other');
  container[key] = ensureResourceMap(container[key]);
  return container[key];
}

function applyResourceDelta(value, delta, source = 'other', turn = 0, detail) {
  const stats = ensurePlayerResourceStats(value);
  const sourceKey = String(source || 'other');
  const turnKey = Number.isFinite(Number(turn)) ? Math.floor(Number(turn)) : 0;
  stats.byTurn[turnKey] = ensureResourceMap(stats.byTurn[turnKey]);

  for (const key of RESOURCE_KEYS) {
    const amount = Number(delta && delta[key] || 0);
    if (!Number.isFinite(amount) || amount === 0) continue;
    if (amount > 0) {
      stats.gained[key] += amount;
      sourceResourceMap(stats.gainedBySource, sourceKey)[key] += amount;
    } else {
      const lost = -amount;
      stats.lost[key] += lost;
      sourceResourceMap(stats.lostBySource, sourceKey)[key] += lost;
    }
    // Pre-existing games lack the full history needed for these lifetime totals.
    if (detail && stats.cardBreakdown) stats.cardBreakdown[detail] += Math.abs(amount);
    stats.byTurn[turnKey][key] += amount;
  }
  return stats;
}

function applyResourceOpportunityLoss(value, losses, source = 'blocked') {
  const stats = ensurePlayerResourceStats(value);
  const sourceMap = sourceResourceMap(stats.lostBySource, source);
  for (const key of RESOURCE_KEYS) {
    const amount = Math.max(0, Number(losses && losses[key] || 0));
    if (Number.isFinite(amount) && amount > 0) sourceMap[key] += amount;
  }
  return stats;
}

module.exports = {
  RESOURCE_GAIN_SOURCES,
  RESOURCE_KEYS,
  RESOURCE_LOSS_SOURCES,
  applyResourceDelta,
  applyResourceOpportunityLoss,
  blockedProductionByPlayer,
  emptyResourceMap,
  ensurePlayerResourceStats,
  ensureResourceStatsForPlayers,
  resourceKindForTileType,
};
