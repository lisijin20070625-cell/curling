// Frostline Curling — deterministic simulation core (browser + Node, no DOM).
//
// The sheet is drawn from above, hack on the left, house on the right. All
// distances are in canvas units ("ice units"); the longitudinal axis is
// compressed relative to a real sheet so the whole rink fits a 1280x720
// frame, while the house and stones keep true circular proportions to the
// sheet width. Physics runs at a fixed timestep with substeps, so the same
// shot always produces the same result — that determinism powers the aim
// guide, the AI's shot solver, the screenshot scenes and the Node tests.
//
// Model summary:
//   * sliding friction is a constant deceleration, reduced while sweeping;
//   * a rotating stone curls: lateral acceleration perpendicular to travel,
//     growing as the stone slows (the classic late curl), straightened by
//     sweeping;
//   * stone-stone impacts are equal-mass elastic collisions with a small
//     restitution loss, tangential damping and a spin-deflection term;
//   * rules: hog-line violation, out-of-play removal, house scoring and
//     hammer passing follow the real game (free-guard-zone is the one
//     simplification, noted in the in-game help).

export const VIEW = Object.freeze({ width: 1280, height: 720 });

export const SHEET = Object.freeze({
  left: 54, right: 1226, top: 104, bottom: 616, cy: 360,
  hackX: 118,        // delivery point
  hogNearX: 332,     // near hog line (release must happen before it)
  hogFarX: 742,      // far hog line (stone must fully cross it)
  teeX: 1018,        // centre of the house (the button)
  backX: 1186,       // back line, tangent to the house
  houseR: 168,       // outer (12-foot) ring radius
  stoneR: 16,
});

export const TEAMS = Object.freeze(['crimson', 'azure']);
export const STONES_PER_END = 8;

export const PHYS = Object.freeze({
  friction: 52,          // ice units / s^2
  sweepFriction: 0.66,   // friction multiplier at full sweeping
  sweepCurl: 0.38,       // curl multiplier at full sweeping
  curlBase: 1.1,         // lateral accel at full speed
  curlLate: 3.4,         // extra lateral accel as the stone dies
  restitution: 0.93,
  stopSpeed: 6,          // below this a stone is considered stopped
  minSpeed: 118,         // power 0
  maxSpeed: 592,         // power 1
  step: 1 / 120,         // fixed simulation timestep
});

export const otherTeam = (team) => (team === 'crimson' ? 'azure' : 'crimson');
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);

