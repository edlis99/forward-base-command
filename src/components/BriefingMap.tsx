import { memo, useEffect, useRef } from 'react';
import { MAP_COLS, MAP_ROWS } from '../game/constants';
import { geography } from '../game/maps/geography';
import { SETTLEMENTS } from '../game/maps/settlements';

/** The same geography as the playable region, without creating any simulation or WebGL resources. */
function draw(ctx: CanvasRenderingContext2D) {
  const scale = ctx.canvas.width / MAP_COLS;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#263f43';
  ctx.fillRect(0, 0, MAP_COLS, MAP_ROWS);
  ctx.lineJoin = ctx.lineCap = 'round';
  function path(points: number[][]) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
  }
  for (const area of geography.areas) {
    path(area.points);
    ctx.closePath();
    ctx.fillStyle = area.kind === 'water' ? '#122932' : area.kind === 'forest' ? '#172f34' : '#354e4a';
    ctx.fill();
    ctx.lineWidth = .16;
    ctx.strokeStyle = area.kind === 'water' ? '#568291' : '#62847a44';
    ctx.stroke();
  }
  // Draw contour lines by interpolating where a height band crosses each edge.
  const h = geography.heights;
  if (h) {
    const dx = MAP_COLS / (h.cols - 1), dy = MAP_ROWS / (h.rows - 1);
    ctx.lineWidth = .115;
    ctx.strokeStyle = '#bfd1b73a';
    ctx.beginPath();
    for (let y = 0; y < h.rows - 1; y++) for (let x = 0; x < h.cols - 1; x++) {
      const i = y * h.cols + x;
      const a = h.data[i], b = h.data[i + 1], c = h.data[i + h.cols + 1], d = h.data[i + h.cols];
      for (let k = Math.ceil(Math.min(a,b,c,d) / 2) * 2; k <= Math.max(a,b,c,d); k += 2) {
        let start = true;
        const edge = (px: number, py: number) => {
          if (start) ctx.moveTo((x + px) * dx, (y + py) * dy);
          else ctx.lineTo((x + px) * dx, (y + py) * dy);
          start = !start;
        };
        if ((a < k) !== (b < k)) edge((k - a) / (b - a), 0);
        if ((b < k) !== (c < k)) edge(1, (k - b) / (c - b));
        if ((c < k) !== (d < k)) edge((k - d) / (c - d), 1);
        if ((d < k) !== (a < k)) edge(0, (k - a) / (d - a));
      }
    }
    ctx.stroke();
  }
  for (const line of geography.streams) {
    path(line);
    ctx.strokeStyle = '#568291';
    ctx.lineWidth = 2.2 * geography.streamWidth; ctx.stroke();
    ctx.strokeStyle = '#122932';
    ctx.lineWidth = 2 * geography.streamWidth; ctx.stroke();
  }
  for (const road of geography.roads) {
    path(road.points);
    const major = road.class === 'primary' || road.class === 'secondary';
    ctx.strokeStyle = major ? '#e5c693b0' : road.class === 'track' ? '#adb59b44' : '#a9bdba88';
    ctx.lineWidth = major ? .5 : .21;
    ctx.stroke();
  }
  ctx.fillStyle = '#cfcec0aa';
  for (const [x, y] of geography.buildings) ctx.fillRect(x, y, .49, .31);
  ctx.strokeStyle = '#c9e6d832'; ctx.lineWidth = .15; ctx.beginPath();
  for (let x = 0; x < MAP_COLS; x += 22) { ctx.moveTo(x, 0); ctx.lineTo(x, MAP_ROWS); }
  for (let y = 0; y < MAP_ROWS; y += 22) { ctx.moveTo(0, y); ctx.lineTo(MAP_COLS, y); }
  ctx.stroke();
  for (const town of SETTLEMENTS) {
    const key = town.id === 'leipalingis';
    const {x, y} = town;
    if (key) {
      ctx.strokeStyle = '#ffd587'; ctx.lineWidth = .48;
      ctx.beginPath(); ctx.arc(x, y, 15, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#ffc66c22'; ctx.fill();
      ctx.setLineDash([1, 1]); ctx.beginPath(); ctx.arc(x, y, 18, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.fillStyle = key ? '#ffda92' : '#cdded6';
    ctx.beginPath(); ctx.arc(x, y, key ? 1.7 : .79, 0, Math.PI * 2); ctx.fill();
    ctx.font = key ? 'bold 5px sans-serif' : '3.2px monospace';
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#14252a'; ctx.lineWidth = 1.7;
    const label = town.name.toUpperCase(), top = y - (key ? 21 : 3.2);
    ctx.strokeText(label, x, top);
    ctx.fillText(label, x, top);
  }
}

export const BriefingMap = memo(function BriefingMap() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!window.CanvasRenderingContext2D) return;
    const ctx = canvas.current?.getContext('2d');
    if (ctx) draw(ctx);
  }, []);
  return <div aria-hidden className="absolute inset-0 pointer-events-none overflow-hidden">
    <canvas ref={canvas} width={MAP_COLS * 5} height={MAP_ROWS * 5}
      style={{width: 'max(113vw, 150vh)'}} className="absolute max-w-none left-[72%] top-[51%] -translate-x-1/2 -translate-y-1/2" />
    <div className="absolute inset-0" style={{background:'linear-gradient(90deg,#08131bf7 0%,#09151af0 20%,#09151ab5 42%,#07131625 70%), linear-gradient(0deg,#071218dc,transparent 35%,transparent 72%,#07121892)'}} />
  </div>;
});
