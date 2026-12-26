import SearchField from '../shared/SearchField';
import { t, feedback, useLocale } from '../i18n';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, Info, ChevronRight, Download, FileDown, MessageCircle, MessagesSquare, Phone, Upload, Users } from 'lucide-react';
import { CatalogContext } from '../shared/catalog';
import { defaultManagerName } from '../shared/manager';
import { resourceJson } from '../shared/resource-snapshot';
import PageLoading from '../motion/PageLoading';
import { useExitPresence } from '../motion/useExitPresence';
import { usePickerDialog } from '../motion/usePickerDialog';
import type { MessageCatalog, MessageContact, MessagePhone, MessageThread, MessageThreadSummary } from './types';
import { downloadMessageFile, emptyMessageDraft, exportMessageTranslations, messageDraftKey, parseMessageDraft, type MessageDraft, type MessageTranslation } from './drafts';
import GamePreview, { MessageAvatar } from './GamePreview';
import PhoneEditor from './PhoneEditor';
import { messageText, orderMessageLines } from './data';
import { GameIcon, GameSurface } from './GameUi';
import { GameUiImages } from './game-ui';
import './message.css';
import './message-replies.css';
import './message-history.css';
import './message-layout.css';
import PanelNavigation from '../layout/PanelNavigation';
import { useMobileHeaderScroll } from '../layout/useMobileHeaderScroll';

type HistoryMode = 'message' | 'phone';
type Panel = 'contacts' | 'preview' | 'editor';

