'use strict';
const {resolveDepartedTitleChallenge} = require('./departure');

// A route addition or move leaves other networks unchanged. Buildings and
// removals pass no owner and recompute every route, including blocked nodes.
function createScoring({playerById,playerName,pushLog}) {
  function computeVP(state) {
    const vp = {};
    for (const p of state.players) vp[p.id] = 0;

    // Buildings
    for (const n of state.geom.nodes) {
      if (n.building) vp[n.building.owner] += (n.building.type === 'city') ? 2 : 1;
    }

    // Victory point dev cards (played/revealed)
    for (const p of state.players) vp[p.id] += (p.vpDev || 0);

    // Seafarers: "new island" bonus VP (tracked per-player as a running total)
    for (const p of state.players) vp[p.id] += (p.newIslandVP || 0);

    // Through the Desert: across-the-desert bonus VP (tracked per-player).
    for (const p of state.players) vp[p.id] += (p.ttdFarSideVP || 0);

    // Largest Army (2 VP)
    if (state.largestArmy && state.largestArmy.playerId) vp[state.largestArmy.playerId] += 2;

    // Longest Road (2 VP)
    if (state.longestRoad && state.longestRoad.playerId) vp[state.longestRoad.playerId] += 2;

    for (const p of state.players) p.vp = vp[p.id] || 0;
  }

  // -------------------- Longest Road --------------------

  function computeLongestRoadForPlayer(game, playerId) {
    if (!game || !game.geom || !game.geom.edges || !game.geom.nodes) return 0;
    const edges = game.geom.edges;
    const nodes = game.geom.nodes;

    // Build set of route edges owned by player (roads + ships)
    const playerEdges = [];
    for (const e of edges) {
      if (e.roadOwner === playerId || e.shipOwner === playerId) playerEdges.push(e.id);
    }
    if (playerEdges.length === 0) return 0;

    // Only visit intersections touched by this player's routes.
    const adj = [];
    const starts = [];
    const blocked = [];
    for (const eid of playerEdges) {
      const e = edges[eid];
      for (const nodeId of [e.a, e.b]) {
        if (!adj[nodeId]) {
          adj[nodeId] = [];
          starts.push(nodeId);
          const owner = nodes[nodeId]?.building?.owner;
          blocked[nodeId] = !!owner && owner !== playerId;
        }
        adj[nodeId].push(eid);
      }
    }
    const used = new Uint8Array(edges.length);

    function dfs(nodeId, remaining, isStart) {
      // You may end at a blocked node, but you cannot pass through it.
      if (!remaining || (blocked[nodeId] && !isStart)) return 0;

      let best = 0;
      for (const eid of adj[nodeId]) {
        if (used[eid]) continue;
        used[eid] = 1;
        const e = edges[eid];
        const next = (e.a === nodeId) ? e.b : e.a;
        const len = 1 + dfs(next, remaining - 1, false);
        used[eid] = 0;
        if (len === remaining) return len;
        if (len > best) best = len;
      }
      return best;
    }

    let maxLen = 0;
    for (const startNode of starts) {
      const len = dfs(startNode, playerEdges.length, true);
      if (len === playerEdges.length) return len;
      if (len > maxLen) maxLen = len;
    }
    return maxLen;
  }

  function recomputeLongestRoad(game, changedRouteOwner) {
    if (!game) return;
    if (!game.longestRoad) game.longestRoad = { playerId: null, length: 0 };

    const prevOwner = game.longestRoad.playerId || null;
    let nextOwner = null;
    let bestLen = 0;
    {
      const lengths = new Map();
      for (const p of (game.players || [])) {
        // Settlement placement calls this without an owner because it can split
        // any opponent's route. A road or ship affects only its owner's route.
        const reuseLength = changedRouteOwner && p.id !== changedRouteOwner && Number.isInteger(p.longestRoadLen);
        const len = reuseLength ? p.longestRoadLen : computeLongestRoadForPlayer(game, p.id);
        lengths.set(p.id, len);
        p.longestRoadLen = len;
        if (!p.departed && len > bestLen) bestLen = len;
      }

      const departedResolution = resolveDepartedTitleChallenge({
        players: game.players,
        ownerId: game.longestRoad.playerId || null,
        benchmark: game.longestRoad.length || 0,
        minimum: 5,
        scoreForPlayer: (player) => lengths.get(player.id) || 0,
      });
      if (departedResolution) {
        const prevOwner = game.longestRoad.playerId;
        game.longestRoad = { playerId: departedResolution.playerId, length: departedResolution.score };
        if (departedResolution.surpassed) {
          pushLog(game, `${playerName(game, departedResolution.playerId)} surpassed the departed holder and claimed Longest Road (${departedResolution.score}).`, 'system', {
            kind: 'longest_road', from: prevOwner, to: departedResolution.playerId, length: departedResolution.score,
          });
        }
        return;
      }

      const eligible = bestLen >= 5;
      const candidates = eligible
        ? Array.from(lengths.entries()).filter(([pid, l]) => l === bestLen && !playerById(game, pid)?.departed).map(([pid]) => pid)
        : [];


      if (candidates.length === 1) {
        nextOwner = candidates[0];
      } else if (candidates.length > 1) {
        // Tie: existing holder keeps if they're part of the tie, otherwise unclaimed.
        if (prevOwner && candidates.includes(prevOwner)) nextOwner = prevOwner;
        else nextOwner = null;
      } else {
        nextOwner = null;
      }
    }

    // Update holder + log transitions
    const changed = prevOwner !== nextOwner;
    game.longestRoad = { playerId: nextOwner, length: bestLen };

    if (changed) {
      if (prevOwner && nextOwner) {
        pushLog(game, `${playerName(game, nextOwner)} claimed Longest Road (${bestLen}).`, 'system', { kind: 'longest_road', from: prevOwner, to: nextOwner, length: bestLen });
      } else if (!prevOwner && nextOwner) {
        pushLog(game, `${playerName(game, nextOwner)} claimed Longest Road (${bestLen}).`, 'system', { kind: 'longest_road', to: nextOwner, length: bestLen });
      } else if (prevOwner && !nextOwner) {
        pushLog(game, `Longest Road is now unclaimed.`, 'system', { kind: 'longest_road', from: prevOwner, length: bestLen });
      }
    } else {
      // Keep length in sync
      if (game.longestRoad) game.longestRoad.length = bestLen;
    }
  }

  function recomputeLargestArmy(game) {
    if (!game) return;
    if (!game.largestArmy) game.largestArmy = { playerId: null, size: 0 };
    const departedResolution = resolveDepartedTitleChallenge({
      players: game.players,
      ownerId: game.largestArmy.playerId || null,
      benchmark: game.largestArmy.size || 0,
      minimum: 3,
      scoreForPlayer: (player) => player.army || 0,
    });
    if (departedResolution) {
      const prevOwner = game.largestArmy.playerId;
      game.largestArmy = { playerId: departedResolution.playerId, size: departedResolution.score };
      if (departedResolution.surpassed) {
        pushLog(game, `${playerName(game, departedResolution.playerId)} surpassed the departed holder and claimed Largest Army (${departedResolution.score}).`, 'system', {
          kind: 'largest_army', from: prevOwner, to: departedResolution.playerId, size: departedResolution.score,
        });
      }
      return;
    }
    let best = 0;
    let nextOwner = null;
    let tie = false;
    const prevOwner = game.largestArmy.playerId || null;
    for (const p of (game.players || [])) {
      if (!p || p.departed) continue;
      const size = Math.max(0, Math.floor(Number(p && p.army || 0)));
      if (size < 3) continue;
      if (size > best) {
        best = size;
        nextOwner = p.id;
        tie = false;
      } else if (size === best && best >= 3) {
        if (prevOwner && (p.id === prevOwner || nextOwner === prevOwner)) {
          nextOwner = prevOwner;
          tie = false;
        } else {
          tie = true;
        }
      }
    }
    if (tie && nextOwner !== prevOwner) nextOwner = null;
    game.largestArmy = { playerId: nextOwner, size: best };
  }
  return {computeVP,computeLongestRoadForPlayer,recomputeLongestRoad,recomputeLargestArmy};
}
module.exports={createScoring};
