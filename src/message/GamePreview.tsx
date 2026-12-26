import { t, feedback } from '../i18n';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useVoiceClip } from '../replay/useVoiceClip';
import { attachVoice, bankVoice } from '../replay/voice-source';
import { GameIcon, GameSurface } from './GameUi';
import { GameUiImages, useGameImage, messageBackground } from './game-ui';
import type { MessageCatalog, MessageContact, MessagePhone, MessageSpeaker, MessageThread } from './types';
import type { EditablePhoneCue, MessageDraft } from './drafts';
import { messageText, resolveMessageRoute } from './data';
import GamePhoneBackground from './GamePhoneBackground';
import MessageReplyControls from './MessageReplyControls';
import { useMessagePlayback } from './useMessagePlayback';
import PhoneMessage from './PhoneMessage';
import incomingCall from './assets/incoming-call.mp3';
import { phoneTime } from './phone-editor';

// Display colors sampled from the game's call buttons.
const callButtonColors = { decline: '#df3b3a', answer: '#5053df' };

export function MessageAvatar({ src, name, className = '', decorative }: { src?: string | null; name: string; className?: string; decorative?: boolean }) {
  const [failed, setFailed] = useState('');
  return <span className={`message-avatar ${className}`} aria-hidden={decorative}>{src && failed !== src ? <img src={src} alt={name} loading="lazy" onError={() => setFailed(src)} /> : <span aria-label={name}>{name.slice(0, 1)}</span>}</span>;
}

function PhoneSubtitle({ text }: { text?: string }) {
  const frame = useRef<HTMLDivElement>(null), label = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const box = frame.current, element = label.current;
    if (!box || !element) return;
    const content = box.parentElement!;
    const fit = () => {
      // Match the space between the avatar and timer, before the caption expands.
      const budget = Math.floor(content.clientHeight * 0.07);
      let size = 16;
      element.style.fontSize = `${size}px`;
      while (size > 11 && element.offsetHeight > budget) element.style.fontSize = `${--size}px`;
      const extra = Math.max(0, element.offsetHeight - budget);
      content.style.setProperty('--call-subtitle-growth', `${extra}px`);
    };
    box.scrollTop = 0;
    fit();
    const observer = new ResizeObserver(fit); observer.observe(content);
    document.fonts.addEventListener('loadingdone', fit);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', fit);
      content.style.removeProperty('--call-subtitle-growth');
    };
  }, [text]);
  return <div ref={frame} className="message-call-subtitles">{text && <span ref={label}>{text}</span>}</div>;
}

