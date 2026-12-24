import { t, type Locale } from '../i18n';
import type { Character, Story } from '../shared/idoly-types';
import type { Directory } from './StoryDirectory';

export function storyDisplayTitle(story: Pick<Story, 'id' | 'title' | 'activity'> & { originalTitle?: string }): string {
  if (story.activity) return story.title;
  if (/^adv_userhbd_\d+_[a-z]+$/.test(story.id)) return t('玩家生日');
  const title = story.originalTitle || story.title;
  if (story.id === 'adv_event_2505_01_01' && title === story.id) return 'サキュまほ · プロローグ';
  return title;
}

export function characterNames(characters: Character[]) {
  return new Map(characters.map(c => [c.id, c.originalName || c.name]));
}

// Only labels constructed by the indexer are UI copy. MasterDB names are game content.
export function directoryLabel(node: Directory['nodes'][string], names: Map<string, string>, locale: Locale): string {
  const { id, label, parent } = node;
  if (id === 'bond') return t('交流剧情');
  if (!parent || ['event:normal', 'event:cmn', 'event:excursion', 'event:surprise', 'bond:excursion'].includes(id) || id.endsWith(':other') || id.endsWith(':unmapped')) return t(label);
  if (id === 'event:love') return t('特殊');
  if (['bond', 'card', 'hbd', 'event:cmn', 'event:excursion', 'event:surprise', 'bond:excursion'].includes(parent)) {
    return names.get(id.slice(parent.length + 1)) || label;
  }
  if (id.startsWith('hbd:')) {
    if (id.includes(':userhbd:')) return t('玩家生日');
    const year = /^(\d{4})年$/.exec(label);
    return year ? t('{year}年', { year: year[1] }) : t('偶像生日 · {sequence}', { sequence: id.slice(id.lastIndexOf(':') + 1) });
  }
  if (id.startsWith('st-part-') && id.includes(':')) {
    const chapter = /^第 (\d+) 章 · (.*)$/s.exec(label);
    if (chapter) return t('第 {chapter} 章 · {name}', { chapter: chapter[1], name: chapter[2] });
  }
  if (parent === 'event:love') {
    const date = /^若恋 · (\d{4})年(\d+)月$/.exec(label);
    if (date) {
      const month = new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1));
      const formatted = month.toLocaleDateString(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' });
      return t('若恋 · {date}', { date: formatted });
    }
  }
  if (id.startsWith('adv_card_')) return t('卡牌 {id}', { id: id.split('_')[3] });
  if (id.startsWith('adv_event_')) {
    const [, , eventId, groupId] = id.split('_');
    return t('活动 {eventId} · {groupId}', { eventId, groupId });
  }
  return label;
}

const mediaLabels = new Set(['生日纪念图', '动态卡面', '场景预览', '剧情预览', '卡面', '常服', '演出服', '觉醒前', '觉醒后',
  '主线剧情', '组合剧情', '交流剧情', '卡牌剧情', '活动剧情', '生日剧情']);

export function mediaDisplayLabel(label: string, title: string, sourceTitle?: string): string {
  if (label === title || label === sourceTitle) return title;
  if (label === '羁绊剧情') return t('交流剧情');
  if (mediaLabels.has(label)) return t(label);
  const stage = /^卡面 (\d+)$/.exec(label);
  if (stage) return t('卡面 {stage}', { stage: stage[1] });
  const suffix = /^(.*)·(觉醒前|觉醒后|常服|演出服)$/.exec(label);
  if (suffix) return t('{name} · {stage}', { name: suffix[1] === sourceTitle ? title : suffix[1], stage: t(suffix[2]) });
  return label;
}
