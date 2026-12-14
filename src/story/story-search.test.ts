import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStorySearchIndex, filterStories } from './story-search';
import { defaultCardFilters } from './card-filters';
import { withFilmEpisodes } from '../replay/episode-directory';
import type { MovieLibrary } from '../replay/movies';
import type { Catalog, Story } from '../shared/idoly-types';
import type { Directory } from './StoryDirectory';

function fixture() {
  const story = (id: string, category: string, extra: Partial<Story> = {}): Story => ({
    id, category, path: category+'/'+id+'.csv', title: id, originalTitle: id, characters: ['ai','yu'],
    lines: 2, aiLines: 0, humanLines: 0, masterId: id, references: [], sourceHash: '', sourceFileHash: '', ...extra,
  });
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
  const catalog: Catalog = {stories:[], characters:[], groups:[], provenance:{
    revision:'7',sourceCommit:'',translationCommit:'',validationWarnings:0,translationMismatches:0,
  }};
  const index = buildStorySearchIndex(catalog,merged);
  const event = {...filters,category:'event'};
  assert.deepEqual(ids(filterStories(index,event)), ['dream','solo']);
  assert.deepEqual(ids(filterStories(index,{...event,query:'festival'})), ['solo']);
  assert.deepEqual(filterStories(index,{...event,status:'empty'}), []);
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
