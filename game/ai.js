// Frostline Curling — the Azure skip's brain.
//
// The AI reads the house the way a skip does: who is counting, where the
// guards sit, how many stones are left, who holds the hammer. It picks a
// shot type (draw, guard, takeout, peel, freeze, hit-and-roll), then solves
// angle and power by simulating the delivery with the real physics core and
// correcting the error a few times — so it genuinely plays the same ice the
// player does. Difficulty only changes the execution error added afterwards
// (and how ambitious the call is), never the physics.

import {
  SHEET, PHYS, otherTeam, clamp, dist, gauss, houseStones, powerToSpeed,
  simulateShot, speedForDistance, speedToPower, stoppingDistance,
} from './physics.js';

export const DIFFICULTIES = Object.freeze({
  rookie: { id: 'rookie', label: 'Rookie', angleSigma: 0.011, powerSigma: 0.024, ambition: 0.55 },
  club: { id: 'club', label: 'Club', angleSigma: 0.0055, powerSigma: 0.013, ambition: 0.8 },
  pro: { id: 'pro', label: 'Pro', angleSigma: 0.0026, powerSigma: 0.007, ambition: 1 },
});

/** Guards: stones in play between the far hog line and the front of the house. */
export function guardStones(stones) {
  return stones.filter((s) => s.inPlay
    && s.x > SHEET.hogFarX && s.x < SHEET.teeX - SHEET.houseR + 10
    && Math.abs(s.y - SHEET.cy) < SHEET.houseR);
}

/** Is the straight lane from the hack to `target` blocked by a guard? */
function laneBlocked(stones, target, ignoreId = null) {
  for (const g of guardStones(stones)) {
    if (g.id === ignoreId) continue;
    // Distance from guard centre to the hack->target segment.
    const ax = SHEET.hackX, ay = SHEET.cy;
    const bx = target.x, by = target.y;
    const t = clamp(((g.x - ax) * (bx - ax) + (g.y - ay) * (by - ay))
      / ((bx - ax) ** 2 + (by - ay) ** 2), 0, 1);
    const px = ax + t * (bx - ax), py = ay + t * (by - ay);
    if (dist(g.x, g.y, px, py) < SHEET.stoneR * 2 - 4) return g;
  }
  return null;
}

/**
 * Decide the call. state = { stones, team, hammer, stonesLeft: {crimson,
 * azure}, end, ends, score: {crimson, azure} }.
 * Returns { type, label, target:{x,y}, arriveSpeed, spin }.
 */
export function chooseCall(state, difficulty = DIFFICULTIES.club) {
  const { stones, team, hammer } = state;
  const opp = otherTeam(team);
  const myLeft = state.stonesLeft[team];
  const oppLeft = state.stonesLeft[opp];
  const inHouse = houseStones(stones);
  const myBest = inHouse.find((e) => e.stone.team === team);
  const oppBest = inHouse.find((e) => e.stone.team === opp);
  const iCount = myBest && (!oppBest || myBest.d < oppBest.d);
  const oppCounts = oppBest && (!myBest || oppBest.d < myBest.d);
  const guards = guardStones(stones);
  const myGuards = guards.filter((g) => g.team === team);
  const lastStone = myLeft === 1;
  const lateEnd = myLeft <= 2;
  const centre = { x: SHEET.teeX, y: SHEET.cy };
  // Curl toward the centre line: clockwise (+1) curls down-screen (+y), so
  // a target below centre wants +1, above centre wants -1.
  const spinToward = (y) => (y >= SHEET.cy ? 1 : -1);

  if (oppCounts) {
    const target = oppBest.stone;
    const blocker = laneBlocked(stones, target, target.id);
    // Freeze onto their shot stone when we already sit second and it is
    // buried — nudging in front beats smashing into our own stone.
    if (myBest && myBest.d < 95 && oppBest.d < 70 && !lateEnd
      && difficulty.ambition > 0.6) {
      const freezeAt = { x: target.x - SHEET.stoneR * 2 - 2, y: target.y };
      return { type: 'freeze', label: 'Freeze onto their shot stone', target: freezeAt, arriveSpeed: 26, spin: spinToward(target.y) };
    }
    if (blocker && !lastStone && difficulty.ambition > 0.6) {
      // Their guard is in the way: peel it early, draw around it late.
      if (myLeft >= 4) {
        return { type: 'peel', label: 'Peel the guard away', target: { x: blocker.x, y: blocker.y }, arriveSpeed: 240, spin: spinToward(blocker.y), hitId: blocker.id };
      }
      const side = target.y >= SHEET.cy ? -1 : 1;
      const drawAt = { x: SHEET.teeX - 26, y: SHEET.cy + side * 74 };
      return { type: 'draw', label: 'Draw around the guard', target: drawAt, arriveSpeed: 0, spin: -side };
    }
    // Open lane (or last stone): take their counter out. Hit-and-stay
    // weight when we need to count afterwards, firmer when clearing house.
    const firm = oppLeft === 0 || myLeft > oppLeft;
    return {
      type: 'takeout',
      label: firm ? 'Takeout — clear their counter' : 'Hit and stay',
      target: { x: target.x, y: target.y },
      arriveSpeed: firm ? 215 : 165,
      spin: spinToward(target.y),
      hitId: target.id,
    };
  }

  if (iCount) {
    const mine = myBest.stone;
    // Protect the counter with a centre guard unless one already covers it
    // or the opponent is out of stones.
    const covered = myGuards.some((g) => Math.abs(g.y - mine.y) < 46);
    if (!covered && oppLeft > 0 && !lastStone) {
      const guardAt = { x: SHEET.teeX - SHEET.houseR - 52, y: SHEET.cy + (mine.y - SHEET.cy) * 0.45 };
      return { type: 'guard', label: 'Guard the counter', target: guardAt, arriveSpeed: 0, spin: spinToward(guardAt.y) };
    }
    if (oppBest && lateEnd) {
      return { type: 'takeout', label: 'Remove their second stone', target: { x: oppBest.stone.x, y: oppBest.stone.y }, arriveSpeed: 190, spin: spinToward(oppBest.stone.y), hitId: oppBest.stone.id };
    }
    // Add another counter on the opposite side of the button.
    const side = mine.y >= SHEET.cy ? -1 : 1;
    const drawAt = { x: SHEET.teeX - 18, y: SHEET.cy + side * 58 };
    return { type: 'draw', label: 'Draw a second counter', target: drawAt, arriveSpeed: 0, spin: -side };
  }

  // Nobody counting. With hammer and stones to spare, set a guard and build
  // the end; without, put one in the house and make them chase.
  if (hammer === team && myLeft >= 6 && myGuards.length === 0
    && difficulty.ambition > 0.6) {
    const guardAt = { x: SHEET.teeX - SHEET.houseR - 58, y: SHEET.cy };
    return { type: 'guard', label: 'Centre guard — build the end', target: guardAt, arriveSpeed: 0, spin: 1 };
  }
  const offset = lastStone ? 0 : (state.end % 2 === 0 ? -44 : 44);
  const drawAt = { x: SHEET.teeX - 12, y: SHEET.cy + offset };
  return {
    type: 'draw',
    label: lastStone ? 'Draw to the button' : 'Draw into the house',
    target: drawAt, arriveSpeed: 0, spin: spinToward(drawAt.y),
  };
}

