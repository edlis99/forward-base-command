import React, { useState, useRef, useEffect, useMemo } from 'react';
import { MissionDef, DeploymentTownId, DeploymentContext, DeploymentTown } from '../game/types';
import { generateTerrain, LEIPALINGIS_ANCHORS } from '../game/terrain';
import { drawCampaignMap } from '../game/maps/drawCampaignMap';
import { ArrowLeft, ArrowRight, Minus, Plus } from 'lucide-react';
import { CELL_SIZE, MAP_COLS, MAP_ROWS } from '../game/constants';

interface Props {
  mission: MissionDef;
  onStart: (ctx: DeploymentContext) => void;
  onBack: () => void;
}

const riskColor: Record<'low' | 'med' | 'high', string> = {
  low: '#8adc7a', med: '#e4c46a', high: '#e07a5a',
};

const TOWN_KEY: Record<DeploymentTownId, keyof typeof LEIPALINGIS_ANCHORS> = {
  jovaisiai: 'jovaisiai', didziasalis: 'didziasalis',
  versiai: 'versiai', straciunai: 'straciunai', seirijai: 'seirijai',
};

function TacticalMap({ towns, selected, onSelect, seed }: {
  seed?: number;
  towns: DeploymentTown[]; selected: DeploymentTownId;
  onSelect: (id: DeploymentTownId) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);


  const terrain = useMemo(() => generateTerrain('leipalingis_region', seed), [seed]);

  useEffect(() => {
    const cvs = canvasRef.current; if (!cvs) return;
    const ctx = cvs.getContext('2d'); if (!ctx) return;
    cvs.width = MAP_COLS * 4; cvs.height = MAP_ROWS * 4;
    drawCampaignMap(ctx, terrain, cvs.width, cvs.height);

  }, [terrain]);

  const cellToPct = (x: number, y: number) => ({
    left: `${(x / MAP_COLS) * 100}%`,
    top: `${(y / MAP_ROWS) * 100}%`,
  });

  const L = LEIPALINGIS_ANCHORS.leipalingis;

  return (
    <div className="relative border border-[#48636e] bg-[#0a161c] rounded-sm">
      <canvas
        ref={canvasRef}
        style={{
          width: '100%', height: 'auto', display: 'block',
          filter: 'contrast(1.05) saturate(0.68) brightness(0.9)',
        }}
      />
      {/* Grid overlay */}
      <div className="absolute inset-0 pointer-events-none" style={{
        backgroundImage:
          'linear-gradient(rgba(200,220,180,0.06) 1px, transparent 1px),' +
          'linear-gradient(90deg, rgba(200,220,180,0.06) 1px, transparent 1px)',
        backgroundSize: '10% 10%',
      }} />

      {/* Objective marker */}
      <div className="absolute" style={{
        ...cellToPct(L.x, L.y), transform: 'translate(-50%, -50%)',
        width: 46, height: 46, border: '2px solid #ff5a4a', borderRadius: '50%',
        boxShadow: '0 0 12px rgba(255,90,74,0.5)', pointerEvents: 'none',
      }} />
      <div className="absolute text-[10px] font-mono" style={{
        ...cellToPct(L.x, L.y), transform: 'translate(-50%, 30px)',
        color: '#ffb0a0', textShadow: '0 0 4px #000', pointerEvents: 'none',
      }}>
        LEIPALINGIS ⚑
      </div>

      {/* Deployment markers */}
      {towns.map(t => {
        const active = t.id === selected;
        return (
          <button
            key={t.id}
            onClick={() => onSelect(t.id)}
            aria-label={t.name} aria-pressed={active} className="absolute font-mono"
            style={{
              ...cellToPct(t.pos.x / CELL_SIZE, t.pos.y / CELL_SIZE), transform: 'translate(-50%, -50%)',
              width: active ? 28 : 20, height: active ? 28 : 20,
              border: `2px solid ${active ? '#ffe5ae' : '#9fd4e3'}`,
              background: active ? '#f1c47b' : '#10232d',
              color: active ? '#0d161c' : '#ddf4f8', fontSize: 11, fontWeight: 700,
              cursor: 'pointer', borderRadius: 4,
              boxShadow: active ? '0 0 14px rgba(241,196,123,0.7)' : '0 0 6px rgba(0,0,0,0.5)',
            }}
            title={t.name}
          >
            {t.name.charAt(0)}
          </button>
        );
      })}
      {towns.map(t => {
        const a = LEIPALINGIS_ANCHORS[TOWN_KEY[t.id]];
        return (
          <div key={t.id + '-lbl'} className="absolute text-[10px] font-mono pointer-events-none" style={{
            ...cellToPct(a.x, a.y), transform: 'translate(-50%, 18px)',
            color: '#f3f6fa', background: '#0d1d24cf', padding: '1px 5px', borderRadius: 2,
          }}>
            {t.name}
          </div>
        );
      })}

      {/* Compass */}
      <div className="absolute top-2 right-2 font-mono text-[10px] text-center" style={{ color: '#eaf3f3' }}>
        <div>N</div><div style={{ opacity: 0.6 }}>↑</div>
      </div>
      <div className="absolute bottom-2 left-2 font-mono text-[10px] bg-[#0a151be0] text-[#c8d8dc] px-2">
        Real geography · distances compressed for play
      </div>
    </div>
  );
}

