// Frostline Curling — all artwork is drawn in code on a 1280x720 canvas:
// pebbled ice, painted house, granite stones with rotating handles, brush
// trails, top-down sweepers, trajectory guide and the full HUD (end, hammer,
// score, per-end scoreboard, stones remaining). No images, no fonts, no
// network — the sheet is pre-rendered once to an offscreen canvas.

import { SHEET, VIEW, clamp, makeRng } from './physics.js';

export const TEAM_STYLE = Object.freeze({
  crimson: { name: 'Crimson', short: 'YOU', main: '#d7263d', dark: '#8f1224', light: '#ff7a8a' },
  azure: { name: 'Azure', short: 'AZURE', main: '#1d7fe0', dark: '#0f4d8f', light: '#7cc0ff' },
});

const FONT = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
let sheetCache = null;

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(ctx, str, x, y, size, color, align = 'left', weight = 600, spacing = 0) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (spacing && 'letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(str, x, y);
  if (spacing && 'letterSpacing' in ctx) ctx.letterSpacing = '0px';
}

/** Pre-render the static rink: boards, ice, pebble, house, lines, hack. */
function renderSheet() {
  const c = document.createElement('canvas');
  c.width = VIEW.width * 2; c.height = VIEW.height * 2;
  const ctx = c.getContext('2d');
  ctx.scale(2, 2);
  const S = SHEET;
  const rng = makeRng('frostline-ice');

  // Arena surround.
  const bg = ctx.createLinearGradient(0, 0, 0, VIEW.height);
  bg.addColorStop(0, '#0a1526'); bg.addColorStop(0.5, '#10233d'); bg.addColorStop(1, '#0a1526');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, VIEW.width, VIEW.height);

  // Advertising boards above and below the sheet (original club marks).
  const boards = [
    ['FROSTLINE', 'NORTH POND CURLING CLUB', 'EST. 1962', 'SWEEP HARD', 'FROSTLINE'],
    ['HOUSE OF STONE', 'GRANITE & ICE', 'NORTH POND', 'DRAW WEIGHT', 'FROSTLINE'],
  ];
  [S.top - 15, S.bottom + 3].forEach((y, row) => {
    const w = (S.right - S.left) / 5;
    boards[row].forEach((label, i) => {
      const x = S.left + i * w;
      ctx.fillStyle = i % 2 ? '#14304f' : '#e8eef4';
      ctx.fillRect(x + 1, y, w - 2, 12);
      text(ctx, label, x + w / 2, y + 6.5, 8, i % 2 ? '#bcd6f2' : '#274b73', 'center', 700, 1.5);
    });
  });

  // Ice slab with soft sheen.
  const ice = ctx.createLinearGradient(S.left, S.top, S.right, S.bottom);
  ice.addColorStop(0, '#e9f2f8'); ice.addColorStop(0.45, '#d7e7f2');
  ice.addColorStop(0.75, '#e3eef7'); ice.addColorStop(1, '#cfdfec');
  ctx.fillStyle = ice;
  rr(ctx, S.left, S.top, S.right - S.left, S.bottom - S.top, 10);
  ctx.fill();
  ctx.save();
  rr(ctx, S.left, S.top, S.right - S.left, S.bottom - S.top, 10);
  ctx.clip();

  // Frozen-in skate scratches and slide paths.
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  for (let i = 0; i < 46; i++) {
    ctx.lineWidth = 0.7 + rng() * 1.1;
    ctx.beginPath();
    const x = S.left + rng() * (S.right - S.left);
    const y = S.top + rng() * (S.bottom - S.top);
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 60 + rng() * 180, y + (rng() - 0.5) * 60,
      x + 140 + rng() * 260, y + (rng() - 0.5) * 90);
    ctx.stroke();
  }
  // Centre slide lane, worn slightly brighter.
  const lane = ctx.createLinearGradient(0, S.cy - 70, 0, S.cy + 70);
  lane.addColorStop(0, 'rgba(255,255,255,0)');
  lane.addColorStop(0.5, 'rgba(255,255,255,0.28)');
  lane.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = lane;
  ctx.fillRect(S.left, S.cy - 70, S.right - S.left, 140);

  // The house: 12ft blue, 8ft white, 4ft red, button.
  const ring = (r, color) => {
    ctx.beginPath(); ctx.arc(S.teeX, S.cy, r, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
  };
  ring(S.houseR, '#2b6cb0');
  ring(S.houseR * 0.667, '#f4f8fb');
  ring(S.houseR * 0.333, '#c53030');
  ring(19, '#f4f8fb');
  ring(7, '#2b6cb0');
  // Paint wear on the rings.
  for (let i = 0; i < 500; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * S.houseR;
    ctx.fillStyle = `rgba(255,255,255,${0.05 + rng() * 0.12})`;
    ctx.fillRect(S.teeX + Math.cos(a) * r, S.cy + Math.sin(a) * r, 2, 2);
  }

  // Lines.
  const vline = (x, color, w, dash = []) => {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(x, S.top + 4); ctx.lineTo(x, S.bottom - 4); ctx.stroke();
    ctx.setLineDash([]);
  };
  // Centre line (hack to house) and tee line.
  ctx.strokeStyle = 'rgba(43,108,176,0.55)'; ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath(); ctx.moveTo(S.left + 8, S.cy); ctx.lineTo(S.backX, S.cy); ctx.stroke();
  ctx.setLineDash([]);
  vline(S.teeX, 'rgba(43,108,176,0.65)', 2);
  vline(S.hogNearX, '#c53030', 5);
  vline(S.hogFarX, '#c53030', 5);
  vline(S.backX, 'rgba(43,108,176,0.8)', 3);
  // Side lines.
  ctx.strokeStyle = 'rgba(43,108,176,0.75)'; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(S.left + 4, S.top + 5); ctx.lineTo(S.right - 4, S.top + 5);
  ctx.moveTo(S.left + 4, S.bottom - 5); ctx.lineTo(S.right - 4, S.bottom - 5);
  ctx.stroke();
  // Hog-line labels.
  text(ctx, 'HOG LINE', S.hogFarX, S.top + 18, 10, 'rgba(160,30,40,0.75)', 'center', 700, 2);
  text(ctx, 'HOG LINE', S.hogNearX, S.bottom - 18, 10, 'rgba(160,30,40,0.6)', 'center', 700, 2);
  text(ctx, 'TEE LINE', S.teeX, S.top + 18, 10, 'rgba(39,75,115,0.7)', 'center', 700, 2);
  text(ctx, 'BACK LINE', S.backX - 4, S.bottom - 18, 10, 'rgba(39,75,115,0.7)', 'right', 700, 2);

  // The hack: two rubber footholds left of the delivery point.
  for (const dy of [-17, 17]) {
    ctx.fillStyle = '#2b3440';
    rr(ctx, S.hackX - 34, S.cy + dy - 8, 30, 16, 4); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    rr(ctx, S.hackX - 34, S.cy + dy - 8, 30, 5, 3); ctx.fill();
  }
  text(ctx, 'HACK', S.hackX - 19, S.cy - 44, 10, 'rgba(39,75,115,0.65)', 'center', 700, 2);

  // Pebbled ice texture over everything.
  for (let i = 0; i < 3400; i++) {
    const x = S.left + rng() * (S.right - S.left);
    const y = S.top + rng() * (S.bottom - S.top);
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.20)' : 'rgba(120,160,195,0.14)';
    ctx.beginPath(); ctx.arc(x, y, 0.6 + rng() * 1.3, 0, Math.PI * 2); ctx.fill();
  }
  // Frost creeping in from the corners.
  for (const [x, y] of [[S.left, S.top], [S.right, S.top], [S.left, S.bottom], [S.right, S.bottom]]) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, 190);
    g.addColorStop(0, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(S.left, S.top, S.right - S.left, S.bottom - S.top);
  }
  ctx.restore();

  // Sheet frame.
  ctx.strokeStyle = 'rgba(140,190,235,0.5)'; ctx.lineWidth = 2;
  rr(ctx, S.left, S.top, S.right - S.left, S.bottom - S.top, 10); ctx.stroke();
  return c;
}

