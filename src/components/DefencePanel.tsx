import { ChevronDown, ChevronUp, LocateFixed, Play, Shield, Users } from 'lucide-react';
import { useState } from 'react';
import { BREACH_LIMIT, DEFENCE_DURATION, heldSectors, sectorBuilding, WAVES } from '../game/missions/defence';
import { applyCommand } from '../game/commands';
import { controllable, selectedUnits, selectUnits } from '../game/selection';
import type { GameState, Position } from '../game/types';

interface Props {
  state: GameState;
  onFocus: (position: Position) => void;
  onChange: () => void;
  onStart: () => void;
}

export function DefencePanel({ state, onFocus, onChange, onStart }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const d = state.defence!;
  const planning = state.paused && state.time === 0;
  const next = WAVES[d.wave];
  const held = heldSectors(state);
  const selected = selectedUnits(state);
  const send = (index: number) => {
    applyCommand(state, 'player', { type: 'move', unitIds: selected.map(u => u.id), ...sectorBuilding(index),
      formation: state.preferredFormation });
    onChange();
  };
  return <section aria-label="Defence sectors"
    className="pointer-events-auto absolute top-[54px] left-2 sm:left-3 w-[244px] max-w-[52vw] max-h-[calc(100%-var(--hud-bottom)-72px)] overflow-auto rounded-sm border border-[#476068] bg-[#091920f2] shadow-md">
    <button className="flex items-center px-2.5 py-2 w-full gap-1.5 hover:bg-white/10" aria-expanded={!collapsed}
      aria-label="Defence objectives" onClick={() => setCollapsed(!collapsed)}>
      <Shield size={14} className="text-[#efc37f]" />
      <span className="text-[11px] tracking-wider font-semibold">HOLD 2 OF 3</span>
      <span className={`ml-auto font-mono ${held >= 2 ? 'text-[#97ddff]' : 'text-[#ff9878]'}`}>{held}/3</span>
      {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
    </button>
    {held < 2 && <div role="alert" className="px-2.5 py-2 bg-[#74291f] text-[#ffede6] font-bold">
      Retake a sector in {Math.max(0, Math.ceil(Math.min(BREACH_LIMIT - d.breach, DEFENCE_DURATION - state.time) - 1e-9))}s
    </div>}
    {!collapsed && <>
      <div className="px-2.5 py-1.5 bg-[#27343a] text-[11px] text-[#f4d299]">
        <div className="flex gap-1 justify-between items-center font-semibold">
          {d.wave ? `Wave ${d.wave}/${WAVES.length} · ${WAVES[d.wave - 1].direction}` : 'Prepare defences'}
        </div>
        {next && <div className="mt-0.5 text-[#dae4de]">
          {d.wave ? 'Next' : 'First wave'} · {next.direction} in {Math.max(0, Math.ceil(next.at - state.time))}s
        </div>}
      </div>
      {state.capturePoints.map((point, i) => {
        const ids = d.groups[i];
        const available = state.units.filter(u => controllable(u) && ids.includes(u.id));
        const teamColour = point.owner === 'player' ? '#85d8ff' : '#ff9878';
        const friendly = (point.progress + 1) * 50;
        const contested = d.contested[i];
        return <div key={point.id} className="flex items-center px-1.5 sm:px-2 gap-1 border-b border-[#364952]">
          <button title={`Focus ${point.label}`} onClick={() => onFocus(point.pos)}
            className="block flex-1 min-w-0 text-left py-2 px-0.5 hover:bg-white/10">
            <span className="flex items-center justify-between gap-1 font-medium text-[11px] sm:text-xs">
              {point.label}{!selected.length && <LocateFixed size={12} color={teamColour} />}
            </span>
            <span className="block mt-1.5 h-[3px] bg-[#e77d63]">
              <span className="block h-full bg-[#85d8ff]" style={{ width: `${friendly}%` }} />
            </span>
            {(contested || point.owner === 'enemy' || friendly < 100) &&
              <span className="block mt-1 text-[10px]" style={{color: contested ? '#ffda91' : teamColour}}>
                {contested ? 'Contested' : point.owner === 'enemy' ? 'Enemy held' : 'Disputed'}
              </span>}
          </button>
          <button className="flex items-center gap-1 px-1.5 h-7 rounded-sm border border-[#48616c] font-mono text-[11px] hover:bg-white/10 aria-pressed:bg-[#275062] disabled:opacity-40"
            disabled={!available.length} aria-pressed={!!available.length && available.every(u => u.selected)}
            title={`Select ${point.label} platoon`} aria-label={`Select ${point.label} platoon`}
            onClick={() => { selectUnits(state, ids); onChange(); }}>
            <Users size={12} />{available.length}
          </button>
          {selected.length > 0 && <button className="shrink-0 rounded-sm px-1.5 h-7 bg-[#244753] text-[11px] text-[#c5efff] hover:bg-[#316378]"
            title={`Send selected force into cover at ${point.label}`} aria-label={`Send to ${point.label}`}
            onClick={() => send(i)}>Send</button>}
        </div>;
      })}
      <div className="px-2.5 py-2 text-[10px] sm:text-[11px] leading-snug text-[#bccfd5]">
        {selected.length ? 'Send to a sector or right-click a building to take cover.' :
          planning ? 'Select a platoon by its unit count. Only infantry on foot can capture.' :
            'Losing two sectors for 20s ends the defence.'}
      </div>
    </>}
    {planning && <button onClick={onStart} className="sticky bottom-0 flex gap-1.5 justify-center items-center text-[11px] font-bold tracking-wider bg-[#f1c47b] hover:bg-[#ffda98] text-[#14242a] w-full py-2.5">
      <Play size={12} fill="currentColor" />START DEFENCE
    </button>}
  </section>;
}
