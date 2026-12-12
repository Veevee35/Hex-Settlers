'use strict';
// Inject immutable board templates and geometry operations once. The generators
// intentionally use the caller's random stream during seeded simulation.
function createScenarios({
  axialDist, shuffle, axialKey,
  HEX_DIRS, buildGeometryFromAxials, placeRandomPirate,
  SIX_ISLANDS_LAND_KEYS, TTD_START_ISLAND_KEYS, TTD56_RED_KEYS,
  TTD56_ISLAND_KEYS, FOG_ISLAND_START_LAND_KEYS, FOG_ISLAND_START_ISLAND_A_KEYS,
  FOG_ISLAND_START_ISLAND_B_KEYS, FOG_ISLAND_FOG_KEYS, FOG_ISLAND_56_START_LAND_KEYS,
  FOG_ISLAND_56_START_ISLAND_A_KEYS, FOG_ISLAND_56_START_ISLAND_B_KEYS, FOG_ISLAND_56_FOG_KEYS,
  HFNS_LAND_KEYS, HFNS_MAIN_ISLAND_KEYS,
}) {
function generateBoardClassicWithSea(geom) {
  // Classic Catan land (19 tiles) surrounded by a ring of sea tiles.
  // Assumes geom radius >= 3.
  const base = geom.tiles || [];
  const allTiles = base.map(t => ({ ...t, type: 'sea', number: null, robber: false, pirate: false }));

  // Inner 19 tiles are those within axial distance 2.
  const inner = allTiles.filter(t => axialDist(t.q, t.r) <= 2).map(t => t.id);

  const types = [
    ...Array(4).fill('forest'),
    ...Array(4).fill('pasture'),
    ...Array(4).fill('field'),
    ...Array(3).fill('hills'),
    ...Array(3).fill('mountains'),
    'desert',
  ];
  const tokens = [2,3,3,4,4,5,5,6,6,8,8,9,9,10,10,11,11,12];

  const nbs = geom.tileNeighbors || [];

  function attempt() {
    const tiles = allTiles.map(t => ({ ...t }));
    const ttypes = shuffle(types.slice());
    const ttokens = shuffle(tokens.slice());

    // Assign land types
    for (let i = 0; i < inner.length; i++) {
      const id = inner[i];
      tiles[id].type = ttypes[i];
    }

    // Assign number tokens
    let k = 0;
    for (const id of inner) {
      if (tiles[id].type === 'desert') {
        tiles[id].number = null;
        tiles[id].robber = true;
      } else {
        tiles[id].number = ttokens[k++];
        tiles[id].robber = false;
      }
    }

    // 6/8 adjacency only among inner land tiles
    const innerSet = new Set(inner);
    for (const id of inner) {
      const num = tiles[id].number;
      if (num === 6 || num === 8) {
        for (const nb of (nbs[id] || [])) {
          if (!innerSet.has(nb)) continue;
          const nn = tiles[nb].number;
          if (nn === 6 || nn === 8) return null;
        }
      }
    }

    return tiles;
  }

  let tiles = null;
  for (let i = 0; i < 300 && !tiles; i++) tiles = attempt();
  if (!tiles) {
    // fallback without the adjacency constraint
    tiles = allTiles.map(t => ({ ...t }));
    const ttypes = shuffle(types.slice());
    const ttokens = shuffle(tokens.slice());
    for (let i = 0; i < inner.length; i++) tiles[inner[i]].type = ttypes[i];
    let k = 0;
    for (const id of inner) {
      if (tiles[id].type === 'desert') { tiles[id].number = null; tiles[id].robber = true; }
      else tiles[id].number = ttokens[k++];
    }
  }

  return tiles;
}

function classic56LandCoords() {
  // 30-land layout in a 3-4-5-6-5-4-3 silhouette.
  // Uses axial (q,r) coordinates inside a radius-4 geometry.
  const coords = [];

  // r = -3..3 with counts 3,4,5,6,5,4,3
  const rows = [
    { r: -3, q0: 0, q1: 2 },
    { r: -2, q0: -1, q1: 2 },
    { r: -1, q0: -2, q1: 2 },
    { r:  0, q0: -3, q1: 2 },
    { r:  1, q0: -3, q1: 1 },
    { r:  2, q0: -3, q1: 0 },
    { r:  3, q0: -3, q1: -1 },
  ];

  for (const row of rows) {
    for (let q = row.q0; q <= row.q1; q++) coords.push({ q, r: row.r });
  }
  return coords;
}

function classic56AxialsWithSeaRing() {
  // Build a compact geometry for Classic 5–6:
  // land silhouette + exactly 1-ring of surrounding sea.
  // (Removes the extra 9 sea tiles that appear when using a full radius-4 hex.)
  const keySet = new Set();

  function add(q, r) {
    const k = axialKey(q, r);
    if (keySet.has(k)) return;
    keySet.add(k);
  }

  const land = classic56LandCoords();
  for (const c of land) add(c.q, c.r);

  // Add one sea ring around land.
  for (const c of land) {
    for (const [dq, dr] of HEX_DIRS) add(c.q + dq, c.r + dr);
  }

  // Convert to a stable axial list (sorted) for deterministic ids.
  const axials = Array.from(keySet).map(k => {
    const [q, r] = k.split(',').map(Number);
    return { q, r };
  });
  axials.sort((a, b) => (a.r - b.r) || (a.q - b.q));
  return axials;
}

function buildGeometryClassic56() {
  return buildGeometryFromAxials(classic56AxialsWithSeaRing());
}

function generateBoardClassic56WithSea(geom) {
  // Classic 5–6 player land (30 tiles) surrounded by sea.
  // Uses a compact geometry (land + 1-ring sea) when available.
  const base = geom.tiles || [];
  const allTiles = base.map(t => ({ ...t, type: 'sea', number: null, robber: false, pirate: false }));

  const idByKey = new Map();
  for (const t of allTiles) idByKey.set(axialKey(t.q, t.r), t.id);

  const landIds = [];
  for (const c of classic56LandCoords()) {
    const id = idByKey.get(axialKey(c.q, c.r));
    if (id !== undefined) landIds.push(id);
  }

  // Guard: if geometry mismatch, fall back to classic-with-sea.
  if (landIds.length !== 30) return generateBoardClassicWithSea(geom);
  const baseTypes = [
    ...Array(6).fill('forest'),
    ...Array(6).fill('pasture'),
    ...Array(6).fill('field'),
    ...Array(5).fill('hills'),
    ...Array(5).fill('mountains'),
    ...Array(2).fill('desert'),
    ];

  // 28 number discs (2 deserts have no number)
  const baseTokens = [
    2,2,
    3,3,3,
    4,4,4,
    5,5,5,
    6,6,6,
    8,8,8,
    9,9,9,
    10,10,10,
    11,11,11,
    12,12,
  ];

  const nbs = geom.tileNeighbors || [];
  const landSet = new Set(landIds);

  function attempt() {
    const tiles = allTiles.map(t => ({ ...t, robber: false, pirate: false }));

    const ttypes = shuffle(baseTypes.slice());

    // Assign land types
    for (let i = 0; i < landIds.length; i++) {
      const id = landIds[i];
      tiles[id].type = ttypes[i];
    }
    // Assign numbers (guarantee: no adjacent red tokens 6/8)
    let robberPlaced = false;
    for (const id of landIds) {
      // reset land numbers
      if (landSet.has(id)) tiles[id].number = null;
      if (tiles[id].type === 'desert') {
        if (!robberPlaced) { tiles[id].robber = true; robberPlaced = true; }
      }
    }

    // Ensure robber exists
    if (!robberPlaced) {
      const pick = landIds[Math.floor(Math.random() * landIds.length)];
      tiles[pick].robber = true;
      tiles[pick].number = null;
      tiles[pick].type = 'desert';
      robberPlaced = true;
    }

    const nonDesert = landIds.filter(id => tiles[id].type !== 'desert');

    // Separate red numbers and others
    const redNums = shuffle([6,6,6,8,8,8]);
    const otherPool = baseTokens.filter(n => n !== 6 && n !== 8);
    const otherNums = shuffle(otherPool.slice());
    // Pick red positions so that no two 6/8 are adjacent.
    // On a hex grid, tiles with the same parity of (q + r) are never adjacent.
    const order = shuffle(nonDesert.slice());
    const p0 = nonDesert.filter(id => (((tiles[id].q + tiles[id].r) & 1) === 0));
    const p1 = nonDesert.filter(id => (((tiles[id].q + tiles[id].r) & 1) !== 0));
    let candidates = [];
    if (p0.length >= redNums.length && p1.length >= redNums.length) {
      candidates = (Math.random() < 0.5) ? p0 : p1;
    } else {
      candidates = (p0.length >= redNums.length) ? p0 : p1;
    }
    if (candidates.length < redNums.length) return null;
    const redPos = shuffle(candidates.slice()).slice(0, redNums.length);
    const redSet = new Set(redPos);

    // Place red numbers
    for (let i = 0; i < redNums.length; i++) tiles[redPos[i]].number = redNums[i];

    // Place remaining numbers
    let oi = 0;
    for (const id of order) {
      if (redSet.has(id)) continue;
      tiles[id].number = otherNums[oi++];
    }
    if (oi !== otherNums.length) return null;

    // 6/8 adjacency constraint on land only
    for (const id of landIds) {
      const num = tiles[id].number;
      if (num !== 6 && num !== 8) continue;
      for (const nb of (nbs[id] || [])) {
        if (!landSet.has(nb)) continue;
        const nn = tiles[nb].number;
        if (nn === 6 || nn === 8) return null;
      }
    }
    return tiles;
  }

  let tiles = null;
  for (let i = 0; i < 8000 && !tiles; i++) tiles = attempt();

  if (!tiles) {
    // Extremely unlikely; keep trying with new shuffles.
    for (let i = 0; i < 40000 && !tiles; i++) tiles = attempt();
  }

  return tiles;
}

function seafarersBaseAllSea(geom) {
  const tiles = geom.tiles || [];
  return tiles.map(t => ({ ...t, type: 'sea', number: null, robber: false, pirate: false }));
}

function hasAdjacentSixEightForPlacement(geom, localTiles) {
  const byId = new Map(localTiles.map(t => [t.id, t]));
  for (const t of localTiles) {
    if (t.number !== 6 && t.number !== 8) continue;
    const nbs = geom.tileNeighbors?.[t.id] || [];
    for (const nid of nbs) {
      const ot = byId.get(nid);
      if (!ot) continue;
      if (ot.number === 6 || ot.number === 8) return true;
    }
  }
  return false;
}

function hasGoldSixOrEight(localTiles) {
  return (localTiles || []).some((tile) => tile && tile.type === 'gold' && (tile.number === 6 || tile.number === 8));
}

function moveSixEightOffGold(localTiles) {
  const tiles = Array.isArray(localTiles) ? localTiles : [];
  for (const gold of tiles.filter((tile) => tile && tile.type === 'gold' && (tile.number === 6 || tile.number === 8))) {
    const replacement = tiles.find((tile) => tile && tile.type !== 'gold' && tile.number != null && tile.number !== 6 && tile.number !== 8);
    if (!replacement) continue;
    const previous = replacement.number;
    replacement.number = gold.number;
    gold.number = previous;
  }
  return !hasGoldSixOrEight(tiles);
}

// Reserve 6s and 8s for ordinary resource tiles before assigning other numbers.
// Used by both Cartographer and Scattered Tiles, including manual drafts and
// the final fallback if the non-adjacent-red-number layout cannot be found.
function assignCartographerLandNumbers(landTiles, numbersPool) {
  if (!Array.isArray(landTiles) || landTiles.length !== numbersPool.length) return false;
  const redNumbers = shuffle(numbersPool.filter((number) => number === 6 || number === 8));
  const otherNumbers = shuffle(numbersPool.filter((number) => number !== 6 && number !== 8));
  const ordinaryTiles = shuffle(landTiles.filter((tile) => tile && tile.type !== 'gold'));
  if (ordinaryTiles.length < redNumbers.length) return false;
  for (const tile of landTiles) tile.number = null;
  for (let i = 0; i < redNumbers.length; i++) ordinaryTiles[i].number = redNumbers[i];
  const remaining = shuffle(landTiles.filter((tile) => tile.number == null));
  for (let i = 0; i < remaining.length; i++) remaining[i].number = otherNumbers[i];
  return !hasGoldSixOrEight(landTiles);
}

function pickLandTileIds(allTiles, landKeys) {
  const landTileIds = [];
  for (const t of allTiles) {
    const key = `${t.q},${t.r}`;
    if (landKeys.has(key)) landTileIds.push(t.id);
  }
  return landTileIds;
}

function startSeafarersRobberAndPirate(allTiles, preferDesertIds = null, opts = null) {
  // Robber: prefer a desert if the scenario has one, otherwise any land.
  const landIds = allTiles.filter(t => t.type !== 'sea').map(t => t.id);
  const desertIds = preferDesertIds || allTiles.filter(t => t.type === 'desert').map(t => t.id);
  const robberPool = (desertIds && desertIds.length) ? desertIds : landIds;
  if (!opts?.skipRobber && robberPool && robberPool.length) {
    const rid = robberPool[Math.floor(Math.random() * robberPool.length)];
    allTiles[rid].robber = true;
  }

  // Pirate: random sea tile.
  placeRandomPirate(allTiles, {
    excludeUnrevealedFog: !!opts?.excludeUnrevealedFog,
  });
}

function generateBoardSeafarersFourIslands(geom) {
  // Seafarers scenario: "Four Islands" (embedded within a 1-hex sea border).
  const allTiles = seafarersBaseAllSea(geom);

  const landKeys = new Set([
    '0,-3', '2,-3', '3,-3',
    '-1,-2', '1,-2', '2,-2', '3,-2',
    '-2,-1', '-1,-1', '1,-1', '2,-1',
    '0,0',
    '-3,1', '-2,1', '1,1', '2,1',
    '-3,2', '-2,2', '-1,2', '1,2',
    '-3,3', '-2,3', '0,3'
  ]);

  const landTileIds = pickLandTileIds(allTiles, landKeys);

  const types = shuffle([
    ...Array(5).fill('forest'),
    ...Array(5).fill('pasture'),
    ...Array(5).fill('field'),
    ...Array(4).fill('hills'),
    ...Array(4).fill('mountains'),
  ]);

  const numbers = shuffle([
    2,
    3, 3,
    4, 4, 4,
    5, 5, 5,
    6, 6,
    8, 8,
    9, 9, 9,
    10, 10, 10,
    11, 11, 11,
    12,
  ]);

  let placed = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    const tt = shuffle(types.slice());
    const nn = shuffle(numbers.slice());
    const local = [];
    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      local.push({ id, type: tt[i], number: nn[i] });
    }
    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }
  if (!placed) {
    const tt = shuffle(types.slice());
    const nn = shuffle(numbers.slice());
    placed = landTileIds.map((id, i) => ({ id, type: tt[i], number: nn[i] }));
  }

  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
  }

  startSeafarersRobberAndPirate(allTiles);
  return allTiles;
}



