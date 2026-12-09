import { t, feedback } from '../i18n';
import { useId } from 'react';
import { csvText, editorText, lineLengths } from './text-format';

export function TranslationInput({ value, index, disabled, validation, onChange }: {
  value: string; index: number; disabled: boolean; validation: string; onChange: (value: string) => void;
}) {
  const validationId = useId();
  const lengths = lineLengths(value);
  return <div className="translation-input">
    <div className="translation-tools"><span>{t('{lengths} 字', {lengths: lengths.join(' / ')})}</span></div>
    <textarea aria-label={t('第 {row} 行译文', {row: index + 1})} aria-invalid={!!validation}
      aria-describedby={validation ? validationId : undefined} rows={3} value={editorText(value)} disabled={disabled}
      placeholder={t("填写译文，保持与原文相同的换行")} onChange={e => onChange(csvText(e.target.value))} />
    {validation && <p id={validationId} className="row-validation" role="alert">{feedback(validation)}</p>}
  </div>;
}
