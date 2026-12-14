import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { t } from '../i18n';
import { usePickerDialog } from '../motion/usePickerDialog';
import { Subtitles } from './Subtitles';
import type { SubtitleMode } from './dialogue';
import type { Caption } from './timeline';

export default function LoveHistory({
  captions,
  time,
  mode,
  dismiss,
}: {
  captions: Caption[];
  time: number;
  mode: SubtitleMode;
  dismiss: () => void;
}) {
  const { dialogProps, show, close } = usePickerDialog(dismiss);
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    show();
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [show]);
  return (
    <dialog {...dialogProps} className="love-history" aria-label={t('对话记录')}>
      <ol ref={list} className="love">
        {captions.filter((line) => line.start <= time && line.name).map((line) => (
          <li key={line.id}>
            <Subtitles caption={line} format="love" mode={mode} inHistory />
          </li>
        ))}
      </ol>
      <button type="button" onClick={close} aria-label={t('关闭记录')}>
        <X />
      </button>
    </dialog>
  );
}
