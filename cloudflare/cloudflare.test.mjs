import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {getPlatformProxy, createTestHarness} from 'wrangler';
import {sessionStore} from './session.mjs';
import {resources} from './resources.mjs';

async function fixture(fn) {
  const proxy=await getPlatformProxy({configPath:'wrangler.jsonc',persist:false});
  try {await fn(proxy.env.RESOURCES,proxy.env.DB);} finally {await proxy.dispose();}
}
test('D1 encrypted sessions survive new store instances; OAuth consumption is atomic',()=>fixture(async (_bucket,db)=>{
  await db.exec((await readFile(new URL('./migrations/0001_sessions.sql',import.meta.url),'utf8')).replace(/\n/g,' '));
  const secret='test-secret-'.repeat(4);
  const a=sessionStore(db,secret,'session'), b=sessionStore(db,secret,'session');
  await a.set('cookie-id',{token:'private-github-token',expires:Date.now()+60000});
  const raw=await db.prepare('SELECT * FROM auth_state').first();
  assert.notEqual(raw.id,'cookie-id');assert.ok(!raw.value.includes('private-github-token'));
  assert.equal((await b.get('cookie-id')).token,'private-github-token');
  const rotated=sessionStore(db,'new-secret-'.repeat(4),'session');
  assert.equal(await rotated.get('cookie-id'),undefined);
  await assert.rejects(()=>sessionStore(db,'short','session').get('cookie-id'),/SESSION_SECRET/);
  await db.prepare('UPDATE auth_state SET value=? WHERE namespace=?').bind('invalid-base64!', 'session').run();
  assert.equal(await a.get('cookie-id'),undefined);
  await b.delete('cookie-id');assert.equal(await a.get('cookie-id'),undefined);
  await a.set('expired',{expires:1});assert.equal(await b.get('expired'),undefined);
  const oauth=sessionStore(db,secret,'oauth');await oauth.set('state',{expires:Date.now()+60000});
  const taken=await Promise.all([oauth.take('state'),oauth.take('state')]);assert.equal(taken.filter(Boolean).length,1);
}));
test('R2 routes cold start, immutable catalog, source reads, range and download allowlist',()=>fixture(async bucket=>{
  const data=resources({RESOURCES:bucket,CAMPUS_R2_PREFIX:'test'});
  assert.equal((await data.status()).state,'initializing');
  await assert.rejects(()=>data.sourceRoots(),{status:503});
  const name='campus-resources-r63-abcdef123456.tar.gz';
  await bucket.put('test/current.json',JSON.stringify({release:'r1',versions:{revision:63,versions:[{filename:name}]}}));
  await bucket.put('test/releases/r1/web/catalog/manifest.json',JSON.stringify({base_path:'/catalog/releases/r1/builds/x'}));
  await bucket.put('test/releases/r1/web/catalog/builds/x/chapters/adv_a.json','{"csv_path":"CSV/a.csv"}');
  await bucket.put('test/releases/r1/story/CSV/a.csv','name,text');
  await bucket.put('test/downloads/'+name,'0123456789');
  const req=(path,opts)=>new Request('https://site.test'+path,opts);
  assert.equal((await data.status()).revision,63);
  const roots=await data.sourceRoots();assert.equal(await data.readFile(roots.story,'CSV/a.csv'),'name,text');
  assert.ok(await data.readFile(roots.web,'catalog/releases/r1/builds/x/chapters/adv_a.json'));
  await assert.rejects(()=>data.readFile(roots.story,'../secret'),{status:400});
  await assert.rejects(()=>data.readFile(roots.web,'catalog/releases/r2/manifest.json'),{status:400});
  assert.equal((await data.route(req('/catalog/manifest.json'))).status,200);
  const response=await data.route(req('/api/resources/download/'+name,{headers:{Range:'bytes=2-5'}}));
  assert.equal(response.status,206);assert.equal(await response.text(),'2345');
  assert.equal((await data.route(req('/api/resources/download/'+name,{headers:{Range:'bytes=30-'}}))).status,416);
  assert.equal((await data.route(req('/api/resources/download/'+name,{method:'HEAD'}))).headers.get('Content-Length'),'10');
  await assert.rejects(()=>data.route(req('/api/resources/download/campus-resources-r1-111111111111.tar.gz')),{status:404});
  const direct=resources({RESOURCES:bucket,CAMPUS_R2_PREFIX:'test',CAMPUS_R2_PUBLIC_BASE_URL:'https://assets.test'});
  assert.equal((await direct.route(req('/api/resources/download/'+name))).headers.get('Location'),'https://assets.test/test/downloads/'+name);
}));

