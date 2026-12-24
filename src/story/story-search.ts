import type { Locale } from '../i18n';
import { characterNames, directoryLabel, storyDisplayTitle } from './story-labels';
import type { Catalog, Story } from '../shared/idoly-types';
import type { Directory } from './StoryDirectory';
import { matchesCardFilters, type CardFilters, type CardTraits } from './card-filters';
import { storyTranslationStatus } from './translation-status';

import type { Film } from '../replay/movies';

export type DirectoryStory = Story | Film;
type IndexedStory = {
  story: DirectoryStory;
  characters: string[];
  groups: Set<string>;
  search: string;
  status?: ReturnType<typeof storyTranslationStatus>;
  traits?: CardTraits;
};
export type StorySearchIndex = Map<string, IndexedStory[]>;

// Build search text once per release and UI language.
export function buildStorySearchIndex(catalog: Catalog | null, directory: Directory | null, locale: Locale = 'zh-CN'): StorySearchIndex {
  const index: StorySearchIndex = new Map();
  if (!catalog || !directory) return index;
  const groups = new Map(catalog.characters.map(character => [character.id, character.group]));
  const names = new Map(catalog.characters.map(c => [c.id, [c.originalName, c.name, c.translatedName, c.enName].filter(Boolean).join(' ')]));
  const originals = characterNames(catalog.characters);
  const labels = new Map<string, string>();
  function groupLabel(id: string): string {
    if (!labels.has(id)) {
      const node = directory!.nodes[id];
      const names = node ? [directoryLabel(node, originals, locale), node.label, node.translatedLabel] : [];
      labels.set(id, [...new Set(names.filter(Boolean)), node?.parent ? groupLabel(node.parent) : ''].join(' ').trim());
    }
    return labels.get(id)!;
  }
  for (const story of catalog.stories) {
    const entry = directory.stories[story.id];
    if (!entry?.indexVisible) continue;
    const category = story.category === 'love' ? 'event' : story.category;
    const characters = !story.activity && ['bond', 'card', 'hbd'].includes(story.category)
      ? [story.id.split('_')[story.category === 'hbd' ? 3 : 2]] : story.characters;
    const bucket = index.get(category) || [];
    bucket.push({
      story, characters,
      groups: new Set(characters.map(id => groups.get(id)).filter((id): id is string => id !== undefined)),
      search: `${storyDisplayTitle(story)} ${story.title} ${story.originalTitle} ${story.translatedTitle || ''} ${story.id} ${groupLabel(entry.group)} ${story.references.map(ref => ref.label).join(' ')} ${characters.map(id => names.get(id) || id).join(' ')}`.toLowerCase(),
      status: storyTranslationStatus(story),
      traits: directory.nodes[entry.group]?.cardTraits,
    });
    index.set(category, bucket);
  }
  for (const film of directory.episodes ?? []) {
    const owner = /^hbd:([^:]+):/.exec(film.group)?.[1];
    const category = owner ? 'hbd' : 'event';
    const bucket = index.get(category) ?? [];
    const group = owner && groups.get(owner);
    bucket.push({
      story: film, characters: owner ? [owner] : [], groups: new Set(group ? [group] : []),
      search: [film.title, film.id, groupLabel(film.group), owner && names.get(owner)].join(' ').toLowerCase(),
    });
    index.set(category, bucket);
  }
  return index;
}

export function filterStories(index: StorySearchIndex, filters: {
  category: string; character: string; group: string; status: string; query: string; cardFilters: CardFilters;
}): DirectoryStory[] {
  const { category, character, group, status, cardFilters } = filters;
  const query = filters.query.toLowerCase();
  return (index.get(category) || []).filter(entry =>
    (!character || entry.characters.includes(character)) &&
    (group === 'all' || entry.groups.has(group)) &&
    (category !== 'card' || matchesCardFilters(entry.traits, cardFilters)) &&
    (status === 'all' || entry.status === status) &&
    (!query || entry.search.includes(query))
  ).map(entry => entry.story);
}
