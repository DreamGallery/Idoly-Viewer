import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStorySearchIndex, filterStories } from './story-search';
import { defaultCardFilters } from './card-filters';
import { withFilmEpisodes } from '../replay/episode-directory';
import type { MovieLibrary } from '../replay/movies';
import type { Catalog, Story } from '../shared/idoly-types';
import type { Directory } from './StoryDirectory';
import { storyDirectoryPath, storyListing, storyParts, storySections } from './story-presentation';
import { directoryLabel, mediaDisplayLabel, storyDisplayTitle } from './story-labels';
import { storyKind } from '../workbench/upstream/document-filter';

const story = (id: string, category: string, extra: Partial<Story> = {}): Story => ({
  id, category, path: category+'/'+id+'.csv', title: id, originalTitle: id, characters: ['ai','yu'],
  lines: 2, aiLines: 0, humanLines: 0, masterId: id, references: [], sourceHash: '', sourceFileHash: '', ...extra,
});

function fixture() {
  const stories = [story('adv_card_ai_01_01','card',{title:'きらめく夜',originalTitle:'きらめく夜',translatedTitle:'星空',translationStatus:'human'}),
    story('adv_card_yu_02_01','card',{translationStatus:'completed'}),
    story('adv_userhbd_01_ai','hbd'), story('adv_love_2501_01','love'),
    story('adv_main_01_01_00','main',{references:[{label:'Tokyo',table:'StoryPart',episode:0}]}),
    story('missing','card')];
  const catalog: Catalog = { stories, groups: [], provenance: {revision:'1',sourceCommit:'',translationCommit:'',validationWarnings:0,translationMismatches:0},
    characters: ['ai','yu'].map(id => ({id,name:id,originalName:id,enName:id,group:id+'-group',color:'',image:''})) };
  const node = (id: string, parent: string | null = null): Directory['nodes'][string] => ({id,label:id,parent,children:[],stories:[],count:0,images:[]});
  const directory: Directory = {roots:[],nodes:{chapter:node('Chapter One','main'),main:node('主线')},stories:{}};
  for (const item of stories) directory.stories[item.id] = {group:'chapter',images:[],voiceLines:0,indexVisible:item.id!=='missing'};
  directory.nodes.card = {...node('card'),translatedLabel:'闪耀卡面',cardTraits:{attribute:'vocal',role:'scorer',hasSp:true,hasEvolution:true}};
  directory.stories[stories[0].id].group = 'card';
  return buildStorySearchIndex(catalog,directory);
}
const filters = {category:'card',character:'',group:'all',status:'all',query:'',cardFilters:defaultCardFilters};
const ids = (stories: {id:string}[]) => stories.map(story => story.id);

