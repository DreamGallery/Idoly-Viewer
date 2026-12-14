import { t, useLocale } from '../i18n';
import { characterNames, directoryLabel, storyDisplayTitle } from './story-labels';
import type { Film } from '../replay/movies';
import type { DirectoryStory } from './story-search';
import { lazy, memo, Suspense, useEffect, useMemo, useState } from 'react';
import { ChevronRight, BookOpen, Film as FilmIcon, Play } from 'lucide-react';
import { storyTranslationStatus, translationStatusLabels } from './translation-status';
import CardPreview, { type CardVideo } from '../shared/CardPreview';
import type { CardTraits } from './card-filters';
import type { Catalog } from '../shared/idoly-types';
import { isTextOnlyStoryGroup } from './story-presentation';
import InlineReveal from '../motion/InlineReveal';
import ListPagination from '../shared/ListPagination';

export type SortOrder = 'default' | 'newest' | 'oldest';
export type MediaImage = { url: string; label: string; asset?: string; aspect_ratio?: number; frame_url?: string };
type DirectoryNode = { id: string; label: string; translatedLabel?: string; parent: string | null; children: string[]; stories: string[]; count: number; sortTime?: number | null; cardTraits?: CardTraits; images: MediaImage[]; videos?: CardVideo[]; portraitCover?: boolean; communicationCover?: MediaImage };
export type Directory = { episodes?: Film[]; revision?: number; roots: string[]; nodes: Record<string, DirectoryNode>; stories: Record<string, {group:string;images:MediaImage[];voiceLines:number;indexVisible:boolean}> };
const cardPageSize = 24;
const FilmEpisode = lazy(() => import('../replay/FilmEpisode'));