export function PhonePreview({ phone, cues, speaker, language, onClose }: { language: 'original' | 'translation'; phone: MessagePhone; cues: EditablePhoneCue[]; speaker: MessageSpeaker; onClose: () => void }) {
  const { name, avatar, portraitUrl, enName, color } = speaker;
  const images = useContext(GameUiImages);
  const circle = useGameImage('venus_circle');
  const rectangle = useGameImage('rect');
  const audio = useRef<HTMLAudioElement>(null), close = useRef<HTMLButtonElement>(null);
  const ringtone = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false), [started, setStarted] = useState(false), [time, setTime] = useState(0), [error, setError] = useState('');
  const [answering, setAnswering] = useState(false), [closing, setClosing] = useState(false), [ended, setEnded] = useState(false);
  const [controlsReady, setControlsReady] = useState(false);
  const action = useRef({ pending: false, closing: false, disposed: false });
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const decline = useRef<HTMLButtonElement>(null);
  const playable = useVoiceClip(audio, phone.audioUrl, true);
  const connected = answering || started;
  useEffect(() => {
    if (!connected) { setControlsReady(false); return; }
    const timer = setTimeout(() => setControlsReady(true), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 726);
    return () => clearTimeout(timer);
  }, [connected]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const preview = decline.current?.closest('.message-game-panel');
    const operation = action.current;
    operation.disposed = false;
    decline.current?.focus({ preventScroll: true });
    const player = audio.current;
    const ringing = ringtone.current;
    return () => {
      operation.disposed = true; clearTimeout(closeTimer.current); player?.pause(); ringing?.pause();
      const target = previous?.isConnected && previous !== document.body ? previous : preview?.querySelector<HTMLButtonElement>('.message-history-actions [data-history="phone"]');
      if (target?.isConnected && !target.closest('[inert]')) target.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const pause = (event: Event) => {
      if (!(event.target instanceof HTMLMediaElement)) return;
      if (event.target !== audio.current) audio.current?.pause();
      if (event.target !== ringtone.current) ringtone.current?.pause();
    };
    document.addEventListener('play', pause, true);
    return () => document.removeEventListener('play', pause, true);
  }, []);
  useEffect(() => {
    const player = ringtone.current;
    if (!player || connected || closing || ended) return;
    let active = true;
    void player.play().then(() => { if (!active) player.pause(); }).catch(() => {
      // Browser audio permissions must not prevent answering the call.
    });
    return () => { active = false; player.pause(); player.currentTime = 0; };
  }, [connected, closing, ended]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const update = () => { if (audio.current) setTime(audio.current.currentTime); frame = requestAnimationFrame(update); };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const cue = cues.find(item => item.startMs <= time * 1000 && item.endMs > time * 1000);
  function finishCall() {
    if (action.current.closing) return;
    action.current.closing = true;
    ringtone.current?.pause();
    audio.current?.pause(); setClosing(true);
    closeTimer.current = setTimeout(onClose, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 330);
  }
  async function answer() {
    const player = audio.current;
    if (!player || ended || action.current.pending || action.current.closing) return;
    ringtone.current?.pause();
    action.current.pending = true; setAnswering(true); setError('');
    try {
      if (phone.audioUrl && bankVoice(phone.audioUrl)) await attachVoice(player, phone.audioUrl);
      if (action.current.disposed || action.current.closing) return;
      if (player.error) player.load();
      await player.play();
      if (action.current.disposed || action.current.closing) { player.pause(); return; }
    } catch {
      if (!action.current.disposed && !action.current.closing) setError('音频暂时无法播放，请重试。');
    } finally {
      action.current.pending = false;
      if (!action.current.disposed) setAnswering(false);
    }
  }
  useEffect(() => { if (controlsReady) close.current?.focus({ preventScroll: true }); }, [controlsReady]);
  return <div className={`message-phone-overlay${closing ? ' is-closing' : ''}${ended ? ' is-ended' : ''}`} role="dialog" aria-label={t('{name}的电话预览', { name })} onKeyDown={event => {
    if (event.key === 'Escape') finishCall();
  }}>
    <GamePhoneBackground images={images} backgroundPortraitUrl={speaker.backgroundPortraitUrl} paused={closing || ended}/>
    <div className={`message-call-stage${connected ? ' is-connected' : ''}`}>{!connected && <><span className="message-call-ripple" aria-hidden="true"><GameSurface name="venus_circle" /></span>{[0, 1, 2, 3, 4].map(index => <span key={index} className="message-call-orbit" aria-hidden="true" style={{ '--call-dot-delay': `${index * .033}s` } as CSSProperties}><span className="message-call-dot"><GameIcon name="circle" /></span></span>)}</>}<div className="message-call-content">
      <h3>{name}</h3><p className="message-call-title">{enName}</p>
      <span className="message-call-avatar" style={{ backgroundColor: color || '#333', maskImage: `url("${circle}")`, WebkitMaskImage: `url("${circle}")` }}>
        {(portraitUrl || avatar) && <img src={portraitUrl || avatar!} alt={name} style={portraitUrl ? { position: 'absolute', width: `${3000 / 620 * 100}%`, height: `${3000 / 620 * 100}%`, maxWidth: 'none', left: `${50 + (speaker.facePositionX || 0) / 620 * 100}%`, top: `${50 - (speaker.facePositionY || 0) / 620 * 100}%`, transform: 'translateX(-50%)' } : undefined} />}
      </span>
      <PhoneSubtitle text={started && !ended && cue ? messageText(cue.text, language === 'translation' ? cue.translation : undefined) : undefined} />
      <div className="message-call-waiting" role="status" aria-hidden={connected}><span>{t('来电中')}</span><span className="message-call-waiting-dots" aria-hidden="true">{[0, 1, 2].map(index => <GameIcon key={index} name="waiting_dot" />)}</span></div>
      {started && <time aria-hidden={ended}>{phoneTime(time * 1000)}</time>}
      {ended && <><span className="message-call-finish-mask" aria-hidden="true" style={{ maskImage: `url("${rectangle}")`, WebkitMaskImage: `url("${rectangle}")` }}/><span className="message-call-ended" role="status">{t('通话结束')}</span></>}
      {error && <p role="alert">{feedback(error)}</p>}
      {!phone.audioUrl && <p>{t('暂无可播放的电话音频')}</p>}
      <div className="message-call-controls">
        <button ref={decline} className="message-call-decline" disabled={connected || closing} aria-hidden={connected} tabIndex={connected ? -1 : 0} onClick={finishCall} aria-label={t('拒接电话')}><span className="message-call-button-face"><GameSurface name="venus_circle" color={callButtonColors.decline} /><GameIcon name="icon_cross" /></span></button>
        <button className="message-call-answer" disabled={!phone.audioUrl || connected || closing} aria-hidden={connected} tabIndex={connected ? -1 : 0} onClick={() => void answer()} aria-label={t('接听电话')}><span className="message-call-button-face"><GameSurface name="venus_circle" color={callButtonColors.answer} /><GameIcon name="icon_tell" /></span></button>
        <button ref={close} className="message-call-hangup" disabled={!controlsReady || closing} aria-hidden={!connected} tabIndex={connected ? 0 : -1} onClick={finishCall} aria-label={t('结束电话预览')}><span className="message-call-button-face"><GameSurface name="venus_circle" color={callButtonColors.decline} /><GameIcon name="icon_cross" /></span></button>
        {started && !ended && !playing && !answering && !closing && <button className="message-call-resume" onClick={() => void answer()} aria-label={t('继续电话')}><span className="message-call-button-face"><GameSurface name="venus_circle" color={callButtonColors.answer} /><GameIcon name="icon_tell" /></span></button>}
      </div>
    </div></div>
    <audio ref={ringtone} src={incomingCall} loop preload="auto" />
    {phone.audioUrl && <audio ref={audio} src={playable} preload="metadata" onTimeUpdate={event => setTime(event.currentTarget.currentTime)} onPlay={() => { if (action.current.closing) { audio.current?.pause(); return; } setPlaying(true); setStarted(true); }} onPause={() => setPlaying(false)} onEnded={event => { setTime(event.currentTarget.currentTime); setPlaying(false); setEnded(true); }} onError={() => { setError('音频暂时无法读取，请重试。'); setPlaying(false); }} />}
  </div>;
}

