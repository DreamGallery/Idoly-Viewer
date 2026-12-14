import { t } from '../i18n';
import FittingSelect from './FittingSelect';
import { fit, type Choice, type Fitting } from './fitting';
import { outfitLabel, type Model } from './model-library';

type Props = {
  prefix: 'model' | 'mv';
  model: Model;
  room: Fitting;
  fitted: ReturnType<typeof fit>;
  onChange: (next: ReturnType<typeof fit>) => void;
};

export default function WardrobeFields({ prefix, model, room, fitted, onChange }: Props) {
  const choice = fitted.selected;
  const change = (next: Choice) => onChange(fit(room, next));
  return (
    <>
      <FittingSelect
        id={prefix + '-outfit'}
        label={t(prefix === 'model' ? '套装' : '服装')}
        value={fitted.clothing.id}
        items={room.outfits.map((o) => ({ value: o.id, icon: o.icon, label: outfitLabel(o, t) }))}
        searchable={prefix === 'mv' && room.outfits.length > 8}
        onChange={(body) => change({ ...choice, body })}
      />
      <FittingSelect
        id={prefix + '-hair'}
        label={t('发型')}
        value={choice.style ?? ''}
        items={[
          { value: '', icon: fitted.clothing.hairIcon ?? fitted.clothing.icon, label: t('随套装') },
          ...fitted.styles.map((s) => ({
            value: s.id,
            icon: s.icon,
            label: model.character.id === 'stm' ? t('发型') + ' ' + s.name : s.name || t('发型'),
          })),
        ]}
        onChange={(style) => change({ body: choice.body, style })}
      />
      <FittingSelect
        id={prefix + '-ornament'}
        label={t('饰品')}
        value={choice.ornament ?? ''}
        items={[
          {
            value: '',
            icon: model.fitting ? 'img_ornament_hair_thumb_default' : undefined,
            label: t('无饰品'),
          },
          ...fitted.ornaments.map((o) => ({
            value: o.id,
            icon: o.icon,
            label: o.name || t('饰品'),
            detail: o.style.name,
          })),
        ]}
        onChange={(ornament) =>
          change({
            ...choice,
            ornament,
            style: fitted.ornaments.find((o) => o.id === ornament)?.style.id ?? choice.style,
          })
        }
      />
    </>
  );
}
