import { useEffect, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { t } from '../i18n';
import { downloadMessageFile } from '../message/drafts';
import { read } from '../replay/runtime';
import { defaultManagerName, resolveManagerName } from '../shared/manager';
import {
  importTranslations,
  exportTranslations,
  type Talk,
  type Line,
  type Changes,
  type Mapping,
} from './translations';

let mapping: Promise<Record<string, Mapping>> | undefined;
function loadMapping() {
  return (mapping ??= read<Record<string, Mapping>>('export-map.json').catch((error) => {
    mapping = undefined;
    throw error;
  }));
}

export default function TalkEditor({
  talk,
  changes,
  update,
  index,
  name,
}: {
  talk: Talk;
  changes: Changes;
  update: (changes: Changes) => void;
  index: number;
  name: string;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const list = panel.current?.querySelector<HTMLElement>('.ht-list');
    const row = list?.querySelector<HTMLElement>('[data-current=true]');
    if (!row || !list || list.contains(document.activeElement)) return;
    const top = row.offsetTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTo({
        top: Math.max(0, top - 8),
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
  }, [index]);
  function save(next: Changes, message: string) {
    update(next);
    try {
      localStorage.setItem('hometalk.v1.' + talk.id, JSON.stringify(next));
      setNotice(message);
    } catch {
      setNotice(t('保存失败，请导出备份'));
    }
  }
  function edit(line: Line, zh: string) {
    save({ ...changes, [line.id]: { text: line.text, zh } }, t('已保存到本机'));
  }
  async function transfer(input?: File) {
    setBusy(true);
    try {
      const fields = (await loadMapping())[talk.id];
      if (input) {
        const imported = importTranslations(talk, fields, await input.text());
        if (!panel.current) return;
        const conflict = Object.entries(imported).some(
          ([id, line]) => changes[id]?.zh.trim() && changes[id].zh !== line.zh
        );
        if (conflict && !window.confirm(t('替换当前对话中已有的译文？'))) return;
        save({ ...changes, ...imported }, t('已导入 {count} 行', { count: Object.keys(imported).length }));
      } else {
        downloadMessageFile(talk.id + '.json', exportTranslations(talk, fields, changes));
      }
    } catch (error) {
      setNotice(
        error instanceof Error && error.message !== 'export-map.json'
          ? t(error.message)
          : t(input ? '无法导入草稿' : '导出失败')
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ht-edit" ref={panel}>
      <header>
        <strong>{talk.zhTitle || talk.title}</strong>
        <input
          type="file"
          ref={file}
          hidden
          accept=".json,application/json"
          onChange={(event) => {
            const next = event.target.files?.[0];
            event.target.value = '';
            if (next) void transfer(next);
          }}
        />
        <button type="button" disabled={busy} onClick={() => file.current?.click()}>
          <Upload size={14} />
          {t('导入 JSON')}
        </button>
        <button type="button" disabled={busy} onClick={() => void transfer()}>
          <Download size={14} />
          {t('导出 JSON')}
        </button>
      </header>
      <div className="ht-list">
        {talk.lines.map((line, i) => (
          <article key={line.id} data-current={index === i}>
            <strong>
              {i + 1} · {line.manager ? defaultManagerName : name}
            </strong>
            <p lang="ja">{resolveManagerName(line.text)}</p>
            <textarea
              aria-label={t('第 {row} 行译文', { row: i + 1 })}
              rows={Math.min(6, line.text.trimEnd().split('\n').length + 1)}
              value={changes[line.id]?.zh ?? ''}
              readOnly={busy}
              onChange={(event) => edit(line, event.target.value)}
            />
          </article>
        ))}
      </div>
      {notice && <div role="status">{notice}</div>}
    </section>
  );
}