const DeploymentScreen: React.FC<Props> = ({ mission, onStart, onBack }) => {
  const towns: DeploymentTown[] = mission.deploymentTowns ?? [];
  const [town, setTown] = useState<DeploymentTownId>(towns[0]?.id ?? 'jovaisiai');
  const [comp, setComp] = useState(mission.defaultComposition ?? { infantry: 8, tank: 2, apc: 2 });
  const chosen = towns.find(t => t.id === town);

  const adj = (k: 'infantry' | 'tank' | 'apc', d: number) => {
    setComp(c => ({ ...c, [k]: Math.max(0, Math.min(k === 'infantry' ? 14 : 4, c[k] + d)) }));
  };


  const total = comp.infantry + comp.tank + comp.apc;
  const labels = { infantry: 'Infantry', tank: 'Tanks', apc: 'APCs' };
  const button = 'p-2 rounded-sm bg-[#243d48] hover:bg-[#385865] disabled:opacity-40';
  const label = 'font-mono tracking-[.18em] text-[10px] uppercase text-[#f1c47b]';
  return (
    <main className="absolute inset-0 overflow-auto bg-[#09161e] font-sans text-[#e2ecec]">
      <div className="max-w-[1270px] min-h-full mx-auto flex flex-col justify-center p-4 md:px-8 md:py-6">
        <header className="flex items-center justify-between mb-4 gap-3">
          <div>
            <div className={label}>Operation Silver Birch</div>
            <h1 className="font-bold text-2xl sm:text-3xl tracking-tight">Recapture Leipalingis</h1>
          </div>
          <button onClick={onBack} className="text-xs flex items-center gap-2 hover:text-[#ffda98]"><ArrowLeft size={16}/> Briefing</button>
        </header>
        <div className="grid md:grid-cols-[minmax(0,1fr)_310px] lg:grid-cols-[minmax(0,1fr)_340px] gap-5">
          <div className="min-w-0">
            <TacticalMap towns={towns} selected={town} onSelect={setTown} seed={mission.mapSeed} />
            <div className="mt-2 text-[10px] flex flex-wrap justify-between gap-2 text-[#a2b9c3]">
              <span>Select a staging point on the map or in the list.</span>
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">© OpenStreetMap contributors · ODbL</a>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <section className="bg-[#10232b] border border-[#374e58] rounded-sm p-4 text-sm">
              <label className={label} htmlFor="town">Starting position</label>
              <select id="town" className="block w-full mt-2 mb-3 bg-[#1a3039] text-[#fff1d2] border border-[#536e76] rounded-sm px-2 py-2 text-base font-semibold"
                value={town} onChange={event => setTown(event.target.value as DeploymentTownId)}>
                {towns.map(t => <option key={t.id} value={t.id}>{t.name} · ~{t.distanceKm} km</option>)}
              </select>
              {chosen && <div className="space-y-2 text-xs leading-[1.4] text-[#b8cacf]">
                <div className="text-[#e7f2f2] font-semibold">{chosen.approach}</div>
                <p>{chosen.terrainNote} {chosen.advantage}</p>
                <p className="font-mono" style={{color: riskColor[chosen.risk]}}>{chosen.risk === 'med' ? 'Medium' : chosen.risk === 'low' ? 'Low' : 'High'} risk</p>
              </div>}
            </section>
            <section className="bg-[#10232b] border border-[#374e58] rounded-sm p-4">
              <h2 className={label}>Force composition · {total}</h2>
              {(['infantry', 'tank', 'apc'] as const).map(k => (
                <div key={k} className="flex items-center justify-between mt-2 text-sm">
                  {labels[k]}
                  <div className="flex items-center gap-2">
                    <button className={button} aria-label={'Decrease ' + labels[k]} disabled={!comp[k]} onClick={() => adj(k, -1)}><Minus size={14}/></button>
                    <span className="w-6 text-center font-mono">{comp[k]}</span>
                    <button className={button} aria-label={'Increase ' + labels[k]} disabled={comp[k] >= (k === 'infantry' ? 14 : 4)} onClick={() => adj(k, 1)}><Plus size={14}/></button>
                  </div>
                </div>
              ))}
              {!total && <p role="alert" className="text-xs text-[#ffae99] mt-2">Select at least one unit.</p>}
            </section>
            <button disabled={!total || !chosen} onClick={() => onStart({ town, composition: comp })}
              className="w-full flex items-center justify-between py-3 px-5 bg-[#f1c47b] hover:bg-[#ffda98] font-bold text-sm tracking-widest rounded-sm text-[#122027] disabled:opacity-50">
              DEPLOY &amp; BEGIN <ArrowRight size={18} />
            </button>
          </div>
        </div>
      </div>
    </main>
  );
};

export default DeploymentScreen;
