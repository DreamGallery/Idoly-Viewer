import { replayAsset } from '../shared/replay-assets';
import { read } from '../replay/runtime';
import type { Character } from '../shared/idoly-types';
import type { Fitting } from './fitting';
import { availableModels, type Outfit } from './model-library';

export async function loadModels(characters: Character[]) {
  const [parts, wardrobe, players, rooms] = await Promise.all([
    read<string[]>('models.json'),
    read<Outfit[]>('wardrobe.json'),
    // Older local builds only include the card roster.
    read<Character[]>('players.json').catch(() => []),
    read<Record<string, Fitting>>('fitting.json').catch(() => undefined),
  ]);
  for (const player of players) {
    if (/^[a-z0-9]+$/.test(player.id)) player.image = replayAsset('players/' + player.id + '.png');
  }
  const models = availableModels(characters, wardrobe, parts, players);
  for (const model of models) {
    const room = rooms?.[model.character.id];
    if (room?.outfits.length) model.fitting = room;
  }
  return {
    models,
    phone: parts.find((name) => name === 'mdl_prp_smartphone-normal-l00_smartphone'),
  };
}
