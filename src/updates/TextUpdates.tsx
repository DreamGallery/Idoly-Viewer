import { t, feedback, useLocale } from '../i18n';
import { characterNames, directoryLabel, storyDisplayTitle } from '../story/story-labels';
import type { Directory } from '../story/StoryDirectory';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageLink } from '../motion/PageTransition';
import PageLoading from '../motion/PageLoading';
import { ArrowRight, BookOpen, ChevronDown, Search, X } from 'lucide-react';
import { useJson } from '../shared/catalog';
import CardPreview from '../shared/CardPreview';
import type { Catalog } from '../shared/idoly-types';
import { groupUpdates, textUpdateView, type TextUpdate } from './text-updates';
import { isTextOnlyStoryGroup } from '../story/story-presentation';
import ListPagination from '../shared/ListPagination';

type Updates = { items: TextUpdate[]; source_commit: string; pending_count: number };
const normalize = (text: string) => text.normalize('NFKC').replace(/\s/g, '').toLocaleLowerCase();
const pageSize = 24;

// Adapted from Campus Viewer's TextUpdates: recent CSV commits, grouped chapters,
// category/change filters and pagination; uses this project's local catalog.
export default function TextUpdates({ catalog, categories, directory }: { catalog: Catalog; categories: Record<string, string>; directory: Directory | null }) {
  const { data, error } = useJson<Updates>('/data/updates.json');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [kind, setKind] = useState('all');
  const [page, setPage] = useState(1);
  const [openedAt] = useState(() => Date.now());
  const [params, setParams] = useSearchParams();
  const pendingOnly = params.get('view') === 'pending';
  const locale = useLocale();
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'Asia/Shanghai' }), [locale]);
  const stories = useMemo(() => new Map(catalog.stories.map(story => [story.id, story])), [catalog.stories]);
  const names = useMemo(() => new Map(catalog.characters.map(c => [c.id, [c.originalName, c.name, c.translatedName, c.enName].filter(Boolean).join(' ')])), [catalog.characters]);
  const groupPaths = useMemo(() => {
    const paths = new Map<string, { title: string; aliases: string }>();
    if (!directory) return paths;
    const { nodes } = directory;
    const originals = characterNames(catalog.characters);
    function visit(id: string, parentTitle: string, parentAliases: string) {
      const node = nodes[id];
      if (!node) return;
      const title = node.parent ? [parentTitle, directoryLabel(node, originals, locale)].filter(Boolean).join(' · ') : '';
      const aliases = [parentAliases, node.translatedLabel].filter(Boolean).join(' ');
      paths.set(id, { title, aliases });
      for (const child of node.children) visit(child, title, aliases);
    }
    for (const root of directory.roots) visit(root, '', '');
    return paths;
  }, [directory, catalog.characters, locale]);
  const viewRows = useMemo(() => textUpdateView(data?.items || [], pendingOnly, openedAt), [data, pendingOnly, openedAt]);
  const rows = useMemo(() => {
    const search = normalize(query);
    return viewRows.filter(row => {
      if (category !== 'all' && row.category_id !== category || kind !== 'all' && row.change_kind !== kind) return false;
      if (!search) return true;
      const story = stories.get(row.script_id);
      const group = groupPaths.get(row.group_id || '');
      return normalize([row.title, story?.originalTitle, story?.translatedTitle, row.group_title, group?.title, group?.aliases,
        row.script_id, ...row.character_ids.map(id => names.get(id) || id)].filter(Boolean).join(' ')).includes(search);
    });
  }, [viewRows, category, kind, query, names, stories, groupPaths]);
  const groups = useMemo(() => groupUpdates(rows).map(group => ({
    ...group, title: groupPaths.get(group.items[0].group_id || '')?.title || group.title,
  })), [rows, groupPaths]);
  const pages = Math.max(1, Math.ceil(groups.length / pageSize));
  const current = Math.min(page, pages);
  return <section className="text-updates" aria-label={t('剧情文本更新')}>
    <div className="updates-intro">
      <p>{t('更新列表仅显示最近两周的 CSV 提交，修改可能包含翻译调整。待补全资料不受时间限制。')}</p>
      <a href="https://github.com/DreamGallery/Hoshimi-Adv/tree/main/CSV" target="_blank" rel="noreferrer">{t('查看文本仓库 ↗')}</a>
    </div>
    <div className="updates-tabs" role="group" aria-label={t('文本更新视图')}><button aria-pressed={!pendingOnly} onClick={() => { setParams({}); setPage(1); }}>{t('近两周更新')}</button><button aria-pressed={pendingOnly} onClick={() => { setParams({view:'pending'}); setPage(1); }}>{t('待补全资料')}</button></div>
    <div className="filterbar updates-filters">
      <label className="search"><Search size={19}/><input aria-label={t('搜索文本更新')} placeholder={t('搜索角色、章节或文件名')} value={query} onChange={e => { setQuery(e.target.value); setPage(1); }}/>{query && <button aria-label={t('清空更新搜索')} onClick={() => { setQuery(''); setPage(1); }}><X size={16}/></button>}</label>
      <label className="updates-select">{t('剧情分类')}<select aria-label={t('更新剧情分类')} value={category} onChange={e => { setCategory(e.target.value); setPage(1); }}><option value="all">{t('全部分类')}</option>{Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}</select></label>
      <label className="updates-select">{t('变更类型')}<select aria-label={t('文本变更类型')} value={kind} onChange={e => { setKind(e.target.value); setPage(1); }}><option value="all">{t('全部变更')}</option><option value="added">{t('新增文件')}</option><option value="modified">{t('修改文件')}</option></select></label>
    </div>
    {!data ? error ? <div className="empty" role="alert">{feedback(error)}</div> : <PageLoading/> : <>
      <p className="updates-results" role="status">{t('{count} 篇文本',{count:rows.length.toLocaleString(locale)})}</p>
      {!rows.length && <div className="empty">{t(pendingOnly ? '暂无符合条件的待补全资料' : viewRows.length ? '暂无符合筛选条件的文本更新' : '最近两周暂无文本更新')}</div>}
      <div className="updates-grid">{groups.slice((current - 1) * pageSize, current * pageSize).map(group => <article key={group.id} className={`updates-card updates-${group.items[0].category_id}`}>
        {!isTextOnlyStoryGroup(group.items[0].group_id || '') && (group.images.length ? <CardPreview images={group.images.map(image => ({ ...image, aspect_ratio: image.aspect_ratio ?? undefined }))} title={group.title} sourceTitle={directory?.nodes[group.items[0].group_id || '']?.label} compact portrait={group.items[0].portrait_cover} zoomable={!['main','group','event'].includes(group.items[0].category_id)}/> : <div className="updates-cover-placeholder" aria-hidden="true"><BookOpen size={36} strokeWidth={1.25}/></div>)}
        <details>
          <summary><div><span className="updates-category">{t(categories[group.items[0].category_id])}</span><h3>{group.title}</h3>{group.items.some(row => row.updated_at !== null) && <time>{dateFormat.format(Math.max(...group.items.map(row => row.updated_at || 0)))}</time>}{group.items[0].pending && <span className="updates-pending">{t('待补全资料')}</span>}</div><ChevronDown size={18}/></summary>
          <ul className="updates-chapters">{group.items.map(row => <li key={row.script_id}>
            <div className="updates-meta"><time>{row.updated_at === null ? t('提交时间未知') : dateFormat.format(row.updated_at)}</time><span>{row.origin && t(row.origin)}</span>{row.change_kind && <span className={'update-kind ' + row.change_kind}>{t(row.change_kind === 'added' ? '新增' : '修改')}</span>}</div>
            <PageLink className="updates-chapter-link" to={`/chapter/${encodeURIComponent(row.script_id)}`}><span><strong>{storyDisplayTitle(stories.get(row.script_id) || {id:row.script_id,title:row.title})}</strong>{row.pending && <small>{row.script_id}</small>}<small>{t('{count} 条文本',{count:row.line_count.toLocaleString(locale)})}</small></span><ArrowRight size={16}/></PageLink>
            {row.commit && <div className="updates-links"><a href={`https://github.com/DreamGallery/${row.repo}/blob/${row.revision}/${row.csv_path.split('/').map(encodeURIComponent).join('/')}`} target="_blank" rel="noreferrer">CSV ↗</a><a href={`https://github.com/DreamGallery/${row.repo}/commit/${row.commit}`} target="_blank" rel="noreferrer">{t('查看提交 ↗')}</a></div>}
          </li>)}</ul>
        </details>
      </article>)}</div>
      <ListPagination page={current} pages={pages} label={t('文本更新分页')} onChange={next=>{setPage(next);window.scrollTo({top:0,left:0,behavior:'instant'})}}/>
    </>}
  </section>;
}
