import SearchField from '../shared/SearchField';
import { t, feedback, useLocale } from '../i18n';
import { buildSpeakerAvatarMap, createSpeakerResolver, type ChapterSpeakerAvatar } from '../shared/speaker-avatars';
import type { IdolyVoices } from '../story/StoryChapter';
import { taskDatePages } from './date-pages';
import { TaskExport } from './TaskExport';
import { exportTxt, downloadFile } from './export';
import { lazy, Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageLink } from '../motion/PageTransition';
import PageLoading from '../motion/PageLoading';
import { api, Auth, Github, decode, encode, Issue } from './github';
import { CsvTextInfo, type CsvDataLine, extractInfoFromCsvText, mergeTranslation, toCsvText } from './upstream/csv';
import { applyTrack, completeStage, completionPath, docFromIssue, DocTask, draftInfoOf, fetchRecordForWrite, myStatusOf, sameWorkUser, saveDraft, syncRecordTracks, TrackKey, validateRowsHtmlTags, WORK_BRANCH, WORK_OWNER, WORK_REPO } from './upstream/workflow';
import { docStatus, STORY_LABELS, storyKind } from './upstream/document-filter';
import { ArrowLeft, UserRound } from 'lucide-react';
import { useCatalog } from '../shared/catalog';
import { VoicePlayer } from './VoicePlayer';
import { CompletionStats } from './CompletionStats';
import { TranslationInput } from './TranslationInput';
import {validateTranslation} from './idoly-script';
import './workbench.css';
import { buildVoiceMap, type ChapterVoices } from './voice-map';
import { draftStorageKey, prepareLoginDraft, restoreBrowserDraft, type BrowserDraft } from './browser-drafts';
import { ConfirmationDialog, type ConfirmationOptions } from './ConfirmationDialog';
import { editorSpeakerName, editorText } from './text-format';
import { CreateStoryTask } from './CreateStoryTask';
import { InlineText } from './InlineText';
import { storyDisplayTitle } from '../story/story-labels';
import { useSite } from '../shared/site-settings';
import { replayBase } from '../shared/replay-assets';

