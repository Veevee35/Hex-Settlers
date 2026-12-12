'use strict';
// Offline snapshot copy. Both roots must be controlled by the operator and
// the source must be a frozen export, never the live data directory.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {parseAccounts}=require('../server/account-snapshot');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
function inventory(root){
  const files={};
  function visit(folder){
    for(const item of fs.readdirSync(folder,{withFileTypes:true})){
      const full=path.join(folder,item.name);
      const key=path.relative(root,full).split(path.sep).join('/');
      if(item.isSymbolicLink() || key.split('/').some(part=>['__proto__','constructor','prototype'].includes(part)))throw Error('Unsafe snapshot path');
      if(item.isDirectory()){visit(full);continue;}
      if(!item.isFile())throw Error('Expected regular snapshot file');
      const raw=fs.readFileSync(full);
      if(key==='users.json')parseAccounts(raw.toString(),{requireExisting:true});
      else if(key.endsWith('.json')){
        const contents=JSON.parse(raw);
        if(key==='game_history.json'&&!Array.isArray(contents.games))throw Error('Invalid match history');
        if(key==='active_rooms.json'&&!Array.isArray(contents.rooms))throw Error('Invalid active rooms');
      }
      files[key]=hash(raw);
    }
  }
  visit(root);
  return files;
}
function copyState(source,destination){
  const src=fs.realpathSync(source),dest=path.resolve(destination);
  if(!fs.existsSync(dest))fs.mkdirSync(dest,{mode:0o700});
  if(fs.lstatSync(dest).isSymbolicLink())throw Error('Unsafe destination');
  const out=fs.realpathSync(dest);
  const inside=(a,b)=>{const rel=path.relative(a,b);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)};
  if(inside(src,out)||inside(out,src))throw Error('Overlapping directories');
  const expected=inventory(src),actual=inventory(out);
  if(!expected['users.json'])throw Error('Missing users.json');
  for(const key of Object.keys(actual))if(expected[key]!==actual[key])throw Error('Destination conflicts with source. Choose a new directory.');
  let copied=0;
  for(const [name,digest] of Object.entries(expected)){
    if(actual[name])continue;
    const to=path.join(out,name);
    fs.mkdirSync(path.dirname(to),{recursive:true,mode:0o700});
    const bytes=fs.readFileSync(path.join(src,name));
    if(hash(bytes)!==digest)throw Error('Source changed');
    fs.writeFileSync(to,bytes,{flag:'wx',mode:0o600});
    copied++;
  }
  const canonical=files=>hash(JSON.stringify(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0)));
  const checksum=canonical(expected);
  if(canonical(inventory(out))!==checksum||canonical(inventory(src))!==checksum)throw Error('Snapshot mismatch');
  return {files:Object.keys(expected).length,copied,checksum};
}
if(require.main===module){
  if(process.argv.length!==4)throw Error('Usage: node scripts/copy-state.cjs FROZEN_STATE NEW_FOLDER');
  try{console.log(JSON.stringify(copyState(process.argv[2],process.argv[3])))}
  catch{console.error('Copy refused or incomplete. Check snapshot integrity, isolation, conflicts and permissions.');process.exitCode=1;}
}
module.exports={copyState};
