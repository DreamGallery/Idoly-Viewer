import { useSyncExternalStore } from 'react';
import { defaultLoveName, defaultManagerName } from '../shared/manager';

function playerNameStore(key: string) {
  const listeners = new Set<() => void>();
  function read() {
    try {
      return localStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  }
  let value = read();
  function update(next: string) {
    if (value === next) return;
    value = next;
    listeners.forEach((notify) => notify());
  }
  if (typeof window !== 'undefined')
    window.addEventListener('storage', (event) => {
      if (event.key === key || event.key === null) update(read());
    });

  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    get: () => value,
    set(next: string) {
      update(next);
      try {
        if (next) localStorage.setItem(key, next);
        else localStorage.removeItem(key);
      } catch {
        /* The session keeps the name when persistence is unavailable. */
      }
    },
  };
}

const storyName = playerNameStore('idoly.replay.player');
const loveName = playerNameStore('idoly.replay.love.player');

export function currentPlayerName(love: boolean) {
  return (love ? loveName : storyName).get().trim() || (love ? defaultLoveName : defaultManagerName);
}

export function usePlayerName(love: boolean) {
  const store = love ? loveName : storyName;
  const value = useSyncExternalStore(store.subscribe, store.get, () => '');
  return [value, store.set] as const;
}
