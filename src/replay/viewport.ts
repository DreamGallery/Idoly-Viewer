export const storyResolutions = [540, 720, 1080, 1344, 'test'] as const;
export type Resolution = number | 'test';
export type ViewSize = { width: number; height: number };

// The opening card reserves 45cqw for three full-size lines at 1.315 line
// height. Fit longer titles into that same space without dropping a line.
export function openingTitleSize(name: string) {
  const widths = name
    .split(/\r?\n/)
    .map((line) => Array.from(line).reduce((w, c) => w + (c.charCodeAt(0) < 128 ? 0.61 : 1), 0));
  const columns = Math.min(16, Math.max(1, ...widths));
  const rows = widths.reduce((n, width) => n + Math.max(1, Math.ceil(width / columns)), 0);
  return Math.min(11.25, 80 / columns, (3 * 11.25) / rows);
}

export const modelResolutions = ['auto', 540, 720, 900, 1080] as const;
export const modelFilters = ['off', 'fxaa', 'ssaa', 'ssaa-fxaa'] as const;
export type ModelQuality = {
  resolution: (typeof modelResolutions)[number];
  aa: (typeof modelFilters)[number];
};

export type StoryQuality = { resolution: Resolution; aa: ModelQuality['aa'] };
export type RenderViewport = ViewSize & { aa?: ModelQuality['aa'] };

// Keep the maximum supersampled ADV buffer at 3840 × 2160, as on the MV player.
// Test keeps its exact reference dimensions and does not use extra samples.
export function supportsStoryResolution(resolution: Resolution, aa: ModelQuality['aa']) {
  return !aa.startsWith('ssaa') || (resolution !== 'test' && resolution <= 1080);
}

export function storyQuality(saved?: Partial<StoryQuality>, fallback: 720 | 1080 = 1080): StoryQuality {
  const aa = modelFilters.find((filter) => filter === saved?.aa) ?? 'fxaa';
  const resolution = storyResolutions.find((value) => value === saved?.resolution) ?? fallback;
  return { aa, resolution: supportsStoryResolution(resolution, aa) ? resolution : 1080 };
}

// The studio is a portrait pane, including the shorter mobile layout. Use
// its real pixel footprint and preserve its aspect when changing quality.
export function modelOutput(
  physical: ViewSize,
  resolution: ModelQuality['resolution'],
  talk = false
): ViewSize {
  const aspect = talk
    ? physical.width > 0 && physical.height > 0
      ? Math.max(1344 / 2992, Math.min(9 / 16, physical.width / physical.height))
      : 9 / 16
    : physical.width > 0 && physical.height > 0
      ? Math.max(9 / 16, Math.min(0.9, physical.width / physical.height))
      : 9 / 16;
  const width =
    resolution === 'auto' ? Math.min(1080, Math.max(540, Math.round(physical.width))) : resolution;
  return { width, height: Math.round(width / aspect) };
}

function drawingBuffer(size: ViewSize, aa: ModelQuality['aa']): ViewSize {
  return aa.startsWith('ssaa') ? { width: size.width * 2, height: size.height * 2 } : size;
}

export function modelBuffer(physical: ViewSize, quality: ModelQuality, talk = false): ViewSize {
  return drawingBuffer(modelOutput(physical, quality.resolution, talk), quality.aa);
}

// The Test display is 1344 × 2992. Letterboxed ADV keeps its long edge
// and rounds the 16:9 target up to an even height. Fullscreen keeps both.
export function renderSize(resolution: Resolution, portrait: boolean) {
  if (resolution === 'test') {
    const width = 2992;
    return portrait ? { width: 1344, height: width } : { width, height: 2 * Math.ceil((width * 9) / 32) };
  }
  const longEdge = 2 * Math.round((resolution * 8) / 9);
  return portrait ? { width: resolution, height: longEdge } : { width: longEdge, height: resolution };
}

// The ADV canvas fits inside the screen, independently of the supersampled
// render target. Letterboxing rounds the visible width to even pixels.
export function displaySize(resolution: Resolution, portrait: boolean): ViewSize {
  return renderSize(resolution === 'test' && !portrait ? 1344 : resolution, portrait);
}

// The shader resolves 2×2 samples into one output pixel. Keep the original
// layout dimensions so supersampling does not change the script's camera.
export function storyViewport(resolution: Resolution, portrait: boolean, aa: ModelQuality['aa']) {
  const output = supportsStoryResolution(resolution, aa) ? resolution : 1080;
  return {
    size: drawingBuffer(renderSize(output, portrait), aa),
    viewport: { ...displaySize(output, portrait), aa },
  };
}
