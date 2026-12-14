import { useId, useState } from 'react';
import type { RosterGroup } from '../shared/idoly-types';

export default function GroupWordmark({ group, name }: { group?: RosterGroup; name: string }) {
  const [failed, setFailed] = useState<string>();
  const ink = useId();
  const src = group?.wordmark;
  if (!src || src === group?.emblem || src === failed) return <>{name}</>;
  return <svg className="roster-wordmark" data-group={group?.id} role="img" aria-label={name}>
    <defs>
      <filter id={ink} colorInterpolationFilters="sRGB">
        <feFlood floodColor="var(--group-mark)"/>
        <feComposite in2="SourceAlpha" operator="in"/>
      </filter>
    </defs>
    <image href={src} width="100%" height="100%" preserveAspectRatio="xMinYMid meet"
      filter={`url(#${ink})`} onError={() => setFailed(src)}/>
  </svg>;
}
