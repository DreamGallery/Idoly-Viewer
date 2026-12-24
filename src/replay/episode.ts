import { t } from '../i18n';
import { loveSpeakerAvatar } from '../shared/speaker-avatars';
import { base } from './runtime';
import { type EpisodePlan, type Script, episodePlan, planScript } from './episode-plan';
import { prepareScene, sceneAudio, type PreparedScene } from './scene-preload';
import type { MovieLibrary, StorySegment } from './movies';
import type { PerformanceData } from './episode-concert';
import { currentPlayerName } from './usePlayerName';
import { dialogue } from './dialogue';
import { loadContinuation } from './story-source';
import { speakerNames, prepareTranslation } from './caption-assets';

export type PreparedEpisode = PreparedScene & { scripts: Map<string, Script> };

function subtitles(plan: EpisodePlan, love: boolean, signal: AbortSignal) {
  const player = currentPlayerName(love);
  const source = [...plan.originals].join('');
  const originals = dialogue(source, love ? player : undefined) + (player ? dialogue(source, player) : '');
  const translations = dialogue([...plan.translations].join(''), player);
  const tasks: Promise<unknown>[] = [];
  if (originals || translations) {
    if (love) tasks.push(document.fonts.load('700 16px ReplayRounded', originals + translations));
    else {
      tasks.push(document.fonts.load('600 16px "IBM Plex Sans JP"', originals));
      if (translations) tasks.push(document.fonts.load('600 16px ReplayHan', translations));
    }
  }
  if (translations)
    tasks.push(
      speakerNames().then(async (names) => {
        const labels = [...plan.translations].map((s) => names[s] || '').join('');
        if (!love) await prepareTranslation(translations + dialogue(labels, player), signal);
      })
    );
  return Promise.all(tasks);
}

function interfaceImages(plan: EpisodePlan, love: boolean) {
  const urls = new Map<string, string>();
  const add = (atlas: string, keys: string[]) => {
    for (const key of keys) urls.set(base + 'ui/' + atlas + '/' + key + '.png', '--adv-' + key);
  };
  if (plan.movies.size) add('ADVAtlas', ['frame', 'icon_play', 'icon_replay']);
  if (!love && plan.stage) add('ADVAtlas', ['cover']);
  if (love && plan.stage) {
    // The title mask is used again by the ending, long after its first
    // element unmounts. Keep it in the episode along with the dialogue UI.
    urls.set(base + 'ui/love_bg.png', '--replay-love-bg');
    add('LoveADVAtlas', ['msg_bg', 'icon_break', 'label_auto', 'label_log', 'label_fastforward', 'menu']);
    for (const [avatar, names] of plan.speakers) {
      for (const name of names) {
        const portrait = loveSpeakerAvatar(name, avatar, true);
        if (portrait) urls.set(portrait, '');
      }
    }
  }
  return urls;
}

export async function prepareEpisode(
  chapter: string,
  first: Script,
  library: MovieLibrary | undefined,
  sequence: StorySegment[],
  love: boolean,
  signal: AbortSignal,
  onProgress: (ratio: number) => void
): Promise<PreparedEpisode> {
  const scripts = new Map<string, Script>([[chapter, first]]);
  const plan = episodePlan();
  const context = sceneAudio(signal);
  let loadConcert: (() => Promise<PerformanceData>) | undefined;
  onProgress(0.01);
  for (const segment of sequence) {
    signal.throwIfAborted();
    if (typeof segment !== 'string') {
      // Import the UI during loading as well as the scene. React.lazy can
      // then mount the LIVE after a dialogue without downloading a chunk.
      const [{ prepareConcert }] = await Promise.all([import('./episode-concert'), import('./StoryConcert')]);
      loadConcert = await prepareConcert(segment, plan, context, signal);
    } else {
      if (!scripts.has(segment) && library) scripts.set(segment, await loadContinuation(segment, library));
      planScript(plan, scripts.get(segment)!);
    }
  }
  signal.throwIfAborted();
  // Even the portrait player uses the site font for its clock, speed
  // and controls. Load those glyphs before the title card can be dismissed.
  const controls = '0:00 1× AUTO' + (loadConcert ? t('跳过演出') : '');
  const scene = await prepareScene({
    plan,
    signal,
    context,
    onProgress,
    loadConcert,
    interfaceImages: interfaceImages(plan, love),
    loadFonts: () =>
      Promise.all([
        ...[500, 600].map((weight) => document.fonts.load(weight + ' 16px "IBM Plex Sans SC"', controls)),
        ...(plan.stage ? [subtitles(plan, love, signal)] : []),
      ]),
  });
  return { ...scene, scripts };
}
