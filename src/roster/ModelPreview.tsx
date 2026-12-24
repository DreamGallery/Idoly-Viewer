import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Layers,
  Monitor,
  Pause,
  PersonStanding,
  Play,
  RotateCcw,
  Smile,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import PageLoading from '../motion/PageLoading';
import { t, useLocale } from '../i18n';
import { read } from '../replay/runtime';
import { modelOutput, modelResolutions, type ModelQuality } from '../replay/viewport';
import { useQuality } from '../replay/useQuality';
import type { Character } from '../shared/idoly-types';
import { fittingRoom, modelOptions, shots, type Library } from './model-library';
import { loadModels } from './load-models';
import ModelPicker from './ModelPicker';
import ModelStage from './ModelStage';
import FittingSelect from './FittingSelect';
import WardrobeFields from './WardrobeFields';
import { fit, framing, limits, nextReaction, type Choice, type View } from './fitting';
import './model-preview.css';

const axes = [
  ['yaw', '旋转'],
  ['pitch', '俯仰角'],
  ['roll', '倾斜角'],
  ['focal', '缩放'],
] as const;

export default function ModelPreview({ characters }: { characters: Character[] }) {
  const locale = useLocale();
  const [params, setParams] = useSearchParams();
  const [library, setLibrary] = useState<Library>();
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<Choice>({});
  const previous = useRef({ motion: '', at: -Infinity });
  const [selection, setSelection] = useState({ motion: '', interactive: false, take: 0 });
  const action = selection.motion;
  const setAction = (motion: string, interactive = false) =>
    setSelection((current) => ({ motion, interactive, take: current.take + 1 }));
  const [face, setFace] = useState('');
  const [view, setView] = useState<View>(() => framing('全身', 1.6));
  const [quality, updateQuality] = useQuality('idoly.model.quality.v1');
  const [physical, setPhysical] = useState({ width: 0, height: 0 });
  const [playing, setPlaying] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    let active = true;
    setLibrary(undefined);
    Promise.all([loadModels(characters), read<string[]>('motions.json')])
      .then(([roster, motions]) => {
        if (active) setLibrary({ ...roster, motions });
      })
      .catch(() => {
        if (active) setLibrary({ models: [], motions: [] });
      });
    return () => {
      active = false;
    };
  }, [characters, attempt]);

  const requested = params.get('idol');
  const models = library?.models ?? [];
  const index = Math.max(
    0,
    models.findIndex((entry) => entry.character.id === requested)
  );
  const model = models[index];
  const id = model?.character.id;
  useEffect(() => {
    if (id && id !== requested) {
      const next = new URLSearchParams(params);
      next.set('idol', id);
      setParams(next, { replace: true, preventScrollReset: true });
    }
  }, [id, requested, params, setParams]);

  const height = (parseFloat(model?.character.profile?.height || '') || 160) / 100;
  const reset = () => setView(framing('全身', height));
  useEffect(() => {
    setChoice({});
    setFace('');
    setAction('');
    previous.current = { motion: '', at: -Infinity };
    setView(framing('全身', height));
  }, [id, height]);
  function choose(id: string) {
    const next = new URLSearchParams(params);
    next.set('idol', id);
    setParams(next, { replace: true, preventScrollReset: true });
  }

  const { motions, expressions, standby } = useMemo(
    () => modelOptions(library?.motions ?? [], id || '', library?.phone, model?.fitting),
    [id, library, model]
  );
  // Camera gestures update the view every frame. Translate the long motion
  // list only when the character, library or language changes.
  const menu = useMemo(
    () => ({
      locale,
      actions: motions.flatMap((group) =>
        group.choices.map((c) => ({
          value: c.name,
          group: t(group.label),
          label:
            t(group.label) +
            ' ' +
            c.number +
            (c.kind === 'lp'
              ? ' · ' + t('循环')
              : c.kind === 'pose'
                ? ' · ' + t('定格')
                : c.name.includes('-start_')
                  ? ' · ' + t('起始')
                  : ''),
        }))
      ),
      faces: expressions.map((c) => ({
        value: c.name,
        label: t(c.label) + ' ' + c.number + (c.loop ? ' · ' + t('循环') : ''),
      })),
    }),
    [motions, expressions, locale]
  );
  const motion = useMemo(
    () => motions.flatMap((g) => g.choices).find((c) => c.name === action),
    [motions, action]
  );
  const room = model && fittingRoom(model);
  const fitted = room && fit(room, choice);
  const outfit = fitted?.outfit;
  const reaction = room?.reactions.find((r) => r.motion === action);
  const selected = reaction?.motion ?? motion?.name ?? standby;
  const expression = !reaction ? expressions.find((c) => c.name === face)?.name : undefined;
  function interact() {
    const now = performance.now();
    if (!room || now - previous.current.at < 100) return;
    const take = nextReaction(room.reactions, reaction?.motion || previous.current.motion);
    if (!take) return;
    previous.current = { motion: take.motion, at: now };
    setPlaying(true);
    setAction(take.motion, true);
  }
  const character = model?.character;
  const color = character && /^#[a-f\d]{6}$/i.test(character.color) ? character.color : '#5c88da';
  const canPlay = motion?.kind !== 'pose';
  const back = characters.find((c) => c.id === (id || requested))?.id;

  return (
    <div className="character-roster model-preview" style={{ '--idol-color': color } as CSSProperties}>
      <div className="model-bar">
        <Link to={back ? '/?idol=' + encodeURIComponent(back) : '/'} replace>
          <ArrowLeft size={17} />
          {t('返回名簿')}
        </Link>
        <h1>{t('3D 模型预览')}</h1>
      </div>
      {character && room && fitted && outfit && selected ? (
        <div className="model-studio">
          <ModelStage
            {...{ character, outfit, expression, playing, quality, view, setView, reset }}
            onModelSize={setPhysical}
            motion={selected}
            take={selection.take}
            standby={!motion && !reaction}
            still={motion?.kind === 'pose'}
            additiveBase={selected.endsWith('-add_in') ? standby : undefined}
            onInteract={room.reactions.length ? interact : undefined}
            reaction={reaction}
            height={height}
            onEnd={
              selection.interactive && reaction && standby
                ? () => setSelection((current) =>
                    current === selection ? { ...current, motion: '', interactive: false } : current
                  )
                : undefined
            }
            prop={motion?.prop}
          />
          <div className="model-panel">
            <div className="model-idol">
              <button
                type="button"
                aria-label={t('上一位角色')}
                disabled={models.length === 1}
                onClick={() => choose(models[(index + models.length - 1) % models.length].character.id)}
              >
                <ChevronLeft size={19} />
              </button>
              <ModelPicker models={models} current={model} onSelect={(next) => choose(next.character.id)} />
              <button
                type="button"
                aria-label={t('下一位角色')}
                disabled={models.length === 1}
                onClick={() => choose(models[(index + 1) % models.length].character.id)}
              >
                <ChevronRight size={19} />
              </button>
            </div>
            <div className="model-fields">
              <WardrobeFields
                key={id}
                prefix="model"
                model={model}
                room={room}
                fitted={fitted}
                onChange={(next) => {
                  setChoice(next.selected);
                  setAction('');
                }}
              />
              <FittingSelect
                key={id + '-action-' + menu.locale}
                id="model-action"
                searchable
                label={t('动作')}
                symbol={PersonStanding}
                value={reaction?.motion ?? motion?.name ?? ''}
                items={[
                  ...(standby ? [{ value: '', label: t('待机') }] : []),
                  ...room.reactions.map((r, i) => ({
                    value: r.motion,
                    label: t('换装互动') + ' ' + (i + 1),
                  })),
                  ...menu.actions,
                ]}
                onChange={(name) => {
                  setAction(name);
                  setPlaying(true);
                }}
              >
                <button
                  type="button"
                  className="model-playback"
                  disabled={!canPlay}
                  onClick={() => setPlaying((value) => !value)}
                  title={canPlay && playing ? t('暂停') : t('播放')}
                  aria-label={canPlay && playing ? t('暂停') : t('播放')}
                >
                  {canPlay && playing ? (
                    <Pause size={16} fill="currentColor" />
                  ) : (
                    <Play size={16} fill="currentColor" />
                  )}
                </button>
              </FittingSelect>
              <FittingSelect
                key={id + '-expression-' + menu.locale}
                id="model-expression"
                searchable
                label={t('表情')}
                symbol={Smile}
                value={expression || ''}
                items={[{ value: '', label: t('跟随动作') }, ...menu.faces]}
                onChange={setFace}
              />
              <FittingSelect
                id="model-resolution"
                label={t('渲染精度')}
                symbol={Monitor}
                value={String(quality.resolution)}
                items={modelResolutions.map((value) => {
                  const size = modelOutput(physical, value);
                  return {
                    value: String(value),
                    label: (value === 'auto' ? t('自动') + ' · ' : '') + size.width + ' × ' + size.height,
                  };
                })}
                onChange={(selected) =>
                  updateQuality({
                    ...quality,
                    resolution: modelResolutions.find((value) => String(value) === selected)!,
                  })
                }
              />
              <FittingSelect
                id="model-aa"
                label={t('抗锯齿')}
                symbol={Layers}
                value={quality.aa}
                items={[
                  { value: 'off', label: t('不启用') },
                  { value: 'fxaa', label: 'FXAA' },
                  { value: 'ssaa', label: '4× SSAA' },
                  { value: 'ssaa-fxaa', label: '4× SSAA + FXAA' },
                ]}
                onChange={(aa) => updateQuality({ ...quality, aa: aa as ModelQuality['aa'] })}
              />
            </div>
            <div className="model-camera">
              <div className="model-camera-title">
                <h2>{t('镜头')}</h2>
                <button type="button" onClick={reset}>
                  <RotateCcw size={15} />
                  {t('重置镜头')}
                </button>
              </div>
              <div className="model-shots">
                {shots.map((shot) => (
                  <button
                    type="button"
                    key={shot}
                    aria-pressed={view.shot === shot}
                    onClick={() => setView(framing(shot, height, view.yaw))}
                  >
                    {t(shot)}
                  </button>
                ))}
              </div>
              {axes.map(([axis, label]) => (
                <label key={axis}>
                  {t(label)}
                  <input
                    type="range"
                    min={limits[axis][0]}
                    max={limits[axis][1]}
                    value={Math.round(view[axis])}
                    aria-label={t(label)}
                    onChange={(e) => setView({ ...view, [axis]: e.target.valueAsNumber })}
                  />
                  <span>
                    {Math.round(view[axis])}
                    {axis === 'focal' ? ' mm' : '°'}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="model-empty" role="status">
          {library ? (
            <>
              {t('资料暂时无法加载，请稍后重试。')}
              <button type="button" onClick={() => setAttempt((i) => i + 1)}>
                {t('重试')}
              </button>
            </>
          ) : (
            <PageLoading />
          )}
        </div>
      )}
    </div>
  );
}
