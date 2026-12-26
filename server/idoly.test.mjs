import test from 'node:test';import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {mergeIdolyScript} from './idoly-script.mjs';
import {validateCsvAgainstScript} from './validate-csv.mjs';import {createLocalRepo,startLocal} from './local.mjs';
const id='adv_bond_ai_01_01',path='story/human/bond/ai/'+id+'.csv',origin='http://127.0.0.1:5173';
test('real Idoly CSV accepts valid source, rejects tampered hashes, names, IDs and newline count',async()=>{const raw=await readFile('../Hoshimi-Adv/Resource/'+id+'.txt','utf8'),csv=await readFile('../Idoly-localify-translations/story/ai/bond/ai/'+id+'.csv','utf8');assert.equal(validateCsvAgainstScript(csv,raw).id,id);assert.throws(()=>validateCsvAgainstScript(csv,raw+'\n'),/版本/);assert.throws(()=>validateCsvAgainstScript(csv.replace('11:text:1','999:text:1'),raw),/不匹配/);assert.throws(()=>validateCsvAgainstScript(csv.replace('11:text:1,小美山愛','11:text:1,别人'),raw),/不匹配/)});
test('local collaboration persists commits, denies CSRF, rejects stale baselines and never contacts GitHub',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'idoly-acceptance-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const data=join(directory,'public/data');
 await mkdir(data,{recursive:true});
 await writeFile(join(data,'catalog.json'),JSON.stringify({stories:[{id,path:'bond/ai/'+id+'.csv'}]}));
 await writeFile(join(data,'media-plan.json'),JSON.stringify({images:[],voices:{},assets:{}}));
 const app=await startLocal({port:0,directory,webRoot:directory});
 t.after(()=>app.close());
 const base='http://127.0.0.1:'+app.address().port;
 let cookie='',csrf='';const post=(route,body,overrides={})=>fetch(base+'/api/'+route,{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':csrf,...overrides},body:JSON.stringify(body)});
 assert.equal((await post('auth/local',{login:'tester'},{Origin:'https://evil.test'})).status,403);
 let r=await post('auth/local',{login:'tester'});assert.equal(r.status,200);cookie=r.headers.get('set-cookie').split(';')[0];const auth=await(await fetch(base+'/api/auth/status',{headers:{Cookie:cookie}})).json();csrf=auth.csrf;assert.equal(auth.local,true);assert.equal(auth.canCollaborate,true);
 const source=await(await fetch(base+'/api/source/'+id,{headers:{Cookie:cookie}})).json();const input={message:'本地测试',files:[{path,content:Buffer.from(source.csv).toString('base64'),expectedSha:null}]};
 const collaboration=await(await fetch(base+'/api/collaboration/source/'+id,{headers:{Cookie:cookie}})).json();
 assert.equal(collaboration.csv,source.csv);assert.equal(collaboration.sha256,source.sha256,'Connecting a task must not invalidate the browser draft hash');
 assert.equal((await post('github/commit',input,{'X-CSRF-Token':''})).status,403);
 r=await post('github/commit',input);assert.equal(r.status,200,await r.clone().text());const commit=await r.json();assert.ok(commit.sha);
 assert.equal((await post('github/commit',input)).status,409);
 const file=await(await post('github/read',{kind:'content',path})).json();assert.equal(Buffer.from(file.content,'base64').toString(),source.csv);
 const bad={files:[{path,content:Buffer.from(source.csv.replace('11:text:1','999:text:1')).toString('base64'),expectedSha:file.sha}]};assert.equal((await post('github/commit',bad)).status,400);
 const disk=JSON.parse(await readFile(join(directory,'repository.json'),'utf8'));assert.equal(disk.files[path],source.csv);assert.equal(Object.keys(disk.files).length,1);
 // Issue stale-body protection uses the inherited Campus endpoint.
 const issues=await(await post('github/read',{kind:'findIssue',scriptId:id})).json(),issue=issues[0];const claim={number:issue.number,expectedUpdatedAt:issue.updated_at,expectedBody:issue.body,body:issue.body.replace('tr::待认领','tr:tester:进行中'),state:'open',assignees:['tester']};assert.equal((await post('github/issue',claim)).status,200);assert.equal((await post('github/issue',claim)).status,409);
});

test('local task numbers follow saved story IDs across an index update', async t => {
 const directory = await mkdtemp(join(tmpdir(), 'idoly-reindex-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const catalogPath = join(directory, 'catalog.json');
 const issues = {1:{number:1,title:'old'},3:{number:3,title:'removed'}};
 await writeFile(join(directory,'repository.json'), JSON.stringify({files:{},issues}));
 await writeFile(catalogPath, JSON.stringify({stories:['new','old','last'].map(id=>({id,path:id+'.csv'}))}));
 const {byId,remoteFetch} = await createLocalRepo({directory,catalogPath});
 assert.deepEqual([...byId.values()].map(s=>s.number), [2,1,4]);
 const get = n=>remoteFetch('https://api.github.com/repos/DreamGallery/Idoly-localify-translations/issues/'+n);
 assert.equal((await (await get(1)).json()).title,'old');
 assert.equal((await (await get(2)).json()).title,'new');
 assert.equal((await get(3)).status,404);
});

test('love script glossary keeps the identity key while translating text', () => {
 const raw='[message text=愛 name=愛]';
 const rows=[{id:'1:text:1',text:'愛',name:'愛',trans:''}];
 const names={'愛':'爱'};
 const expected='[message text=爱 name=愛]';
 assert.equal(mergeIdolyScript(raw,rows,names,{scriptId:'adv_love_2305_01_01'}),expected);
 assert.equal(mergeIdolyScript(raw,[...rows,{id:'info',name:'adv_love_2305_01_01.txt'}],names),expected);
 assert.equal(mergeIdolyScript(raw,rows,names,{scriptId:'adv_main_01_01_01'}),'[message text=爱 name=爱]');
});
