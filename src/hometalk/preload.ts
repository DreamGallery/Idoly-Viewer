import { dialogue } from '../replay/dialogue';
import { addCast, episodePlan } from '../replay/episode-plan';
import { talkAction } from '../replay/home-motion';
import { base } from '../replay/runtime';
import { prepareScene, sceneAudio } from '../replay/scene-preload';
import { chibiAvatarUrl, localVoiceUrl } from '../shared/resource-snapshot';
import type { Changes, Line, Talk } from './translations';

export const room = 'env_home_living-01-000-night';
export function homeActor(id: string) {
  return {
    id,
    body: 'mdl_chr_' + id + '-casl-00_body',
    face: 'mdl_chr_' + id + '-base-00_face',
    hair: 'mdl_chr_' + id + '-base-00_hair',
  };
}

export function talkVoice(line?: Line) {
  return line?.voiceUrl ?? (line?.voice ? localVoiceUrl(base + 'voice/' + line.voice + '.flac') : undefined);
}

export function talkPlan(talk: Talk, motions: string[]) {
  const plan = episodePlan();
  plan.stage = true;
  plan.rooms.add(room);
  addCast(plan, homeActor(talk.actor));
  // Row zero calls the character from the home screen and isn't replayed.
  for (let i = 1; i < talk.lines.length; i++) {
    const line = talk.lines[i];
    const action = talkAction(motions, talk.actor, talk.lines, i);
    for (const key of [action.motion, action.expression, action.standby]) {
      if (key) plan.motions.add(key);
    }
    const url = talkVoice(line);
    if (url && !line.manager) {
      plan.audio.add(url);
      plan.speech.add(url);
    }
  }
  return plan;
}

export async function prepareTalk(
  talk: Talk,
  motions: string[],
  changes: Changes,
  name: string,
  translated: string,
  signal: AbortSignal
) {
  const context = sceneAudio(signal);
  // Unlock Web Audio during the initiating tap, before the transition starts.
  void context.resume().catch(() => {});
  const portrait = chibiAvatarUrl(talk.actor);
  const lines = talk.lines.slice(1);
  const originals = name + lines.map((line) => dialogue(line.text)).join('');
  const translations = lines.map((line) => changes[line.id]?.zh || '').join('');
  const images = new Map([[portrait, '']]);
  if (lines.some((line) => line.manager))
    images.set(base + 'ui/talk_selection.png', '--replay-talk-selection');
  const result = await prepareScene({
    plan: talkPlan(talk, motions),
    context,
    signal,
    interfaceImages: images,
    loadFonts: () =>
      Promise.all([
        document.fonts.load('600 16px "IBM Plex Sans JP"', originals),
        document.fonts.load(
          '600 16px "IBM Plex Sans SC"',
          '0:00 AUTO' + (translations ? translated + translations : '')
        ),
      ]),
  });
  if (!result.stage) throw Error('Missing HomeTalk stage');
  return {
    stage: result.stage,
    audio: result.audio,
    styles: result.styles,
    portrait: result.images.get(portrait),
  };
}

export type PreparedTalk = Awaited<ReturnType<typeof prepareTalk>>;
