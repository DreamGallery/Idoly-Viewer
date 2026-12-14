import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';
import { t } from '../i18n';
import { usePickerDialog } from '../motion/usePickerDialog';
import type { Model } from './model-library';
import './model-picker.css';

type Props = { models: Model[]; current: Model; onSelect: (model: Model) => void };
export default function ModelPicker({ models, current, onSelect }: Props) {
  const title = useId();
  const [open, setOpen] = useState(false);
  const { dialogProps, show, close } = usePickerDialog(() => setOpen(false));
  const active = current.character;
  const name = active.originalName || active.name;
  return (
    <>
      <button
        type="button"
        className="model-picker-trigger"
        aria-label={t('切换角色') + ' ' + name}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          show();
        }}
      >
        {active.image && <img src={active.image} alt="" />}
        <strong lang="ja">{name}</strong>
        <ChevronDown size={16} />
      </button>
      {createPortal(
        <dialog {...dialogProps} className="model-picker" aria-labelledby={title}>
          <div className="model-picker-content">
            <header>
              <h2 id={title}>{t('切换角色')}</h2>
              <button type="button" aria-label={t('关闭')} onClick={close}>
                <X size={19} />
              </button>
            </header>
            <div className="model-picker-list">
              {open &&
                models.map((model) => {
                  const { id, image, originalName, name } = model.character;
                  const chosen = active.id === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      value={id}
                      aria-pressed={chosen}
                      autoFocus={chosen}
                      onClick={() => {
                        if (close() && !chosen) onSelect(model);
                      }}
                    >
                      {image && <img src={image} alt="" draggable={false} />}
                      <span lang="ja">{originalName || name}</span>
                    </button>
                  );
                })}
            </div>
          </div>
        </dialog>,
        document.body
      )}
    </>
  );
}
