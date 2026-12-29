// Frostline Curling — game controller.
//
// A complete match against the Azure AI: title screen with match length and
// difficulty, mouse aim with a physics-true trajectory guide, hold-to-charge
// power, in-turn/out-turn spin, sweeping by wiggling the mouse (or holding
// Space / mouse button), full end scoring with hammer passing, extra ends
// on a tie, pause, help and synthesized sound. The simulation itself lives
// in physics.js, the opponent in ai.js, all drawing in render.js.
//
// Screenshot scenes for the entry dossier: ?shot=title|aim|sweep|score
// render deterministic frozen states (seeded stones, brush trail, HUD).

import {
  SHEET, PHYS, STONES_PER_END, anyMoving, clamp, makeRng, makeStone,
  nextHammer, otherTeam, powerToSpeed, scoreEnd, settleStones, simulateShot,
  speedOf, stepStones, throwOrder,
} from './physics.js';
import { DIFFICULTIES, chooseShot, sweepIntensityFor } from './ai.js';
import { TEAM_STYLE, drawScene, weightLabel } from './render.js';
import { SoundEngine } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
ctx.scale(2, 2); // canvas backing store is 2560x1440, logic is 1280x720
const overlay = document.getElementById('overlay');
const sound = new SoundEngine();

const G = {
  phase: 'title', // title | aim | charging | sliding | aiThink | endResult | matchResult
  paused: false,
  helpReturn: null,
  shotMode: null,
  ends: 4,
  difficulty: 'club',
  end: 1,
  hammer: 'crimson',
  pendingHammer: 'crimson',
  score: { crimson: 0, azure: 0 },
  endScores: [],
  stones: [],
  stonesLeft: { crimson: STONES_PER_END, azure: STONES_PER_END },
  order: throwOrder('crimson'),
  throwIndex: 0,
  aimAngle: 0,
  power: 0.4,          // preset power (arrows / wheel / Enter)
  chargePower: 0.4,
  chargeDir: 1,
  spin: 1,
  activeStone: null,
  contactMade: false,
  sweepIntensity: 0,
  sweepInput: 0,
  holdSweep: false,
  spaceHeld: false,
  trail: [],
  trailTimer: 0,
  aiShot: null,
  aiTimer: 0,
  message: '',
  subMessage: '',
  countingIds: [],
  lastEndResult: null,
  rng: makeRng('frostline-match'),
  aimCache: { key: '', value: null },
  simAccumulator: 0,
  mouse: { x: 900, y: SHEET.cy, lastX: 900 },
};

const turnTeam = () => G.order[G.throwIndex] || 'crimson';
const teamName = (t) => (t === 'crimson' ? 'You (Crimson)' : 'Azure');

/* ---------------- match flow ---------------- */

function startMatch() {
  G.score = { crimson: 0, azure: 0 };
  G.endScores = [];
  G.end = 1;
  G.hammer = 'crimson'; // friendly: the player throws last in the first end
  G.rng = makeRng(`frostline-${Date.now() % 100000}`);
  hideOverlay();
  startEnd();
  G.message = 'End 1 — you hold the hammer and throw last.';
  G.subMessage = 'Azure throws first. Aim with the mouse, hold to charge, release to throw.';
}

function startEnd() {
  G.stones = [];
  G.trail = [];
  G.countingIds = [];
  G.stonesLeft = { crimson: STONES_PER_END, azure: STONES_PER_END };
  G.order = throwOrder(G.hammer);
  G.throwIndex = 0;
  beginTurn();
}

function beginTurn() {
  if (G.throwIndex >= G.order.length) { finishEnd(); return; }
  const team = turnTeam();
  const preview = makeStone(team, SHEET.hackX, SHEET.cy, { spin: G.spin });
  preview.preview = true;
  G.stones.push(preview);
  G.activeStone = preview;
  G.contactMade = false;
  G.sweepIntensity = 0;
  G.sweepInput = 0;
  if (team === 'crimson') {
    G.phase = 'aim';
    G.aimAngle = clamp(G.aimAngle, -0.3, 0.3);
    const lying = scoreEnd(G.stones.filter((s) => !s.preview));
    G.message = G.throwIndex === G.order.length - 1
      ? 'Last stone of the end — make it count.'
      : lying.team === 'crimson'
        ? `You are lying ${lying.points}. Protect it or add another.`
        : lying.team === 'azure'
          ? `Azure is lying ${lying.points}. Answer it.`
          : 'Your stone. The house is open.';
    G.subMessage = 'Mouse aims · hold mouse/Space to charge, release to throw · Q/E spin · ↑↓ preset power, Enter throws';
  } else {
    G.phase = 'aiThink';
    G.aiTimer = 1.15;
    G.aiShot = chooseShot({
      stones: G.stones.filter((s) => !s.preview),
      team, hammer: G.hammer, stonesLeft: G.stonesLeft,
      end: G.end, ends: G.ends, score: G.score,
    }, DIFFICULTIES[G.difficulty], G.rng);
    G.message = `Azure calls: ${G.aiShot.label}.`;
    G.subMessage = 'The Azure skip lines it up… watch the sweepers work.';
  }
}