test('actual Workers runtime serves SPA, Node API, R2 text, OAuth state and logout',async()=>{
  const secret='integration-secret-'.repeat(4);
  const harness=createTestHarness({workers:[{configPath:'wrangler.jsonc',secrets:{SESSION_SECRET:secret,GITHUB_CLIENT_ID:'test-id',GITHUB_CLIENT_SECRET:'test-secret'}}]});
  try {
    await harness.listen();
    const worker=harness.getWorker();const env=await worker.getEnv();
    await env.DB.exec((await readFile(new URL('./migrations/0001_sessions.sql',import.meta.url),'utf8')).replace(/\n/g,' '));
    const get=(path,init)=>harness.fetch('http://127.0.0.1:8788'+path,init);
    assert.equal((await (await get('/api/health')).json()).ok,true);
    assert.equal((await get('/workbench')).headers.get('Content-Type').includes('text/html'),true);
    await env.RESOURCES.put('idoly-v1/current.json',JSON.stringify({release:'r1',versions:{revision:62,versions:[]}}));
    assert.deepEqual(await(await get('/api/resources/status')).json(),{state:'ready',revision:62,release:'r1'});
    await env.RESOURCES.put('idoly-v1/releases/r1/web/catalog/manifest.json',JSON.stringify({base_path:'/catalog/releases/r1/builds/x'}));
    await env.RESOURCES.put('idoly-v1/releases/r1/web/catalog/builds/x/chapters/adv_demo.json',JSON.stringify({csv_path:'CSV/demo.csv'}));
    await env.RESOURCES.put('idoly-v1/releases/r1/story/CSV/demo.csv','id,name,text,trans\r\n1:text:1,A,原文,秘密译文\r\ninfo,adv_demo.txt,hash,\r\n译者,秘密署名,,');
    await env.RESOURCES.put('idoly-v1/releases/r1/adv/adv_demo.txt','original script');
    const original=await get('/api/original/adv_demo');assert.equal(original.status,200);const publicCsv=(await original.json()).csv;assert.ok(publicCsv.includes('原文'));assert.ok(!publicCsv.includes('秘密'));
    for(const path of ['/api/source/adv_demo','/api/source/adv_demo?release=r1','/api/collaboration/source/adv_demo','/api/script/adv_demo?work=1&release=r1']) assert.equal((await get(path)).status,401);
    assert.equal((await (await get('/api/script/adv_demo')).json()).txt,'original script');
    await env.RESOURCES.put('idoly-v1/releases/r1/web/data/catalog.json','{"stories":[]}');
    assert.deepEqual(await (await get('/data/catalog.json')).json(),{stories:[]});
    for(const path of ['/images/missing.png','/api/media/voice/missing.wav','/data/missing.json','/catalog/missing.json']) {
      const missing=await get(path);assert.equal(missing.status,404);assert.match(missing.headers.get('Content-Type'),/application\/json/);
    }
    await env.RESOURCES.put('idoly-v1/releases/r1/media/voice/demo.wav','0123456789');
    const audio=await get('/api/media/voice/demo.wav',{headers:{Range:'bytes=3-6'}});
    assert.equal(audio.status,206);assert.equal(audio.headers.get('Content-Type'),'audio/wav');assert.equal(await audio.text(),'3456');
    await env.RESOURCES.put('idoly-v1/current.json',JSON.stringify({release:'r2'}));
    const pinnedCsv=await (await get('/api/original/adv_demo?release=r1')).json();
    assert.equal(pinnedCsv.csv,publicCsv);assert.match(pinnedCsv.sha256,/^[a-f0-9]{64}$/);
    assert.equal((await (await get('/api/script/adv_demo?release=r1')).json()).txt,'original script');
    await env.RESOURCES.put('idoly-v1/releases/r1/web/data/stories/adv_demo.json',JSON.stringify({id:'adv_demo',title:'private title',originalTitle:'原題',script:'original script',rows:[{id:'1:text:1',name:'A',text:'原文',trans:'private',ai:'private',human:'private',reviewed:'private'}],metadata:[{id:'译者',name:'private credit',text:'',trans:''}]}));
    for(const method of ['GET','HEAD']) {
      const legacy=await get('/data/stories/adv_demo.json?release=r1',{method});
      assert.equal(legacy.status,200);const value=await legacy.text();assert.ok(!value.includes('private'));
      if(method==='GET')assert.equal(JSON.parse(value).rows[0].text,'原文');
    }
    const login=await get('/api/auth/login?returnTo=/workbench',{redirect:'manual'});
    assert.equal(login.status,302);const location=new URL(login.headers.get('Location'));const state=location.searchParams.get('state');
    const flow=await sessionStore(env.DB,secret,'oauth').get(state);assert.equal(flow.returnTo,'/workbench');
    const callback='/api/auth/callback?state='+state;
    assert.equal((await get(callback,{headers:{Cookie:'campus_oauth='+state}})).status,400);
    assert.equal(await sessionStore(env.DB,secret,'oauth').get(state),undefined);
    const sessions=sessionStore(env.DB,secret,'session');await sessions.set('test-cookie',{token:'fake',csrf:'csrf-test',expires:Date.now()+60000});
    const logout=await get('/api/auth/logout',{method:'POST',headers:{Origin:'http://127.0.0.1:8788',Cookie:'idoly_session=test-cookie','X-CSRF-Token':'csrf-test','Content-Type':'application/json'},body:'{}'});
    assert.equal(logout.status,200);assert.equal(await sessions.get('test-cookie'),undefined);
    const countStates=async()=>Number((await env.DB.prepare("SELECT COUNT(*) AS total FROM auth_state WHERE namespace='oauth'").first()).total);
    const before=await countStates();let allowed=0,denied=0,activeState;
    for(let i=0;i<22;i++){
      const attempt=await get('/api/auth/login?returnTo=/workbench&random='+i,{redirect:'manual',headers:{'CF-Connecting-IP':'192.0.2.10',Cookie:'idoly_session=changed-'+i}});
      if(attempt.status===302){allowed++;activeState=new URL(attempt.headers.get('Location')).searchParams.get('state');}
      else{assert.equal(attempt.status,429);assert.equal(attempt.headers.get('Retry-After'),'60');assert.equal(attempt.headers.get('Cache-Control'),'no-store');assert.equal(attempt.headers.has('Set-Cookie'),false);denied++;}
    }
    assert.ok(allowed>0);assert.ok(denied>0);assert.equal(await countStates()-before,allowed);
    const callbackAfterLimit=await get('/api/auth/callback?state='+activeState,{headers:{'CF-Connecting-IP':'192.0.2.10',Cookie:'campus_oauth='+activeState}});
    assert.equal(callbackAfterLimit.status,400);assert.equal(await sessionStore(env.DB,secret,'oauth').get(activeState),undefined);
    const otherClient=await get('/api/auth/login',{redirect:'manual',headers:{'CF-Connecting-IP':'192.0.2.11'}});
    assert.equal(otherClient.status,302,'separate client IP has its own login quota');
    const media='media/'+'e'.repeat(64)+'/cached.flac';
    await env.RESOURCES.put('idoly-v1/'+media,'0123456789');
    assert.equal(await(await get('/'+media)).text(),'0123456789');
    // Delete only this local test object to distinguish a real cache hit from R2.
    await env.RESOURCES.delete('idoly-v1/'+media);
    assert.equal(await(await get('/'+media+'?reload=1')).text(),'0123456789');
    const cachedRange=await get('/'+media,{headers:{Range:'bytes=2-5'}});
    assert.equal(cachedRange.status,206);assert.equal(await cachedRange.text(),'2345');
    const coldMedia='media/'+'f'.repeat(64)+'/cold.flac';
    await env.RESOURCES.put('idoly-v1/'+coldMedia,'abcdefghij');
    const firstRange=await get('/'+coldMedia,{headers:{Range:'bytes=2-5'}});
    assert.equal(firstRange.status,206);assert.equal(await firstRange.text(),'cdef');
    await env.RESOURCES.delete('idoly-v1/'+coldMedia);
    assert.equal(await(await get('/'+coldMedia+'?again=1')).text(),'abcdefghij','the first range request caches the complete object');
    const laterRange=await get('/'+coldMedia,{headers:{Range:'bytes=-3'}});
    assert.equal(laterRange.status,206);assert.equal(await laterRange.text(),'hij');
    const {gzipSync} = await import('node:zlib');
    const binary = 'media/'+'b'.repeat(64)+'/replay.json.gz';
    const model = '{"meshes":[{"vert":42}]}';
    await env.RESOURCES.put('idoly-v1/'+binary,gzipSync(model),{httpMetadata:{contentEncoding:'gzip',contentType:'application/json'}});
    for (const suffix of ['', '?cache=1']) {
      const texture = await get('/'+binary+suffix, {headers:{'Accept-Encoding':'gzip'}});
      assert.equal(texture.status,200);
      assert.match(texture.headers.get('Content-Type'), /^application\/json/);
      assert.equal(await texture.text(),model,'precompressed geometry must decode exactly once');
      if (!suffix) await env.RESOURCES.delete('idoly-v1/'+binary);
    }
    const bank = 'media/'+'f'.repeat(64)+'/voice.bin';
    await env.RESOURCES.put('idoly-v1/'+bank,'abcdefghij');
    assert.equal(await(await get('/'+bank,{headers:{Range:'bytes=1-3'}})).text(),'bcd');
    await env.RESOURCES.delete('idoly-v1/'+bank);
    assert.equal(await(await get('/'+bank,{headers:{Range:'bytes=5-7'}})).text(),'fgh');
  } finally {await harness.close();}
});


