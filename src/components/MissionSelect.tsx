import { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronRight, Flag, MapPin, Monitor, Shield, Users, Volume2, VolumeX } from 'lucide-react';
import type { MissionDef } from '../game/types';
import { defenceMission, leipalingisMission } from '../game/missions';
import { makeLeipalingisRaas } from '../game/maps/raasLeipalingis';
import { FACTIONS, FACTION_IDS, opposingFaction, type FactionId } from '../game/factions';
import { FactionPreview } from '../scene3d/FactionModels';
import { toggleMute, useMuted } from '../scene3d/audioPreference';
import { readGraphics, saveGraphics } from '../scene3d/graphicsPreference';
import { BriefingMap } from './BriefingMap';

interface Props {
  onStart: (m: MissionDef, faction: FactionId) => void;
  faction: FactionId;
  onFactionChange: (f: FactionId) => void;
}

type Mode = 'raas' | 'campaign' | 'defence';
const eyebrow = 'uppercase tracking-[.2em] font-mono text-[11px] font-medium';
const primary = 'bg-[#f1c47b] hover:bg-[#ffda98] text-[#122027] font-bold tracking-[.17em] flex items-center justify-between gap-6 py-3.5 px-5 rounded-sm transition-colors';
const option = 'flex items-center gap-2 hover:text-[#ffdb97] px-2 py-2 text-[12px] transition-colors';
const choices: {id: Mode; name: string; caption: string; icon: typeof Flag}[] = [
  {id: 'raas', name: 'Advance & Secure', caption: 'RAAS', icon: Flag},
  {id: 'campaign', name: 'Operation Silver Birch', caption: 'Campaign', icon: MapPin},
  {id: 'defence', name: defenceMission.name, caption: 'Defence', icon: Shield},
];

