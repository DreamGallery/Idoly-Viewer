import { useEffect, useRef } from 'react';
import { useGameImage, sprites } from './game-ui';
import { holdPageArtwork } from '../motion/page-motion';

export function GameIcon({ name, className = '' }: { name: string; className?: string }) {
  const url = useGameImage(name);
  return <span aria-hidden="true" className={`game-ui-icon ${className}`} data-page-mask={url} style={{ maskImage: `url("${url}")`, WebkitMaskImage: `url("${url}")` }} />;
}

const textures = new Map<string, Promise<HTMLImageElement>>();
function loadTexture(url: string) {
  let texture = textures.get(url);
  if (!texture) {
    texture = new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => { textures.delete(url); reject(new Error('UI texture unavailable')); };
      image.src = url;
    });
    textures.set(url, texture);
  }
  return texture;
}

/** Draw the APK sprite's original colors and nine slices, with optional recoloring. */
export function GameSurface({ name, color, scale = .42, flip = false }: { name: string; color?: string; scale?: number | 'height'; flip?: boolean }) {
  const url = useGameImage(name), asset = sprites[name];
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let image: HTMLImageElement | undefined, disposed = false;
    const draw = () => {
      if (!image || disposed) return;
      // Use layout dimensions: an initially scale(0) game animation must still
      // receive its texture before becoming visible.
      const ratio = window.devicePixelRatio || 1;
      const width = Math.round(element.clientWidth * ratio), height = Math.round(element.clientHeight * ratio);
      if (!width || !height) return;
      element.width = width; element.height = height;
      const context = element.getContext('2d');
      if (!context) return;
      const [w, h] = asset.size, [top, right, bottom, left] = asset.cssSlice || [0, 0, 0, 0];
      const sourceX = [0, left, w - right, w], sourceY = [0, top, h - bottom, h];
      const targetScale = scale === 'height' ? height / h : scale * ratio;
      const fit = Math.min(targetScale, width / (left + right || 1), height / (top + bottom || 1));
      const targetX = [0, Math.round(left * fit), width - Math.round(right * fit), width];
      const targetY = [0, Math.round(top * fit), height - Math.round(bottom * fit), height];
      for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
        const sw = sourceX[col + 1] - sourceX[col], sh = sourceY[row + 1] - sourceY[row];
        if (sw && sh) context.drawImage(image, sourceX[col], sourceY[row], sw, sh, targetX[col], targetY[row], targetX[col + 1] - targetX[col], targetY[row + 1] - targetY[row]);
      }
      if (color) {
        context.globalCompositeOperation = 'source-in';
        context.fillStyle = color; context.fillRect(0, 0, width, height);
      }
    };
    const release = holdPageArtwork();
    void loadTexture(url).then(value => { image = value; draw(); }).catch(() => {}).finally(release);
    const observer = new ResizeObserver(draw); observer.observe(element);
    return () => { disposed = true; observer.disconnect(); release(); };
  }, [url, asset, color, scale]);
  return <span aria-hidden="true" className="game-sprite-surface" style={{ transform: flip ? 'scaleX(-1)' : undefined }}><canvas ref={canvas} /></span>;
}
