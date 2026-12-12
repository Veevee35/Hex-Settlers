'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const P = 8, N = 512, E = 1024, R = 5, Q = 48;
const RESOURCE_KINDS = ['brick','lumber','wool','grain','ore'];
const BUILD_COSTS = [
  {brick:1,lumber:1}, {lumber:1,wool:1}, {brick:1,lumber:1,wool:1,grain:1},
  {grain:2,ore:3}, {wool:1,grain:1,ore:1},
];
function block(src, start, end) {
  const a = src.indexOf(start), b = src.indexOf(end, a+start.length);
  assert.ok(a>=0 && b>a, `Cannot locate authoritative server excerpt: ${start}`);
  return src.slice(a,b);
}
function reference() {
  const source = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const defs = [
    block(source,'function generateAxials(radius = 2)', '// Custom Seafarers geometry'),
    block(source,'function axialToPixel(q, r, size = 1)', 'function shuffle(arr)'),
    block(source,'function buildGeometry(radius = 2)', 'function buildGeometryFromAxials(axials)'),
    block(source,'function resTotal(p)', 'function randomDiscardMap(p, required)'),
    block(source,'function canAfford(res, cost)', 'function payCost(res, cost)'),
    block(source,'function settlementDistanceOk(state, nodeId)', 'function isNodeOnBoard(state, nodeId)'),
  ];
  const sandbox = {
    HEX_DIRS:[[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]],
    axialKey:(q,r)=>`${q},${r}`,
    RESOURCE_KINDS,
    edgeConnectsToPlayer: require('../server/route-rules').edgeConnectsToPlayer,
    pushLog(){}, playerName(_g,id){return id;},
    playerById:(game,id)=>game.players.find(p=>p.id===id) || null,
  };
  vm.createContext(sandbox);
  vm.runInContext(defs.join('\n'), sandbox, {filename:'server.js/fixture-reference.js',timeout:20000});
  return Object.assign(sandbox,require('../server/scoring').createScoring(sandbox));
}
class RNG {
  constructor(seed=0xcfa24161){this.seed=seed>>>0;}
  int(n){this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;return this.seed % n;}
}
function makeState(ref,rng,index) {
  const count=4+index%5;
  const geom=ref.buildGeometry(2 + (index % 4));
  assert.ok(geom.nodes.length<N && geom.edges.length<E);
  const players=Array.from({length:count},(_,p)=>({
    id:`p${p}`, departed:rng.int(16)===0,
    resources:Object.fromEntries(RESOURCE_KINDS.map(k=>[k,rng.int(16)])),
    vpDev:rng.int(5),newIslandVP:rng.int(3),ttdFarSideVP:rng.int(3),army:rng.int(7),
    vp:0,
  }));
  for(const node of geom.nodes) if(rng.int(20)<2) node.building={owner:`p${rng.int(count)}`,type:rng.int(3)===0?'city':'settlement'};
  for(const edge of geom.edges) if(rng.int(20)<4) {
    const owner=`p${rng.int(count)}`;
    if(rng.int(2))edge.roadOwner=owner; else edge.shipOwner=owner;
  }
  // Construct a genuine consecutive road/ship chain on the hex geometry.
  const routePlayer=`p${rng.int(count)}`;
  let node=rng.int(geom.nodes.length),previous=-1;
  for(let step=0;step<6+rng.int(7);step++) {
    const eligible=geom.nodeEdges[node].filter(eid=>eid!==previous);
    if(!eligible.length)break;
    const eid=eligible[rng.int(eligible.length)];
    const edge=geom.edges[eid];
    edge.roadOwner = rng.int(2)===0 ? routePlayer : null;
    edge.shipOwner = edge.roadOwner ? null : routePlayer;
    previous=eid;node=edge.a===node?edge.b:edge.a;
  }
  const queries=Array.from({length:Q},()=>({node:rng.int(geom.nodes.length),edge:rng.int(geom.edges.length),player:rng.int(count)}));
  const existingRoad=rng.int(count+1)-1, existingArmy=rng.int(count+1)-1;
  return {
    players,geom,
    longestRoad:{playerId: existingRoad<0?null:players[existingRoad].id,length:rng.int(9)},
    largestArmy:{playerId: existingArmy<0?null:players[existingArmy].id,size:rng.int(7)},
    discardLimit:7 + rng.int(7), victoryTarget:8 + rng.int(10), queries,
  };
}

function boardDigest() {
  const ref = reference(), rng = new RNG();
  const hash = require('node:crypto').createHash('sha256');
  for (let i=0;i<100;i++) {
    const s=makeState(ref,rng,i);
    ref.recomputeLongestRoad(s);
    ref.recomputeLargestArmy(s);
    ref.computeVP(s);
    const scores=s.players.map(p=>[p.longestRoadLen,p.vp,ref.resTotal(p),ref.discardRequired(p,s.discardLimit),
      ...BUILD_COSTS.map(cost=>ref.canAfford(p.resources,cost)),p.vp>=s.victoryTarget]);
    const queries=s.queries.map(q=>[ref.settlementDistanceOk(s,q.node),ref.edgeConnectsToPlayer(s,q.edge,s.players[q.player].id)]);
    hash.update(JSON.stringify([s.longestRoad,s.largestArmy,scores,queries]));
  }
  return hash.digest('hex');
}
module.exports={boardDigest};
