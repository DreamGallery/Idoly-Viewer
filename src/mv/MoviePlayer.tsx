import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { t } from '../i18n';
import { PlayerViewport } from '../replay/PlayerViewport';
import { MVControls } from '../replay/PlaybackControls';
import { MVLoading } from '../replay/GameLoading';
import { usePlayerVolume } from '../replay/usePlayback';
import { replayAsset } from '../shared/replay-assets';
import { cover, type Song } from './catalog';
import { captureMovie } from './screenshot';

type Props = { song: Song; autoPlay: boolean; back: () => void };

export function MVToolbar({ song, back }: Pick<Props, 'song' | 'back'>) {
  return (
    <div className="mv-toolbar">
      <button onClick={back}>
        <ArrowLeft size={18} />
        {t('选曲')}
      </button>
      <img src={cover(song)} alt="" />
      <h1 title={song.name}>{song.name}</h1>
      <small title={song.singer}>{song.singer}</small>
    </div>
  );
}

export default function MoviePlayer({ song, autoPlay, back }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const resume = useRef(false);
  const volume = usePlayerVolume('mv');
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [failed, fail] = useState(false);

  useLayoutEffect(() => {
    const node = video.current!;
    node.volume = volume.gain;
    node.muted = volume.muted;
  }, [volume.gain, volume.muted]);

  function play() {
    void video.current?.play().catch((error) => {
      // Browsers may require a user gesture. Keep the play button available.
      if (!['NotAllowedError', 'AbortError'].includes(error.name)) fail(true);
    });
  }
  useEffect(() => {
    const node = video.current!;
    const hide = () => {
      if (document.hidden) node.pause();
    };
    document.addEventListener('visibilitychange', hide);
    node.src = replayAsset('mv/' + song.id + '/movie.mp4');
    setTime(0);
    setDuration(0);
    setWaiting(true);
    fail(false);
    if (autoPlay) play();
    return () => {
      document.removeEventListener('visibilitychange', hide);
      node.pause();
      node.removeAttribute('src');
      node.load();
    };
  }, [song.id, autoPlay]);

  function toggle() {
    if (video.current?.paused) play();
    else video.current?.pause();
  }
  return (
    <section className="mv-concert mv-film-player">
      <MVToolbar song={song} back={back} />
      <PlayerViewport>
        <div ref={stage} className="mv-screen">
          <div className="mv-surface" onClick={playing ? undefined : toggle}>
            <video
              ref={video}
              crossOrigin="anonymous"
              aria-label={song.name}
              playsInline
              preload="auto"
              poster={cover(song)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
              onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onWaiting={() => setWaiting(true)}
              onCanPlay={() => setWaiting(false)}
              onPlaying={() => setWaiting(false)}
              onError={() => fail(true)}
            />
          </div>
          {failed ? (
            <div className="mv-loading" role="status">
              <button
                onClick={() => {
                  fail(false);
                  setWaiting(true);
                  video.current?.load();
                  play();
                }}
              >
                {t('播放未成功，点击重试')}
              </button>
            </div>
          ) : (
            <>
              {waiting && !time ? (
                <MVLoading />
              ) : (
                waiting && (
                  <div className="mv-loading mv-buffering" role="status">
                    {t('加载中…')}
                    <MVLoading compact />
                  </div>
                )
              )}
              <MVControls
                stage={stage}
                screenshot={() => captureMovie(video.current!)}
                songId={song.id}
                playing={playing}
                buffering={waiting}
                toggle={toggle}
                disabled={!duration}
                time={time}
                duration={duration}
                volume={volume}
                onDragStart={() => {
                  resume.current = !video.current!.paused;
                  video.current!.pause();
                }}
                onDragEnd={() => {
                  if (resume.current) play();
                  resume.current = false;
                }}
                seek={(value) => {
                  video.current!.currentTime = value;
                  setTime(value);
                }}
              />
            </>
          )}
        </div>
      </PlayerViewport>
    </section>
  );
}
