import type { Fitting } from './fitting';
import type { Character } from '../shared/idoly-types';
import { homePose } from '../replay/home-motion';

export type Outfit = { body: string; hair: string; face: string; name?: string; variant?: number | string };
export type Model = { character: Character; outfits: Outfit[]; fitting?: Fitting };
export type Library = { models: Model[]; motions: string[]; phone?: string };
export const shots = ['全身', '半身', '面部'] as const;

export function availableModels(
  characters: Character[],
  wardrobe: Outfit[],
  parts: string[],
  players: Character[] = []
): Model[] {
  const known = new Set(parts);
  const originals = new Map(characters.map((c) => [c.id, c]));
  const cast = players.length ? players : characters;
  return cast.flatMap((player) => {
    const original = originals.get(player.id);
    const character = original
      ? { ...original, image: player.image || original.image, profile: original.profile ?? player.profile }
      : player;
    const prefix = 'mdl_chr_' + character.id + '-';
    const outfits = wardrobe.filter((o) =>
      [o.body, o.hair, o.face].every((part) => known.has(part) && part.startsWith(prefix))
    );
    return outfits.length ? [{ character, outfits }] : [];
  });
}

// Earlier exports only have the basic wardrobe, including variants sharing a body.
export function fittingRoom(model: Model): Fitting {
  return model.fitting ?? {
    outfits: model.outfits.map((o) => ({ ...o, id: outfitKey(o) })),
    styles: [],
    reactions: [],
  };
}

const clothes: Record<string, string> = {
  casl: '便服',
  schl: '校服',
  newy: '新年服',
  idol: '演出服',
  mizg: '泳装',
  fest: '演出服',
  magi: '演出服',
};
export function outfitKey(outfit: Outfit) {
  return outfit.variant ? outfit.body + '@' + outfit.hair : outfit.body;
}

export function outfitLabel(outfit: Outfit, translate: (source: string) => string) {
  const type = clothes[outfit.body.split('-')[1]];
  const name = outfit.name?.trim();
  const label = [type && translate(type), name].filter(Boolean).join(' · ') || translate('套装');
  return outfit.variant ? label + ' · ' + String(outfit.variant).padStart(2, '0') : label;
}

const categories: Record<string, string> = {
  idle: '待机',
  appr: '走近',
  etc: '专属动作',
  talk: '交谈',
  pos: '站姿',
  glad: '欣喜',
  bow: '鞠躬',
  wink: '眨眼',
  ask: '询问',
  think: '思考',
  deny: '否认',
  rep: '回应',
  surp: '惊讶',
  angry: '生气',
  sad: '悲伤',
  trouble: '困扰',
  emb: '害羞',
  moji: '扭捏',
  tired: '疲惫',
  emot: '感动',
  empa: '共鸣',
  sign: '示意',
  enter: '入场',
  exit: '退场',
  phoneon: '接电话',
  phoneoff: '挂电话',
  storyIdle: '剧情待机',
  homeArrival: '主页走近',
  react: '专属反应',
  yes: '点头',
  no: '摇头',
  bye: '告别',
  cry: '哭泣',
  dance: '舞蹈',
  song: '唱歌',
  handover: '递交',
  handshake: '握手',
  running: '跑步',
  turn: '转身',
  search: '寻找',
  phonetalk: '通话',
  personalCall: '专属通话',
  phonewatch: '查看手机',
  clb: 'CLB',
  cm: 'CM',
  oneoff: '特殊动作',
  other: '其他动作',
  story: '剧情动作',
  storySolo: '专属剧情动作',
  change: '开始换装',
  changefinish: '完成换装',
  event: '活动动作',
  sideidle: '主页待机',
  sidereact: '主页反应',
  lessondance: '舞蹈练习',
  lessonpair: '练习室互动',
  lessonreact: '练习室姿势',
  livingpair: '客厅互动',
  livingreact: '客厅姿势',
  officepair: '办公室互动',
  officereact: '办公室姿势',
  dressroompair: '更衣室互动',
  dressroomreact: '更衣室姿势',
  photoIdle: '摄影待机',
  pose: '摄影姿势',
  pattern: '摄影动作',
  outingIdle: '外出待机',
  outingReact: '外出互动',
  soloIdle: '专属外出待机',
  soloReact: '专属外出互动',
};
// The common facial clips have numeric identifiers. Keep them next to the
// visible expression so similar variants can be matched to the same asset.
const faces: Record<number, string> = {
  1: '微笑',
  2: '忧虑',
  3: '忧虑',
  4: '惊讶',
  5: '自信',
  7: '脸红',
  8: '脸红微笑',
  10: '惊讶',
  11: '生气',
  14: '闭眼微笑',
  20: '困扰',
  21: '脸红',
  25: '怀疑',
  26: '怀疑',
  27: '脸红',
  28: '脸红',
  32: '认真',
  33: '认真',
  34: '微笑',
  36: '闭眼',
  37: '自信',
  39: '闭眼',
  42: '闭眼微笑',
  44: '闭眼微笑',
  45: '闭眼',
  46: '闭眼微笑',
  47: '脸红',
  48: '微笑',
  49: '闭眼微笑',
  50: '闭眼微笑',
  53: '疲惫',
  54: '脸红',
  55: '脸红',
  56: '脸红微笑',
  57: '脸红微笑',
  58: '脸红微笑',
  59: '认真',
  60: '认真',
  61: '认真',
  63: '闭眼微笑',
  64: '微笑',
  66: '惊讶',
  67: '生气',
  68: '眨眼',
};
type Choice = {
  name: string;
  number: string;
  kind: 'pose' | 'in' | 'lp' | 'hold';
  prop?: string;
};
export type Group = { label: string; choices: Choice[] };

