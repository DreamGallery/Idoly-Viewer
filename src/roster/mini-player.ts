import { duration, geometry, type Costume, type Track } from './mini-pose';
import { replayAsset } from '../shared/replay-assets';

async function file(name: string, signal?: AbortSignal, priority: RequestPriority = 'auto') {
  const response = await fetch(replayAsset('sd/' + name), { signal, priority });
  if (!response.ok) throw Error(name);
  return response;
}
const vertex = `attribute vec2 position;
attribute vec2 texel;
attribute float alpha;
uniform vec2 atlas;
uniform vec3 frame;
varying vec2 uv;
varying float opacity;
void main(){
  gl_Position=vec4((position-frame.xy)/vec2(frame.z,frame.z*1.25),0.,1.);
  uv=texel/atlas;
  opacity=alpha;
}`;
const fragment = `precision mediump float;
varying vec2 uv;
varying float opacity;
uniform sampler2D sheet;
void main(){gl_FragColor=texture2D(sheet,uv)*opacity;}`;

let shared: Promise<Record<string, Track>> | undefined;
function motions() {
  return (shared ??= file('common.json')
    .then((r) => r.json())
    .catch((e) => {
      shared = undefined;
      throw e;
    }));
}

async function outfitFiles(key: string, signal: AbortSignal, priority: RequestPriority = 'auto') {
  if (!/^[a-z]+-[a-z]+-\d\d$/.test(key)) throw Error('Unknown outfit');
  return Promise.all([
    file(key + '.json', signal, priority).then((r): Promise<Costume> => r.json()),
    file(key + '.png', signal, priority).then((r) => r.blob()),
  ]);
}

// Keep just the compressed atlases and rig data, never four extra GPU textures.
const prepared = new Map<string, { request: ReturnType<typeof outfitFiles>; controller: AbortController }>();
export function prepareMini(key: string, priority: RequestPriority = 'low') {
  const cached = prepared.get(key);
  if (cached) return cached.request;
  const controller = new AbortController();
  const request = outfitFiles(key, controller.signal, priority);
  prepared.set(key, { request, controller });
  void request.catch(() => { if (prepared.get(key)?.request === request) prepared.delete(key); });
  return request;
}
export function retainMini(keys: readonly string[]) {
  for (const [key, entry] of prepared) {
    if (keys.includes(key)) continue;
    prepared.delete(key);
    entry.controller.abort();
  }
}

async function load(files: ReturnType<typeof outfitFiles>, key: string, signal: AbortSignal) {
  const [[outfit, blob], common] = await Promise.all([files, motions()]);
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' });
  return { key, outfit, common, bitmap };
}

type Model = Awaited<ReturnType<typeof load>> & { personality: string };
type Phase = 'enter' | 'stop' | 'idle' | 'tap' | 'exit';
export const miniTravelMs = 500;
const travelSeconds = miniTravelMs / 1000;
const travelPercent = (300 / 464) * 100;

function renderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) throw Error('WebGL');
  // The largest CSS canvas is 222px wide. Keep small atlas details sharp on Retina.
  const density = Math.min(4, Math.max(2, window.devicePixelRatio * 1.5));
  canvas.width = Math.round(224 * density);
  canvas.height = Math.round(280 * density);
  gl.viewport(0, 0, canvas.width, canvas.height);
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    throw Error('Shader');
  }
  gl.useProgram(program);
  const texture = gl.createTexture(),
    buffer = gl.createBuffer();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [name, size, offset] of [
    ['position', 2, 0],
    ['texel', 2, 8],
    ['alpha', 1, 16],
  ] as const) {
    const id = gl.getAttribLocation(program, name);
    gl.vertexAttribPointer(id, size, gl.FLOAT, false, 20, offset);
    gl.enableVertexAttribArray(id);
  }
  gl.uniform3f(gl.getUniformLocation(program, 'frame'), 0, 222, 232);
  return {
    upload(bitmap: ImageBitmap) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform2f(gl.getUniformLocation(program, 'atlas'), bitmap.width, bitmap.height);
    },
    paint(points: Float32Array) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, points.length / 5);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
    },
  };
}

// Loading views loop in place without the roster walk-in or tap gestures.
export function mountLoadingMini(canvas: HTMLCanvasElement, outfits?: string[]) {
  const controller = new AbortController();
  const { signal } = controller;
  let request = 0;
  let view: ReturnType<typeof renderer> | undefined;
  async function start() {
    const index: Record<string, { default: string; personality: string; outfits: Record<string, string> }> =
      await (await file('index.json', signal)).json();
    const choices = outfits?.length ? outfits : Object.values(index).map((row) => row.default);
    const key = choices[Math.floor(Math.random() * choices.length)];
    const entry = key && index[key.split('-')[0]];
    if (!entry || !entry.outfits[key]) return;
    const { outfit, common, bitmap } = await load(outfitFiles(key, signal), key, signal);
    try {
      if (signal.aborted) return;
      view = renderer(canvas);
      view.upload(bitmap);
    } finally {
      bitmap.close();
    }
    const clip = common['cmn/loop_run--' + entry.personality];
    const period = duration(clip);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const startAt = performance.now();
    let last = -Infinity;
    function draw(now: number) {
      if (now - last >= 1000 / 30 - 1) {
        view?.paint(geometry(outfit, clip, ((now - startAt) / 1000) % period));
        last = now;
      }
      if (!reduced.matches) request = requestAnimationFrame(draw);
    }
    draw(startAt);
  }
  void start().catch(() => {
    if (!signal.aborted) canvas.hidden = true;
  });
  return () => {
    controller.abort();
    cancelAnimationFrame(request);
    view?.dispose();
  };
}

