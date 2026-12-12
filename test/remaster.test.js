'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {challengeDayId,dailyChallengeAttemptKey,hasDailyChallengeAttempt}=require('../server/challenge-maps');
const {parseAccounts}=require('../server/account-snapshot');
const {copyState}=require('../scripts/copy-state.cjs');
const {Peer,startServer,unusedPort}=require('./local-server.cjs');
const {createViewerState}=require('../server/viewer-state');
const temporary=t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hex-remaster-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
};
test('daily reset follows first 1 AM Chicago through both DST changes',()=>{
  for(const [at,id] of [
    ['03-08T06:59','03-07'],['03-08T07:00','03-08'],['03-08T08:00','03-08'],
    ['03-09T05:59','03-08'],['03-09T06:00','03-09'],['11-01T05:59','10-31'],
    ['11-01T06:00','11-01'],['11-01T07:00','11-01'],['11-02T06:59','11-01'],['11-02T07:00','11-02'],
  ]) assert.equal(challengeDayId(Date.parse('2026-'+at+':00Z')),'2026-'+id);
});
test('daily lobbies only consume their own attempt at actual start',async t=>{
  const dir=temporary(t),port=await unusedPort();
  const server=await startServer(port,dir);
  const clients=[];
  try{
    for(const playerCount of [4,5,6,7,8]){
      const p=await Peer.connect(port);clients.push(p);
      p.send({type:'auth_register',username:'voyager'+playerCount,password:'test passphrase'});
      const {user}=await p.waitFor(m=>m.type==='auth_ok');
      const attempts=()=>JSON.parse(fs.readFileSync(path.join(dir,'users.json'))).users.find(u=>u.id===user.id).dailyChallengeAttempts||{};
      p.send({type:'create_challenge_room',kind:'daily',playerCount});
      const {room}=await p.waitFor(m=>m.type==='joined');
      assert.equal(room.players.length,playerCount);
      assert.equal(Object.keys(attempts()).length,0);
      p.send({type:'set_ready',ready:true});
      p.send({type:'start_game'});
      const message=await p.waitFor(m=>m.type==='error'||m.type==='state'&&m.state.phase!=='lobby');
      assert.equal(message.type,'state',message.error);
      assert.deepEqual(Object.keys(attempts()),[dailyChallengeAttemptKey(room.challenge.dayId,playerCount)]);
      p.send({type:'start_game'});
      await p.waitFor(m=>m.type==='error');
      assert.equal(Object.keys(attempts()).length,1);
    }
  }finally{clients.forEach(p=>p.close());await server.stop();}
});
test('failed initialization and write errors preserve previously claimed capacities',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8');
  const start=source.indexOf('const dailyUser = room.challenge');
  const code=source.slice(start,source.indexOf('broadcastRoom(room);',start));
  for(const failure of ['throw','false','disk']){
    const key=dailyChallengeAttemptKey('2026-12-11',4);
    const account={dailyChallengeAttempts:{[key]:{playerCount:4}}};
    const room={code:'MAP',challenge:{kind:'daily',dayId:'2026-12-11',playerCount:6}};
    const run=require('node:vm').runInNewContext('(async()=>{'+code+'})',{
      room,findUserById:()=>account,pid:'host',dailyChallengeAttemptKey,hasDailyChallengeAttempt,
      now:()=>1,saveUsersDb:async strict=>{if(strict&&failure==='disk')throw Error('disk');},
      startGame:()=>{if(failure==='throw')throw Error('start');return false;},ws:{},sendJson(){}
    });
    if(failure==='throw')await assert.rejects(run(),/start/);else await run();
    assert.deepEqual(Object.keys(account.dailyChallengeAttempts),[key]);
  }
});
test('conflicting, unreadable and unexpectedly empty account files fail closed',()=>{
  for(const raw of ['{}','null','bad','{"users":[]}','{"users":[{"id":"p"},{"id":"p"}]}'])
    assert.throws(()=>parseAccounts(raw,{requireExisting:true}));
});
test('offline copy resumes from partial files, retains opaque fields and refuses conflicting targets',t=>{
  const dir=temporary(t),src=path.join(dir,'src'),dest=path.join(dir,'dest');
  fs.mkdirSync(src);fs.mkdirSync(dest);
  const raw=JSON.stringify({users:[{id:'u',friendIds:['f'],rankedRating:1301,customField:{open:true}}]});
  for(const d of [src,dest])fs.writeFileSync(path.join(d,'users.json'),raw);
  fs.writeFileSync(path.join(src,'active_rooms.json'),'{"rooms":[]}');
  fs.mkdirSync(path.join(src,'texture-packs'));
  fs.writeFileSync(path.join(src,'texture-packs','item.png'),Buffer.from([1,2,3]));
  assert.equal(copyState(src,dest).copied,2);
  assert.equal(copyState(src,dest).copied,0);
  assert.equal(fs.readFileSync(path.join(dest,'users.json'),'utf8'),raw);
  fs.writeFileSync(path.join(dest,'active_rooms.json'),'{"rooms":[1]}');
  assert.throws(()=>copyState(src,dest),/conflict/);
});
test('viewer projections isolate fog, private rolls, theft, replay and both hand types without mutating the game',()=>{
  const views=createViewerState(['ore'],(_,id)=>id==='s'?'spectator':'player');
  const game={players:['a','b'].map(id=>({id,resources:{ore:3},devCards:['knight']})),
    turnOrder:['a','b'],devDeck:['vp'],_previousTurnSnapshot:{},_policyTrace:[1],diceAlgorithmState:[4],
    stats:{dice:{byPlayer:{a:1,b:2}},resources:{byPlayer:{a:1,b:2}}},
    geom:{tiles:[{fog:true,hiddenType:'forest',hiddenNumber:5,type:'forest',number:5}]},
    lastEvent:{type:'steal_result',playerId:'a',victimId:'b',resourceKind:'ore'},replay:[1]};
  const initial=structuredClone(game);
  const base=views.buildSanitizableState(game),cache=new Map();
  for(const id of ['a','s','b']){
    const state=views.stateForRoomSocket({game},{_spectatorViewId:'a'},id,base,cache);
    for(const p of state.players){
      assert.equal(!!p.resources,p.id===id);assert.equal(!!p.devCards,p.id===id);
      assert.equal(p.handCount,3);
    }
    assert.equal(state.lastEvent.resourceKind,id==='s'?undefined:'ore');
    assert.deepEqual(Object.keys(state.stats.resources.byPlayer),id==='s'?[]:[id]);
    assert.deepEqual(state.geom.tiles,[{fog:true,type:'unexplored',number:null}]);
    for(const k of ['_policyTrace','devDeck','diceAlgorithmState','_previousTurnSnapshot','replay'])assert.equal(state[k],undefined);
    assert.equal(state.canUndoPreviousTurn,true);
  }
  assert.deepEqual(game,initial);
});
test('near-win trade decisions never inspect the private hand of another seat',()=>{
  const {riskyOpponentTrade}=require('../server/neural-strategy');
  const proposer={id:'p',vp:8,get resources(){throw Error('private');}};
  assert.ok(riskyOpponentTrade({player:{id:'me'},proposer,trade:{request:{grain:1}},proposerCanCity:true}));
});

test('auto probes once and falls back while explicit CUDA fails closed',async()=>{
  const {selectAccelerator}=require('../scripts/neural-gpu');
  let calls=0;
  const unavailable=async()=>{calls++;throw Error('unavailable')};
  assert.equal(await selectAccelerator('cpu',unavailable),null);
  assert.equal(await selectAccelerator('auto',unavailable),null);
  assert.equal(calls,1);
  await assert.rejects(selectAccelerator('cuda',unavailable),/unavailable/);
  assert.deepEqual(await selectAccelerator('auto',async()=>({device:'test'})),{device:'test'});
});
