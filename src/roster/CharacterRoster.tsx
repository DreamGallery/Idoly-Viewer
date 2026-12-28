import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Box, ChevronLeft, ChevronRight, Eye, EyeOff, Layers3 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { t, useLocale } from '../i18n';
import { hasPageTransition, holdPageArtwork, subscribePageMotion } from '../motion/page-motion';
import { warmMiniData } from './mini-assets';
import PageLoading from '../motion/PageLoading';
import { mediaDisplayLabel } from '../story/story-labels';
import type { Character, CharacterRoster as RosterData, RosterGroup } from '../shared/idoly-types';
import type { Directory } from '../story/StoryDirectory';
import RosterGroupPicker from './RosterGroupPicker';
import GroupWordmark from './GroupWordmark';
import RosterScenery from './RosterScenery';
import { useSite } from '../shared/site-settings';
import { replayBase } from '../shared/replay-assets';
import RosterVoices from './RosterVoices';
import { nearbyMembers, warmNeighbours } from './roster-preload';
import StagePortrait, { type RosterArt } from './StagePortrait';
import './roster.css';
import './model-entry.css';

type Props = { catalog: Pick<RosterData, 'characters' | 'groups'>; directory: Directory | null; menuOpen: boolean };

const RosterMini = lazy(() => {
  // Start the SD tables with the first desktop chunk, before its React commit.
  warmMiniData();
  return import('./RosterMini');
});
const ModelPreview = lazy(() => import('./ModelPreview'));
const ROTATION_INTERVAL_MS = 20_000;
const ROSTER_SWITCH_MS = 600;
const FIRST_ARTWORK_TIMEOUT_MS = 8_000;
function mediaPreference(query: string) {
  const media = window.matchMedia(query);
  function subscribe(listener: () => void) {
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }
  return function usePreference() {
    return useSyncExternalStore(subscribe, () => media.matches);
  };
}
const useReducedMotion = mediaPreference('(prefers-reduced-motion: reduce)');
const usePhoneLayout = mediaPreference('(max-width: 720px), (pointer: coarse) and (max-height: 500px)');
const originalName = (character: Character) => character.originalName || character.name;
const readable = (value?: string) => {
  const text = value?.trim().replace(/\\n|\r?\n/g, '');
  return text && !/^[-―—ー]+$/.test(text) ? text : '';
};

function portraitArt(character: Character, directory: Directory | null): RosterArt[] {
  const portraits = character.portraits?.length ? character.portraits : directory?.nodes['bond:' + character.id]?.images;
  if (portraits?.length) return portraits.map(image => ({
    url: image.url, label: image.label.split('·').pop()?.trim() || '角色立绘', kind: image.label === '立绘' ? 'sprite' : 'portrait',
  }));
  const cards = directory?.nodes['card:' + character.id]?.children;
  const card = cards?.map(id => directory?.nodes[id]?.images[0]).find(Boolean);
  if (card) return [{ url: card.url, label: card.label, kind: 'card' }];
  return character.image ? [{ url: character.image, label: originalName(character), kind: 'avatar' }] : [];
}

function RosterIdentity({ catalog, character, group }: { catalog: Props['catalog']; character: Character; group?: RosterGroup }) {
  // The cards share text rows so wrapping and optional fields reserve the same space for everyone.
  const groupName = readable(character.profile?.groupName) || group?.name;
  return <div className="roster-identity-stack">
    {groupName && <span className="roster-unit" lang="ja"><GroupWordmark group={group} name={groupName}/></span>}
    {catalog.characters.map(member => {
      const active = member.id === character.id;
      const cv = readable(member.profile?.cv);
      const quote = readable(member.profile?.catchphrase);
      return <div key={member.id} className={active ? 'roster-profile-text roster-identity' : 'roster-profile-text'} aria-hidden={!active}>
        <h2 lang="ja">{originalName(member)}</h2>
        {member.enName && <p className="roster-roman" lang="en">{member.enName}</p>}
        {cv && <p className="roster-cast"><abbr title={t('配音演员')}>CV</abbr><span lang="ja">{cv}</span></p>}
        {quote && <blockquote lang="ja">{quote}</blockquote>}
      </div>;
    })}
  </div>;
}