function motionCode(source: string, owner: string, code: string, personality: string) {
  const personal = owner !== 'cmn';
  // The same pose has variants for each personality or pair of personalities.
  const variant = /-(a|b|c|d|e|bc|de)$/.exec(code);
  if (variant) {
    if (!personal && !variant[1].includes(personality)) return;
    code = code.slice(0, -variant[0].length);
  }
  if (/^\d+-\d+-\d+$/.test(code)) return { type: personal ? 'storySolo' : 'story', number: code };
  const outing = /^odekake(\d+)-(idle|react)-(\d+)(?:-cos-(\d+))?$/.exec(code);
  if (outing) {
    const [, scene, mode, take, costume] = outing;
    const type = (personal ? 'solo' : 'outing') + (mode === 'idle' ? 'Idle' : 'React');
    return { type, number: [scene, take, costume].filter(Boolean).join('-') };
  }

  const match = /^([a-z]+)-(\d+(?:-\d+)*)(?:-start|-add)?$/.exec(code);
  if (!match) return;
  let type = match[1];
  const number =
    match[2].replace(/^0(?=\d\d)/, '') + (type === 'pose' && variant ? '-' + variant[1].toUpperCase() : '');
  if (type === 'idle' && source === 'adv') type = 'storyIdle';
  if (type === 'idle' && source === 'photo') type = 'photoIdle';
  if (type === 'appr' && source === 'home') type = 'homeArrival';
  if (type === 'etc' && !personal) type = 'other';
  if (type === 'phonetalk' && personal) type = 'personalCall';
  return { type, number };
}

export function modelOptions(
  names: string[],
  idol: string,
  phone?: string,
  room?: { personality?: string; separateIdle?: boolean }
) {
  const standby = homePose(names, idol);
  const expressions: { name: string; number: string; label: string; loop: boolean }[] = [];
  const groups = new Map<string, Choice[]>();
  for (const name of names) {
    const match = /^mot_(adv|all|dress|event|home|photo)_chr_([a-z]+)_([a-z0-9-]+)_(in|lp|pose)$/.exec(name);
    if (!match) continue;
    const [, source, owner, code, kind] = match;
    if (owner !== 'cmn' && owner !== idol) continue;
    const option = motionCode(source, owner, code, room?.personality ?? 'a');
    if (!option) continue;
    const { type, number } = option;
    if (type === 'facial') {
      expressions.push({
        name,
        number,
        label: kind === 'lp' && number === '65' ? '悲伤' : (faces[Number(number)] ?? '表情'),
        loop: kind === 'lp',
      });
      continue;
    }
    // The ten voiced fitting reactions are already listed per character.
    if (!categories[type]) continue;
    if (
      type === 'storyIdle' &&
      code === 'idle-001' &&
      kind === 'pose' &&
      name !== standby &&
      !room?.separateIdle
    )
      continue;
    const hold = source === 'photo' && type === 'pose';
    const still = kind === 'pose' || (source === 'home' && type.endsWith('react'));
    const list = groups.get(type) || [];
    list.push({
      name,
      number,
      kind: hold ? 'hold' : still ? 'pose' : kind === 'lp' ? 'lp' : 'in',
      prop: type.startsWith('phone') || type === 'personalCall' ? phone : undefined,
    });
    groups.set(type, list);
  }
  const motions: Group[] = [];
  for (const [type, label] of Object.entries(categories)) {
    const choices = groups.get(type);
    if (choices) motions.push({ label, choices });
  }
  return { motions, expressions, standby };
}
