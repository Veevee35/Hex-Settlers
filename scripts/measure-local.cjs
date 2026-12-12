'use strict';
// Loaded only by room-load.cjs in an isolated child.
if (process.send && process.env.NODE_ENV==='test' && process.env.HOST==='127.0.0.1') {
  const files=require('node:fs/promises');
  const write=files.writeFile;
  let writes=0;
  files.writeFile=function(...args){writes++;return write.apply(this,args)};
  process.on('message',m=>{
    if(m.type!=='local-metrics')return;
    const {user,system}=process.cpuUsage();
    process.send({uptimeSeconds:process.uptime(),cpuMs:(user+system)/1000,
      rssBytes:process.memoryUsage.rss(),heapBytes:process.memoryUsage().heapUsed,peakRssKiB:process.resourceUsage().maxRSS,localWrites:writes});
  });
}
