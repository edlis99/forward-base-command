import React from 'react';
import { useState } from 'react';
import { Flag, Keyboard, LocateFixed, LogOut, Pause, Play, Radio, Volume2, VolumeX, X } from 'lucide-react';
import { attackIndex } from '../game/raas';
import { toggleMute, toggleVoices, useMuted, useVoices } from '../scene3d/audioPreference';
import { GameState, UnitType, Stance, FormationType, DebugFlags } from '../game/types';
import { SelectedForcePanel } from './SelectedForcePanel';
import { Position } from '../game/types';
import { factionFor } from '../game/factions';
import { DEFENCE_DURATION } from '../game/missions/defence';
import { battleStats } from '../scene3d/battleFrame';
import { DefencePanel } from './DefencePanel';

interface Props {
  gameState: GameState;
  onChange: () => void;
  onFocus: (pos: Position) => void;
  following: boolean;
  onFollow: () => void;
  inspecting: boolean;
  onInspect: () => void;
  onSpawn: (type: UnitType) => void;
  onStance: (s: Stance) => void;
  onHold: () => void;
  onTogglePause: () => void;
  onExit: () => void;
  onDig: () => void;
  onUnload: () => void;
  onFormation: (f: FormationType | null) => void;
  onToggleDebug: (layer: keyof DebugFlags) => void;
  onSetTimeScale: (s: number) => void;
}

const panel = 'border border-[#476068a0] bg-[#0b181eef] shadow-md rounded-sm';
const control = 'inline-flex items-center gap-1.5 justify-center rounded-sm h-7 px-2 hover:bg-white/15 aria-pressed:bg-[#325261]';
const layers: [keyof DebugFlags, string][] = [
  ['showCover', 'Cover'], ['showConcealment', 'Concealment'], ['showTactical', 'Tactical'], ['showMovement', 'Squads'],
];
const shortcuts = [
  ['WASD · Q / E · Wheel', 'Pan, rotate, zoom'], ['Home · Z', 'Focus troops, follow selection'],
  ['V · Q / E', 'Inspect unit, orbit · V again to return'],
  ['[ / ]', 'Lower or raise camera angle'],
  ['Click / drag · Shift', 'Select, add or remove'], ['Ctrl+A · Esc', 'All forces, clear'],
  ['Right click / drag', 'Move, attack, occupy or face'], ['Shift / Ctrl + RMB', 'Queue or attack-move'],
  ['H · C · T · Shift+T', 'Hold, cover, dig, trench line'], ['U', 'Board or unload an APC'],
  ['F · X · G · Y', 'Hold fire, tight, defend, aggressive'], ['5 / 6 / 7 / 0', 'Line, wedge, column, auto'],
  ['Space · 1 / 2 / 3 / 4', 'Pause, speed ¼× to 2×'], ['M', 'Toggle sound'],
];
const colors = { player: '#87d7fa', enemy: '#ff9b80', neutral: '#f5cb79' };
const clock = (s: number) => [Math.floor(Math.max(0, s) / 60), Math.floor(Math.max(0, s) % 60)]
  .map(n => String(n).padStart(2, '0')).join(':');