function drawStone(ctx, s, opts = {}) {
  const r = SHEET.stoneR;
  const style = TEAM_STYLE[s.team];
  // Soft shadow.
  ctx.beginPath();
  ctx.ellipse(s.x + 3, s.y + 5, r * 1.02, r * 0.92, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,45,75,0.30)'; ctx.fill();
  // Granite body.
  const g = ctx.createRadialGradient(s.x - r * 0.4, s.y - r * 0.45, r * 0.15, s.x, s.y, r);
  g.addColorStop(0, '#e8edf1'); g.addColorStop(0.55, '#aeb9c2'); g.addColorStop(1, '#6e7b87');
  ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(40,55,70,0.55)'; ctx.lineWidth = 1; ctx.stroke();
  // Speckles rotate with the stone so its spin is visible.
  ctx.save();
  ctx.beginPath(); ctx.arc(s.x, s.y, r - 1, 0, Math.PI * 2); ctx.clip();
  ctx.translate(s.x, s.y); ctx.rotate(s.angle);
  const rng = makeRng(`stone-${s.id}`);
  for (let i = 0; i < 26; i++) {
    const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * (r - 3);
    ctx.fillStyle = rng() > 0.5 ? 'rgba(60,75,90,0.5)' : 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 0.8 + rng() * 1.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // Running band highlight.
  ctx.beginPath(); ctx.arc(s.x, s.y, r - 2.5, Math.PI * 0.9, Math.PI * 1.55);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2; ctx.stroke();
  // Handle: coloured saddle + grip, rotating with the stone.
  ctx.save();
  ctx.translate(s.x, s.y); ctx.rotate(s.angle);
  ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  ctx.fillStyle = style.main; ctx.fill();
  ctx.strokeStyle = style.dark; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, r * 0.62, Math.PI * 1.05, Math.PI * 1.6);
  ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 2.4; ctx.stroke();
  // Grip bar across the saddle.
  ctx.fillStyle = style.dark;
  rr(ctx, -r * 0.58, -3.2, r * 1.16, 6.4, 3.2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  rr(ctx, -r * 0.58, -3.2, r * 1.16, 2.2, 1.1); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2);
  ctx.fillStyle = '#e9eef3'; ctx.fill();
  ctx.restore();
  if (opts.counting) {
    ctx.beginPath(); ctx.arc(s.x, s.y, r + 5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(245,183,49,0.95)'; ctx.lineWidth = 2.4;
    ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
  }
  if (opts.active) {
    ctx.beginPath(); ctx.arc(s.x, s.y, r + 4, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.6; ctx.stroke();
  }
}

/** Brush trail: polished streaks left on the pebble where sweeping happened. */
function drawTrail(ctx, trail) {
  if (!trail || trail.length < 2) return;
  ctx.lineCap = 'round';
  for (let i = 1; i < trail.length; i++) {
    const p = trail[i - 1], q = trail[i];
    const a = clamp(q.strength, 0, 1) * clamp(1 - q.age / 14, 0, 1);
    if (a <= 0.01) continue;
    ctx.strokeStyle = `rgba(255,255,255,${0.5 * a})`;
    ctx.lineWidth = 34;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    ctx.strokeStyle = `rgba(140,200,245,${0.65 * a})`;
    ctx.lineWidth = 3;
    for (const off of [-9, 0, 9]) {
      ctx.beginPath(); ctx.moveTo(p.x, p.y + off); ctx.lineTo(q.x, q.y + off); ctx.stroke();
    }
  }
}

/** Two top-down sweepers working the brush in front of the stone. */
function drawSweepers(ctx, sw, time) {
  if (!sw) return;
  const style = TEAM_STYLE[sw.team];
  const dirx = sw.dirX, diry = sw.dirY;
  const px = -diry, py = dirx; // perpendicular
  const frontX = sw.x + dirx * (SHEET.stoneR + 13);
  const frontY = sw.y + diry * (SHEET.stoneR + 13);
  const scrub = Math.sin(time * 26) * 9 * sw.intensity;
  for (const side of [-1, 1]) {
    const bx = sw.x + dirx * 2 + px * side * 44;
    const by = sw.y + diry * 2 + py * side * 44;
    // Brush handle from hands to the scrubbing head.
    const hx = frontX + px * scrub + px * side * 7;
    const hy = frontY + py * scrub + py * side * 7;
    ctx.strokeStyle = '#5a4632'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(hx, hy); ctx.stroke();
    // Brush head.
    ctx.save();
    ctx.translate(hx, hy); ctx.rotate(Math.atan2(diry, dirx));
    ctx.fillStyle = style.dark;
    rr(ctx, -4, -15, 8, 30, 3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (let i = -12; i <= 12; i += 4) ctx.fillRect(3, i, 3, 2);
    ctx.restore();
    // Body from above: shoulders, jacket, head with team hat.
    ctx.beginPath(); ctx.ellipse(bx + 2, by + 4, 15, 12, Math.atan2(diry, dirx), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20,45,75,0.28)'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(bx, by, 15, 12, Math.atan2(diry, dirx), 0, Math.PI * 2);
    ctx.fillStyle = '#1d3350'; ctx.fill();
    ctx.strokeStyle = style.main; ctx.lineWidth = 3.4; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(bx, by, 15, 12, Math.atan2(diry, dirx), Math.PI * 0.7, Math.PI * 1.5);
    ctx.strokeStyle = style.light; ctx.lineWidth = 3; ctx.stroke();
    ctx.beginPath(); ctx.arc(bx + dirx * 3, by + diry * 3, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#e8b98d'; ctx.fill();
    ctx.beginPath(); ctx.arc(bx + dirx * 3, by + diry * 3, 7, Math.PI * 0.9, Math.PI * 2.05);
    ctx.fillStyle = style.main; ctx.fill();
  }
  if (sw.intensity > 0.15) {
    text(ctx, 'SWEEP!', sw.x, sw.y - 68, 15, '#ffffff', 'center', 800, 2);
    ctx.font = `800 15px ${FONT}`;
    ctx.strokeStyle = 'rgba(15,40,70,0.65)'; ctx.lineWidth = 3;
    ctx.strokeText('SWEEP!', sw.x, sw.y - 68);
    ctx.fillStyle = '#fff'; ctx.fillText('SWEEP!', sw.x, sw.y - 68);
  }
}

function drawTrajectory(ctx, aim) {
  if (!aim || !aim.path || aim.path.length < 2) return;
  const pts = aim.path;
  for (let i = 1; i < pts.length; i++) {
    const t = i / pts.length;
    ctx.beginPath();
    ctx.arc(pts[i].x, pts[i].y, 3.4 - t * 1.4, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${0.9 - t * 0.45})`;
    ctx.fill();
    ctx.strokeStyle = 'rgba(30,70,115,0.55)'; ctx.lineWidth = 0.8; ctx.stroke();
  }
  const end = pts[pts.length - 1];
  if (aim.contact) {
    ctx.beginPath(); ctx.arc(end.x, end.y, 13, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(245,183,49,0.95)'; ctx.lineWidth = 2.6; ctx.stroke();
    text(ctx, 'CONTACT', end.x, end.y - 26, 10, '#8a5a00', 'center', 800, 1.5);
  } else {
    ctx.strokeStyle = 'rgba(30,70,115,0.85)'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(end.x - 8, end.y - 8); ctx.lineTo(end.x + 8, end.y + 8);
    ctx.moveTo(end.x + 8, end.y - 8); ctx.lineTo(end.x - 8, end.y + 8);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(end.x, end.y, SHEET.stoneR, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(30,70,115,0.4)'; ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
  }
}

function hammerIcon(ctx, x, y, color) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(-0.6);
  ctx.fillStyle = color;
  rr(ctx, -2, -3, 4, 15, 2); ctx.fill();          // handle
  rr(ctx, -8, -10, 16, 8, 2); ctx.fill();          // head
  ctx.restore();
}

function teamPanel(ctx, x, team, view) {
  const style = TEAM_STYLE[team];
  const isTurn = view.turnTeam === team && view.phase !== 'title';
  ctx.fillStyle = isTurn ? 'rgba(38,74,118,0.95)' : 'rgba(19,40,66,0.88)';
  rr(ctx, x, 10, 208, 68, 10); ctx.fill();
  ctx.strokeStyle = isTurn ? style.light : 'rgba(120,170,220,0.35)';
  ctx.lineWidth = isTurn ? 2.2 : 1.2; ctx.stroke();
  ctx.fillStyle = style.main;
  rr(ctx, x + 12, 22, 16, 16, 8); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.4; ctx.stroke();
  const label = team === 'crimson' ? 'YOU · CRIMSON' : 'AZURE · CPU';
  text(ctx, label, x + 36, 30, 14, '#eaf3fc', 'left', 800, 0.6);
  if (view.hammer === team) {
    hammerIcon(ctx, x + 44, 58, '#f5b731');
    text(ctx, 'HAMMER', x + 58, 58, 11, '#f5b731', 'left', 800, 1.2);
  } else {
    text(ctx, 'throws first', x + 36, 58, 11, 'rgba(190,215,240,0.75)', 'left', 600);
  }
  text(ctx, String(view.score[team]), x + 196, 38, 34, '#ffffff', 'right', 800);
  // Stones remaining as pips.
  for (let i = 0; i < 8; i++) {
    ctx.beginPath(); ctx.arc(x + 120 + i * 11, 64, 4, 0, Math.PI * 2);
    ctx.fillStyle = i < view.stonesLeft[team] ? style.light : 'rgba(255,255,255,0.16)';
    ctx.fill();
  }
}

function scoreboard(ctx, view) {
  const x = 806, y = 10, w = 458, h = 68;
  ctx.fillStyle = 'rgba(19,40,66,0.88)';
  rr(ctx, x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(120,170,220,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
  const ends = Math.max(view.ends, view.endScores.length);
  const labelW = 52, totalW = 46;
  const cellW = (w - labelW - totalW - 16) / ends;
  text(ctx, 'END', x + 10, y + 16, 10, 'rgba(170,205,240,0.8)', 'left', 700, 1);
  for (let e = 0; e < ends; e++) {
    const cx = x + labelW + e * cellW + cellW / 2;
    const current = e === view.end - 1;
    if (current) {
      ctx.fillStyle = 'rgba(245,183,49,0.18)';
      rr(ctx, x + labelW + e * cellW + 1, y + 6, cellW - 2, h - 12, 5); ctx.fill();
    }
    text(ctx, e >= view.ends ? 'X' : String(e + 1), cx, y + 16, 11,
      current ? '#f5b731' : 'rgba(200,225,250,0.85)', 'center', 800);
  }
  text(ctx, 'TOT', x + w - totalW / 2 - 4, y + 16, 10, 'rgba(170,205,240,0.8)', 'center', 700, 1);
  ['crimson', 'azure'].forEach((team, row) => {
    const cy = y + 38 + row * 20;
    ctx.fillStyle = TEAM_STYLE[team].main;
    ctx.beginPath(); ctx.arc(x + 16, cy, 5.5, 0, Math.PI * 2); ctx.fill();
    text(ctx, team === 'crimson' ? 'YOU' : 'AZR', x + 26, cy, 10, '#dcecf9', 'left', 700);
    for (let e = 0; e < ends; e++) {
      const cx = x + labelW + e * cellW + cellW / 2;
      const entry = view.endScores[e];
      const v = entry ? entry[team] : null;
      text(ctx, v == null ? '·' : String(v), cx, cy, 13,
        v ? '#ffffff' : 'rgba(170,205,240,0.45)', 'center', v ? 800 : 600);
    }
    text(ctx, String(view.score[team]), x + w - totalW / 2 - 4, cy, 15, '#ffffff', 'center', 800);
  });
}

export function weightLabel(power) {
  if (power < 0.285) return 'Hog-line danger';
  if (power < 0.355) return 'Guard weight';
  if (power < 0.445) return 'Draw weight';
  if (power < 0.58) return 'Takeout weight';
  if (power < 0.72) return 'Firm takeout';
  return 'Peel weight';
}

function bottomBar(ctx, view) {
  const y = 634;
  ctx.fillStyle = 'rgba(13,30,52,0.94)';
  rr(ctx, 54, y, 1172, 72, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(120,170,220,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
  text(ctx, view.message || '', 74, y + 24, 17, '#f2f8ff', 'left', 700);
  text(ctx, view.subMessage || '', 74, y + 50, 12.5, 'rgba(180,212,242,0.88)', 'left', 500);

  // Power meter with weight zones.
  const mx = 618, mw = 330, my = y + 30;
  text(ctx, 'POWER', mx, y + 14, 10, 'rgba(170,205,240,0.85)', 'left', 800, 1.6);
  const zones = [
    [0, 0.285, '#7a2a33'], [0.285, 0.355, '#2e6f8e'], [0.355, 0.445, '#2e8e5b'],
    [0.445, 0.58, '#c9862b'], [0.58, 1, '#a03d2d'],
  ];
  for (const [a, b, color] of zones) {
    ctx.fillStyle = color;
    ctx.fillRect(mx + a * mw, my, (b - a) * mw, 14);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 1;
  ctx.strokeRect(mx, my, mw, 14);
  const p = clamp(view.power ?? 0.4, 0, 1);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(mx + p * mw, my - 5); ctx.lineTo(mx + p * mw - 6, my - 14);
  ctx.lineTo(mx + p * mw + 6, my - 14); ctx.closePath(); ctx.fill();
  ctx.fillRect(mx + p * mw - 1.5, my - 2, 3, 18);
  text(ctx, `${Math.round(p * 100)}% · ${weightLabel(p)}`, mx + mw / 2, my + 30, 12,
    '#eaf3fc', 'center', 700);
  for (const [v, label] of [[0.29, 'HOG'], [0.4, 'DRAW'], [0.51, 'HIT']]) {
    text(ctx, label, mx + v * mw, y + 14, 9, 'rgba(200,225,250,0.65)', 'center', 700, 1);
  }

  // Spin + sweep readouts.
  const sx = 978;
  const spin = view.spin ?? 1;
  text(ctx, spin > 0 ? 'IN-TURN ↻' : 'OUT-TURN ↺', sx, y + 20, 15,
    spin > 0 ? '#ffb3ba' : '#a8d4ff', 'left', 800);
  text(ctx, spin > 0 ? 'curls right · Q/E' : 'curls left · Q/E', sx, y + 42, 11.5,
    'rgba(180,212,242,0.88)', 'left', 500);
  const sweep = clamp(view.sweepIntensity ?? 0, 0, 1);
  text(ctx, 'SWEEP', sx + 148, y + 14, 10, 'rgba(170,205,240,0.85)', 'left', 800, 1.6);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  rr(ctx, sx + 148, y + 24, 96, 10, 5); ctx.fill();
  if (sweep > 0.02) {
    ctx.fillStyle = sweep > 0.7 ? '#f5b731' : '#57c785';
    rr(ctx, sx + 148, y + 24, 96 * sweep, 10, 5); ctx.fill();
  }
  text(ctx, view.muted ? 'SOUND OFF · M' : 'SOUND ON · M', sx + 148, y + 52, 10.5,
    'rgba(180,212,242,0.8)', 'left', 600);
}

/** Draw the whole frame from a plain view object (see main.js). */
export function drawScene(ctx, view, time = 0) {
  if (!sheetCache) sheetCache = renderSheet();
  ctx.drawImage(sheetCache, 0, 0, VIEW.width, VIEW.height);

  // Title block, top-left.
  text(ctx, 'FROSTLINE', 16, 30, 21, '#ffffff', 'left', 800, 2.5);
  text(ctx, 'C U R L I N G', 17, 56, 12, '#9fc6ee', 'left', 700);
  text(ctx, view.difficultyLabel ? `${view.ends} ends · ${view.difficultyLabel}` : '',
    17, 74, 10.5, 'rgba(170,205,240,0.8)', 'left', 600);

  teamPanel(ctx, 168, 'crimson', view);
  teamPanel(ctx, 388, 'azure', view);

  // Centre: end + turn.
  ctx.fillStyle = 'rgba(19,40,66,0.88)';
  rr(ctx, 606, 10, 190, 68, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(120,170,220,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
  const endLabel = view.end > view.ends ? `EXTRA END` : `END ${view.end} OF ${view.ends}`;
  text(ctx, endLabel, 701, 30, 17, '#ffffff', 'center', 800, 1);
  const turnText = view.phase === 'title' ? 'Ready when you are'
    : view.phase === 'endResult' ? 'End complete'
    : view.phase === 'matchResult' ? 'Match complete'
    : view.turnTeam === 'crimson' ? 'Your stone' : 'Azure to throw';
  text(ctx, turnText, 701, 54, 13,
    view.turnTeam === 'crimson' ? '#ffb3ba' : '#a8d4ff', 'center', 700);
  hammerIcon(ctx, 634, 66, '#f5b731');
  text(ctx, `${TEAM_STYLE[view.hammer].name} has hammer`, 716, 66, 10.5,
    'rgba(245,183,49,0.95)', 'center', 700);

  scoreboard(ctx, view);
  drawTrail(ctx, view.trail);
  drawTrajectory(ctx, view.aim);
  const counting = new Set(view.countingIds || []);
  for (const s of view.stones) {
    if (!s.inPlay && !view.showOutStones) continue;
    drawStone(ctx, s, { counting: counting.has(s.id), active: s.id === view.activeStoneId });
  }
  drawSweepers(ctx, view.sweepers, time);
  bottomBar(ctx, view);
}