function DraftConfirmation({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const replace = useRef(false);
  const { dialogProps, show, close } = usePickerDialog(() => replace.current ? onConfirm() : onCancel());
  useLayoutEffect(() => { show(); }, [show]);
  return <dialog {...dialogProps} className="message-confirm" aria-labelledby="message-confirm-title">
    <h2 id="message-confirm-title">{t('替换当前编辑内容？')}</h2><p>{t('当前内容已保存在此浏览器。导入会覆盖当前消息和电话字幕草稿。')}</p>
    <div><button onClick={close} autoFocus>{t('取消')}</button><button onClick={() => { if (close()) replace.current = true; }}>{t('导入并替换')}</button></div>
  </dialog>;
}

function MessageEditor({ thread, draft, catalog, onChange }: { thread: MessageThread; draft: MessageDraft; catalog: MessageCatalog; onChange: (id: string, text: MessageTranslation) => void }) {
  const editable = useMemo(() => orderMessageLines(thread.messages, thread.rootId).filter(line => line.text || line.choiceText), [thread]);
  return <div className="message-edit-lines">{editable.length === 0 ? <div className="message-panel-empty"><MessageCircle size={30} /><span>{t('此记录没有消息文本')}</span></div> : editable.map((line, index) => {
    const person = catalog.speakers[line.characterId || 'user'];
    const name = person?.name || line.characterId || defaultManagerName;
    const value = draft.messages[line.id] || { text: '', choiceText: '' };
    const sameChoice = line.choiceText && line.choiceText === line.text;
    return <article className="message-edit-line" key={line.id}>
      <header><MessageAvatar src={person?.avatar} name={name} /><strong>{name}</strong><span>{line.choiceText ? t('回复选项') : String(index + 1).padStart(2, '0')}</span></header>
      {line.text && <><p className="message-source-text" lang="ja">{messageText(line.text)}</p><textarea rows={2} aria-label={t('第 {id} 条消息译文', { id: line.id })} placeholder={t('填写译文')} value={value.text} onChange={event => onChange(line.id, { ...value, text: event.target.value, ...(sameChoice ? { choiceText: event.target.value } : {}) })} /></>}
      {line.choiceText && !sameChoice && <><p className="message-source-text message-choice-source" lang="ja">{messageText(line.choiceText)}</p><textarea rows={2} aria-label={t('第 {id} 条回复选项译文', { id: line.id })} placeholder={t('填写选项译文')} value={value.choiceText} onChange={event => onChange(line.id, { ...value, choiceText: event.target.value })} /></>}
    </article>;
  })}</div>;
}

function HistoryList({ contact, mode, current, onChoose, game = false }: { game?: boolean; contact: MessageContact; mode: HistoryMode; current?: string; onChoose: (thread: MessageThreadSummary, phoneId?: string) => void }) {
  const entries = mode === 'phone' ? contact.threads.flatMap(thread => thread.phones.map(phone => ({ thread, phone }))) : contact.threads.filter(thread => thread.messageCount).map(thread => ({ thread, phone: null }));
  return <div className="message-history-list">{entries.length ? entries.map(({ thread, phone }) => <button key={`${thread.id}:${phone?.id || ''}`} aria-current={thread.id === current ? 'true' : undefined} onClick={() => onChoose(thread, phone?.id)}>
    {game ? <GameSurface name="toast_base" color={thread.id === current ? 'rgba(20,40,255,.786)' : '#fff'} /> : phone ? <Phone size={17} /> : <MessageCircle size={17} />}<span>{phone?.title || thread.title}<small>{thread.messageCount > 0 ? t(!phone && thread.phones.length ? '{count} 条消息 · 含电话' : '{count} 条消息', { count: thread.messageCount }) : t('电话')}</small></span>{!game && <ChevronRight size={15} />}
  </button>) : <p role="status" className="message-no-results">{t(mode === 'phone' ? '暂无电话记录' : '暂无消息记录')}</p>}</div>;
}

function ThreadWorkspace({ thread, catalog, contact, onPreviewPhone, onDraft, onPanel, selection, active }: { thread: MessageThread; catalog: MessageCatalog; contact?: MessageContact; onPreviewPhone: (phone: MessagePhone) => void; onDraft: (draft: MessageDraft) => void; onPanel: (panel: Panel) => void; selection: { phoneId?: string }; active: boolean }) {
  const [initial] = useState(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(messageDraftKey(thread));
      return { draft: raw ? parseMessageDraft(raw, thread) : emptyMessageDraft(thread), status: { text: raw ? '已恢复本地草稿' : '修改后自动保存在此浏览器', kind: raw ? 'success' : 'info' }, recoveryRaw: null };
    } catch { return { draft: emptyMessageDraft(thread), status: { text: '本地草稿读取失败，原有内容已保留，可下载备份。', kind: 'error' }, recoveryRaw: raw }; }
  });
  const [draft, setDraft] = useState(initial.draft), [status, setStatus] = useState(initial.status);
  const [mode, setMode] = useState<HistoryMode>(thread.messages.length ? 'message' : 'phone');
  const [phoneId, setPhoneId] = useState(thread.phones[0]?.id || '');
  const [replacement, setReplacement] = useState<MessageDraft | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const recoverySaved = useRef(false);
  const latestDraft = useRef(draft);
  const importGeneration = useRef(0);
  const phone = thread.phones.find(item => item.id === phoneId);
  useEffect(() => () => { importGeneration.current++; }, []);
  useEffect(() => { onDraft(initial.draft); }, [initial, onDraft]);
  useEffect(() => {
    setMode(selection.phoneId || !thread.messages.length ? 'phone' : 'message');
    if (selection.phoneId) setPhoneId(selection.phoneId);
  }, [selection, thread.messages.length]);
  function save(next: MessageDraft) {
    latestDraft.current = next;
    setDraft(next); onDraft(next);
    try {
      if (initial.recoveryRaw && !recoverySaved.current) {
        localStorage.setItem(`${messageDraftKey(thread)}:recovery:${Date.now()}`, initial.recoveryRaw);
        recoverySaved.current = true;
      }
      localStorage.setItem(messageDraftKey(thread), JSON.stringify(next)); setStatus({ text: '已保存到此浏览器', kind: 'success' });
    }
    catch { setStatus({ text: '浏览器保存失败，请立即导出草稿备份。', kind: 'error' }); }
  }
  function exportMessages() {
    downloadMessageFile(`${thread.id}.json`, exportMessageTranslations(thread, draft));
  }
  async function importDraft(file?: File) {
    if (!file) return;
    const generation = ++importGeneration.current;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('草稿文件过大');
      const raw = await file.text();
      if (generation !== importGeneration.current) return;
      const next = parseMessageDraft(raw, thread), current = latestDraft.current;
      if (Object.keys(current.messages).length || Object.keys(current.phones).length) setReplacement(next);
      else save(next);
    } catch (error) {
      if (generation === importGeneration.current) {
        const text = error instanceof SyntaxError ? '消息草稿格式不正确' : error instanceof Error ? error.message : '无法导入草稿';
        setStatus({ text, kind: 'error' });
      }
    }
    finally { if (generation === importGeneration.current && input.current) input.current.value = ''; }
  }
  return <>
    <header className="message-editor-heading"><div><FileDown size={20} aria-hidden="true" /><h2>{contact?.name || t('消息编辑')}</h2></div><button className="message-icon-button message-mobile-back" aria-label={t('返回消息预览')} onClick={() => onPanel('preview')}><ArrowLeft size={19} /></button></header>
    <div className="message-editor-tabs"><button aria-pressed={mode === 'message'} onClick={() => setMode('message')}><MessageCircle size={16} />{t('消息')}</button><button aria-pressed={mode === 'phone'} onClick={() => setMode('phone')} disabled={!thread.phones.length}><Phone size={16} />{t('电话字幕')}</button></div>
    <div className="message-draft-status" role="status" data-error={status.kind === 'error'}>{status.kind === 'error' ? <AlertCircle size={15} /> : status.kind === 'info' ? <Info size={14} /> : <Check size={14} />}<span>{feedback(status.text)}</span>{initial.recoveryRaw && <button onClick={() => downloadMessageFile(`${thread.id}.recovery.json`, initial.recoveryRaw!)}>{t('下载原草稿')}</button>}</div>
    <div className={`message-editor-scroll${mode === 'phone' ? ' is-phone' : ''}`}>
      {mode === 'message' ? <MessageEditor thread={thread} draft={draft} catalog={catalog} onChange={(id, text) => save({ ...draft, messages: { ...draft.messages, [id]: text } })} /> : <>
        {thread.phones.length > 1 && <select aria-label={t('选择编辑的电话')} value={phoneId} onChange={event => setPhoneId(event.target.value)}>{thread.phones.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>}
        {phone && <PhoneEditor key={phone.id} phoneId={phone.id} assetId={phone.assetId} active={active} audioUrl={phone.audioUrl} cues={draft.phones[phone.id] || phone.cues} onChange={cues => save({ ...draft, phones: { ...draft.phones, [phone.id]: cues } })} onPreview={() => { onPanel('preview'); onPreviewPhone(phone); }} />}
      </>}
    </div>
    <div className="message-editor-footer"><button onClick={() => downloadMessageFile(`${thread.id}.draft.json`, JSON.stringify(draft, null, 2))}><Download size={15} />{t('草稿')}</button><button onClick={() => input.current?.click()}><Upload size={15} />{t('导入')}</button><button onClick={exportMessages} disabled={mode !== 'message'}><FileDown size={15} />{t('导出消息')}</button><input ref={input} type="file" accept="application/json,.json" hidden onChange={event => void importDraft(event.target.files?.[0])} /></div>
    {replacement && <DraftConfirmation onCancel={() => setReplacement(null)} onConfirm={() => { save(replacement); setReplacement(null); }} />}
  </>;
}

