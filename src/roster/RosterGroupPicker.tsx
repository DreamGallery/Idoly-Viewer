import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import EmblaCarousel, { type EmblaCarouselType } from 'embla-carousel';
import { WheelGesturesPlugin } from 'embla-carousel-wheel-gestures';
import { ArrowLeft, ArrowRight, ChevronDown, LayoutGrid, X } from 'lucide-react';
import type { Character, RosterGroup } from '../shared/idoly-types';
import { t } from '../i18n';
import './group-picker.css';
import './group-deck.css';

function GroupArt({ group, members }: { group: RosterGroup; members: Character[] }) {
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const cover = [group.cover, group.coverThumb].find(url => url && !unavailable.includes(url));
  if (cover) {
    return <img key={cover} className="roster-group-cover" src={cover} alt="" draggable={false} decoding="async"
      onError={() => setUnavailable(previous => [...previous, cover])} />;
  }
  return <div className="roster-group-lineup" aria-hidden="true">
    {members.filter(member => member.image).slice(0, 3).map(member =>
      <img key={member.id} src={member.image} alt="" draggable={false} decoding="async" onError={event => {event.currentTarget.hidden = true;}} />)}
  </div>;
}

type PickerProps = { groups: RosterGroup[]; members: Character[]; current: string; onSelect: (id: string) => void };
// Fraction of one slide step where the destination cover is visually centered.
const CENTER_HOVER_DISTANCE = 0.10;