test('outings follow the verified idol and are searchable by place, actor and file', () => {
  const id='adv_event_excursion_ktn_01_03';
  const story: Story = {
    id, path:'event/excursion/ktn/01/'+id+'.csv', category:'bond', title:'長瀬琴乃 · プール',
    originalTitle:id, translatedTitle:'泳池', characters:['ktn'], lines:2, aiLines:2, humanLines:0,
    activity:{kind:'excursion', label:'プール', episode:3, placeId:'ex-pool'},
    masterId:null, references:[], sourceHash:'', sourceFileHash:'',
  };
  const catalog: Catalog = {
    stories:[story], groups:[], characters:[
      {id:'ktn',name:'長瀬琴乃',originalName:'長瀬琴乃',enName:'Kotono',group:'moon',color:'',image:''},
    ],provenance:{revision:'1',sourceCommit:'',translationCommit:'',validationWarnings:0,translationMismatches:0},
  };
  const node=(id:string, label:string, parent:string|null, children:string[]=[]) =>
    ({id,label,parent,children,stories:[] as string[],count:1,images:[]});
  const group='bond:excursion:ktn';
  const directory:Directory = {
    roots:['bond'], stories:{[id]:{group,indexVisible:true,images:[],voiceLines:2}},
    nodes:{bond:node('bond','羁绊剧情',null,['bond:ktn','bond:excursion']),
      'bond:excursion':node('bond:excursion','外出剧情','bond',[group]),
      [group]:{...node(group,'長瀬琴乃','bond:excursion'),stories:[id]}},
  };
  const index=buildStorySearchIndex(catalog,directory);
  for (const query of ['外出','プール','泳池','Kotono',id]) {
    assert.deepEqual(ids(filterStories(index,{...filters,category:'bond',character:'ktn',group:'moon',query})),[id]);
  }
  assert.deepEqual(filterStories(index,{...filters,category:'event'}),[]);
  assert.equal(storyKind(id),'bond');
  assert.equal(storyDisplayTitle(story),'長瀬琴乃 · プール');
  assert.equal(storyDirectoryPath('bond','','all','excursion'),'/stories?category=bond&view=excursion');
  const sections=storySections('bond',directory.nodes,{bond:14,'bond:excursion':5});
  assert.equal(directoryLabel(directory.nodes.bond, new Map(), 'zh-CN'), '交流剧情');
  assert.equal(mediaDisplayLabel('羁绊剧情', '旧索引'), '交流剧情');
  assert.deepEqual(sections.map(s => s.label), ['交流','外出']);
  assert.deepEqual(sections.map(s=>[s.count,s.roots]),[[9,['bond:ktn']],[5,[group]]]);
  directory.nodes['bond:ktn'] = node('bond:ktn','長瀬琴乃','bond');
  assert.equal(storyListing(directory,'bond',[story],null,true).current.id,'excursion');
  assert.equal(storyListing(directory,'bond',[story],null,false).current.id,'normal');
  assert.equal(storyListing(directory,'bond',[],'excursion',true).current.id,'excursion');
});

test('the toolbar follows the search results even with a different section in the URL', () => {
  const regular = 'adv_event_3010_01';
  const surprise = 'adv_event_cmn_ktn_03_01';
  const node = (id: string, stories: string[], children: string[] = []) => ({
    id, label:id, parent:null, children, stories, count:stories.length, images:[],
  });
  const directory: Directory = {roots:['event'], stories:{}, nodes:{
    event:node('event',[],['event:normal','event:surprise']),
    'event:normal':node('event:normal',[],['normal']),
    'event:surprise':node('event:surprise',[],['ktn']),
    normal:node('normal',[regular]), ktn:node('ktn',[surprise]),
  }};
  const filtered = (id: string, requested: string | null) => storyListing(directory,'event',[{id} as Story],requested,true);
  for (const requested of [null,'normal','love','surprise']) {
    assert.equal(filtered(surprise,requested).current.id,'surprise');
    assert.equal(filtered(surprise,requested).canSortByTime,false);
    assert.equal(filtered(regular,requested).current.id,'normal');
    assert.equal(filtered(regular,requested).canSortByTime,true);
  }
});

test('camp surprises have a separate event tab and old indexes keep their original tabs', () => {
  const nodes:Directory['nodes']={};
  assert.deepEqual(storySections('bond',nodes,{}),[]);
  assert.deepEqual(storySections('event',nodes,{}).map(s=>s.id),['normal','love']);
  nodes['event:surprise']={id:'event:surprise',parent:'event',label:'合宿惊喜',children:['event:surprise:ktn'],count:3,images:[],stories:[]};
  const views=storySections('event',nodes,{'event:normal':42,'event:love':9,'event:surprise':1});
  assert.deepEqual(views.map(s=>[s.id,s.count]),[['normal',42],['love',9],['surprise',1]]);
  assert.equal(storyKind('adv_event_cmn_ktn_03_01'),'event');
  assert.equal(storyKind('adv_event_excursion_ktn_99_99'),'event');
});

