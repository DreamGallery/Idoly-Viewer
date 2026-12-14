import { useEffect, useState } from 'react';
import { readMovies, type Film, type MovieLibrary } from './movies';
import { loadReplayAudio } from './story-source';
import { compile } from './timeline';
import { Episode, ReplayDialog } from './StoryReplay';

// Pure video episodes have a timeline but no editable translation document.
export default function FilmEpisode({ film, close }: { film: Film; close: () => void }) {
  const [preview, setPreview] = useState<{ library: MovieLibrary; make: ReturnType<typeof compile> }>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    void readMovies()
      .then(async (library) => {
        const make = compile(film.script, [], new Map(), await loadReplayAudio(library));
        make([]);
        if (active) setPreview({ library, make });
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [film]);
  return (
    <ReplayDialog close={close}>
      {(dismiss) => <Episode id={film.id} film={film} fallback={film.title} unavailable={failed}
        make={preview?.make} library={preview?.library} dismiss={dismiss} />}
    </ReplayDialog>
  );
}