export default function MessagePage() {
  useLocale();
  const archive = useContext(CatalogContext);
  const [sourceCatalog, setCatalog] = useState<MessageCatalog | null>(null), [error, setError] = useState('');
  const catalog = useMemo(() => {
    if (!sourceCatalog) return null;
    // Older releases store Chinese display names here and original names in the story catalog.
    const originals = new Map(archive?.characters.map(character => ['char-' + character.id, character.originalName]));
    const speakers = Object.fromEntries(Object.entries(sourceCatalog.speakers).map(([id, speaker]) => [
      id, { ...speaker, name: id === 'user' ? defaultManagerName : originals.get(id) || speaker.name },
    ]));
    speakers.user ??= { id: 'user', name: defaultManagerName, avatar: null };
    const contacts = sourceCatalog.contacts.map(contact => contact.kind === 'character' && contact.characterIds.length === 1
      ? { ...contact, name: speakers[contact.characterIds[0]]?.name || contact.name }
      : contact);
    return { ...sourceCatalog, speakers, contacts };
  }, [archive, sourceCatalog]);
  const [retry, setRetry] = useState(0);
  const [kind, setKind] = useState<'character' | 'group'>('character'), [query, setQuery] = useState('');
  const [contactId, setContactId] = useState(''), [historyMode, setHistoryMode] = useState<HistoryMode>('message');
  const [thread, setThread] = useState<MessageThread | null>(null), [loading, setLoading] = useState(false), [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<MessageDraft | null>(null), [phone, setPhone] = useState<MessagePhone | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false), [panel, setPanel] = useState<Panel>('contacts');
  const [language, setLanguage] = useState<'original' | 'translation'>('translation');
  const [editorSelection, setEditorSelection] = useState<{ phoneId?: string }>({});
  const { workspace, mobile } = useMobileHeaderScroll(Boolean(catalog));
  const request = useRef<AbortController | null>(null);
  const [historyRef, historyVisible] = useExitPresence(historyOpen || undefined);
  const restoreHistoryFocus = useRef(false);
  useEffect(() => {
    const controller = new AbortController(); setError('');
    resourceJson<MessageCatalog>('/data/messages.json', { signal: controller.signal }).then(setCatalog).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '无法读取消息索引'); });
    return () => controller.abort();
  }, [retry]);
  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (historyOpen) historyRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    else if (!historyVisible && restoreHistoryFocus.current) {
      restoreHistoryFocus.current = false;
      const target = workspace.current?.querySelector<HTMLButtonElement>(`.message-history-actions [data-history="${historyMode}"]`);
      target?.focus({ preventScroll: true });
    }
  }, [historyOpen, historyVisible, historyMode, historyRef, workspace]);
  const contact = catalog?.contacts.find(item => item.id === contactId);
  const contacts = catalog?.contacts.filter(item => item.kind === kind && (!query.trim() || `${item.name} ${item.id}`.toLowerCase().includes(query.trim().toLowerCase()))) || [];
  function switchPanel(value: Panel) { if (value !== 'preview') setPhone(null); setPanel(value); }
  function previewPhone(value: MessagePhone) { setEditorSelection({ phoneId: value.id }); setPhone(value); }
  function closeHistory() { restoreHistoryFocus.current = true; setHistoryOpen(false); }
  function chooseContact(value: MessageContact) {
    request.current?.abort(); setLoading(false); setLoadError(''); setContactId(value.id); setThread(null); setDraft(null); setPhone(null); setHistoryMode('message');
    setHistoryOpen(false);
  }
  async function chooseThread(value: MessageThreadSummary, phoneId?: string) {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setLoading(true); setLoadError(''); setPhone(null);
    try {
      const result = await resourceJson<MessageThread>(value.url, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (thread?.id !== result.id || thread?.sourceSha256 !== result.sourceSha256) { setThread(result); setDraft(null); }
      setEditorSelection({ phoneId });
      if (historyOpen && !phoneId) closeHistory();
      else setHistoryOpen(false);
      setPanel('preview');
      if (phoneId) setPhone(result.phones.find(item => item.id === phoneId) || null);
    } catch (cause) { if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : '无法读取消息'); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }
  if (!catalog) return error ? <div className="message-bootstrap" role="alert"><p>{t('消息资料暂时无法读取：{error}', { error: feedback(error) })}</p><button onClick={() => setRetry(value => value + 1)}>{t('重试')}</button></div> : <PageLoading/>;
  return <div ref={workspace} className="message-workspace" data-panel={panel}>
    <PanelNavigation
      label={t('Message 界面')}
      value={panel}
      onChange={switchPanel}
      items={[
        ['contacts', Users, t('联系人')],
        ['preview', MessagesSquare, t('消息')],
        ['editor', FileDown, t('编辑')],
      ]}
    />
    <aside className="message-contacts-panel" aria-label={t('联系人与过去的交流')}>
      <header className="message-contacts-heading">{contact ? <><button className="message-icon-button" aria-label={t('返回全部联系人')} onClick={() => { request.current?.abort(); setLoading(false); setContactId(''); setThread(null); setDraft(null); setPhone(null); setHistoryOpen(false); }}><ArrowLeft size={20} /></button><MessageAvatar src={contact.avatar} name={contact.name} /><h2>{contact.name}</h2></> : <><MessagesSquare size={25} /><h2>{t('Message')}</h2></>}</header>
      {contact ? <><div className="message-contact-tabs"><button aria-pressed={historyMode === 'message'} onClick={() => setHistoryMode('message')}>{t('过去的交流')}</button><button aria-pressed={historyMode === 'phone'} onClick={() => setHistoryMode('phone')}>{t('通话记录')}</button></div><HistoryList key={historyMode} contact={contact} mode={historyMode} current={thread?.id} onChoose={(item, id) => void chooseThread(item, id)} /></> : <>
        <SearchField className="message-contact-search" label={t('搜索联系人')} placeholder={t('搜索联系人')} clearLabel={t('清空搜索')} value={query} onChange={setQuery} />
        <div className="message-contact-tabs"><button aria-pressed={kind === 'character'} onClick={() => setKind('character')}>{t('人物')}</button><button aria-pressed={kind === 'group'} onClick={() => setKind('group')}>{t('特别群组')}</button></div>
        <div className="message-contact-list" key={kind}>{contacts.map(item => <button key={item.id} onClick={() => chooseContact(item)}><MessageAvatar src={item.avatar} name={item.name} decorative /><span><strong>{item.name}</strong><small>{item.kind === 'group' ? t('群组消息') : t('消息与电话')}</small></span><ChevronRight size={15} /></button>)}{contacts.length === 0 && <p role="status" className="message-no-results">{t('没有匹配的联系人')}</p>}</div>
      </>}
      {(loading || loadError) && <div className="message-load-status" role="status">{loading ? t('正在读取…') : t('读取失败：{error}', { error: feedback(loadError) })}</div>}
    </aside>
    <GameUiImages.Provider value={catalog.uiImages || {}}><div className="message-preview-slot"><div className="message-preview-column">
      <GamePreview key={thread ? `${thread.id}:${thread.sourceSha256}` : contactId || 'empty'} catalog={catalog} contact={contact} thread={thread} draft={draft} covered={Boolean(historyVisible && contact && !phone)} selectedPhone={!mobile || panel === 'preview' ? phone : null} onPhone={previewPhone} onPhoneClose={() => setPhone(null)} language={language} onLanguage={() => setLanguage(value => value === 'original' ? 'translation' : 'original')} onHistory={mode => { setHistoryMode(mode); if (contact) setHistoryOpen(true); else setPanel('contacts'); }} />
      {historyVisible && contact && <div ref={historyRef} className="message-sheet-backdrop" onClick={closeHistory}><div className="message-history-sheet" role="dialog" aria-label={historyMode === 'phone' ? t('与{name}的通话记录', { name: contact.name }) : t('过去的交流')} onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') closeHistory(); }}><header><GameSurface name="rect" color="#f0f0f0" /><GameIcon name="indicator" className="message-sheet-handle" /><GameIcon name="icon_Venus" className="message-sheet-logo" /><div><h3>{historyMode === 'phone' ? t('与{name}的通话记录', { name: contact.name }) : t('过去的交流')}</h3><p>{historyMode === 'phone' ? t('可以与{name}通话。', { name: contact.name }) : t('可以回顾与{name}过去的交流。', { name: contact.name })}</p></div><button aria-label={t('关闭记录')} onClick={closeHistory}><GameIcon name="icon_cross" /></button></header>{(loading || loadError) && <div className="message-load-status" role="status">{loading ? t('正在读取…') : t('读取失败：{error}', { error: feedback(loadError) })}</div>}<HistoryList game contact={contact} mode={historyMode} current={thread?.id} onChoose={(item, id) => void chooseThread(item, id)} /></div></div>}
    </div></div></GameUiImages.Provider>
    <section className="message-editor-panel" aria-label={t('消息与电话字幕编辑')}>
      {thread ? <ThreadWorkspace key={`${thread.id}:${thread.sourceSha256}`} thread={thread} contact={contact} catalog={catalog} onPreviewPhone={previewPhone} onDraft={setDraft} onPanel={switchPanel} selection={editorSelection} active={!mobile || panel === 'editor'} /> : <><header className="message-editor-heading"><div><FileDown size={20} aria-hidden="true" /><h2>{t('消息编辑')}</h2></div></header><div className="message-editor-tabs"><button disabled><MessageCircle size={16} />{t('消息')}</button><button disabled><Phone size={16} />{t('电话字幕')}</button></div><div className="message-panel-empty"><MessageCircle size={34} strokeWidth={1.25} /><span>{t('选择一段消息或电话开始编辑')}</span></div></>}
    </section>
  </div>;
}
