import type { PhoneCue } from './types';

export interface PhoneEditorCue extends PhoneCue {
  translation?: string;
}

export function phoneTime(milliseconds: number, precise = false): string {
  const value = Math.max(0, Math.round(milliseconds));
  const minutes = Math.floor(value / 60000);
  const seconds = Math.floor(value / 1000) % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}${precise ? '.' + String(value % 1000).padStart(3, '0') : ''}`;
}

export function cueIssues(cues: PhoneEditorCue[], durationMs = 0): Map<number, string> {
  const issues = new Map<number, string>();
  cues.forEach((cue, index) => {
    if (!Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs) || cue.startMs < 0 || cue.endMs <= cue.startMs) {
      issues.set(index, '结束时间需要晚于开始时间。');
    } else if (durationMs > 0 && cue.endMs > durationMs + 50) {
      issues.set(index, '字幕结束时间超出音频长度。');
    } else if (index > 0 && cue.startMs < cues[index - 1].endMs) {
      issues.set(index, '与上一句时间重叠，请调整时间。');
    }
  });
  return issues;
}

export function splitPhoneCue(cue: PhoneEditorCue, atMs: number, caret: number): [PhoneEditorCue, PhoneEditorCue] | null {
  const boundary = Math.round(atMs);
  if (boundary - cue.startMs < 100 || cue.endMs - boundary < 100) return null;
  const translation = cue.translation || '';
  const index = Math.max(0, Math.min(translation.length, caret));
  return [
    { ...cue, endMs: boundary, translation: translation.slice(0, index).trimEnd() },
    { startMs: boundary, endMs: cue.endMs, text: '', translation: translation.slice(index).trimStart() },
  ];
}

export function subtitleText(cue: PhoneEditorCue): string {
  return (cue.translation?.trim() || cue.text).replace(/(?:\r?\n\s*)+$/, '');
}

export function exportPhoneJson(cues: PhoneEditorCue[], durationMs = 0): string {
  if (cueIssues(cues, durationMs).size) throw new Error('请先修正字幕时间。');
  return JSON.stringify(cues.map(cue => ({ startMs: cue.startMs, endMs: cue.endMs, text: subtitleText(cue) })), null, 2) + '\n';
}

export function exportPhoneSrt(cues: PhoneEditorCue[], durationMs = 0): string {
  if (cueIssues(cues, durationMs).size) throw new Error('请先修正字幕时间。');
  const stamp = (ms: number) => {
    const hours = Math.floor(ms / 3600000);
    return `${String(hours).padStart(2, '0')}:${phoneTime(ms % 3600000, true).replace('.', ',')}`;
  };
  return cues.filter(cue => subtitleText(cue)).map((cue, index) => `${index + 1}\n${stamp(cue.startMs)} --> ${stamp(cue.endMs)}\n${subtitleText(cue)}`).join('\n\n') + '\n';
}

export function phoneSubtitleAt(cues: PhoneEditorCue[], timeMs: number): PhoneEditorCue | undefined {
  return cues.find(cue => cue.startMs <= timeMs && timeMs < cue.endMs);
}
