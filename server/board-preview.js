'use strict';

const { rulesHideOuterSeaBorder } = require('./pirate-rules');

function boardPreview(geom = {}, rules = {}) {
  const trimOuterSea = rulesHideOuterSeaBorder(rules);
  const isHiddenOuterSea = tile => trimOuterSea && tile.type === 'sea' &&
    Array.isArray(geom.tileNeighbors?.[tile.id]) && geom.tileNeighbors[tile.id].length < 6;
  const preview = (geom.tiles || []).filter(tile => !isHiddenOuterSea(tile)).map(tile => ({
    x: Number(tile.cx), y: Number(tile.cy),
    type: tile.fog && !tile.revealed ? 'unexplored' : String(tile.type || 'sea'),
    fog: !!(tile.fog && !tile.revealed),
    robber: !!tile.robber, pirate: !!tile.pirate,
    number: tile.fog && !tile.revealed ? null : (Number.isInteger(tile.number) ? tile.number : null),
  })).filter(tile => Number.isFinite(tile.x) && Number.isFinite(tile.y));
  // Port coordinates are reconstructed from the authoritative edge and coastline,
  // matching the live board's outward-facing harbor placement algorithm.
  const ports = (geom.ports || []).map(port => {
    const edge = geom.edges?.[port.edgeId];
    const a = edge && geom.nodes?.[edge.a];
    const z = edge && geom.nodes?.[edge.b];
    if (!a || !z) return null;
    const mx = (a.x + z.x) / 2, my = (a.y + z.y) / 2;
    const land = geom.tiles?.[port.landTileId];
    const sea = geom.tiles?.[port.seaTileId];
    let dx = 0, dy = 0;
    if (land && sea) { dx = sea.cx - land.cx; dy = sea.cy - land.cy; }
    else if (land) { dx = mx - land.cx; dy = my - land.cy; }
    else if (sea) { dx = sea.cx - mx; dy = sea.cy - my; }
    else {
      const center = (geom.tiles || []).reduce((sum, tile) => ({ x: sum.x + tile.cx, y: sum.y + tile.cy }), { x: 0, y: 0 });
      const length = Math.max(1, geom.tiles?.length || 0);
      const nx = -(z.y - a.y), ny = z.x - a.x;
      const sign = (nx * (mx - center.x / length) + ny * (my - center.y / length)) >= 0 ? 1 : -1;
      dx = nx * sign; dy = ny * sign;
    }
    const distance = Math.hypot(dx, dy) || 1;
    return { x: mx + dx / distance * .3, y: my + dy / distance * .3,
      edgeX: mx, edgeY: my, kind: String(port.kind || 'generic') };
  }).filter(Boolean);
  return { preview, ports };
}

module.exports = { boardPreview };