/**
 * Solve launch angle/power for a call by simulating and correcting.
 * Draw-type shots aim at a stopping point; hit-type shots aim at a contact
 * point with arrival weight. Deterministic given the stones.
 */
export function solveShot(stones, team, call) {
  const dx = call.target.x - SHEET.hackX;
  const dy = call.target.y - SHEET.cy;
  const distance = Math.hypot(dx, dy);
  let angle = Math.atan2(dy, dx);
  // Pre-compensate curl: the stone drifts spin-ward, so aim off to the
  // other side by roughly the expected lateral travel.
  angle -= call.spin * 0.045 * clamp(distance / 900, 0.4, 1.1);
  let speed = speedForDistance(distance, call.arriveSpeed);
  const isHit = call.arriveSpeed > 60;

  for (let iter = 0; iter < 5; iter++) {
    const sim = simulateShot(stones, { team, angle, power: speedToPower(speed), spin: call.spin });
    const s = sim.stone;
    if (isHit && sim.contact && sim.firstContact
      && (call.hitId == null || sim.firstContactId === call.hitId)) {
      // Refine hit quality: at contact the shooter's centre should sit one
      // diameter behind the target centre along the hack->target line.
      // A thin clip leaves a lateral offset; correct the angle by it.
      const ux0 = dx / distance, uy0 = dy / distance;
      const wantX = call.target.x - ux0 * SHEET.stoneR * 2;
      const wantY = call.target.y - uy0 * SHEET.stoneR * 2;
      const lat = -(sim.firstContact.stoneX - wantX) * uy0
        + (sim.firstContact.stoneY - wantY) * ux0;
      if (Math.abs(lat) < 2.5) break;
      angle -= clamp(lat / Math.max(distance, 1), -0.04, 0.04);
      continue;
    }
    // Error of the stopping point (draw) or closest approach (hit, using
    // the final rest point as a proxy) in shot coordinates.
    const ex = call.target.x - s.x;
    const ey = call.target.y - s.y;
    const ux = Math.cos(angle), uy = Math.sin(angle);
    const along = ex * ux + ey * uy;
    const lateral = -ex * uy + ey * ux;
    if (Math.abs(along) < 3 && Math.abs(lateral) < 3) break;
    angle += clamp(lateral / Math.max(distance, 1), -0.05, 0.05);
    // d(distance) = v dv / a  =>  dv = a * along / v
    speed += clamp(PHYS.friction * along / Math.max(speed, 60), -26, 26);
    speed = clamp(speed, PHYS.minSpeed, PHYS.maxSpeed);
  }
  return { angle, power: speedToPower(speed), spin: call.spin };
}

/**
 * Full AI decision: call + solved shot + difficulty execution error.
 * rng must be seeded by the caller for determinism.
 */
export function chooseShot(state, difficulty = DIFFICULTIES.club, rng = Math.random) {
  const call = chooseCall(state, difficulty);
  const solved = solveShot(state.stones, state.team, call);
  const angle = solved.angle + gauss(rng) * difficulty.angleSigma;
  const power = clamp(solved.power + gauss(rng) * difficulty.powerSigma, 0.05, 1);
  return { ...call, angle, power, spin: call.spin };
}

/**
 * Should the AI sweepers work? Sweep when the stone projects to stop short
 * of its target, or is curling away from the target line late. Returns
 * intensity 0..1.
 */
export function sweepIntensityFor(stone, target) {
  const v = Math.hypot(stone.vx, stone.vy);
  if (v <= 0 || !stone.inPlay) return 0;
  const stopX = stone.x + stoppingDistance(v) * (stone.vx / v);
  const shortBy = target.x - stopX;
  if (shortBy > 26 && stone.x < target.x) return clamp(0.45 + shortBy / 220, 0, 1);
  // Straighten a stone drifting away from the target's line.
  const drift = Math.abs(stone.y - target.y);
  if (v < 190 && drift > 34 && stone.x > SHEET.hogFarX) return 0.55;
  return 0;
}
