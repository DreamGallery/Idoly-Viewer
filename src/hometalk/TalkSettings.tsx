import { useEffect, useRef } from 'react';
import { Settings } from 'lucide-react';
import { t } from '../i18n';
import { modelOutput, modelResolutions, type ModelQuality, type ViewSize } from '../replay/viewport';

export default function TalkSettings({
  quality,
  update,
  physical,
}: {
  quality: ModelQuality;
  update: (next: ModelQuality) => void;
  physical: ViewSize;
}) {
  const element = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const node = element.current;
      if (node?.open && !node.contains(event.target as Node)) node.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, []);
  return (
    <details
      className="ht-settings"
      ref={element}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !(CSS.supports('selector(:open)') && e.currentTarget.querySelector('select:open'))) {
          e.currentTarget.open = false;
          e.currentTarget.querySelector('summary')?.focus();
        }
      }}
    >
      <summary title={t('画质')} aria-label={t('画质')}>
        <Settings />
      </summary>
      <div>
        <label>
          {t('渲染精度')}
          <select
            value={quality.resolution}
            onChange={(event) => {
              const resolution = modelResolutions.find((v) => String(v) === event.target.value);
              if (resolution) update({ ...quality, resolution });
            }}
          >
            {modelResolutions.map((value) => {
              const { width, height } = modelOutput(physical, value, true);
              return (
                <option key={value} value={value}>
                  {(value === 'auto' ? t('自动') + ' · ' : '') + width + ' × ' + height}
                </option>
              );
            })}
          </select>
        </label>
        <label>
          {t('抗锯齿')}
          <select
            value={quality.aa}
            onChange={(e) => update({ ...quality, aa: e.target.value as ModelQuality['aa'] })}
          >
            <option value="off">{t('不启用')}</option>
            <option value="fxaa">FXAA</option>
            <option value="ssaa">4× SSAA</option>
            <option value="ssaa-fxaa">4× SSAA + FXAA</option>
          </select>
        </label>
      </div>
    </details>
  );
}
