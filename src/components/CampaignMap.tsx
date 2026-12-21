import { useEffect, useRef } from 'react';
import { GameState, InputState } from '../game/types';
import { CELL_SIZE } from '../game/constants';
import { drawCampaignMap, regionView, townView } from '../game/maps/drawCampaignMap';
import { cameraView } from '../scene3d/cameraView';

export function CampaignMap({ gameStateRef, inputRef }: { gameStateRef: React.MutableRefObject<GameState>; inputRef: React.MutableRefObject<InputState> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = gameStateRef.current.defence ? townView : regionView;
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!;
    const background = document.createElement('canvas'); background.width = canvas.width; background.height = canvas.height;
    drawCampaignMap(background.getContext('2d')!, gameStateRef.current.terrain, canvas.width, canvas.height, view === regionView, view);
    const mapX = (x: number) => (x - view.x) / view.cols * canvas.width;
    const mapY = (z: number) => (z - view.z) / view.rows * canvas.height;
    const paint = () => {
      ctx.drawImage(background, 0, 0);
      for (const point of gameStateRef.current.capturePoints) {
        const x = mapX(point.pos.x / CELL_SIZE);
        const y = mapY(point.pos.y / CELL_SIZE);
        if (view === townView) {
          ctx.beginPath();
          ctx.arc(x, y, point.radius / CELL_SIZE / view.cols * canvas.width, 0, Math.PI * 2);
          ctx.lineWidth = 3;
          ctx.strokeStyle = point.owner === 'player' ? '#83d9ff' : '#ff967a';
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(x, y - 10); ctx.lineTo(x + 9, y); ctx.lineTo(x, y + 10); ctx.lineTo(x - 9, y); ctx.closePath();
        ctx.lineWidth = 5; ctx.strokeStyle = '#0a181e'; ctx.stroke();
        ctx.fillStyle = point.owner === 'player' ? '#83d9ff' : point.owner === 'enemy' ? '#ff967a' : '#f5cb79';
        ctx.fill();
      }
      for (const u of gameStateRef.current.units) {
        if (!u.alive || u.insideOf || (u.team === 'enemy' && !u.spottedByEnemy)) continue;
        ctx.fillStyle = u.team === 'player' ? u.selected ? '#ffffff' : '#72dcfe' : '#f09b82';
        const x = mapX(u.pos.x / CELL_SIZE), y = mapY(u.pos.y / CELL_SIZE);
        ctx.beginPath(); ctx.arc(x, y, u.selected ? 4 : 3, 0, Math.PI * 2); ctx.fill();
      }
      // The part of the map in view: the camera's outline on the ground (a
      // trapezoid, as the camera looks at the land at an angle; it turns with the view).
      const corners = cameraView.corners;
      if (corners.length === 4) {
        ctx.beginPath();
        corners.forEach((c, i) => {
          const x = mapX(c.x), y = mapY(c.z);
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(240, 236, 214, 0.12)'; ctx.fill();
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(12, 20, 16, 0.85)'; ctx.lineWidth = 4; ctx.stroke();
        ctx.strokeStyle = '#f4efd8'; ctx.lineWidth = 2; ctx.stroke();
      }
    };
    // Match the battle tick rate instead of copying the entire map at the monitor refresh rate.
    let frame = 0, last = -Infinity;
    const loop = (now: number) => {
      if (now - last >= 49) { paint(); last = now; }
      frame = requestAnimationFrame(loop);
    };
    loop(0);
    return () => cancelAnimationFrame(frame);
  }, [gameStateRef, view]);
  // Click to look there; hold and drag to pan the view across the map.
  const dragging = useRef(false);
  const focusAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    inputRef.current.cameraFocus = {
      x: (view.x + Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * view.cols) * CELL_SIZE,
      y: (view.z + Math.max(0, Math.min(1, (e.clientY - box.top) / box.height)) * view.rows) * CELL_SIZE,
    };
  };
  return <div style={{bottom: 'calc(var(--hud-bottom) + 10px)', width: 'min(28vw, 33vh, 244px)'}}
    className="absolute right-3 rounded-sm border border-[#547078] bg-[#0b181eef] p-1 font-mono text-[10px] text-[#d2e0e4] shadow-md">
    <div className="flex justify-between px-1 mb-1"><span>LEIPALINGIS</span><span>N ↑</span></div>
    <canvas ref={ref} width={520} height={378} aria-label="Leipalingis tactical region map" className="block w-full cursor-crosshair touch-none"
      onPointerDown={e => { if (e.button !== 0) return; dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); focusAt(e); }}
      onPointerMove={e => { if (dragging.current) focusAt(e); }}
      onPointerUp={e => { dragging.current = false; e.currentTarget.releasePointerCapture(e.pointerId); }}
      onPointerCancel={() => { dragging.current = false; }} />
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="text-[9px] opacity-80">© OpenStreetMap contributors</a>
  </div>;
}