function generateBoardSeafarersSixIslands(geom) {
  // 5–6 player Seafarers "Six Islands": layout fixed to SIX_ISLANDS_LAND_KEYS.
  // Tile types + number discs are randomized each game, with a basic 6/8 adjacency check.
  const allTiles = seafarersBaseAllSea(geom);

  const idByKey = new Map();
  for (const t of allTiles) idByKey.set(axialKey(t.q, t.r), t.id);

  const landTileIds = [];
  for (const key of SIX_ISLANDS_LAND_KEYS) {
    const id = idByKey.get(key);
    if (id !== undefined) landTileIds.push(id);
  }

  // 32 land tiles: 6 hills, 7 forests, 7 pastures, 6 fields, 6 mountains
  const typesBase = [
    ...Array(6).fill('hills'),
    ...Array(7).fill('forest'),
    ...Array(7).fill('pasture'),
    ...Array(6).fill('field'),
    ...Array(6).fill('mountains'),
  ];

  // 32 number discs (per provided component list)
  const numbersBase = [
    2, 2,
    3, 3, 3,
    4, 4, 4, 4,
    5, 5, 5, 5,
    6, 6, 6, 6,
    8, 8, 8,
    9, 9, 9, 9,
    10, 10, 10, 10,
    11, 11,
    12, 12,
  ];

  let placed = null;
  for (let attempt = 0; attempt < 600; attempt++) {
    const tt = shuffle(typesBase.slice());
    const nn = shuffle(numbersBase.slice());
    const local = [];
    for (let i = 0; i < landTileIds.length; i++) {
      local.push({ id: landTileIds[i], type: tt[i], number: nn[i] });
    }
    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }
  if (!placed) {
    const tt = shuffle(typesBase.slice());
    const nn = shuffle(numbersBase.slice());
    placed = landTileIds.map((id, i) => ({ id, type: tt[i], number: nn[i] }));
  }

  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
  }

  startSeafarersRobberAndPirate(allTiles);
  return allTiles;
}



