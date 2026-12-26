import { useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Link, useLinkClickHandler, useResolvedPath, type LinkProps } from 'react-router-dom';
import LoadingIndicator from './LoadingIndicator';
import { cancelPageTransition, getPageMotion, PAGE_COVER_MS, PAGE_REVEAL_MS, pageNavigationCommitted, subscribePageMotion, transitionPage } from './page-motion';
import { waitForArtwork } from './page-artwork';
import { entranceLists, liveEntrance, stagePageEntrance } from './entrance';
import { stageRosterEntrance } from '../roster/roster-entrance';

// Animate only the visible blocks entering with this route. Keep persistent
// navigation, media surfaces and scroll positions independent of the sequence.
const entranceBlocks = [
  '.page-heading', '.card-character-filter', '.filterbar', '.list-heading', '.directory-tools',
  entranceLists, ':is(.story-directory, .text-updates) > :is(.empty, .list-pagination)',
  '.model-bar', '.model-stage', '.model-idol', '.model-fields', '.model-camera',
  liveEntrance,
  '.message-contacts-panel', '.message-preview-slot', '.message-editor-panel',
  '.ht > aside', '.ht-preview', '.ht-edit',
  '.updates-intro', '.updates-tabs', '.updates-results',
  '.editor-shell > h1', '.editor-shell > .back-link', '.work-editor > header', '.work-toolbar',
  '.work-access', '.completion-stats',
].join(', ');

// The 3D preview shares the roster wrapper, but has its own entrance.
function findRoster(root: HTMLElement | null) {
  return root?.querySelector('.roster-mast')?.closest<HTMLElement>('.character-roster');
}

export default function PageTransition({ pageKey, pathname, children }: { pageKey: string; pathname: string; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  const entrance = useRef<ReturnType<typeof stagePageEntrance>>();
  const previous = useRef({ pageKey, pathname });
  const motion = useSyncExternalStore(subscribePageMotion, getPageMotion);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { pageKey, pathname };
    const expected = pageNavigationCommitted(pathname);
    // History navigation has already committed; cover before the next paint.
    if (before.pageKey !== pageKey && !expected) {
      transitionPage(() => {
        // History can restore an old wardrobe scroll after the route's own
        // reset. Recheck under cover, before measuring the returning roster.
        if (window.scrollY && findRoster(element.current)) window.scrollTo({ top: 0, behavior: 'instant' });
      }, pathname, true);
    }
  }, [pageKey, pathname]);
  useLayoutEffect(() => {
    if (element.current) element.current.inert = Boolean(motion);
  }, [motion]);
  useLayoutEffect(() => {
    // Hold the first frame as the curtain slides away. Start the stagger in
    // the commit that removes it, even on slow frames or after a loading retry.
    const pending = entrance.current;
    entrance.current = undefined;
    if (!motion) {
      pending?.play();
      return;
    }
    pending?.cancel();
    if (!element.current) return;
    if (motion.phase === 'waiting') return waitForArtwork(element.current);
    if (motion.phase === 'revealing') {
      const main = element.current.querySelector('main');
      if (!main) return;
      const roster = findRoster(main);
      entrance.current = roster ? stageRosterEntrance(roster) : stagePageEntrance(main.querySelectorAll(entranceBlocks));
    }
  }, [motion, pageKey]);
  useLayoutEffect(() => () => {
    entrance.current?.cancel();
    cancelPageTransition();
  }, []);
  return <>
    <div className="page-transition" ref={element} aria-busy={Boolean(motion)}>{children}</div>
    {motion && <div key={motion.id} className="page-curtain" data-phase={motion.phase}
      style={{ '--page-cover-duration': `${PAGE_COVER_MS}ms`, '--page-reveal-duration': `${PAGE_REVEAL_MS}ms` } as CSSProperties}>
      <LoadingIndicator />
    </div>}
  </>;
}

export function PageLink({ to, onClick, target, replace, state, preventScrollReset, relative, ...props }: LinkProps) {
  const destination = useResolvedPath(to, { relative });
  const navigate = useLinkClickHandler(to, { target, replace, state, preventScrollReset, relative });
  return <Link {...props} to={to} target={target} replace={replace} state={state} preventScrollReset={preventScrollReset} relative={relative} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || (target && target !== '_self') || props.download) return;
    event.preventDefault();
    transitionPage(() => navigate(event), destination.pathname);
  }} />;
}
