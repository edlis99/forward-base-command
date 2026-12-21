import type { GameState } from '../game/types';
import { battleStats } from '../scene3d/battleFrame';
import { heldSectors, WAVES } from '../game/missions/defence';

interface Props {
  gameState: GameState;
  onReturn: () => void;
  onRetry: () => void;
}

const fmtTime = (secs: number) => {
  const m = Math.floor(secs / 60), s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
};

export default function MissionSummary({ gameState: state, onReturn, onRetry }: Props) {
  const result = state.gameResult;
  const tickets = state.raas?.tickets;
  const report = state.defence && battleStats(state);
  const stats = tickets
    ? [['Your tickets', tickets.player], ['Enemy tickets', tickets.enemy]]
    : [['Enemy losses', Number(state.script.__killsEnemy ?? 0)], ['Units lost', Number(state.script.__lossesPlayer ?? 0)]];
  stats.push(['Time', fmtTime(state.time)]);
  const colour = result === 'win' ? '#95dbb0' : result === 'lose' ? '#ff9b80' : '#f1c47b';
  return (
    <div className="pointer-events-auto absolute inset-0 z-30 overflow-auto flex bg-[#061016d9] p-4 text-[#e2ecec]">
      <section role="dialog" aria-modal="true" aria-labelledby="outcome"
        className="m-auto w-full max-w-[540px] p-5 sm:p-8 rounded-sm border border-[#49616c] bg-[#0d1d24] shadow-xl">
        <div className="text-[11px] font-mono tracking-widest mb-1 text-[#f1c47b]">
          {tickets ? 'RAAS' : state.defence ? 'DEFENCE' : 'CAMPAIGN'} · AFTER-ACTION REPORT
        </div>
        <h2 id="outcome" className="text-4xl font-bold tracking-tight" style={{ color: colour }}>
          {result === 'win' ? 'Victory' : result === 'lose' ? 'Defeat' : 'Draw'}
        </h2>
        <div className="mt-1 mb-5 text-sm text-[#b8cacf]">{state.mission.name}</div>
        {state.defence && <p className="mb-4 text-sm">
          {state.defence.result} · {heldSectors(state)}/3 sectors · Wave {state.defence.wave}/{WAVES.length}
        </p>}
        <div className="grid grid-cols-3 gap-2 mb-5">
          {stats.map(([name, value]) => <div key={name} className="px-2 sm:px-3 py-3 rounded-sm bg-[#19313b]">
            <div className="text-[10px] uppercase text-[#bcd1d9]">{name}</div>
            <div className="font-mono text-xl sm:text-2xl mt-1">{value}</div>
          </div>)}
        </div>
        {!tickets && <ul className="mb-5 text-sm space-y-1">
          {state.objectives.map(o => (
            <li key={o.id} className="flex gap-2" style={{
              color: o.status === 'complete' ? '#95dbb0' : o.status === 'failed' ? '#ff9b80' : '#b8cacf',
            }}>
              <span>{o.status === 'complete' ? '✓' : o.status === 'failed' ? '✗' : '○'}</span>
              <span>{o.description}{o.optional ? ' (optional)' : ''}</span>
            </li>
          ))}
        </ul>}
        {report?.averageFps > 0 && <section aria-label="Battle performance" className="border-t border-[#39525b] py-3 mb-2">
          <div className="text-[11px] font-mono tracking-widest text-[#f1c47b] mb-2">BATTLE PERFORMANCE</div>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            {[['Average FPS', report.averageFps.toFixed(1)], ['Slowest frame', report.worstMs.toFixed(0) + ' ms'],
              ['Frames over 50 ms', report.slowFrames], ['Simulation per tick', report.msPerTick.toFixed(2) + ' ms']].map(([label, value]) =>
              <div key={label}><dt className="text-[#b8cacf]">{label}</dt><dd className="font-mono mt-0.5">{value}</dd></div>)}
          </dl>
        </section>}
        <div className="flex gap-2 justify-end text-sm items-center">
          <button onClick={onReturn} className="px-3 py-2 hover:text-[#ffda98]">Return to Briefing</button>
          <button onClick={onRetry} className="bg-[#f1c47b] hover:bg-[#ffda98] rounded-sm font-bold text-[#122027] px-6 py-2">Retry</button>
        </div>
      </section>
    </div>
  );
}