function Objectives({ state, onFocus }: { state: GameState; onFocus: Props['onFocus'] }) {
  const match = state.raas;
  const target = match?.objectives[attackIndex(match.objectives, 'player')];
  const points = state.capturePoints;
  const secondary = match ? [] : state.objectives.filter(o => o.optional);
  return <section aria-label="Objectives" className={`${panel} pointer-events-auto absolute top-[54px] left-3 w-[230px] max-w-[46vw] max-h-[34vh] overflow-auto`}>
    <div className="px-3 pt-2 pb-1 text-[10px] tracking-[.15em] text-[#c2d2d7] flex justify-between items-center">
      {match ? (target ? 'NEXT OBJECTIVE' : 'DEFEND') : 'OBJECTIVES'}<Flag size={12} />
    </div>
    {!match && state.objectives.filter(o => !o.optional).map(o => (
      <div key={o.id} className="px-3 py-1" style={{ color: o.status === 'complete' ? '#95dbb0' : o.status === 'failed' ? colors.enemy : '#dfe9e8' }}>
        {o.status === 'complete' ? '✓ ' : o.status === 'failed' ? '✗ ' : ''}{o.description}
      </div>
    ))}
    {[...points].reverse().map(cp => {
      const current = cp.id === target?.id;
      const percent = Math.round(Math.abs(cp.progress) * 100);
      const color = colors[cp.progress < 0 ? 'enemy' : cp.progress > 0 ? 'player' : cp.owner];
      return <button key={cp.id} onClick={() => onFocus(cp.pos)} title={`Focus ${cp.label}`}
        className="w-full text-left px-3 py-1.5 block hover:bg-white/10">
        <span className="flex items-center justify-between gap-2">
          <span className={current ? 'text-[17px] font-semibold leading-5' : 'text-xs'}>{cp.label}</span>
          <span style={{color}} className="flex gap-1 items-center text-[11px]">{percent}%<LocateFixed size={13} /></span>
        </span>
        {(current || !match || percent < 100) && <span className="block h-[3px] mt-1.5 bg-[#486068]">
          <span className="block h-full transition-[width]" style={{background: color, width: `${percent}%`}} />
        </span>}
        {current && <span className="block mt-1 text-[#c5d5d9] text-[11px] leading-4">
          {target.status === 'locked' ? 'Move infantry into the marked area' : target.reason || 'Capture with infantry'}
        </span>}
      </button>;
    })}
    {secondary.length > 0 && <details className="border-t border-white/10 px-3 py-2 text-[11px] text-[#c5d5d9]">
      <summary className="cursor-pointer hover:text-white">Optional goals · {secondary.filter(o => o.status === 'complete').length}/{secondary.length}</summary>
      {secondary.map(o => <div key={o.id} className="mt-1.5" style={{ color: o.status === 'complete' ? '#95dbb0' : o.status === 'failed' ? colors.enemy : '#c5d5d9' }}>
        {o.status === 'complete' ? '✓ ' : o.status === 'failed' ? '✗ ' : '○ '}{o.description}
      </div>)}
    </details>}
    {match && <div className="px-3 py-1.5 text-[#b3c9ce] border-t border-white/10 text-[10px] leading-4">
      {state.objectives[1]?.description.split(' · reinforcements')[0].replace('Forward spawn: no radio yet: select an APC, press R', 'Forward spawn · APC + R for radio')}
    </div>}
  </section>;
}