const StoryReplay = lazy(() => import('../replay/StoryReplay'));
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const taskTimestamp = (value?: string) => Date.parse(value || '') || 0;
type EditorRowFilter = { query: string; onlyEmpty: boolean; indices: ReadonlySet<number> | null };
const allEditorRows: EditorRowFilter = { query: '', onlyEmpty: false, indices: null };
const publishedDateOptions: Intl.DateTimeFormatOptions = { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function ActionStatus({ processing, notice = '' }: { processing: boolean; notice?: string }) {
  return <p className="work-action-status" role="status">
    <span className="work-notice" aria-hidden={processing}>{feedback(notice) || '\u00a0'}</span>
    <span aria-hidden={!processing}>{t("正在处理…")}</span>
  </p>;
}
export function Login({ auth, refresh, beforeLogin }: { auth: Auth | null; refresh: (animate?: boolean) => void; beforeLogin?: () => void }) {
  const [error, setError] = useState(''),[localName,setLocalName]=useState('');
  const prepare = () => {
    try { beforeLogin?.(); setError(''); return true; }
    catch { setError('登录前草稿保存失败，请先导出 CSV 备份后再登录'); return false; }
  };
  return <div className="work-login">{auth?.user ? <><span>{auth.user.name || auth.user.login}</span><button onClick={() => { api('auth/logout', {}, auth.csrf).then(() => refresh(false)).catch(e => setError(message(e))); }}>{t("退出登录")}</button></> : auth?.local ? <><input aria-label={t("本地协作者名称")} placeholder={t("本地协作者名称")} value={localName} onChange={e=>setLocalName(e.target.value)}/><button onClick={()=>{if(prepare()) api('auth/local',{login:localName}).then(() => refresh()).catch(e=>setError(message(e)));}}>{t("进入本地协作")}</button></> : auth?.configured ? <a className="work-button" onClick={event => { if (!event.defaultPrevented && !prepare()) event.preventDefault(); }} href={'/api/auth/login?returnTo=' + encodeURIComponent(location.pathname + location.search)}>{t("GitHub 登录")}</a> : <span>{t(auth ? 'GitHub 登录尚未配置' : '正在检查登录状态…')}</span>}{error && <span role="alert">{feedback(error)}</span>}</div>;
}
export function WorkbenchPage() {
  const locale = useLocale();
  const publishedDate = useMemo(() => new Intl.DateTimeFormat(locale, publishedDateOptions), [locale]);
  const publishedDay = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'Asia/Shanghai' }), [locale]);
  const { stories } = useCatalog();
  const [auth, setAuth] = useState<Auth | null>(null);
  const [docs, setDocs] = useState<DocTask[]>([]), [error, setError] = useState('');
  const [loading, setLoading] = useState(true), [reload, setReload] = useState(0);
  const [animateLoading, setAnimateLoading] = useState(true);
  const [search, setSearch] = useState(''), [mine, setMine] = useState(false);
  const [category, setCategory] = useState('all'), [status, setStatus] = useState('all'), [sort, setSort] = useState('default');
  const [page, setPage] = useState(1);
  const [selectionMode, setSelectionMode] = useState<'export' | TrackKey | null>(null);
  const exportMode = selectionMode === 'export';
  const [claiming, setClaiming] = useState(false), [claimNotice, setClaimNotice] = useState('');
  const eligible = (d: DocTask) => selectionMode === 'export' || !!selectionMode && d[selectionMode].state === '待认领';
  const changeMode = (mode: 'export' | TrackKey) => { setSelectionMode(current => current === mode ? null : mode); setSelected(new Set()); setClaimNotice(''); };
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const refresh = (animate = true) => { setAnimateLoading(animate); setLoading(true); setAuth(null); setDocs([]); setSelected(new Set()); setSelectionMode(null); setReload(n => n + 1); };
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setDocs([]);
    async function load() {
      const a = await api<Auth>('auth/status');
      if (!active) return;
      setAuth(a);
      if (!a.canCollaborate) return;
      const all: DocTask[] = [];
      for (let p = 1; p <= 100; p++) {
        const batch = await api<Issue[]>('github/read', { kind: 'issues', page: p }, a.csrf);
        if (!active) return;
        all.push(...batch.filter(i => !i.pull_request).map(docFromIssue));
        if (batch.length < 100) { setDocs([...new Map(all.map(d => [d.number, d])).values()]); return; }
      }
      throw new Error('任务数量超过加载上限，请在 GitHub 查看');
    }
    load().catch(e => { if (active) setError(message(e)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);
  async function claimSelected() {
    if (!auth?.user || !selectionMode || selectionMode === 'export' || claiming) return;
    const role = selectionMode, login = auth.user.login, w = new Github(auth);
    setClaiming(true); setClaimNotice('正在认领…');
    const failures: string[] = []; let completed = 0, processed = 0;
    try {
      for (const number of selected) {
        try {
          const fresh = docFromIssue(await w.getIssue(WORK_OWNER, WORK_REPO, number));
          setDocs(ds => ds.map(d => d.number === number ? fresh : d));
          if (fresh[role].state !== '待认领') throw new Error('该工序已不再待认领');
          await applyTrack(w, number, role, { user: login, state: '进行中' }, true);
          const claimed = { ...fresh, [role]: { user: login, state: '进行中' as const } };
          setDocs(ds => ds.map(d => d.number === number ? claimed : d));
          setSelected(previous => { const next = new Set(previous); next.delete(number); return next; });
          completed++;
          try { await syncRecordTracks(w, fresh.title, claimed.tr, claimed.pr); }
          catch (e) { throw new Error('已认领，但记录同步失败：' + message(e)); }
        } catch (e) { failures.push(`#${number}：${message(e)}`); }
        processed++;
        setClaimNotice(`已认领 ${completed} 项，已处理 ${processed} / ${selected.size} 项`);
      }
    } finally {
      setClaiming(false);
      setClaimNotice(`已认领 ${completed} 项${failures.length ? '\n' + failures.join('\n') : ''}`);
    }
  }
  const titles = useMemo(() => new Map(stories.map(story => [
    story.id, story.activity ? story.title : story.originalTitle || story.title,
  ])), [stories]);
  const taskTitle = useCallback((id: string) => storyDisplayTitle({ id, title: titles.get(id) || id }), [titles]);
  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    const result = docs.filter(d => (d.title+' '+taskTitle(d.title)).toLowerCase().includes(query)
      && (!mine || !!auth?.user && [d.tr.user, d.pr.user].some(u => sameWorkUser(u, auth.user!.login)))
      && (category === 'all' || storyKind(d.title) === category)
      && (status === 'all' || docStatus(d) === status));
    if (sort === 'updated') result.sort((a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.number - b.number);
    if (sort === 'name') result.sort((a,b) => taskTitle(a.title).localeCompare(taskTitle(b.title), locale, { numeric: true }) || a.number - b.number);
    return result;
  }, [docs,taskTitle,locale,search,mine,auth?.user,category,status,sort]);
  const datePages = useMemo(() => taskDatePages(shown), [shown]);
  const pages = Math.max(1, datePages.length);
  const currentPage = Math.min(page, pages);
  const currentDate = datePages[currentPage - 1];
  const pageTasks = currentDate?.tasks || [];
  const accessMessage = auth?.user ? '当前账号没有{repo}的写权限，协作任务已隐藏。' : '登录并拥有{repo}写权限后，可查看协作任务。';
  return <section className="work-page">
    <header className="page-heading work-heading"><div><h1>{t("翻译协作")}</h1></div><Login auth={auth} refresh={refresh} /></header>
    <section className="category-directory">{auth?.local&&<p className="local-notice">{t("本地协作测试 · 任务与稿件仅保存到本机，不会提交 GitHub。")}</p>}
    {error && <p className="work-error" role="alert">{feedback(error)}<button onClick={() => refresh()}>{t("重试")}</button></p>}
    {loading && animateLoading && <PageLoading/>}
    {!loading && !error && !auth?.canCollaborate && <p className="work-access"><InlineText source={accessMessage} slot="repo"><a href={`https://github.com/${encodeURIComponent(WORK_OWNER)}/${encodeURIComponent(WORK_REPO)}`} target="_blank" rel="noopener noreferrer">{t('工作仓库')}</a></InlineText></p>}
    {auth?.canCollaborate && !loading && !error && <>
      <CompletionStats tasks={docs} login={auth.user?.login || ''} />
      {mine && <button className="back-link" onClick={() => { setMine(false); setPage(1); }}><ArrowLeft size={16} />{t("返回全部任务")}</button>}
      <div className="work-toolbar">
        <SearchField className="work-task-search" label={t("搜索协作任务")} placeholder={t("搜索剧情标题或文件名")} clearLabel={t("清空搜索")} value={search} onChange={value => { setSearch(value); setPage(1); }} />
        {!mine && <button onClick={() => { setMine(true); setPage(1); }}>{t("我的任务")}</button>}
        <label>{t("剧情分类")} <select aria-label={t("剧情分类筛选")} value={category} onChange={e => { setCategory(e.target.value); setPage(1); }}><option value="all">{t("全部分类")}</option>{Object.entries(STORY_LABELS).map(([id,name]) => <option key={id} value={id}>{t(name)}</option>)}</select></label>
        <label>{t("任务状态")} <select aria-label={t("任务状态")} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="all">{t("全部状态")}</option>{['待翻译','翻译中','待校对','校对中','已完成'].map(s => <option key={s} value={s}>{t(s)}</option>)}</select></label>
        <label>{t("排序")} <select aria-label={t("任务排序")} value={sort} onChange={e => { setSort(e.target.value); setPage(1); }}><option value="default">{t("默认顺序")}</option><option value="updated">{t("最近更新")}</option><option value="name">{t("剧情名称")}</option></select></label>
        {(['export', 'tr', 'pr'] as const).map(mode => <button key={mode} disabled={claiming} aria-pressed={selectionMode === mode} onClick={() => changeMode(mode)}>{t(selectionMode === mode ? '退出选择' : { export: '选择导出', tr: '认领翻译', pr: '认领校对' }[mode])}</button>)}
        <span>{t(mine ? '我的任务 · {count} 项' : '全部任务 · {count} 项', {count: shown.length})}</span>
      </div>
      {!shown.length && <p>{t("没有符合条件的任务")}</p>}
      {selectionMode && <><div className="work-toolbar"><button disabled={claiming} onClick={() => setSelected(new Set(shown.filter(eligible).map(d => d.number)))}>{t("选择筛选结果")}</button><button disabled={claiming} onClick={() => setSelected(prev => new Set([...prev, ...pageTasks.filter(eligible).map(d => d.number)]))}>{t("选择本页")}</button><button disabled={claiming || !selected.size} onClick={() => setSelected(new Set())}>{t("清空选择")}</button></div>
      {exportMode ? <TaskExport tasks={docs.filter(d => selected.has(d.number))} auth={auth} /> : <div className="work-toolbar"><span>{t('已选 {count} 项 · 仅可选择待认领任务', {count: selected.size})}</span><button className="work-primary" disabled={claiming || !selected.size} onClick={claimSelected}>{t(selectionMode === 'tr' ? '确认认领翻译' : '确认认领校对')}</button></div>}</>}
      {claimNotice && <p className="work-export-notice" role="status">{feedback(claimNotice)}</p>}
      <div className="work-tasks">{pageTasks.map(d => {
        const content = <><small>{t('{category} · {status}', {category: t(STORY_LABELS[storyKind(d.title)]), status: t(docStatus(d))})}</small><strong>{taskTitle(d.title)}</strong><small>{d.title}</small><span>{t('翻译：{state} {user}', {state: t(d.tr.state), user: d.tr.user.trim()})}</span><span>{t('校对：{state} {user}', {state: t(d.pr.state), user: d.pr.user.trim()})}</span><small className="work-task-date">{taskTimestamp(d.createdAt) ? <time dateTime={d.createdAt} title={t('北京时间')}>{t('发布于 {date}', {date: publishedDate.format(new Date(d.createdAt!))})}</time> : t('发布时间未提供')}</small></>;
        return selectionMode
          ? <button key={d.number} type="button" disabled={claiming || !eligible(d)} className="work-task-option" aria-label={t('选择 {title}', {title: d.title})} aria-pressed={selected.has(d.number)} onClick={() => setSelected(prev => { const next = new Set(prev); if (next.has(d.number)) next.delete(d.number); else next.add(d.number); return next; })}>{content}</button>
          : <PageLink key={d.number} to={'/chapter/' + encodeURIComponent(d.title) + '?issue=' + d.number}>{content}</PageLink>;
      })}</div>
      {currentDate && <nav className="work-task-pagination" aria-label={t("协作任务日期分页")}>
        <button disabled={currentPage===1} onClick={() => setPage(currentPage-1)}>{t("较新日期")}</button>
        <label>{t("发布日期")} <select aria-label={t("任务发布日期")} value={currentDate.date} onChange={e => setPage(datePages.findIndex(group => group.date === e.target.value) + 1)}>
          {datePages.map(group => <option key={group.date} value={group.date}>{t('{date}（{count} 项）', {date: group.date === '日期未知' ? t('日期未知') : publishedDay.format(taskTimestamp(group.tasks[0].createdAt)), count: group.tasks.length})}</option>)}
        </select></label>
        <span aria-live="polite">{t('{page} / {pages} · 当日 {count} 项 · 北京时间', {page: currentPage, pages, count: pageTasks.length})}</span>
        <button disabled={currentPage===pages} onClick={() => setPage(currentPage+1)}>{t("较早日期")}</button>
      </nav>}
    </>}
    </section>
  </section>;
}
function Speaker({ scriptId, row, index, avatar }: {
  scriptId: string; row: CsvDataLine; index: number; avatar?: string;
}) {
  const label = editorSpeakerName(scriptId, row.name) ||
    t(row.id.includes(':title:') ? '标题' : row.id.includes(':choice:') ? '选项' : '旁白');
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return <div className="work-speaker"><span className="work-speaker-avatar">{avatar && failedUrl !== avatar ? <img src={avatar} alt="" loading="lazy" onError={() => setFailedUrl(avatar)} /> : <UserRound size={24} aria-hidden="true" />}</span><small>{t('{row} · {speaker}', {row: String(index + 1).padStart(3, '0'), speaker: label})}</small></div>;
}
const TranslationRow = memo(function TranslationRow({ scriptId, row, index, clips, avatar, disabled, onChange, activeVoice, selectVoice }: {
  scriptId: string; row: CsvDataLine; index: number; clips?: ChapterVoices['lines'][number]['clips']; avatar?: string; disabled: boolean;
  onChange: (index: number, value: string) => void; activeVoice: boolean; selectVoice: (row: number | null) => void;
}) {
  useLocale();
  const validation = validateTranslation(row.text, row.trans);
  return <article className="work-row"><div className="work-original">
    <Speaker avatar={avatar} scriptId={scriptId} row={row} index={index} />
    <p>{editorText(row.text).replace(/\n+$/, '')}</p>
    {!!clips?.length && <VoicePlayer clips={clips} row={index + 1} active={activeVoice} select={selectVoice} />}
  </div><div>
    <TranslationInput index={index} value={row.trans} disabled={disabled} validation={validation} onChange={trans => onChange(index, trans)} />
  </div></article>;
});

