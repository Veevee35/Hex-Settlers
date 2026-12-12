'use strict';
const {runBenchmark,SCENARIOS}=require('./neural-benchmark');
runBenchmark({candidate:'rules',opponent:'random',maps:SCENARIOS.map(x=>x.id),games:100,seed:'remaster-1',workers:4})
  .then(r=>{
    console.log(JSON.stringify({id:r.id,engineHash:r.engineHash,durationMs:r.durationMs,...r.summary},null,2));
    if(r.summary.completed<100||r.summary.invalidActions||r.summary.outcomes.crashed||r.summary.outcomes.stalled)process.exitCode=1;
  }).catch(err=>{console.error(err);process.exitCode=1});