function generateBoardSeafarersThroughTheDesert(geom) {
  // Seafarers scenario: "Through the Desert" (exact mask from the provided template PNG).
  // Board geometry for this scenario is a custom 70-tile shape (see generateThroughTheDesertAxials).
  const allTiles = seafarersBaseAllSea(geom);

  // Land + desert locations (30 total), matching the attached template.
  const landKeys = new Set([
    '0,-3','1,-3','2,-3','4,-3',
    '-1,-2','0,-2','1,-2','2,-2','4,-2',
    '-2,-1','-1,-1','0,-1','1,-1','2,-1','4,-1',
    '-1,0','0,0','1,0',
    '-3,1','-2,1','-1,1','0,1','2,1','3,1',
    '-3,2','-2,2','-1,2',
    '-2,3','0,3','1,3',
  ]);

  // Fixed desert locations from the template (3 deserts).
  const desertKeys = new Set([
    '-1,-1',
    '0,-2',
    '1,-3',
  ]);

  const landTileIds = pickLandTileIds(allTiles, landKeys);

  // 27 resource tiles + 3 deserts = 30 land tiles total.
  // Resource types are randomized; we will additionally place 2 Gold Fields on the 10 "outer" tiles
  // (the 3 islands + strip past the desert) per scenario rules.
  const resourceTypesBase = [
    ...Array(6).fill('forest'),
    ...Array(6).fill('pasture'),
    ...Array(5).fill('field'),
    ...Array(5).fill('hills'),
    ...Array(5).fill('mountains'),
  ];

  // Number discs: 27 total (deserts have no number).
  // Special rule: the 10 "outer" tiles get their own pool containing each of:
  // 2,3,4,5,6,8,9,10,11,12 (each exactly once). The remaining 17 resource tiles get the remainder.
  const numbersBase = [
    2,
    3,3,3,
    4,4,4,
    5,5,5,
    6,6,6,
    8,8,8,
    9,9,9,
    10,10,10,
    11,11,11,
    12,12,
  ];
  const outerNumberPool = [2,3,4,5,6,8,9,10,11,12];
  const remainderNumberPool = [
    // After removing one of each in outerNumberPool from numbersBase:
    3,3,
    4,4,
    5,5,
    6,6,
    8,8,
    9,9,
    10,10,
    11,11,
    12,
  ];

  // Identify the 10 "outer" land tiles as the land keys that are NOT part of the starting island set.
  // (TTD_START_ISLAND_KEYS includes the pink region plus the 3 fixed deserts.)
  const outerLandKeys = new Set(
    Array.from(landKeys).filter(k => !TTD_START_ISLAND_KEYS.has(k))
  );

  // Convert outer land keys -> tile ids for number/gold placement.
  const outerTileIds = [];
  for (const t of allTiles) {
    const key = `${t.q},${t.r}`;
    if (outerLandKeys.has(key)) outerTileIds.push(t.id);
  }

  // Build connected components of the outer tiles so we can ensure the 2 gold tiles do not
  // start on the same island (component). The "strip past the desert" is treated as a component too.
  function outerComponents() {
    const set = new Set(outerTileIds);
    const seen = new Set();
    const comps = [];
    for (const id of outerTileIds) {
      if (seen.has(id)) continue;
      const stack = [id];
      const comp = [];
      seen.add(id);
      while (stack.length) {
        const cur = stack.pop();
        comp.push(cur);
        const nbs = geom.tileNeighbors?.[cur] || [];
        for (const nb of nbs) {
          if (!set.has(nb) || seen.has(nb)) continue;
          seen.add(nb);
          stack.push(nb);
        }
      }
      comps.push(comp);
    }
    return comps;
  }

  let placed = null;
  for (let attempt = 0; attempt < 420; attempt++) {
    // Choose 2 distinct components for the 2 gold tiles.
    const comps = outerComponents();
    let goldIds = [];
    if (comps.length >= 2) {
      const pick = shuffle(comps.slice());
      const a = pick[0];
      const b = pick[1];
      const ga = a[Math.floor(Math.random() * a.length)];
      const gb = b[Math.floor(Math.random() * b.length)];
      if (ga !== gb) goldIds = [ga, gb];
    }
    if (goldIds.length !== 2) {
      // Fallback: any 2 distinct outer tiles.
      const shuffledOuter = shuffle(outerTileIds.slice());
      goldIds = shuffledOuter.slice(0, 2);
    }

    const tt = shuffle(resourceTypesBase.slice());

    // Assign number pools.
    const outerNums = shuffle(outerNumberPool.slice());
    const remNums = shuffle(remainderNumberPool.slice());
    const shuffledOuterIds = shuffle(outerTileIds.slice());

    const local = [];
    let ti = 0;
    let remNi = 0;

    // Helper: number for a given tile id.
    const outerNumById = new Map();
    for (let i = 0; i < shuffledOuterIds.length; i++) {
      outerNumById.set(shuffledOuterIds[i], outerNums[i]);
    }

    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (desertKeys.has(key)) {
        local.push({ id, type: 'desert', number: null });
        continue;
      }

      // Base randomized resource type.
      let type = tt[ti++];

      // Force gold fields onto the chosen 2 outer tiles.
      if (goldIds.includes(id)) type = 'gold';

      // Numbers: outer tiles use the dedicated pool; everything else uses remainder pool.
      const num = outerNumById.has(id) ? outerNumById.get(id) : remNums[remNi++];
      local.push({ id, type, number: num });
    }

    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }

  if (!placed) {
    // Fallback without adjacency constraint.
    const comps = outerComponents();
    let goldIds = [];
    if (comps.length >= 2) {
      const pick = shuffle(comps.slice());
      const ga = pick[0][0];
      const gb = pick[1][0];
      if (ga !== gb) goldIds = [ga, gb];
    }
    if (goldIds.length !== 2) {
      const shuffledOuter = shuffle(outerTileIds.slice());
      goldIds = shuffledOuter.slice(0, 2);
    }

    const tt = shuffle(resourceTypesBase.slice());
    const outerNums = shuffle(outerNumberPool.slice());
    const remNums = shuffle(remainderNumberPool.slice());
    const shuffledOuterIds = shuffle(outerTileIds.slice());
    const outerNumById = new Map();
    for (let i = 0; i < shuffledOuterIds.length; i++) outerNumById.set(shuffledOuterIds[i], outerNums[i]);

    placed = [];
    let ti = 0;
    let remNi = 0;
    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (desertKeys.has(key)) { placed.push({ id, type: 'desert', number: null }); continue; }
      let type = tt[ti++];
      if (goldIds.includes(id)) type = 'gold';
      const num = outerNumById.has(id) ? outerNumById.get(id) : remNums[remNi++];
      placed.push({ id, type, number: num });
    }
  }

  const desertIds = [];
  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
    if (upd.type === 'desert') desertIds.push(upd.id);
  }

  startSeafarersRobberAndPirate(allTiles, desertIds);
  return allTiles;
}

