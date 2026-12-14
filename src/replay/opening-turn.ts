type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

function smooth(value: number) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

// Both surfaces follow one rectangle. The landscape frame starts a quarter
// turn behind the portrait card, with its width and height exchanged.
export function openingTurn(card: Box, stage: Box, bounds: Box) {
  const dx = stage.left - card.left + (stage.width - card.width) / 2;
  const dy = stage.top - card.top + (stage.height - card.height) / 2;
  const ratio = card.width / card.height;
  const shrink = Math.max(0, 1 - stage.width / card.height);
  const front: Keyframe[] = [];
  const back: Keyframe[] = [];

  // Build the path once. The compositor can interpolate it at any refresh rate.
  const steps = 36;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // On narrow screens the tall card has to shrink considerably to turn.
    // Ease into that contraction without delaying the final handoff.
    const phase = t - shrink * t * (1 - t) ** 2;
    const turn = smooth(1 - (1 - phase) ** 1.4);
    const mix = (a: number, b: number) => a + (b - a) * turn;
    const angle = turn * 90;
    const sin = Math.sin((turn * Math.PI) / 2);
    const cos = Math.cos((turn * Math.PI) / 2);
    const width = mix(card.height, stage.width);
    // A tall phone can start with a card narrower than 9:16. Match the
    // stage aspect before revealing the first frame so it never stretches.
    const height = width * (ratio + (stage.height / stage.width - ratio) * smooth(t * 2));

    // Fit the rotating corners inside the area between the full cover and
    // the final player, including the space reserved for playback controls.
    const fit = Math.min(
      1,
      mix(bounds.width, stage.width) / (width * sin + height * cos),
      mix(bounds.height, stage.height) / (width * cos + height * sin)
    );
    const w = width * fit;
    const h = height * fit;
    const shift = (p: number) => `translate(${dx * p}px, ${dy * p}px)`;
    front.push({
      transform: `${shift(turn)} rotate(${angle}deg) scale(${h / card.width}, ${w / card.height})`,
      opacity: 1 - smooth((t - 0.53) / 0.41),
    });
    back.push({
      transform: `${shift(turn - 1)} rotate(${angle - 90}deg) scale(${w / stage.width}, ${h / stage.height})`,
      opacity: smooth((t - 0.32) / 0.18),
    });
  }
  return { front, back };
}

type Picture = { x: number; y: number; width: number; turned: boolean };

// Interpolate the visible span of a 16:9 picture during a quarter turn.
// Linear scaling would push the corners off both sides of a portrait phone.
export function fullscreenFrames(from: Picture, to: Picture): Keyframe[] {
  const result: Keyframe[] = [];
  const turning = from.turned !== to.turned;
  const steps = turning ? 36 : 1;
  const span = (picture: Picture) => picture.width * (picture.turned ? 9 / 16 : 1);
  for (let i = 0; i <= steps; i++) {
    const t = smooth(i / steps);
    const progress = turning ? (to.turned ? 1 - (1 - t) ** 1.6 : t ** 1.6) : t;
    const turn = to.turned ? progress : from.turned ? 1 - progress : 0;
    const radians = (turn * Math.PI) / 2;
    const width = (span(from) * (1 - progress) + span(to) * progress) /
      (Math.cos(radians) + (9 / 16) * Math.sin(radians));
    const dx = (from.x - to.x) * (1 - progress);
    const dy = (from.y - to.y) * (1 - progress);
    result.push({
      transform: `translate(${dx}px, ${dy}px) rotate(${turn * 90}deg) scale(${width / to.width})`,
    });
  }
  return result;
}
