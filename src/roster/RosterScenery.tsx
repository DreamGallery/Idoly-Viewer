import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RosterGroup } from '../shared/idoly-types';
import { getPageMotion, holdPageArtwork } from '../motion/page-motion';
import './scenery-transition.css';

type Cover = { group?: RosterGroup; image: HTMLImageElement | null };
type Props = {
  group?: RosterGroup;
  requestedGroup?: RosterGroup;
  switchMs: number;
  onReady: (group?: RosterGroup) => void;
};

export default function RosterScenery({ group, requestedGroup, switchMs, onReady }: Props) {
  const artwork = useRef<HTMLDivElement>(null);
  const displayed = useRef<Cover | null>(null);
  const [prepared, setPrepared] = useState<Cover | null>(null);

  useEffect(() => {
    // A selection may return to the visible group before its replacement decodes.
    if (displayed.current && displayed.current.group === requestedGroup) {
      setPrepared(displayed.current);
      onReady(requestedGroup);
      return;
    }
    let obsolete = false;
    const loading = new Set<HTMLImageElement>();
    // Both sizes show the same artwork. A thumbnail can open the page while
    // the full-size image decodes; a late thumbnail must never replace it.
    const urls = [...new Set([requestedGroup?.coverThumb, requestedGroup?.cover].filter((url): url is string => Boolean(url)))];
    let best = -1;
    const release = holdPageArtwork();
    function present(image: HTMLImageElement | null) {
      setPrepared({ group: requestedGroup, image });
      onReady(requestedGroup);
    }
    if (!urls.length) { present(null); release(); }
    urls.forEach(async (url, rank) => {
      const image = new Image();
      loading.add(image);
      image.alt = '';
      image.decoding = 'async';
      image.fetchPriority = rank === 0 ? 'high' : 'low';
      image.src = url;
      try {
        await image.decode();
        if (!obsolete && rank > best) {
          best = rank;
          present(image);
        }
      } catch {
        // The other size can still succeed. Otherwise show the group background.
      } finally {
        loading.delete(image);
        if (best === urls.length - 1 || !loading.size) release();
        if (!obsolete && !loading.size && best === -1) present(null);
      }
    });
    return () => {
      obsolete = true;
      release();
      for (const image of loading) image.removeAttribute('src');
    };
  }, [requestedGroup, onReady]);

  useLayoutEffect(() => {
    const surface = artwork.current;
    if (!surface || !prepared || prepared.group !== group || prepared === displayed.current) return;
    displayed.current = prepared;
    const previous = Array.from(surface.children);
    const image = prepared.image;
    if (!previous.length || !switchMs || getPageMotion()?.phase === 'waiting') {
      surface.replaceChildren(...(image ? [image] : []));
      return;
    }
    // The previous cover stays opaque under its successor, even if another switch interrupts.
    if (image) surface.append(image);
    const layer = image ?? surface;
    const opacity = image ? [0, 1] : [Number(getComputedStyle(surface).opacity), 0];
    const animation = layer.animate({ opacity }, { duration: switchMs, easing: 'ease-out' });
    const retirePrevious = () => {
      for (const node of previous) if (node !== displayed.current?.image) node.remove();
    };
    void animation.finished.then(retirePrevious, retirePrevious);
    return () => {
      // A fade to the plain group background must not dim a newly selected cover.
      if (!image) animation.cancel();
    };
  }, [group, prepared, switchMs]);

  return <div className="roster-scenery" aria-hidden="true">
    <div ref={artwork} className="roster-ensemble"/>
    <div className="roster-grain"/>
    <i className="roster-flare flare-a"/><i className="roster-flare flare-b"/><i className="roster-flare flare-c"/>
    <div key={group?.id} className="roster-sweep"/>
  </div>;
}