function GroupDeck({ groups, members, current, onSelect }: PickerProps) {
  const rail = useRef<HTMLDivElement>(null);
  const carousel = useRef<EmblaCarouselType | null>(null);
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const hoverCandidate = useRef<HTMLButtonElement | null>(null);
  const hoveredCard = useRef<HTMLButtonElement | null>(null);
  const activeName = useId();
  const caption = useRef<HTMLDivElement>(null);
  const count = groups.length;
  const initial = Math.max(0, groups.findIndex(group => group.id === current));
  const [groupIndex, setGroupIndex] = useState(initial);
  const selected = groups[groupIndex] ?? groups[initial];

  function refreshHover() {
    const card = hoverCandidate.current;
    const point = mouse.current;
    let next = null;
    if (card && point && rail.current) {
      // A side cover can move beneath a still pointer. Only the resting center area is interactive for grain.
      const deck = rail.current.getBoundingClientRect();
      const inCenter = Math.abs(point.x - (deck.left + deck.width / 2)) <= card.offsetWidth / 2;
      if (inCenter && card.contains(document.elementFromPoint(point.x, point.y))) next = card;
    }
    if (next === hoveredCard.current) return;
    hoveredCard.current?.removeAttribute('data-hovered');
    next?.setAttribute('data-hovered', '');
    hoveredCard.current = next;
  }
  function clearHover() {
    mouse.current = null;
    refreshHover();
  }
  function trackMouse(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse') { clearHover(); return; }
    const { clientX: x, clientY: y } = event;
    if (mouse.current?.x === x && mouse.current.y === y) return;
    mouse.current = { x, y };
    refreshHover();
  }

  useLayoutEffect(() => {
    const viewport = rail.current;
    if (!viewport) return;
    const api = EmblaCarousel(viewport, {
      align: 'center', loop: count > 1, startIndex: initial, containScroll: false,
      duration: 29, skipSnaps: true, watchDrag: count > 1, watchFocus: false,
      breakpoints: { '(prefers-reduced-motion: reduce)': { duration: 0 } },
    }, count > 1 ? [WheelGesturesPlugin()] : []);
    carousel.current = api;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const cards = viewport.querySelectorAll<HTMLButtonElement>('.roster-group-card');
    let dragging = false;
    let center = -1;
    function paint() {
      const position = api.scrollProgress();
      const slots = api.slideNodes();
      let nearest = 0;
      let shortest = Infinity;
      api.scrollSnapList().forEach((snap, i) => {
        // Signed distance around the ring; the same card stays mounted through every turn.
        const delta = snap - position;
        const offset = (delta - Math.round(delta)) * count;
        const distance = Math.abs(offset);
        const style = slots[i].style;
        const squared = offset * offset;
        // Part the inner edges before the two covers exchange paint order at half a step.
        const spread = 42 * offset * Math.exp(-1.12 * squared);
        style.setProperty('--deck-spread', `${spread.toFixed(3)}%`);
        style.setProperty('--deck-depth', (1 - Math.exp(-1.9 * squared)).toFixed(3));
        style.setProperty('--deck-turn', `${(5.5 * Math.tanh(1.25 * offset)).toFixed(2)}deg`);
        style.zIndex = String(Math.round((count - distance) * 1000));
        if (distance < shortest) { nearest = i; shortest = distance; }
      });
      if (caption.current) caption.current.style.opacity = (.2 + .8 * Math.cos(Math.PI * shortest) ** 2).toFixed(3);
      if (center !== nearest) { center = nearest; setGroupIndex(nearest); }
      hoverCandidate.current = !dragging && nearest === api.selectedScrollSnap() && shortest <= CENTER_HOVER_DISTANCE
        ? cards[nearest] : null;
      refreshHover();
    }
    paint();
    api.on('scroll', paint).on('settle', paint).on('reInit', paint).on('pointerDown', () => {
      dragging = true;
      hoverCandidate.current = null;
      refreshHover();
    }).on('pointerUp', () => {
      dragging = false;
      if (reducedMotion.matches) api.scrollTo(center, true);
      paint();
    });
    viewport.focus({ preventScroll: true });
    return () => { carousel.current = null; api.destroy(); };
  }, [count, initial]);

  if (!selected) return null;
  return <div className="roster-group-browser" onKeyDown={event => {
    const api = carousel.current;
    if (!api || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowRight') api.scrollNext();
    else if (event.key === 'ArrowLeft') api.scrollPrev();
    else if (event.key === 'Home') api.scrollTo(0);
    else if (event.key === 'End') api.scrollTo(count - 1);
    else if (event.target === rail.current && (event.key === 'Enter' || event.key === ' ')) onSelect(selected.id);
    else return;
    event.preventDefault();
  }}>
    <div ref={rail} className="roster-group-deck" role="group" tabIndex={0} aria-label={t('选择组合')}
      onPointerEnter={trackMouse} onPointerMove={trackMouse} onPointerDown={trackMouse}
      onPointerLeave={clearHover} onPointerCancel={clearHover}
      aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter Space" aria-describedby={activeName}
      data-compact={count < 4 || undefined} style={{ '--deck-capacity': Math.max(1, Math.min(6, count - 1)) } as CSSProperties}>
      <div className="roster-group-track">
        {groups.map((group, i) =>
          <div className="roster-group-slot" key={group.id} data-distance={groupIndex === i ? 'center' : undefined}
            style={{ '--unit-hue': /^#?[0-9a-f]{6}$/i.test(group.color) ? '#' + group.color.replace('#', '') : 'var(--primary)' } as CSSProperties}>
            <button className="roster-group-card" type="button" tabIndex={-1} aria-label={group.name}
              onMouseDown={event => event.preventDefault()} onClick={() => groupIndex === i ? onSelect(group.id) : carousel.current?.scrollTo(i)}>
              <GroupArt group={group} members={members.filter(member => member.group === group.id)}/>
              <kbd className="roster-group-key" aria-hidden="true">↵</kbd>
            </button>
          </div>)}
      </div>
    </div>
    <div className="roster-group-selection">
      <button className="roster-group-step" type="button" aria-label={t('上一个组合')} disabled={count < 2} onClick={() => carousel.current?.scrollPrev()}><ArrowLeft size={19}/></button>
      <div ref={caption} className="roster-group-name" id={activeName} aria-live="polite" aria-atomic="true">
        <span aria-hidden="true">{String(groupIndex + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}</span>
        <strong lang="ja">{selected.name}</strong>
      </div>
      <button className="roster-group-step" type="button" aria-label={t('下一个组合')} disabled={count < 2} onClick={() => carousel.current?.scrollNext()}><ArrowRight size={19}/></button>
    </div>
  </div>;
}

type GroupPickerProps = PickerProps & { openedGroup: string | null; onOpenGroup: (id: string | null) => void };

export default function RosterGroupPicker({ groups, members, current, onSelect, openedGroup, onOpenGroup }: GroupPickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const active = groups.find(group => group.id === current);

  function show() {
    onOpenGroup(current);
    dialog.current?.showModal();
  }
  function choose(id: string) {
    if (!dialog.current?.open) return;
    if (id !== current) onSelect(id);
    dialog.current.close();
  }

  return <>
    <button className="roster-choose-group" type="button" aria-haspopup="dialog" aria-expanded={openedGroup !== null} onClick={show}>
      <LayoutGrid size={17} aria-hidden="true"/>
      <span>{t('选择组合')}</span>
      {active && <strong lang="ja">{active.name}</strong>}
      <ChevronDown size={15} aria-hidden="true"/>
    </button>
    <dialog ref={dialog} className="roster-group-dialog" aria-labelledby={heading}
      onClose={event => {if (!event.currentTarget.open) onOpenGroup(null);}}
      onClick={event => {if (event.target === event.currentTarget) dialog.current?.close();}}>
      <section className="roster-group-panel">
        <header><h2 id={heading}>{t('选择组合')}</h2>
          <button type="button" aria-label={t('关闭组合选择')} onClick={() => dialog.current?.close()}><X size={20}/></button>
        </header>
        {openedGroup !== null && groups.length > 0 && <GroupDeck groups={groups} members={members}
          current={openedGroup} onSelect={choose}/>}
      </section>
    </dialog>
  </>;
}
