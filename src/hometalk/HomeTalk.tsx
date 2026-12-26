import PageLoading from '../motion/PageLoading';
import SearchField from '../shared/SearchField';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ChevronLeft, ChevronRight, FileDown, List, MonitorPlay, Play, Pause, RotateCcw } from 'lucide-react';
import { t } from '../i18n';
import PanelNavigation from '../layout/PanelNavigation';
import { useMobileHeaderScroll } from '../layout/useMobileHeaderScroll';
import type { Catalog } from '../shared/idoly-types';
import { resolveManagerName } from '../shared/manager';
import { chibiAvatarUrl, resourceUrl } from '../shared/resource-snapshot';
import Stage from '../replay/Stage';
import { LoadingIcon } from '../replay/GameLoading';
import { prepareTalk, homeActor, room, talkVoice, type PreparedTalk } from './preload';
import { linePlayback } from './voice';
import { homePlayer, talkAction } from '../replay/home-motion';
import { SubtitleSelector } from '../replay/Subtitles';
import { useSubtitles } from '../replay/useSubtitles';
import { useQuality } from '../replay/useQuality';
import { read } from '../replay/runtime';
import FittingSelect from '../roster/FittingSelect';
import TalkCaption from './TalkCaption';
import TalkEditor from './TalkEditor';
import TalkSettings from './TalkSettings';
import { talkCamera, type HomeCamera } from './camera';
import type { Changes, Talk } from './translations';
import './hometalk.css';

function restore(talk: Talk): Changes {
  try {
    const saved: Changes = JSON.parse(localStorage.getItem('hometalk.v1.' + talk.id) || '{}');
    return Object.fromEntries(
      talk.lines
        .filter((l) => saved[l.id]?.text === l.text && typeof saved[l.id].zh === 'string')
        .map((l) => [l.id, saved[l.id]])
    );
  } catch {
    return {};
  }
}