// Keep one GPU context through costume changes. A second costume waits in
// decoded form only during the outgoing run, then replaces the same texture.
export function mountMini(canvas: HTMLCanvasElement, reduced: boolean) {
  const view = renderer(canvas);
  let current: Model | undefined, pending: Model | undefined;
  let phase: Phase = 'idle',
    active: Track,
    period = 1;
  let start = 0,
    last = 0,
    request = 0,
    visible = false;
  function play(next: Phase, now: number) {
    const { outfit, common, personality } = current!;
    phase = next;
    if (next === 'idle') active = outfit.data.animations.loop_idle;
    else if (next === 'tap') {
      const reaction = ['cmn/yell', 'cmn/glad--' + personality, 'cmn/bow'][Math.floor(Math.random() * 3)];
      active = common[reaction];
    } else active = common[(next === 'stop' ? 'cmn/stop--' : 'cmn/loop_run--') + personality];
    period = duration(active);
    start = now;
    last = -Infinity;
    canvas.dataset.motion = next;
  }
  // Preserve the runner's position if a quick second selection reverses a transition.
  function run(next: 'enter' | 'exit', now: number) {
    const reversing = (phase === 'exit' && next === 'enter') || (phase === 'enter' && next === 'exit');
    const remaining = reversing ? Math.max(0, miniTravelMs - (now - start)) : 0;
    play(next, now - remaining);
  }
  function swap(now: number) {
    current = pending!;
    pending = undefined;
    try {
      view.upload(current.bitmap);
    } finally {
      current.bitmap.close();
    }
    play(reduced ? 'idle' : 'enter', now);
  }
  function draw(now: number) {
    if (!current || !visible) return;
    let elapsed = Math.max(0, now - start) / 1000;
    if (phase === 'exit' && elapsed >= travelSeconds) {
      // A later selection can still be decoding. Don't bring back the previous idol.
      if (!pending) {
        canvas.style.transform = 'translateX(-100%)';
        return;
      }
      swap(now);
      elapsed = 0;
    } else if (phase === 'enter' && elapsed >= travelSeconds) {
      play('stop', now);
      elapsed = 0;
    } else if ((phase === 'tap' || phase === 'stop') && elapsed >= period) {
      play('idle', now);
      elapsed = 0;
    }
    if (phase === 'exit' || phase === 'enter' || now - last >= 1000 / 30 - 1) {
      const distance =
        phase === 'exit' ? elapsed / travelSeconds : phase === 'enter' ? 1 - elapsed / travelSeconds : 0;
      canvas.style.transform =
        'translateX(' + -distance * travelPercent + '%) scaleX(' + (phase === 'exit' ? 1 : -1) + ')';
      view.paint(geometry(current.outfit, active, elapsed % period, phase !== 'exit'));
      last = now;
    }
    if (!reduced || phase !== 'idle') request = requestAnimationFrame(draw);
  }
  function refresh() {
    cancelAnimationFrame(request);
    last = -Infinity;
    draw(performance.now());
  }
  return {
    leave() {
      pending?.bitmap.close();
      pending = undefined;
      if (!current || phase === 'exit') return;
      run('exit', performance.now());
      refresh();
    },
    async show(key: string, personality: string, signal: AbortSignal) {
      pending?.bitmap.close();
      pending = undefined;
      if (current?.key === key) {
        if (phase === 'exit') {
          run('enter', performance.now());
          refresh();
        }
        return;
      }
      const model = await load(prepareMini(key, 'auto'), key, signal);
      if (signal.aborted) {
        model.bitmap.close();
        return;
      }
      pending = { ...model, personality };
      const now = performance.now();
      if (!current || reduced || !visible) swap(now);
      else if (phase !== 'exit') run('exit', now);
      refresh();
    },
    visible(value: boolean) {
      if (visible === value) return;
      visible = value;
      if (value && current && phase === 'enter') start = performance.now();
      refresh();
    },
    tap() {
      if (!current || phase === 'exit') return;
      play('tap', performance.now());
      refresh();
    },
    dispose() {
      cancelAnimationFrame(request);
      pending?.bitmap.close();
      view.dispose();
    },
  };
}
