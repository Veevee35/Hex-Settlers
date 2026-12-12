'use strict';
// Source-only release. Git gives the checkout's ignore rules precedence.
// An extracted source release can be repacked with its included file list.
const fs=require('node:fs'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
process.chdir(path.join(__dirname,'..'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const version=require('../package.json').version;
const {major,minor,patch}=require('../build-version.json');
if(version!==[major,minor,patch].join('.') || require('../package-lock.json').version!==version ||
    !/^\d+\.\d+\.\d+$/.test(version)) throw Error('Release metadata disagrees');
const name='Hex-Settlers-'+version+'-Remastered.zip';
const manifest='SOURCE-FILES.txt';
let files=(fs.existsSync('.git')?
  execFileSync('git',['ls-files','-co','--exclude-standard','-z'],{encoding:'utf8'}).split('\0'):
  fs.readFileSync(manifest,'utf8').split(/\r?\n/))
  .filter(f=>f && f!==manifest && !f.startsWith('dist/') && fs.existsSync(f)).sort();
const root=/^(?:\.github\/workflows|changelog|client|cloudflare|desktop|docs|public|scripts|server|src|test)\//;
const fixed=/^(?:\.dockerignore|\.gitattributes|\.gitignore|\.env\.example|README\.md|package(?:-lock)?\.json|build-version\.json|neural_ai_model\.json|privacy_policy\.html|terms_of_service\.html|server\.js|Start-Neural-Trainer\.cmd|tsconfig\.bootstrap\.json|wrangler(?:\.container\.(?:production|staging))?\.jsonc)$/;
let bytes=0;
for(const f of files){
  if(!(root.test(f)||fixed.test(f)) || /[\x00-\x1f\\:*?]|(?:^|\/)(?:\.{1,2}|\.git|\.wrangler|node_modules|output|dist|data|backups|__pycache__)(?:\/|$)/i.test(f) ||
     /(?:^|\/)(?:\.env(?!\.example$)|\.dev\.vars|users\.json|active_rooms\.json|game_history\.json)|\.(?:node|pem|pfx|key|tap|log|sqlite|db|bak|exe|obj|tmp|pyc)$/i.test(f) ||
     (/\.zip$/i.test(f)&&f!=='cloudflare/large-assets/texture-pack-template.zip')||
     fs.realpathSync(f)!==path.resolve(f)||!fs.lstatSync(f).isFile()) throw Error('Review release input '+f);
  bytes+=fs.statSync(f).size;
}
for(const f of ['server.js','public/index.html','server/scenarios.js','public/table.js','public/postgame.js','docs/FINAL_REPORT.md','cloudflare/container-data/.keep','cloudflare/large-assets/texture-pack-template.zip','changelog/releases/'+version+'.md'])if(!files.includes(f))throw Error('Missing '+f);
fs.mkdirSync('releases',{recursive:true});
const archive=path.resolve('releases',name);
const tmp=archive+'.'+process.pid+'.zip';
const list=files.join('\n')+'\n';
const fromGit=fs.existsSync('.git');
if(fromGit)fs.writeFileSync(manifest,list,{flag:'wx'});
try{
  const input=list+manifest+'\n';
  if(process.platform==='win32')execFileSync('tar.exe',['-a','-cf',tmp,'-T','-'],{input});
  else execFileSync('zip',['-q','-X',tmp,'-@'],{input});
  const data=fs.readFileSync(tmp);
  if(data.readUInt32LE()!==0x04034b50)throw Error('ZIP expected');
  fs.renameSync(tmp,archive);
  fs.writeFileSync(archive+'.sha256',sha(data)+'  '+name+'\n');
  console.log({name,files:files.length+1,sourceBytes:bytes+Buffer.byteLength(list),zipBytes:data.length,sha256:sha(data)});
}finally{if(fromGit)fs.unlinkSync(manifest);}
