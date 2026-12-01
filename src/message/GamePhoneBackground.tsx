import { useEffect, useRef, useState } from 'react';
import background from './game-phone-background.json';
import { drawGamePhonePortrait } from './game-phone-blur';
import './game-phone-background.css';

/** Original TelephoneManager RawImages, RectTransforms and TelephoneView.Update. */
export default function GamePhoneBackground({ images, backgroundPortraitUrl, paused = false }: { images?: Record<string, string>; backgroundPortraitUrl?: string | null; paused?: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const portrait = useRef<HTMLCanvasElement>(null);
  const layers = useRef<(HTMLDivElement | null)[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const hasSize = size.width > 0;

  useEffect(() => {
    const canvas = portrait.current;
    if (!canvas || !backgroundPortraitUrl || !hasSize) return;
    const url = new URL(backgroundPortraitUrl, window.location.href);
    if (!['https:', 'http:'].includes(url.protocol)) return;
    const image = new Image();
    let cancelled = false;
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (!cancelled && drawGamePhonePortrait(canvas, image)) canvas.style.visibility = 'visible';
    };
    image.src = url.href;
    return () => { cancelled = true; image.onload = null; image.src = ''; };
  }, [backgroundPortraitUrl, hasSize]);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => {
      const bounds = entries[0]?.contentRect;
      if (bounds && bounds.width > 0 && bounds.height > 0) setSize({ width: bounds.width, height: bounds.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let frame = 0;
    let previous: number | undefined;
    let portraitX = 2000;
    const positions = background.layers.map(layer => layer.startY);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const draw = (time: number) => {
      // GameSetting defaults to 30 fps; convert native per-Update steps to time
      // so high-refresh browsers retain the game's speed instead of doubling it.
      const gameFrames = previous === undefined ? 0 : Math.min(time - previous, 100) * 30 / 1000;
      previous = time;
      background.layers.forEach((layer, index) => {
        // The native game calls fmodf(y - speed, height) once per Update.
        // JS remainder preserves its negative result, unlike positive modulo.
        positions[index] = (positions[index] - layer.movePerFrame * gameFrames) % layer.height;
        const element = layers.current[index];
        if (element) element.style.transform = `translate(-50%, -50%) translateY(${-positions[index]}px)`;
      });
      portraitX = Math.max(-2000, portraitX - 2.5 * gameFrames);
      if (portrait.current) portrait.current.style.transform = `translate(-50%, -50%) translateX(${portraitX}px)`;
      frame = requestAnimationFrame(draw);
    };
    const resume = () => {
      cancelAnimationFrame(frame);
      previous = undefined;
      if (!paused && !reduced.matches && !document.hidden) frame = requestAnimationFrame(draw);
    };
    resume();
    reduced.addEventListener('change', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      cancelAnimationFrame(frame);
      reduced.removeEventListener('change', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [backgroundPortraitUrl, paused]);

  const scale = size.width / background.referenceWidth || 1;
  return <div className="game-phone-background" ref={viewport} aria-hidden="true" style={{ background: background.background }}>
    {size.width > 0 && <div className="game-phone-background-stage" style={{ width: background.referenceWidth, height: size.height / scale, transform: `translate(-50%, -50%) scale(${scale})` }}>
      {backgroundPortraitUrl && <canvas key={backgroundPortraitUrl} ref={portrait} className="game-phone-background-portrait" style={{ width: 2048 * 6, height: 2048 * 6, transform: 'translate(-50%, -50%) translateX(2000px)' }} />}
      {background.layers.map((layer, index) => <div key={layer.name} ref={element => { layers.current[index] = element; }} className="game-phone-background-layer" style={{ width: background.referenceWidth, height: layer.height, opacity: layer.alpha, transform: `translate(-50%, -50%) translateY(${-layer.startY}px)` }}>
        {[0, 1].map(copy => <div key={copy} className="game-phone-background-copy" style={{ transform: `translateY(${-copy * layer.height}px)` }}>
          {layer.nodes.map(node => <img key={node.name} src={images?.[node.image + '.png'] || `/images/message-ui/${node.image}.png`} alt="" draggable={false} style={{ left: background.referenceWidth / 2 + node.x, top: layer.height / 2 - node.y, width: node.width, height: node.height, transform: `translate(-50%, -50%) matrix(${node.matrix.join(',')},0,0)` }} />)}
        </div>)}
      </div>)}
    </div>}
  </div>;
}
