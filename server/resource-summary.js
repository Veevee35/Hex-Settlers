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
    if (detail && stats.cardBreakdown && Object.hasOwn(stats.cardBreakdown, detail)) stats.cardBreakdown[detail] += Math.abs(amount);
    if (detail && stats.cardTypes) {
      const bucket = detail === 'ownRoll' && source === 'gold_production' ? 'ownGold' : detail;
      const receipt = detail === 'fromBank' || detail === 'fromPlayers';
      if (!receipt || stats.cardTypes[bucket]) sourceResourceMap(stats.cardTypes, bucket)[key] += Math.abs(amount);
    }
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

// Older archives record the actor for each replay step and the corresponding
// range of production/trade log entries. Check coverage before using a split.
function recoverCardTypes(entry) {
  const stats = entry.snapshot?.stats;
  const byPlayer = stats?.resources?.byPlayer;
  if (!byPlayer || !Array.isArray(entry.replay?.steps) || !Array.isArray(entry.log)) return;
  if (Object.values(byPlayer).every(player => player.cardTypes?.fromBank)) return;
  const records = new Map(Object.keys(byPlayer).map(id => [id, {
    ownRoll: {}, ownGold: {}, toBank: {}, toPlayers: {}, fromBank: {}, production: {}, gold: {}, banks: 0, receipts: 0,
  }]));
  function add(target, cards) {
    for (const key of RESOURCE_KEYS) target[key] = (target[key] || 0) + Number(cards?.[key] || 0);
  }
  let offset = 0;
  let roller;
  for (const step of entry.replay.steps) {
    if (!Number.isInteger(step?.logCount) || step.logCount < offset || step.logCount > entry.log.length) return;
    for (; offset < step.logCount; offset++) {
      const { kind, data } = entry.log[offset] || {};
      if (data?.kind === 'turn_undo_applied') return;
      if (kind === 'roll') roller = step.action?.kind === 'roll_dice' ? step.actorId : null;
      if (kind === 'production' && data?.gains) {
        if (!roller) return;
        for (const [id, cards] of Object.entries(data.gains)) {
          const row = records.get(id);
          if (!row) continue;
          add(data.goldChoice ? row.gold : row.production, cards);
          if (id === roller) add(data.goldChoice ? row.ownGold : row.ownRoll, cards);
        }
      }
      if (kind === 'trade' && data?.kind === 'bank') {
        const row = records.get(step.actorId);
        if (!row || step.action?.kind !== 'bank_trade' || !data.give) return;
        row.banks++;
        add(row.toBank, data.give);
        if (data.take && RESOURCE_KEYS.some(k => data.take[k] > 0)) {
          add(row.fromBank, data.take);
          row.receipts++;
        }
      }
    }
  }
  for (const [id, row] of records) {
    const player = byPlayer[id];
    const traded = player.lostBySource?.trade || {};
    if (row.banks !== stats.trades?.byPlayer?.[id]?.bank) continue;
    if (!RESOURCE_KEYS.every(k => (row.production[k] || 0) === (player.gainedBySource?.production?.[k] || 0) &&
      (row.gold[k] || 0) === (player.gainedBySource?.gold_production?.[k] || 0) && (row.toBank[k] || 0) <= (traded[k] || 0))) continue;
    for (const k of RESOURCE_KEYS) row.toPlayers[k] = (traded[k] || 0) - (row.toBank[k] || 0);
    player.cardTypes ??= { ownRoll: row.ownRoll, ownGold: row.ownGold, toBank: row.toBank, toPlayers: row.toPlayers };
    const received = player.gainedBySource?.trade;
    if (!received || player.cardTypes.fromBank || row.receipts !== row.banks) continue;
    if (!RESOURCE_KEYS.every(k => (row.fromBank[k] || 0) <= (received[k] || 0))) continue;
    player.cardTypes.fromBank = row.fromBank;
    player.cardTypes.fromPlayers = Object.fromEntries(RESOURCE_KEYS.map(k => [k, (received[k] || 0) - (row.fromBank[k] || 0)]));
  }
}

module.exports = {
  recoverCardTypes,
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