function generateBoardSeafarersThroughTheDesert56(geom) {
  // Seafarers 5–6 scenario: "Through the Desert".
  // Uses the same 70-hex geometry mask as the base Through-the-Desert board,
  // but with the 5–6 component counts/layout profile from the provided reference map.
  const allTiles = seafarersBaseAllSea(geom);

  // 43 land tiles total (38 resource + 5 desert).
  const landKeys = new Set([
    '0,-3',
    '1,-3',
    '2,-3',
    '4,-3',
    '5,-3',
    '6,-3',
    '7,-3',
    '-1,-2',
    '0,-2',
    '1,-2',
    '2,-2',
    '3,-2',
    '4,-2',
    '5,-2',
    '1,-1',
    '2,-1',
    '3,-1',
    '4,-1',
    '7,-1',
    '-2,0',
    '-1,0',
    '0,0',
    '1,0',
    '2,0',
    '3,0',
    '4,0',
    '-3,1',
    '-2,1',
    '-1,1',
    '0,1',
    '1,1',
    '2,1',
    '3,1',
    '6,1',
    '-3,2',
    '-2,2',
    '4,2',
    '5,2',
    '-3,3',
    '-1,3',
    '0,3',
    '2,3',
    '4,3'
  ]);

  // 5 fixed desert tiles across the top-center strip.
  const desertKeys = new Set([
    '1,-2',
    '2,-2',
    '3,-2',
    '4,-2',
    '5,-2'
  ]);

  const landTileIds = pickLandTileIds(allTiles, landKeys);

  // Gold fields are only allowed in the desert-crossing region (red) and on the small islands (green),
  // never on the main island (purple).
  const goldAllowedKeys = new Set([...TTD56_RED_KEYS, ...TTD56_ISLAND_KEYS]);

  // Resource counts (38 non-desert): gold 3, and 7 each of the five base resource types.
  const nonGoldResourceTypesBase = [
    ...Array(7).fill('hills'),
    ...Array(7).fill('forest'),
    ...Array(7).fill('pasture'),
    ...Array(7).fill('field'),
    ...Array(7).fill('mountains'),
  ];

  // Number discs (38): 2/12 x3 each, 3/4/5/6/8/9/10/11 x4 each.
  const numbersBase = [
    2,2,2,
    3,3,3,3,
    4,4,4,4,
    5,5,5,5,
    6,6,6,6,
    8,8,8,8,
    9,9,9,9,
    10,10,10,10,
    11,11,11,11,
    12,12,12,
  ];

  let placed = null;
  for (let attempt = 0; attempt < 500; attempt++) {
    const nonGoldTypes = shuffle(nonGoldResourceTypesBase.slice());
    const nn = shuffle(numbersBase.slice());

    // Pick exactly 3 gold positions from the allowed keys (red + islands).
    const goldCandidateIds = [];
    const nonDesertIds = [];
    for (const id of landTileIds) {
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (!t) continue;
      if (desertKeys.has(key)) continue;
      nonDesertIds.push(id);
      if (goldAllowedKeys.has(key)) goldCandidateIds.push(id);
    }
    shuffle(goldCandidateIds);
    const goldIds = new Set(goldCandidateIds.slice(0, 3));
    if (goldIds.size < 3) {
      // Safety fallback (should not happen with the provided template):
      // fill remaining from any non-desert tiles.
      const fill = shuffle(nonDesertIds.slice()).slice(0, 3 - goldIds.size);
      for (const fid of fill) goldIds.add(fid);
    }

    const local = [];
    let ti = 0;
    let ni = 0;

    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (desertKeys.has(key)) {
        local.push({ id, type: 'desert', number: null });
        continue;
      }
      if (goldIds.has(id)) {
        local.push({ id, type: 'gold', number: nn[ni++] });
      } else {
        local.push({ id, type: nonGoldTypes[ti++], number: nn[ni++] });
      }
    }

    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }

  if (!placed) {
    const nonGoldTypes = shuffle(nonGoldResourceTypesBase.slice());
    const nn = shuffle(numbersBase.slice());

    const goldCandidateIds = [];
    const nonDesertIds = [];
    for (const id of landTileIds) {
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (!t) continue;
      if (desertKeys.has(key)) continue;
      nonDesertIds.push(id);
      if (goldAllowedKeys.has(key)) goldCandidateIds.push(id);
    }
    shuffle(goldCandidateIds);
    const goldIds = new Set(goldCandidateIds.slice(0, 3));
    if (goldIds.size < 3) {
      const fill = shuffle(nonDesertIds.slice()).slice(0, 3 - goldIds.size);
      for (const fid of fill) goldIds.add(fid);
    }

    placed = [];
    let ti = 0;
    let ni = 0;
    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (desertKeys.has(key)) { placed.push({ id, type: 'desert', number: null }); continue; }
      if (goldIds.has(id)) {
        placed.push({ id, type: 'gold', number: nn[ni++] });
      } else {
        placed.push({ id, type: nonGoldTypes[ti++], number: nn[ni++] });
      }
    }
  }

  const desertIds = [];
  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
    if (upd.type === 'desert') desertIds.push(upd.id);
  }

  startSeafarersRobberAndPirate(allTiles, desertIds);
  return allTiles;
}