function launch(team, angle, power, spin) {
  const stone = G.activeStone;
  stone.preview = false;
  stone.delivered = true;
  stone.touched = false;
  stone.spin = spin;
  const speed = powerToSpeed(power);
  stone.vx = Math.cos(angle) * speed;
  stone.vy = Math.sin(angle) * speed;
  G.stonesLeft[team] -= 1;
  G.phase = 'sliding';
  G.contactMade = false;
  G.sweepIntensity = 0;
  sound.ensure();
  sound.release();
  G.message = team === 'crimson'
    ? `${weightLabel(power)} away — sweep to stretch it and hold the line!`
    : `Azure throws ${weightLabel(power).toLowerCase()}…`;
  G.subMessage = team === 'crimson'
    ? 'Wiggle the mouse fast, or hold Space / mouse button, to sweep.'
    : 'Their sweepers judge the weight as it slides.';
}

function finishDelivery() {
  const stone = G.activeStone;
  const team = stone.team;
  const removed = settleStones(G.stones, stone.id, G.contactMade);
  stone.delivered = false;
  sound.setSlide(0, 0);
  const result = scoreEnd(G.stones);
  G.countingIds = result.counting;
  const hogged = removed.some((r) => r.reason === 'hog');
  const knockedOut = removed.filter((r) => r.stone.team !== team).length;
  G.throwIndex += 1;
  if (G.throwIndex >= G.order.length) { finishEnd(); return; }
  beginTurn();
  // Commentary overrides the generic turn message when something happened.
  if (hogged) {
    G.message = team === 'crimson'
      ? 'Hogged! It never crossed the far hog line, so it comes off.'
      : 'Azure hogs it — that stone comes off the sheet.';
  } else if (knockedOut > 0 && G.contactMade) {
    G.message = team === 'crimson'
      ? `Clean contact — ${knockedOut} Azure stone${knockedOut > 1 ? 's' : ''} gone.`
      : `Azure makes contact and removes ${knockedOut} of yours.`;
  }
}

function finishEnd() {
  const result = scoreEnd(G.stones);
  G.countingIds = result.counting;
  const entry = { crimson: 0, azure: 0 };
  if (result.team) entry[result.team] = result.points;
  G.endScores.push(entry);
  G.score.crimson += entry.crimson;
  G.score.azure += entry.azure;
  G.pendingHammer = nextHammer(G.hammer, result.team);
  G.lastEndResult = result;
  const tied = G.score.crimson === G.score.azure;
  const matchOver = G.end >= G.ends && !tied;
  G.phase = matchOver ? 'matchResult' : 'endResult';
  sound.chime(result.team === 'crimson');
  if (matchOver) showMatchResult(result);
  else showEndResult(result, tied && G.end >= G.ends);
}

/* ---------------- simulation update ---------------- */

