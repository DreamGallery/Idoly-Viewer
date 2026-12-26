import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRange,localMediaHandler} from './idoly-media.mjs';
import {resolve} from 'node:path';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('audio byte ranges support seek, suffix, open end and reject invalid requests',()=>{
 assert.equal(parseRange(undefined,100),null);
 assert.deepEqual(parseRange('bytes=10-19',100),{start:10,end:19});
 assert.deepEqual(parseRange('bytes=90-',100),{start:90,end:99});
 assert.deepEqual(parseRange('bytes=-10',100),{start:90,end:99});
 assert.deepEqual(parseRange('bytes=90-200',100),{start:90,end:99});
 for(const value of ['bytes=-','bytes=-0','bytes=100-','bytes=20-10','bytes=1-2,4-5','bytes=abc'])assert.throws(()=>parseRange(value,100));
});
test('local media accepts only indexed names, routes and read methods',async t=>{
 const root=await mkdtemp(resolve(tmpdir(),'idoly-media-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(resolve(root,'public/data'),{recursive:true});
 await writeFile(resolve(root,'public/data/media-plan.json'),JSON.stringify({images:['a'],voices:{},assets:{}}));
 const handle=await localMediaHandler(root);
 for(const [url,method,status] of [['/api/media/image/unindexed.webp','GET',404],['/api/media/voice/anything.webp','GET',404],['/api/media/image/a.webp','POST',405]]){
  const response={headersSent:false,writeHead(n){this.status=n;this.headersSent=true},end(){}};
  assert.equal(await handle({url,method,headers:{}},response),true);assert.equal(response.status,status);
 }
 assert.equal(await handle({url:'/api/auth/status'},{}),false);
});
test('derived image resolves the original bank cache without exposing other variants',async()=>{
 const root=await mkdtemp(resolve(tmpdir(),'idoly-derived-media-'));
 try{
  const name='img_chr_full_ai_idol-00__phone_rgba_v1',bank='img_chr_full_ai_idol-00';
  await mkdir(resolve(root,'public/data'),{recursive:true});
  await mkdir(resolve(root,'.local/media/hash'),{recursive:true});
  await writeFile(resolve(root,'public/data/media-plan.json'),JSON.stringify({images:[name],imageSources:{[name]:bank},voices:{},assets:{[bank]:{md5:'hash'}}}));
  await writeFile(resolve(root,'.local/media/hash',name+'.webp'),'packed-image');
  const handle=await localMediaHandler(root);
  const response={headersSent:false,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true},end(){}};
  await handle({url:'/api/media/image/'+name+'.webp',method:'HEAD',headers:{}},response);
  assert.equal(response.status,200);
  assert.equal(response.headers['Content-Length'],12);
  const missing={headersSent:false,writeHead(status){this.status=status;this.headersSent=true},end(){}};
  await handle({url:'/api/media/image/'+bank+'.webp',method:'HEAD',headers:{}},missing);
  assert.equal(missing.status,404);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('simultaneous original and phone images extract independently and duplicate requests coalesce',async()=>{
 const root=await mkdtemp(resolve(tmpdir(),'idoly-parallel-media-'));
 const previousPython=process.env.IDOLY_PYTHON;
 try{
  const bank='img_chr_full_ai_idol-00',phone=bank+'__phone_rgba_v1';
  await mkdir(resolve(root,'public/data'),{recursive:true});
  await writeFile(resolve(root,'public/data/media-plan.json'),JSON.stringify({images:[bank,phone],imageSources:{[phone]:bank},voices:{},assets:{[bank]:{md5:'hash'}}}));
  const extractor=resolve(root,'extract.cjs');
  await writeFile(extractor,`#!${process.execPath}
const {mkdir,writeFile,appendFile}=require('node:fs/promises');
const {resolve}=require('node:path');
(async()=>{
 const name=process.argv.at(-1),cache=resolve('.local/media/hash');
 await appendFile('extractions.txt',name+'\\n');
 await new Promise(resolve=>setTimeout(resolve,100));
 await mkdir(cache,{recursive:true});
 await writeFile(resolve(cache,name+'.webp'),name);
})().catch(()=>process.exit(1));
`,{mode:0o755});
  process.env.IDOLY_PYTHON=extractor;
  const handle=await localMediaHandler(root);
  const responses=await Promise.all([bank,phone,bank,phone].map(async name=>{
   const response={headersSent:false,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true},end(){}};
   await handle({url:'/api/media/image/'+name+'.webp',method:'HEAD',headers:{}},response);
   return {name,response};
  }));
  for(const {name,response} of responses){assert.equal(response.status,200);assert.equal(response.headers['Content-Length'],name.length);}
  const extractions=(await readFile(resolve(root,'extractions.txt'),'utf8')).trim().split('\n');
  assert.deepEqual(extractions.sort(),[bank,phone].sort());
 }finally{
  if(previousPython===undefined)delete process.env.IDOLY_PYTHON;else process.env.IDOLY_PYTHON=previousPython;
  await rm(root,{recursive:true,force:true});
 }
});
