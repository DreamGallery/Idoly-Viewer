import { InlineText } from './InlineText';
import { t } from '../i18n';
import { useMemo, useState } from 'react';
import { DocTask, sameWorkUser } from './upstream/workflow';
import { completionStats } from './completion-stats';
export function CompletionStats({ tasks, login }: { tasks: DocTask[]; login: string }) {
  const stats = useMemo(() => completionStats(tasks), [tasks]);
  const [sort, setSort] = useState<'total' | 'translation' | 'proofread' | 'chapters'>('total');
  const mine = stats.find(s => sameWorkUser(s.id, login));
  const sorted = [...stats].sort((a,b) => b[sort]-a[sort] || b.total-a.total || a.name.localeCompare(b.name));
  return <section className="completion-stats" aria-label={t("完成统计")}>
    <div className="completion-overview"><h2>{t("完成统计")}</h2><span><InlineText source="我的翻译 {count}" slot="count"><strong>{mine?.translation || 0}</strong></InlineText></span><span><InlineText source="我的校对 {count}" slot="count"><strong>{mine?.proofread || 0}</strong></InlineText></span><span><InlineText source="参与完成章节 {count}" slot="count"><strong>{mine?.chapters || 0}</strong></InlineText></span></div>
    <details><summary>{t('成员统计 · {count} 人', {count: stats.length})}</summary>
      <div className="work-toolbar"><label>{t("统计排序")} <select aria-label={t("统计排序")} value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="total">{t("完成工序")}</option><option value="translation">{t("翻译数量")}</option><option value="proofread">{t("校对数量")}</option><option value="chapters">{t("章节数量")}</option></select></label></div>
      <p className="completion-note">{t("按全部任务当前的完成归属统计，不受列表筛选影响。同一章节的翻译与校对各计一道工序，章节数按成员去重；不追溯历史修订。")}</p>
      <div className="completion-table"><table><thead><tr><th scope="col">{t("成员")}</th><th scope="col">{t("翻译")}</th><th scope="col">{t("校对")}</th><th scope="col">{t("完成工序")}</th><th scope="col">{t("章节")}</th></tr></thead><tbody>{sorted.map(s => <tr key={s.id} className={sameWorkUser(s.id, login) ? 'is-me' : ''}><th scope="row">{s.name}{sameWorkUser(s.id, login) && <small>{t("（我）")}</small>}</th><td>{s.translation}</td><td>{s.proofread}</td><td>{s.total}</td><td>{s.chapters}</td></tr>)}</tbody></table></div>
      {!stats.length && <p>{t("暂时没有已完成任务")}</p>}
    </details>
  </section>;
}