function generateBoardSeafarersFogIsland(geom) {
  // Build on the Through-the-Desert sized geometry (70 tiles). All sea by default.
  const tiles = seafarersBaseAllSea(geom);

  // Face-up land: two starting islands (17 land tiles) with a standard 17-token distribution.
  const startLandIds = pickLandTileIds(tiles, FOG_ISLAND_START_LAND_KEYS);
  const startIslandAIds = pickLandTileIds(tiles, FOG_ISLAND_START_ISLAND_A_KEYS);
  const startIslandBIds = pickLandTileIds(tiles, FOG_ISLAND_START_ISLAND_B_KEYS);

  // Face-down fog band: 12 tiles. They begin as sea, but store hidden contents.
  const fogIds = pickLandTileIds(tiles, FOG_ISLAND_FOG_KEYS);

  // Resource mix for starting islands (17 tiles).
  const startTypes = [
    ...Array(3).fill('hills'),
    ...Array(4).fill('forest'),
    ...Array(4).fill('pasture'),
    ...Array(3).fill('field'),
    ...Array(3).fill('mountains'),
  ];

  // Numbers for starting islands (17).
  const startNumbers = [2,3,3,4,4,5,5,6,6,8,8,9,9,10,10,11,12];

  // Resource mix for fog tiles (12 total): 2 sea, 2 gold, and 8 resource lands.
  const fogHiddenTypes = [
    'sea','sea',
    'gold','gold',
    'hills','hills',
    'forest',
    'pasture',
    'field','field',
    'mountains','mountains',
  ];

  // Numbers for fog *land* tiles only (10 land tiles).
  const fogLandNumbers = [3,4,5,6,8,9,10,11,11,12];

  // Attempt random placements with a 6/8 adjacency constraint across all land tiles,
  // plus "2 red tokens per starting island" distribution.
  for (let attempt = 0; attempt < 2000; attempt++) {
    // Reset everything
    for (const t of tiles) {
      delete t.fog;
      delete t.revealed;
      delete t.hiddenType;
      delete t.hiddenNumber;
      t.number = null;
      t.type = 'sea';
    }

    // Place starting land
    const stTypes = startTypes.slice();
    const stNums = startNumbers.slice();
    shuffle(stTypes);
    shuffle(stNums);
    for (let i = 0; i < startLandIds.length; i++) {
      const tid = startLandIds[i];
      const t = tiles[tid];
      t.type = stTypes[i];
      t.number = stNums[i];
    }

    // Starting islands constraint: exactly two red numbers (6/8) per starting island.
    // (Prevents 3+ reds on one island and 0/1 on the other.)
    let redsA = 0;
    for (const tid of startIslandAIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsA++;
    }
    let redsB = 0;
    for (const tid of startIslandBIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsB++;
    }
    if (redsA !== 2 || redsB !== 2) continue;

    // Place fog hidden contents
    const fhTypes = fogHiddenTypes.slice();
    shuffle(fhTypes);
    const landNums = fogLandNumbers.slice();
    shuffle(landNums);
    let landNumIdx = 0;

    for (const tid of fogIds) {
      const t = tiles[tid];
      t.fog = true;
      t.revealed = false;
      const ht = fhTypes.pop();
      t.hiddenType = ht;
      if (ht !== 'sea') {
        t.hiddenNumber = landNums[landNumIdx++];
      } else {
        t.hiddenNumber = null;
      }
      // Visible state: sea + no number until revealed.
      t.type = 'sea';
      t.number = null;
    }

    // Validate: no adjacent 6/8 among (visible + hidden) land placements.
    let ok = true;
    // Build a temporary view of numbers for adjacency checks.
    const temp = tiles.map(t => ({
      id: t.id,
      type: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? 'sea' : t.hiddenType) : t.type,
      number: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? null : t.hiddenNumber) : t.number,
    }));

    for (const t of temp) {
      if (!t.number) continue;
      if (t.number !== 6 && t.number !== 8) continue;
      const adj = geom.tileNeighbors?.[t.id] || [];
      for (const aid of adj) {
        const at = temp[aid];
        if (!at || !at.number) continue;
        if (at.number === 6 || at.number === 8) { ok = false; break; }
      }
      if (!ok) break;
    }
    if (!ok) continue;

    // Ensure fog land numbers pool used fully.
    if (landNumIdx !== fogLandNumbers.length) continue;

    startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true, skipRobber: true });
    return tiles;
  }

  // Very rare: if we didn't hit a valid placement within the normal attempt budget,
  // keep searching rather than returning an illegal board.
  for (let attempt = 0; attempt < 20000; attempt++) {
    // Reset everything
    for (const t of tiles) {
      delete t.fog;
      delete t.revealed;
      delete t.hiddenType;
      delete t.hiddenNumber;
      t.number = null;
      t.type = 'sea';
    }

    // Place starting land
    const stTypes = startTypes.slice();
    const stNums = startNumbers.slice();
    shuffle(stTypes);
    shuffle(stNums);
    for (let i = 0; i < startLandIds.length; i++) {
      const tid = startLandIds[i];
      const t = tiles[tid];
      t.type = stTypes[i];
      t.number = stNums[i];
    }

    // Starting islands constraint: exactly two red numbers (6/8) per starting island.
    let redsA = 0;
    for (const tid of startIslandAIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsA++;
    }
    let redsB = 0;
    for (const tid of startIslandBIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsB++;
    }
    if (redsA !== 2 || redsB !== 2) continue;

    // Place fog hidden contents
    const fhTypes = fogHiddenTypes.slice();
    shuffle(fhTypes);
    const landNums = fogLandNumbers.slice();
    shuffle(landNums);
    let landNumIdx = 0;
    for (const tid of fogIds) {
      const t = tiles[tid];
      t.fog = true;
      t.revealed = false;
      const ht = fhTypes.pop();
      t.hiddenType = ht;
      if (ht !== 'sea') t.hiddenNumber = landNums[landNumIdx++];
      else t.hiddenNumber = null;
      t.type = 'sea';
      t.number = null;
    }

    // Validate: no adjacent 6/8 among (visible + hidden) land placements.
    let ok = true;
    const temp = tiles.map(t => ({
      id: t.id,
      type: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? 'sea' : t.hiddenType) : t.type,
      number: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? null : t.hiddenNumber) : t.number,
    }));
    for (const tt of temp) {
      if (!tt.number) continue;
      if (tt.number !== 6 && tt.number !== 8) continue;
      const adj = geom.tileNeighbors?.[tt.id] || [];
      for (const aid of adj) {
        const at = temp[aid];
        if (!at || !at.number) continue;
        if (at.number === 6 || at.number === 8) { ok = false; break; }
      }
      if (!ok) break;
    }
    if (!ok) continue;
    if (landNumIdx !== fogLandNumbers.length) continue;

    startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true, skipRobber: true });
    return tiles;
  }

  // Absolute last resort: return the board as-is.
  // (This should basically never happen, but avoids a hard crash if the geometry changes.)
  startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true, skipRobber: true });
  return tiles;
}


