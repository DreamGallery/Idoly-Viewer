import { useEffect, useRef, useState } from 'react';
import { AudioLines, Square } from 'lucide-react';
import { t } from '../i18n';
import { officialVoicePage, officialVoiceSamples } from './official-voices';

export default function RosterVoices({ idol, disabled, onActivity }: {
  idol: string; disabled: boolean; onActivity: (active: boolean) => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const attempt = useRef(0);
  const [active, setActive] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const samples = officialVoiceSamples(idol);

  useEffect(() => {
    const player = audio.current;
    if (!player) return;
    function giveWay(event: Event) {
      const other = event.target;
      if (other instanceof HTMLMediaElement && other !== player && !other.muted && other.volume > 0) player?.pause();
    }
    document.addEventListener('play', giveWay, true);
    return () => {
      document.removeEventListener('play', giveWay, true);
      player.pause();
      player.removeAttribute('src');
      player.load();
      onActivity(false);
    };
  }, [onActivity]);

  useEffect(() => {
    if (!disabled) return;
    attempt.current++;
    audio.current?.pause();
    setActive(null);
    setFailed(false);
    onActivity(false);
  }, [disabled, onActivity]);

  function finish() {
    setActive(null);
    onActivity(false);
  }

  function choose(index: number) {
    const player = audio.current;
    if (!player) return;
    const ticket = ++attempt.current;
    setFailed(false);
    if (active === index) {
      player.pause();
      finish();
      return;
    }
    player.src = samples[index].url;
    setActive(index);
    onActivity(true);
    void player.play().catch(() => {
      if (attempt.current !== ticket || audio.current !== player) return;
      setFailed(true);
      finish();
    });
  }

  if (!samples.length) return null;
  return <div className="roster-voices" role="group" aria-label={t('官网声音样本')}>
    <audio ref={audio} preload="none" onEnded={event => { if (event.currentTarget.ended) finish(); }} onPause={event => {
      if (event.currentTarget.paused) { attempt.current++; finish(); }
    }} onError={event => {
      if (event.currentTarget.error) { setFailed(true); finish(); }
    }}/>
    <AudioLines size={16} aria-hidden="true"/>
    <div className="roster-voice-buttons">{samples.map((sample, index) => {
      const number = String(index + 1).padStart(2, '0');
      const selected = active === index;
      return <button type="button" key={sample.url} disabled={disabled} onClick={() => choose(index)}
        aria-pressed={selected} aria-label={selected ? t('停止试听') : sample.kind === 'title' ? t('试听标题语音') : t('试听声音样本 {number}', {number})}>
        {selected ? <Square size={11} fill="currentColor" aria-hidden="true"/> : number}
      </button>;
    })}</div>
    {failed && <span role="status" className="roster-voice-error">{t('试听失败')} · <a href={officialVoicePage(idol)} target="_blank" rel="noopener noreferrer">{t('前往官网')}</a></span>}
  </div>;
}
