import { lazy, memo, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, ChevronRight } from 'lucide-react';
import { t, useLocale } from '../i18n';
import { revealVisibleBlocks } from '../motion/entrance';
import { hasPageTransition } from '../motion/page-motion';
import type { Film } from '../replay/movies';
import CardPreview, { type CardVideo, type MediaImage } from '../shared/CardPreview';
import type { Catalog, RosterGroup } from '../shared/idoly-types';
import ListPagination from '../shared/ListPagination';
import type { CardTraits } from './card-filters';
import ChapterPicker, { EpisodeList } from './ChapterPicker';
import { characterNames, directoryLabel } from './story-labels';
import { isTextOnlyStoryGroup, storyParts, type storyListing } from './story-presentation';
import type { DirectoryStory } from './story-search';

export type SortOrder = 'default' | 'newest' | 'oldest';
type DirectoryNode = { id: string; label: string; translatedLabel?: string; parent: string | null; children: string[]; stories: string[]; count: number; sortTime?: number | null; cardTraits?: CardTraits; images: MediaImage[]; videos?: CardVideo[]; portraitCover?: boolean; communicationCover?: MediaImage };
export type Directory = { episodes?: Film[]; revision?: number; roots: string[]; nodes: Record<string, DirectoryNode>; stories: Record<string, {group:string;images:MediaImage[];voiceLines:number;indexVisible:boolean}> };
const cardPageSize = 24;
const FilmEpisode = lazy(() => import('../replay/FilmEpisode'));

type PickerState = { id: string; page: number; offset: number; current?: string };
type DirectoryProps = {
  data: Catalog;
  groups?: RosterGroup[];
  directory: Directory;
  listing: ReturnType<typeof storyListing>;
  category: string;
  openStory: (id: string) => void;
  searchKey: string;
  owner?: string;
  sortOrder: SortOrder;
};

// Keep the small roster illustration under the native cover until the whole
// file has arrived, including when the page's artwork timeout has elapsed.
function GroupCover({ image, thumbnail }: { image: MediaImage; thumbnail?: string }) {
  const [ready, setReady] = useState(false);
  return (
    <div className="group-cover-preview">
      <div className="card-preview card-preview-static directory-group-art">
        {!ready && thumbnail && <img src={thumbnail} alt="" data-page-artwork="" />}
        <img src={image.url} alt={image.label} data-page-artwork="" data-ready={ready}
          onLoad={() => setReady(true)} />
      </div>
    </div>
  );
}