function generateBoardSeafarersFogIsland56(geom) {
  // Seafarers 5–6 scenario: "Fog Island".
  // Uses the Six Islands frame with paired turns, but follows Fog Island exploration/setup rules.
  const tiles = seafarersBaseAllSea(geom);

  const startLandIds = pickLandTileIds(tiles, FOG_ISLAND_56_START_LAND_KEYS);
  const startIslandAIds = pickLandTileIds(tiles, FOG_ISLAND_56_START_ISLAND_A_KEYS);
  const startIslandBIds = pickLandTileIds(tiles, FOG_ISLAND_56_START_ISLAND_B_KEYS);
  const fogIds = pickLandTileIds(tiles, FOG_ISLAND_56_FOG_KEYS);

  // Face-up (start islands): 24 land tiles.
  const startTypes = [
    ...Array(5).fill('hills'),
    ...Array(5).fill('forest'),
    ...Array(5).fill('pasture'),
    ...Array(5).fill('field'),
    ...Array(4).fill('mountains'),
  ];
  const startNumbers = [
    2,
    3, 3,
    4, 4, 4,
    5, 5,
    6, 6, 6,
    8, 8, 8,
    9, 9, 9,
    10, 10, 10,
    11, 11,
    12, 12,
  ];

  // Face-down fog: 18 tiles = 3 sea, 3 gold, 11 resources, 1 desert.
  const fogHiddenTypes = [
    'sea', 'sea', 'sea',
    'gold', 'gold', 'gold',
    'hills', 'hills',
    'forest', 'forest',
    'pasture', 'pasture',
    'field', 'field',
    'mountains', 'mountains', 'mountains',
    'desert',
  ];

  // Number discs for hidden non-sea / non-desert tiles (14 total, including gold).
  const fogLandNumbers = [2,2,3,3,4,5,5,6,8,9,10,11,11,12];

  for (let attempt = 0; attempt < 4000; attempt++) {
    for (const t of tiles) {
      delete t.fog;
      delete t.revealed;
      delete t.hiddenType;
      delete t.hiddenNumber;
      t.number = null;
      t.type = 'sea';
    }

    const stTypes = shuffle(startTypes.slice());
    const stNums = shuffle(startNumbers.slice());
    for (let i = 0; i < startLandIds.length; i++) {
      const t = tiles[startLandIds[i]];
      t.type = stTypes[i];
      t.number = stNums[i];
    }

    // Keep starting islands balanced with red numbers.
    let redsA = 0;
    for (const tid of startIslandAIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsA++;
    }
    let redsB = 0;
    for (const tid of startIslandBIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsB++;
    }
    if (redsA !== 3 || redsB !== 3) continue;

    const fhTypes = shuffle(fogHiddenTypes.slice());
    const landNums = shuffle(fogLandNumbers.slice());
    let landNumIdx = 0;

    for (const tid of fogIds) {
      const t = tiles[tid];
      t.fog = true;
      t.revealed = false;
      const ht = fhTypes.pop();
      t.hiddenType = ht;
      if (ht !== 'sea' && ht !== 'desert') t.hiddenNumber = landNums[landNumIdx++];
      else t.hiddenNumber = null;
      t.type = 'sea';
      t.number = null;
    }

    const temp = tiles.map(t => ({
      id: t.id,
      type: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? 'sea' : t.hiddenType) : t.type,
      number: t.fog && !t.revealed
        ? ((t.hiddenType === 'sea' || t.hiddenType === 'desert') ? null : t.hiddenNumber)
        : t.number,
    }));

    let ok = true;
    for (const tt of temp) {
      if (tt.number !== 6 && tt.number !== 8) continue;
      const adj = geom.tileNeighbors?.[tt.id] || [];
      for (const aid of adj) {
        const at = temp[aid];
        if (!at || (at.number !== 6 && at.number !== 8)) continue;
        ok = false;
        break;
      }
      if (!ok) break;
    }
    if (!ok) continue;
    if (landNumIdx !== fogLandNumbers.length) continue;

    startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true });
    return tiles;
  }

  startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true });
  return tiles;
}


