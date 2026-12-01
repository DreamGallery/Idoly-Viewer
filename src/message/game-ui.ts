import { createContext, useContext } from 'react';
import metadata from './game-ui-assets.json';

type Sprite = { url: string; size: number[]; cssSlice?: number[] };
export const sprites: Record<string, Sprite> = metadata;
export const messageBackground = metadata.ip_bg.animation;
export const GameUiImages = createContext<Record<string, string>>({});
export function useGameImage(name: string) {
  const images = useContext(GameUiImages);
  const file = sprites[name]?.url || `/images/message-ui/${name}.png`;
  return images[file.slice(file.lastIndexOf('/') + 1)] || file;
}
