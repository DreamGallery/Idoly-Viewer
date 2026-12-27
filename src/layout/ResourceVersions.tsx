import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import InlineReveal from '../motion/InlineReveal';
interface Version { revision: string | number; from_revision: string | number; filename: string; bytes: number; sha256: string; created_at: string | number }
interface Versions { revision?: string | number; versions: Version[] }
const size = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
export default function ResourceVersions({ revision }: { revision?: string | number | null }) {
  const [data, setData] = useState<Versions>();
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: Event) => {
      const panel = details.current;
      if (panel && !event.composedPath().includes(panel)) panel.open = false;
    };
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('focusin', closeOutside, true);
    const controller = new AbortController();
    fetch('/api/resources/versions', { signal: controller.signal }).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(value => { setData(value); setError(false); }).catch(e => { if (e.name !== 'AbortError') setError(true); });
    return () => {
      controller.abort();
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('focusin', closeOutside, true);
    };
  }, [open]);
  return <details ref={details} className="header-resource" onToggle={e => setOpen(e.currentTarget.open)} onKeyDown={e => {
    if (e.key === 'Escape' && e.currentTarget.open) {
      e.preventDefault();
      e.currentTarget.open = false;
      e.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary aria-label={t('资源版本与下载')}>{t('资源版本 {revision}', {revision:revision ?? data?.revision ?? '—'})}<ChevronDown size={12} aria-hidden="true" /></summary>
    <div className="header-resource-panel"><strong>{t('资源更新包')}</strong>
      <div className="resource-version-list">
        <InlineReveal open={!!data?.versions.length}>
          {data?.versions.slice(0, 5).map(v => (
            <a className="resource-version-item" key={v.filename} href={'/api/resources/download/' + encodeURIComponent(v.filename)} download aria-label={t('下载资源更新包 {fromRevision} 至 {revision}（{size}）',{fromRevision:v.from_revision,revision:v.revision,size:size(v.bytes)})}>
              <span className="resource-version-info">
                <b>{t('Revision {revision}', {revision:v.revision})}</b>
                <small>{v.from_revision} → {v.revision} · {size(v.bytes)}</small>
              </span>
              <Download size={18} aria-hidden="true" />
            </a>
          ))}
        </InlineReveal>
        {!data?.versions.length && <p role="status">{t(error ? '版本列表暂时无法加载' : data ? '暂无可下载的资源包' : '正在加载…')}</p>}
      </div>
    </div>
  </details>;
}
