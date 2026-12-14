import { useEffect, useRef, useState, type ReactNode } from 'react';
import { letters, japanese, type Letter } from './caption-assets';

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const gamma = (x: number) => x ** (1 / 2.2);

// Evaluate TMP's mobile SDF at physical pixel centers. Both ordinary-story
// presets have equal face dilation and outline width, so the inner bias cancels.
// ResizeObserver supplies the untransformed layout size even during a turn.
function paint(canvas: HTMLCanvasElement, rows: Letter[][], spacing: number, dim: boolean, bounds: DOMRectReadOnly) {
  const dpr = Math.max(devicePixelRatio, bounds.width < 750 ? 2 : 1);
  const w = Math.round(bounds.width * dpr),
    h = Math.round(bounds.height * dpr);
  const unit = h / 1080;
  if (w < 1 || h < 1 || w > 8192 || unit > 4 || rows.length > 6) return false;
  const height = Math.min(h, Math.ceil((215 + (rows.length - 2) * 71) * unit));
  const ctx = canvas.getContext('2d');
  const tmp = document.createElement('canvas');
  tmp.width = tmp.height = 192;
  const tile = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx || !tile) return false;
  const image = ctx.createImageData(w, height),
    out = image.data;
  const native: { char: string; x: number; y: number; em: number; name: boolean }[] = [];
  for (const [row, line] of rows.entries()) {
    const name = row === 0,
      em = (name ? 32 : 54) * unit;
    const gap = ((name ? 8 : spacing) / 100) * em;
    ctx.font = '600 ' + em + 'px ' + japanese;
    const advances = line.map((letter) =>
      typeof letter === 'string' ? ctx.measureText(letter).width : (letter.glyph.advance * em) / letter.font.pointSize
    );
    const length = advances.reduce((sum, width) => sum + width + gap, -gap);
    if (length > w * (name ? 0.326 : 0.815625)) return false;
    let pen = (w - length) / 2 - (name ? 0 : 3 * unit);
    // Baselines measured on the 1080-unit UI. Extra rows follow the CSS line height.
    const baseline = height - (name ? 64.88 : 139.456 + (rows.length - row - 1) * 54 * 1.31) * unit;
    for (const [index, letter] of line.entries()) {
      const x = pen;
      pen += advances[index] + gap;
      if (typeof letter === 'string') {
        native.push({ char: letter, x, y: baseline, em, name });
        continue;
      }
      const { glyph: g, font: f, source } = letter;
      const scale = em / f.pointSize,
        pad = f.padding,
        gradient = pad + 1;
      const left = x + g.bearingX * scale,
        top = baseline - g.bearingY * scale;
      if (!g.width || !g.height) continue;
      const tw = g.width + 2 * pad,
        th = g.height + 2 * pad;
      if (tw > tmp.width || th > tmp.height) return false;
      tile.drawImage(source, g.x - pad, g.y - pad, tw, th, 0, 0, tw, th);
      const pixels = tile.getImageData(0, 0, tw, th).data;
      // Original wide uses a 0.75 bold weight, even for regular glyphs.
      const width = name ? 0.5 : 0.35;
      const ratio = pad / gradient / Math.max(1, 0.75 / 4 + 2 * width);
      const edge = width * ratio;
      const p = edge * 2 * gradient + 1.25;
      const sx = (g.width + 2 * p) / (g.metricWidth + 2 * p) / scale;
      const sy = (g.height + 2 * p) / (g.metricHeight + 2 * p) / scale;
      const smooth = Math.SQRT2 * scale * gradient;
      const x0 = left - scale * p,
        y0 = top - scale * p;
      const x1 = Math.min(w, Math.ceil(left + scale * (g.metricWidth + p)));
      const y1 = Math.min(height, Math.ceil(top + scale * (g.metricHeight + p)));
      for (let y = Math.max(0, Math.floor(y0)); y < y1; y++) {
        const v = (y + 0.5 - y0) * sy + pad - p - 0.5,
          iy = Math.floor(v),
          b = v - iy;
        if (iy < 0 || iy + 1 >= th) continue;
        for (let x = Math.max(0, Math.floor(x0)); x < x1; x++) {
          const u = (x + 0.5 - x0) * sx + pad - p - 0.5,
            ix = Math.floor(u),
            a = u - ix;
          if (ix < 0 || ix + 1 >= tw) continue;
          const k = (iy * tw + ix) * 4,
            k1 = k + tw * 4;
          const distance =
            ((1 - b) * ((1 - a) * pixels[k] + a * pixels[k + 4]) +
              b * ((1 - a) * pixels[k1] + a * pixels[k1 + 4])) /
              255 -
            0.5;
          const alpha = clamp(0.5 + (distance + edge) * smooth);
          if (alpha === 0) continue;
          const face = clamp(0.5 + distance * smooth);
          const value = name ? 255 * gamma(1 - face) : (dim ? 178 : 255) * gamma(face);
          // Black over an sRGB scene can be expressed with a background-independent alpha.
          // Approximate white over the moving scene using a neutral 50% background.
          const opacity = name ? 2 * gamma(0.5 ** 2.2 * (1 - alpha) + alpha) - 1 : 1 - gamma(1 - alpha);
          const i = (y * w + x) * 4;
          // At a shared edge keep the stronger face, never paint the next
          // glyph's opaque outline over the previous glyph's strokes.
          if (opacity * 255 < out[i + 3]) continue;
          if (out[i + 3] === 255 && (name ? value >= out[i] : value <= out[i])) continue;
          out[i] = out[i + 1] = out[i + 2] = value;
          out[i + 3] = opacity * 255;
        }
      }
    }
  }
  canvas.width = w;
  canvas.height = height;
  ctx.putImageData(image, 0, 0);
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'destination-over';
  for (const { char, x, y, em, name } of native) {
    ctx.font = '600 ' + em + 'px ' + japanese;
    ctx.lineWidth = em * (name ? 0.3 : 0.23);
    ctx.strokeStyle = name ? '#fff' : '#000';
    ctx.strokeText(char, x, y);
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const { char, x, y, em, name } of native) {
    ctx.font = '600 ' + em + 'px ' + japanese;
    ctx.fillStyle = name ? '#000' : dim ? '#b2b2b2' : '#fff';
    ctx.fillText(char, x, y);
  }
  return true;
}

type Props = { text: string; speaker: string; spacing?: number; dim?: boolean; children: ReactNode };
export default function WideTranslation({ text, speaker, spacing = 6, dim = false, children }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState('');
  const id = JSON.stringify([speaker, text, spacing, dim]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !canvas.parentElement || !text || text.length + speaker.length > 160) return;
    let active = true,
      observer: ResizeObserver | undefined;
    letters([speaker, ...text.split('\n')])
      .then((rows) => {
        if (!active) return;
        const draw: ResizeObserverCallback = ([entry]) => {
          if (!active) return;
          try {
            setDrawn(paint(canvas, rows, spacing, dim, entry.contentRect) ? id : '');
          } catch {
            setDrawn('');
          }
        };
        observer = new ResizeObserver(draw);
        observer.observe(canvas.parentElement!);
      })
      .catch(() => {
        if (active) setDrawn('');
      });
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [speaker, text, spacing, dim, id]);
  return (
    <>
      {/* Keep DOM captions selectable and readable while the atlas paints them. */}
      <span style={{ opacity: drawn === id ? 0 : 1 }}>{children}</span>
      <canvas
        className="replay-translation"
        ref={ref}
        aria-hidden
        hidden={drawn !== id}
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          width: '100%',
          height: 'auto',
          pointerEvents: 'none',
          zIndex: 1,
        }}
      />
    </>
  );
}
