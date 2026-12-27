import { t, useLocale } from './i18n';
import SettingsEntry from './layout/SiteSettings';
import { readSettings, saveSettings, SiteContext, type SiteSettings } from './shared/site-settings';
import { storyDisplayTitle } from './story/story-labels';
import { storyDirectoryPath, storyListing } from './story/story-presentation';
import { replayBase } from './shared/replay-assets';

import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import SearchField from './shared/SearchField';
import { Users, Library, History, ChevronLeft, ChevronDown, SlidersHorizontal, ArrowDownUp } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CatalogContext } from './shared/catalog';

import { useViewerData } from './shared/use-viewer-data';
import type { SortOrder } from './story/StoryDirectory';
import { buildStorySearchIndex, filterStories } from './story/story-search';
import { defaultCardFilters, type CardFilters } from './story/card-filters';
import CharacterFilter from './story/CharacterFilter';
import ResourceVersions from './layout/ResourceVersions';
import ThemeSwitch from './layout/ThemeSwitch';
import SiteInfo from './layout/SiteInfo';
import PageLoading from './motion/PageLoading';
import PageTransition, { PageLink } from './motion/PageTransition';
import { getPageMotion, hasPageTransition, subscribePageMotion, transitionPage } from './motion/page-motion';
const pages = {
 roster: () => import('./roster/CharacterRoster'),
 directory: () => import('./story/StoryDirectory'),
 tasks: () => import('./workbench/Workbench').then(module => ({ default: module.WorkbenchPage })),
 chapter: () => import('./story/StoryChapter'),
 updates: () => import('./updates/TextUpdates'),
 mv: () => import('./mv/MusicVideo'),
 hometalk: () => import('./hometalk/HomeTalk'),
 message: () => import('./message/MessagePage'),
};
const CharacterRoster = lazy(pages.roster);
const StoryDirectory = lazy(pages.directory);
const WorkbenchPage = lazy(pages.tasks);
const StoryChapter = lazy(pages.chapter);
const TextUpdates = lazy(pages.updates);
const MusicPlayer = lazy(() => import('./music/MusicPlayer'));
const MusicVideo = lazy(pages.mv);
const HomeTalk = lazy(pages.hometalk);
const MessagePage = lazy(pages.message);
const sortOptions = [['default','默认排序'],['newest','从新到旧'],['oldest','从旧到新']] as const;
const statusOptions = [['all','全部翻译状态'],['empty','待翻译'],['human','待校对'],['completed','已完成']] as const;
const categories: Record<string,string> = {main:'主线剧情',group:'组合剧情',card:'卡牌剧情',event:'活动剧情',bond:'交流剧情',hbd:'生日剧情'};
const additionalCategories: Record<string,string> = {message:'MESSAGE',hometalk:'HOMETALK'};
const directoryCategories = new Set([...Object.keys(categories), 'hometalk']);
function chapterId(path: string) {
 if(!path.startsWith('/chapter/'))return '';
 try { return decodeURIComponent(path.slice(9)); }
 catch { return ''; }
}
export default function App(){
 const locale=useLocale();
 const navigate=useNavigate(),route=useLocation();
 const [menuOpen,setMenuOpen]=useState(false);
 const [leavingItem,setLeavingItem]=useState('');
 const pendingMenuAction=useRef<{button:HTMLButtonElement;select:()=>void}|null>(null);
 const [site,setSite] = useState(readSettings);
 const [storiesMenuOpen,setStoriesMenuOpen]=useState(true);
 const menuButton=useRef<HTMLButtonElement>(null);
 // The header stays interactive. Keep the obscured page out of keyboard and screen-reader navigation.
 const pageRef=useCallback((element:HTMLElement|null)=>{if(element)element.inert=menuOpen},[menuOpen]);
 const toggleMenu=()=>{setLeavingItem('');setMenuOpen(value=>!value)};
 const closeMenu=useCallback(()=>{setMenuOpen(false);menuButton.current?.focus()},[]);
 const menuAction=(id:string,select:()=>void)=>({
  'data-leaving':leavingItem===id||undefined,
  onClick:({currentTarget}:MouseEvent<HTMLButtonElement>)=>{
   if(document.documentElement.dataset.pointerInput==='touch' && !matchMedia('(prefers-reduced-motion: reduce)').matches){
    if(leavingItem===id)return;
    pendingMenuAction.current={button:currentTarget,select};
    setLeavingItem(id);
   }else{
    closeMenu();
    select();
   }
  },
 });
 useLayoutEffect(()=>{
  const pending=pendingMenuAction.current;
  if(!menuOpen||!leavingItem||!pending)return;
  pendingMenuAction.current=null;
  // The label and dash share a transition. Paint their final position before covering the menu.
  const transitions=pending.button.querySelector('span')?.getAnimations()
   .filter(animation=>'transitionProperty' in animation && animation.transitionProperty==='transform')??[];
  let cancelled=false;
  let unsubscribe:(()=>void)|undefined;
  void Promise.allSettled(transitions.map(animation=>animation.finished)).then(()=>{
   if(cancelled)return;
   requestAnimationFrame(()=>{
    if(cancelled)return;
    if(!hasPageTransition())pending.select();
    // Let the curtain hide the drawer and header before either changes.
    if(getPageMotion()?.phase==='covering'){
     unsubscribe=subscribePageMotion(()=>{
      if(getPageMotion()?.phase!=='covering')closeMenu();
     });
    }else closeMenu();
   });
  });
  return ()=>{cancelled=true;unsubscribe?.()};
 },[leavingItem,menuOpen,closeMenu]);
 useEffect(()=>{
  if(!menuOpen)return;
  const escape=(event:KeyboardEvent)=>{
    if(event.key!=='Escape'||event.defaultPrevented||event.isComposing)return;
    setMenuOpen(false);
    menuButton.current?.focus();
  };
  document.addEventListener('keydown',escape);
  return ()=>document.removeEventListener('keydown',escape);
 },[menuOpen]);
 useEffect(()=>setMenuOpen(false),[route.pathname]);
 const [cardFilters,setCardFilters]=useState<CardFilters>(defaultCardFilters);
 const [sortOrder,setSortOrder]=useState<SortOrder>('default');
 const home=route.pathname==='/' || (!site.threeD && route.pathname==='/mv');
 const playback=Boolean(replayBase)&&site.threeD;
 const mv=playback&&route.pathname==='/mv';
 function applySettings(next: SiteSettings) {
  const update = () => {
   saveSettings(next);
   setSite(next);
   if(!next.threeD) {
    if(modelPreview) {
      const params=new URLSearchParams(route.search);
      params.delete('view');
      navigate({pathname:'/',search:params.toString()},{replace:true});
    } else if(inDirectory && category==='hometalk') navigate('/stories',{replace:true});
    else if(mv) navigate('/',{replace:true});
   }
  };
  if(next.threeD !== site.threeD) transitionPage(update,mv && !next.threeD ? '/' : route.pathname);
  else update();
 }
 const modelPreview=playback && home && new URLSearchParams(route.search).get('view')==='model';
 const [query,setQuery]=useState(''),[status,setStatus]=useState('all');
 const [lastStorySearch,setLastStorySearch]=useState('');
 const inDirectory=route.pathname==='/stories';
 const storyParams=new URLSearchParams(inDirectory?route.search:lastStorySearch);
 const requestedCategory=storyParams.get('category') || 'main';
 const {data,directory,roster,homeData,error}=useViewerData(home,inDirectory&&requestedCategory==='group');
 const blocked3D=!site.threeD || (!!data && !replayBase);
 const requestedSection=storyParams.get('view');
 const catalogCategory=directoryCategories.has(requestedCategory)&&(playback||requestedCategory!=='hometalk')?requestedCategory:'main';
 const category=route.pathname==='/message'?'message':catalogCategory;
 const panelPage=route.pathname==='/message'||(playback&&inDirectory&&category==='hometalk');
 const compactTopbar=panelPage||mv;
 const requestedGroup=storyParams.get('group'), requestedCharacter=storyParams.get('character');
 const group=category==='card'&&requestedGroup&&data?.groups.some(g=>g.id===requestedGroup)?requestedGroup:'all';
 const owner=category==='card'?data?.characters.find(c=>c.id===requestedCharacter&&(group==='all'||c.group===group)):undefined;
 const character=owner?.id || '';
 const previousPath=useRef(route.pathname);
 useEffect(()=>{
  if(!blocked3D) return;
  if(route.pathname==='/mv') navigate('/',{replace:true});
  else if(inDirectory && requestedCategory==='hometalk') navigate('/stories',{replace:true});
  else if(home && route.search) {
    const params = new URLSearchParams(route.search);
    if(params.get('view')==='model') {
      params.delete('view');
      navigate({pathname:'/',search:params.toString()},{replace:true});
    }
  }
 },[blocked3D,route.pathname,route.search,home,inDirectory,requestedCategory,navigate]);
 useLayoutEffect(()=>{
  if(inDirectory){
   const search=new URLSearchParams(route.search);
   if(search.get('category')==='event'&&search.get('view')==='movies'){
    search.delete('view');
    navigate({pathname:route.pathname,search:search.toString()},{replace:true,preventScrollReset:true,state:route.state});
    return;
   }
   setLastStorySearch(route.search);
   if(previousPath.current==='/'&&route.state?.fromCharacterRoster){
    setQuery('');setStatus('all');setCardFilters(defaultCardFilters);
   }
  }
  previousPath.current=route.pathname;
 },[inDirectory,route.pathname,route.search,route.state,navigate]);
 useLayoutEffect(()=>{window.scrollTo({top:0,left:0,behavior:'instant'})},[route.pathname,category,modelPreview]);
 const sortIndex=sortOptions.findIndex(([value])=>value===sortOrder);
 const statusIndex=statusOptions.findIndex(([value])=>value===status);
 const selected=chapterId(route.pathname);
 const view=mv?'mv':home?'roster':route.pathname==='/workbench'?'tasks':route.pathname==='/updates'?'updates':'catalog';
 const setView=(v:string)=>{
  const path=v==='roster'?'/':v==='tasks'?'/workbench':v==='updates'?'/updates':'/stories';
  if (v === 'catalog' && selected && route.state?.fromStoryDirectory) {
   transitionPage(() => navigate(-1), path);
   return;
  }
  if(modelPreview&&v==='roster'){
   const params=new URLSearchParams(route.search);
   params.delete('view');
   if(!roster?.characters.some(character=>character.id===params.get('idol')))params.delete('idol');
   navigate({pathname:'/',search:params.toString()},{replace:true});
   return;
  }
  const activity = !lastStorySearch && selectedStory?.activity;
  const target = path !== '/stories' ? path : activity
    ? storyDirectoryPath(selectedStory.category, '', 'all', activity.kind) : path + lastStorySearch;
  if(path!==route.pathname||hasPageTransition())transitionPage(()=>navigate(target),path);
 };
 const chooseCategory=(key:string)=>{
  const path=key==='message'?'/message':'/stories';
  if(key!==category||route.pathname!==path||hasPageTransition())transitionPage(()=>navigate(key==='message'?path:storyDirectoryPath(key)),path);
 };
 const searchIndex=useMemo(()=>buildStorySearchIndex(data,directory,locale),[data,directory,locale]);
 const searchKey=useDeferredValue(query.trim());
 const filtered=useMemo(()=>filterStories(searchIndex,{category,character,group,status,query:searchKey,cardFilters}),[searchIndex,category,character,group,status,searchKey,cardFilters]);
 const listing=useMemo(()=>directory && view==='catalog' && !selected
   ? storyListing(directory, category, filtered, requestedSection, !!searchKey)
   : null,[directory,view,selected,category,filtered,requestedSection,searchKey]);
 useEffect(()=>setCardFilters(defaultCardFilters),[category]);
 const filteredCardCount=useMemo(()=>category==='card'&&directory?new Set(filtered.map(story=>directory.stories[story.id]?.group).filter(Boolean)).size:0,[directory,category,filtered]);
 const open=useCallback((id:string)=>{
  const path='/chapter/'+encodeURIComponent(id);
  transitionPage(()=>navigate(path, { state: { fromStoryDirectory: true } }),path);
 },[navigate]);
 const chooseGroup=(id:string)=>navigate(storyDirectoryPath('card','',id),{replace:true,preventScrollReset:true});
 const chooseCharacter=(id:string)=>navigate(storyDirectoryPath('card',id,group),{replace:true,preventScrollReset:true});
 const selectedStory=selected ? data?.stories.find(story=>story.id===selected) : undefined;
 const ready=Boolean((home?homeData:data)||error);
 // Start the requested page's code and CSS in parallel with the catalog.
 useEffect(()=>{
  if(ready)return;
  let page: keyof typeof pages | undefined;
  if(view!=='catalog')page=view;
  else if(route.pathname.startsWith('/chapter/'))page='chapter';
  else if(route.pathname==='/message')page='message';
  else if(site.threeD&&route.pathname==='/mv')page='mv';
  else if(site.threeD&&inDirectory&&requestedCategory==='hometalk')page='hometalk';
  else if(inDirectory)page='directory';
  if(page)void pages[page]().catch(()=>{ /* React.lazy handles failed imports when mounting. */ });
 },[inDirectory,ready,requestedCategory,route.pathname,site.threeD,view]);
 return <SiteContext.Provider value={site}><CatalogContext.Provider value={data}><PageTransition pathname={route.pathname} pageKey={`${route.pathname}:${view==='catalog'?category:''}`}>{ready?<><header className={`topbar ${compactTopbar?'compact-topbar':''}`}>
 <div className="header-left"><button ref={menuButton} className="menu-toggle" aria-label={t(menuOpen?'收起主菜单':'展开主菜单')} aria-expanded={menuOpen} aria-controls="story-menu" onClick={toggleMenu}><span className="menu-bars" aria-hidden="true"><span/><span/><span/></span><span lang="en">{menuOpen?'CLOSE':'MENU'}</span></button><div className="brand-block"><PageLink className="brand" to="/" aria-label={t('IDOLY PRIDE 首页')} onClick={()=>setMenuOpen(false)}><svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="110" height="14" viewBox="0 0 110 14">
                <path fillRule="evenodd" fill="currentColor" d="M92.4,0.2h-1.2v2.5h1.2c2.4,0,4.2,1.8,4.2,4.2c0,2.4-1.8,4.3-4.2,4.3h-1.2v2.5h1.2c3.7,0,6.6-3,6.6-6.8C99,3.2,96.1,0.2,92.4,0.2z M23.4,0c-3.8,0-6.8,3.1-6.8,7c0,3.9,3,7,6.8,7s6.8-3.1,6.8-7C30.2,3.1,27.1,0,23.4,0z M23.4,11.5C21,11.5,19,9.5,19,7c0-2.5,1.9-4.5,4.3-4.5c2.4,0,4.3,2,4.3,4.5C27.7,9.5,25.8,11.5,23.4,11.5z M84.9,13.8h2.5V0.2h-2.5V13.8zM0,13.8h2.5V0.2H0V13.8z M102.5,13.8h7.5v-2.5h-7.5V13.8z M102.5,8.3h7.5V5.7h-7.5V8.3z M102.5,0.2v2.5h7.5V0.2H102.5z M81.3,4c0-2.1-1.7-3.8-3.7-3.8h-6.8v2.5h6.8c0.7,0,1.2,0.6,1.2,1.3c0,0.7-0.6,1.3-1.2,1.3H73l5.5,8.5h3l-3.9-5.9C79.7,7.8,81.3,6.1,81.3,4zM64,0.2h-4.7v2.5H64c0.7,0,1.3,0.6,1.3,1.3c0,0.7-0.6,1.3-1.3,1.3h-4.7v8.5h2.5V7.8H64c2.1,0,3.8-1.7,3.8-3.8C67.8,1.9,66.1,0.2,64,0.2z M7.5,0.2H6.3v2.5h1.2c2.4,0,4.2,1.8,4.2,4.2c0,2.4-1.8,4.3-4.2,4.3H6.3v2.5h1.2c3.7,0,6.6-3,6.6-6.8C14.2,3.2,11.3,0.2,7.5,0.2z M70.8,13.8h2.5V7.8h-2.5V13.8z M46.5,5l-3.1-4.8h-3l4.9,7.5v6.1h2.5V7.7l4.9-7.5h-3L46.5,5z M36.1,0.2h-2.5v13.6h7.2v-2.5h-4.7V0.2z"></path>
              </svg></PageLink><ResourceVersions revision={roster?.revision??directory?.revision??data?.provenance.revision}/></div></div>
 <nav aria-label={t('主导航')}><button aria-current={view==='catalog'?'page':undefined} className={view==='catalog'?'active':''} onClick={()=>setView('catalog')}><Library size={17}/><span>{t('剧情档案')}</span></button><button aria-current={view==='updates'?'page':undefined} className={view==='updates'?'active':''} onClick={()=>setView('updates')}><History size={17}/><span>{t('文本更新')}</span></button><button aria-current={view==='tasks'?'page':undefined} className={view==='tasks'?'active':''} onClick={()=>setView('tasks')}><Users size={17}/><span>{t('翻译协作')}</span></button></nav><ThemeSwitch compactMobile={compactTopbar}/></header>
 <aside id="story-menu" className={`story-menu ${menuOpen?'is-open':''}`} aria-label={t('主菜单')} aria-hidden={!menuOpen}><nav className="story-menu-list" aria-label={t('网站栏目')}>
  <button type="button" tabIndex={menuOpen?0:-1} aria-current={home?'true':undefined} {...menuAction('roster',()=>setView('roster'))}><span lang="en">CHARACTER</span></button>
  <div className="story-menu-section" data-open={storiesMenuOpen}>
   <button className="story-menu-parent" tabIndex={menuOpen?0:-1} aria-expanded={storiesMenuOpen} aria-controls="story-menu-categories" onClick={()=>{setLeavingItem('');setStoriesMenuOpen(value=>!value)}}><span lang="en">STORY</span><ChevronDown size={19} aria-hidden="true"/></button>
   <div id="story-menu-categories" className="story-menu-reveal" aria-hidden={!storiesMenuOpen}>
    <div className="story-menu-children">{Object.entries(categories).map(([key,label])=><button key={key} tabIndex={menuOpen&&storiesMenuOpen?0:-1} aria-current={category===key&&view==='catalog'?'true':undefined} {...menuAction(key,()=>chooseCategory(key))}><span>{t(label)}</span><small>{data?(searchIndex.get(key)?.length||0).toLocaleString(locale):roster?.storyCounts?.[key]?.toLocaleString(locale)??'—'}</small></button>)}</div>
   </div>
  </div>
  {Object.entries(additionalCategories).filter(([key])=>playback||key!=='hometalk').map(([key,label])=><button key={key} tabIndex={menuOpen?0:-1} aria-current={category===key&&view==='catalog'&&!selected?'true':undefined} {...menuAction(key,()=>chooseCategory(key))}><span lang="en">{label}</span></button>)}
  {playback&&<button type="button" tabIndex={menuOpen?0:-1} aria-current={mv?'true':undefined} {...menuAction('mv',()=>{if(!mv)transitionPage(()=>navigate('/mv'),'/mv')})}><span lang="en">LIVE</span></button>}
 </nav><SettingsEntry menuOpen={menuOpen} closeMenu={closeMenu} apply={applySettings} available={!!replayBase}/></aside>
 <button type="button" className={`menu-backdrop ${menuOpen?'is-open':''}`} aria-label={t('关闭主菜单')} aria-hidden={!menuOpen} tabIndex={-1} onClick={closeMenu}/>

 <Suspense fallback={<PageLoading/>}>{route.pathname.startsWith('/chapter/')&&data?<main ref={pageRef} className="editor-shell"><button className="back-link" onClick={()=>setView('catalog')}><ChevronLeft size={16}/><span>{t('剧情档案')}</span></button>{selectedStory?<><h1>{storyDisplayTitle(selectedStory)}</h1><p className="story-id">{selected}</p><StoryChapter key={selected} scriptId={selected}/></>:<h1 role="alert">{t('剧情不存在')}</h1>}<SiteInfo/></main>:<main ref={pageRef} className={`workspace ${home?'roster-shell':panelPage?'panel-page-shell':mv?'mv-page-shell':''}`}><section className="content">
 {!home&&!panelPage&&!mv&&(view!=='tasks'||!data||Boolean(error))&&<div className="page-heading"><div><h1>{t(view==='tasks'?'翻译协作':view==='updates'?'文本更新':additionalCategories[category]||'剧情目录')}</h1></div></div>}
 {error?<div role="alert" className="empty">{t(error)}<button onClick={()=>location.reload()}>{t('重试')}</button></div>:home&&homeData?<CharacterRoster catalog={homeData} directory={directory} menuOpen={menuOpen}/>:!data?<PageLoading/>:mv?<MusicVideo key={String(playback)} characters={data.characters}/>:view==='tasks'?<WorkbenchPage/>:view==='updates'?<TextUpdates catalog={data} directory={directory} categories={categories}/>:category==='message'?<MessagePage/>:category==='hometalk'&&playback?<HomeTalk characters={data.characters} filterImages={data.filterImages}/>:additionalCategories[category]?<div className="empty">{t('内容暂未开放')}</div>:<>
 {category==='card'&&<CharacterFilter data={data} directory={directory} group={group} character={character} onGroupChange={chooseGroup} onCharacterChange={chooseCharacter} cardFilters={cardFilters} onCardFiltersChange={setCardFilters}/>}
 <div className="filterbar"><SearchField value={query} onChange={setQuery} placeholder={t('搜索剧情标题、章节或文件名')} label={t('搜索剧情')} clearLabel={t('清空搜索')}/><div className="filter-options"><button type="button" className="filter-cycle" aria-label={t('翻译状态：{status}',{status:t(statusOptions[statusIndex][1])})} title={t('点击切换为{nextOption}',{nextOption:t(statusOptions[(statusIndex+1)%statusOptions.length][1])})} onClick={()=>setStatus(statusOptions[(statusIndex+1)%statusOptions.length][0])}><SlidersHorizontal size={16}/><span>{t(statusOptions[statusIndex][1])}</span></button>{listing?.canSortByTime&&<button type="button" className="filter-cycle" aria-label={t('排序：{order}',{order:t(sortOptions[sortIndex][1])})} title={t('点击切换为{nextOption}',{nextOption:t(sortOptions[(sortIndex+1)%3][1])})} onClick={()=>setSortOrder(sortOptions[(sortIndex+1)%3][0])}><ArrowDownUp size={16}/><span>{t(sortOptions[sortIndex][1])}</span></button>}</div></div>
 <div className="list-heading"><h2>{owner?owner.originalName||owner.name:t(categories[category])} <small role="status" aria-atomic="true">{category==='card'?t('{count} 张卡牌',{count:filteredCardCount}):t('{count} 篇',{count:filtered.length})}</small></h2></div>{directory&&listing?<StoryDirectory data={data} groups={roster?.groups} directory={directory} listing={listing} category={category} openStory={open} owner={character} sortOrder={sortOrder} searchKey={searchKey}/>:<PageLoading/>}</>}
 <SiteInfo/></section></main>}</Suspense></>:<PageLoading/>}</PageTransition>{!mv&&(roster||data)&&<Suspense fallback={null}><MusicPlayer menuOpen={menuOpen}/></Suspense>}</CatalogContext.Provider></SiteContext.Provider>;
}
