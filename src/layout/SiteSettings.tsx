import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Box, ChevronDown, ChevronRight, Languages, Library, Monitor, Settings, Users, X } from 'lucide-react';
import { localeNames, setLocale, t, useLocale, type Locale } from '../i18n';
import { hasPageTransition, subscribePageMotion } from '../motion/page-motion';
import { usePickerDialog } from '../motion/usePickerDialog';
import { tiers, useSite, type SiteSettings } from '../shared/site-settings';
import './site-settings.css';

const noticeKey = 'idoly.site.welcome.v1';
const qualityNames = { low: '低', medium: '中', high: '高', ultra: '极致' };

function firstVisit() {
  try {
    return localStorage.getItem(noticeKey) !== 'seen';
  } catch {
    return true;
  }
}
type Props = {
  menuOpen: boolean;
  closeMenu: () => void;
  apply: (next: SiteSettings) => void;
  available: boolean;
};

export default function SettingsEntry({ menuOpen, closeMenu, apply, available }: Props) {
  const locale = useLocale();
  const settings = useSite();
  const [draft, setDraft] = useState(settings);
  const [welcome, setWelcome] = useState(firstVisit);
  const shown = useRef(false);
  const transitioning = useSyncExternalStore(subscribePageMotion, hasPageTransition);
  const { dialogProps, show, close } = usePickerDialog(() => {
    if (welcome) setWelcome(false);
    else if (draft.threeD !== settings.threeD || draft.tier !== settings.tier) apply(draft);
  });

  useEffect(() => {
    if (!welcome || shown.current || transitioning || hasPageTransition()) return;
    shown.current = true;
    show();
    // This dialog opens without a key press. Focus the dialog, not Close.
    dialogProps.ref.current?.focus({ preventScroll: true });
    try {
      localStorage.setItem(noticeKey, 'seen');
    } catch {
      // Show only once in the current tab if local storage is blocked.
    }
  }, [transitioning, welcome, show, dialogProps.ref]);

  return <>
    <button type="button" className="menu-settings" aria-label={t('全站设置')} aria-haspopup="dialog"
      tabIndex={menuOpen ? 0 : -1}
      onClick={() => {
        closeMenu();
        setWelcome(false);
        setDraft(settings);
        show();
      }}>
      <Settings size={20} aria-hidden />
      <span lang="en">SETTINGS</span>
      <ChevronRight size={18} aria-hidden />
    </button>
    {createPortal(
      <dialog {...dialogProps} className="site-settings" aria-labelledby="site-dialog-title">
        <div className="site-settings-body">
          <header>
            <h2 id="site-dialog-title">{t(welcome ? '欢迎来到星见事务所' : '全站设置')}</h2>
            <button type="button" aria-label={t('关闭')} onClick={close}><X size={19} /></button>
          </header>
          {welcome ? (
            <section className="site-intro" tabIndex={0} aria-labelledby="site-dialog-title">
              <p>{t('本站是{game}的非官方剧情预览与翻译协作网站。', { game: '《IDOLY\u00a0PRIDE》' })}</p>
              <div className="site-row"><i><Users /></i><div>
                <strong>{t('角色与剧情')}</strong>
                <p>{t('可以查看角色资料，浏览剧情和消息，或是接听偶像拨打的电话。')}</p>
              </div></div>
              <div className="site-row"><i><Library /></i><div>
                <strong>{t('翻译协作')}</strong>
                <p>{t('欢迎申请翻译仓库编辑权限，参与简体中文本地化工作。')}</p>
              </div></div>
              {available && <div className="site-row"><i><Box /></i><div>
                <strong>{t('3D 功能')}</strong>
                <p>{t('尚处于试验阶段。如需体验，可在侧边栏的 SETTINGS 中开启。')}</p>
              </div></div>}
            </section>
          ) : (
            <section>
              <label className="site-row">
                <i><Languages /></i><strong>{t('界面语言')}</strong>
                <span className="site-language">
                  <select aria-label={t('界面语言')} value={locale} onChange={e => setLocale(e.target.value as Locale)}>
                    {Object.entries(localeNames).map(([code, name]) =>
                      <option key={code} value={code} lang={code}>{name}</option>)}
                  </select>
                  <ChevronDown size={16} aria-hidden />
                </span>
              </label>
              {available && <>
                <div className="site-row">
                  <i><Box /></i>
                  <div><strong>{t('3D 功能')}</strong><p>{t('模型、剧情预览、HomeTalk 和 LIVE')}</p></div>
                  <button type="button" role="switch" aria-checked={draft.threeD} aria-label={t('3D 功能')}
                    onClick={() => setDraft({ ...draft, threeD: !draft.threeD })}><span /></button>
                </div>
                <div className="site-row site-quality">
                  <i><Monitor /></i>
                  <div>
                    <strong>{t('默认画质')}</strong>
                    <div className="site-tiers" role="group" aria-label={t('默认画质')}>
                      {tiers.map(tier => <button type="button" key={tier} aria-pressed={draft.tier === tier}
                        onClick={() => setDraft({ ...draft, tier })}>{t(qualityNames[tier])}</button>)}
                    </div>
                  </div>
                </div>
              </>}
            </section>
          )}
          <footer>
            {welcome && <button type="button" onClick={() => setWelcome(false)}>{t('前往设置')}</button>}
            <button type="button" onClick={close}>{t(welcome ? '进入网站' : '完成')}</button>
          </footer>
        </div>
      </dialog>, document.body)}
  </>;
}
