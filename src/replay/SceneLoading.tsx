import { useEffect, useState, type RefObject } from 'react';
import { t } from '../i18n';
import './scene-loading.css';
import { replayAsset } from '../shared/replay-assets';
import { usePresented } from './usePresented';

type Props = {
  host: RefObject<HTMLElement>;
  ready: boolean;
  switching?: boolean;
  onFinish: (visible: boolean) => void;
};

let stripLoaded = false;

// The fitting room has an indefinite scrolling middle section. Only release
// playback once the renderer has a scene and the outgoing wipe has cleared.
export default function FittingLoading({ host, ready, switching, onFinish }: Props) {
  const strip = replayAsset('ui/idolypride_repeat.png');
  const revealing = usePresented(host, ready);
  const [available, setAvailable] = useState(stripLoaded);
  useEffect(() => {
    if (available) return;
    const image = new Image();
    image.onload = () => {
      stripLoaded = true;
      setAvailable(true);
    };
    image.src = strip;
    return () => {
      image.onload = null;
    };
  }, [available, strip]);
  useEffect(() => {
    if (!revealing || !ready) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const finish = () => onFinish(true);
    if (reduced.matches) {
      finish();
      return;
    }
    // Also release when animations are disabled by a stylesheet or a hidden tab.
    const fallback = window.setTimeout(finish, 1100);
    reduced.addEventListener('change', finish);
    return () => {
      window.clearTimeout(fallback);
      reduced.removeEventListener('change', finish);
    };
  }, [ready, revealing, onFinish]);

  // A cached appearance can arrive during the first sweep. On swaps, keep
  // the strip moving and run both layers together when the new frame lands.
  const exiting = ready && revealing;
  return (
    <div
      className="scene-loading"
      role="status"
      aria-label={t('加载中…')}
      data-reveal={exiting}
      data-switching={switching}
    >
      <div className="scene-loading-field" aria-hidden="true">
        {available ? (
          <div className="scene-loading-strip" style={{ maskImage: 'url(' + strip + ')' }} />
        ) : (
          t('加载中…')
        )}
      </div>
      {(!switching || exiting) && (
        <>
          {(!exiting || switching) && <div className="scene-loading-sweep trail" />}
          <div
            key={exiting ? 'out' : 'in'}
            className="scene-loading-sweep"
            onAnimationEnd={exiting ? () => onFinish(true) : undefined}
          />
        </>
      )}
    </div>
  );
}