const GameHUD: React.FC<Props> = ({ gameState: state, onChange, onFocus, following, onFollow, inspecting, onInspect, onSpawn, onStance, onHold, onTogglePause, onExit, onDig, onUnload, onFormation, onToggleDebug, onSetTimeScale }) => {
  const [help, setHelp] = useState(false);
  const [abort, setAbort] = useState(false);
  const muted = useMuted(), voices = useVoices();
  const match = state.raas;
  const stats = state.defence && battleStats(state);
  const limit = state.defence ? DEFENCE_DURATION : match?.rules.timeLimit;
  const events = state.eventLog.filter(e => state.time - e.time < 8 && !e.message.startsWith('Mission:') &&
    !(match && e.type === 'objective' && match.objectives.some(o => e.message.includes(o.name) && !state.capturePoints.some(cp => cp.id === o.id)))).slice(0, 3);

  return <div className="pointer-events-none absolute inset-0 font-sans text-xs text-[#e2eff1]">
    <header className="pointer-events-auto flex h-11 gap-1 md:gap-3 px-2 md:px-4 items-center border-b border-[#40565c] bg-[#0a161df2] shadow-md">
      <strong className="hidden lg:block tracking-[.15em] text-[#ebcf8e] truncate">{match ? 'RAAS  /  LEIPALINGIS' : state.mission.name}</strong>
      <div aria-label="Faction matchup" className="flex items-center gap-2 sm:gap-3 font-semibold tabular-nums">
        {(['player', 'enemy'] as const).map(team =>
          <span key={team} className="flex items-center gap-1.5" style={{color: colors[team]}}>
            <span className="hidden sm:inline text-[11px] tracking-wider">{factionFor(state, team).shortName}</span>
            {match && <span className="text-base leading-none" title={team + ' tickets'}>{Math.max(0, Math.ceil(match.tickets[team]))}</span>}
          </span>)}
      </div>
      <span className="flex-1" />
      {stats && <span className="font-mono text-[11px] text-[#c5d5d9] whitespace-nowrap" title="Frame rate and average simulation time per tick">
        {stats.fps ? stats.fps.toFixed(stats.fps < 10 ? 1 : 0) : '–'} FPS
        <span className="hidden xl:inline"> · {stats.msPerTick.toFixed(1)} ms/tick</span>
      </span>}
      <span className="font-mono tabular-nums text-sm mr-1" title={limit ? 'Time remaining' : 'Elapsed time'}>
        {clock(limit ? Math.ceil(limit - state.time) : state.time)}
      </span>
      <div className="hidden sm:flex items-center gap-1">
        {[.25, .5, 1, 2].map((speed, i) => <button key={speed} onClick={() => onSetTimeScale(speed)}
          title={`Time scale (${i + 1})`} className={control} aria-pressed={state.timeScale === speed}>{['¼×','½×','1×','2×'][i]}</button>)}
      </div>
      <button onClick={onTogglePause} title="Pause or resume (Space)" aria-label={state.paused ? 'Resume' : 'Pause'}
        className={`${control} ${state.paused ? 'bg-[#f5cb79] text-[#101a1c] hover:bg-[#ffdc99]' : 'bg-white/10'}`}>
        {state.paused ? <Play size={14} /> : <Pause size={14} />}<span className="hidden md:inline">{state.paused ? 'Resume' : 'Pause'}</span>
      </button>
      <button className={control} onClick={toggleVoices} title={voices ? 'Turn off radio voices' : 'Turn on radio voices'}
        aria-label="Radio voices" aria-pressed={voices}><Radio size={16} className={voices ? 'text-amber-300' : 'opacity-40'}/></button>
      <button className={control} onClick={toggleMute} title="Sound (M)" aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? <VolumeX size={16}/> : <Volume2 size={16}/>}</button>
      <button className={control} aria-expanded={help} aria-label="Controls" onClick={() => {setAbort(false); setHelp(!help);}}>
        <Keyboard size={17} /><span className="hidden lg:inline">Controls</span>
      </button>
      <button className={control} onClick={() => {setHelp(false); setAbort(!abort);}} title="Abort mission" aria-label="Abort" aria-expanded={abort}><LogOut size={15}/></button>
    </header>
    {state.defence ? <DefencePanel state={state} onFocus={onFocus} onChange={onChange} onStart={onTogglePause} />
      : <Objectives state={state} onFocus={onFocus} />}
    {((state.script.__counterBannerUntil as number) ?? 0) > state.time &&
      <div className="absolute top-14 left-1/2 -translate-x-1/2 bg-[#602921ed] p-3 font-semibold text-[#ffd0c0]">ENEMY COUNTERATTACK FROM CHURCH SQUARE</div>}
    <aside aria-live="polite" className={`absolute right-3 top-[54px] w-fit ${state.defence ? 'max-w-[41vw]' : 'max-w-[44vw]'} flex flex-col gap-1 items-end`}>
      {events.map((event, i) => <div key={i} style={{opacity: Math.min(1, 8 - (state.time - event.time))}}
        className="rounded-sm bg-[#0b181ee6] px-2 py-1.5 shadow-sm">
        <b className="mr-2 uppercase text-[10px] tracking-wider" style={{color: event.type === 'contact' || event.type === 'kill' ? colors.enemy : colors.player}}>{event.type}</b>
        {event.message}
      </div>)}
    </aside>
    {help && <aside aria-label="Controls and overlays" className={`${panel} pointer-events-auto absolute top-[52px] right-3 max-w-[94vw] max-h-[72vh] p-3 overflow-y-auto z-20`}>
      <div className="flex items-center justify-between tracking-widest mb-2">CONTROLS<button onClick={() => setHelp(false)} aria-label="Close controls"><X size={16}/></button></div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[11px]">
        {shortcuts.map(([keys, action]) => <React.Fragment key={keys}><dt className="font-mono text-[#9cdbef]">{keys}</dt><dd>{action}</dd></React.Fragment>)}
        {match && <><dt className="font-mono text-[#9cdbef]">R / B</dt><dd>Radio on stopped APC / build with 2 infantry</dd></>}
      </dl>
      <div className="mt-3 pt-2 border-t border-white/15 grid grid-cols-2 gap-1">
        {layers.map(([k, label], i) => <button key={k} className={control} aria-pressed={state.debug[k]} onClick={() => onToggleDebug(k)}>F{i + 1} · {label}</button>)}
      </div>
    </aside>}
    {abort && <div className={`${panel} pointer-events-auto absolute right-3 top-[52px] p-3 z-20`}>
      <div className="mb-2">Leave the current battle?</div>
      <button className={control} onClick={() => setAbort(false)}>Stay</button>
      <button className={`${control} text-[#ffae99]`} onClick={onExit}>Abort mission</button>
    </div>}
    <SelectedForcePanel state={state} following={following} onFollow={onFollow} inspecting={inspecting} onInspect={onInspect} onChange={onChange} onFocus={onFocus} onSpawn={onSpawn}
      onStance={onStance} onHold={onHold} onDig={onDig} onUnload={onUnload} onFormation={onFormation} />
  </div>;
};

export default GameHUD;