function update(dt) {
  for (const p of G.trail) p.age += dt;
  G.trail = G.trail.filter((p) => p.age < 14);
  G.sweepInput = Math.max(0, G.sweepInput - dt * 1.7);

  if (G.phase === 'charging') {
    G.chargePower += G.chargeDir * dt * 0.5;
    if (G.chargePower >= 1) { G.chargePower = 1; G.chargeDir = -1; }
    if (G.chargePower <= 0.05) { G.chargePower = 0.05; G.chargeDir = 1; }
  }

  if (G.phase === 'aiThink') {
    G.aiTimer -= dt;
    if (G.aiTimer <= 0 && G.aiShot) {
      launch('azure', G.aiShot.angle, G.aiShot.power, G.aiShot.spin);
    }
  }

  if (G.phase === 'sliding' && G.activeStone) {
    const stone = G.activeStone;
    let target = 0;
    if (stone.team === 'crimson') {
      target = clamp(Math.max(G.sweepInput, G.holdSweep || G.spaceHeld ? 0.92 : 0), 0, 1);
    } else if (G.aiShot) {
      target = sweepIntensityFor(stone, G.aiShot.target);
    }
    G.sweepIntensity += (target - G.sweepIntensity) * Math.min(1, dt * 9);
    if (G.sweepIntensity > 0.25 && speedOf(stone) > 20) {
      G.trailTimer -= dt;
      if (G.trailTimer <= 0) {
        G.trailTimer = 0.045;
        const v = speedOf(stone) || 1;
        G.trail.push({
          x: stone.x + (stone.vx / v) * (SHEET.stoneR + 14),
          y: stone.y + (stone.vy / v) * (SHEET.stoneR + 14),
          age: 0, strength: G.sweepIntensity,
        });
        if (G.trail.length > 220) G.trail.shift();
      }
    }
    G.simAccumulator += dt;
    while (G.simAccumulator >= PHYS.step) {
      G.simAccumulator -= PHYS.step;
      const events = stepStones(G.stones, PHYS.step, {
        sweep: { stoneId: stone.id, intensity: G.sweepIntensity },
      });
      for (const e of events) {
        sound.clack(e.impact);
        if (e.aId === stone.id || e.bId === stone.id) G.contactMade = true;
      }
    }
    sound.setSlide(speedOf(stone), G.sweepIntensity);
    if (!anyMoving(G.stones)) finishDelivery();
  }
}

/* ---------------- view ---------------- */

function aimGuide() {
  let shot = null;
  if (G.phase === 'aim' || G.phase === 'charging') {
    shot = {
      team: 'crimson', angle: G.aimAngle,
      power: G.phase === 'charging' ? G.chargePower : G.power, spin: G.spin,
    };
  } else if (G.phase === 'aiThink' && G.aiShot) {
    shot = { team: 'azure', angle: G.aiShot.angle, power: G.aiShot.power, spin: G.aiShot.spin };
  }
  if (!shot) return null;
  const base = G.stones.filter((s) => !s.preview);
  const key = [shot.angle.toFixed(4), shot.power.toFixed(3), shot.spin,
    base.map((s) => `${s.id}:${s.x.toFixed(0)},${s.y.toFixed(0)}`).join(';')].join('|');
  if (G.aimCache.key !== key) {
    const sim = simulateShot(base, shot);
    G.aimCache = { key, value: { path: sim.path, contact: sim.contact } };
  }
  return G.aimCache.value;
}

function buildView() {
  const stone = G.activeStone;
  let sweepers = null;
  if (G.phase === 'sliding' && stone && G.sweepIntensity > 0.07 && speedOf(stone) > 8) {
    const v = speedOf(stone);
    sweepers = {
      x: stone.x, y: stone.y, dirX: stone.vx / v, dirY: stone.vy / v,
      intensity: G.sweepIntensity, team: stone.team,
    };
  }
  if (G.shotMode === 'sweep' && stone) {
    sweepers = { x: stone.x, y: stone.y, dirX: 0.995, dirY: 0.1, intensity: 0.92, team: 'crimson' };
  }
  return {
    stones: G.stones,
    end: G.end, ends: G.ends,
    hammer: (G.phase === 'endResult' || G.phase === 'matchResult') ? G.pendingHammer : G.hammer,
    score: G.score, endScores: G.endScores, stonesLeft: G.stonesLeft,
    turnTeam: G.phase === 'title' ? 'crimson' : turnTeam(),
    phase: G.phase,
    message: G.message, subMessage: G.subMessage,
    aim: aimGuide(),
    power: G.phase === 'charging' ? G.chargePower
      : G.phase === 'aiThink' && G.aiShot ? G.aiShot.power : G.power,
    spin: G.phase === 'aiThink' && G.aiShot ? G.aiShot.spin : G.spin,
    sweepIntensity: G.sweepIntensity,
    trail: G.trail,
    sweepers,
    countingIds: G.countingIds,
    activeStoneId: stone && (G.phase === 'aim' || G.phase === 'sliding') ? stone.id : null,
    muted: sound.muted,
    difficultyLabel: DIFFICULTIES[G.difficulty].label,
    showOutStones: false,
  };
}