function MessageBackground() {
  const image = useGameImage('ip_bg');
  return <div className="message-original-background" data-page-mask={image} aria-hidden="true" style={{
    maskImage:`url("${image}")`,WebkitMaskImage:`url("${image}")`,
    // Keep the game's phone-sized pattern when the preview expands on wider screens.
    '--game-tile-width': `min(${messageBackground.tileSize[0] / messageBackground.referenceSize[0] * 100}cqw, ${messageBackground.tileSize[0] / 3}px)`,
    '--game-tile-height': `min(${messageBackground.tileSize[1] / messageBackground.referenceSize[0] * 100}cqw, ${messageBackground.tileSize[1] / 3}px)`,
    animationDuration: `${messageBackground.periodSeconds}s`,
  } as CSSProperties}/>;
}

export default function GamePreview({ catalog, contact, thread, draft, selectedPhone, onPhone, onHistory, onPhoneClose, language, onLanguage, covered = false }: {
  catalog: MessageCatalog; contact?: MessageContact; thread: MessageThread | null; draft: MessageDraft | null;
  selectedPhone: MessagePhone | null; onPhone: (phone: MessagePhone) => void; onPhoneClose: () => void;
  onHistory: (mode: 'message' | 'phone') => void; language: 'original' | 'translation'; onLanguage: () => void;
  covered?: boolean;
}) {
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [replay, setReplay] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    for (const child of panel.current?.children || []) {
      if (child instanceof HTMLElement) child.inert = covered || Boolean(selectedPhone && !child.classList.contains('message-phone-overlay'));
    }
  }, [covered, selectedPhone]);
  const followTail = useRef(true);
  const route = useMemo(() => {
    try { return { ...resolveMessageRoute(thread?.messages || [], thread?.rootId || null, selections), error: '' }; }
    catch (error) { return { lines: [], choices: [], choiceAt: null, error: error instanceof Error ? error.message : String(error) }; }
  }, [thread, selections]);
  const lines = useMemo(() => route.lines.filter(line => line.text || line.choiceText || line.stampUrl || line.imageUrl || line.phoneId), [route.lines]);
  const playback = useMessagePlayback(lines, replay);
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const observer = new ResizeObserver(() => { if (followTail.current) element.scrollTop = element.scrollHeight; });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = body.current;
    if (element && followTail.current) element.scrollTo({ top: element.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [playback.visible.length, playback.waiting?.id]);
  const speaker = (id: string) => catalog.speakers[id || 'user'] || { id, name: contact?.name || id, avatar: null };
  const translated = (id: string, source: string, field: 'text' | 'choiceText' = 'text') =>
    messageText(source, language === 'translation' ? draft?.messages[id]?.[field] : undefined);
  const phoneSpeaker = selectedPhone ? speaker(selectedPhone.characterId) : null;
  return <GameUiImages.Provider value={catalog.uiImages || {}}><section ref={panel} className="message-game-panel" aria-label={t('游戏消息预览')}>
    <MessageBackground/>
    <header className="message-game-heading"><GameSurface name="rect_bottom_shadow" color="#333333" /><span className="message-header-watermark-clip" aria-hidden="true"><GameIcon name="icon_Message" className="message-header-watermark" /></span><GameIcon name="icon_Message" /><h2>{contact?.name || t('消息')}</h2><button onClick={onLanguage} aria-label={t(language === 'original' ? '预览语言：原文' : '预览语言：译文')}>{language === 'original' ? t('原文') : t('译文')}</button></header>
    <div ref={body} className="message-game-body" onScroll={event => {
      const element = event.currentTarget;
      followTail.current = element.scrollHeight - element.clientHeight - element.scrollTop < 24;
    }}>
      {!thread && <div className="message-game-empty"><GameIcon name="icon_Message" /><span>{t('选择过去的交流或通话记录')}</span></div>}
      {thread && <><div className="message-game-thread"><span>{thread.title}</span><button onClick={() => { followTail.current = true; setSelections({}); setReplay(value => value + 1); }} aria-label={t('重新选择消息分支')}><GameIcon name="icon_replay" /></button></div>
        {route.error && <p role="alert">{feedback(route.error)}</p>}
        {(playback.waiting ? [...playback.visible, playback.waiting] : playback.visible).map(line => {
          const person = speaker(line.characterId), own = !line.characterId || line.characterId === 'user';
          const waiting = line.id === playback.waiting?.id;
          const phone = thread.phones.find(item => item.id === line.phoneId);
          const text = translated(line.id, line.text || line.choiceText, line.text ? 'text' : 'choiceText');
          if (!text && !line.stampUrl && !line.imageUrl && !line.phoneId) return null;
          return <div key={`${line.id}:${waiting ? 'typing' : 'message'}`} className={`message-game-line ${own ? 'is-own' : ''}`}>
            <MessageAvatar src={person.chatAvatar || person.avatar} name={person.name} />
            <div className="message-bubble-wrap">{contact?.kind === 'group' && !own && <small>{person.name}</small>}
              {waiting ? <span className="message-typing-dots" role="status" aria-label={t('{name}正在输入', { name: person.name })}>{[0, 1, 2].map(index => <GameIcon key={index} name="waiting_dot" />)}</span> : <>
                {text && <div className="message-bubble"><GameSurface name="balloon_round_44px" color={own ? '#29fd6e' : '#fff'} flip={own} /><span>{text}</span></div>}
                {line.stampUrl && <img className="message-stamp" src={line.stampUrl} alt={t('{name}的表情', { name: person.name })} loading="lazy" />}
                {line.imageUrl && <img className="message-attachment" src={line.imageUrl} alt={t('消息图片')} loading="lazy" />}
                {phone && <PhoneMessage phone={phone} onPlay={() => onPhone(phone)} />}
              </>}
              {own && <small className="message-read">{t('已读')}</small>}
            </div>
          </div>;
        })}
        {!thread.messages.length && thread.phones.map(phone => <PhoneMessage key={phone.id} phone={phone} onPlay={() => onPhone(phone)} standalone />)}
      </>}
    </div>
    <MessageReplyControls key={replay} choices={playback.complete ? route.choices : []} choiceAt={route.choiceAt} onSelect={(at, id) => { followTail.current = true; setSelections(previous => ({ ...previous, [at]: id })); }} onHistory={onHistory} translated={line => translated(line.id, line.choiceText || line.text, line.choiceText ? 'choiceText' : 'text')} />
    {selectedPhone && phoneSpeaker && <PhonePreview key={selectedPhone.id} phone={selectedPhone} cues={draft?.phones[selectedPhone.id] || selectedPhone.cues} speaker={phoneSpeaker} language={language} onClose={onPhoneClose} />}
  </section></GameUiImages.Provider>;
}
