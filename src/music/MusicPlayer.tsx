import SearchField from '../shared/SearchField';
import { t, useLocale } from '../i18n';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Disc3, Headphones, ListMusic, Loader2, Maximize2, Music2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react';
import './music-player.css';
import { resourceJson } from '../shared/resource-snapshot';
import { usePickerDialog } from '../motion/usePickerDialog';
import MusicOrb from './MusicOrb';
import { morphPlayer, finishMorph } from './player-morph';

type Track = { id: string; title: string; originalTitle?: string; artist: string; originalArtist?: string; translatedTitle?: string; translatedArtist?: string; audio: string; cover: string; version: string };
type Mode = 'repeat' | 'single' | 'shuffle';
const modeLabels = { repeat: '列表循环', single: '单曲循环', shuffle: '随机播放' };
const clock = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;

const titleOf = (track: Track) => track.originalTitle || track.title;
const artistOf = (track: Track) => track.originalArtist || track.artist;

const MusicLibrary = memo(function MusicLibrary({ tracks, currentId, query, onQueryChange, onChoose }: {
  tracks: Track[]; currentId?: string; query: string; onQueryChange: (query: string) => void; onChoose: (index: number) => void;
}) {
  useLocale();
  const queue = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase();
    return tracks.map((track, index) => ({ track, index })).filter(({ track }) =>
      [track.title, track.originalTitle, track.translatedTitle, track.artist, track.originalArtist, track.translatedArtist].filter(Boolean).join(' ').toLowerCase().includes(search));
  }, [tracks,query]);
  useEffect(() => {
    const root = queue.current;
    if (!root) return;
    // Native lazy loading can fetch the entire queue when the scaled dialog
    // reopens. Observe the scrollport instead, with a few rows of headroom.
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        const image = target.querySelector<HTMLImageElement>('img[data-cover]:not([src])');
        if (image?.dataset.cover) image.src = image.dataset.cover;
        observer.unobserve(target);
      }
    }, { root, rootMargin: '180px 0px' });
    for (const row of root.querySelectorAll('.music-queue-item')) observer.observe(row);
    return () => observer.disconnect();
  }, [filtered]);
  return <section className="music-library" aria-label={t('音乐曲库')}><div className="music-library-heading"><h3><ListMusic size={18}/>{t('曲目列表')}</h3><span>{t('{count} 首', { count: tracks.length })}</span></div><SearchField className="music-search" label={t('搜索音乐')} placeholder={t('搜索歌曲或演唱者')} clearLabel={t('清空搜索')} value={query} onChange={onQueryChange} />
    <div className="music-queue" ref={queue}>
      {filtered.map(({ track: item, index }) => (
        <button key={item.id} className={`music-queue-item ${currentId === item.id ? 'is-current' : ''}`}
          aria-label={t('播放 {title} · {artist}', { title: titleOf(item), artist: artistOf(item) })}
          aria-pressed={currentId === item.id} onClick={() => onChoose(index)}>
          <img key={item.cover} data-cover={item.cover} alt="" decoding="async" />
          <span><strong>{titleOf(item)}</strong><small>{artistOf(item)}</small></span>
          {currentId === item.id ? <span className="music-queue-dot" /> : <Play size={14} />}
        </button>
      ))}
      {!filtered.length && <p role="status" className="music-no-results">
        {t(tracks.length ? '没有找到这首歌' : '曲库正在准备中')}
      </p>}
    </div>
    <div className="music-library-note"><Disc3 size={15}/><span>IDOLY PRIDE · GAME SOUNDTRACK</span></div>
  </section>;
});

