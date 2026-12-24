import { ChevronLeft, ChevronRight, Film, Play, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { hasPageTransition, subscribePageMotion } from '../motion/page-motion';
import { usePickerDialog } from '../motion/usePickerDialog';
import { storyDisplayTitle } from './story-labels';
import type { StoryPart } from './story-presentation';
import type { DirectoryStory } from './story-search';
import { storyTranslationStatus, translationStatusLabels } from './translation-status';
import './chapter-picker.css';

type ListProps = {
  parts: StoryPart[];
  root: string;
  label: (id: string) => string;
  onPick: (story: DirectoryStory) => void;
  current?: string;
};

// Search results keep their direct links. They and the picker share the same
// numbering, translation status and video actions.
export function EpisodeList({ parts, root, label, onPick, current }: ListProps) {
  return parts.map(({ id, entries }) => (
    <section className="episode-section" key={id}>
      {id !== root && <h3>{label(id)}</h3>}
      {entries.map(({ story, number }) => {
        const film = 'script' in story;
        const birthday = /^adv_userhbd_\d+_[a-z]+$/.test(story.id);
        const status = !film && storyTranslationStatus(story);
        return (
          <button type="button" className="directory-story" key={story.id}
            aria-current={story.id === current || undefined} onClick={() => onPick(story)}>
            {!birthday && <span className="directory-story-number">
              {number == null ? <Film size={16} aria-hidden="true" /> : String(number).padStart(2, '0')}
            </span>}
            <span className="directory-story-title">
              <strong lang={film ? 'ja' : undefined}>{film ? story.title : story.activity?.label ?? storyDisplayTitle(story)}</strong>
              {!birthday && <small>{story.id}</small>}
            </span>
            <span className="directory-story-meta">
              {status
                ? <span className={'status-tag ' + status}>{t(translationStatusLabels[status])}</span>
                : <span className="directory-play"><Play size={15} aria-hidden="true" />{t('播放')}</span>}
            </span>
          </button>
        );
      })}
    </section>
  ));
}

type PickerProps = ListProps & {
  context: string;
  onDismiss: () => void;
};

export default function ChapterPicker({ parts, root, label, current, context, onPick, onDismiss }: PickerProps) {
  const title = useId();
  const leaving = useRef(false);
  const { dialogProps, show, close } = usePickerDialog(() => {
    if (!leaving.current) onDismiss();
  });
  const transitioning = useSyncExternalStore(subscribePageMotion, hasPageTransition);
  const panel = useRef<HTMLDivElement>(null);
  const previousPanelHeight = useRef(0);
  const chapters = useRef<HTMLElement>(null);
  const episodes = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [chosen, setChosen] = useState(() =>
    current ? parts.find(part => part.entries.some(row => row.story.id === current))?.id : undefined
  );
  const [browsing, setBrowsing] = useState(!chosen);
  // A mixed event keeps its extras after the ordinary episodes, in one list.
  const split = parts.length > 1 && !parts.some(part => part.id === root);
  const selected = parts.find(part => part.id === chosen) ?? parts[0];
  const count = parts.reduce((total, part) => total + part.entries.length, 0);

  useEffect(() => {
    // On return from the editor the page curtain must finish before a top-layer
    // dialog can take focus. Native Back also reaches this path.
    if (transitioning || hasPageTransition() || leaving.current || dialogProps.ref.current?.open) return;
    show();
    const row = episodes.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (row) {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [transitioning, show, dialogProps.ref]);

  useLayoutEffect(() => {
    const content = panel.current;
    const from = previousPanelHeight.current;
    if (!content || !from) return;
    previousPanelHeight.current = 0;
    const to = content.offsetHeight;
    if (from !== to && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      content.animate([{ height: from + 'px' }, { height: to + 'px' }],
        { duration: 230, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    if (browsing) chapters.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
    else back.current?.focus({ preventScroll: true });
  }, [chosen, browsing]);

  function select(story: DirectoryStory) {
    if (leaving.current) return;
    if (!('script' in story)) {
      leaving.current = true;
      close();
    }
    onPick(story);
  }

  function changeChapter(id?: string) {
    if (!browsing && chosen === id) return;
    const content = panel.current;
    if (content) {
      previousPanelHeight.current = content.offsetHeight;
      for (const animation of content.getAnimations()) animation.cancel();
    }
    if (id) setChosen(id);
    setBrowsing(!id);
    if (episodes.current) episodes.current.scrollTop = 0;
  }

  return createPortal(
    <dialog {...dialogProps} className="chapter-picker" aria-labelledby={title}
      data-split={split} data-selected={!browsing}>
      <div className="chapter-picker-body">
        <header>
          <div>
            <h2 id={title}>{label(root)}</h2>
            <span className="chapter-context">{context}<span>{t('{count} 篇', { count })}</span></span>
          </div>
          <button className="chapter-dismiss" type="button" aria-label={t('关闭')} onClick={close}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        <div className="chapter-content" ref={panel}>
          {split && <nav ref={chapters} aria-label={t('章节列表')}>
            {parts.map(part => (
              <button type="button" key={part.id} onClick={() => changeChapter(part.id)}
                aria-pressed={selected.id === part.id}>
                <span>{label(part.id)}</span>
                <small>{t('{count} 篇', { count: part.entries.length })}</small>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            ))}
          </nav>}
          <div className="chapter-episodes">
            {split && <button type="button" ref={back} className="chapter-return" aria-label={t('返回章节列表')} onClick={() => changeChapter()}>
              <ChevronLeft size={17} aria-hidden="true" />{label(selected.id)}
            </button>}
            <div className="chapter-scroll" ref={episodes} key={split ? selected.id : root}
              role="group" aria-label={label(split ? selected.id : root)} tabIndex={0}>
              <EpisodeList parts={split ? [selected] : parts} root={split ? selected.id : root}
                label={label} current={current} onPick={select} />
            </div>
          </div>
        </div>
      </div>
    </dialog>, document.body
  );
}
