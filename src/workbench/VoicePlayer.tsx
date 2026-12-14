import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Play, Pause } from 'lucide-react';
import { t } from '../i18n';
import { useVoiceClip } from '../replay/useVoiceClip';
import { attachVoice, bankVoice } from '../replay/voice-source';

type Props = {
  clips: { url: string; label: string }[];
  row: number;
  active: boolean;
  select: (row: number | null) => void;
};

export function VoicePlayer({ clips, row, active, select }: Props) {
  const [selected, setSelected] = useState(0);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const player = useRef<HTMLAudioElement>(null);
  const requested = useRef(false);
  const url = (clips[selected] || clips[0]).url;
  const playable = useVoiceClip(player, active ? url : null, false);

  const play = useCallback(async (audio: HTMLAudioElement) => {
    try {
      if (bankVoice(url)) await attachVoice(audio, url);
      if (player.current !== audio) return;
      if (audio.error) audio.load();
      await audio.play();
    } catch (error) {
      if (player.current !== audio) return;
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFailed(true);
      setPlaying(false);
      setLoading(false);
    }
  }, [url]);

  // Only mount a media element for the selected row. A remount caused by
  // changing a filter must not restart playback without a new user gesture.
  useLayoutEffect(() => {
    if (requested.current && player.current) {
      requested.current = false;
      void play(player.current);
    }
  }, [active, play]);

  function toggle() {
    const audio = player.current;
    if (audio && (loading || !audio.paused)) {
      audio.pause();
      if (loading) select(null);
      setPlaying(false);
      setLoading(false);
      return;
    }
    setFailed(false);
    setPlaying(false);
    setLoading(true);
    if (audio) void play(audio);
    else {
      requested.current = true;
      select(row);
    }
  }

  const running = active && (playing || loading);
  return (
    <div className="work-voice">
      {clips.length > 1 && (
        <select
          aria-label={t('第 {row} 条台词语音版本', { row })}
          value={selected}
          onChange={(e) => {
            if (active) select(null);
            setSelected(Number(e.target.value));
            setFailed(false);
            setTime(0);
            setDuration(0);
          }}
        >
          {clips.map((c, i) => (
            <option key={c.url} value={i}>{t('语音 {index}', { index: i + 1 })}</option>
          ))}
        </select>
      )}
      {active && (
        <audio
          ref={player}
          key={url}
          preload="none"
          src={playable}
          onPlay={() => setPlaying(true)}
          onPause={() => { setPlaying(false); setLoading(false); }}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            const audio = e.currentTarget;
            setDuration(audio.duration);
            if (time > 0 && time < audio.duration) audio.currentTime = time;
          }}
          onWaiting={(e) => { if (!e.currentTarget.paused) setLoading(true); }}
          onPlaying={() => setLoading(false)}
          onError={() => { setFailed(true); setPlaying(false); setLoading(false); }}
        />
      )}
      <div className="work-voice-controls">
        <button
          className="work-voice-toggle"
          type="button"
          title={t(running ? '暂停语音' : '播放语音')}
          aria-label={t(running ? '暂停第 {row} 条语音' : '播放第 {row} 条语音', { row })}
          onClick={toggle}
        >
          {running ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        </button>
        {duration > 0 && (
          <>
            <input
              type="range"
              aria-label={t('第 {row} 条语音进度', { row })}
              min={0}
              max={duration}
              step={0.05}
              value={time}
              onChange={(e) => {
                const value = Number(e.target.value);
                setTime(value);
                if (player.current) player.current.currentTime = value;
              }}
            />
            <span>{t('{current} / {total} 秒', { current: time.toFixed(1), total: duration.toFixed(1) })}</span>
          </>
        )}
      </div>
      {active && loading && !failed && <span className="work-voice-loading" role="status">{t('正在读取语音…')}</span>}
      {failed && <small role="status">{t('语音暂时无法读取，点击播放重试。')}</small>}
    </div>
  );
}
