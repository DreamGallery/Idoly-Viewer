import { replayAsset } from '../shared/replay-assets';
import type { Directory } from '../story/StoryDirectory';
import type { Film, MovieLibrary } from './movies';

// Standalone episodes may create a normal event. Supplemental videos stay
// inside an existing group verified by the local indexer.
export function withFilmEpisodes(directory: Directory, library: MovieLibrary): Directory {
  if (directory.revision != null && directory.revision !== library.revision) return directory;
  if (!library.episodes?.length || !library.groups?.length) return directory;
  const nodes = { ...directory.nodes };
  const episodes: Film[] = [...(directory.episodes ?? [])];
  const order = new Map(library.groupOrder?.map((id, i) => [id, i]));
  const assigned = new Set([...Object.keys(directory.stories), ...episodes.map((film) => film.id)]);
  for (const group of library.groups) {
    const current = nodes[group.id];
    const parent = nodes[group.parent ?? 'event:normal'];
    if (!parent || (current ? current.parent !== parent.id : !!group.parent)) continue;
    const films = library.episodes.filter(
      (f) => f.group === group.id && group.stories.includes(f.id) && !assigned.has(f.id)
    );
    if (!films.length) continue;
    const existing = current?.stories ?? [];
    const members = new Set([...existing, ...films.map((f) => f.id)]);
    const stories = [...new Set([...group.stories, ...existing])].filter((id) => members.has(id));
    for (const film of films) {
      episodes.push(film);
      assigned.add(film.id);
    }
    if (!current) {
      const children = [...parent.children];
      const index = children.findIndex((id) => (order.get(id) ?? -1) > (order.get(group.id) ?? Infinity));
      children.splice(index < 0 ? children.length : index, 0, group.id);
      nodes[parent.id] = { ...parent, children };
    }
    nodes[group.id] = {
      ...(current ?? {
        id: group.id,
        parent: parent.id,
        label: group.label,
        children: [],
        images: group.cover
          ? [{ url: replayAsset('movies/' + group.cover), label: group.label, aspect_ratio: 4 }]
          : [],
        sortTime: group.sortTime,
      }),
      stories,
      count: (current?.count ?? 0) + films.length,
    };
    for (let id: string | null = parent.id; id; id = nodes[id].parent) {
      nodes[id] = { ...nodes[id], count: nodes[id].count + films.length };
    }
  }
  return { ...directory, nodes, episodes };
}