function StoryDirectory({ data, groups, directory, listing, category, openStory, searchKey, owner, sortOrder }: DirectoryProps) {
  const locale = useLocale();
  const [params, setParams] = useSearchParams();
  const route = useLocation();
  const navigate = useNavigate();
  const picker: PickerState | undefined = route.state?.storyPicker;
  const trigger = useRef<HTMLButtonElement>(null);
  const [film, setFilm] = useState<Film>();
  const [page, setPage] = useState(1);
  const { stories, counts, sections, current, canSortByTime } = listing;
  const highlightId = useId();
  const reducedMotion = useReducedMotion();
  const grid = useRef<HTMLDivElement>(null);
  const sectionId = current?.id;
  const lastSection = useRef(sectionId);
  const { nodes } = directory;
  const names = useMemo(() => characterNames(data.characters), [data.characters]);
  const label = (id: string) => directoryLabel(nodes[id], names, locale);
  // Rebuilding translated search labels can produce a new array of the same stories.
  const cardResultIds = useMemo(() => category === 'card' ? [...stories.keys()].join('\n') : '', [category, stories]);
  useEffect(() => setPage(1), [category, owner, sortOrder, searchKey, cardResultIds, directory]);
  useLayoutEffect(() => {
    const previous = lastSection.current;
    lastSection.current = sectionId;
    if (!previous || !sectionId || previous === sectionId || !grid.current || hasPageTransition()) return;
    return revealVisibleBlocks(grid.current.children, 'section');
  }, [sectionId]);
  useEffect(() => {
    if (picker?.page) setPage(picker.page);
    if (picker?.offset != null) window.scrollTo({ top: picker.offset, behavior: 'instant' });
  }, [picker?.offset, picker?.page]);

  function selectSection(id: string) {
    const next = new URLSearchParams(params);
    if (id === 'normal' && !searchKey) next.delete('view');
    else next.set('view', id);
    setParams(next, { replace: true, preventScrollReset: true });
  }

  let roots = current?.roots ?? nodes[category]?.children ?? [];
  if (category === 'card') roots = owner ? nodes['card:' + owner]?.children || [] : roots.flatMap(id => nodes[id].children);
  if (owner && category === 'hbd') roots = nodes['hbd:' + owner]?.children || [];
  roots = roots.filter(id => counts[id]);
  if (canSortByTime && sortOrder !== 'default') roots.sort((a, b) => {
    const left = nodes[a].sortTime, right = nodes[b].sortTime;
    if (left == null) return right == null ? 0 : 1;
    if (right == null) return -1;
    return sortOrder === 'newest' ? right - left : left - right;
  });
  const pages = category === 'card' ? Math.max(1, Math.ceil(roots.length / cardPageSize)) : 1;
  const currentPage = Math.min(picker?.page ?? page, pages);
  const visibleRoots = category === 'card' ? roots.slice((currentPage - 1) * cardPageSize, currentPage * cardPageSize) : roots;
  const active = picker && !searchKey && visibleRoots.includes(picker.id) ? nodes[picker.id] : undefined;

  useEffect(() => {
    const source = trigger.current;
    // Back can unmount the top layer without a native dialog.close() call.
    return () => {
      if (source?.isConnected && document.activeElement === document.body) source.focus({ preventScroll: true });
    };
  }, [active?.id]);

  function context(node: DirectoryNode) {
    const parent = node.parent && (category === 'card' || node.communicationCover) ? node.parent : category;
    return label(parent);
  }

  // The picker gets its own Back step, without changing a shareable catalog URL.
  function showPicker(id: string) {
    const storyPicker: PickerState = { id, page: currentPage, offset: window.scrollY };
    navigate({ search: route.search }, { state: { ...route.state, storyPicker }, preventScrollReset: true });
  }

  function pick(story: DirectoryStory) {
    if ('script' in story) {
      setFilm(story);
      return;
    }
    if (active) {
      const storyPicker = { ...picker, current: story.id };
      navigate({ search: route.search }, { state: { ...route.state, storyPicker }, replace: true, preventScrollReset: true });
    }
    openStory(story.id);
  }

  function renderCard(id: string) {
    const node = nodes[id];
    const title = label(id);
    const showCover = !isTextOnlyStoryGroup(id);
    const contact = showCover ? node.communicationCover : undefined;
    const zoomable = !['main', 'group', 'event', 'bond'].includes(category);
    const heading = <>
      {contact && <img className="directory-contact-avatar" src={contact.url} alt="" width={256} height={256} loading="lazy" />}
      <span className="directory-group-label"><span className="directory-kicker">{context(node)}</span><strong>{title}</strong></span>
    </>;
    return (
      <section key={id} className="directory-group" data-contact={contact ? '' : undefined}>
        {showCover && !contact && node.images.length > 0 && (category === 'group'
          ? <GroupCover key={node.images[0].url} image={node.images[0]}
              thumbnail={groups?.find(group => group.cover === node.images[0].url)?.coverThumb} />
          : <CardPreview images={node.images} videos={node.videos} title={title} sourceTitle={node.label} compact portrait={node.portraitCover} zoomable={zoomable} />)}
        {showCover && category === 'event' && node.images.length === 0 &&
          <div className="event-cover-placeholder" aria-hidden="true"><BookOpen size={36} strokeWidth={1.25} /></div>}
        <div className="directory-group-heading">
          {searchKey ? <div className="directory-toggle">{heading}</div> :
            <button type="button" className="directory-toggle" ref={active?.id === id ? trigger : undefined}
              aria-haspopup="dialog" data-cover-action={!zoomable}
              onClick={() => showPicker(id)}>
              <span className="directory-chevron"><ChevronRight size={18} aria-hidden="true" /></span>
              {heading}
            </button>}
        </div>
        {searchKey && <div className="directory-group-body">
          <EpisodeList root={id} label={label} parts={storyParts(directory, id, stories)} onPick={pick} />
        </div>}
      </section>
    );
  }

  return (
    <section className={`story-directory ${['main','group'].includes(category) ? 'story-directory-compact' : ''}`}
      data-category={category} aria-label={t('分组剧情目录')}>
      {sections.length > 1 && <div className="directory-tools">
        <div className="event-switch" role="group" aria-label={category === 'event' ? t('活动剧情类型') : t('交流剧情类型')}>
          {sections.map(section => <button type="button" key={section.id} aria-pressed={current.id === section.id}
            disabled={Boolean(searchKey) && section.count === 0 && current.count > 0}
            onClick={() => selectSection(section.id)}>
            {current.id === section.id && <motion.i aria-hidden="true" className="motion-surface"
              layoutId={highlightId}
              transition={reducedMotion ? { duration: 0 } : { type: 'tween', duration: .48, ease: [.32, .12, .28, 1] }} />}
            <span>{t(section.label)}</span><small>{section.count}</small>
          </button>)}
        </div>
      </div>}
      <div ref={grid} className="directory-card-grid">{visibleRoots.map(renderCard)}</div>
      {!roots.length && <div className="empty" role="status">{t('此分类下没有匹配的剧情')}</div>}
      {active && <ChapterPicker key={active.id} root={active.id} context={context(active)}
        parts={storyParts(directory, active.id, stories)} current={picker?.current} label={label}
        onDismiss={() => navigate(-1)} onPick={pick} />}
      {film && (category === 'event' || category === 'hbd') &&
        <Suspense fallback={null}><FilmEpisode film={film} close={() => setFilm(undefined)} /></Suspense>}
      {category === 'card' && <ListPagination page={currentPage} pages={pages} label={t('卡牌剧情分页')}
        onChange={next => { setPage(next); window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }} />}
    </section>
  );
}

export default memo(StoryDirectory);