function StoryDirectory({ data, directory, filtered, category, openStory, searchKey, owner, sortOrder }: { data: Catalog; directory: Directory; filtered: DirectoryStory[]; category: string; openStory: (id:string)=>void; searchKey: string; owner?: string; sortOrder: SortOrder }) {
 const locale=useLocale();
 const [expanded,setExpanded]=useState<Set<string>>(new Set());
 const [eventType,setEventType]=useState('normal');
 const [film,setFilm]=useState<Film>();
 const [page,setPage]=useState(1);
 const canSortByTime=category==='card'||category==='event';
 useEffect(()=>{setExpanded(new Set(searchKey?Object.keys(directory.nodes):[]))},[category,searchKey,directory]);
 const stories=useMemo(()=>new Map(filtered.map(s=>[s.id,s])),[filtered]);
 const names=useMemo(()=>characterNames(data.characters),[data.characters]);
 const filmGroups=useMemo(()=>new Set(directory.episodes?.map(film=>film.group)),[directory.episodes]);
 // Rebuilding translated search labels can produce a new array of the same stories.
 const cardResultIds=useMemo(()=>category==='card'?[...stories.keys()].join('\n'):'',[category,stories]);
 useEffect(()=>setPage(1),[category,owner,sortOrder,searchKey,cardResultIds,directory]);
 const counts=useMemo(()=>{
  const result:Record<string,number>={};
  const visit=(id:string):number=>{const n=directory.nodes[id];return result[id]=n.stories.filter(s=>stories.has(s)).length+n.children.reduce((sum,k)=>sum+visit(k),0)};
  if(directory.nodes[category])visit(category);
  return result;
 },[directory,category,stories]);
 const toggle=(id:string)=>setExpanded(previous=>{const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next});
 let roots=category==='event'?directory.nodes['event:'+eventType]?.children||[]:directory.nodes[category]?.children||[];
 if(category==='card')roots=owner?directory.nodes['card:'+owner]?.children||[]:roots.flatMap(id=>directory.nodes[id].children);
 if(owner&&category==='hbd')roots=directory.nodes['hbd:'+owner]?.children||[];
 roots=roots.filter(id=>counts[id]);
 if(canSortByTime&&sortOrder!=='default')roots.sort((a,b)=>{
  const left=directory.nodes[a].sortTime,right=directory.nodes[b].sortTime;
  if(left==null)return right==null?0:1;
  if(right==null)return -1;
  return sortOrder==='newest'?right-left:left-right;
 });
 const pages=category==='card'?Math.max(1,Math.ceil(roots.length/cardPageSize)):1;
 const currentPage=Math.min(page,pages);
 const visibleRoots=category==='card'?roots.slice((currentPage-1)*cardPageSize,currentPage*cardPageSize):roots;
 function renderNode(id:string,depth=0):React.ReactNode {
  const n=directory.nodes[id];if(!counts[id])return null;
  const isOpen=expanded.has(id);
  const hasEpisodes=filmGroups.has(id);
  const entries=hasEpisodes?n.stories.filter(sid=>directory.stories[sid]):n.stories;
  const label=directoryLabel(n,names,locale);
  const heading=directory.nodes[category==='card'&&n.parent?n.parent:category];
  const showCover=depth===0&&!isTextOnlyStoryGroup(id);
  const contact=showCover && category==='bond' ? n.communicationCover : undefined;
  return <section key={id} className={`directory-group depth-${Math.min(depth,2)} ${isOpen?'is-expanded':''}`} data-contact={contact ? '' : undefined}>
   {showCover&&!contact&&n.images.length>0&&<CardPreview images={n.images} videos={n.videos} title={label} sourceTitle={n.label} compact portrait={n.portraitCover} zoomable={!['main','group','event','bond'].includes(category)}/>}
   {showCover&&category==='event'&&n.images.length===0&&<div className="event-cover-placeholder" aria-hidden="true"><BookOpen size={36} strokeWidth={1.25}/></div>}
   <div className="directory-group-heading">
    <button className="directory-toggle" aria-expanded={isOpen} aria-controls={'group-'+id} onClick={()=>toggle(id)}>
     {contact&&<img className="directory-contact-avatar" src={contact.url} alt="" width={256} height={256} loading="lazy"/>}
     <span className="directory-chevron"><ChevronRight size={18} aria-hidden="true"/></span>
     <span className="directory-group-label">{depth===0&&<span className="directory-kicker">{heading&&directoryLabel(heading,names,locale)}</span>}<strong>{label}</strong></span>
    </button>
   </div>
   <InlineReveal id={'group-'+id} open={isOpen}>
    {() => <div className="directory-group-body">
    {n.children.filter(k=>!k.endsWith(':other')).map(k=>renderNode(k,depth+1))}
    {n.stories.filter(sid=>stories.has(sid)).map((sid,index)=>{
     const s=stories.get(sid)!;
     if('script' in s) return <button className="directory-story" key={sid} onClick={()=>setFilm(s)}>
      <span className="directory-story-number">{s.episode==null?<FilmIcon size={16} aria-hidden="true"/>:String(s.episode).padStart(2,'0')}</span>
      <span className="directory-story-title"><strong lang="ja">{s.title}</strong><small>{s.id}</small></span>
      <span className="directory-story-meta"><span className="directory-play"><Play size={15} aria-hidden="true"/>{t('播放')}</span></span>
     </button>;
     const isPlayerBirthday=/^adv_userhbd_\d+_[a-z]+$/.test(sid);
     const translationStatus=storyTranslationStatus(s);
     const episode=category==='main'?s.references.find(ref=>ref.table==='StoryPart')?.episode:
      hasEpisodes?s.references.find(ref=>['ExtraStory','EventStory','LoveStoryEpisode'].includes(ref.table))?.episode:undefined;
     const intro=n.parent==='event:love'&&s.category==='event';
     return <button className="directory-story" key={sid} onClick={()=>openStory(sid)}>
      {!isPlayerBirthday&&<span className="directory-story-number">{intro?<FilmIcon size={16} aria-hidden="true"/>:String(episode??(hasEpisodes?entries.indexOf(sid)+1:index+1)).padStart(2,'0')}</span>}
      <span className="directory-story-title"><strong>{storyDisplayTitle(s)}</strong>{!isPlayerBirthday&&<small>{s.id}</small>}</span>
      <span className="directory-story-meta"><span className={'status-tag '+translationStatus}>{t(translationStatusLabels[translationStatus])}</span><BookOpen size={16}/></span>
     </button>
    })}
    {n.children.filter(k=>k.endsWith(':other')).map(k=>renderNode(k,depth+1))}
    </div>}
   </InlineReveal>
  </section>;
 }
 return <section className={`story-directory ${['main','group'].includes(category)?'story-directory-compact':''}`} data-category={category} aria-label={t('分组剧情目录')}>
  {category==='event'&&<div className="directory-tools">
   <div className="event-switch" role="group" aria-label={t('活动剧情类型')}><button aria-pressed={eventType==='normal'} onClick={()=>setEventType('normal')}>{t('通常')} <small>{counts['event:normal']||0}</small></button><button aria-pressed={eventType==='love'} onClick={()=>setEventType('love')}>{t('特殊')} <small>{counts['event:love']||0}</small></button>
   </div>
  </div>}
  <div className="directory-card-grid">{visibleRoots.map(id=>renderNode(id))}</div>
  {!roots.length&&<div className="empty" role="status">{t('此分类下没有匹配的剧情')}</div>}
  {film&&(category==='event'||category==='hbd')&&<Suspense fallback={null}><FilmEpisode film={film} close={()=>setFilm(undefined)}/></Suspense>}
  {category==='card'&&<ListPagination page={currentPage} pages={pages} label={t('卡牌剧情分页')} onChange={next=>{setPage(next);window.scrollTo({top:0,left:0,behavior:'instant'})}}/>}
 </section>;
}

export default memo(StoryDirectory);