/* ---------------- overlays ---------------- */

function showOverlay(html, align = 'center') {
  overlay.innerHTML = html;
  overlay.classList.add('show');
  overlay.style.justifyContent = align;
  overlay.style.paddingLeft = align === 'flex-start' ? '58px' : '0';
}
function hideOverlay() {
  overlay.classList.remove('show');
  overlay.innerHTML = '';
}

function scoreTable() {
  const ends = Math.max(G.ends, G.endScores.length);
  let head = '<th></th>';
  for (let e = 0; e < ends; e++) head += `<th>${e >= G.ends ? 'X' : e + 1}</th>`;
  head += '<th>TOT</th>';
  const row = (team, label) => {
    let cells = `<td class="team"><span class="dot ${team}"></span>${label}</td>`;
    for (let e = 0; e < ends; e++) {
      const v = G.endScores[e] ? G.endScores[e][team] : null;
      cells += `<td>${v == null ? '·' : v}</td>`;
    }
    return `<tr>${cells}<td class="total">${G.score[team]}</td></tr>`;
  };
  return `<table class="score"><tr>${head}</tr>${row('crimson', 'You · Crimson')}${row('azure', 'Azure')}</table>`;
}

function showTitle() {
  G.phase = 'title';
  const endsBtn = (n) => `<button data-ends="${n}" class="${G.ends === n ? 'selected' : ''}">${n} ends</button>`;
  const diffBtn = (id) => `<button data-diff="${id}" class="${G.difficulty === id ? 'selected' : ''}">${DIFFICULTIES[id].label}</button>`;
  showOverlay(`
    <div class="panel">
      <p class="kicker">North Pond Curling Club presents</p>
      <h1>Frostline<br>Curling</h1>
      <p class="lede">Aim, throw, sweep — and out-skip the Azure AI.
      Real curl, real collisions, hammer and all.</p>
      <p class="choice-label">Match length</p>
      <div class="choices">${endsBtn(4)}${endsBtn(8)}</div>
      <p class="choice-label">Azure skip</p>
      <div class="choices">${diffBtn('rookie')}${diffBtn('club')}${diffBtn('pro')}</div>
      <div class="button-row">
        <button class="primary" id="btn-start">Take the ice</button>
        <button id="btn-help">How to play</button>
      </div>
      <p class="fine">Mouse + keyboard · sound on with M · runs fully offline</p>
    </div>`);
  overlay.querySelectorAll('[data-ends]').forEach((b) => b.addEventListener('click', () => {
    G.ends = Number(b.dataset.ends); sound.ensure(); sound.click(); showTitle();
  }));
  overlay.querySelectorAll('[data-diff]').forEach((b) => b.addEventListener('click', () => {
    G.difficulty = b.dataset.diff; sound.ensure(); sound.click(); showTitle();
  }));
  document.getElementById('btn-start').addEventListener('click', () => { sound.ensure(); startMatch(); });
  document.getElementById('btn-help').addEventListener('click', () => { G.helpReturn = 'title'; showHelp(); });
}

function showHelp() {
  showOverlay(`
    <div class="panel wide">
      <p class="kicker">Skip's briefing</p>
      <h2>How to play</h2>
      <p class="lede">Eight stones each per end, alternating throws. The team with the
      stone closest to the button scores one point for every stone closer than the
      opponent's best. The team that doesn't score takes the hammer (last stone)
      next end; a blank end keeps the hammer where it is.</p>
      <div class="help-grid">
        <div><kbd>Mouse</kbd> aim — the dotted line is the true simulated path</div>
        <div><kbd>Hold mouse / Space</kbd> charge power, release to throw</div>
        <div><kbd>Q</kbd> / <kbd>E</kbd> in-turn / out-turn spin (curl right / left)</div>
        <div><kbd>←</kbd><kbd>→</kbd> fine aim · <kbd>↑</kbd><kbd>↓</kbd> preset power · <kbd>Enter</kbd> throw</div>
        <div><kbd>Wiggle mouse</kbd> or hold <kbd>Space</kbd> while sliding to sweep</div>
        <div><kbd>P</kbd> pause · <kbd>H</kbd> help · <kbd>M</kbd> mute · <kbd>R</kbd> back to title</div>
      </div>
      <p>Sweeping polishes the pebble: your stone travels farther and curls less.
      Watch the power meter — under the hog mark your stone comes off; draw weight
      stops in the house; takeout weight removes theirs. Stones that touch a side
      line, pass the back line, or rebound back over the hog line are removed.
      (One simplification: no free-guard-zone — guards can be peeled right away.)</p>
      <div class="button-row"><button class="primary" id="btn-back">Back</button></div>
    </div>`);
  document.getElementById('btn-back').addEventListener('click', () => {
    if (G.helpReturn === 'title') showTitle();
    else { showPause(); }
    G.helpReturn = null;
  });
}

