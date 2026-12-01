import type { MessageThread, PhoneCue } from './types';

export interface MessageTranslation { text: string; choiceText: string }
export interface EditablePhoneCue extends PhoneCue { translation?: string }
export interface MessageDraft {
  version: 1;
  threadId: string;
  sourceSha256: string;
  messages: Record<string, MessageTranslation>;
  phones: Record<string, EditablePhoneCue[]>;
}
export const messageDraftKey = (thread: MessageThread) => `idoly-message-draft-v1:${thread.id}:${thread.sourceSha256}`;

export function emptyMessageDraft(thread: MessageThread): MessageDraft {
  return { version: 1, threadId: thread.id, sourceSha256: thread.sourceSha256, messages: {}, phones: {} };
}

export function parseMessageDraft(raw: string, thread: MessageThread): MessageDraft {
  const value = JSON.parse(raw) as MessageDraft;
  if (value?.version !== 1 || value.threadId !== thread.id || value.sourceSha256 !== thread.sourceSha256
    || !value.messages || typeof value.messages !== 'object' || Array.isArray(value.messages)
    || !value.phones || typeof value.phones !== 'object' || Array.isArray(value.phones)) throw new Error('草稿与当前原文不匹配');
  const lines = new Set(thread.messages.map(line => line.id));
  for (const [id, line] of Object.entries(value.messages)) {
    if (!lines.has(id) || !line || typeof line.text !== 'string' || typeof line.choiceText !== 'string') throw new Error('消息草稿格式不正确');
  }
  const phones = new Set(thread.phones.map(phone => phone.id));
  for (const [id, cues] of Object.entries(value.phones)) {
    if (!phones.has(id) || !Array.isArray(cues) || cues.length > 10000 || cues.some(cue => !cue
      || !Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs)
      || typeof cue.text !== 'string' || (cue.translation !== undefined && typeof cue.translation !== 'string'))) throw new Error('电话字幕草稿格式不正确');
  }
  return value;
}

export function exportMessageTranslations(thread: MessageThread, draft: MessageDraft): string {
  const translated = Object.fromEntries(thread.messages.flatMap(line => {
    const text = draft.messages[line.id];
    if (!text) return [];
    return (['text', 'choiceText'] as const).filter(field => line[field] && text[field].trim()).map(field => [
      `details[key=${JSON.stringify({ messageDetailId: line.id })}].${field}`, text[field].trimEnd(),
    ]);
  }));
  return JSON.stringify({ [thread.id]: translated }, null, 2);
}

export function downloadMessageFile(name: string, value: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([value], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