function generateBoardSeafarersHeadingForNewShores(geom) {
  // Seafarers scenario: "Heading for New Shores"
  // Resources and number discs are randomized but must respect the official counts for this scenario.
  // Board geometry for this scenario is a custom 70-tile shape (see generateThroughTheDesertAxials).
  const allTiles = seafarersBaseAllSea(geom);

  // Land mask from the provided template.
  const landKeys = HFNS_LAND_KEYS;
  const desertKeys = new Set(['-1,1']); // fixed desert location from template

  const landTileIds = pickLandTileIds(allTiles, landKeys);

  // Apply deserts first (desert has no number).
  const desertIds = [];
  for (const t of allTiles) {
    const key = `${t.q},${t.r}`;
    if (!landKeys.has(key)) continue;
    if (desertKeys.has(key)) {
      t.type = 'desert';
      t.number = null;
      desertIds.push(t.id);
    }
  }

  // Non-desert land tiles: 27 total (numbers list below has 27 entries).
  const nonDesertLandIds = landTileIds.filter(id => (allTiles[id]?.type || '') !== 'desert');

  // Heading for New Shores: Gold Fields should only spawn on the three outer islands
  // (i.e., not on the main starting island).
  const outerNonDesertLandIds = nonDesertLandIds.filter(id => {
    const t = allTiles[id];
    if (!t) return false;
    const key = `${t.q},${t.r}`;
    return !HFNS_MAIN_ISLAND_KEYS.has(key);
  });

  // Heading for New Shores: The three outer islands have their own number-disc pool.
  // The outer islands contain 9 land tiles. They should use unique numbers from:
  // 2,3,4,5,6,8,9,10,11,12 â€” but since there are 9 tiles, we include either 2 or 12 (50/50).
  // The remaining number discs are used for the main island.
  const mainNonDesertLandIds = nonDesertLandIds.filter(id => {
    const t = allTiles[id];
    if (!t) return false;
    const key = `${t.q},${t.r}`;
    return HFNS_MAIN_ISLAND_KEYS.has(key);
  });

  // Official resource counts: 5 each of the 5 standard resources, 2 Gold Fields, 1 Desert.
  const baseResourceTypes = [
    ...Array(5).fill('hills'),
    ...Array(5).fill('forest'),
    ...Array(5).fill('pasture'),
    ...Array(5).fill('field'),
    ...Array(5).fill('mountains'),
  ];
  const GOLD_COUNT = 2;

  // Official number disc counts (27 total; desert has none):
  // 2Ã—2, 3Ã—3, 4Ã—3, 5Ã—3, 6Ã—3, 8Ã—3, 9Ã—3, 10Ã—3, 11Ã—3, 12Ã—1
  const numbers = [
    2,2,
    3,3,3,
    4,4,4,
    5,5,5,
    6,6,6,
    8,8,8,
    9,9,9,
    10,10,10,
    11,11,11,
    12,
  ];

  function buildHfnsOuterIslandNumberPool() {
    // Always include these 8 numbers, plus either 2 or 12.
    const base = [3,4,5,6,8,9,10,11];
    const pick = (Math.random() < 0.5) ? 2 : 12;
    return base.concat([pick]); // length 9
  }

  function buildMainIslandNumberPool(globalNumbers, islandNumbers) {
    // Remove one copy of each island number from the global pool.
    const pool = globalNumbers.slice();
    for (const n of islandNumbers) {
      const idx = pool.indexOf(n);
      if (idx >= 0) pool.splice(idx, 1);
    }
    return pool;
  }

  // Place types/numbers with the standard constraint: 6 and 8 may not be adjacent.
  let placed = null;
  for (let attempt = 0; attempt < 420; attempt++) {
    // Build number pools (outer islands vs main island) for this attempt.
    const islandNumbers = buildHfnsOuterIslandNumberPool();
    const mainNumbers = buildMainIslandNumberPool(numbers, islandNumbers);

    // Safety: if geometry changes and counts mismatch, fall back to the classic shuffle.
    const useSplitPools = (outerNonDesertLandIds.length === 9 && mainNonDesertLandIds.length === 18 && islandNumbers.length === 9 && mainNumbers.length === 18);

    // Pick gold locations only from the outer islands.
    const goldPool = outerNonDesertLandIds.length >= GOLD_COUNT
      ? outerNonDesertLandIds.slice()
      : nonDesertLandIds.slice();
    shuffle(goldPool);
    const goldIds = new Set(goldPool.slice(0, GOLD_COUNT));

    const tt = shuffle(baseResourceTypes.slice());

    const local = [];
    let typeIdx = 0;

    if (useSplitPools) {
      const islandNums = shuffle(islandNumbers.slice());
      const mainNums = shuffle(mainNumbers.slice());
      let iIdx = 0;
      let mIdx = 0;

      // Assign outer island tiles first.
      for (const id of outerNonDesertLandIds) {
        const type = goldIds.has(id) ? 'gold' : tt[typeIdx++];
        local.push({ id, type, number: islandNums[iIdx++] });
      }
      // Assign main island tiles with the remaining number discs.
      for (const id of mainNonDesertLandIds) {
        const type = goldIds.has(id) ? 'gold' : tt[typeIdx++];
        local.push({ id, type, number: mainNums[mIdx++] });
      }
    } else {
      // Fallback to classic shuffle for robustness.
      const nn = shuffle(numbers.slice());
      for (let i = 0; i < nonDesertLandIds.length; i++) {
        const id = nonDesertLandIds[i];
        const type = goldIds.has(id) ? 'gold' : tt[typeIdx++];
        local.push({ id, type, number: nn[i] });
      }
    }

    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }
  if (!placed) {
    // Fallback (should be extremely rare): accept the last random assignment.
    const islandNumbers = buildHfnsOuterIslandNumberPool();
    const mainNumbers = buildMainIslandNumberPool(numbers, islandNumbers);
    const useSplitPools = (outerNonDesertLandIds.length === 9 && mainNonDesertLandIds.length === 18 && islandNumbers.length === 9 && mainNumbers.length === 18);

    const goldPool = outerNonDesertLandIds.length >= GOLD_COUNT
      ? outerNonDesertLandIds.slice()
      : nonDesertLandIds.slice();
    shuffle(goldPool);
    const goldIds = new Set(goldPool.slice(0, GOLD_COUNT));

    const tt = shuffle(baseResourceTypes.slice());

    let typeIdx = 0;
    if (useSplitPools) {
      const islandNums = shuffle(islandNumbers.slice());
      const mainNums = shuffle(mainNumbers.slice());
      let iIdx = 0;
      let mIdx = 0;
      placed = [];
      for (const id of outerNonDesertLandIds) {
        placed.push({
          id,
          type: goldIds.has(id) ? 'gold' : tt[typeIdx++],
          number: islandNums[iIdx++]
        });
      }
      for (const id of mainNonDesertLandIds) {
        placed.push({
          id,
          type: goldIds.has(id) ? 'gold' : tt[typeIdx++],
          number: mainNums[mIdx++]
        });
      }
    } else {
      const nn = shuffle(numbers.slice());
      placed = nonDesertLandIds.map((id, i) => ({
        id,
        type: goldIds.has(id) ? 'gold' : tt[typeIdx++],
        number: nn[i]
      }));
    }
  }

  // Commit placements.
  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
  }

  startSeafarersRobberAndPirate(allTiles, desertIds);
  return allTiles;
}

function generateBoardSeafarersCartographer4(geom) {
  // "Cartographer" (4-player custom Seafarers): 44 total hexes, players would draft/place tiles.
  // This implementation generates the final randomized board using the exact component counts.
  const allTiles = (geom?.tiles || []).map(t => ({ ...t, type: 'sea', number: null, robber: false, pirate: false }));

  const typePool = [
    ...Array(20).fill('sea'),
    ...Array(4).fill('gold'),
    ...Array(4).fill('hills'),
    ...Array(4).fill('forest'),
    ...Array(4).fill('pasture'),
    ...Array(4).fill('field'),
    ...Array(4).fill('mountains'),
  ];

  const numbersPool = [
    2,
    3, 3,
    4, 4, 4,
    5, 5, 5,
    6, 6, 6,
    8, 8, 8,
    9, 9, 9,
    10, 10, 10,
    11, 11,
    12,
  ];

  let placed = null;
  for (let attempt = 0; attempt < 2000; attempt++) {
    const types = shuffle(typePool.slice());
    const local = allTiles.map((t, i) => ({ id: t.id, type: types[i], number: null }));
    const landLocal = local.filter(x => x.type !== 'sea');
    if (!assignCartographerLandNumbers(landLocal, numbersPool)) continue;
    if (!hasAdjacentSixEightForPlacement(geom, landLocal) && !hasGoldSixOrEight(landLocal)) { placed = local; break; }
  }
  if (!placed) {
    const types = shuffle(typePool.slice());
    placed = allTiles.map((t, i) => ({ id: t.id, type: types[i], number: null }));
    const landLocal = placed.filter(x => x.type !== 'sea');
    if (!assignCartographerLandNumbers(landLocal, numbersPool)) throw new Error('Could not assign Cartographer numbers without putting 6 or 8 on gold.');
    moveSixEightOffGold(landLocal);
  }

  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
    t.robber = false;
    t.pirate = false;
  }

  // Robber starts on the 12 token (already random due to number shuffle).
  const twelveIds = allTiles.filter(t => t.type !== 'sea' && t.number === 12).map(t => t.id);
  if (twelveIds.length) {
    const rid = twelveIds[Math.floor(Math.random() * twelveIds.length)];
    if (allTiles[rid]) allTiles[rid].robber = true;
  } else {
    startSeafarersRobberAndPirate(allTiles, []);
    return allTiles;
  }

  const seaIds = allTiles.filter(t => t.type === 'sea').map(t => t.id);
  if (seaIds.length) {
    const pid = seaIds[Math.floor(Math.random() * seaIds.length)];
    if (allTiles[pid]) allTiles[pid].pirate = true;
  }

  return allTiles;
}


