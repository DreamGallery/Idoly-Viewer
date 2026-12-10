export function isTextOnlyStoryGroup(id: string): boolean {
  return /^event:(?:cmn|excursion)(?::|$)/.test(id) || id === 'adv_event_2505_01';
}

export function storyDirectoryPath(category: string, character = '', group = 'all'): string {
  const params = new URLSearchParams();
  if (category !== 'main') params.set('category', category);
  if (category === 'card' && character) params.set('character', character);
  if (category === 'card' && group !== 'all') params.set('group', group);
  const query = params.toString();
  return query ? '/stories?' + query : '/stories';
}
