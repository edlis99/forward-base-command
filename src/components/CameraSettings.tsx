import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Camera, X } from 'lucide-react';
import { CLASSIC_TILT, DEFAULT_TILT, MAX_TILT, MIN_TILT, clampTilt, saveTilt } from '../scene3d/cameraTilt';

const presets = [['Low', MIN_TILT], ['Angled', DEFAULT_TILT], ['Classic', CLASSIC_TILT], ['High', MAX_TILT]] as const;

export function CameraSettings({ tilt }: { tilt: MutableRefObject<number> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(tilt.current);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const shortcuts = (event: KeyboardEvent) => {
      if (open && event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || (event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, select, [contenteditable=true]'))) return;
      if (event.key === '[' || event.key === ']') {
        event.preventDefault();
        setValue(old => clampTilt(old + (event.key === '[' ? -5 : 5)));
      }
    };
    window.addEventListener('keydown', shortcuts, true);
    if (open) document.addEventListener('pointerdown', closeOutside);
    return () => {
      window.removeEventListener('keydown', shortcuts, true);
      document.removeEventListener('pointerdown', closeOutside);
    };
  }, [open]);
  useEffect(() => {
    if (value !== tilt.current) { tilt.current = value; saveTilt(value); }
  }, [value, tilt]);
  return <div ref={root} style={{ bottom: 'calc(var(--hud-bottom) + 47px)' }}
    className="absolute left-3 z-20 font-mono text-[11px] text-[#d2e0e4]">
    <button ref={trigger} aria-label="Camera settings" aria-expanded={open} aria-controls={open ? 'camera-panel' : undefined}
      onClick={() => setOpen(!open)} title="Camera tilt [ / ]"
      className="flex items-center gap-1.5 px-2 h-8 rounded-sm border border-[#547078] bg-[#0b181ee6] hover:bg-[#243f48]">
      <Camera size={14} /> Camera <span className="text-[#87d7fa]">{value}°</span>
    </button>
    {open && <div id="camera-panel" role="group" aria-label="Camera angle"
      style={{ width: 'min(272px, 100vw - 24px)', maxHeight: 'calc(100dvh - 78px)' }}
      className="absolute left-0 overflow-y-auto rounded border border-[#547078] bg-[#0b181efa] p-3 shadow-xl">
      <div className="flex items-center justify-between">
        <label htmlFor="camera-pitch" className="uppercase tracking-widest">Camera tilt</label>
        <button aria-label="Close camera settings" className="p-1 hover:bg-white/15" onClick={() => setOpen(false)}><X size={15}/></button>
      </div>
      <input id="camera-pitch" type="range" min={MIN_TILT} max={MAX_TILT} value={value}
        aria-valuetext={value + ' degrees'} className="w-full h-8 touch-pan-y accent-[#87d7fa]"
        onChange={event => setValue(event.target.valueAsNumber)} />
      <div className="grid grid-cols-4 gap-1">{presets.map(([label, angle]) =>
        <button key={label} aria-label={label} aria-pressed={angle === value} onClick={() => setValue(angle)}
          className="py-1 rounded-sm border border-[#41565e] hover:bg-white/10 aria-pressed:bg-[#264655] aria-pressed:border-[#87d7fa]">
          {label}<span className="block text-[#87d7fa]">{angle}°</span>
        </button>)}</div>
      <p className="mt-2 text-[#adc2c8]">Low angles lift as you zoom out.</p>
    </div>}
  </div>;
}
