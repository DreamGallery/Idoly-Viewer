import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Captions, CaptionsOff, Check, ChevronDown, Settings } from 'lucide-react';
import { t } from '../i18n';
import InlineReveal from '../motion/InlineReveal';
import { useExitPresence } from '../motion/useExitPresence';
import { PlayerNameField } from './PlayerName';
import type { SubtitleMode } from './dialogue';
import { renderSize, storyResolutions, supportsStoryResolution, type StoryQuality } from './viewport';

export type ReplayPanel = 'captions' | 'settings';
type Props = {
  panel?: ReplayPanel;
  changePanel: (panel?: ReplayPanel) => void;
  captions?: { mode: SubtitleMode; set: (mode: SubtitleMode) => void; visible: boolean; toggle: () => void };
  quality: StoryQuality;
  update: (patch: Partial<StoryQuality>) => void;
  portrait: boolean;
  focus: boolean;
  toggleFocus: () => void;
  film: boolean;
  children: ReactNode;
};

export function ReplayOptions({
  panel,
  changePanel,
  captions,
  quality,
  update,
  portrait,
  focus,
  toggleFocus,
  film,
  children,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [popup, visiblePanel] = useExitPresence(panel);
  const id = useId();
  const size = renderSize('test', portrait);
  useEffect(() => {
    const node = host.current;
    if (!node || !panel) return;
    const controller = new AbortController();
    const { signal } = controller;
    function outside(event: Event) {
      if (!node?.contains(event.target as Node)) changePanel();
    }
    const dialog = node.closest('dialog');
    const dismiss = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      changePanel();
      node.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.focus();
    };
    document.addEventListener('pointerdown', outside, { signal, capture: true });
    document.addEventListener('focusin', outside, { signal });
    dialog?.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) dismiss(event);
      },
      { signal }
    );
    dialog?.addEventListener('cancel', dismiss, { signal });
    return () => controller.abort();
  }, [panel, changePanel]);

  function trigger(type: ReplayPanel, label: string, icon: ReactNode) {
    const expanded = panel === type;
    return (
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        onClick={() => changePanel(expanded ? undefined : type)}
      >
        {icon}
      </button>
    );
  }
  return (
    <div ref={host} className="replay-options-host">
      {!film && captions && (portrait ? trigger('captions', t('字幕显示'), <Captions />) : (
        <button
          type="button"
          title={t('字幕显示')}
          aria-label={t('字幕显示')}
          aria-pressed={captions.visible}
          onClick={captions.toggle}
        >
          {captions.visible ? <Captions /> : <CaptionsOff />}
        </button>
      ))}
      {trigger('settings', t('播放设置'), <Settings />)}
      {visiblePanel && (
        <div
          ref={popup}
          id={id}
          className="replay-popover"
          key={visiblePanel}
          role="group"
          aria-label={visiblePanel === 'captions' ? t('字幕显示') : t('播放设置')}
        >
          {visiblePanel === 'captions' && captions ? (
            <>
              <strong>{t('字幕显示')}</strong>
              {(['original', 'translation', 'bilingual'] as const).map((mode) => (
                <button
                  key={mode}
                  className="replay-mode"
                  aria-pressed={mode === captions.mode}
                  onClick={() => captions.set(mode)}
                >
                  {t(mode === 'original' ? '原文' : mode === 'translation' ? '译文' : '原文＋译文')}
                  {mode === captions.mode && <Check size={17} />}
                </button>
              ))}
              <InlineReveal open={portrait || captions.mode !== 'original'}>
                <div className="replay-setting">
                  <span>{t('玩家姓名')}</span>
                  <PlayerNameField love={portrait} />
                </div>
              </InlineReveal>
            </>
          ) : (
            <>
              <strong>{t('播放设置')}</strong>
              {!film && !portrait && captions && (
                <>
                  <label className="replay-setting">
                    <span>{t('字幕显示')}</span>
                    <select
                      aria-label={t('字幕显示')}
                      value={captions.mode}
                      onChange={(e) => captions.set(e.target.value as SubtitleMode)}
                    >
                      <option value="original">{t('原文')}</option>
                      <option value="translation">{t('译文')}</option>
                      <option value="bilingual">{t('原文＋译文')}</option>
                    </select>
                  </label>
                  <InlineReveal open={captions.mode !== 'original'}>
                    <div className="replay-setting">
                      <span>{t('玩家姓名')}</span>
                      <PlayerNameField love={false} />
                    </div>
                  </InlineReveal>
                </>
              )}
              {!film && (
                <>
                  <label className="replay-setting">
                    <span>{t('渲染分辨率')}</span>
                    <select
                      aria-label={t('渲染分辨率')}
                      value={quality.resolution}
                      onChange={(e) =>
                        update({ resolution: e.target.value === 'test' ? 'test' : Number(e.target.value) })
                      }
                    >
                      {storyResolutions.map((res) => (
                        <option key={res} value={res} disabled={!supportsStoryResolution(res, quality.aa)}>
                          {res === 'test' ? size.width + '×' + size.height : res + 'p'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="replay-setting">
                    <span>{t('抗锯齿')}</span>
                    <select
                      aria-label={t('抗锯齿')}
                      value={quality.aa}
                      onChange={(e) => update({ aa: e.target.value as StoryQuality['aa'] })}
                    >
                      <option value="off">{t('不启用')}</option>
                      <option value="fxaa">FXAA</option>
                      <option value="ssaa">4× SSAA</option>
                      <option value="ssaa-fxaa">4× SSAA + FXAA</option>
                    </select>
                  </label>
                  <InlineReveal open={quality.aa.startsWith('ssaa')}>
                    <p>{t('开启 SSAA 时最高支持 1080p。')}</p>
                  </InlineReveal>
                  <button
                    className="replay-setting replay-focus"
                    role="switch"
                    aria-checked={focus}
                    aria-label={t('剧情景深')}
                    aria-describedby={id + '-focus'}
                    onClick={toggleFocus}
                  >
                    <span>{t('剧情景深')}</span>
                    <i aria-hidden="true" />
                  </button>
                  <p id={id + '-focus'}>{t('仅在指定镜头中虚化焦点后方的景物。')}</p>
                </>
              )}
              {children}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function StorySpeed({ speed, set }: { speed: number; set: (speed: number) => void }) {
  return (
    <label className="replay-speed" title={t('播放速度')}>
      <span aria-hidden="true">{speed}×</span>
      <ChevronDown aria-hidden="true" />
      <select aria-label={t('播放速度')} value={speed} onChange={(e) => set(+e.target.value)}>
        {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
          <option key={r} value={r}>
            {r}×
          </option>
        ))}
      </select>
    </label>
  );
}