export default function HomeTalk({ characters, filterImages }: Pick<Catalog, 'characters' | 'filterImages'>) {
  const [all, setAll] = useState<Talk[]>([]);
  const [track, setTrack] = useState<HomeCamera>();
  const [motions, setMotions] = useState<string[]>([]);
  const [error, setError] = useState(false);
  const [talk, setTalk] = useState<Talk>();
  const [changes, update] = useState<Changes>({});
  const [query, setQuery] = useState('');
  const [panel, setPanel] = useState<'talks' | 'preview' | 'edit'>('talks');
  const [subtitles, setSubtitles] = useSubtitles();
  const [quality, updateQuality] = useQuality('idoly.hometalk.quality.v1');
  const [physical, setPhysical] = useState({ width: 0, height: 0 });
  const [index, select] = useState(0);
  const [playing, play] = useState(false);
  const [paused, setPaused] = useState(false);
  const [auto, setAuto] = useState(false);
  const [ready, setReady] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [take, setTake] = useState(0);
  const [status, setStatus] = useState('');
  const [prepared, setPrepared] = useState<PreparedTalk>();
  const preparation = useRef<AbortController>();
  const [session, setSession] = useState(0);
  const [transition, setTransition] = useState<'cover' | 'wait' | 'reveal'>();
  const swap = useRef<number>();
  useEffect(() => () => {
    window.clearTimeout(swap.current);
    preparation.current?.abort();
  }, []);
  useEffect(() => {
    if (transition === 'wait' && (ready || index === 0)) setTransition('reveal');
    if (transition !== 'reveal') return;
    const id = window.setTimeout(() => setTransition(undefined), 500);
    return () => window.clearTimeout(id);
  }, [transition, ready, index]);
  const scene = useMemo(() => ({ key: String(session), advance: homePlayer(), elapsed: 0 }), [session]);
  const speakers = useMemo(() => {
    const ids = new Set(all.map((x) => x.actor));
    return characters.filter((c) => ids.has(c.id));
  }, [characters, all]);
  const actor = talk?.actor;
  const speaker = speakers.find((c) => c.id === actor);
  const { workspace } = useMobileHeaderScroll(Boolean(talk && speaker && track));
  const line = talk?.lines[index];
  const voiceUrl = talkVoice(line);
  const audio = useMemo(() => {
    if (prepared && voiceUrl && !line?.manager) return linePlayback(prepared.audio, voiceUrl);
  }, [prepared, voiceUrl, line]);
  const list = useMemo(() => {
    const term = query.trim().toLowerCase();
    return all.filter(
      (x) =>
        x.actor === actor &&
        (!term ||
          [x.title, x.zhTitle, x.id, ...x.lines.flatMap((l) => [l.text, resolveManagerName(l.text), l.zh])]
            .join('\n')
            .toLowerCase()
            .includes(term))
    );
  }, [all, actor, query]);
  const conversations = useRef<HTMLDivElement>(null);
  const previousList = useRef({ actor, list });
  useLayoutEffect(() => {
    const previous = previousList.current;
    previousList.current = { actor, list };
    const menu = conversations.current;
    if (!menu || !previous.actor || previous.actor === actor) return;

    // Many actors share the first dozen titles. Keep them still when the
    // conversation IDs change, and fade the new entries together in place.
    const scrolled = menu.scrollTop !== 0;
    menu.scrollTop = 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const height = menu.clientHeight;
    const changed: Element[] = [];
    for (const [index, item] of list.entries()) {
      const before = previous.list[index];
      if (!scrolled && before?.title === item.title && before.zhTitle === item.zhTitle) continue;
      const row = menu.children[index];
      if (!(row instanceof HTMLElement) || row.offsetTop >= height) break;
      changed.push(row);
    }
    const fades = changed.map(row => row.animate({ opacity: [.38, 1] }, {
      duration: 480, easing: 'cubic-bezier(.3,.17,.28,1)',
    }));
    return () => fades.forEach(fade => fade.cancel());
  }, [actor, list]);

  useEffect(() => {
    let active = true;
    Promise.all([
      read<Talk[]>('talks.json'),
      read<string[]>('motions.json'),
      read<HomeCamera>('home-camera.json'),
    ])
      .then(([data, names, camera]) => {
        if (!active) return;
        const available = data.filter(x => x.lines.length && characters.some(c => c.id === x.actor));
        const first = available.find((x) => x.actor === 'ktn') || available[0];
        if (!first) return setError(true);
        setMotions(names);
        setTrack(camera);
        setAll(available);
        setTalk(first);
        update(restore(first));
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [characters]);

  // Selecting a conversation cancels even a pending entrance. Only a playback
  // command should mount the stage and request the voice.
  function chooseTalk(next: Talk) {
    audio?.pause();
    window.clearTimeout(swap.current);
    setTransition(undefined);
    if (next !== talk) {
      setTalk(next);
      update(restore(next));
    }
    resetPlayback(false);
  }
  function transitionTo(start: boolean) {
    audio?.pause();
    window.clearTimeout(swap.current);
    setPaused(true);
    play(false);
    if (start && talk && speaker && !prepared && !preparation.current) {
      setStatus('');
      const controller = new AbortController();
      preparation.current = controller;
      const label = speaker.originalName || speaker.name;
      void prepareTalk(talk, motions, changes, label, speaker.translatedName || label, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setPrepared(result);
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          console.warn('HomeTalk preparation failed', error);
          window.clearTimeout(swap.current);
          resetPlayback(false);
          setTransition(undefined);
          setStatus(t('资料暂时无法加载，请稍后重试。'));
        });
    }
    if (transition === 'wait' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      resetPlayback(start);
      setTransition('wait');
      return;
    }
    setTransition('cover');
    swap.current = window.setTimeout(() => {
      resetPlayback(start);
      setTransition('wait');
    }, 500);
  }
  function resetPlayback(start: boolean) {
    setStatus('');
    setReady(false);
    setArrived(false);
    setPaused(false);
    // Row zero is the manager's home-screen call. The memory begins with the arrival.
    select(start ? 1 : 0);
    play(start);
    if (start) setSession((value) => value + 1);
    else {
      preparation.current?.abort();
      preparation.current = undefined;
      setPrepared(undefined);
    }
  }
  function jump(i: number) {
    if (!talk || !talk.lines[i]) return;
    if (i <= 1) return transitionTo(i === 1);
    audio?.pause();
    if (i === index) {
      audio?.rewind();
      setTake((n) => n + 1);
    }
    select(i);
    setPaused(false);
    play(!talk.lines[i].manager);
    setStatus('');
  }
  useEffect(() => {
    if (!audio || !talk || !playing || !ready || !arrived) return;
    audio.play(() => {
      if (auto && talk.lines[index + 1]) {
        select(index + 1);
        play(!talk.lines[index + 1].manager);
      } else play(false);
    });
    return audio.pause;
  }, [audio, playing, index, auto, talk, ready, arrived, take]);

  if (error) return <p role="alert">{t('无法读取对话资料')}</p>;
  if (!talk || !line || !actor || !speaker || !track) return <PageLoading />;
  const name = speaker.originalName || speaker.name;
  const color = parseInt(speaker.color.replace('#', ''), 16);
  const brightness = ((color >> 16) * 0.299 + ((color >> 8) & 255) * 0.587 + (color & 255) * 0.114) / 255;
  const translation = changes[line.id]?.zh || '';
  const displayName = subtitles !== 'original' && translation.trim() ? speaker.translatedName || name : name;
  const action = talkAction(motions, actor, talk.lines, index);
  const started = index > 0;
  const next = () => (index + 1 < talk.lines.length ? jump(index + 1) : transitionTo(false));
  return (
    <div
      ref={workspace}
      className="ht"
      data-panel={panel}
      style={
        {
          ...prepared?.styles,
          '--actor-color': speaker.color,
          '--actor-ink': brightness > 0.78 ? '#333' : '#fff',
        } as CSSProperties
      }
    >
      <PanelNavigation
        label="HomeTalk"
        value={panel}
        onChange={setPanel}
        items={[
          ['talks', List, t('对话列表')],
          ['preview', MonitorPlay, t('预览')],
          ['edit', FileDown, t('编辑')],
        ]}
      />
      <aside>
        <FittingSelect
          id="ht-actor"
          label={t('角色')}
          compact
          value={actor}
          items={speakers.map((c) => ({
            value: c.id,
            label: c.originalName || c.name,
            avatar: chibiAvatarUrl(c.id, filterImages),
          }))}
          onChange={(id) => {
            if (id === actor) return;
            setQuery('');
            chooseTalk(all.find((x) => x.actor === id)!);
            setPanel('talks');
          }}
        />
        <SearchField label={t('搜索对话')} placeholder={t('搜索对话')} clearLabel={t('清空搜索')}
          value={query} onChange={setQuery} />
        <div className="ht-list" ref={conversations}>
          {list.map((x) => (
            <button
              key={x.id}
              aria-pressed={x.id === talk.id}
              onClick={() => {
                chooseTalk(x);
                setPanel('preview');
              }}
            >
              <strong>{x.zhTitle || x.title}</strong>
              {x.zhTitle && x.zhTitle !== x.title && <small lang="ja">{x.title}</small>}
            </button>
          ))}
          {!list.length && <p role="status">{t('没有匹配的台词')}</p>}
        </div>
      </aside>
      <section className="ht-preview">
        <div className="ht-screen" data-transition={transition}>
          {!started ? (
            <div className="ht-cover" key={actor}>
              <img src={resourceUrl('/images/characters/portraits/' + actor + '-casual.png')} alt="" />
              <strong lang="ja">{name}</strong>
            </div>
          ) : prepared && (
            <Stage
              episode={prepared.stage}
              format="home"
              modelKey={scene.key}
              onReady={setReady}
              onAdvance={arrived && ready && !line.manager ? next : undefined}
              onStep={(dir) => {
                if (dir > 0) next();
                else if (index > 1) jump(index - 1);
              }}
              onModelSize={setPhysical}
              animate={(frame, clip, dt) => {
                const running = ready && !paused;
                if (running && scene.elapsed < 3) {
                  scene.elapsed += dt;
                  if (!arrived && scene.elapsed >= 1.25) setArrived(true);
                }
                const result = scene.advance(frame, clip, dt, {
                  key: scene.key + '/' + action.source + '/' + take,
                  running,
                  settled: action.source !== index,
                  arrival: action.arrival,
                  voiceTime:
                    line.voice && playing && action.source === index ? audio?.position() : undefined,
                });
                if (voiceUrl && arrived && (playing || paused)) {
                  result.actors[0].voice = { url: voiceUrl, offset: audio?.position() ?? 0 };
                }
                return { ...result, ...talkCamera(track, actor, scene.elapsed) };
              }}
              frame={{
                audioClock: true,
                modelQuality: quality,
                partial: action.partial,
                fade: 0,
                background: room,
                actors: [
                  {
                    ...homeActor(actor),
                    motion: action.motion,
                    expression: action.expression,
                  },
                ],
              }}
            >
              {arrived && (
                <TalkCaption
                  key={line.manager ? 'choice' : 'speech'}
                  portrait={prepared.portrait}
                  name={displayName}
                  line={line}
                  translation={translation}
                  mode={subtitles}
                  next={next}
                  waiting={!ready}
                />
              )}
            </Stage>
          )}
          {transition && (
            <div className="ht-transition" data-phase={transition}>
              {transition === 'wait' && <LoadingIcon />}
            </div>
          )}
        </div>
        <div className="ht-buttons">
          <div className="ht-transport">
            <button disabled={!started || !!transition} aria-label={t('从头播放')} onClick={() => transitionTo(true)}>
              <RotateCcw />
            </button>
            <button disabled={!started || !ready} aria-label={t('上一句')} onClick={() => jump(index - 1)}>
              <ChevronLeft />
            </button>
            <button
              disabled={transition === 'cover' || (started && (line.manager || !ready))}
              aria-label={t(playing ? '暂停' : '播放')}
              title={!started ? t('播放预览') : undefined}
              onClick={() => {
                if (!started) transitionTo(true);
                else if (!playing && !paused) jump(index);
                else {
                  setPaused(playing);
                  play(!playing);
                }
              }}
            >
              {playing ? <Pause /> : <Play />}
            </button>
            <button
              disabled={!arrived || !ready || line.manager || index + 1 === talk.lines.length}
              aria-label={t('下一句')}
              onClick={next}
            >
              <ChevronRight />
            </button>
            <button aria-pressed={auto} onClick={() => setAuto(!auto)}>
              AUTO
            </button>
          </div>
          <div className="ht-options">
            <SubtitleSelector mode={subtitles} set={setSubtitles} />
            <TalkSettings quality={quality} update={updateQuality} physical={physical} />
          </div>
          {status && <small role="status">{status}</small>}
        </div>
      </section>
      <TalkEditor key={talk.id} talk={talk} name={name} index={index} changes={changes} update={update} />
    </div>
  );
}
