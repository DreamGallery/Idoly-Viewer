import { memo, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Capabilities } from './playback';
import { t, useLocale } from '../i18n';
import { defaultOutfit, idol, label, memberFit, order, replaceMember, type Song } from './catalog';
import { fittingRoom, type Model } from '../roster/model-library';
import InlineReveal from '../motion/InlineReveal';
import ModelPicker from '../roster/ModelPicker';
import WardrobeFields from '../roster/WardrobeFields';
import type { Member, Settings } from './timeline';

type Controls = { settings: Settings; patch: (value: Partial<Settings>) => void };

const effects = [
  ['beams', '光束'],
  ['lasers', '激光'],
  ['stageLights', '动态补光'],
  ['rim', '轮廓光'],
  ['bloom', '辉光'],
  ['flare', '镜头光斑'],
  ['vignette', '暗角'],
  ['dof', '景深'],
] as const;

function Effects({ settings, patch, capabilities }: Controls & { capabilities?: Capabilities }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  function supported(key: (typeof effects)[number][0]) {
    if (key === 'bloom') return true; // Venue presets can bloom without the concert light track.
    if (!settings.lights) return false;
    if (key === 'lasers') return capabilities?.lasers ?? true;
    if (key === 'dof')
      return settings.cameraMode === 'follow' || (settings.cameraMode === 'auto' && (capabilities?.focus ?? true));
    return true;
  }
  return (
    <div className="mv-effects">
      <button
        type="button"
        className="mv-effects-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        {t('画面效果')}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <InlineReveal id={listId} open={open}>
        <div className="mv-fx">
          {effects.map(([key, name]) => {
            const on = settings.effects[key] !== false;
            const available = supported(key);
            return (
              <button
                key={key}
                disabled={!available}
                aria-pressed={available && on}
                onClick={() => patch({ effects: { ...settings.effects, [key]: !on } })}
              >
                {t(name)}
              </button>
            );
          })}
        </div>
      </InlineReveal>
    </div>
  );
}

function CameraSettings({ settings, patch, models }: Controls & { models: Model[] }) {
  const ranges = [
    ['x', '左右', -7, 7, 0.05],
    ['y', '高度', 0.1, 6, 0.05],
    ['z', '前后', -12, 12, 0.05],
    ['yaw', '水平角', 0, 360, 1],
    ['pitch', '俯仰角', -45, 60, 1],
    ['focal', '焦距', 14, 110, 1],
  ] as const;
  return (
    <div className="mv-camera-settings">
      <label>
        {t('镜头')}
        <select
          aria-label={t('镜头')}
          value={settings.cameraMode}
          onChange={(e) => patch({ cameraMode: e.target.value as Settings['cameraMode'] })}
        >
          <option value="auto">{t('原版运镜')}</option>
          <option value="follow">{t('角色跟拍')}</option>
          <option value="manual">{t('手动')}</option>
        </select>
      </label>
      <InlineReveal open={settings.cameraMode === 'follow'}>
        <div className="mv-camera-fields">
          <label>
            {t('跟拍角色')}
            <select
              aria-label={t('跟拍角色')}
              value={settings.followSlot}
              onChange={(e) => patch({ followSlot: Number(e.target.value) })}
            >
              {settings.cast.map((member, i) => {
                const model = models.find((m) => m.character.id === idol(member))!;
                return <option key={i} value={i}>{i + 1} · {label(model)}</option>;
              })}
            </select>
          </label>
          <div className="mv-fx" role="group" aria-label={t('取景')}>
            {([['full', '全身'], ['half', '半身'], ['close', '特写']] as const).map(([framing, name]) => (
              <button
                key={framing}
                aria-pressed={settings.framing === framing}
                onClick={() => patch({ framing })}
              >
                {t(name)}
              </button>
            ))}
          </div>
          <div className="mv-camera">
            <label>
              {t('水平角')}
              <input
                type="range"
                aria-label={t('水平角')}
                min={-180}
                max={180}
                value={settings.followAngle}
                onChange={(e) => patch({ followAngle: Number(e.target.value) })}
              />
              <output>{settings.followAngle}°</output>
            </label>
          </div>
          {settings.cast.length > 1 && (
            <div className="mv-fx">
              <button aria-pressed={settings.solo} onClick={() => patch({ solo: !settings.solo })}>
                {t('仅显示跟拍角色')}
              </button>
            </div>
          )}
        </div>
      </InlineReveal>
      <InlineReveal open={settings.cameraMode === 'manual'}>
        <div className="mv-camera mv-camera-fields">
          {ranges.map(([key, name, min, max, step]) => (
            <label key={key}>
              {t(name)}
              <input
                aria-label={t(name)}
                type="range"
                min={min}
                max={max}
                step={step}
                value={settings[key]}
                onChange={(e) => patch({ [key]: +e.target.value })}
              />
              <output>{settings[key]}</output>
            </label>
          ))}
        </div>
      </InlineReveal>
    </div>
  );
}

