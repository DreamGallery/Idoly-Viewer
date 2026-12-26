import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, type LucideIcon } from 'lucide-react';
import { t } from '../i18n';
import { activeSlide } from '../motion/entrance';
import { replayAsset } from '../shared/replay-assets';
import './fitting-select.css';

type Item = { value: string; label: string; icon?: string; avatar?: string; detail?: string; group?: string };
type Props = {
  id: string;
  label: string;
  value: string;
  items: Item[];
  symbol?: LucideIcon;
  searchable?: boolean;
  compact?: boolean;
  children?: ReactNode;
  onChange: (value: string) => void;
};

function Icon({ item }: { item: Item }) {
  const src = item.avatar || (item.icon && replayAsset('fitting/' + item.icon + '.png'));
  return src ? (
    <img
      key={src}
      className={item.avatar ? 'fitting-avatar' : undefined}
      src={src}
      alt=""
      loading="lazy"
      onError={(event) => {
        event.currentTarget.hidden = true;
      }}
    />
  ) : null;
}

export default function FittingSelect({
  id,
  label,
  value,
  items: options,
  symbol: SymbolIcon,
  searchable,
  compact,
  children,
  onChange,
}: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusSearch = useRef(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<number>();
  const [pointing, setPointing] = useState(false);
  const selected = Math.max(
    0,
    options.findIndex((item) => item.value === value)
  );
  const current = options[selected];
  const open = cursor !== undefined;
  const [present, setPresent] = useState(false);
  const term = query.toLowerCase().replace(/\s/g, '');
  const items = term
    ? options.filter(
        (item) =>
          item.label.toLowerCase().replace(/\s/g, '').includes(term) ||
          item.value.toLowerCase().includes(term)
      )
    : options;
  const prefix = useRef({ text: '', last: 0 });

  useLayoutEffect(() => {
    if (!open) {
      const list = menu.current;
      if (!list) return;
      // Keep the rendered results stable during exit. A quick reopen cancels cleanup.
      list.inert = true;
      let cancelled = false;
      const remove = () => {
        if (cancelled) return;
        setPresent(false);
        setPointing(false);
        setQuery('');
      };
      const exit = list.getAnimations();
      if (exit.length) void Promise.allSettled(exit.map((a) => a.finished)).then(remove);
      else remove();
      return () => { cancelled = true; };
    }
    setPresent(true);
    const anchor = trigger.current!,
      list = menu.current!;
    list.inert = false;
    let anchorTop: number;
    function position() {
      // The action row reserves space for play/pause. Keep its menu aligned
      // with the full field, just like the outfit and expression menus.
      const rect = anchor.parentElement!.getBoundingClientRect();
      anchorTop = rect.top;
      const below = innerHeight - rect.bottom - 12,
        above = rect.top - 12;
      const up = below < 260 && above > below;
      const width = Math.min(innerWidth - 16, compact ? rect.width : Math.max(285, rect.width));
      const space = up ? above : below;
      list.dataset.side = up ? 'above' : 'below';
      Object.assign(list.style, {
        width: width + 'px',
        left: Math.max(8, Math.min(rect.right - width, innerWidth - width - 8)) + 'px',
        maxHeight: compact
          ? `min(calc(8 * var(--option-height) + 10px), ${space}px)`
          : Math.min(360, space) + 'px',
        bottom: up ? innerHeight - rect.top + 5 + 'px' : 'auto',
        top: up ? 'auto' : rect.bottom + 5 + 'px',
      });
    }
    position();
    // A fast tap can open the menu while its panel is still sliding in. The
    // menu lives outside that panel, so follow the anchor until it settles.
    const slide = activeSlide(anchor.closest('.mv-panel'));
    let frame = 0;
    if (slide) {
      const follow = () => {
        position();
        if (slide.playState === 'running') frame = requestAnimationFrame(follow);
      };
      frame = requestAnimationFrame(follow);
    }
    if (focusSearch.current) {
      focusSearch.current = false;
      list.querySelector('input')?.focus({ preventScroll: true });
    }
    const close = (e: Event) => {
      if (!list.contains(e.target as Node) && !anchor.contains(e.target as Node)) setCursor(undefined);
    };
    const scroll = (e: Event) => {
      // Focusing a control near the fold may queue a scroll before the click.
      // Ignore that stale event, and keep the search open as the keyboard appears.
      if (list.contains(e.target as Node)) return;
      if (Math.abs(anchor.parentElement!.getBoundingClientRect().top - anchorTop) < 1) return;
      if (list.contains(document.activeElement)) position();
      else close(e);
    };
    window.addEventListener('resize', position);
    window.addEventListener('scroll', scroll, true);
    document.addEventListener('pointerdown', close, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', scroll, true);
      document.removeEventListener('pointerdown', close, true);
    };
  }, [open, compact]);
  useEffect(() => {
    if (cursor === undefined) return;
    const active = menu.current?.querySelector('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [cursor, query]);
  function pick(index: number) {
    setCursor(undefined);
    if (items[index]) onChange(items[index].value);
    trigger.current?.focus({ preventScroll: true });
  }
  function keydown(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    setPointing(false);
    if (
      e.target instanceof HTMLInputElement &&
      !['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Enter', 'Escape', 'Tab'].includes(e.key)
    )
      return;
    if (!items.length && !['Escape', 'Tab'].includes(e.key)) return;
    const index = cursor ?? selected;
    switch (e.key) {
      case 'ArrowDown':
        setCursor(Math.min(items.length - 1, index + 1));
        break;
      case 'ArrowUp':
        setCursor(Math.max(0, index - 1));
        break;
      case 'PageDown':
      case 'PageUp': {
        const height = menu.current?.querySelector('[role="listbox"]')?.clientHeight ?? 300;
        const rows = Math.max(1, Math.floor(height / 42));
        const next = index + (e.key === 'PageDown' ? rows : -rows);
        setCursor(Math.min(items.length - 1, Math.max(0, next)));
        break;
      }
      case 'Home':
        setCursor(0);
        break;
      case 'End':
        setCursor(items.length - 1);
        break;
      case 'Enter':
      case ' ':
        if (open) pick(index);
        else {
          focusSearch.current = !!searchable;
          setCursor(selected);
        }
        break;
      case 'Escape':
        if (!open) return; // Let the next Escape dismiss the containing dialog.
        if (query && e.target instanceof HTMLInputElement) {
          setQuery('');
          setCursor(0);
          break;
        }
        setCursor(undefined);
        trigger.current?.focus({ preventScroll: true });
        break;
      case 'Tab':
        if (open) pick(index);
        return;
      default: {
        if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
        const now = performance.now();
        const text = (now - prefix.current.last < 700 ? prefix.current.text : '') + e.key.toLowerCase();
        prefix.current = { text, last: now };
        const match = items.findIndex((item) => item.label.toLowerCase().includes(text));
        if (match >= 0) setCursor(match);
      }
    }
    e.preventDefault();
    e.stopPropagation();
  }
  if (!current) return null;
  return (
    <>
      <label id={id + '-label'} htmlFor={id} hidden={compact}>
        {label}
      </label>
      <div className="fitting-field">
        <button
          ref={trigger}
          type="button"
          role="combobox"
          id={id}
          className="fitting-select"
          title={current.label}
          aria-labelledby={id + '-label'}
          aria-expanded={open}
          aria-controls={open ? id + '-options' : undefined}
          aria-activedescendant={open && items.length ? id + '-' + cursor : undefined}
          disabled={options.length <= 1}
          onClick={(event) => {
            // WebKit does not always focus a button on tap. The combobox
            // needs the first Escape before the dialog handles the next one.
            if (!open) event.currentTarget.focus({ preventScroll: true });
            setCursor(open ? undefined : selected);
          }}
          onKeyDown={keydown}
          onBlur={(e) => {
            if (!menu.current?.contains(e.relatedTarget)) setCursor(undefined);
          }}
        >
          {SymbolIcon ? (
            <SymbolIcon className="fitting-symbol" size={19} aria-hidden="true" />
          ) : (
            <Icon item={current} />
          )}
          <span>{current.label}</span>
          <ChevronDown size={16} />
        </button>
        {children}
      </div>
      {(open || present) &&
        createPortal(
          <div
            ref={menu}
            className="fitting-menu"
            data-closing={!open || undefined}
            onMouseDown={(e) => {
              if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
            }}
          >
            {searchable && (
              <div className="fitting-search">
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  aria-label={t('搜索名称或编号')}
                  placeholder={t('搜索名称或编号')}
                  aria-controls={id + '-options'}
                  aria-activedescendant={items.length ? id + '-' + cursor : undefined}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setCursor(0);
                  }}
                  onBlur={(e) => {
                    if (e.relatedTarget !== trigger.current && !menu.current?.contains(e.relatedTarget))
                      setCursor(undefined);
                  }}
                  onKeyDown={keydown}
                />
              </div>
            )}
            <div
              role="listbox"
              id={id + '-options'}
              aria-labelledby={id + '-label'}
              data-pointing={pointing || undefined}
              onPointerMove={(e) => {
                // Hover changes the highlight only. Tab still commits the keyboard cursor.
                if (!pointing && e.pointerType !== 'touch') setPointing(true);
              }}
              onPointerLeave={() => setPointing(false)}
            >
              {items.map((item, i) => (
                <Fragment key={item.value}>
                  {item.group && item.group !== items[i - 1]?.group && (
                    <div className="fitting-group" aria-hidden="true">
                      {item.group}
                    </div>
                  )}
                  <div
                    id={id + '-' + i}
                    role="option"
                    aria-selected={current.value === item.value}
                    data-active={cursor === i}
                    onClick={() => pick(i)}
                  >
                    <Icon item={item} />
                    <span>
                      {item.label}
                      {item.detail && <small>{item.detail}</small>}
                    </span>
                    {current.value === item.value && <Check size={16} />}
                  </div>
                </Fragment>
              ))}
            </div>
            {!items.length && (
              <div className="fitting-empty" role="status">
                {t('没有匹配的选项')}
              </div>
            )}
          </div>,
          // Native modal dialogs make portals outside the dialog inert.
          trigger.current?.closest('dialog') ?? document.body
        )}
    </>
  );
}
