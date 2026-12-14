import { useLayoutEffect, useRef } from 'react';
import { t } from '../i18n';
import { subtitleLines, type SubtitleMode } from '../replay/dialogue';
import type { Line } from './translations';
import './talk-caption.css';

export default function TalkCaption({
  portrait,
  name,
  line,
  translation,
  mode,
  next,
  waiting,
}: {
  portrait?: string;
  name: string;
  line: Line;
  translation: string;
  mode: SubtitleMode;
  next: () => void;
  waiting: boolean;
}) {
  const copy = useRef<HTMLSpanElement>(null);
  const { text, pairs, translated } = subtitleLines('home', mode, line.text.trimEnd(), translation.trimEnd());
  const choice = line.manager;
  // Preserve the original frame and first baseline. Fit only the copy if an
  // unusually long line, a manual break or a bilingual note needs more room.
  useLayoutEffect(() => {
    const node = copy.current!;
    const fit = () => {
      if (!node.clientWidth) return;
      node.style.removeProperty('font-size');
      let high = parseFloat(getComputedStyle(node).fontSize);
      if (node.scrollHeight <= node.clientHeight) return;
      let low = 1;
      for (let i = 0; i < 8; i++) {
        const size = (low + high) / 2;
        node.style.fontSize = size + 'px';
        if (node.scrollHeight > node.clientHeight) high = size;
        else low = size;
      }
      node.style.fontSize = low + 'px';
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node.parentElement!);
    document.fonts.addEventListener('loadingdone', fit);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', fit);
    };
  }, [line, mode, translation]);
  return (
    <button
      type="button"
      className={choice ? 'ht-choice' : 'ht-caption'}
      disabled={waiting}
      onClick={next}
      aria-label={(choice ? '' : t('下一句') + ' · ') + text}
    >
      {!choice && (
        <span className="ht-speaker" lang={translated ? 'zh-CN' : 'ja'}>
          <span>{name}</span>
        </span>
      )}
      <span
        ref={copy}
        key={line.id}
        className="ht-copy"
        data-paired={!!pairs.length}
        lang={translated ? 'zh-CN' : 'ja'}
      >
        {pairs.length
          ? pairs.map((pair, i) => (
              <span className="ht-pair" key={i}>
                {pair.source && <small lang="ja">{pair.source}</small>}
                {pair.text}
              </span>
            ))
          : text}
      </span>
      {!choice && portrait && (
        <img
          key={'cue-' + line.id}
          className="ht-cue"
          src={portrait}
          alt=""
        />
      )}
    </button>
  );
}