/** Deterministic PRNG (mulberry32) so AI error and ice texture are seeded. */
export function makeRng(seed) {
  let a = (typeof seed === 'string' ? hashSeed(seed) : seed >>> 0) || 1;
  return function rng() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Gaussian sample from a seeded rng (Box–Muller). */
export function gauss(rng) {
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

let nextStoneId = 1;
export function makeStone(team, x, y, opts = {}) {
  return {
    id: opts.id ?? nextStoneId++,
    team, x, y,
    vx: opts.vx ?? 0, vy: opts.vy ?? 0,
    spin: opts.spin ?? 1,            // +1 clockwise from above, -1 counter
    angle: opts.angle ?? 0,          // handle orientation, radians
    angVel: opts.angVel ?? 0,
    inPlay: opts.inPlay ?? true,
    delivered: opts.delivered ?? false, // the stone currently being thrown
    touched: opts.touched ?? false,     // has made contact this delivery
  };
}

export const speedOf = (s) => Math.hypot(s.vx, s.vy);
export const isMoving = (s) => s.inPlay && speedOf(s) > 0;
export const anyMoving = (stones) => stones.some(isMoving);

export const powerToSpeed = (power) =>
  PHYS.minSpeed + clamp(power, 0, 1) * (PHYS.maxSpeed - PHYS.minSpeed);
export const speedToPower = (speed) =>
  clamp((speed - PHYS.minSpeed) / (PHYS.maxSpeed - PHYS.minSpeed), 0, 1);

/** Launch speed needed to travel `distance` and arrive at `arriveSpeed`. */
export function speedForDistance(distance, arriveSpeed = 0, friction = PHYS.friction) {
  return Math.sqrt(Math.max(0, arriveSpeed * arriveSpeed + 2 * friction * Math.max(0, distance)));
}

/** Where a stone sliding straight would stop, ignoring curl and stones. */
export function stoppingDistance(speed, friction = PHYS.friction) {
  return (speed * speed) / (2 * friction);
}

/**
 * Advance all stones by dt seconds (substepped internally).
 * opts.sweep = { stoneId, intensity 0..1 } applies sweeping to one stone.
 * Returns collision events: [{ aId, bId, impact }] with impact speed.
 */
export function stepStones(stones, dt, opts = {}) {
  const events = [];
  const sub = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / sub;
  for (let k = 0; k < sub; k++) {
    for (const s of stones) {
      if (!s.inPlay) continue;
      const v = speedOf(s);
      if (v <= 0) continue;
      const sweeping = opts.sweep && opts.sweep.stoneId === s.id
        ? clamp(opts.sweep.intensity, 0, 1) : 0;
      const ux = s.vx / v, uy = s.vy / v;
      // Curl: lateral acceleration to the right of travel for clockwise
      // spin (+1), growing as speed falls; sweeping straightens it.
      const curl = s.spin * (PHYS.curlBase + PHYS.curlLate * clamp(1 - v / 340, 0, 1))
        * (1 - sweeping * (1 - PHYS.sweepCurl));
      s.vx += -uy * curl * h;
      s.vy += ux * curl * h;
      // Friction along the (new) direction of travel.
      const v2 = speedOf(s);
      const decel = PHYS.friction * (1 - sweeping * (1 - PHYS.sweepFriction));
      const nv = v2 - decel * h;
      if (nv <= PHYS.stopSpeed && v2 < 42) {
        // Let slow stones die cleanly instead of creeping forever. The
        // speed gate keeps a fresh delivery (always fast) unaffected.
        if (nv <= 0 || v2 <= PHYS.stopSpeed + decel * h) { s.vx = 0; s.vy = 0; }
      }
      if (speedOf(s) > 0) {
        const scale = Math.max(0, nv) / v2;
        s.vx *= scale; s.vy *= scale;
      }
      s.x += s.vx * h;
      s.y += s.vy * h;
      // Handle rotation follows spin, easing off as the stone slows.
      s.angVel = s.spin * (0.35 + Math.min(speedOf(s), 380) * 0.0038);
      s.angle += s.angVel * h;
      // Out of play: fully past the back line, or touching a side line.
      if (s.x - SHEET.stoneR > SHEET.backX
        || Math.abs(s.y - SHEET.cy) + SHEET.stoneR >= (SHEET.bottom - SHEET.top) / 2) {
        s.inPlay = false;
      }
    }
    // Pairwise collisions.
    for (let i = 0; i < stones.length; i++) {
      const a = stones[i];
      if (!a.inPlay) continue;
      for (let j = i + 1; j < stones.length; j++) {
        const b = stones[j];
        if (!b.inPlay) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        const minD = SHEET.stoneR * 2;
        if (d2 >= minD * minD || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d;
        const overlap = minD - d;
        a.x -= nx * overlap / 2; a.y -= ny * overlap / 2;
        b.x += nx * overlap / 2; b.y += ny * overlap / 2;
        const rvn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rvn >= 0) continue; // already separating
        const impulse = -(1 + PHYS.restitution) * rvn / 2;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        // Tangential damping + spin deflection: a spinning shooter kicks
        // sideways off the contact, and transfers some rotation.
        const tx = -ny, ty = nx;
        const rvt = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty;
        a.vx += rvt * 0.06 * tx; a.vy += rvt * 0.06 * ty;
        b.vx -= rvt * 0.06 * tx; b.vy -= rvt * 0.06 * ty;
        const kick = clamp(-rvn * 0.05, 0, 16);
        a.vx += tx * a.spin * kick; a.vy += ty * a.spin * kick;
        b.angVel += a.spin * clamp(-rvn * 0.004, 0, 1.2);
        a.touched = true; b.touched = true;
        events.push({ aId: a.id, bId: b.id, impact: -rvn, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      }
    }
  }
  return events;
}

/**
 * After everything stops, apply removal rules. Mutates `stones` (removes
 * dead stones) and returns [{ stone, reason }] with reason one of
 * 'hog' | 'out' | 'rebound'. `deliveredId` is the stone just thrown;
 * `contactMade` whether it struck another stone (then hog rule is waived).
 */
export function settleStones(stones, deliveredId = null, contactMade = false) {
  const removed = [];
  for (let i = stones.length - 1; i >= 0; i--) {
    const s = stones[i];
    let reason = null;
    if (!s.inPlay) reason = 'out';
    else if (s.id === deliveredId && !contactMade && s.x - SHEET.stoneR <= SHEET.hogFarX) {
      reason = 'hog'; // failed to fully cross the far hog line untouched
    } else if (s.id !== deliveredId && s.x + SHEET.stoneR < SHEET.hogFarX) {
      reason = 'rebound'; // knocked back across the hog line
    }
    if (reason) {
      removed.push({ stone: s, reason });
      stones.splice(i, 1);
    }
  }
  return removed;
}

/** Stones touching or inside the house, closest first, with distances. */
export function houseStones(stones) {
  return stones
    .filter((s) => s.inPlay)
    .map((s) => ({ stone: s, d: dist(s.x, s.y, SHEET.teeX, SHEET.cy) }))
    .filter((e) => e.d - SHEET.stoneR <= SHEET.houseR)
    .sort((p, q) => p.d - q.d);
}

/**
 * Score an end: the team with the stone closest to the button scores one
 * point per stone closer than the opponent's best. Blank end => team null.
 */
export function scoreEnd(stones) {
  const inHouse = houseStones(stones);
  if (inHouse.length === 0) return { team: null, points: 0, counting: [] };
  const winner = inHouse[0].stone.team;
  const oppBest = inHouse.find((e) => e.stone.team !== winner);
  const limit = oppBest ? oppBest.d : Infinity;
  const counting = inHouse.filter((e) => e.stone.team === winner && e.d < limit);
  return { team: winner, points: counting.length, counting: counting.map((e) => e.stone.id) };
}

/**
 * Hammer for the next end: the team that did not score gets it; after a
 * blank end the hammer stays where it is.
 */
export function nextHammer(currentHammer, scoringTeam) {
  if (!scoringTeam) return currentHammer;
  return otherTeam(scoringTeam);
}

/** Throw order for an end: non-hammer throws first, alternating, 8 each. */
export function throwOrder(hammer) {
  const first = otherTeam(hammer);
  const order = [];
  for (let i = 0; i < STONES_PER_END; i++) order.push(first, hammer);
  return order;
}

export const cloneStones = (stones) => stones.map((s) => ({ ...s }));

/**
 * Simulate a complete delivery without touching the real stones.
 * shot = { team, angle, power, spin }; opts.sweepIntensity applies constant
 * sweeping to the delivered stone. Returns the final stone set, the path of
 * the delivered stone (sampled points), contact info and where it stopped.
 */
export function simulateShot(stones, shot, opts = {}) {
  const sim = cloneStones(stones).map((s) => ({ ...s, delivered: false, touched: false }));
  const speed = powerToSpeed(shot.power);
  const stone = makeStone(shot.team, SHEET.hackX, SHEET.cy, {
    vx: Math.cos(shot.angle) * speed,
    vy: Math.sin(shot.angle) * speed,
    spin: shot.spin,
    delivered: true,
  });
  sim.push(stone);
  const path = [{ x: stone.x, y: stone.y }];
  let contact = false;
  let firstContactId = null;
  let firstContact = null;
  let t = 0;
  let sample = 0;
  const sweep = opts.sweepIntensity
    ? { stoneId: stone.id, intensity: opts.sweepIntensity } : null;
  while (anyMoving(sim) && t < 30) {
    const events = stepStones(sim, PHYS.step, { sweep });
    for (const e of events) {
      if (e.aId === stone.id || e.bId === stone.id) {
        if (!contact) {
          firstContactId = e.aId === stone.id ? e.bId : e.aId;
          firstContact = { x: e.x, y: e.y, stoneX: stone.x, stoneY: stone.y, impact: e.impact };
        }
        contact = true;
      }
    }
    t += PHYS.step;
    sample += PHYS.step;
    if (sample >= 0.07 && stone.inPlay) {
      path.push({ x: stone.x, y: stone.y });
      sample = 0;
    }
    if (!stone.inPlay && !anyMoving(sim)) break;
  }
  path.push({ x: stone.x, y: stone.y });
  return { stones: sim, stone, path, contact, firstContactId, firstContact, duration: t };
}