export function ChapterWorkbench({ scriptId, voices, idolyVoices, speakerAvatars }: { scriptId: string; voices?: ChapterVoices; idolyVoices?: IdolyVoices; speakerAvatars?: ChapterSpeakerAvatar[] }) {
  useLocale();
  const canPreview = useSite().threeD && !!replayBase;
  const [preview,setPreview] = useState(false);
  const importFile = useRef<HTMLInputElement>(null);
  const [activeVoice, setActiveVoice] = useState<number | null>(null);
  const [doc, setDoc] = useState<CsvTextInfo | null>(null), [sourceHash, setSourceHash] = useState(''), [auth, setAuth] = useState<Auth | null>(null), [task, setTask] = useState<DocTask | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [animateLoading, setAnimateLoading] = useState(true);
  const canCollaborate = !!auth?.canCollaborate && !!auth.user;
  const authReady = auth !== null;
  const readerIdentity = canCollaborate ? 'github:' + auth.user!.login.toLowerCase() : 'original';
  const [documentOwner, setDocumentOwner] = useState<string | null>(null);
  const visibleDoc = documentOwner === readerIdentity ? doc : null;
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [role, setRole] = useState<TrackKey>('tr'), [search, setSearch] = useState(''), [changed, setChanged] = useState(false);
  const [actionPhase, setActionPhase] = useState<'idle' | 'confirming' | 'processing'>('idle');
  const busy = actionPhase !== 'idle', processing = actionPhase === 'processing';
  const [rowFilter, setRowFilter] = useState<EditorRowFilter>(allEditorRows);
  const searchComposing = useRef(false);
  const [revising, setRevising] = useState(false), [remoteReady, setRemoteReady] = useState(false), [remoteLabel, setRemoteLabel] = useState('原文'), [draftAvailable, setDraftAvailable] = useState<string | null>(null);
  const [draftBackups, setDraftBackups] = useState<BrowserDraft[]>([]);
  const wrapper = useRef<Github | null>(null), baseRevision = useRef<Record<TrackKey, number>>({ tr: 0, pr: 0 });
  // Keep personal browser edits separate from drafts loaded with repository access.
  const storageKey = draftStorageKey(scriptId, canCollaborate);
  const source = useRef<CsvTextInfo | null>(null), sourcePath = useRef(''), sourceGeneration = useRef(0);
  const latestDoc = useRef(doc), busyRef = useRef(false);
  const [draftLoaded, setDraftLoaded] = useState(false), [sourceConfirmed, setSourceConfirmed] = useState(false);
  const [sourceReview, setSourceReview] = useState<{hash:string; archives:string[]} | null>(null);
  const [taskCreation, setTaskCreation] = useState<'open' | 'closed' | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationOptions | null>(null);
  const pendingConfirmation = useRef<((confirmed: boolean) => void) | null>(null);
  const restoreActionFocus = useRef(false);
  const resolveConfirmation = useCallback((confirmed: boolean) => {
    const resolve = pendingConfirmation.current;
    pendingConfirmation.current = null;
    setConfirmation(null);
    resolve?.(confirmed);
  }, []);
  useEffect(() => {
    resolveConfirmation(false);
    return () => {
      pendingConfirmation.current?.(false);
      pendingConfirmation.current = null;
    };
  }, [scriptId, readerIdentity, resolveConfirmation]);
  function requestConfirmation(options: ConfirmationOptions) {
    restoreActionFocus.current = true;
    setActionPhase('confirming');
    return new Promise<boolean>(resolve => {
      pendingConfirmation.current = resolve;
      setConfirmation(options);
    });
  }
  useEffect(() => { latestDoc.current = doc; }, [doc]);
  const refreshAuth = (animate = true) => {
    setAnimateLoading(animate); setAuthLoading(true);
    // Logout immediately hides repository drafts while reloading public originals.
    if (!animate) setAuth(current => current && { ...current, user: null, csrf: null, canCollaborate: false });
    api<Auth>('auth/status').then(setAuth).catch(e => setError(message(e))).finally(() => setAuthLoading(false));
  };
  useEffect(() => {
    let active = true;
    setAuthLoading(true);
    api<Auth>('auth/status').then(a => { if (active) setAuth(a); }).catch(e => { if (active) setError(message(e)); }).finally(() => { if (active) setAuthLoading(false); });
    return () => { active = false; };
  }, [scriptId]);
  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const generationCounter = sourceGeneration;
    const generation = ++generationCounter.current;
    setDoc(null); setDocumentOwner(null); setChanged(false); setRemoteReady(false); setDraftLoaded(false);
    setSearch(''); setRowFilter(allEditorRows);
    setRemoteLabel('原文');
    setTask(null); setTaskCreation(null); setSourceReview(null); setSourceConfirmed(false); setNotice(''); setError(''); setDraftAvailable(null); setDraftBackups([]);
    wrapper.current = null; source.current = null;
    api<{ csv: string; sha256: string }>('original/' + encodeURIComponent(scriptId)).then(s => {
      if (!active || generation !== generationCounter.current) return;
      const parsed = extractInfoFromCsvText(s.csv);
      setRemoteLabel('原文');
      source.current = parsed; setSourceHash(s.sha256); setDoc(parsed); setDocumentOwner(readerIdentity);
      try {
        const restored = restoreBrowserDraft(localStorage, sessionStorage, scriptId, canCollaborate, parsed, s.sha256);
        setDraftBackups(restored.backups);
        if (restored.doc) {
          setDoc(restored.doc); setNotice('已恢复此浏览器保存的译文'); setRemoteLabel('浏览器草稿'); setChanged(true);
        }
        if (restored.stale) { setDraftAvailable(restored.stale); setNotice('原文已更新，旧草稿可下载后核对'); }
        if (restored.handoff === 'restored') setNotice('已保留登录前编辑的内容' + (restored.backups.length ? '；原有草稿已保留，可下载核对' : ''));
        if (restored.handoff === 'source-changed') setNotice('登录前草稿与当前原文不一致，已保留供下载核对');
      } catch { setNotice('浏览器草稿恢复失败，原有草稿记录仍然保留'); }
    }).catch(e => { if (active && generation === generationCounter.current) setError(message(e)); });
    return () => { active = false; generationCounter.current++; };
  }, [scriptId, storageKey, canCollaborate, readerIdentity, authReady]);
  const catalog = useCatalog();
  const resolveSpeaker = useMemo(() => createSpeakerResolver(catalog), [catalog]);
  const speakerAvatarMap = useMemo(() => buildSpeakerAvatarMap(visibleDoc?.data || [], speakerAvatars), [visibleDoc, speakerAvatars]);
  const draftCsv = useMemo(() => visibleDoc && changed ? toCsvText(visibleDoc) : null, [visibleDoc,changed]);
  useEffect(() => {
    if (draftCsv === null) return;
    const raw = JSON.stringify({ sha256: sourceHash, csv: draftCsv, savedAt: Date.now() });
    const save = () => localStorage.setItem(storageKey, raw);
    try { save(); } catch { setError('浏览器草稿保存失败，请导出 CSV 备份'); }
    const leave = (event: BeforeUnloadEvent) => {
      // Retry persistence before leaving. Only warn if the browser cannot keep
      // the draft; edits already saved locally do not need confirmation.
      try { save(); } catch { event.preventDefault(); }
    };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [draftCsv,sourceHash,storageKey]);
  const beforeLogin = () => {
    if (changed && !visibleDoc) throw new Error('当前草稿尚未准备好');
    prepareLoginDraft(localStorage, sessionStorage, scriptId,
      visibleDoc && changed && !canCollaborate ? { sha256: sourceHash, csv: toCsvText(visibleDoc), savedAt: Date.now() } : null);
  };
  async function run(action: () => Promise<void>) {
    if (busyRef.current) return;
    const trigger = document.activeElement;
    restoreActionFocus.current = false;
    busyRef.current = true; setActionPhase('processing'); setError('');
    try { await action(); }
    catch (e) { setError(message(e)); }
    finally {
      busyRef.current = false; setActionPhase('idle');
      if (restoreActionFocus.current && trigger instanceof HTMLElement) {
        requestAnimationFrame(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
      }
    }
  }
  async function connect() {
    if (!auth?.canCollaborate) throw new Error('登录并拥有工作仓库写权限后才能连接任务');
    if (auth.work.owner !== WORK_OWNER || auth.work.repo !== WORK_REPO || auth.work.branch !== WORK_BRANCH) throw new Error('前后端工作仓库配置不一致');
    let generation = sourceGeneration.current;
    const w = new Github(auth);
    const matches = await api<Issue[]>('github/read', { kind: 'findIssue', scriptId }, auth.csrf); const found = matches[0] && docFromIssue(matches[0]);
    if (generation !== sourceGeneration.current) return;
    if (!found) {
      if (auth.local) setNotice('本地协作测试中没有此章节任务；可以先本地编辑并导出 CSV');
      else setTaskCreation('open');
      return;
    }
    setTaskCreation(null);
    generation = ++sourceGeneration.current;
    const currentSource = await api<{csv:string;sha256:string;path:string}>('collaboration/source/'+encodeURIComponent(scriptId));
    if (generation !== sourceGeneration.current) return;
    const parsedSource = extractInfoFromCsvText(currentSource.csv);
    if (doc && doc.sourceHash !== parsedSource.sourceHash && changed) {
      setDraftAvailable(toCsvText(doc));
      if (!await requestConfirmation({ title: '载入新版原文？', description: '协作原文已更新。当前文字已保留为可下载的旧草稿，载入新版原文会替换当前编辑内容。', confirmLabel: '载入新版原文' })) return;
      if (generation !== sourceGeneration.current) return;
    }
    setActionPhase('processing');
    const nextDoc = doc?.sourceHash === parsedSource.sourceHash ? mergeTranslation(parsedSource, toCsvText(doc), false) : parsedSource;
    source.current = parsedSource; setSourceHash(currentSource.sha256); setDoc(nextDoc); setDocumentOwner(readerIdentity); latestDoc.current = nextDoc;
    if (doc?.sourceHash !== parsedSource.sourceHash) { setChanged(false); setSearch(''); setRowFilter(allEditorRows); }
    found.aiPath = 'story/ai/'+currentSource.path; sourcePath.current = found.aiPath;
    found.translatedPath = completionPath(found.aiPath, scriptId, 'tr');
    found.proofreadPath = completionPath(found.aiPath, scriptId, 'pr');
    const record = await fetchRecordForWrite(w, scriptId);
    if (generation !== sourceGeneration.current) return;
    setSourceReview(record.source_change?.status === 'needs-confirmation' ? {hash:record.source_change.source_sha256,archives:Object.values(record.source_change.archived_artifacts || {}).filter((p):p is string => typeof p === 'string')} : null);
    setSourceConfirmed(false);
    setDraftLoaded(!draftInfoOf(record, role, auth.user?.login || ''));
    baseRevision.current = { tr: Number(record.translation?.revision || 0), pr: Number(record.proofread?.revision || 0) };
    // Read all editable stage files now, before editing, to retain a conflict baseline.
    for (const r of ['tr', 'pr'] as const) {
      const paths = [completionPath(found.aiPath, scriptId, r), draftInfoOf(record, r, auth.user?.login || '')?.path];
      for (const path of paths) if (path) try { await w.getContent(WORK_OWNER, WORK_REPO, WORK_BRANCH, path); } catch (e) { if ((e as { response?: { status: number } }).response?.status !== 404) throw e; }
    }
    if (generation !== sourceGeneration.current) return;
    wrapper.current = w; setTask(found); setRemoteReady(true); setNotice(draftInfoOf(record, role, auth.user?.login || '') ? '已连接任务。请先恢复远端草稿，核对后继续编辑。' : '已连接任务，认领后可手动保存草稿或完成工序。');
  }
  async function confirmReplacement(label: string) {
    if (!changed && !visibleDoc?.data.some(row => row.trans.trim())) return true;
    return requestConfirmation({
      title: '替换当前译文？',
      description: `载入${label}会替换当前编辑内容，并覆盖此浏览器保存的草稿。需要保留当前内容，请先导出 CSV 备份。`,
      confirmLabel: '确认替换',
    });
  }
  async function loadStage(stage: 'ai' | 'translated' | 'proofread' | 'draft') {
    if (!canCollaborate || !task || !wrapper.current || !source.current) return;
    const generation = sourceGeneration.current, currentSource = source.current;
    if (!draftLoaded && stage !== 'draft') throw new Error('远端已有未发布草稿，请先恢复远端草稿后再选择其他版本');
    if (!await confirmReplacement({ ai: '机器译文', translated: '翻译稿', proofread: '校对稿', draft: '远端草稿' }[stage])) return;
    if (generation !== sourceGeneration.current) return;
    setActionPhase('processing');
    const w = new Github(auth!);
    const record = await fetchRecordForWrite(w, scriptId);
    const draft = draftInfoOf(record, role, auth?.user?.login || '');
    if (stage === 'draft' && (!draft || draft.stale)) throw new Error(draft?.stale ? '远端草稿基于旧版本，请在 GitHub 下载后核对' : '没有远端草稿');
    const path = stage === 'ai' ? task.aiPath : stage === 'translated' ? task.translatedPath : stage === 'proofread' ? task.proofreadPath : draft!.path;
    const file = await w.getContent(WORK_OWNER, WORK_REPO, WORK_BRANCH, path);
    if (generation !== sourceGeneration.current) return;
    const loaded = mergeTranslation(currentSource, decode(file.content));
    if (stage === 'ai' && !loaded.data.some(row => row.trans.trim())) throw new Error('该章节暂时没有可载入的机器译文，当前内容未更改');
    // Only explicit restoration accepts a new conflict baseline.
    for (const track of ['tr','pr'] as const) {
      for (const editable of [completionPath(sourcePath.current, scriptId, track), draftInfoOf(record,track,auth!.user!.login)?.path]) {
        if (editable) try { await w.getContent(WORK_OWNER, WORK_REPO, WORK_BRANCH, editable); } catch (e) { if ((e as {response?:{status:number}}).response?.status !== 404) throw e; }
      }
    }
    if (generation !== sourceGeneration.current) return;
    wrapper.current = w;
    baseRevision.current = {tr:Number(record.translation?.revision || 0),pr:Number(record.proofread?.revision || 0)};
    localStorage.setItem(storageKey, JSON.stringify({sha256:sourceHash,csv:toCsvText(loaded),savedAt:new Date().toISOString()}));
    setDoc(loaded); latestDoc.current = loaded; setDraftLoaded(true); setChanged(false); setRemoteLabel({ ai: '机器译文', translated: '翻译正式稿', proofread: '校对正式稿', draft: '远端草稿' }[stage]); setNotice('已载入' + { ai: '机器译文', translated: '翻译正式稿', proofread: '校对正式稿', draft: 'GitHub 草稿' }[stage] + '，并保存到此浏览器；此操作不会修改 GitHub 文件');
  }
  async function importCsv(file: File) {
    const generation = sourceGeneration.current, currentSource = source.current;
    if (!currentSource) return;
    if (!await confirmReplacement('CSV 译文')) return;
    if (generation !== sourceGeneration.current) return;
    setActionPhase('processing');
    const csv = await file.text();
    if (generation !== sourceGeneration.current) return;
    const loaded = mergeTranslation(currentSource, csv);
    setDoc(loaded); setChanged(true); setNotice(''); setRemoteLabel('导入译文');
  }
  async function freshTask() {
    if (!wrapper.current || !task || !auth?.user) throw new Error('请登录并连接任务');
    const fresh = docFromIssue(await wrapper.current.getIssue(WORK_OWNER, WORK_REPO, task.number)); if (sourcePath.current) { fresh.aiPath = sourcePath.current; fresh.translatedPath = completionPath(sourcePath.current,scriptId,'tr'); fresh.proofreadPath = completionPath(sourcePath.current,scriptId,'pr'); } setTask(fresh); return fresh;
  }
  async function claim() {
    const fresh = await freshTask(); const track = fresh[role];
    if (track.state !== '待认领' && !sameWorkUser(track.user, auth!.user!.login)) throw new Error('此工序已被其他人认领');
    if (track.state === '完成') throw new Error('此工序已经完成');
    await applyTrack(wrapper.current!, fresh.number, role, { user: auth!.user!.login, state: '进行中' });
    const claimed: DocTask = { ...fresh, [role]: { user: auth!.user!.login, state: '进行中' } };
    setTask(claimed);
    try { await syncRecordTracks(wrapper.current!, scriptId, claimed.tr, claimed.pr); } catch (e) { throw new Error('任务已认领，但记录同步失败：' + message(e)); }
    setNotice('已认领' + (role === 'tr' ? '翻译' : '校对'));
  }
  async function submit(complete: boolean) {
    if (!doc || !wrapper.current) return;
    if (!draftLoaded) throw new Error('请先恢复远端草稿，避免覆盖尚未发布的译文');
    const savedCsv = toCsvText(doc, { stripTrailingBreaks: true }), submitted = extractInfoFromCsvText(savedCsv);
    const fresh = await freshTask(); const status = myStatusOf(fresh.tr, fresh.pr, auth!.user!.login, revising ? role : undefined);
    if (status.activeRole !== role) throw new Error(status.blockMsg || '请先认领此工序');
    if (complete) { if (sourceReview && !sourceConfirmed) throw new Error('请先核对原文变化并勾选确认'); if (submitted.data.some(r => !r.trans.trim())) throw new Error('还有未翻译的文本，请填写后再完成'); const errors = validateRowsHtmlTags(submitted.data); if (errors.length) throw new Error('译文检查未通过：' + errors.join('；')); }
    const opts = { fileId: scriptId, role, sourcePath: sourcePath.current || fresh.aiPath, contentB64: encode(savedCsv), operatorGithub: auth!.user!.login };
    if (complete) {
      const result = await completeStage(wrapper.current, { ...opts, baseRevision: baseRevision.current[role], confirmSource: sourceConfirmed });
      try {
        if (fresh[role].state !== '完成' || !sameWorkUser(fresh[role].user, auth!.user!.login)) await applyTrack(wrapper.current, fresh.number, role, { user: auth!.user!.login, state: '完成' });
      } catch (e) { setRemoteReady(false); throw new Error(`正式稿已保存${result.commitSha ? `（${result.commitSha.slice(0, 7)}）` : ''}，但任务状态同步失败：${message(e)}。请重新连接任务后重试。`); }
      setTask({ ...fresh, [role]: { user: auth!.user!.login, state: '完成' } }); setNotice(result.changed ? (auth?.local?'本地正式稿已保存，对应工序已标记为完成':'正式稿已保存到 GitHub，对应工序已标记为完成') : '正式稿内容未变化，无需提交；对应工序已完成'); setRemoteReady(false);
    } else {
      const result = await saveDraft(wrapper.current, opts);
      setNotice(result.changed ? (auth?.local?'已保存到本地协作草稿':'已保存到 GitHub 草稿；正式稿和任务完成状态未修改') : '草稿内容未变化，无需提交');
    }
    if (latestDoc.current && toCsvText(latestDoc.current, { stripTrailingBreaks: true }) === savedCsv) setChanged(false);
  }
  const active = task && auth?.user ? myStatusOf(task.tr, task.pr, auth.user.login, revising ? role : undefined) : null;
  const currentSource = source.current;
  const voiceMap = useMemo(() => buildVoiceMap(currentSource, sourceHash, voices, idolyVoices), [currentSource,sourceHash,voices,idolyVoices]);
  const editRow = useCallback((index: number, trans: string) => {
    setDoc(current => current && ({ ...current, data: current.data.map((row, i) => i === index ? { ...row, trans } : row) }));
    setChanged(true); setNotice('');
  }, []);
  function applySearch(query = search, onlyEmpty = rowFilter.onlyEmpty) {
    query = query.trim();
    // Freeze matching rows until the next explicit search, so editing cannot hide the active textarea.
    const indices = query || onlyEmpty ? new Set(visibleDoc?.data.flatMap((row, i) =>
      (!onlyEmpty || !row.trans.trim()) && (!query || [row.name, editorSpeakerName(scriptId, row.name), row.text, row.trans].some(text => text.includes(query))) ? [i] : [])) : null;
    setRowFilter({ query, onlyEmpty, indices });
  }
  const rows = visibleDoc?.data.flatMap((row, i) => rowFilter.indices === null || rowFilter.indices.has(i) ? [{ row, i }] : []);
  return <section className="work-editor" aria-label={t("剧情翻译编辑器")}>{authLoading && animateLoading && <PageLoading/>}<header><h2>{t("剧情文本")}</h2><Login auth={auth} refresh={refreshAuth} beforeLogin={beforeLogin} /></header>
    {canPreview && preview && visibleDoc && <Suspense fallback={null}><StoryReplay id={scriptId} doc={visibleDoc} work={remoteReady} voices={idolyVoices} avatars={speakerAvatarMap} close={()=>setPreview(false)}/></Suspense>}
    <div className="work-toolbar">{canPreview && <button type="button" className="work-preview" aria-haspopup="dialog" disabled={!visibleDoc||busy} onClick={()=>{setActiveVoice(null);setPreview(true)}}>{t('剧情预览')}</button>}{auth?.local&&<p className="local-notice">{t("本地协作测试 · 所有提交保存在本机")}</p>}<span>{t('{sourceLabel} · {translated} / {total}', {sourceLabel: t(remoteLabel), translated: visibleDoc?.data.filter(r => r.trans.trim()).length || 0, total: visibleDoc?.data.length || 0})}</span><button disabled={!visibleDoc} onClick={() => run(async()=>{if(visibleDoc){const errors=validateRowsHtmlTags(visibleDoc.data);if(errors.length)throw new Error(errors.join('；'));download(toCsvText(visibleDoc, { stripTrailingBreaks: true }),scriptId+'.csv')}})}>{t("导出 CSV")}</button><button type="button" disabled={!visibleDoc || busy} onClick={() => importFile.current?.click()}>{t("导入 CSV")}</button><input ref={importFile} type="file" accept=".csv,text/csv" hidden disabled={!visibleDoc || busy} onChange={e => { const file = e.target.files?.[0]; if (file) run(() => importCsv(file)); e.target.value = ''; }} /><button disabled={!visibleDoc || busy} onClick={() => run(async () => { if (visibleDoc) { downloadFile(await exportTxt(scriptId, toCsvText(visibleDoc), remoteReady), scriptId + '.txt'); setNotice('TXT 已导出；未翻译的台词保留原文'); } })}>{t("导出 TXT")}</button>{visibleDoc && draftAvailable && <button onClick={() => download(draftAvailable, scriptId + '-旧草稿.csv')}>{t("下载旧草稿")}</button>}</div>
    {canCollaborate && draftBackups.length > 0 && <div className="work-toolbar">{draftBackups.map((draft, i) => <button key={i} onClick={() => download(draft.csv, `${scriptId}-保留草稿-${i + 1}.csv`)}>{draftBackups.length > 1 ? t('下载保留草稿 {index}', {index: i + 1}) : t('下载保留草稿')}</button>)}</div>}
    {auth?.canCollaborate && <div className="work-collaboration"><div className="work-toolbar"><select aria-label={t("协作工序")} value={role} disabled={busy} onChange={e => { setRole(e.target.value as TrackKey); setRevising(false); setRemoteReady(false); setDraftLoaded(false); }}><option value="tr">{t("翻译")}</option><option value="pr">{t("校对")}</option></select>{remoteReady && task && <><button disabled={busy || !auth?.user || task[role].state !== '待认领'} onClick={() => run(claim)}>{t(role === 'tr' ? '认领翻译' : '认领校对')}</button>{task[role].state === '完成' && !revising && <button disabled={busy || !auth?.user} onClick={() => setRevising(true)}>{t(role === 'tr' ? '修订翻译' : '修订校对')}</button>}</>}<button disabled={busy || remoteReady} onClick={() => run(connect)}>{t(remoteReady ? '已连接任务' : '连接协作任务')}</button>{task && !auth?.local && <a href={`https://github.com/${WORK_OWNER}/${WORK_REPO}/issues/${task.number}`} target="_blank" rel="noreferrer">{t('任务 #{issueNumber}', {issueNumber: task.number})}</a>}</div>
    {remoteReady && task && <><p>{t('翻译：{translationState} {translator} / 校对：{proofreadState} {proofreader}', {translationState: t(task.tr.state), translator: task.tr.user.trim() || '—', proofreadState: t(task.pr.state), proofreader: task.pr.user.trim() || '—'})}</p><div className="work-toolbar">{(['ai', 'translated', 'proofread', 'draft'] as const).map((s, i) => <button disabled={busy} key={s} onClick={() => run(() => loadStage(s))}>{t(['载入机器译文', '载入翻译稿', '载入校对稿', '恢复远端草稿'][i])}</button>)}</div>{active?.blocked && <p>{feedback(active.blockMsg)}</p>}</>}
    </div>}{error && <p className="work-error" role="alert">{feedback(error)}</p>}<ActionStatus processing={processing} notice={notice} />
    {voices?.source_sha256 && sourceHash && voices.source_sha256 !== sourceHash && <p className="work-notice">{t("原文版本与语音索引不一致，请更新索引后播放。")}</p>}
    {canCollaborate && sourceReview && <div className="work-notice"><p>{t("原文已更新，请核对保留的译文。")}{sourceReview.archives.map((path,i) => <a key={path} href={`https://github.com/${WORK_OWNER}/${WORK_REPO}/blob/${WORK_BRANCH}/${path}`} target="_blank" rel="noreferrer"> {t('旧稿 {index}', {index: i + 1})}</a>)}</p><label><input type="checkbox" checked={sourceConfirmed} onChange={e => setSourceConfirmed(e.target.checked)} /> {t("已核对当前原文及迁移译文")}</label></div>}
    {visibleDoc ? <><div className="work-toolbar">
      <form className="work-editor-search" role="search" onSubmit={event => { event.preventDefault(); if (!searchComposing.current) applySearch(); }}>
        <SearchField label={t("搜索台词")} placeholder={t("搜索角色、原文或译文")} clearLabel={t('清空搜索')} value={search}
          onChange={value => { setSearch(value); if (!value && rowFilter.query) applySearch(''); }}
          onCompositionStart={() => { searchComposing.current = true; }}
          onCompositionEnd={() => { searchComposing.current = false; }}
          onKeyDown={event => {
            // Safari may end composition before the confirming Enter; keyCode 229 still identifies it.
            if (event.key === 'Enter' && (searchComposing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
          }} />
      </form>
      <button aria-pressed={rowFilter.onlyEmpty} onClick={() => applySearch(rowFilter.query, !rowFilter.onlyEmpty)}>{t("只看未翻译")}</button>
      <span>{t(canCollaborate && !auth?.local ? "编辑自动保存到此浏览器；上传需点击「保存 GitHub 草稿」" : "修改后自动保存在此浏览器")}</span>
    </div><div className="work-rows">{rows?.length === 0 && <p className="work-rows-empty" role="status">{t("没有匹配的台词")}</p>}{rows?.map(({ row, i }) => <TranslationRow key={i} scriptId={scriptId} row={row} index={i} clips={voiceMap.get(i)?.clips} avatar={speakerAvatarMap.get(row.id) || resolveSpeaker(row.name)?.avatar} disabled={busy} onChange={editRow} activeVoice={activeVoice===i+1} selectVoice={setActiveVoice} />)}</div></> : !error && animateLoading && <PageLoading/>}
    {visibleDoc && canCollaborate && <footer className="work-editor-actions">{remoteReady && task && <div className="work-toolbar"><button disabled={busy || active?.activeRole !== role} onClick={() => run(() => submit(false))}>{t(auth?.local ? '保存本地协作草稿' : '保存 GitHub 草稿')}</button><button className="work-primary" disabled={busy || active?.activeRole !== role} onClick={() => run(() => submit(true))}>{t(role === 'tr' ? '完成翻译' : '完成校对')}</button></div>}
{error && <p className="work-error" role="alert">{feedback(error)}</p>}<ActionStatus processing={processing} /></footer>}
    {auth?.canCollaborate && !auth.local && taskCreation !== null && <CreateStoryTask key={scriptId + readerIdentity}
      scriptId={scriptId} auth={auth} disabled={busy} open={taskCreation === 'open'} onClose={() => setTaskCreation('closed')}
      onReady={() => { setTaskCreation('closed'); return run(connect); }} />}
    {confirmation && <ConfirmationDialog {...confirmation} onResolve={resolveConfirmation} />}
  </section>;
}