test('Worker task quotas isolate IPs and keep the same user quota across sessions and IPs',async()=>{
  const secret='task-rate-test-secret-'.repeat(4), origin='http://127.0.0.1:8788';
  const harness=createTestHarness({workers:[{configPath:'wrangler.jsonc',secrets:{SESSION_SECRET:secret}}]});
  try {
    await harness.listen();
    const env=await harness.getWorker().getEnv();
    await env.DB.exec((await readFile(new URL('./migrations/0001_sessions.sql',import.meta.url),'utf8')).replace(/\n/g,' '));
    const post=(ip,headers={},query='')=>harness.fetch(origin+'/api/github/task'+query,{method:'POST',
      headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':ip,...headers},body:'{}'});
    for(let i=0;i<10;i++)assert.equal((await post('192.0.2.30')).status,401);
    const ipDenied=await post('192.0.2.30',{Cookie:'idoly_session=unrelated'},'?nonce=changed');
    assert.equal(ipDenied.status,429);assert.equal(ipDenied.headers.get('Retry-After'),'60');
    assert.equal(ipDenied.headers.get('Cache-Control'),'no-store');
    assert.equal((await post('192.0.2.31')).status,401,'another IP has a separate quota');

    // Consume the real local binding quota without making any GitHub requests.
    for(let i=0;i<3;i++)assert.equal((await env.TASK_USER_RATE_LIMITER.limit({key:'idoly:task:user:rate-tester'})).success,true);
    const sessions=sessionStore(env.DB,secret,'session');
    for(const [sid,login] of [['first-session','Rate-Tester'],['second-session','rate-tester']]) {
      await sessions.set(sid,{token:'test-token',user:{login},csrf:'test-csrf',expires:Date.now()+60000});
    }
    for(const [ip,sid] of [['192.0.2.32','first-session'],['192.0.2.33','second-session']]) {
      const denied=await post(ip,{Cookie:'idoly_session='+sid,'X-CSRF-Token':'test-csrf'});
      assert.equal(denied.status,429,'re-login, username casing and IP changes do not reset the user quota');
      assert.equal(denied.headers.get('Retry-After'),'60');
      assert.equal(denied.headers.get('Cache-Control'),'no-store');
    }
    assert.equal((await env.TASK_USER_RATE_LIMITER.limit({key:'idoly:task:user:another-user'})).success,true);
    assert.equal((await harness.fetch(origin+'/api/health')).status,200);
  } finally {await harness.close();}
});

test('content-addressed release maps serve CSV, TXT and catalog; older releases still work',()=>fixture(async bucket=>{
  const data=resources({RESOURCES:bucket,CAMPUS_R2_PREFIX:'mapped'});
  const csv='text/'+'a'.repeat(64)+'/demo.csv', txt='text/'+'b'.repeat(64)+'/demo.txt', catalog='text/'+'c'.repeat(64)+'/manifest.json';
  await bucket.put('mapped/'+csv,'name,text\n咲季,你好');
  await bucket.put('mapped/'+txt,'original script');
  await bucket.put('mapped/'+catalog,'{"base_path":"/catalog/releases/new/builds/x"}');
  await bucket.put('mapped/releases/new/file-map.json',JSON.stringify({schema_version:1,files:{'story/CSV/demo.csv':csv,'adv/demo.txt':txt,'web/catalog/manifest.json':catalog,'story/CSV/legacy.csv':'releases/old/story/CSV/demo.csv','story/CSV/bad.csv':'../secret'}}));
  await bucket.put('mapped/current.json',JSON.stringify({release:'new',versions:{revision:62,versions:[]}}));
  const roots=await data.sourceRoots();
  assert.equal(await data.readFile(roots.story,'CSV/demo.csv'),'name,text\n咲季,你好');
  assert.equal(await data.readFile(roots.adv,'demo.txt'),'original script');
  const res=await data.route(new Request('https://site.test/catalog/manifest.json'));
  assert.equal(res.status,200);assert.equal((await res.json()).base_path,'/catalog/releases/new/builds/x');
  await assert.rejects(()=>data.readFile(roots.story,'CSV/absent.csv'),{status:404});
  await assert.rejects(()=>data.readFile(roots.story,'CSV/bad.csv'),{status:503});
  await bucket.put('mapped/releases/old/story/CSV/demo.csv','legacy');
  await bucket.put('mapped/releases/old/web/catalog/manifest.json','{"base_path":"/catalog/releases/old"}');
  assert.equal(await data.readFile('releases/old/story','CSV/demo.csv'),'legacy');
  assert.equal(await data.readFile(roots.story,'CSV/legacy.csv'),'legacy');
}));

test('Idoly snapshot routes preserve MIME, ranges, HEAD, pointer switches and missing resources',()=>fixture(async bucket=>{
  const data=resources({RESOURCES:bucket,IDOLY_R2_PREFIX:'idoly'});
  const req=(path,opts)=>new Request('https://site.test'+path,opts);
  const media='media/'+'d'.repeat(64)+'/voice.wav';
  const files={};
  for(const path of ['web/data/roster.json','web/data/catalog.json','web/data/directory.json','web/data/updates.json','web/data/media/400001.json','web/data/messages.json','web/data/messages/message-card-ai-05-idol-00.json','web/catalog/manifest.json']){
    files[path]='releases/first/'+path;await bucket.put('idoly/'+files[path],'{"ok":true}');
  }
  files['media/voice/voice.wav']=media;files['media/video/card.mp4']='media/'+'e'.repeat(64)+'/card.mp4';
  files['media/image/card.webp']='media/'+'f'.repeat(64)+'/card.webp';files['web/images/characters/test.png']='media/'+'a'.repeat(64)+'/test.png';
  for(const target of [media,files['media/video/card.mp4'],files['media/image/card.webp'],files['web/images/characters/test.png']])await bucket.put('idoly/'+target,'0123456789');
  await bucket.put('idoly/releases/first/file-map.json',JSON.stringify({schema_version:1,files}));
  await bucket.put('idoly/current.json',JSON.stringify({schema_version:1,release:'first'}));
  for(const path of ['/data/roster.json','/data/catalog.json','/data/directory.json','/data/updates.json','/data/media/400001.json','/data/messages.json','/data/messages/message-card-ai-05-idol-00.json','/catalog/releases/first/manifest.json'])assert.equal((await data.route(req(path))).status,200);
  for(const [path,type] of [['/api/media/voice/voice.wav','audio/wav'],['/api/media/video/card.mp4','video/mp4'],['/api/media/image/card.webp','image/webp'],['/images/characters/test.png','image/png']]){
    const full=await data.route(req(path));assert.equal(full.headers.get('Content-Type'),type);assert.equal(full.headers.get('Cache-Control'),'no-store');
    const etag=full.headers.get('ETag');assert.equal(await full.text(),'0123456789');
    for(const [range,body] of [['bytes=2-5','2345'],['bytes=-3','789'],['bytes=7-','789'],['bytes=0-99','0123456789']]){
      const res=await data.route(req(path,{headers:{Range:range}}));assert.equal(res.status,206);assert.equal(await res.text(),body);
    }
    for(const range of ['bytes=-0','bytes=30-','bytes=5-2','bytes=0-1,3-4','bytes=-','bytes=9007199254740992-'])assert.equal((await data.route(req(path,{headers:{Range:range}}))).status,416);
    const head=await data.route(req(path,{method:'HEAD',headers:{Range:'bytes=2-5'}}));assert.equal(head.status,206);assert.equal(head.headers.get('Content-Length'),'4');assert.equal(await head.text(),'');
    assert.equal((await data.route(req(path,{headers:{Range:'bytes=2-5','If-Range':'"stale"'}}))).status,200);
    assert.equal((await data.route(req(path,{headers:{'If-None-Match':etag}}))).status,304);
    assert.equal((await data.route(req(path,{method:'POST'}))).status,405);
  }
  for(const path of ['/api/media/image/missing.webp','/api/media/other/a','/images/missing.png','/data/missing.json'])await assert.rejects(()=>data.route(req(path)),{status:404});
  await assert.rejects(()=>data.route(req('/api/media/image/a%2F..%2Fb')),{status:400});
  await assert.rejects(()=>data.route(req('/data/%FF')),{status:400});
  assert.match((await data.route(req('/'+media))).headers.get('Cache-Control'),/immutable/);
  await bucket.put('idoly/releases/second/web/data/catalog.json','{"new":true}');
  await bucket.put('idoly/current.json',JSON.stringify({schema_version:1,release:'second'}));
  assert.deepEqual(await (await data.route(req('/data/catalog.json'))).json(),{new:true});
  assert.deepEqual(await (await data.route(req('/catalog/releases/first/manifest.json'))).json(),{ok:true});
  const pinned=await data.route(req('/data/catalog.json?release=first'));
  assert.deepEqual(await pinned.json(),{ok:true});assert.equal(pinned.headers.get('X-Idoly-Release'),'first');assert.match(pinned.headers.get('Cache-Control'),/immutable/);
  const pinnedAudio=await data.route(req('/api/media/voice/voice.wav?release=first',{headers:{Range:'bytes=-3'}}));
  assert.equal(await pinnedAudio.text(),'789');assert.equal(pinnedAudio.headers.get('X-Idoly-Release'),'first');
  await assert.rejects(()=>data.route(req('/data/catalog.json?release=missing')),{status:404});
  await assert.rejects(()=>data.route(req('/data/catalog.json?release=../bad')),{status:400});
}));

test('message history, speaker avatars and phone artwork stay pinned after a release switch',()=>fixture(async bucket=>{
  const data=resources({RESOURCES:bucket,IDOLY_R2_PREFIX:'messages'});
  const req=(path,opts)=>new Request('https://site.test'+path,opts);
  const phone='img_chr_full_ai_idol-00__phone_rgba_v1.webp';
  const index={contacts:[{threads:[{url:'/data/messages/message-card-ai-05-idol-00.json'}]}],
    speakers:[{avatar:'/api/media/image/speaker.webp'}],uiImages:{'phone.png':'/images/message-ui/phone.png'}};
  const history={phones:[{backgroundUrl:'/api/media/image/'+phone,cues:[{startMs:0,endMs:1000,text:'原文'}]}]};
  const payloads={
    'web/data/messages.json':JSON.stringify(index),
    'web/data/messages/message-card-ai-05-idol-00.json':JSON.stringify(history),
    'web/data/media/demo.json':JSON.stringify({speakerAvatars:[{row_id:'1',url:'/api/media/image/speaker.webp'}]}),
    ['media/image/'+phone]:'phone-image',
    'media/image/speaker.webp':'speaker-image',
    'web/images/message-ui/phone.png':'phone-ui',
  };
  const files={};
  for(const [logical,body] of Object.entries(payloads)){
    const media=logical.startsWith('media/')||logical.startsWith('web/images/');
    const target=(media?'media/':'text/')+createHash('sha256').update(body).digest('hex')+'/'+logical.split('/').at(-1);
    files[logical]=target;await bucket.put('messages/'+target,body);
  }
  await bucket.put('messages/releases/first/file-map.json',JSON.stringify({schema_version:1,files}));
  await bucket.put('messages/current.json',JSON.stringify({release:'first'}));
  assert.deepEqual(await(await data.route(req('/data/messages.json'))).json(),index);
  await bucket.put('messages/releases/second/web/data/messages.json','{"contacts":[]}');
  await bucket.put('messages/current.json',JSON.stringify({release:'second'}));
  assert.deepEqual(await(await data.route(req('/data/messages.json'))).json(),{contacts:[]});
  for(const [logical,body] of Object.entries(payloads)){
    const path=logical.startsWith('web/')?'/'+logical.slice(4):'/api/'+logical;
    const response=await data.route(req(path+'?release=first'));
    assert.equal(await response.text(),body);assert.equal(response.headers.get('X-Idoly-Release'),'first');
    assert.match(response.headers.get('Cache-Control'),/immutable/);
    const head=await data.route(req(path+'?release=first',{method:'HEAD'}));
    assert.equal(head.status,200);assert.equal(await head.text(),'');
    assert.equal(Number(head.headers.get('Content-Length')),Buffer.byteLength(body));
    assert.equal((await data.route(req(path+'?release=first',{method:'POST'}))).status,405);
  }
  for(const path of ['/data/messages/missing.json','/data/messages/nested/thread.json','/data/media-plan.json']){
    await assert.rejects(()=>data.route(req(path+'?release=first')),{status:404});
  }
}));

test('download endpoint exposes only the latest five Idoly archives and streams byte ranges',()=>fixture(async bucket=>{
 const data=resources({RESOURCES:bucket,IDOLY_R2_PREFIX:'downloads'});
 const versions=Array.from({length:6},(_,i)=>({revision:100-i,from_revision:99-i,filename:`idoly-resources-r${100-i}-abcdef123456.tar.gz`,bytes:10,sha256:'a'.repeat(64),created_at:'2026-10-01T00:00:00Z'}));
 await bucket.put('downloads/current.json',JSON.stringify({release:'r100',versions:{revision:100,versions}}));
 for(const version of versions)await bucket.put('downloads/downloads/'+version.filename,'0123456789',{httpMetadata:{contentType:'application/x-tar'}});
 const req=(path,init)=>new Request('https://site.test'+path,init);
 const listed=await (await data.route(req('/api/resources/versions'))).json();assert.equal(listed.versions.length,5);assert.equal(listed.versions[0].revision,100);
 for(const version of versions.slice(0,5)){
  const response=await data.route(req('/api/resources/download/'+version.filename,{headers:{Range:'bytes=3-6'}}));
  assert.equal(response.status,206);assert.equal(await response.text(),'3456');assert.equal(response.headers.get('Content-Type'),'application/gzip');assert.match(response.headers.get('Content-Disposition'),/attachment/);
 }
 await assert.rejects(()=>data.route(req('/api/resources/download/'+versions[5].filename)),{status:404});
}));

test('sharded maps hash UTF-8 paths, lazily cache a bounded working set and preserve flat entries',()=>fixture(async bucket=>{
 const reads=new Map();
 const observed={get:async(key,...rest)=>{reads.set(key,(reads.get(key)||0)+1);return bucket.get(key,...rest)},head:key=>bucket.head(key)};
 const data=resources({RESOURCES:observed,IDOLY_R2_PREFIX:'sharded'});
 const shards={}, paths=[];
 for(let i=0;paths.length<20;i++){
  const logical=`story/章节_${i}.csv`, shard=createHash('sha256').update(logical,'utf8').digest('hex').slice(0,2);
  if(shards[shard])continue;
  const shardKey=`releases/s1/maps/${shard}.json`, target='text/'+createHash('sha256').update(logical).digest('hex')+'/chapter.csv';
  shards[shard]=shardKey;paths.push({logical,shardKey});
  await bucket.put('sharded/'+target,logical);
  await bucket.put('sharded/'+shardKey,JSON.stringify({files:{[logical]:target}}));
 }
 await bucket.put('sharded/releases/s1/story/flat.csv','legacy-flat');
 await bucket.put('sharded/releases/s1/file-map.json',JSON.stringify({schema_version:1,files:{'story/flat.csv':'releases/s1/story/flat.csv'},shards}));
 const read=path=>data.readFile('releases/s1/story',path.logical.slice(6));
 assert.equal(await read(paths[0]),paths[0].logical);assert.equal(await read(paths[0]),paths[0].logical);
 assert.equal(reads.get('sharded/'+paths[0].shardKey),1);
 assert.equal([...reads.keys()].filter(key=>key.includes('/maps/')).length,1);
 assert.equal(await data.readFile('releases/s1/story','flat.csv'),'legacy-flat');
 for(const path of paths.slice(1))assert.equal(await read(path),path.logical);
 assert.equal(await read(paths[0]),paths[0].logical);
 assert.equal(reads.get('sharded/'+paths[0].shardKey),2,'oldest shard is evicted after 16 shard entries');
 assert.equal(reads.get('sharded/releases/s1/file-map.json'),1);
 await assert.rejects(()=>data.readFile('releases/s1/story','absent.csv'),{status:404});
 const missing='story/missing.csv', tag=createHash('sha256').update(missing).digest('hex').slice(0,2);
 await bucket.put('sharded/releases/s2/file-map.json',JSON.stringify({schema_version:1,files:{},shards:{[tag]:`releases/s2/maps/${tag}.json`}}));
 await assert.rejects(()=>data.readFile('releases/s2/story','missing.csv'),{status:503});
 await bucket.put(`sharded/releases/s2/maps/${tag}.json`,JSON.stringify({files:{[missing]:'releases/s1/story/flat.csv'}}));
 assert.equal(await data.readFile('releases/s2/story','missing.csv'),'legacy-flat','a missing shard is not cached');
 await bucket.put('sharded/releases/unsafe/file-map.json',JSON.stringify({schema_version:1,files:{},shards:{[tag]:'releases/s1/maps/'+tag+'.json'}}));
 await assert.rejects(()=>data.readFile('releases/unsafe/story','missing.csv'),{status:503});
}));

test('oversized root and shard maps are rejected before JSON is read',async()=>{
 let texts=0;
 const tooLarge=size=>({size,text:async()=>{texts++;return '{}'}});
 let bucket={get:async()=>tooLarge(8*1024*1024+1)};
 await assert.rejects(()=>resources({RESOURCES:bucket}).readFile('releases/r1/story','a.csv'),{status:503});
 assert.equal(texts,0);
 const logical='story/a.csv',tag=createHash('sha256').update(logical).digest('hex').slice(0,2);
 const root=JSON.stringify({schema_version:1,files:{},shards:{[tag]:`releases/r1/maps/${tag}.json`}});
 bucket={get:async key=>key.endsWith('/file-map.json')?{size:root.length,body:new Response(root).body,httpEtag:'"root"',writeHttpMetadata:()=>{}}:tooLarge(2*1024*1024+1)};
 await assert.rejects(()=>resources({RESOURCES:bucket}).readFile('releases/r1/story','a.csv'),{status:503});assert.equal(texts,0);
});

test('FLAC streams directly with ranges and HEAD; retired WAV aliases are ignored',()=>fixture(async bucket=>{
 const data=resources({RESOURCES:{head:key=>bucket.head(key),get:(key,...args)=>{
  assert.ok(!key.includes('/voice-flac/'),'Worker must not read retired migration aliases');
  return bucket.get(key,...args);
 }},IDOLY_R2_PREFIX:'flactest'}),old='media/'+'a'.repeat(64)+'/voice.wav',replacement='media/'+'b'.repeat(64)+'/voice.flac';
 await bucket.put('flactest/current.json',JSON.stringify({release:'new'}));
 await bucket.put('flactest/releases/old/file-map.json',JSON.stringify({schema_version:1,files:{'media/voice/voice.wav':old}}));
 await bucket.put('flactest/releases/new/file-map.json',JSON.stringify({schema_version:1,files:{'media/voice/voice.flac':replacement}}));
 await bucket.put('flactest/'+replacement,'fLaC0123456789');
 const req=(path,opts)=>new Request('https://site.test'+path,opts);
 const versions=await (await data.route(req('/api/resources/versions'))).json();
 assert.ok(!('voice_flac_aliases' in versions));assert.equal(versions.release,'new');
 await bucket.put('flactest/voice-flac/aa.json',JSON.stringify({files:{[old]:replacement}}));
 await assert.rejects(()=>data.route(req('/api/media/voice/voice.wav?release=old')),{status:404});
 await assert.rejects(()=>data.route(req('/'+old)),{status:404});
 let response=await data.route(req('/api/media/voice/voice.flac?release=new'));
 assert.equal(response.headers.get('Content-Type'),'audio/flac');assert.equal(response.headers.get('X-Idoly-Release'),'new');assert.equal(await response.text(),'fLaC0123456789');
 response=await data.route(req('/'+replacement,{headers:{Range:'bytes=0-3'}}));assert.equal(response.status,206);assert.equal(await response.text(),'fLaC');
 response=await data.route(req('/api/media/voice/voice.flac',{method:'HEAD'}));assert.equal(response.status,200);assert.equal(response.headers.get('Content-Type'),'audio/flac');
 assert.equal(await response.text(),'');assert.equal(response.headers.get('Content-Length'),'14');
}));

test('music catalog, jacket and FLAC use the same pinned release with ranges',()=>fixture(async bucket=>{
 const data=resources({RESOURCES:bucket,IDOLY_R2_PREFIX:'music'});
 const req=(path,init)=>new Request('https://site.test'+path,init);
 await bucket.put('music/current.json',JSON.stringify({release:'old'}));
 await assert.rejects(()=>data.route(req('/data/music.json')),{status:404});
 const audio='media/'+ 'a'.repeat(64)+'/sud_music_short_hsm-001.flac';
 const cover='media/'+ 'b'.repeat(64)+'/img_music_jacket_hsm-001.webp';
 const catalog='text/'+ 'c'.repeat(64)+'/music.json';
 await bucket.put('music/'+audio,'fLaC0123456789');await bucket.put('music/'+cover,'RIFF0123WEBP');
 await bucket.put('music/'+catalog,JSON.stringify({tracks:[{id:'hsm-001',audio:'/api/media/voice/sud_music_short_hsm-001.flac',cover:'/api/media/image/img_music_jacket_hsm-001.webp'}]}));
 await bucket.put('music/releases/new/file-map.json',JSON.stringify({schema_version:1,files:{'web/data/music.json':catalog,'media/voice/sud_music_short_hsm-001.flac':audio,'media/image/img_music_jacket_hsm-001.webp':cover}}));
 await bucket.put('music/current.json',JSON.stringify({release:'new'}));
 const index=await data.route(req('/data/music.json'));assert.equal(index.headers.get('X-Idoly-Release'),'new');assert.equal((await index.json()).tracks.length,1);
 await bucket.put('music/current.json',JSON.stringify({release:'future'}));
 const voice=await data.route(req('/api/media/voice/sud_music_short_hsm-001.flac?release=new',{headers:{Range:'bytes=0-3'}}));
 assert.equal(voice.status,206);assert.equal(voice.headers.get('Content-Type'),'audio/flac');assert.equal(await voice.text(),'fLaC');
 const jacket=await data.route(req('/api/media/image/img_music_jacket_hsm-001.webp?release=new'));assert.equal(jacket.status,200);assert.equal(jacket.headers.get('Content-Type'),'image/webp');
}));

test('MP3 and AAC dialogue support pinned releases, ranges and HEAD',()=>fixture(async bucket=>{
 const data=resources({RESOURCES:bucket,IDOLY_R2_PREFIX:'encoding'});
 await bucket.put('encoding/current.json',JSON.stringify({release:'future'}));
 for(const [ext,mime] of [['mp3','audio/mpeg'],['m4a','audio/mp4']]){
  const target='media/'+'c'.repeat(64)+'/voice.'+ext;
  await bucket.put('encoding/'+target,'0123456789');
  await bucket.put(`encoding/releases/${ext}/file-map.json`,JSON.stringify({schema_version:1,files:{['media/voice/voice.'+ext]:target}}));
  const url=`https://site.test/api/media/voice/voice.${ext}?release=${ext}`;
  let response=await data.route(new Request(url,{headers:{Range:'bytes=2-5'}}));
  assert.equal(response.status,206);assert.equal(await response.text(),'2345');
  assert.equal(response.headers.get('Content-Type'),mime);assert.equal(response.headers.get('X-Idoly-Release'),ext);
  response=await data.route(new Request(url,{method:'HEAD'}));
  assert.equal(response.status,200);assert.equal(response.headers.get('Content-Type'),mime);assert.equal(response.headers.get('Content-Length'),'10');assert.equal(await response.text(),'');
 }
}));
