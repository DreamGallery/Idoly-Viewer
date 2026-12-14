import { type Actor, type Frame, type compile, wholeMovie } from './timeline';

export type Script = ReturnType<typeof compile>;
export type CastMember =
  | Pick<Actor, 'id' | 'body' | 'face' | 'hair' | 'prop' | 'extras'>
  | {
      id: string;
      body: string;
      standalone: true;
    };

export function actorKey(actor: CastMember) {
  return 'standalone' in actor
    ? [actor.id, actor.body, '', '', ''].join('/')
    : [actor.id, actor.body, actor.hair, actor.face, actor.prop ?? '', ...(actor.extras ?? [])].join('/');
}

// A plan belongs to one playthrough of one episode, including choices the
// player can still make. Past chapters' condition flags are fixed by compile().
export function episodePlan() {
  return {
    cast: new Map<string, CastMember>(),
    rooms: new Set<string>(),
    images: new Set<string>(),
    effects: new Set<string>(),
    motions: new Set<string>(),
    audio: new Set<string>(),
    speech: new Set<string>(),
    movies: new Set<string>(),
    speakers: new Map<string, Set<string>>(),
    originals: new Set<string>(),
    translations: new Set<string>(),
    missing: false,
    stage: false,
    concert: false,
    audience: false,
  };
}
export type EpisodePlan = ReturnType<typeof episodePlan>;

export function addCast(plan: EpisodePlan, actor: CastMember) {
  const key = actorKey(actor);
  if (!plan.cast.has(key)) plan.cast.set(key, actor);
}

function collectFrame(plan: EpisodePlan, frame: Frame) {
  const { background, backgroundAction, cameraAction } = frame;
  if (background) {
    if (background.startsWith('env_adv_2d_')) plan.images.add(background);
    else plan.rooms.add(background);
  }
  if (backgroundAction) plan.motions.add(backgroundAction.motion);
  if (cameraAction) plan.motions.add(cameraAction.motion);
  for (const prop of frame.props ?? []) {
    addCast(plan, { id: 'prop:' + prop.id, body: prop.model, standalone: true });
    if (prop.action) plan.motions.add(prop.action.motion);
  }
  for (const picture of frame.pictures ?? []) plan.images.add(picture.name);
  if (frame.proFlares?.length) plan.images.add('proflare');
  for (const effect of frame.effects ?? []) plan.effects.add(effect.name);

  for (const { id, body, face, hair, prop, extras } of frame.actors)
    addCast(plan, { id, body, face, hair, prop, extras });
  // An offscreen rig can supply the previous pose, gaze target or swing
  // history even though its meshes are never drawn.
  for (const actor of frame.rigActors?.values() ?? frame.actors) {
    for (const name of [
      actor.motion,
      actor.heldPose?.motion,
      actor.previous?.motion,
      actor.additive?.motion,
      actor.expression,
    ])
      if (name) plan.motions.add(name);
    for (let cue = actor.faceCue; cue; cue = cue.previous) plan.motions.add(cue.motion);
  }
}

export function planScript(plan: EpisodePlan, make: Script) {
  const edges = new Set<number>([0]);
  const path = make(
    [],
    undefined,
    ({ tag, start, end }) => {
      // Only structural commands can change which assets are sampled. Keep
      // both sides of a cut, including single-tick effects and prop swaps.
      if (
        /^(?:actor(?!eyeblink)|background|camera|prop|still|foreground|effect|proflare|crossfade|video)/.test(
          tag
        )
      ) {
        edges.add(start);
        edges.add(end);
      }
    },
    true
  );
  plan.missing ||= !!path.missingSounds;
  for (const { url, start, end, actor } of path.sounds) {
    if (!url || start > path.duration || (!actor && end <= start)) continue;
    plan.audio.add(url);
    if (actor) plan.speech.add(url);
  }
  for (const movie of path.movies) plan.movies.add(movie.key);
  if (wholeMovie(path)) return plan;
  plan.stage = true;
  for (const { avatar, name, text, trans } of path.captions) {
    if (avatar) {
      const names = plan.speakers.get(avatar) ?? new Set<string>();
      names.add(name);
      plan.speakers.set(avatar, names);
    }
    plan.originals.add(name);
    plan.originals.add(text);
    if (trans.trim()) {
      plan.translations.add(name);
      plan.translations.add(trans);
    }
  }
  edges.add(path.duration);
  const sorted = [...edges].filter((t) => t >= 0 && t <= path.duration).sort((a, b) => a - b);
  for (const [i, time] of sorted.entries()) {
    collectFrame(plan, path.frame(time));
    if (i > 0) collectFrame(plan, path.frame((sorted[i - 1] + time) / 2));
  }
  return plan;
}
