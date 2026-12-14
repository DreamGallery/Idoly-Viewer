import { resolveManagerName } from '../shared/manager';
import type { MessageLine } from './types';

/** Only the Japanese source, including fallback text, has a dynamic manager name. */
export function messageText(source: string, translation?: string): string {
  return (translation?.trim() || resolveManagerName(source)).replace(/\\n/g, '\n');
}

/** Keep sibling replies together, and place shared continuations after every branch. */
export function orderMessageLines(messages: MessageLine[], rootId: string | null): MessageLine[] {
  if (!messages.length) return [];
  const indexed = new Map(messages.map(line => [line.id, line]));
  if (!rootId || !indexed.has(rootId) || indexed.size !== messages.length) {
    throw new Error('消息接续关系无效，请重新生成索引');
  }
  const incoming = new Map(messages.map(line => [line.id, 0]));
  for (const line of messages) {
    for (const id of line.nextIds) {
      const count = incoming.get(id);
      if (count === undefined) throw new Error('消息接续关系无效，请重新生成索引');
      incoming.set(id, count + 1);
    }
  }
  if (incoming.get(rootId) !== 0) throw new Error('消息接续关系无效，请重新生成索引');
  const queue = [rootId];
  const ordered: MessageLine[] = [];
  for (let offset = 0; offset < queue.length; offset++) {
    const line = indexed.get(queue[offset])!;
    ordered.push(line);
    for (const id of line.nextIds) {
      const count = incoming.get(id)! - 1;
      incoming.set(id, count);
      if (count === 0) queue.push(id);
    }
  }
  if (ordered.length !== messages.length) throw new Error('消息接续关系无效，请重新生成索引');
  return ordered;
}

export interface MessageRoute {
  lines: MessageLine[];
  choices: MessageLine[];
  choiceAt: string | null;
}

/** Choices are keyed by the branching line's ID, with the selected next ID as value. */
export function resolveMessageRoute(messages: MessageLine[], rootId: string | null,
  selections: Record<string, string> = {}): MessageRoute {
  const result: MessageRoute = { lines: [], choices: [], choiceAt: null };
  if (!rootId) return result;
  const indexed = new Map(messages.map(line => [line.id, line]));
  const visited = new Set<string>();
  let current: string | undefined = rootId;
  while (current) {
    const line = indexed.get(current);
    if (!line || visited.has(current)) throw new Error('消息接续关系无效，请重新生成索引');
    visited.add(current);
    result.lines.push(line);
    const next = line.nextIds.map(id => {
      const item = indexed.get(id);
      if (!item) throw new Error('消息接续关系无效，请重新生成索引');
      return item;
    });
    if (next.length > 1 || (next.length === 1 && next[0].choiceText)) {
      const selected: string | undefined = selections[current];
      if (!next.some(item => item.id === selected)) {
        result.choices = next;
        result.choiceAt = current;
        return result;
      }
      current = selected;
    } else current = next[0]?.id;
  }
  return result;
}
