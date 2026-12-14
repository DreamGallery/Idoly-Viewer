import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { GameIcon, GameSurface } from './GameUi';
import type { MessageLine } from './types';

export default function MessageReplyControls({ choices, choiceAt, onSelect, onHistory, translated }: {
  choices: MessageLine[];
  choiceAt: string | null;
  onSelect: (at: string, id: string) => void;
  onHistory: (mode: 'message' | 'phone') => void;
  translated: (line: MessageLine) => string;
}) {
  const [menu, setMenu] = useState<{ at: string; choices: MessageLine[] } | null>(null);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), replies = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) replies.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    else if (wasOpen.current) trigger.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  return <div className={`message-game-controls${open ? ' is-selecting' : ''}`} onKeyDown={event => {
    if (event.key === 'Escape') setOpen(false);
  }}>
    <div className="message-game-footer">
      <div className="message-history-actions" aria-hidden={open}>
        <button disabled={open} aria-haspopup="dialog" data-history="phone" aria-label={t('通话记录')} onClick={() => onHistory('phone')}><GameIcon name="icon_tell" /></button>
        <button disabled={open} aria-haspopup="dialog" data-history="message" aria-label={t('过去的交流')} onClick={() => onHistory('message')}><GameIcon name="icon_Message" /></button>
      </div>
      <button ref={trigger} className="message-select-button" disabled={!open && choices.length === 0} aria-expanded={open} aria-controls="message-reply-choices" onClick={() => {
        if (open) { setOpen(false); return; }
        if (choiceAt && choices.length) { setMenu({ at: choiceAt, choices }); setOpen(true); }
      }}>
        <GameSurface name="selectable_message_mask" scale="height" color="rgba(0,0,0,.384)" />
        <span className="message-select-highlight"><GameSurface name="selectable_message_mask" scale="height" color="#fff" /></span>
        <span className="message-select-label">{t('选择消息')}</span>
      </button>
      <button className="message-choice-close" aria-label={t('关闭回复选项')} aria-hidden={!open} tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}><GameIcon name="x_mark" /></button>
    </div>
    <div className="message-choices-reveal" aria-hidden={!open}>
      <div className="message-choices-clip">
        <div ref={replies} id="message-reply-choices" className="message-game-choices" aria-label={t('选择回复')}>
          {menu?.choices.map(line => <button key={line.id} disabled={!open} onClick={() => {
            setOpen(false);
            onSelect(menu.at, line.id);
          }}>
            <span className="message-choice-highlight"><GameSurface name="selectable_message_mask" scale="height" color="rgba(255,255,255,.118)" /></span>
            <GameSurface name="selectable_message_background" scale="height" />
            <span>{translated(line)}</span>
          </button>)}
        </div>
      </div>
    </div>
  </div>;
}
