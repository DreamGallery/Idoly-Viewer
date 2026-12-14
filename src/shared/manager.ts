export const defaultManagerName = 'マネージャー';
export const defaultLoveName = '牧野航平';

// Only substitute at display time. A name such as "$&" is literal text.
export function resolveManagerName(text: string, name = defaultManagerName) {
  return text.replace(/\{user\}/g, () => name);
}
