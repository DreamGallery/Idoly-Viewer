import { t } from '../i18n';
import { useEffect, useState } from 'react';
import { GameIcon, GameSurface } from './GameUi';
import { indexedVoice } from '../replay/voice-source';
import { phoneTime } from './phone-editor';
import type { MessagePhone } from './types';

const durations = new Map<string, number>();

export default function PhoneMessage({ phone, onPlay, standalone = false }: {
  phone: MessagePhone; onPlay: () => void; standalone?: boolean;
}) {
  const { audioUrl } = phone;
  const indexed = typeof phone.durationMs === 'number' && Number.isFinite(phone.durationMs) && phone.durationMs >= 0 ? phone.durationMs : undefined;
  const [measured, setMeasured] = useState<{ url: string; duration: number } | null>(null);
  const duration = indexed ?? (audioUrl ? durations.get(audioUrl) ?? (measured?.url === audioUrl ? measured.duration : undefined) : undefined);
  useEffect(() => {
    // Older snapshots have no duration; only inspect calls already shown in the conversation.
    if (!audioUrl || indexedVoice(audioUrl) || duration !== undefined) return;
    const player = new Audio();
    const readDuration = () => {
      if (!Number.isFinite(player.duration) || player.duration <= 0) return;
      const value = Math.round(player.duration * 1000);
      durations.set(audioUrl, value);
      setMeasured({ url: audioUrl, duration: value });
    };
    player.preload = 'metadata';
    player.addEventListener('loadedmetadata', readDuration);
    player.addEventListener('durationchange', readDuration);
    player.src = audioUrl;
    return () => {
      player.removeEventListener('loadedmetadata', readDuration);
      player.removeEventListener('durationchange', readDuration);
      player.removeAttribute('src');
      player.load();
    };
  }, [audioUrl, duration]);
  const clock = duration === undefined ? '--:--' : phoneTime(duration);
  return <button className={`message-call-bubble${standalone ? ' message-standalone-phone' : ''}`} onClick={onPlay}
    aria-label={duration === undefined ? t('播放电话：{title}', { title: phone.title }) : t('播放电话：{title}，{duration}', { title: phone.title, duration: clock })}>
    <GameSurface name="balloon_round_44px" color="#fff" scale={.4} />
    <GameIcon name="icon_tell" />
    <time dateTime={duration === undefined ? undefined : `PT${Math.floor(duration / 1000)}S`}>{clock}</time>
  </button>;
}
