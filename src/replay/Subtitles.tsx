import { memo, useContext, useEffect, useState } from 'react';
import type { CaptureSubtitles } from './motion';
import { t } from '../i18n';
import { speakerNames } from './caption-assets';
import { dialogue, playerInitial, subtitleLines, usesLoveName, type DialogueFormat, type SubtitleMode } from './dialogue';
import { loveSpeakerAvatar } from '../shared/speaker-avatars';
import { EpisodeImages, LoveColors } from './useStoryOpening';
import { usePlayerName } from './usePlayerName';
import type { Caption } from './timeline';
import WideTranslation from './WideTranslation';

export function SubtitleSelector({ mode, set }: { mode: SubtitleMode; set: (mode: SubtitleMode) => void }) {
  return (
    <select
      className="replay-subtitles"
      aria-label={t('字幕显示')}
      value={mode}
      onChange={(e) => set(e.target.value as SubtitleMode)}
    >
      <option value="original">{t('原文')}</option>
      <option value="translation">{t('译文')}</option>
      <option value="bilingual">{t('原文＋译文')}</option>
    </select>
  );
}

function useSpeaker(name: string, translated: boolean, player?: string) {
  const [names, set] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!translated) return;
    let active = true;
    void speakerNames().then((items) => {
      if (active) set(items);
    });
    return () => {
      active = false;
    };
  }, [translated]);
  return dialogue(translated ? names[name] || name : name, player);
}

export const Subtitles = memo(function Subtitles({
  caption,
  format,
  mode,
  capture,
  inHistory,
}: {
  caption: Caption;
  format: DialogueFormat;
  mode: SubtitleMode;
  capture?: CaptureSubtitles;
  inHistory?: boolean;
}) {
  const [setting] = usePlayerName(usesLoveName(format));
  const { text, original, translated, above, below, monologue, pairs, player } = subtitleLines(
    format,
    mode,
    caption.text,
    caption.trans,
    setting.trim() || capture?.player
  );
  const choice = format === 'choice';
  const speaker = useSpeaker(choice ? '' : caption.name, translated, player);
  const wide = format === 'wide';
  const recordedSpacing = wide && translated && !original ? capture?.spacing : undefined;
  const showName = !choice && !!speaker;
  const colors = useContext(LoveColors);
  const loveRole = format === 'love' && showName ? (caption.name === '{user}' ? 'player' : 'actor') : undefined;
  const images = useContext(EpisodeImages);
  const avatar = loveRole === 'actor' ? loveSpeakerAvatar(caption.name, caption.avatar, inHistory) : undefined;
  const portrait = avatar && (images ? images.get(avatar) : avatar);
  const fallback = (
    <span
      className={choice ? 'reply-copy' : 'replay-caption' + (speaker ? '' : ' narration')}
      lang={translated ? 'zh-Hans' : 'ja'}
      data-language={translated ? 'translation' : 'original'}
      data-paired={!!original}
      data-dim={monologue}
      data-speaker={loveRole}
      data-recorded-spacing={recordedSpacing !== undefined || undefined}
    >
      {showName && caption.avatar && format === 'home' && <img src={caption.avatar} alt="" />}
      {showName && (
        <b
          data-initial={loveRole === 'player' ? playerInitial(speaker) : undefined}
          style={loveRole === 'actor' ? { backgroundColor: colors?.[caption.name] } : undefined}
        >
          {portrait && (
            <img
              key={portrait}
              src={portrait}
              alt=""
              onError={(e) => {
                e.currentTarget.hidden = true;
              }}
            />
          )}
          {loveRole ? <span>{speaker}</span> : speaker}
        </b>
      )}
      <span className="replay-lines">
        {pairs.length ? (
          pairs.map((line, i) => (
            <span key={i} className="replay-pair">
              {line.source && (
                <span className="replay-source" lang="ja" style={{ fontSize: above + '%' }}>
                  {line.source}
                </span>
              )}
              <span className="replay-main" lang="zh-Hans" style={{ fontSize: below + '%' }}>
                {line.text}
              </span>
            </span>
          ))
        ) : (
          <span
            className="replay-main"
            lang={translated ? 'zh-Hans' : 'ja'}
            style={recordedSpacing === undefined ? undefined : {
              letterSpacing: recordedSpacing / 100 + 'em',
              paddingInlineStart: recordedSpacing / 100 + 'em',
            }}
          >
            {recordedSpacing !== undefined
              ? text.split(/([。！？、…]+)/u).map((part, i) => i % 2 ? <span key={i} lang="ja">{part}</span> : part)
              : text}
          </span>
        )}
      </span>
    </span>
  );
  if (!wide || !translated || original) return fallback;
  return (
    <WideTranslation speaker={speaker} text={text} spacing={recordedSpacing} dim={monologue}>
      {fallback}
    </WideTranslation>
  );
});