test('only assigned films from the same release enter the episode order and search', () => {
  const group = (id:string, parent:string|null, children:string[], stories:string[] = []) =>
    ({ id, parent, children, stories, count:2, label:id, images:[] });
  const directory: Directory = {
    revision:7, roots:['event'], nodes:{
      event:group('event',null,['event:normal']),
      'event:normal':group('event:normal','event',['anniversary']),
      anniversary:group('anniversary','event:normal',[],['a','b']),
    },
    stories:Object.fromEntries(['a','b'].map(id=>[id,{group:'anniversary',images:[],voiceLines:1,indexVisible:true}])),
  };
  const film = (id:string, member='anniversary') => ({id, title:id, group:member, script:'', episode:2});
  const library: MovieLibrary = {
    revision:7, videos:{}, sounds:{}, groupOrder:['special','anniversary'],
    episodes:[film('dream'), film('unassigned'), film('a'), film('solo','special')],
    groups:[
      {id:'anniversary', label:'anniversary', stories:['a','dream','dream','b'], sortTime:null},
      {id:'special', label:'Festival', stories:['solo'], sortTime:null},
    ],
  };
  assert.equal(withFilmEpisodes(directory,{...library,revision:8}), directory);
  const merged = withFilmEpisodes(directory,library);
  assert.deepEqual(merged.nodes['event:normal'].children, ['special','anniversary']);
  assert.deepEqual(merged.nodes.anniversary.stories, ['a','dream','b']);
  assert.deepEqual(directory.nodes.anniversary.stories, ['a','b']);
  assert.equal(merged.nodes.event.count,4);
  assert.equal(merged.nodes.special.count,1);
  const scripts = [
    story('a', 'event'),
    story('b', 'event', {references: [{table: 'EventStory', label: 'third', episode: 3}]}),
  ];
  const rows = storyParts(merged, 'anniversary', storyListing(merged, 'event', [...scripts, ...merged.episodes!], null, false).stories);
  assert.deepEqual(rows[0].entries.map(entry => [entry.story.id, entry.number]), [['a',1],['dream',2],['b',3]]);
  const catalog: Catalog = {stories:[], characters:[], groups:[], provenance:{
    revision:'7',sourceCommit:'',translationCommit:'',validationWarnings:0,translationMismatches:0,
  }};
  const index = buildStorySearchIndex(catalog,merged);
  const event = {...filters,category:'event'};
  assert.deepEqual(ids(filterStories(index,event)), ['dream','solo']);
  assert.deepEqual(ids(filterStories(index,{...event,query:'festival'})), ['solo']);
  assert.deepEqual(filterStories(index,{...event,status:'empty'}), []);
});

test('chapter selection keeps result order, stable numbers and extras in the same event', () => {
  const group = (id: string, stories: string[], children: string[] = []) =>
    ({id, label:id, parent:null, children, stories, count:stories.length, images:[]});
  const directory: Directory = {
    roots:['event'], nodes:{
      event: group('event', ['a','b'], ['event:other','opening']),
      opening: group('opening', ['intro']),
      'event:other': group('event:other', ['bonus']),
    },
    stories:Object.fromEntries(['intro','a','b','bonus'].map(id=>[id,{group:'event',images:[],voiceLines:1,indexVisible:true}])),
  };
  const parts = (ids: string[]) => storyParts(directory, 'event', new Map(ids.map(id =>
    [id, story(id, 'event', {references:[{table:'EventStory',label:id,episode:5}]})]
  )));
  assert.deepEqual(parts(['b','intro','bonus']).map(part => [part.id,part.entries[0].number]),
    [['opening',1],['event',2],['event:other',1]]);
  assert.deepEqual(parts(['b']).map(part => part.entries[0].number), [2]);
  assert.deepEqual(parts([]), []);
});

