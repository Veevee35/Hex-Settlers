'use strict';
const {sanitizeLogEntriesForViewer} = require('./private-log');

// Read-only, short-lived projections. Serialize synchronously before any
// action. Copy every mutable branch that needs redaction, including fog.
function filterStatsForViewer(stats, viewerId) {
  if (!stats || !viewerId) return null;
  const onlyViewer = (records) => (records && Object.prototype.hasOwnProperty.call(records, viewerId))
    ? { [viewerId]: records[viewerId] }
    : {};
  // These views are serialized immediately and never mutated, so shallowly copy
  // only the branches whose per-player records must be filtered.
  const s = { ...stats };
  // Dice results are public game information, so retain every player's roll
  // buckets for the live Dice Stats player filter. Keep private breakdowns scoped.
  for (const key of ['turnTimes', 'resources', 'builds', 'trades', 'dev', 'actions']) {
    if (stats[key]) s[key] = { ...stats[key], byPlayer: onlyViewer(stats[key].byPlayer) };
  }
  if (stats.thieves) {
    const filterThief = (thief) => thief ? {
      ...thief,
      movesByPlayer: onlyViewer(thief.movesByPlayer),
      stealsByPlayer: onlyViewer(thief.stealsByPlayer),
      stolenFromByPlayer: onlyViewer(thief.stolenFromByPlayer),
    } : thief;
    s.thieves = {
      ...stats.thieves,
      robber: filterThief(stats.thieves.robber),
      pirate: filterThief(stats.thieves.pirate),
    };
  }
  return s;
}

function createViewerState(RESOURCE_KINDS, roomRole) {
  function buildSanitizableState(game) {
    const state = { ...game };
    for (const key of Object.keys(state)) {
      if (key.startsWith('_')) delete state[key];
    }
    delete state.replay;
    delete state.devDeck;
    delete state.diceAlgorithmState;
    delete state.tradeTimerPause;
    state.canUndoPreviousTurn = !!game._previousTurnSnapshot;
    if (state.canUndoPreviousTurn) state.undoTargetPhase = game._previousTurnSnapshot.phase;
    state.devDeckCount = game.devDeck?.length || 0;
    state.log = game.log || [];
    if (Array.isArray(game.geom?.tiles)) {
      state.geom = { ...game.geom, tiles: game.geom.tiles.map(tile => {
        if (!tile?.fog || tile.revealed) return tile;
        const {hiddenType, hiddenNumber, ...visible} = tile;
        return { ...visible, type:'unexplored', number:null };
      }) };
    }
    return state;
  }

  function sanitizeStateFor(game, viewerId, baseState = null) {
    // Per-player state view: keeps dev deck order hidden and other players' hands private.
    // Replay history is retrieved explicitly from game history; never broadcast it
    // with every live state update.
    const source = baseState || buildSanitizableState(game);
    const state = { ...source };
    state.players = (source.players || []).map((player) => ({ ...player }));
    if (source.lastEvent && typeof source.lastEvent === 'object') state.lastEvent = { ...source.lastEvent };

    // Each discarding player sees their own deadline; the server wakes at the earliest one.
    if (state.phase === 'discard' && state.timer && state.rules?.playerActionMs &&
        state.discard?.required?.[viewerId] && !state.discard.done?.[viewerId]) {
      const durationMs = state.rules.playerActionMs[viewerId] ?? state.rules.playTurnMs;
      const offset = durationMs - state.timer.durationMs;
      state.timer = durationMs ? { ...state.timer, durationMs, endsAt: state.timer.endsAt + offset } : null;
      if (state.paused && state.pause) state.pause = { ...state.pause, remainingMs: state.pause.remainingMs + offset };
    }

    const isGameOver = state.phase === 'game-over';

    // Keep rich stats for the post-game overlay, but avoid leaking per-player
    // resource/trade details during an active game.
    if (state.stats) {
      try {
        state.stats = isGameOver ? state.stats : filterStatsForViewer(state.stats, viewerId);
      } catch (_) { state.stats = null; }
    }

    // Hide other players' resource breakdown + dev card identities (classic Catan hand secrecy).
    for (const p of (state.players || [])) {
      const orig = p;
      const res = (orig && orig.resources) ? orig.resources : (p.resources || {});
      const handCount = RESOURCE_KINDS.reduce((a, k) => a + (res[k] || 0), 0);
      const devCount = (orig && orig.devCards) ? orig.devCards.length : ((p.devCards || []).length);
      p.handCount = handCount;
      p.devCount = devCount;

      if (!isGameOver && p.id !== viewerId) {
        delete p.resources;
        delete p.devCards;
      }
    }

    // Sanitize private events
    if (state.lastEvent) {
      if (state.lastEvent.type === 'devcard_draw' && state.lastEvent.playerId !== viewerId) {
        delete state.lastEvent.cardType;
        delete state.lastEvent.cardId;
      }
      if (state.lastEvent.type === 'steal_result' && state.lastEvent.playerId !== viewerId && state.lastEvent.victimId !== viewerId) {
        delete state.lastEvent.resourceKind;
      }
    }

    state.log = sanitizeLogEntriesForViewer(state.log, viewerId);

    return state;
  }

  function stateForRoomSocket(room, ws, memberId, baseState = null, stateCache = null) {
    const game = room && room.game;
    if (!game) return null;
    if (roomRole(room, memberId) !== 'spectator') {
      const cacheKey = `player:${memberId}`;
      if (stateCache && stateCache.has(cacheKey)) return stateCache.get(cacheKey);
      const state = sanitizeStateFor(game, memberId, baseState);
      if (stateCache) stateCache.set(cacheKey, state);
      return state;
    }
    const activePlayers = (game.players || []).filter((player) => player && !player.departed && (game.turnOrder || []).includes(player.id));
    let viewId = String(ws && ws._spectatorViewId || '');
    if (!activePlayers.some((player) => player.id === viewId)) {
      viewId = activePlayers.some((player) => player.id === game.currentPlayerId)
        ? game.currentPlayerId
        : (activePlayers[0] && activePlayers[0].id) || '';
      if (ws) ws._spectatorViewId = viewId || null;
    }
    const cacheKey = `spectator:${viewId}`;
    if (stateCache && stateCache.has(cacheKey)) return stateCache.get(cacheKey);
    // A spectator may follow any camera, but is not that player's authenticated
    // identity. Never send a selected player's hidden resource or development
    // cards to someone watching the match.
    const state = sanitizeStateFor(game, '__spectator__', baseState);
    state.spectatorMode = true;
    state.spectatorViewPlayerId = viewId || null;
    if (stateCache) stateCache.set(cacheKey, state);
    return state;
  }
  return { buildSanitizableState, sanitizeStateFor, stateForRoomSocket };
}
module.exports = { createViewerState };
