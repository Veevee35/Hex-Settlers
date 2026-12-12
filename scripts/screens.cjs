'use strict';
const {chromium} = require('playwright');
const {fork} = require('node:child_process');
const fs = require('node:fs'), os=require('node:os'), path=require('node:path');
const WebSocket = require('ws');
const prefix=process.argv[2] || 'after';
if (!/^[a-z0-9_-]{1,26}$/i.test(prefix)) throw Error('Invalid evidence name');
const port=31883, url='http://127.0.0.1:'+port;
const data=fs.mkdtempSync(path.join(os.tmpdir(),'hs-screen-'));
const child=fork('server.js',[],{silent:true,windowsHide:true,env:{...process.env,PORT:String(port),HOST:'127.0.0.1',DATA_DIR:data,NODE_ENV:'test',HEX_EMAIL_MODE:'none',CLOUDFLARE_STATE_ENDPOINT:'',HEX_BUILTIN_ADMIN_ENABLED:'0'}});
let browser;
(async()=>{
  for(let i=0;i<80;i++){try{if((await fetch(url)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  const user={username:'navigator',displayName:'Navigator',password:require('node:crypto').randomUUID()};
  await new Promise((resolve,reject)=>{
    const ws=new WebSocket(url.replace('http','ws')+'/ws');
    ws.on('error',reject);
    ws.on('message',msg=>{const m=JSON.parse(msg);
      if(m.type==='hello')ws.send(JSON.stringify({type:'auth_register',...user}));
      if(m.type==='auth_ok'){ws.close();resolve();}
      if(m.type==='error')reject(Error(m.error));
    });
  });
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  const errors=[],metrics=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(6000);
  await page.goto(url);
  await page.locator('#gameBootLoader').waitFor({state:'hidden',timeout:35000});
  async function capture(name, sizes=[[1366,768],[390,844]]){
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});await page.waitForTimeout(350);
      metrics.push({name,width,height,...await page.evaluate(()=>({boardWidth:document.querySelector("#board")?.clientWidth,boardHeight:document.querySelector("#board")?.clientHeight,overflow:document.documentElement.scrollWidth-innerWidth,load:performance.getEntriesByType('navigation')[0].loadEventEnd,transfer:performance.getEntriesByType('resource').reduce((n,r)=>n+r.transferSize,0)}))});
      await page.screenshot({path:'docs/evidence/'+prefix+'-'+name+'-'+width+'.jpg',quality:89});
    }
    await page.setViewportSize({width:1366,height:768});
  }
  await capture('login');
  await page.fill('#landingUsername',user.username);await page.fill('#landingPassword',user.password);
  await page.click('#landingLoginBtn');await page.waitForTimeout(1400);
  console.log((await page.locator('body').innerText()).slice(0,620),errors);
  await capture('menu');
  if (prefix!=='before') {
    await page.click('#unrankedModeBtn');
    const background = element => getComputedStyle(element).backgroundImage;
    const harbor = await page.locator('#journeyScreen .portalBackdrop').evaluate(background);
    await page.click('#journeyPrivateBtn');
    await page.click('#journeyHostPrivateBtn');
    await page.click('#leaveLobbyTopBtn');
    await page.locator('#modal').getByRole('button',{name:'Leave Room',exact:true}).click();
    await page.locator('#uncreatedLobbyIntro').waitFor({state:'visible'});
    const lobby = await page.locator('#app .layout').evaluate(background);
    if (!harbor.includes('harbor.webp') || lobby!==harbor) throw Error('Missing harbor background immediately after leaving a lobby');
    await capture('lobby-exit',[[1917,956],[390,844]]);
    await page.click('#uncreatedLobbyBackBtn');
    await page.click('#journeyBackBtn');
  }
  await page.click('#casualModeBtn');await page.getByText('Start optional tutorial').click();
  await page.click('#tutorialGuidePrimary');await page.waitForTimeout(1200);
  console.log((await page.locator('body').innerText()).slice(0,400));
  if(prefix!=='before'){await capture('guide');await page.click('#foldGuide');}
  if(prefix!=='before'){
    const fold=page.locator('#foldGuide');
    await fold.focus(); await page.keyboard.press('Enter');
    if(await fold.getAttribute('aria-expanded')!=='true') throw Error('Guide failed to open via keyboard');
    await page.keyboard.press('Enter');
    if(await fold.getAttribute('aria-expanded')!=='false') throw Error('Guide failed to collapse via keyboard');
  }
  await capture('table',prefix==='before'?undefined:[[1366,768],[360,640],[390,844],[768,1024],[844,390],[1920,1080],[2560,1440],[3440,1440],[3840,2160]]);
  fs.writeFileSync('docs/evidence/'+prefix+'-browser.json',JSON.stringify({browser:browser.version(),metrics,errors},null,2));
  if(errors.length||metrics.some(m=>m.overflow))throw Error('Check browser report');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await browser?.close();child.kill();});