function showEndResult(result, extraEndNext) {
  const headline = result.team === null
    ? 'Blank end — no score'
    : result.team === 'crimson'
      ? `You score ${result.points}!`
      : `Azure scores ${result.points}`;
  const hammerNote = result.team === null
    ? `${teamName(G.pendingHammer)} keeps the hammer.`
    : `${teamName(G.pendingHammer)} takes the hammer for the next end.`;
  showOverlay(`
    <div class="panel">
      <p class="kicker">End ${G.end} complete</p>
      <h2>${headline}</h2>
      <p class="big-score"><span class="crimson">${G.score.crimson}</span> — <span class="azure">${G.score.azure}</span></p>
      ${scoreTable()}
      <p>${extraEndNext ? 'All square — an extra end decides it. ' : ''}${hammerNote}</p>
      <div class="button-row">
        <button class="primary" id="btn-next">${extraEndNext ? 'Play the extra end' : `Start end ${G.end + 1}`}</button>
        <button id="btn-quit">Title screen</button>
      </div>
    </div>`, 'flex-start');
  document.getElementById('btn-next').addEventListener('click', () => {
    G.end += 1;
    G.hammer = G.pendingHammer;
    hideOverlay();
    startEnd();
    G.message = G.end > G.ends
      ? 'Extra end — winner takes the match.'
      : `End ${G.end} — ${G.hammer === 'crimson' ? 'you hold' : 'Azure holds'} the hammer.`;
    G.subMessage = G.hammer === 'crimson' ? 'Azure throws first.' : 'You throw first — set the end up.';
  });
  document.getElementById('btn-quit').addEventListener('click', () => setupTitleScene());
}

function showMatchResult(result) {
  const won = G.score.crimson > G.score.azure;
  showOverlay(`
    <div class="panel">
      <p class="kicker">Match complete · ${G.end} ends</p>
      <h2>${won ? 'You win the match!' : 'Azure takes the match'}</h2>
      <p class="big-score"><span class="crimson">${G.score.crimson}</span> — <span class="azure">${G.score.azure}</span></p>
      ${scoreTable()}
      <p>${won
        ? 'Fine skipping. The North Pond trophy shelf has your name on it.'
        : 'The Azure skip was ruthless today. Shake hands and run it back.'}</p>
      <div class="button-row">
        <button class="primary" id="btn-rematch">Rematch</button>
        <button id="btn-quit">Title screen</button>
      </div>
    </div>`, 'flex-start');
  document.getElementById('btn-rematch').addEventListener('click', () => startMatch());
  document.getElementById('btn-quit').addEventListener('click', () => setupTitleScene());
}

function showPause() {
  showOverlay(`
    <div class="panel">
      <p class="kicker">Paused</p>
      <h2>Between ends of breath</h2>
      <p>End ${G.end} of ${G.ends} · You ${G.score.crimson} — ${G.score.azure} Azure ·
      ${TEAM_STYLE[G.hammer].name} has the hammer.</p>
      <div class="button-row">
        <button class="primary" id="btn-resume">Resume</button>
        <button id="btn-help2">How to play</button>
        <button id="btn-quit">Title screen</button>
      </div>
    </div>`);
  document.getElementById('btn-resume').addEventListener('click', () => { G.paused = false; hideOverlay(); });
  document.getElementById('btn-help2').addEventListener('click', () => { G.helpReturn = 'pause'; showHelp(); });
  document.getElementById('btn-quit').addEventListener('click', () => { G.paused = false; setupTitleScene(); });
}

/* ---------------- scenes (title backdrop + screenshots) ---------------- */

