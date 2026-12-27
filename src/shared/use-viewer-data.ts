import { useEffect, useMemo, useState } from 'react';
import type { Directory } from '../story/StoryDirectory';
import type { Catalog, CharacterRoster } from './idoly-types';
import { replayBase } from './replay-assets';
import { resourceJson } from './resource-snapshot';

// Catalogs published before the roster index lack MasterDB's characterType.
const legacyOriginalGroups = new Set(Array.from({ length: 6 }, (_, index) => 'character_group_' + (index + 1)));

export function useViewerData(home: boolean, groupDirectory: boolean) {
  const [roster, setRoster] = useState<CharacterRoster | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [rosterError, setRosterError] = useState('');
  const [archive, setArchive] = useState<{ catalog: Catalog; directory: Directory } | null>(null);
  const [archiveError, setArchiveError] = useState('');
  const needsArchive = !home || legacy;
  const needsRoster = home || groupDirectory;

  useEffect(() => {
    if (!needsRoster || roster || legacy) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout>;
    function load() {
      resourceJson<CharacterRoster>('/data/roster.json', { signal: controller.signal, cache: 'no-cache' })
        .then(value => { if (!controller.signal.aborted) { setRoster(value); setRosterError(''); } })
        .catch(error => {
          if (controller.signal.aborted) return;
          // Older releases predate the small roster. Their catalog still provides names and portraits.
          if (error.message === 'HTTP 404' || error instanceof SyntaxError) { setLegacy(true); return; }
          setRosterError('资料暂时无法加载，请稍后重试。');
          if (error.message === 'HTTP 503') retry = setTimeout(load, 30000);
        });
    }
    load();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [needsRoster, roster, legacy]);

  useEffect(() => {
    if (!needsArchive || archive) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout>;
    async function load() {
      const init = { signal: controller.signal, cache: 'no-cache' as const };
      try {
        // resourceJson pins both requests to the same published snapshot.
        const [catalog, index] = await Promise.all([
          resourceJson<Catalog>('/data/catalog.json?schema=translation-status-v1', init),
          resourceJson<Directory>('/data/directory.json?schema=event-supplements-v2', init),
        ]);
        let directory = index;
        if (replayBase) {
          try {
            const [{ withFilmEpisodes }, { readMovies }] = await Promise.all([
              import('../replay/episode-directory'), import('../replay/movies'),
            ]);
            directory = withFilmEpisodes(directory, await readMovies());
          } catch {
            // The editor must also work when supplemental footage is unavailable.
          }
        }
        if (!controller.signal.aborted) { setArchive({ catalog, directory }); setArchiveError(''); }
      } catch (error) {
        if (controller.signal.aborted) return;
        const preparing = error instanceof Error && error.message === 'HTTP 503';
        setArchiveError(preparing ? '剧情资源正在准备，完成后将自动载入。' : '无法载入剧情目录与分组索引');
        if (preparing) retry = setTimeout(load, 30000);
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [needsArchive, archive]);

  const homeData = useMemo(() => {
    if (roster || !legacy || !archive) return roster;
    return {
      groups: archive.catalog.groups.filter(group => legacyOriginalGroups.has(group.id)),
      characters: archive.catalog.characters.filter(member => legacyOriginalGroups.has(member.group)),
    };
  }, [roster, legacy, archive]);

  return {
    data: archive?.catalog ?? null, directory: archive?.directory ?? null,
    roster, homeData,
    error: home && !legacy ? rosterError : archiveError,
  };
}