export default function MissionSelect({ onStart, faction, onFactionChange }: Props) {
  const [mode, setMode] = useState<Mode>('raas');
  const [choosing, setChoosing] = useState(false);
  const [high, setHigh] = useState(readGraphics);
  const muted = useMuted();
  const start = () => {
    if (!choosing) { setChoosing(true); return; }
    onStart(mode === 'defence' ? defenceMission : mode === 'campaign' ? leipalingisMission
      : makeLeipalingisRaas(Math.floor(Math.random() * 0x7fffffff)), faction);
  };
  return <main className="absolute inset-0 bg-[#07141d] font-sans text-[#e2ecec] overflow-hidden">
    <BriefingMap />
    {choosing && <div className="absolute inset-0 bg-[#0a161c99]" />}
    <div className="relative h-full overflow-y-auto">
      <div className="min-h-full flex flex-col max-w-[1500px] mx-auto px-[6vw] py-5 md:py-7">
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <svg width="35" height="38" viewBox="0 0 34 38" className="text-[#f1c47b]" aria-hidden>
              <path d="M2 3H32V21L17 35L2 21Z" stroke="currentColor" strokeWidth="2" fill="none"/>
              <path d="M7 11L17 7L27 11V16L17 12L7 16ZM7 19L17 15L27 19V22L17 30L7 22Z" fill="currentColor"/>
            </svg>
            <span className={`${eyebrow} hidden sm:block text-[#c2d6d7]`}>Field Command</span>
          </div>
          <div className="flex items-center gap-3 text-[#d3e2e3]">
            <button className={option} title="Change graphics preset" onClick={() => { saveGraphics(!high); setHigh(!high); }}>
              <Monitor size={15} /> Graphics · {high ? 'High' : 'Standard'}
            </button>
            <button className={option} aria-label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}>
              {muted ? <VolumeX size={16}/> : <Volume2 size={16}/>} {muted ? 'Muted' : 'Sound on'}
            </button>
          </div>
        </header>
        {choosing ? <section className="my-auto py-6 w-full max-w-[1030px] mx-auto">
          <div className={`${eyebrow} text-[#eac88b]`}>Leipalingis · {choices.find(choice => choice.id === mode)?.caption}</div>
          <div className="flex items-center gap-3 mt-2 mb-5">
            <h1 className="font-bold text-[clamp(28px,4vw,48px)] tracking-tight leading-none">Select your faction</h1>
          </div>
          <div role="radiogroup" aria-label="Player faction" className="grid gap-4 grid-cols-1 md:grid-cols-2">
            {FACTION_IDS.map(id => {
              const f = FACTIONS[id], selected = id === faction;
              return <button key={id} role="radio" aria-checked={selected} onClick={() => onFactionChange(id)}
                className={`min-w-0 text-left bg-[#0d1d24f5] border rounded-sm p-4 md:p-5 transition-colors ${selected ? 'border-[#f1c47b] shadow-[inset_0_3px_0_#f1c47b]' : 'border-[#45626b] hover:border-[#94aeb5]'}`}>
                <div className="flex items-center gap-3">
                  <span className="text-[#efc37f] text-xl">{f.emblem}</span>
                  <span className="text-lg md:text-xl font-bold tracking-tight">{f.name}</span>
                  <span className={`ml-auto w-5 h-5 shrink-0 border rounded-full flex items-center justify-center ${selected ? 'bg-[#f1c47b] border-[#f1c47b]' : 'border-[#6f8b92]'}`}>
                    {selected && <Check size={14} color="#0b181e" strokeWidth={3} />}
                  </span>
                </div>
                <div className="mt-3 mb-4 relative h-[130px] overflow-hidden rounded-sm"
                  style={{background:'radial-gradient(ellipse at 50% 85%,#576562 0%,#283e43 46%,#14282e 85%)'}}>
                  <FactionPreview faction={id} />
                </div>
                <p className="text-[13px] leading-5 text-[#b8cacf] min-h-10">{f.description}</p>
                <div className="border-t border-white/10 mt-4 pt-3 grid grid-cols-2 gap-2 text-[12px]">
                  {(['infantry', 'tank', 'apc', 'helicopter'] as const).map((type, i) =>
                    <span key={type}><span className="text-[10px] mr-2 text-[#87adb8] font-mono">{['INF','MBT','APC','AIR'][i]}</span>{f.units[type]}</span>)}
                </div>
              </button>;
            })}
          </div>
          <div className="mt-5 flex items-center flex-wrap gap-3">
            <button className={option} onClick={() => setChoosing(false)}><ArrowLeft size={16} /> Back</button>
            <span className="text-xs text-[#b5cdd1] grow">AI opponent: {FACTIONS[opposingFaction(faction)].name}</span>
            <button className={`${primary} w-full sm:w-56`} onClick={start}>DEPLOY <ArrowRight size={19}/></button>
          </div>
        </section> : <section className="my-auto py-10 max-w-[460px]">
          <div className={`${eyebrow} text-[#f3c885] flex items-center gap-2`}><MapPin size={14}/> Leipalingis · Lithuania</div>
          <h1 className="font-black uppercase tracking-[-.045em] leading-[.9] text-[clamp(50px,7vw,98px)] mt-5 mb-7 text-[#f0f3ed]">Field<br/>Command</h1>
          <div aria-label="Mission" className="flex flex-col gap-1">
            {choices.map(({id, name, caption, icon: Icon}) => <button key={id} aria-pressed={mode === id}
              onClick={() => setMode(id)} className={`flex gap-3 items-center border-l-2 px-4 py-3 text-left transition-colors
                ${mode === id ? 'bg-[#243c43e0] border-[#f1c47b]' : 'bg-[#12232bbd] border-[#375059] hover:bg-[#263f45c7]'}`}>
              <Icon size={16} className={mode === id ? 'text-[#efc37f]' : 'text-[#8fabb0]'} />
              <span className="grow text-[15px] sm:text-[17px] font-semibold">{name}</span>
              <span className="font-mono text-[10px] text-[#b4c9ce] uppercase tracking-wider">{caption}</span>
              {mode === id && <ChevronRight className="text-[#f1c47b]" size={17} />}
            </button>)}
          </div>
          <p className="text-sm text-[#c1d0d5] leading-[1.6] my-5 min-h-[4.8em]">
            {mode === 'defence' ? defenceMission.summary : mode === 'raas' ? 'Capture five objectives as they appear across the region. Hold ground and keep your units in the fight to drain the opposing team’s tickets.' : 'Choose a staging village and your starting force. Advance into Leipalingis and retake the town centre.'}
            {mode === 'defence' && <span className="block text-[#f1c47b] font-mono text-xs mt-2">120 infantry · 18 vehicles · Live FPS</span>}
          </p>
          <button className={`${primary} w-full sm:w-[260px]`} onClick={start}>DEPLOY <ArrowRight size={19} /></button>
        </section>}
        <footer className="flex flex-wrap gap-3 items-center justify-between text-[11px] text-[#9cb3b7]">
          <span className="flex items-center gap-2"><Users size={14}/> Single player · vs AI</span>
          <a className="hover:underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">Map data © OpenStreetMap contributors</a>
        </footer>
      </div>
    </div>
  </main>;
}