test('visible stories retain catalog order; special events share the event category', () => {
  const index = fixture();
  assert.deepEqual(ids(filterStories(index,filters)), ['adv_card_ai_01_01','adv_card_yu_02_01']);
  assert.deepEqual(ids(filterStories(index,{...filters,category:'event'})), ['adv_love_2501_01']);
  assert.deepEqual(filterStories(index,{...filters,category:'unavailable'}), []);
  assert.equal(buildStorySearchIndex(null,null).size,0);
});
test('character-owned categories filter by owner; other categories filter by cast', () => {
  const index = fixture();
  assert.deepEqual(ids(filterStories(index,{...filters,character:'yu'})), ['adv_card_yu_02_01']);
  assert.deepEqual(ids(filterStories(index,{...filters,group:'ai-group'})), ['adv_card_ai_01_01']);
  assert.deepEqual(ids(filterStories(index,{...filters,category:'hbd',character:'ai'})), ['adv_userhbd_01_ai']);
  assert.deepEqual(ids(filterStories(index,{...filters,category:'main',character:'yu',group:'ai-group'})), ['adv_main_01_01_00']);
});
test('search includes ancestor labels and references and combines with card/status filters', () => {
  const index = fixture();
  assert.equal(filterStories(index,{...filters,category:'main',query:'chapter one 主线'}).length,1);
  assert.equal(filterStories(index,{...filters,category:'main',query:'TOKYO'}).length,1);
  for (const title of ['闪耀卡面', 'きらめく夜']) assert.deepEqual(ids(filterStories(index,{...filters,query:title})), ['adv_card_ai_01_01']);
  const selected = {...filters,query:'星空',status:'human',cardFilters:{...defaultCardFilters,spOnly:true,special:'evolution' as const}};
  assert.deepEqual(ids(filterStories(index,selected)), ['adv_card_ai_01_01']);
  assert.deepEqual(filterStories(index,{...selected,status:'completed'}), []);
  assert.deepEqual(filterStories(index,{...selected,cardFilters:{...selected.cardFilters,attribute:'dance'}}), []);
});

test('supplements stay in their existing love and birthday groups without renumbering or duplicate counts', () => {
  const group = (id:string, parent:string|null, children:string[], stories:string[] = []) =>
    ({id, label:id, parent, children, stories, count:1, images:[]});
  const birthday = 'hbd:mna:hbd:04';
  const directory: Directory = {
    revision:7, roots:['event','hbd'], nodes:{
      event:group('event',null,['event:love']),
      'event:love':group('event:love','event',['route']),
      route:group('route','event:love',[],['first']),
      hbd:group('hbd',null,['hbd:mna']),
      'hbd:mna':group('hbd:mna','hbd',[birthday]),
      [birthday]:group(birthday,'hbd:mna',[],['original']),
    },
    stories:Object.fromEntries(['first','original'].map((id,i)=>
      [id,{group:i?birthday:'route',images:[],voiceLines:1,indexVisible:true}])),
  };
  const film = (id:string, group:string) => ({id,title:id,group,script:''});
  const library: MovieLibrary = {
    revision:7,videos:{},sounds:{},episodes:[film('op','route'),film('ed','route'),film('gift',birthday),film('lost','missing')],
    groups:[
      {id:'route',label:'route',parent:'event:love',stories:['op','first','ed'],sortTime:null},
      {id:birthday,label:'birthday',parent:'hbd:mna',stories:['original','gift'],sortTime:null},
      {id:'missing',label:'missing',parent:'event:love',stories:['lost'],sortTime:null},
    ],
  };
  const merged=withFilmEpisodes(directory,library);
  assert.deepEqual(withFilmEpisodes(merged,library),merged);
  assert.equal(merged.nodes.event.count,3);
  assert.equal(merged.nodes.hbd.count,2);
  assert.deepEqual(merged.nodes.route.stories,['op','first','ed']);
  assert.equal(merged.nodes.missing,undefined);
  const catalog: Catalog = {stories:[], characters:[], groups:[], provenance:{
    revision:'7',sourceCommit:'',translationCommit:'',validationWarnings:0,translationMismatches:0,
  }};
  const index=buildStorySearchIndex(catalog,merged);
  assert.deepEqual(ids(filterStories(index,{...filters,category:'hbd',character:'mna'})),['gift']);
  assert.deepEqual(ids(filterStories(index,{...filters,category:'event'})),['op','ed']);
});