const factKeys = [
  ['birthday', '生日'], ['age', '年龄'], ['height', '身高'], ['weight', '体重'],
  ['zodiacSign', '星座'], ['threeSize', '三围'], ['hometown', '出身校'],
  ['favorite', '喜欢的事物'], ['unfavorite', '不喜欢的事物'],
] as const;

export default function CharacterRoster(props: Props) {
  const [params] = useSearchParams();
  return useSite().threeD && replayBase && params.get('view') === 'model'
    ? <Suspense fallback={<PageLoading/>}><ModelPreview characters={props.catalog.characters}/></Suspense>
    : <Roster {...props}/>;
}

function Roster({ catalog, directory, menuOpen }: Props) {
  useLocale();
  const [params, setParams] = useSearchParams();
  const [preferredOutfit, setPreferredOutfit] = useState('演出服');
  const [miniInteraction, setMiniInteraction] = useState(0);
  const [miniShown, setMiniShown] = useState(true);
  const [miniOpen, setMiniOpen] = useState(false);
  const [miniFocused, setMiniFocused] = useState(false);
  const reducedMotion = useReducedMotion();
  const switchMs = reducedMotion ? 0 : ROSTER_SWITCH_MS;
  const phoneLayout = usePhoneLayout();
  const { threeD } = useSite();
  useEffect(() => {
    if (!phoneLayout) return;
    setMiniOpen(false);
    setMiniFocused(false);
  }, [phoneLayout]);
  const [openedGroup, setOpenedGroup] = useState<string | null>(null);
  const [stageFocused, setStageFocused] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const transitioning = useSyncExternalStore(subscribePageMotion, hasPageTransition);
  const requestedId = params.get('idol');
  const roster = catalog.characters;
  const index = Math.max(0, roster.findIndex(c => c.id === requestedId));
  const requestedCharacter = roster[index];
  const memberId = requestedCharacter?.id;
  const [displayedId, setDisplayedId] = useState<string>();
  const character = roster.find(member => member.id === displayedId) ?? requestedCharacter;
  const profile = character?.profile;
  const facts = factKeys.filter(([key]) => readable(profile?.[key]));
  const description = readable(profile?.description) || readable(profile?.shortProfile);
  const hasMini = Boolean(replayBase && !phoneLayout && (description || facts.length));
  const [miniState, setMiniState] = useState<{ idol: string; failed: boolean }>();
  const waitingForMini = hasMini && miniShown && miniState?.idol !== character?.id;
  useLayoutEffect(() => {
    if (!waitingForMini) return;
    // One deadline covers the lazy component, index, atlas and WebGL upload.
    // The walk itself starts after the curtain, so it cannot be the gate.
    return holdPageArtwork(FIRST_ARTWORK_TIMEOUT_MS);
  }, [waitingForMini]);
  const canPreload = !transitioning && !waitingForMini && memberId === displayedId &&
    !(hasMini && miniShown && miniState?.failed);
  const neighbours = useMemo(() => canPreload ? nearbyMembers(roster, index) : [], [canPreload, roster, index]);
  const warmImages = useRef(new Map<string, HTMLImageElement>());
  useEffect(() => {
    if (!neighbours.length) return;
    const images = warmImages.current;
    const groups = new Set<string>();
    const masks = new Set(catalog.groups.map(group => group.emblem));
    const batches = [requestedCharacter, ...neighbours].map(member => {
      const arts = portraitArt(member, directory);
      const art = arts.find(item => item.label === preferredOutfit) || arts[0];
      const urls = [art?.url, member.signature];
      if (!groups.has(member.group)) {
        groups.add(member.group);
        const group = catalog.groups.find(g => g.id === member.group);
        urls.push(group?.coverThumb || group?.cover, group?.wordmark, group?.emblem);
      }
      return urls.filter((url): url is string => Boolean(url));
    });
    const keep = new Set(batches.flat());
    for (const url of images.keys()) if (!keep.has(url)) images.delete(url);
    // The active member is already loading at normal priority.
    return warmNeighbours(batches.slice(1), urls => Promise.allSettled(urls.map(async url => {
      if (images.has(url)) return;
      const image = new Image();
      images.set(url, image);
      // Match the request mode of the CSS mask used on the stage.
      if (masks.has(url)) image.crossOrigin = 'anonymous';
      image.fetchPriority = 'low';
      image.decoding = 'async';
      image.src = url;
      try { await image.decode(); }
      catch { if (images.get(url) === image) images.delete(url); }
    })));
  }, [neighbours, requestedCharacter, directory, preferredOutfit, catalog.groups]);
  const [showProfileWithoutArt, setShowProfileWithoutArt] = useState(false);
  const waitingForArtwork = Boolean(memberId) && !displayedId && !showProfileWithoutArt;
  const requestedGroup = catalog.groups.find(group => group.id === requestedCharacter?.group);
  const [readyGroup, setReadyGroup] = useState<RosterGroup | undefined | null>(null);
  const nextId = (roster[index + 1] ?? roster[0])?.id;
  const rotating = !reducedMotion && !menuOpen && openedGroup === null && !transitioning && !stageFocused &&
    !voiceActive && !miniOpen && !miniFocused;
  const select = useCallback((id: string, replace = false) => {
    if (id === memberId) return;
    const next = new URLSearchParams(params);
    next.set('idol', id);
    setParams(next, { replace, preventScrollReset: true });
  }, [memberId, params, setParams]);

  // A stalled image host must not lock navigation or the available profile text.
  useEffect(() => {
    if (!waitingForArtwork) return;
    const timer = window.setTimeout(() => setShowProfileWithoutArt(true), FIRST_ARTWORK_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [waitingForArtwork]);

  useEffect(() => {
    if (!rotating || displayedId !== memberId || !nextId || nextId === memberId) return;
    let timer: number;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => select(nextId, true), ROTATION_INTERVAL_MS);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [rotating, displayedId, memberId, nextId, select, preferredOutfit, miniInteraction, miniShown]);

  useEffect(() => {
    if (!requestedId || requestedId === memberId) return;
    const next = new URLSearchParams(params);
    next.delete('idol');
    setParams(next, { replace: true, preventScrollReset: true });
  }, [requestedId, memberId, params, setParams]);

  if (!requestedCharacter || !character) return <section className="roster-empty"><h1>{t('角色名簿')}</h1><p>{t('暂无角色资料')}</p></section>;
  const group = catalog.groups.find(g => g.id === character.group);
  const groups = catalog.groups.filter(g => roster.some(c => c.group === g.id)).sort((a, b) => a.order - b.order);
  const members = roster.filter(c => c.group === character.group);
  const name = originalName(character);
  const signatures = character.id === memberId ? [character] : [character, requestedCharacter];
  const arts = portraitArt(requestedCharacter, directory);
  const art = arts.find(item => item.label === preferredOutfit) || arts[0];
  const miniLabel = miniShown ? t('SD 隐藏') : t('SD 显示');
  const activeColor = /^#[a-f\d]{6}$/i.test(character.color) ? character.color : '#5c88da';
  const groupInk = group && /^[0-9a-f]{6}$/i.test(group.color) ? '#' + group.color : activeColor;

  function step(direction: number) {
    select(roster[(index + roster.length + direction) % roster.length].id);
  }
  return <div className="character-roster" style={{
    '--idol-color': activeColor, '--group-ink': groupInk, '--roster-switch': `${switchMs}ms`,
  } as CSSProperties}>
    {waitingForArtwork && <PageLoading/>}
    <span className="roster-announcement" role="status" aria-live={rotating ? 'off' : 'polite'} lang="ja">{name}</span>
    <div className="roster-mast">
      <h1>{t('角色名簿')}</h1>
      {replayBase && (threeD || !phoneLayout) && <div className="roster-model-actions">
        {!phoneLayout && <button className="roster-mini-visibility" type="button"
          aria-label={miniLabel} title={miniLabel}
          onFocus={event => setMiniFocused(event.target.matches(':focus-visible'))}
          onBlur={() => setMiniFocused(false)}
          onClick={() => { setMiniOpen(false); setMiniShown(shown => !shown); }}>
          {miniShown ? <EyeOff size={17} aria-hidden="true"/> : <Eye size={17} aria-hidden="true"/>}
          <span>{miniLabel}</span>
        </button>}
        {threeD && <Link className="roster-model-link" to={'/?idol=' + encodeURIComponent(character.id) + '&view=model'}
          aria-label={t('3D 模型预览')}><Box size={17} aria-hidden="true"/><span>{t('3D 模型')}</span></Link>}
      </div>}
      {groups.length > 0 && <RosterGroupPicker groups={groups} members={roster} current={character.group}
        openedGroup={openedGroup} onOpenGroup={setOpenedGroup}
        onSelect={groupId => { const first = roster.find(c => c.group === groupId); if (first) select(first.id); }}/>}
    </div>

    <section className="roster-stage-frame" aria-label={name}
      onFocus={event => setStageFocused(event.target.matches('.roster-visual, :focus-visible'))}
      onBlur={() => setStageFocused(false)}>
      <div className="roster-stage">
        <RosterScenery group={group} requestedGroup={requestedGroup} switchMs={switchMs} onReady={setReadyGroup}/>
        <StagePortrait art={art} character={requestedCharacter} sceneryReady={readyGroup === requestedGroup || (!displayedId && showProfileWithoutArt)} switchMs={switchMs} onDisplay={setDisplayedId}/>
        {group?.emblem && <span aria-hidden="true" className="roster-emblem" data-page-mask={group.emblem} style={{ '--emblem-image': `url("${group.emblem}")` } as CSSProperties}/>}
        <RosterIdentity catalog={catalog} character={character} group={group}/>
        <RosterVoices idol={character.id} disabled={character.id !== memberId} onActivity={setVoiceActive}/>
        <div className="roster-stage-foot">
          {/* Load the next signature alongside its portrait and reveal them together. */}
          {signatures.map(member => member.signature && <img key={member.id} className="roster-signature"
            hidden={member.id !== character.id} src={member.signature} alt={t('{name}的签名', {name: originalName(member)})}
            decoding="async" onLoad={event => {
              event.currentTarget.dataset.loaded = '';
              if (member.signature) warmImages.current.set(member.signature, event.currentTarget);
            }}
            onError={event => { event.currentTarget.alt = ''; }}/>)}
          {arts.length > 1 && <div className="roster-outfits" role="group" aria-label={t('切换角色服装')}>
            <Layers3 size={15} aria-hidden="true"/>
            {arts.map(item => <button key={item.url} aria-pressed={art?.url === item.url}
              onClick={() => setPreferredOutfit(item.label)}>{mediaDisplayLabel(item.label, originalName(requestedCharacter))}</button>)}
          </div>}
        </div>
      </div>
      {roster.length > 1 && <div className="roster-stage-navigation" role="group" aria-label={t('切换角色')} onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'ArrowLeft') step(-1);
        else if (event.key === 'ArrowRight') step(1);
        else if (event.key === 'Home') select(members[0].id);
        else if (event.key === 'End') select(members[members.length - 1].id);
        else return;
        event.preventDefault();
      }}>
        <button className="roster-stage-step" type="button" aria-label={t('上一位角色')} onClick={() => step(-1)}><ChevronLeft size={20} aria-hidden="true"/></button>
        <button className="roster-stage-step" type="button" aria-label={t('下一位角色')} onClick={() => step(1)}><ChevronRight size={20} aria-hidden="true"/></button>
      </div>}
    </section>

    {(description || facts.length > 0) && <section className="roster-details" data-phone={phoneLayout || undefined} aria-label={t('个人资料')}>
      {hasMini && <Suspense fallback={null}>
        <RosterMini idol={character.id} name={name} reduced={reducedMotion} shown={miniShown} neighbours={neighbours}
          onSettled={setMiniState}
          open={miniOpen} onOpen={setMiniOpen} onFocusChange={setMiniFocused}
          onInteract={() => setMiniInteraction(n => n + 1)}/>
      </Suspense>}
      <div className="roster-biography"><h2>{t('个人资料')}</h2>{description && <p lang="ja">{description}</p>}</div>
      {facts.length > 0 && <dl className="roster-facts">
        {facts.map(([key,label]) => <div key={key} className={['hometown', 'favorite', 'unfavorite'].includes(key) ? 'roster-fact-wide' : undefined}>
          <dt>{t(label)}</dt><dd lang="ja">{readable(profile?.[key])}</dd>
        </div>)}
      </dl>}
    </section>}
  </div>;
}
