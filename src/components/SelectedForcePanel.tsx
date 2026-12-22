import React from 'react';
import { loadOrUnloadSelected } from '../game/engine';
import { Crosshair, Video, Camera, Footprints, Shield, Truck, Users, Minus, Plus, LocateFixed, ChevronRight } from 'lucide-react';
import { GameState, Unit, UnitType, Stance, FormationType, Position } from '../game/types';
import { forcePanelHeight } from './forceLayout';
import { UNIT_STATS } from '../game/constants';
import { adjustSelectedCount, controllable, selectedUnits, selectionRoster, selectRosterType, selectUnits } from '../game/selection';
import { coverState, takeCoverForSelected, unitStatus } from '../game/cover';
import { isGarrisoned } from '../game/units';
import { factionFor } from '../game/factions';

const TYPES: { type: UnitType; label: string; icon: typeof Users }[] = [
  { type: 'infantry', label: 'Infantry', icon: Footprints },
  { type: 'tank', label: 'Tanks', icon: Shield },
  { type: 'apc', label: 'APCs', icon: Truck },
  { type: 'helicopter', label: 'Air', icon: Crosshair },
];
const button = 'px-2 py-1 rounded border border-[#3a5056] bg-[#1b2c31] hover:bg-[#29434b] disabled:opacity-35 disabled:cursor-default whitespace-nowrap';
interface Props {
  state: GameState;
  onChange: () => void;
  onFocus: (pos: Position) => void;
  following: boolean;
  onFollow: () => void;
  inspecting: boolean;
  onInspect: () => void;
  onSpawn: (type: UnitType) => void;
  onStance: (s: Stance) => void;
  onHold: () => void;
  onDig: () => void;
  onUnload: () => void;
  onFormation: (f: FormationType | null) => void;
}
export function SelectedForcePanel({ state, onChange, onFocus, following, onFollow, inspecting, onInspect, onSpawn, onStance, onHold, onDig, onUnload, onFormation }: Props) {
  const selected = selectedUnits(state), roster = selectionRoster(state);
  const pool = state.reinforcementBudget + (state.mission.rewardKills ? state.rewardCP : 0);
  const mutate = (fn: () => void) => { fn(); onChange(); };
  const focus = (units: Unit[]) => {
    if (units.length) onFocus({ x: units.reduce((sum, u) => sum + u.pos.x, 0) / units.length, y: units.reduce((sum, u) => sum + u.pos.y, 0) / units.length });
  };
  const available = state.units.filter(controllable);
  const reserves = state.raas?.reserve.filter(q => q.team === 'player') ?? [];
  const firstArrival = Math.min(...reserves.map(q => q.readyAt));
  const select = (units: Unit[]) => mutate(() => selectUnits(state, units.map(u => u.id)));
  const reinforcements = state.defence ? (
    <span className="hidden md:block shrink-0 text-[#b7e8a2]" title="Stationary infantry in buildings take reduced damage and suppression">
      {available.filter(u => isGarrisoned(state, u)).length} garrisoned
    </span>
  ) : state.raas ? (
    <span className="hidden md:block shrink-0 text-[#9cb4b7]" title={state.objectives[1]?.description}>
      {reserves.length ? `Reserve ${reserves.length} · next in ${Math.max(0, Math.ceil(firstArrival - state.time))}s`
        : state.raas.fobs.some(f => f.team === 'player' && f.alive && f.hab?.built && !f.overrun) ? 'Forward spawn ready' : 'Main base'}
    </span>
  ) : (
      <details className="relative">
        <summary className={`${button} cursor-pointer list-none`}><span className="hidden md:inline">Reinforcements · </span>{Math.floor(pool)} CP</summary>
        <div className="absolute bottom-8 right-0 flex gap-2 p-3 bg-[#14241f] border border-[#637461] rounded shadow-xl">
          {TYPES.map(({ type, label }) => <button key={type} className={button} title={label} disabled={pool < UNIT_STATS[type].cost || state.gameOver} onClick={() => onSpawn(type)}>{factionFor(state, 'player').units[type]} · {UNIT_STATS[type].cost}</button>)}
        </div>
      </details>
  );
  return <section aria-label="Selected force" style={{ height: forcePanelHeight(state) }}
    className="pointer-events-auto absolute bottom-0 inset-x-0 border-t border-[#547078] bg-[#0b181ced] text-[#cbdedf] font-mono text-[11px] shadow-[0_-4px_20px_#0003]">
    <div className={`flex items-center gap-1 sm:gap-3 px-2 sm:px-3 ${roster.length ? 'h-9 border-b border-[#34464c]' : 'h-full'}`}>
      <button className={`${button} flex items-center gap-2 text-[#b5e7f7]`} disabled={!available.length} onClick={() => select(available)} title="Select all available units (Ctrl+A)">
        <Users size={15} /><span className={roster.length ? 'hidden sm:inline' : ''}>All forces</span> <b>{available.length}</b>
      </button>
      {roster.length ? <>
        <strong className="text-xs text-[#e2f0e7] whitespace-nowrap" aria-live="polite">{selected.length} SELECTED</strong>
        <span className="hidden lg:inline text-[#93acb6]">{roster.length} in roster</span>
        <button className={button} disabled={!selected.length} onClick={() => focus(selected)} aria-label="Focus selection" title="Focus selected units (Home)"><LocateFixed size={14} /></button>
        <button className={`${button} flex gap-1.5 items-center aria-pressed:bg-[#4b3b22] aria-pressed:text-[#ffda98] aria-pressed:border-[#f1c47b]`}
          aria-label="Follow selection" title="Follow selection (Z) · pan to release" onClick={onFollow} aria-pressed={following} disabled={!selected.length}>
          <Video size={14} /><span className="hidden sm:inline">{following ? 'Following' : 'Follow'} [Z]</span>
        </button>
        <button className={`${button} flex gap-1.5 items-center aria-pressed:bg-[#4b3b22] aria-pressed:text-[#ffda98] aria-pressed:border-[#f1c47b]`}
          aria-label="Inspect unit" title="Inspect unit (V) · Q/E to orbit · V or Esc to return" onClick={onInspect} aria-pressed={inspecting} disabled={!selected.length}>
          <Camera size={14} /><span className="hidden sm:inline">{inspecting ? 'Return' : 'Inspect'} [V]</span>
        </button>
        <button className={button} onClick={() => select([])} title="Clear selection (Esc)">Clear</button>
      </> : <>
        <div className="flex gap-2 overflow-x-auto">
          {TYPES.map(({ type, icon: Icon, label }) => {
            const group = available.filter(u => u.type === type);
            return group.length > 0 && <button key={type} onClick={() => select(group)}
              className={`${button} flex items-center gap-2`} aria-label={`Select ${label}`} title={`Select all ${label.toLowerCase()}`}>
              <Icon size={14} /><span className="hidden sm:inline">{label}</span><b>{group.length}</b>
            </button>;
          })}
        </div>
        <span className="hidden lg:block text-[#9cb4b7]">Click or drag to select · Shift to add</span>
      </>}
      <span className="flex-1" />
      {reinforcements}
    </div>
    {!!roster.length && <>
    <div className="flex h-[107px]">
      <div className="w-[170px] md:w-[226px] shrink-0 px-3 py-1 border-r border-[#30464b] overflow-y-auto">
        <div className="flex justify-between items-center mb-1">
          <span className="text-[#93acb6]">UNIT TYPES</span>
          <button className="text-[#87cef0] hover:underline disabled:opacity-40" disabled={!roster.length} onClick={() => mutate(() => selectRosterType(state))}>Restore all</button>
        </div>
        {TYPES.filter(({ type }) => roster.some(u => u.type === type)).map(({ type, label, icon: Icon }) => {
          const count = selected.filter(u => u.type === type).length, total = roster.filter(u => u.type === type).length;
          return <div className="flex items-center gap-1 h-5" key={type}>
            <button aria-label={`Select ${label}`} className="flex items-center gap-2 flex-1 text-left hover:text-[#87cef0]" onClick={() => mutate(() => selectRosterType(state, type))}><Icon size={13} />{label}</button>
            <button aria-label={`Remove one ${type}`} className="p-1 hover:bg-[#35483d] disabled:opacity-30" disabled={!count} onClick={() => mutate(() => adjustSelectedCount(state, type, -1))}><Minus size={12} /></button>
            <span className="w-10 text-center tabular-nums text-[#e2f0e7]">{count}/{total}</span>
            <button aria-label={`Add one ${type}`} className="p-1 hover:bg-[#35483d] disabled:opacity-30" disabled={count === total} onClick={() => mutate(() => adjustSelectedCount(state, type, 1))}><Plus size={12} /></button>
          </div>;
        })}
      </div>
      <div className="flex-1 min-w-0 overflow-x-auto flex items-center gap-2 px-3" aria-label="Unit roster">
        {roster.map((u, index) => {
          const { icon: Icon, label } = TYPES.find(t => t.type === u.type)!;
          const covered = coverState(u), status = unitStatus(u, state);
          const hit = state.time - u.lastDamageTime < 1.4;
          return <button key={u.id} aria-label={`${label} ${index + 1}: ${status}`} aria-pressed={u.selected}
            onClick={e => mutate(() => selectUnits(state, [u.id], e.shiftKey ? 'toggle' : 'replace', false))}
            onDoubleClick={() => focus([u])}
            title={`${u.id} · ${Math.ceil(u.health)}/${u.maxHealth} HP · Ammo ${u.ammo}/${u.maxAmmo} · ${u.stance.replace('_', ' ')}\n${u.type === 'apc' ? `Passengers ${u.passengers.length}/4 · ` : ''}Click: select only · Shift: toggle · Double-click: focus`}
            className={`shrink-0 w-[116px] h-[86px] rounded border p-2 text-left transition-colors ${hit ? 'border-[#e49668] bg-[#422921]' : u.selected ? 'border-[#87cef0] bg-[#1a3945] shadow-[inset_0_2px_0_#87cef0]' : 'border-[#3a4b42] bg-[#1b2923] opacity-60 hover:opacity-100'}`}>
            <div className="flex items-center justify-between"><Icon size={18} className={u.selected ? 'text-[#a4dffd]' : ''} />{hit ? <span className="text-[#ffc494]">{Math.ceil(u.health)} HP</span>
                : <span className="text-[#9eafa3]">{String(index + 1).padStart(2, '0')}</span>}</div>
            <div className="mt-1 text-[#e2f0e7] truncate" title={factionFor(state, u.team).units[u.type]}>{factionFor(state, u.team).units[u.type]}</div>
            <div className="h-[3px] bg-[#0c1712] my-1"><div className={u.health / u.maxHealth > .4 ? 'bg-[#a3cb8f] h-full' : 'bg-[#e49668] h-full'} style={{ width: `${u.health / u.maxHealth * 100}%` }} /></div>
            <div className={`flex items-center gap-1 text-[10px] truncate ${covered === 'covered' ? 'text-[#b7e8a2]' : covered === 'moving' || u.transfer?.threat || u.waiting ? 'text-[#edce8c]' : 'text-[#9eafa3]'}`}>
              {covered !== 'none' && <Shield size={10} className="shrink-0" />}{status}
            </div>
          </button>;
        })}
      </div>
    </div>
    <div className="flex items-center gap-2 h-[37px] px-3 border-t border-[#30464b] overflow-x-auto">
      <button className={`${button} text-[#a8dcf3]`} aria-pressed={state.coordinatedMovement} title="Together: ground units match the slowest member and wait for stragglers. Air units travel separately. Applies to new move orders."
        onClick={() => mutate(() => { state.coordinatedMovement = !state.coordinatedMovement; })}>{state.coordinatedMovement ? 'Move together' : 'Move independently'} <ChevronRight size={10} className="inline" /></button>
      {selected.some(u => u.type === 'apc' && u.passengers.length < 4 && !u.ramp) && selected.some(u => u.type === 'infantry' && !u.transfer) &&
        <button className={button} onClick={() => mutate(() => loadOrUnloadSelected(state))}>Board [U]</button>}
      <button className={button} disabled={!selected.length} onClick={onHold}>Hold [H]</button>
      <button className={button} disabled={!selected.some(u => u.type === 'infantry')} onClick={() => mutate(() => takeCoverForSelected(state))}>Take cover [C]</button>
      <button className={button} disabled={!selected.some(u => u.type === 'infantry')} onClick={onDig}>Dig [T]</button>
      <button className={button} disabled={!selected.some(u => u.type === 'apc' && u.passengers.length && !u.ramp)} onClick={onUnload}>Unload{!selected.some(u => u.type === 'infantry') && ' [U]'}</button>
      <label className="flex items-center gap-1 ml-auto">Formation
        <select className={`${button} py-0.5`} aria-label="Arrival formation" value={state.preferredFormation ?? 'auto'} onChange={e => onFormation(e.target.value === 'auto' ? null : e.target.value as FormationType)}>
          <option value="auto">Auto · terrain</option><option value="line">Line</option><option value="wedge">Wedge</option><option value="column">Column</option>
        </select>
      </label>
      <label className="flex items-center gap-1">Stance
        <select className={`${button} py-0.5`} aria-label="Selected stance" disabled={!selected.length} value={selected.length && selected.every(u => u.stance === selected[0].stance) ? selected[0].stance : ''} onChange={e => onStance(e.target.value as Stance)}>
          <option value="" disabled>Mixed / none</option><option value="hold_fire">Hold fire</option><option value="tight">Tight</option><option value="defend">Defend</option><option value="aggressive">Aggressive</option>
        </select>
      </label>
    </div>
    </>}
  </section>;
}