function cartographer4DraftDefaultInventory(seatIndex, playerCount) {
  const inventory = {
    sea: 5,
    gold: 1,
    hills: 1,
    forest: 1,
    pasture: 1,
    field: 1,
    mountains: 1,
  };
  if (playerCount !== 2 && playerCount !== 3) return inventory;
  // Keep the four-seat tile pool and deal it in draft order so each seat
  // has exactly as many tiles as it will place on the 44-tile board.
  let offset = 0;
  for (const [kind, tilesPerSeat] of Object.entries(inventory)) {
    const total = tilesPerSeat * 4;
    const first = (seatIndex - offset + playerCount) % playerCount;
    inventory[kind] = Math.floor((total + playerCount - 1 - first) / playerCount);
    offset = (offset + total) % playerCount;
  }
  return inventory;
}

function cartographer56NumbersPoolForPlayerCount(playerCount) {
  const pc = Math.max(5, Math.min(6, Math.floor(Number(playerCount || 6))));
  if (pc <= 5) {
    return [
      2, 2,
      3, 3, 3,
      4, 4, 4,
      5, 5, 5,
      6, 6, 6, 6,
      8, 8, 8, 8,
      9, 9, 9,
      10, 10, 10,
      11, 11, 11,
      12, 12,
    ];
  }
  return [
    2, 2,
    3, 3, 3,
    4, 4, 4, 4,
    5, 5, 5, 5,
    6, 6, 6, 6, 6,
    8, 8, 8, 8, 8,
    9, 9, 9, 9,
    10, 10, 10, 10,
    11, 11, 11,
    12, 12,
  ];
}

function generateBoardSeafarersCartographer56(geom, playerCount = 6) {
  const allTiles = seafarersBaseAllSea(geom);
  const pc = Math.max(5, Math.min(6, Math.floor(Number(playerCount || 6))));
  const typePool = [];
  if (pc <= 5) {
    for (let i = 0; i < 30; i++) typePool.push('sea');
    for (let i = 0; i < 5; i++) typePool.push('desert');
    for (let i = 0; i < 5; i++) typePool.push('gold');
    for (let i = 0; i < 5; i++) typePool.push('hills', 'forest', 'pasture', 'field', 'mountains');
  } else {
    for (let i = 0; i < 29; i++) typePool.push('sea');
    for (let i = 0; i < 6; i++) typePool.push('gold');
    for (let i = 0; i < 6; i++) typePool.push('hills', 'forest', 'pasture', 'field', 'mountains');
  }
  const numbersPool = cartographer56NumbersPoolForPlayerCount(pc);

  let placed = null;
  for (let attempt = 0; attempt < 2000; attempt++) {
    const types = shuffle(typePool.slice());
    const local = allTiles.map((t, i) => ({ id: t.id, type: types[i], number: null }));
    const landLocal = local.filter(x => x.type !== 'sea' && x.type !== 'desert');
    if (landLocal.length !== numbersPool.length) continue;
    if (!assignCartographerLandNumbers(landLocal, numbersPool)) continue;
    if (!hasAdjacentSixEightForPlacement(geom, landLocal) && !hasGoldSixOrEight(landLocal)) { placed = local; break; }
  }
  if (!placed) {
    const types = shuffle(typePool.slice());
    placed = allTiles.map((t, i) => ({ id: t.id, type: types[i], number: null }));
    const landLocal = placed.filter(x => x.type !== 'sea' && x.type !== 'desert');
    if (!assignCartographerLandNumbers(landLocal, numbersPool)) throw new Error('Could not assign Scattered Tiles numbers without putting 6 or 8 on gold.');
    moveSixEightOffGold(landLocal);
  }

  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
    t.robber = false;
    t.pirate = false;
  }

  if (pc <= 5) {
    const desertIds = allTiles.filter(t => t.type === 'desert').map(t => t.id);
    if (desertIds.length) {
      const rid = desertIds[Math.floor(Math.random() * desertIds.length)];
      if (allTiles[rid]) allTiles[rid].robber = true;
    } else {
      startSeafarersRobberAndPirate(allTiles, []);
      return allTiles;
    }
  } else {
    const twelveIds = allTiles.filter(t => t.type !== 'sea' && t.type !== 'desert' && t.number === 12).map(t => t.id);
    if (twelveIds.length) {
      const rid = twelveIds[Math.floor(Math.random() * twelveIds.length)];
      if (allTiles[rid]) allTiles[rid].robber = true;
    } else {
      startSeafarersRobberAndPirate(allTiles, []);
      return allTiles;
    }
  }

  const seaIds = allTiles.filter(t => t.type === 'sea').map(t => t.id);
  if (seaIds.length) {
    const pid = seaIds[Math.floor(Math.random() * seaIds.length)];
    if (allTiles[pid]) allTiles[pid].pirate = true;
  }

  return allTiles;
}

function cartographer56DraftDefaultInventoryForSeatIndex(seatIndex, playerCount) {
  const pc = Math.max(5, Math.min(6, Math.floor(Number(playerCount || 6))));
  const idx = Math.max(0, Math.floor(Number(seatIndex || 0)));
  if (pc <= 5) {
    return {
      sea: 6,
      gold: 1,
      desert: 1,
      hills: 1,
      forest: 1,
      pasture: 1,
      field: 1,
      mountains: 1,
    };
  }
  return {
    sea: (idx === 5 ? 4 : 5),
    gold: 1,
    hills: 1,
    forest: 1,
    pasture: 1,
    field: 1,
    mountains: 1,
  };
}

return {
  hasAdjacentSixEightForPlacement, startSeafarersRobberAndPirate, cartographer56DraftDefaultInventoryForSeatIndex,
  cartographer4DraftDefaultInventory, cartographer56NumbersPoolForPlayerCount, assignCartographerLandNumbers,
  hasGoldSixOrEight, moveSixEightOffGold, seafarersBaseAllSea,
  generateBoardSeafarersThroughTheDesert, generateBoardSeafarersThroughTheDesert56, generateBoardSeafarersFogIsland,
  generateBoardSeafarersFogIsland56, generateBoardSeafarersHeadingForNewShores, generateBoardSeafarersCartographer4,
  generateBoardSeafarersCartographer56, generateBoardSeafarersSixIslands, generateBoardSeafarersFourIslands,
  buildGeometryClassic56, generateBoardClassic56WithSea, generateBoardClassicWithSea,
};
}
module.exports={createScenarios};
