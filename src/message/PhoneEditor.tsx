import { t, feedback } from '../i18n';
import { useVoiceClip } from '../replay/useVoiceClip';
import { attachVoice, bankVoice } from '../replay/voice-source';
import { messageText } from './data';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { AlertCircle, Download, Pause, Play, Plus, Repeat2, Scissors, SkipBack, Trash2 } from 'lucide-react';
import { cueIssues, exportPhoneJson, exportPhoneSrt, phoneTime, splitPhoneCue, type PhoneEditorCue } from './phone-editor';
import './phone-editor.css';

export interface PhoneEditorProps {
  phoneId: string;
  assetId?: string;
  active?: boolean;
  audioUrl: string | null;
  cues: PhoneEditorCue[];
  onChange: (cues: PhoneEditorCue[]) => void;
  onPreview?: () => void;
}

export default function PhoneEditor({ phoneId, assetId, active = true, audioUrl, cues, onChange, onPreview }: PhoneEditorProps) {
  const audio = useRef<HTMLAudioElement>(null);
  const playable = useVoiceClip(audio, audioUrl, true);
  const timeline = useRef<HTMLDivElement>(null);
  const timelineScroll = useRef<HTMLDivElement>(null);
  const cueList = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<number, HTMLTextAreaElement>());
  const rangeEnd = useRef<number | null>(null), rangeStart = useRef(0), repeatRef = useRef(false);
  const loadGeneration = useRef(0);
  const [time, setTime] = useState(0), [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false), [loading, setLoading] = useState(false), [audioError, setAudioError] = useState('');
  const [speed, setSpeed] = useState(1), [repeat, setRepeat] = useState(false), [selected, setSelected] = useState(0);
  const [zoom, setZoom] = useState(1), [notice, setNotice] = useState('');
  const latest = useRef({ cues, onChange });
  latest.current = { cues, onChange };
  const total = Math.max(duration, ...cues.map(cue => Number.isFinite(cue.endMs) ? cue.endMs : 0), 1000);
  const pixelsPerSecond = 20 * zoom;
  const ticks = useMemo(() => {
    const step = [1, 2, 5, 10].find(seconds => seconds * pixelsPerSecond >= 100)! * 1000;
    const marks = Array.from({ length: Math.floor(total / step) + 1 }, (_, index) => index * step);
    return [...marks.filter(value => value === 0 || (total - value) / 1000 * pixelsPerSecond >= 60), total];
  }, [total, pixelsPerSecond]);
  const issues = cueIssues(cues, duration);
  const activeCue = cues.findIndex(cue => cue.startMs <= time && time < cue.endMs);

  useEffect(() => { if (!active) audio.current?.pause(); }, [active]);

  useEffect(() => {
    const viewport = timelineScroll.current;
    if (!viewport) return;
    const scroll = (event: WheelEvent) => {
      // Keep trackpad horizontal scrolling and browser pinch zoom native.
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.deltaX || !event.deltaY) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientWidth : 1;
      const next = Math.max(0, Math.min(viewport.scrollWidth - viewport.clientWidth, viewport.scrollLeft + event.deltaY * unit));
      if (next === viewport.scrollLeft) return;
      event.preventDefault();
      viewport.scrollLeft = next;
    };
    viewport.addEventListener('wheel', scroll, { passive: false });
    return () => viewport.removeEventListener('wheel', scroll);
  }, []);

  useEffect(() => {
    const player = audio.current;
    const generation = ++loadGeneration.current;
    setTime(0); setDuration(0); setPlaying(false); setLoading(false); setAudioError(''); setSelected(0); setNotice('');
    rangeEnd.current = null;
    return () => { loadGeneration.current = generation + 1; player?.pause(); };
  }, [phoneId, audioUrl]);

  useEffect(() => {
    const player = audio.current;
    if (player) player.playbackRate = speed;
  }, [speed, audioUrl]);

  useEffect(() => {
    repeatRef.current = repeat;
  }, [repeat]);

  useEffect(() => {
    const pauseForOtherAudio = (event: Event) => {
      if (event.target instanceof HTMLMediaElement && event.target !== audio.current) audio.current?.pause();
    };
    document.addEventListener('play', pauseForOtherAudio, true);
    return () => document.removeEventListener('play', pauseForOtherAudio, true);
  }, []);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const update = () => {
      const player = audio.current;
      if (!player || player.paused) return;
      const current = player.currentTime * 1000;
      setTime(current);
      if (rangeEnd.current !== null && current >= rangeEnd.current) {
        if (repeatRef.current) player.currentTime = rangeStart.current / 1000;
        else { player.pause(); setTime(rangeEnd.current); }
      }
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  function updateCue(index: number, patch: Partial<PhoneEditorCue>) {
    const state = latest.current;
    state.onChange(state.cues.map((cue, i) => i === index ? { ...cue, ...patch } : cue));
    setNotice('');
  }

  async function play(from?: number, to?: number) {
    const player = audio.current;
    if (!player || !audioUrl) return;
    const generation = loadGeneration.current;
    setLoading(true); setAudioError('');
    rangeStart.current = from ?? 0;
    rangeEnd.current = to ?? null;
    try {
      if (bankVoice(audioUrl)) await attachVoice(player, audioUrl);
      if (generation !== loadGeneration.current || player !== audio.current) return;
      if (player.error) player.load();
      player.playbackRate = speed;
      if (from !== undefined) player.currentTime = from / 1000;
      await player.play();
    } catch (error) {
      if (generation === loadGeneration.current && !(error instanceof DOMException && error.name === 'AbortError')) {
        setAudioError('音频暂时无法播放，请重试。');
      }
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }

  function seek(milliseconds: number) {
    rangeEnd.current = null;
    const value = Math.max(0, Math.min(duration || total, milliseconds));
    if (audio.current) audio.current.currentTime = value / 1000;
    setTime(value);
  }

  function revealCue(index: number, focus = false) {
    const input = rows.current.get(index), list = cueList.current;
    if (!input || !list) return;
    if (focus) input.focus({ preventScroll: true });
    const row = focus ? input : input.closest('.phone-cue') || input;
    const bounds = row.getBoundingClientRect(), viewport = list.getBoundingClientRect();
    const top = bounds.top - viewport.top + list.scrollTop;
    const bottom = bounds.bottom - viewport.top + list.scrollTop;
    const target = bounds.height > list.clientHeight || top < list.scrollTop
      ? top : bottom > list.scrollTop + list.clientHeight ? bottom - list.clientHeight : list.scrollTop;
    list.scrollTo({ top: target, behavior: focus || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  function addCue() {
    const startMs = Math.round(time);
    const endMs = duration ? Math.min(duration, startMs + 2000) : startMs + 2000;
    if (endMs - startMs < 100) { setNotice('请先将播放位置移到音频结束之前。'); return; }
    const next = [...cues];
    const after = next.findIndex(cue => cue.startMs > startMs);
    const index = after < 0 ? next.length : after;
    next.splice(index, 0, { startMs, endMs, text: '', translation: '' });
    onChange(next); setSelected(index); setNotice('');
    requestAnimationFrame(() => revealCue(index, true));
  }

  function split(index: number) {
    const cue = cues[index];
    const input = rows.current.get(index);
    const result = splitPhoneCue(cue, time, input?.selectionStart ?? (cue.translation || '').length);
    if (!result) { setNotice('将播放位置移到这一句内部，再按译文光标位置分句。'); return; }
    onChange([...cues.slice(0, index), ...result, ...cues.slice(index + 1)]);
    setSelected(index + 1); setNotice('');
    requestAnimationFrame(() => revealCue(index + 1, true));
  }

  function remove(index: number) {
    audio.current?.pause();
    rangeEnd.current = null;
    onChange(cues.filter((_, i) => i !== index));
    setSelected(Math.max(0, Math.min(index, cues.length - 2)));
    setNotice('');
  }

  function drag(event: PointerEvent<HTMLButtonElement>, index: number, edge: 'start' | 'end' | 'move') {
    if (event.button !== 0 || (event.pointerType === 'touch' && edge === 'move')) return;
    event.stopPropagation();
    const element = event.currentTarget, track = timeline.current;
    if (!track) return;
    const initial = { ...cues[index] }, origin = event.clientX, width = track.getBoundingClientRect().width;
    const scrollOrigin = timelineScroll.current?.scrollLeft || 0;
    setSelected(index);
    element.setPointerCapture(event.pointerId);
    const move = (pointer: globalThis.PointerEvent) => {
      const offset = pointer.clientX - origin + (timelineScroll.current?.scrollLeft || 0) - scrollOrigin;
      const delta = Math.round(offset / width * total / 10) * 10;
      if (edge === 'start') updateCue(index, { startMs: Math.max(0, Math.min(initial.endMs - 100, initial.startMs + delta)) });
      else if (edge === 'end') updateCue(index, { endMs: Math.max(initial.startMs + 100, Math.min(duration || total, initial.endMs + delta)) });
      else {
        const startMs = Math.max(0, Math.min((duration || total) - (initial.endMs - initial.startMs), initial.startMs + delta));
        updateCue(index, { startMs, endMs: startMs + initial.endMs - initial.startMs });
      }
    };
    const finish = () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', finish);
      element.removeEventListener('pointercancel', finish);
      element.removeEventListener('lostpointercapture', finish);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', finish);
    element.addEventListener('pointercancel', finish);
    element.addEventListener('lostpointercapture', finish);
  }

  function download(kind: 'srt' | 'json') {
    try {
      const text = kind === 'srt' ? exportPhoneSrt(cues, duration) : exportPhoneJson(cues, duration);
      const url = URL.createObjectURL(new Blob([text], { type: kind === 'srt' ? 'application/x-subrip;charset=utf-8' : 'application/json;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url; link.download = `${assetId || phoneId}.${kind}`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('');
    } catch (error) { setNotice(error instanceof Error ? error.message : '导出失败。'); }
  }

  return <div className="phone-editor">
    <audio ref={audio} key={audioUrl} src={playable} preload="metadata"
      onLoadedMetadata={event => { const value = event.currentTarget.duration; if (Number.isFinite(value)) setDuration(Math.round(value * 1000)); }}
      onTimeUpdate={event => setTime(event.currentTarget.currentTime * 1000)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onEnded={() => {
        if (repeatRef.current && rangeEnd.current !== null) void play(rangeStart.current, rangeEnd.current);
        else { setPlaying(false); rangeEnd.current = null; }
      }}
      onWaiting={() => setLoading(true)} onPlaying={() => setLoading(false)}
      onError={() => { if (audioUrl) { setAudioError('音频暂时无法播放，请重试。'); setLoading(false); setPlaying(false); } }}/>
    <section className="phone-audio-panel" aria-label={t('电话音频与时间轴')}>
      <p className="phone-asr-notice" role="note"><AlertCircle size={14} aria-hidden="true"/><span>{t('字幕时间与文本由 ASR 模型导出，仍需逐句听译、校对。')}</span></p>
      <div className="phone-transport">
        <button type="button" className="phone-play" aria-label={t(playing ? '暂停电话音频' : '播放电话音频')} disabled={!audioUrl} onClick={() => { if (playing) audio.current?.pause(); else void play(); }}>{playing ? <Pause size={17}/> : <Play size={17}/>}</button>
        <button type="button" className="phone-icon-button" aria-label={t('后退三秒')} disabled={!audioUrl} onClick={() => seek(time - 3000)}><SkipBack size={16}/></button>
        <span className="phone-clock">{phoneTime(time)} <span>/ {duration ? phoneTime(duration) : '—:—'}</span></span>
        <label className="phone-speed"><span className="phone-sr-only">{t('播放速度')}</span><select aria-label={t('电话播放速度')} value={speed} onChange={event => setSpeed(Number(event.target.value))}>{[0.5, 0.75, 1, 1.25, 1.5].map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
        <button type="button" className="phone-icon-button" aria-label={t('循环试听所选字幕')} aria-pressed={repeat} onClick={() => setRepeat(value => !value)}><Repeat2 size={17}/></button>
      </div>
      <input className="phone-seek" aria-label={t('电话音频播放位置')} type="range" min={0} max={total} step={10} value={Math.min(time, total)} disabled={!audioUrl} onChange={event => seek(Number(event.target.value))}/>
      <div ref={timelineScroll} className="phone-timeline-scroll" role="region" aria-label={t('电话字幕时间轴')} tabIndex={0}>
        <div className="phone-timeline" style={{ width: `${total / 1000 * pixelsPerSecond + 8}px` }}>
          <div className="phone-ruler" aria-hidden="true">{ticks.map(value => <span key={value} style={{ left: `${value / total * 100}%` }}>{phoneTime(value)}</span>)}</div>
          <div ref={timeline} className="phone-regions" style={{ backgroundSize: `${5 * pixelsPerSecond}px 100%` }}>
            {cues.map((cue, index) => <div key={index} className={`phone-region${index === selected ? ' is-selected' : ''}${index === activeCue ? ' is-playing' : ''}${issues.has(index) ? ' has-error' : ''}`} style={{ left: `${Math.max(0, cue.startMs) / total * 100}%`, width: `${Math.max(100, cue.endMs - cue.startMs) / total * 100}%` }}>
              <button type="button" className="phone-region-body" aria-label={t('选择第 {index} 句，{start} 至 {end}', { index: index + 1, start: phoneTime(cue.startMs, true), end: phoneTime(cue.endMs, true) })} aria-pressed={index === selected} onFocus={() => setSelected(index)} onClick={() => { setSelected(index); revealCue(index); }} onPointerDown={event => drag(event, index, 'move')}>{index + 1}</button>
              {index === selected && <>{(['start', 'end'] as const).map(edge => <button type="button" key={edge} className={`phone-region-handle is-${edge}`} aria-label={t(edge === 'start' ? '调整第 {index} 句开始时间' : '调整第 {index} 句结束时间', { index: index + 1 })} onPointerDown={event => drag(event, index, edge)} onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                event.preventDefault();
                const step = (event.shiftKey ? 1000 : 100) * (event.key === 'ArrowLeft' ? -1 : 1);
                if (edge === 'start') updateCue(index, { startMs: Math.max(0, Math.min(cue.endMs - 100, cue.startMs + step)) });
                else updateCue(index, { endMs: Math.max(cue.startMs + 100, Math.min(duration || total, cue.endMs + step)) });
              }}/>)}</>}
            </div>)}
            <span className="phone-playhead" style={{ left: `${time / total * 100}%` }} aria-hidden="true"/>
          </div>
        </div>
      </div>
      <div className="phone-timeline-tools"><span>{t('{count} 句', { count: cues.length })}</span><label>{t('缩放')}<input aria-label={t('字幕时间轴缩放')} type="range" min={1} max={4} step={0.5} value={zoom} onChange={event => setZoom(Number(event.target.value))}/></label></div>
      {audioError ? <p className="phone-error" role="status">{feedback(audioError)}<button type="button" onClick={() => void play()}>{t('重试')}</button></p> : !audioUrl ? <p className="phone-audio-state">{t('音频暂未收录')}</p> : loading ? <span className="phone-sr-only" role="status">{t('正在读取音频…')}</span> : null}
    </section>
    <div className="phone-edit-tools">
      <button type="button" aria-label={t('添加字幕')} onClick={addCue}><Plus size={14}/>{t('添加')}</button>
      {onPreview && <button type="button" aria-label={t('预览电话')} disabled={issues.size > 0} onClick={() => { audio.current?.pause(); onPreview(); }}><Play size={14}/>{t('预览')}</button>}
      <button type="button" aria-label={t('导出 SRT')} disabled={!cues.length || issues.size > 0} onClick={() => download('srt')}><Download size={14}/>SRT</button>
      <button type="button" aria-label={t('导出 JSON')} disabled={!cues.length || issues.size > 0} onClick={() => download('json')}><Download size={14}/>JSON</button>
    </div>
    {notice && <p className="phone-notice" role="status">{feedback(notice)}</p>}
    <div ref={cueList} className="phone-cue-list" role="region" aria-label={t('电话字幕列表')} tabIndex={0}>
      {!cues.length && <div className="phone-no-cues">{t('暂无字幕，可听取音频后添加。')}</div>}
      {cues.map((cue, index) => <section key={index} className={`phone-cue${index === selected ? ' is-selected' : ''}${index === activeCue && playing ? ' is-playing' : ''}`} onFocus={() => setSelected(index)} aria-label={t('第 {index} 句电话字幕', { index: index + 1 })}>
        <div className="phone-cue-heading"><span className="phone-cue-number">{String(index + 1).padStart(2, '0')}</span>
          <label><span className="phone-sr-only">{t('第 {index} 句开始时间（秒）', { index: index + 1 })}</span><input type="number" min={0} step={0.01} value={Number((cue.startMs / 1000).toFixed(3))} onChange={event => { if (event.target.value !== '') updateCue(index, { startMs: Math.round(Number(event.target.value) * 1000) }); }}/></label><span className="phone-time-arrow">→</span>
          <label><span className="phone-sr-only">{t('第 {index} 句结束时间（秒）', { index: index + 1 })}</span><input type="number" min={0} step={0.01} value={Number((cue.endMs / 1000).toFixed(3))} onChange={event => { if (event.target.value !== '') updateCue(index, { endMs: Math.round(Number(event.target.value) * 1000) }); }}/></label><span className="phone-unit">s</span>
          <button type="button" className="phone-icon-button" aria-label={t('试听第 {index} 句', { index: index + 1 })} disabled={!audioUrl || issues.has(index)} onClick={() => { setSelected(index); void play(cue.startMs, cue.endMs); }}><Play size={14}/></button>
        </div>
        {cue.text && <p className="phone-source" lang="ja">{messageText(cue.text)}</p>}
        <textarea ref={element => { if (element) rows.current.set(index, element); else rows.current.delete(index); }} aria-label={t('第 {index} 句电话译文', { index: index + 1 })} rows={2} value={cue.translation || ''} placeholder={t('填写电话译文')} onChange={event => updateCue(index, { translation: event.target.value })}/>
        <div className="phone-cue-actions"><button type="button" onClick={() => split(index)}><Scissors size={13}/>{t('在播放位置分句')}</button><button type="button" className="phone-delete" aria-label={t('删除第 {index} 句字幕', { index: index + 1 })} onClick={() => remove(index)}><Trash2 size={13}/></button></div>
        {issues.has(index) && <p className="phone-error" role="status">{feedback(issues.get(index) || '')}</p>}
      </section>)}
    </div>
  </div>;
}
