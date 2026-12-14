import type { Frame } from './timeline';

export type Lighting = { backdrop?: boolean; [key: string]: unknown };
const aliases: Record<string, string> = {
  useOffset: 'shadowOffset',
  directionalType: 'shadowMode',
  lightDirectional: 'shadowAngle',
};

function vector(value: unknown): unknown {
  if (typeof value === 'boolean') return Number(value);
  if (!value || typeof value !== 'object') return value;
  const v = value as Record<string, number>;
  if ('r' in v) return [v.r, v.g, v.b, v.a ?? 1];
  if ('x' in v) return [v.x, v.y];
  return value;
}

// Changes belong to this sample only. Seeking must never mutate a cached scene.
export function sceneLighting(frame: Frame, profiles: Record<string, Lighting>) {
  const base = profiles[frame.lightingProfile ?? ''] ?? profiles[frame.background ?? ''];
  if (!frame.grade && !frame.flares && !frame.actorLighting) return base;
  const result: Lighting = { ...base };
  for (const component of Object.values(frame.actorLighting ?? {})) {
    for (const [key, setting] of Object.entries(component)) {
      if (setting.m_OverrideState) result[aliases[key] ?? key] = vector(setting.m_Value);
    }
  }
  if (frame.grade) {
    for (const [key, value] of Object.entries(frame.grade)) result[key] = vector(value);
  }
  if (frame.flares) {
    result.paraffin = Object.values(frame.flares)
      .filter((f) => f.type)
      .map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, vector(v)])));
  }
  return result;
}

// ADV BackgroundData corrects the anchored position for the actual screen
// only on marked portrait cuts. Zoom and rotation are already in canvas space.
export function sceneLayout(frame: Frame, { width, height }: { width: number; height: number }) {
  const layout = frame.layout;
  if (!layout?.useCorrection || !width) return layout;
  const factor = (9 * height) / (16 * width);
  const p = layout.position;
  return { ...layout, position: { ...p, x: p.x * factor, y: p.y * factor } };
}

export function sceneCamera(frame: Frame) {
  const background = frame.background ?? '';
  const scene = background && !background.startsWith('env_adv_2d_') && (frame.capture || frame.story);
  return {
    environment: scene ? background : '',
    direct: !!scene && !frame.capture,
    capture: scene ? frame.capture : undefined,
  };
}

type SubElement = { scale: number; angle: number; position: number; color: unknown };
type FlareElement = {
  type: number;
  Visible: number;
  Scale: number;
  Brightness: number;
  position: number;
  angle: number;
  size: unknown;
  uv: unknown;
  ElementTint: unknown;
  useRangeOffset: number;
  subElements: SubElement[];
};
export type FlarePreset = { Elements: FlareElement[]; GlobalScale: number; GlobalBrightness: number };
export function flarePreset({ Elements, GlobalScale, GlobalBrightness }: FlarePreset) {
  return {
    GlobalScale,
    GlobalBrightness,
    Elements: Elements.flatMap((e) => {
      if (!e.Visible) return [];
      const { Visible, Brightness, size, uv } = e;
      const layers: (SubElement | undefined)[] = e.type === 1 ? e.subElements : [undefined];
      return layers.map((layer) => ({
        Visible,
        Brightness,
        size,
        uv,
        Scale: e.Scale * (layer?.scale ?? 1),
        angle: e.angle + (layer?.angle ?? 0),
        position: e.useRangeOffset && layer ? layer.position : e.position,
        ElementTint: layer?.color ?? e.ElementTint,
      }));
    }),
  };
}