function arrangedStones() {
  const S = SHEET;
  const put = (team, x, y, angle) => {
    const s = makeStone(team, x, y, { angle, spin: angle > 0 ? 1 : -1 });
    G.stones.push(s);
    return s;
  };
  put('crimson', S.teeX - 34, S.cy - 40, 0.7);
  put('azure', S.teeX + 46, S.cy + 34, 2.4);
  put('crimson', S.teeX + 84, S.cy - 70, -1.2);
  put('azure', S.teeX - 96, S.cy + 88, 1.9);
  put('azure', 812, S.cy - 16, 0.3);   // centre guard
  put('crimson', 786, S.cy + 78, -0.5); // corner guard
  return G.stones;
}

function setupTitleScene() {
  G.phase = 'title';
  G.end = 1; G.hammer = 'crimson';
  G.score = { crimson: 0, azure: 0 };
  G.endScores = [];
  G.stonesLeft = { crimson: 8, azure: 8 };
  G.stones = [];
  G.trail = [];
  G.countingIds = [];
  arrangedStones();
  G.message = 'Welcome to the North Pond.';
  G.subMessage = 'Pick a match length and a skip, then take the ice.';
  showTitle();
}

function setupShot(name) {
  G.shotMode = name;
  G.ends = 4;
  G.difficulty = 'club';
  G.end = 3;
  G.hammer = 'crimson';
  G.score = { crimson: 4, azure: 3 };
  G.endScores = [{ crimson: 4, azure: 0 }, { crimson: 0, azure: 3 }];
  G.stones = [];
  G.trail = [];
  arrangedStones();
  const lying = scoreEnd(G.stones);
  G.countingIds = lying.counting;

  if (name === 'title') {
    G.end = 1; G.score = { crimson: 0, azure: 0 }; G.endScores = [];
    G.stonesLeft = { crimson: 8, azure: 8 };
    G.message = 'Welcome to the North Pond.';
    G.subMessage = 'Pick a match length and a skip, then take the ice.';
    showTitle();
  } else if (name === 'aim') {
    G.phase = 'aim';
    G.order = throwOrder(G.hammer);
    G.throwIndex = 9; // crimson to throw (non-hammer azure opened the end)
    G.stonesLeft = { crimson: 4, azure: 3 };
    const preview = makeStone('crimson', SHEET.hackX, SHEET.cy, { spin: 1 });
    preview.preview = true;
    G.stones.push(preview);
    G.activeStone = preview;
    G.aimAngle = -0.105;
    G.power = 0.405;
    G.spin = 1;
    G.message = 'Your stone — draw around the guard to the button.';
    G.subMessage = 'Mouse aims · hold to charge, release to throw · Q/E spin · the dotted line is the true path';
  } else if (name === 'sweep') {
    G.phase = 'sliding';
    G.order = throwOrder(G.hammer);
    G.throwIndex = 9;
    G.stonesLeft = { crimson: 3, azure: 3 };
    const stone = makeStone('crimson', 692, SHEET.cy + 24, {
      vx: 210, vy: 18, spin: 1, angle: 2.2, delivered: true,
    });
    G.stones.push(stone);
    G.activeStone = stone;
    G.power = 0.405;
    G.spin = 1;
    G.sweepIntensity = 0.92;
    for (let i = 0; i <= 26; i++) {
      const t = i / 26;
      G.trail.push({
        x: 428 + t * 248,
        y: SHEET.cy - 6 + t * t * 44,
        age: (1 - t) * 3.2,
        strength: 0.55 + t * 0.45,
      });
    }
    G.message = 'Sweep! Hard! Hold the line past the guard…';
    G.subMessage = 'Sweeping stretches the stone and straightens its curl.';
  } else if (name === 'score') {
    G.phase = 'endResult';
    G.endScores = [{ crimson: 4, azure: 0 }, { crimson: 0, azure: 3 }, { crimson: 2, azure: 0 }];
    G.score = { crimson: 6, azure: 3 };
    G.stonesLeft = { crimson: 0, azure: 0 };
    G.pendingHammer = 'azure';
    G.message = 'End 3 complete — Crimson scores 2.';
    G.subMessage = 'Azure takes the hammer for the final end.';
    showEndResult({ team: 'crimson', points: 2 }, false);
  }
}

/* ---------------- input ---------------- */

function canvasPos(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * 1280,
    y: (event.clientY - rect.top) / rect.height * 720,
  };
}

