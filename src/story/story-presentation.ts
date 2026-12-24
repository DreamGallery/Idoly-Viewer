import type { Directory } from './StoryDirectory';
import type { DirectoryStory } from './story-search';

export function storySections(category: string, nodes: Directory['nodes'], counts: Record<string, number>) {
  const section = (id: string, label: string) => {
    const key = category + ':' + id;
    return {id, label, roots: nodes[key]?.children ?? [], count: counts[key] ?? 0};
  };
  if (category === 'event') {
    const views = [section('normal', '通常'), section('love', '特殊')];
    if (nodes['event:surprise']) views.push(section('surprise', '合宿惊喜'));
    return views;
  }
  if (category === 'bond' && nodes['bond:excursion']) {
    const outings = section('excursion', '外出');
    const roots = nodes.bond.children.filter(key => key !== 'bond:excursion');
    return [{id: 'normal', label: '交流', roots, count: counts.bond - outings.count}, outings];
  }
  return [];
}

// Both the toolbar and the list need the section actually shown after filtering.
export function storyListing(directory: Directory, category: string, filtered: DirectoryStory[], requested: string | null, searching: boolean) {
  const stories = new Map(filtered.map(story => [story.id, story]));
  const counts: Record<string, number> = {};
  function count(id: string): number {
    const node = directory.nodes[id];
    const own = node.stories.reduce((n, key) => n + Number(stories.has(key)), 0);
    return counts[id] = node.children.reduce((n, child) => n + count(child), own);
  }
  if (directory.nodes[category]) count(category);
  const sections = storySections(category, directory.nodes, counts);
  const preferred = sections.find(section => section.id === requested) ?? sections[0];
  const current = searching && preferred?.count === 0
    ? sections.find(section => section.count > 0) ?? preferred
    : preferred;
  const canSortByTime = category === 'card' || (category === 'event' && current?.id !== 'surprise');
  return { stories, counts, sections, current, canSortByTime };
}

export function isTextOnlyStoryGroup(id: string): boolean {
  return /^event:(?:cmn|excursion)(?::|$)/.test(id) || id === 'adv_event_2505_01';
}

export type StoryPart = { id: string; entries: { story: DirectoryStory; number: number | null }[] };

// Walk only the selected card. Filtering must not renumber its episodes, and
// supplemental films do not take the place of a numbered script.
export function storyParts(directory: Directory, root: string, stories: Map<string, DirectoryStory>): StoryPart[] {
  const parts: StoryPart[] = [];
  function visit(id: string) {
    const node = directory.nodes[id];
    for (const child of node.children) if (!child.endsWith(':other')) visit(child);
    const entries: StoryPart['entries'] = [];
    const withFilms = directory.episodes?.some(film => film.group === id);
    let scriptNumber = 0;
    for (const key of node.stories) {
      if (directory.stories[key]) scriptNumber++;
      const story = stories.get(key);
      if (!story) continue;
      if ('script' in story) {
        entries.push({ story, number: story.episode ?? null });
        continue;
      }
      const intro = node.parent === 'event:love' && story.category === 'event';
      const episode = story.activity?.episode ?? (story.category === 'main'
        ? story.references.find(ref => ref.table === 'StoryPart')?.episode
        : withFilms ? story.references.find(ref => ['ExtraStory', 'EventStory', 'LoveStoryEpisode'].includes(ref.table))?.episode : undefined);
      entries.push({ story, number: intro ? null : episode ?? scriptNumber });
    }
    if (entries.length) parts.push({ id, entries });
    for (const child of node.children) if (child.endsWith(':other')) visit(child);
  }
  visit(root);
  return parts;
}

export function storyDirectoryPath(category: string, character = '', group = 'all', view?: string): string {
  const params = new URLSearchParams();
  if (category !== 'main') params.set('category', category);
  if (view) params.set('view', view);
  if (category === 'card' && character) params.set('character', character);
  if (category === 'card' && group !== 'all') params.set('group', group);
  const query = params.toString();
  return query ? '/stories?' + query : '/stories';
}
