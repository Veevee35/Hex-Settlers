'use strict';
// Exercise the normal WebSocket transport and restore synthetic Seafarers
// snapshots from disk. There is deliberately no remote host option.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Peer,startServer,unusedPort}=require('../test/local-server.cjs');
const assert=require('node:assert/strict');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'hex-rooms-'));
const file=path.join(root,'active_rooms.json');
const clients=[],roster=[];
const sustained=process.argv.includes('--sustained');
const samples=[];
let sampling;
const takeSample=()=>new Promise((resolve,reject)=>{
  const receive=message=>{clearTimeout(timeout);resolve(message)};
  const timeout=setTimeout(()=>{server.child.off('message',receive);reject(Error('Missing load probe'))},5000);
  server.child.once('message',receive);
  server.child.send({type:'local-metrics'});
});
let server,port,bytes=0,errors=0;
async function connect(){
  const p=await Peer.connect(port);
  clients.push(p);
  p.ws.on('message',data=>{bytes+=data.length;if(JSON.parse(data).type==='error')errors++;});
  return p;
}
function begin(){
  return startServer(port,root,'server.js',{HEX_BUILTIN_ADMIN_ENABLED:'0',HEX_EMAIL_MODE:'none',CLOUDFLARE_STATE_ENDPOINT:'',HEX_AUTH_ATTEMPTS_PER_MINUTE:'100',
    NODE_OPTIONS:'--require=./scripts/measure-local.cjs'});
}
async function start(i){
  const pair=[];
  for(let j=0;j<2;j++){
    const p=await connect();
    p.send({type:'auth_register',username:'captain'+i+'_'+j,password:require('node:crypto').randomUUID()});
    const {token,user}=await p.waitFor(m=>m.type==='auth_ok');
    pair.push({p,token,id:user.id});
  }
  const [a,b]=pair.map(x=>x.p);
  a.send({type:'create_room'});
  const code=(await a.waitFor(m=>m.type==='joined')).room.code;
  a.send({type:'set_rules',rules:{mapMode:'seafarers',seafarersScenario:'four_islands'}});
  await a.waitFor(m=>m.type==='room'&&m.room.rules.mapMode==='seafarers');
  b.send({type:'join_room',code});await b.waitFor(m=>m.type==='joined');
  for(const {p} of pair)p.send({type:'set_ready',ready:true});
  await a.waitFor(m=>m.type==='room'&&m.room.players.length===2&&m.room.players.every(x=>x.ready));
  a.send({type:'start_game'});
  await a.waitFor(m=>m.type==='state'&&m.state.phase.startsWith('setup'));
  roster.push({code,pair});
}
function seedShips(room){
  const g=room.game, geom=g.geom;
  const pid=room.hostId;
  Object.assign(g,{currentPlayerId:pid,phase:'main-actions',turnNumber:10,paused:false,timer:null});
  for(const n of geom.nodes){
    const near=geom.nodeAdjTiles[n.id].map(i=>geom.tiles[i]);
    if(!near.some(t=>t.type!=='sea')||near.some(t=>t.pirate))continue;
    const edges=geom.nodeEdges[n.id].filter(i=>geom.edgeAdjTiles[i].some(id=>geom.tiles[id].type==='sea'&&geom.tileNeighbors[id]?.length===6));
    if(edges.length<2)continue;
    n.building={owner:pid,type:'settlement'};
    geom.edges[edges[0]].shipOwner=pid;
    roster.find(r=>r.code===room.code).edge=edges[0];
    return;
  }
  throw Error('No coast for fixture');
}
async function main(){
  port=await unusedPort();server=await begin();
  const rooms=Array.from({length:sustained?12:6},(_,i)=>i);
  await Promise.all(rooms.map(start));await pause(800);
  await server.stop();
  const state=JSON.parse(fs.readFileSync(file));
  assert.equal(state.rooms.length,rooms.length);
  state.rooms.forEach(seedShips);fs.writeFileSync(file,JSON.stringify(state));
  server=await begin();
  await Promise.all(roster.flatMap(({code,pair})=>pair.map(async row=>{
    const p=row.p=await connect();
    p.send({type:'auth_token',token:row.token});await p.waitFor(m=>m.type==='auth_ok');
    p.send({type:'get_state',roomCode:code});
    const joined=await p.waitFor(m=>m.type==='joined');
    assert.equal(joined.playerId,row.id);
    await p.waitFor(m=>m.type==='state');
  })));
  await pause(500);
  const queries=[],moves=[],sync=[];
  if(sustained) sampling=setInterval(()=>takeSample().then(x=>samples.push(x)).catch(()=>errors++),15000);
  bytes=0;
  const started=performance.now();
  await Promise.all(roster.map(async ({pair,edge})=>{
    const [p,guest]=pair.map(row=>row.p);
    let dest;
    for(let i=0;i<15;i++){
      const t=performance.now();
      p.send({type:'query_ship_move_targets',fromEdgeId:edge});
      const reply=await p.waitFor(m=>m.type==='ship_move_targets');
      queries.push(performance.now()-t);
      assert.ok(reply.targets.length);dest=reply.targets[0];
      await pause(110);
    }
    const t=performance.now();
    p.send({type:'game_action',action:{kind:'move_ship',fromEdgeId:edge,toEdgeId:dest}});
    await Promise.all([p,guest].map(ws=>ws.waitFor(m=>m.type==='state'&&m.state.geom.edges[dest]?.shipOwner===pair[0].id)));
    moves.push(performance.now()-t);
    for(let i=0;i<(sustained?120:20);i++){
      await pause(sustained?1000:125);
      await Promise.all(pair.map(async ({p})=>{
        p.messages.length=0;
        const time=performance.now();p.send({type:'get_state'});await p.waitFor(m=>m.type==='state');
        sync.push(performance.now()-time);
      }));
    }
  }));
  const duration=performance.now()-started;
  const summarize=xs=>{xs.sort((a,b)=>a-b);return {count:xs.length,p50:xs[Math.floor(xs.length/2)],p95:xs[Math.floor(xs.length*.95)],max:xs.at(-1)}};
  clearInterval(sampling);
  const probe=await takeSample();
  console.log(JSON.stringify({probe,rooms:rooms.length,players:clients.length/2,reconnected:roster.reduce((n,r)=>n+r.pair.length,0),samples,errors,duration,bytes,
    snapshotBytes:fs.statSync(file).size,requestsPerSecond:1000*(queries.length+moves.length+sync.length)/duration,
    shipTargetsMs:summarize(queries),shipMoveBothClientsMs:summarize(moves),getStateMs:summarize(sync)},null,2));
  assert.equal(errors,0);
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  clearInterval(sampling);clients.forEach(p=>p.close());await server?.stop();fs.rmSync(root,{recursive:true,force:true});
});
