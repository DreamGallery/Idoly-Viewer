import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

test('browser pins nested media and later data/source requests while preserving local and external URLs',async t=>{
 const result=await build({entryPoints:['src/shared/resource-snapshot.ts'],bundle:true,platform:'node',format:'esm',write:false});
 const client=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
 assert.equal(client.resourceUrl('/data/catalog.json'),'/data/catalog.json');
 assert.equal(client.resourceCatalogBase(),'/catalog');
 const seen=[];
 t.mock.method(globalThis,'fetch',async url=>{
  seen.push(String(url));
  return Response.json({image:'/images/a.png',voices:[{url:'/api/media/voice/a.wav'}],remote:'https://example.com/a.png'},{headers:{'X-Idoly-Release':String(url).includes('release=first')?'first':seen.length===1?'first':'second'}});
 });
 const first=await client.resourceJson('/data/catalog.json');
 assert.equal(first.image,'/images/a.png?release=first');assert.equal(first.voices[0].url,'/api/media/voice/a.wav?release=first');assert.equal(first.remote,'https://example.com/a.png');
 const direct='https://media.example.test/idoly-v1/media/'+'a'.repeat(64)+'/voice.flac';
 assert.deepEqual(client.snapshotJson({audio:direct,video:'/media/'+'b'.repeat(64)+'/card.mp4'}),{audio:direct,video:'/media/'+'b'.repeat(64)+'/card.mp4'});
 const filterImages={'/images/characters/chibi/szk.png':'/media/'+'c'.repeat(64)+'/szk.png','/images/groups/character_group_1.png':'https://media.example.test/idoly-v1/media/'+'d'.repeat(64)+'/character_group_1.png'};
 assert.deepEqual(client.snapshotJson({filterImages}),{filterImages},'filter artwork keeps content-addressed URLs while the index follows its snapshot');
 assert.equal(client.resourceCatalogBase(),'/catalog/releases/first');
 assert.equal(client.resourceUrl('/api/source/demo'),'/api/source/demo?release=first');assert.equal(client.resourceUrl('/api/github/read'),'/api/github/read');
 assert.equal(client.resourceUrl('/api/original/demo'),'/api/original/demo?release=first');
 assert.equal(client.resourceUrl('/api/script/demo?work=1'),'/api/script/demo?work=1');
 assert.equal(client.resourceUrl('/api/script/demo?work=1&release=old'),'/api/script/demo?work=1');
 await client.resourceJson('/data/directory.json?schema=v2');
 assert.equal(seen.at(-1),'/data/directory.json?schema=v2&release=first');
 client.acceptResourceSnapshot(new Response(null,{headers:{'X-Idoly-Release':'second'}}));
 assert.equal(client.resourceUrl(direct),direct,'an existing index keeps its exact content-hash URL across publication');
 assert.equal(client.resourceUrl('/api/script/demo'),'/api/script/demo?release=first');
 // A bootstrap response from another generation is retried against the pinned one.
 let calls=0;
 t.mock.method(globalThis,'fetch',async url=>{calls++;return Response.json({url:String(url)},{headers:{'X-Idoly-Release':calls===1?'second':'first'}})});
 const retried=await client.resourceJson('/data/catalog.json');assert.equal(calls,2);assert.equal(retried.url,'/data/catalog.json?release=first');
});

test('only a complete replay index for the pinned generation enables production players', async t => {
  const {outputFiles} = await build({
    stdin: {
      contents: "export * from './src/shared/replay-assets'; export * from './src/shared/resource-snapshot';",
      resolveDir: process.cwd(),
    },
    bundle: true, platform: 'node', format: 'esm', write: false,
  });
  const load = id => import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64') + '#' + id);
  let manifest = {};
  let release = 'r1';
  t.mock.method(globalThis, 'fetch', async () => Response.json(manifest, {headers: {'X-Idoly-Release': release}}));
  const legacy = await load(1);
  await legacy.resourceJson('/data/roster.json');
  assert.equal(legacy.replayBase, '');
  const current = await load(2);
  manifest = {replay: {schema: 1, url: 'https://other.example.test/'}};
  await current.resourceJson('/data/directory.json');
  assert.equal(current.replayBase, '');
  await current.resourceJson('/data/catalog.json?schema=test');
  assert.equal(current.replayAsset('Build/Replay.loader.js'), '/catalog/releases/r1/replay/Build/Replay.loader.js');
  await legacy.resourceJson('/data/catalog.json');
  assert.equal(legacy.replayBase, '');
  release = 'r2';
  await assert.rejects(() => current.resourceJson('/data/roster.json'), /版本/);
  assert.equal(current.replayBase, '/catalog/releases/r1/replay/');
  release = '../bad';
  const invalid = await load(3);
  await invalid.resourceJson('/data/roster.json');
  assert.equal(invalid.replayBase, '');

  const text = [{id:'demo', body:'A story'}];
  const doc = {text, icons: ['/images/demo.png', 'https://example.org/other.png']};
  const pinned = current.snapshotJson(doc);
  assert.equal(pinned.text, text);
  assert.equal(pinned.icons[0], '/images/demo.png?release=r1');
  assert.equal(doc.icons[0], '/images/demo.png');
});

test('release media lookup stays lazy and ignores attempts to rewrite the executable origin', async t => {
  const {outputFiles} = await build({entryPoints:['src/shared/replay-assets.ts'], bundle:true, platform:'node', format:'esm', write:false});
  const client = await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
  const site = '/catalog/releases/new/replay/', media = 'https://assets.example.test/site/media/';
  const digest = '3'.repeat(64);
  client.configureReplay('new', {replay:{schema:1}});
  let calls = 0;
  t.mock.method(globalThis,'fetch', async url => {
    if (url === site + 'movies/index.json') return Response.json({});
    assert.equal(url, site + 'files.json');
    calls++;
    return Response.json({schema:1,media,files:{
      'models/texture.ktx':digest, 'mv/sample/screen.mp4':digest, 'Build/Replay.loader.js':digest, 'bad.ktx':'../test',
    }});
  });
  await client.readReplay('movies/index.json');
  assert.equal(calls, 0);
  await Promise.all([client.prepareReplayAssets(), client.prepareReplayAssets()]);
  assert.equal(calls, 1);
  assert.equal(client.replayAsset('models/texture.ktx'), media + digest + '/replay.ktx.gz');
  assert.equal(client.replayAsset('mv/sample/screen.mp4'), media + digest + '/replay.mp4');
  assert.equal(client.replayAsset('Build/Replay.loader.js'), site+'Build/Replay.loader.js');
  assert.throws(() => client.replayAsset('bad.ktx'));
});