canvas.addEventListener('mousemove', (event) => {
  const pos = canvasPos(event);
  const dx = pos.x - G.mouse.lastX;
  G.mouse = { x: pos.x, y: pos.y, lastX: pos.x };
  if ((G.phase === 'aim' || G.phase === 'charging') && !G.paused) {
    G.aimAngle = clamp(Math.atan2(pos.y - SHEET.cy, Math.max(pos.x - SHEET.hackX, 60)), -0.32, 0.32);
  }
  if (G.phase === 'sliding' && G.activeStone && G.activeStone.team === 'crimson') {
    G.sweepInput = clamp(G.sweepInput + Math.abs(dx) / 130, 0, 1);
  }
});

canvas.addEventListener('mousedown', (event) => {
  sound.ensure();
  if (G.paused || G.shotMode) return;
  if (G.phase === 'aim' && turnTeam() === 'crimson') {
    G.phase = 'charging';
    G.chargePower = 0.06;
    G.chargeDir = 1;
  } else if (G.phase === 'sliding') {
    G.holdSweep = true;
  }
  event.preventDefault();
});

window.addEventListener('mouseup', () => {
  G.holdSweep = false;
  if (G.phase === 'charging' && !G.paused && !G.shotMode) {
    G.power = G.chargePower;
    launch('crimson', G.aimAngle, G.chargePower, G.spin);
  }
});

canvas.addEventListener('wheel', (event) => {
  if (G.phase === 'aim') {
    G.power = clamp(G.power - Math.sign(event.deltaY) * 0.012, 0.05, 1);
    event.preventDefault();
  }
}, { passive: false });

window.addEventListener('keydown', (event) => {
  const key = event.key;
  if (key === ' ') event.preventDefault();
  if (G.shotMode) return;
  sound.ensure();
  if (key === 'm' || key === 'M') {
    sound.setMuted(!sound.muted);
    return;
  }
  if ((key === 'p' || key === 'P' || key === 'Escape')
    && ['aim', 'charging', 'sliding', 'aiThink'].includes(G.phase)) {
    G.paused = !G.paused;
    if (G.paused) showPause(); else hideOverlay();
    return;
  }
  if (G.paused) return;
  if (key === 'h' || key === 'H') {
    if (['aim', 'sliding', 'aiThink'].includes(G.phase)) {
      G.paused = true; G.helpReturn = 'pause'; showHelp();
    }
    return;
  }
  if (key === 'r' || key === 'R') { setupTitleScene(); return; }
  if (G.phase === 'aim' && turnTeam() === 'crimson') {
    const fine = event.shiftKey ? 0.0009 : 0.0032;
    if (key === 'ArrowLeft') G.aimAngle = clamp(G.aimAngle - fine, -0.32, 0.32);
    else if (key === 'ArrowRight') G.aimAngle = clamp(G.aimAngle + fine, -0.32, 0.32);
    else if (key === 'ArrowUp') G.power = clamp(G.power + 0.01, 0.05, 1);
    else if (key === 'ArrowDown') G.power = clamp(G.power - 0.01, 0.05, 1);
    else if (key === 'q' || key === 'Q') G.spin = 1;
    else if (key === 'e' || key === 'E') G.spin = -1;
    else if (key === 'Enter') launch('crimson', G.aimAngle, G.power, G.spin);
    else if (key === ' ' && !event.repeat) {
      G.phase = 'charging'; G.chargePower = 0.06; G.chargeDir = 1; G.spaceHeld = true;
    }
  } else if (key === ' ' && !event.repeat) {
    G.spaceHeld = true;
  }
  if ((key === 'q' || key === 'Q') && G.phase === 'charging') G.spin = 1;
  if ((key === 'e' || key === 'E') && G.phase === 'charging') G.spin = -1;
});

window.addEventListener('keyup', (event) => {
  if (event.key === ' ') {
    G.spaceHeld = false;
    if (G.phase === 'charging' && !G.paused && !G.shotMode) {
      G.power = G.chargePower;
      launch('crimson', G.aimAngle, G.chargePower, G.spin);
    }
  }
});

/* ---------------- boot + main loop ---------------- */

const shot = new URLSearchParams(window.location.search).get('shot');
if (shot && ['title', 'aim', 'sweep', 'score'].includes(shot)) setupShot(shot);
else setupTitleScene();

let lastTime = performance.now();
function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  if (!G.paused && !G.shotMode) update(dt);
  drawScene(ctx, buildView(), G.shotMode ? 1.234 : now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Exposed for headless smoke tests and curious skips.
window.__frostline = G;
