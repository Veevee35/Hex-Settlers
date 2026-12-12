'use strict';
// Planning inputs, expressed in decimal network/storage units. See hosting guide.
const over=(n,allowance,rate)=>Math.max(0,n-allowance)*rate;
const million=1e6;
function estimate(players,mode){
  const distributed=mode==='rooms';
  const original=mode==='before';
  const sessions=players*6*30;
  const actions=sessions*120;
  const games=sessions/4;
  const seconds=players ? 30*(21600+(original?120:60)) : 0;
  const cold=players ? 30 : 0;
  const saves=Math.min(actions,30*21600/0.4);
  const snapshotGB=0.00011*players/4;
  const gbOut=actions*4*0.00004+saves*snapshotGB+games*0.0002;
  const req=sessions*(original?65:15);
  const doReq=sessions*5+actions/20+(distributed?games:0);
  const duration=0.125*(distributed ? actions*0.05+sessions*0.1 : seconds);
  const stored=2+games*0.0001;
  const writes=distributed?games:saves+3*games;
  const reads=cold*10+sessions;
  const rows=distributed?actions*2+games*8:0;
  const cpu=0.02*seconds+actions*0.005;
  const paid=!distributed || req/30>100000 || doReq/30>100000 || duration/30>13000 || rows/30>100000;
  const logGB=(req+actions*0.01)*1e-6;
  const fees={
    plan:paid?5:0,
    workers:over(req,10e6,0.30/million)+over(req*2,30e6,0.02/million),
    logs:paid?over(logGB,50,0.25)+over(logGB*7/30,10,0.10):0,
    objects:over(doReq,1e6,0.15/million)+over(duration,4e5,12.5/million),
    sqlite:over(rows,50e6,1/million)+over(rows*5,25e9,0.001/million),
    memory:distributed?0:over(seconds,25*3600,0.0000025),
    disk:distributed?0:over(seconds*4,200*3600,0.00000007),
    compute:distributed?0:over(cpu,375*60,0.000020),
    egress:distributed?0:over(gbOut,1000,0.025),
    r2:over(Math.ceil(stored),10,0.015)+4.5*Math.ceil(over(writes,1e6,1/million))+0.36*Math.ceil(over(reads,10e6,1/million))
  };
  if(!paid)fees.objects=0;
  return {players,mode,sessions,actions,games,fees,monthlyUSD:+Object.values(fees).reduce((a,b)=>a+b,0).toFixed(2),
    exceedsBasicCPU:!distributed && cpu>seconds/4};
}
console.log(JSON.stringify([0,10,50,100,250,500,1000,5000].map(n=>['before','remaster','rooms'].map(m=>estimate(n,m))),null,2));