export default function MusicPlayer({ menuOpen }: { menuOpen: boolean }) {
  const playerRef = useCallback((element: HTMLDivElement | null) => {
    if (element) element.inert = menuOpen;
  }, [menuOpen]);
  useLocale();
  const audio = useRef<HTMLAudioElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const orbButton = useRef<HTMLButtonElement>(null);
  const dock = useRef<HTMLElement>(null);
  const dockFocus = useRef<'orb' | 'dock' | null>(null);
  const wantsPlay = useRef(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const { dialogProps, show, close } = usePickerDialog(() => {
    dockFocus.current = 'dock';
    setExpanded(false);
  }, dialog => morphPlayer(dialog, dock.current, false));
  const [dockCollapsed, setDockCollapsed] = useState(true);
  const dockHidden = dockCollapsed || expanded;
  const dockTabIndex = dockHidden ? -1 : undefined;
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [catalogState, setCatalogState] = useState<'loading' | 'retrying' | 'ready' | 'missing' | 'error'>('loading');
  const catalogError = catalogState === 'error';
  const [retry, setRetry] = useState(0);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(.65);
  const [muted, setMuted] = useState(false);
  const [mode, setMode] = useState<Mode>('repeat');
  const [query, setQuery] = useState('');
  const track = tracks[index];

  useEffect(() => {
    const controller = new AbortController();
    setCatalogState(retry ? 'retrying' : 'loading');
    const request = import.meta.env.DEV
      ? fetch('/api/local-music/catalog', { signal: controller.signal }).then(async res => {
          if (!res.ok) throw Error('catalog');
          return res.json();
        })
      : resourceJson<{tracks: Track[]}>('/data/music.json', { signal: controller.signal });
    request.then(data => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.tracks)) throw Error('catalog');
      setTracks(data.tracks);
      setCatalogState(data.tracks.length ? 'ready' : 'missing');
      if (!data.tracks.length) setExpanded(false);
    }).catch(err => {
      if (controller.signal.aborted) return;
      const missing = !import.meta.env.DEV && err instanceof Error && err.message === 'HTTP 404';
      setCatalogState(missing ? 'missing' : 'error');
      if (missing) setExpanded(false);
    });
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    const player = audio.current;
    if (!player || !track) return;
    let active = true;
    player.src = track.audio;
    setPosition(0); setDuration(0); setError(''); setPlaying(false);
    setLoading(wantsPlay.current);
    if (wantsPlay.current) void player.play().catch(err => {
      if (active && err.name !== 'AbortError') { wantsPlay.current = false; setLoading(false); setError('播放未成功，点击重试'); }
    });
    return () => { active = false; player.pause(); };
  }, [track]);

  useEffect(() => {
    if (audio.current) { audio.current.volume = volume; audio.current.muted = muted; }
  }, [volume, muted, tracks]);

  useEffect(() => {
    // Audible dialogue takes priority; muted card animations keep the music playing.
    const pauseForMedia = (event: Event) => {
      if (event.target instanceof HTMLMediaElement && event.target !== audio.current && !event.target.muted && event.target.volume > 0) {
        wantsPlay.current = false; audio.current?.pause(); setLoading(false);
      }
    };
    document.addEventListener('play', pauseForMedia, true);
    return () => document.removeEventListener('play', pauseForMedia, true);
  }, []);

  useLayoutEffect(() => {
    if (!expanded) return;
    finishMorph(dock.current);
    // When the address bar shrinks near the bottom of a page, the browser
    // otherwise clamps scrollY and shifts the content behind the glass.
    const page = document.body.style;
    const { scrollY, innerWidth, innerHeight } = window;
    const keepPosition = () => {
      // WebKit can clamp the offset before recomputing viewport units.
      if (window.innerWidth === innerWidth && window.innerHeight > innerHeight && window.scrollY < scrollY)
        window.scrollTo({ top: scrollY, behavior: 'instant' });
    };
    if (scrollY > 0) {
      page.setProperty('--music-page-offset', scrollY + 'px');
      window.addEventListener('resize', keepPosition);
    }
    show();
    morphPlayer(dialogProps.ref.current, dock.current, true);
    return () => {
      window.removeEventListener('resize', keepPosition);
      page.removeProperty('--music-page-offset');
    };
  }, [expanded, show, dialogProps.ref]);

  useLayoutEffect(() => {
    // Move focus only after an explicit toggle; never focus the player on load.
    if (dockFocus.current === 'orb') orbButton.current?.focus({ preventScroll: true });
    if (dockFocus.current === 'dock') expandButton.current?.focus({ preventScroll: true });
    dockFocus.current = null;
  }, [dockCollapsed, expanded]);

  const start = useCallback(() => {
    const player = audio.current;
    if (!player || !track) return;
    wantsPlay.current = true; setError(''); setLoading(true);
    if (player.error) player.load();
    void player.play().catch(err => {
      if (wantsPlay.current && err.name !== 'AbortError') { wantsPlay.current = false; setLoading(false); setError('播放未成功，点击重试'); }
    });
  }, [track]);
  const toggle = () => {
    if (wantsPlay.current || playing) { wantsPlay.current = false; audio.current?.pause(); setLoading(false); }
    else start();
  };
  const choose = useCallback((next: number) => {
    if (next === index) { if (audio.current) audio.current.currentTime = 0; start(); }
    else { wantsPlay.current = true; setIndex(next); }
  }, [index,start]);
  const next = () => {
    const step = mode === 'shuffle' && tracks.length > 1 ? 1 + Math.floor(Math.random() * (tracks.length - 1)) : 1;
    choose((index + step) % tracks.length);
  };
  const toggleDock = (collapsed: boolean) => {
    morphPlayer(dock.current, orbButton.current, !collapsed);
    dockFocus.current = collapsed ? 'orb' : 'dock';
    setDockCollapsed(collapsed);
  };
  const playbackIcon = loading ? <Loader2 className="music-spinner" size={22}/> : playing ? <Pause size={22} fill="currentColor"/> : <Play className="music-play-triangle" size={22} fill="currentColor"/>;
  const modeIcon = mode === 'single' ? <Repeat1 size={19}/> : mode === 'shuffle' ? <Shuffle size={19}/> : <Repeat size={19}/>;

  // Old snapshots remain usable while the Docker prepares the first music release.
  if (!import.meta.env.DEV && !tracks.length && (catalogState === 'loading' || catalogState === 'missing')) return null;
  return <div ref={playerRef} className="music-player" data-panel={expanded ? 'open' : 'closed'} data-dock={dockCollapsed ? 'collapsed' : 'open'}>
    <audio ref={audio} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onPlaying={() => setLoading(false)} onWaiting={() => { if (wantsPlay.current) setLoading(true); }}
      onTimeUpdate={event => setPosition(event.currentTarget.currentTime)}
      onDurationChange={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
      onEnded={() => { if (mode === 'single') choose(index); else next(); }}
      onError={() => { wantsPlay.current = false; setPlaying(false); setLoading(false); setError('音乐载入失败，点击播放重试'); }}/>
    <MusicOrb buttonRef={orbButton} collapsed={dockCollapsed} expanded={expanded} playing={playing}
      label={loading ? t('展开音乐播放器，音乐正在加载') : playing && track ? t('展开音乐播放器，正在播放 {title}', { title: titleOf(track) }) : t('展开音乐播放器')} onOpen={() => toggleDock(false)}>
      {loading ? <Loader2 className="music-spinner" size={20}/> : playing ? <span className="music-equalizer"><i/><i/><i/><i/></span> : <Music2 size={20}/>}
    </MusicOrb>
    <aside ref={dock} id="music-mini-dock" className={`music-dock ${playing ? 'is-playing' : ''}`} aria-label={t('迷你音乐播放器')} aria-hidden={dockHidden}
      onKeyDown={event => { if (event.key === 'Escape' && !expanded) { event.preventDefault(); event.stopPropagation(); toggleDock(true); } }}>
      <div className="music-window"><div className="music-dock-body">
        <button ref={expandButton} className="music-dock-track" tabIndex={dockTabIndex} aria-label={t('展开音乐播放器')} aria-expanded={expanded} aria-haspopup="dialog" onClick={() => setExpanded(true)}>
          <span className="music-dock-cover">{track ? <img src={track.cover} alt=""/> : <Music2 size={24}/>}</span>
          <span className="music-dock-label"><strong>{track ? titleOf(track) : 'HOSHIMI MUSIC'}</strong><small>{error ? t(error) : loading ? t('正在准备音乐…') : track ? artistOf(track) : t(catalogError ? '曲库载入失败' : '正在载入曲库…')}</small></span>
        </button>
        <span className="music-equalizer" aria-hidden="true"><i/><i/><i/><i/></span>
        <button className="music-play music-dock-play" tabIndex={dockTabIndex} disabled={!track} aria-label={t(playing || loading ? '暂停音乐' : '播放音乐')} onClick={toggle}>{playbackIcon}</button>
        <button className="music-icon music-dock-next" tabIndex={dockTabIndex} disabled={!track} aria-label={t('下一首')} onClick={next}><SkipForward size={19}/></button>
        <button className="music-icon" tabIndex={dockTabIndex} aria-label={t('展开音乐面板')} onClick={() => setExpanded(true)}><Maximize2 size={17}/></button>
        <button className="music-icon music-dock-collapse" tabIndex={dockTabIndex} aria-label={t('收起音乐播放器')} onClick={() => toggleDock(true)}><ChevronRight size={20}/></button>
        <div className="music-dock-progress" aria-hidden="true"><i style={{width: `${duration ? position / duration * 100 : 0}%`}}/></div>
      </div></div>
    </aside>
    <dialog {...dialogProps} className="music-dialog" aria-labelledby="music-heading">
      {expanded && <>
        <div className="music-morph-shadow" aria-hidden="true" />
        <div className="music-window">
          <div className="music-stage">
            <div className="music-morph-fill" aria-hidden="true" />
            <div className="music-surface">
              <header className="music-header"><span className="music-brand"><Headphones size={20}/><span id="music-heading">HOSHIMI MUSIC</span></span><button className="music-icon" aria-label={t('收起音乐播放器')} onClick={close}><ChevronDown size={24}/></button></header>
              <div className="music-layout">
                <section className="music-now" aria-label={t('正在播放')}>
                  <div className="music-artwork">{track ? <img src={track.cover} alt={t('{title} · 游戏歌曲封面', { title: titleOf(track) })}/> : <Disc3 size={100}/>}<span className="music-version">{t(track?.version || '游戏音乐')}</span></div>
                  <div className="music-controls">
                    <div className="music-track-heading"><p>{t('NOW PLAYING')}</p><h2>{track ? titleOf(track) : 'HOSHIMI MUSIC'}</h2><span>{track ? artistOf(track) : 'IDOLY PRIDE'}</span></div>
                    <div className="music-timeline"><input type="range" aria-label={t('音乐播放进度')} min={0} max={duration || 1} step={.1} disabled={!duration} value={Math.min(position, duration || 0)} style={{'--fill': `${duration ? position / duration * 100 : 0}%`} as React.CSSProperties} onChange={event => { const time=Number(event.target.value);if(audio.current)audio.current.currentTime=time;setPosition(time); }}/><div><span>{clock(position)}</span><span>{clock(duration)}</span></div></div>
                    <div className="music-transport">
                      <button className="music-icon music-mode" aria-label={t('{mode}，点击切换', { mode: t(modeLabels[mode]) })} onClick={() => setMode(mode === 'repeat' ? 'single' : mode === 'single' ? 'shuffle' : 'repeat')}>{modeIcon}</button>
                      <button className="music-icon" disabled={!track} aria-label={t('上一首')} onClick={() => { if(position>3&&audio.current){audio.current.currentTime=0;setPosition(0)}else choose((index-1+tracks.length)%tracks.length); }}><SkipBack size={23} fill="currentColor"/></button>
                      <button className="music-play music-main-play" disabled={!track} aria-label={t(playing || loading ? '暂停音乐' : '播放音乐')} onClick={toggle}>{playbackIcon}</button>
                      <button className="music-icon" disabled={!track} aria-label={t('下一首')} onClick={next}><SkipForward size={23} fill="currentColor"/></button>
                      <span className={`music-playing-dot ${playing ? 'active' : ''}`} role="img" aria-label={t(playing ? '正在播放' : '已暂停')}><i/><i/><i/></span>
                    </div>
                    <div className="music-volume"><button className="music-icon" aria-label={t(muted ? '取消静音' : '静音')} onClick={() => setMuted(!muted)}>{muted || volume===0 ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button><input type="range" min={0} max={1} step={.01} value={muted?0:volume} aria-label={t('音乐音量')} onChange={event => {setVolume(Number(event.target.value));setMuted(false)}}/><span>{Math.round((muted?0:volume)*100)}%</span></div>
                    <p className="music-status" role="status">{t(error || (loading ? '首次播放正在准备资源，请稍候…' : catalogError ? '曲库暂时无法载入' : catalogState === 'retrying' ? '正在载入曲库…' : ''))}{(catalogError || catalogState === 'retrying')&&<button disabled={catalogState === 'retrying'} onClick={()=>setRetry(retry+1)}>{t('重试')}</button>}</p>
                  </div>
                </section>
                <MusicLibrary tracks={tracks} currentId={track?.id} query={query} onQueryChange={setQuery} onChoose={choose}/>
              </div>
            </div>
          </div>
        </div>
      </>}
    </dialog>
  </div>;
}