// Keep the settings panel independent of per-frame playback time updates.
export const PerformanceSettings = memo(function PerformanceSettings({
  settings,
  patch,
  song,
  models,
  capabilities,
}: Controls & { song: Song; models: Model[]; capabilities?: Capabilities }) {
  useLocale();
  const available = { lights: true, monitor: song.screen && settings.venue.screen, audience: song.audience };
  return (
    <>
      <div className="mv-fx">
        {(
          [
            ['lights', '灯光'],
            ['monitor', '大屏'],
            ['audience', '荧光棒'],
          ] as const
        ).map(([key, name]) => (
          <button
            key={key}
            disabled={!available[key]}
            aria-pressed={!!available[key] && settings[key]}
            onClick={() => patch({ [key]: !settings[key] })}
          >
            {t(name)}
          </button>
        ))}
        {song.quietVersion && (
          <button
            aria-pressed={!settings.quiet}
            onClick={() => patch({ quiet: !settings.quiet, audience: !!settings.quiet })}
          >
            {t('观众应援')}
          </button>
        )}
      </div>
      <Effects settings={settings} patch={patch} capabilities={capabilities} />
      <label>
        {t('画质')}
        <select className="mv-resolution" value={settings.resolution} onChange={(e) => patch({ resolution: +e.target.value })}>
          {[480, 720, 1080, 1440].map((n) => (
            <option key={n} value={n} disabled={n > 1080 && settings.aa?.startsWith('ssaa')}>
              {n}p
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('抗锯齿')}
        <select
          value={settings.aa ?? 'off'}
          onChange={(e) => {
            const aa = e.target.value as Settings['aa'];
            patch({
              aa,
              resolution: aa?.startsWith('ssaa') ? Math.min(1080, settings.resolution) : settings.resolution,
            });
          }}
        >
          <option value="off">{t('关闭')}</option>
          <option value="fxaa">FXAA</option>
          <option value="ssaa">4× SSAA</option>
          <option value="ssaa-fxaa">4× SSAA + FXAA</option>
        </select>
      </label>
      <CameraSettings models={models} settings={settings} patch={patch} />
    </>
  );
});

export const Members = memo(function Members({
  settings,
  patch,
  models,
  slot,
  pick,
}: Controls & {
  models: Model[];
  slot: number;
  pick: (slot: number) => void;
}) {
  useLocale();
  const outfit = settings.cast[slot],
    model = models.find((m) => m.character.id === idol(outfit))!;
  const room = fittingRoom(model);
  const fitted = memberFit(room, outfit);
  const replace = (next: Member) => patch({ cast: replaceMember(settings.cast, slot, next) });
  return (
    <>
      <div className="mv-slots">
        {order(settings.cast.length).map((i) => {
          const m = models.find((o) => o.character.id === idol(settings.cast[i]))!;
          return (
            <button
              key={i}
              aria-label={i + 1 + ' ' + label(m)}
              onClick={() => pick(i)}
              aria-pressed={i === slot}
            >
              <img src={m.character.image} alt="" />
              <b>{i + 1}</b>
            </button>
          );
        })}
      </div>
      <div className="mv-character">
        <span>{t('角色')}</span>
        <ModelPicker
          models={models}
          current={model}
          onSelect={(next) =>
            replace(settings.cast.find((a) => idol(a) === next.character.id) ?? defaultOutfit(next))
          }
        />
        <WardrobeFields
          key={model.character.id}
          prefix="mv"
          model={model}
          room={room}
          fitted={fitted}
          onChange={({ outfit, selected }) => replace({ ...outfit, choice: selected })}
        />
      </div>
    </>
  );
});
