// Frostline Curling tests — run with: node --test tests/
// Pure Node, no dependencies, no network. Covers the physics core (friction,
// curl, sweeping, collisions), the rules (hog line, out of play, scoring,
// hammer), the AI (shot choice, solver accuracy, determinism) and a full
// simulated end plus a full simulated match through the real modules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHYS, SHEET, STONES_PER_END, anyMoving, houseStones, makeRng, makeStone,
  nextHammer, powerToSpeed, scoreEnd, settleStones, simulateShot,
  speedForDistance, speedToPower, stepStones, stoppingDistance, throwOrder,
} from '../game/physics.js';
import { DIFFICULTIES, chooseCall, chooseShot, guardStones, solveShot, sweepIntensityFor } from '../game/ai.js';

const at = (team, x, y) => makeStone(team, x, y);
const drawShot = (power = 0.4, spin = 1, angle = 0) => ({ team: 'crimson', angle, power, spin });

test('power/speed mapping is monotonic and invertible', () => {
  assert.equal(powerToSpeed(0), PHYS.minSpeed);
  assert.equal(powerToSpeed(1), PHYS.maxSpeed);
  for (const p of [0.1, 0.37, 0.5, 0.83]) {
    assert.ok(Math.abs(speedToPower(powerToSpeed(p)) - p) < 1e-9);
  }
  assert.ok(powerToSpeed(0.6) > powerToSpeed(0.4));
});

test('draw weight stops in the house; hog weight does not cross', () => {
  const draw = simulateShot([], drawShot(0.4));
  const d = Math.hypot(draw.stone.x - SHEET.teeX, draw.stone.y - SHEET.cy);
  assert.ok(d < SHEET.houseR, `draw stopped ${d.toFixed(0)} from button`);
  const hog = simulateShot([], drawShot(0.24));
  assert.ok(hog.stone.x - SHEET.stoneR <= SHEET.hogFarX, 'weak stone stays short of hog line');
});

test('curl bends the stone spin-ward, more for the opposite spin mirrored', () => {
  const cw = simulateShot([], drawShot(0.4, 1));
  const ccw = simulateShot([], drawShot(0.4, -1));
  assert.ok(cw.stone.y > SHEET.cy + 10, `clockwise curls right (+y): ${cw.stone.y}`);
  assert.ok(ccw.stone.y < SHEET.cy - 10, `counter-clockwise curls left (-y): ${ccw.stone.y}`);
  assert.ok(Math.abs((cw.stone.y - SHEET.cy) + (ccw.stone.y - SHEET.cy)) < 2, 'mirror symmetry');
});

test('sweeping stretches the stone and straightens its curl', () => {
  const plain = simulateShot([], drawShot(0.36, 1));
  const swept = simulateShot([], drawShot(0.36, 1), { sweepIntensity: 1 });
  assert.ok(swept.stone.x > plain.stone.x + 60, `swept ${swept.stone.x} vs plain ${plain.stone.x}`);
  const plainCurl = Math.abs(plain.stone.y - SHEET.cy);
  const sweptCurl = Math.abs(swept.stone.y - SHEET.cy);
  assert.ok(sweptCurl < plainCurl, `curl ${sweptCurl.toFixed(1)} < ${plainCurl.toFixed(1)}`);
});

test('simulation is deterministic: identical shot, identical rest position', () => {
  const setup = () => [at('azure', SHEET.teeX - 20, SHEET.cy + 10), at('crimson', 812, SHEET.cy - 30)];
  const a = simulateShot(setup(), drawShot(0.5, -1, 0.02));
  const b = simulateShot(setup(), drawShot(0.5, -1, 0.02));
  assert.equal(a.stone.x, b.stone.x);
  assert.equal(a.stone.y, b.stone.y);
  assert.equal(a.contact, b.contact);
});

test('head-on collision transfers momentum and removes the target', () => {
  const target = at('azure', SHEET.teeX, SHEET.cy);
  const solved = solveShot([target], 'crimson',
    { type: 'takeout', target: { x: target.x, y: target.y }, arriveSpeed: 235, spin: 1, hitId: target.id });
  const sim = simulateShot([target], { team: 'crimson', ...solved });
  assert.ok(sim.contact, 'shooter made contact');
  const moved = sim.stones.find((s) => s.team === 'azure');
  assert.ok(!moved.inPlay || Math.hypot(moved.x - SHEET.teeX, moved.y - SHEET.cy) > 90,
    'target stone driven away or out');
});

test('collision conserves the shooter: hit-and-stay leaves it near the house', () => {
  const target = at('azure', SHEET.teeX - 10, SHEET.cy + 16);
  const call = { type: 'takeout', target: { x: target.x, y: target.y }, arriveSpeed: 165, spin: 1, hitId: target.id };
  const solved = solveShot([target], 'crimson', call);
  const sim = simulateShot([target], { team: 'crimson', ...solved });
  settleStones(sim.stones, sim.stone.id, sim.contact);
  const result = scoreEnd(sim.stones);
  assert.equal(result.team, 'crimson');
  assert.ok(result.points >= 1);
});

test('hog-line violation removes an untouched short stone, contact waives it', () => {
  const short = simulateShot([], drawShot(0.26));
  const stones = [short.stone];
  const removed = settleStones(stones, short.stone.id, false);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].reason, 'hog');
  assert.equal(stones.length, 0);

  const short2 = simulateShot([], drawShot(0.26));
  const stones2 = [short2.stone];
  assert.equal(settleStones(stones2, short2.stone.id, true).length, 0);
});

test('out-of-play: back line and side line stones are removed', () => {
  const through = simulateShot([], drawShot(0.62));
  assert.equal(through.stone.inPlay, false, 'heavy stone exits the back');
  const stones = [through.stone];
  assert.equal(settleStones(stones, through.stone.id, false)[0].reason, 'out');

  const side = at('crimson', 900, SHEET.top + 8);
  side.vx = 60; side.vy = -40;
  for (let i = 0; i < 240 && anyMoving([side]); i++) stepStones([side], PHYS.step);
  assert.equal(side.inPlay, false, 'stone touching side line is out');
});

test('rebound: a stone knocked back over the hog line is removed', () => {
  const guard = at('azure', SHEET.hogFarX + 40, SHEET.cy);
  const stones = [guard];
  guard.x = SHEET.hogFarX - 60; // as if rebounded
  const removed = settleStones(stones, 999999, true);
  assert.equal(removed[0].reason, 'rebound');
});

test('scoring: closest counts, only stones inside opponent best score', () => {
  const stones = [
    at('crimson', SHEET.teeX - 20, SHEET.cy),        // closest
    at('crimson', SHEET.teeX + 55, SHEET.cy + 20),   // second
    at('azure', SHEET.teeX + 95, SHEET.cy - 30),     // opponent best
    at('crimson', SHEET.teeX - 140, SHEET.cy + 60),  // in house but worse than azure best
    at('azure', 700, SHEET.cy),                       // guard, not in house
  ];
  const result = scoreEnd(stones);
  assert.equal(result.team, 'crimson');
  assert.equal(result.points, 2);
  assert.equal(result.counting.length, 2);
});

test('scoring: blank end and single-team house', () => {
  assert.deepEqual(scoreEnd([at('crimson', 800, SHEET.cy)]).team, null);
  assert.equal(scoreEnd([]).points, 0);
  const only = scoreEnd([
    at('azure', SHEET.teeX, SHEET.cy),
    at('azure', SHEET.teeX - 70, SHEET.cy + 40),
    at('azure', SHEET.teeX + 120, SHEET.cy - 60),
  ]);
  assert.equal(only.team, 'azure');
  assert.equal(only.points, 3);
});

test('a stone touching the house counts; one just outside does not', () => {
  const touching = at('crimson', SHEET.teeX - SHEET.houseR - SHEET.stoneR + 2, SHEET.cy);
  const outside = at('azure', SHEET.teeX - SHEET.houseR - SHEET.stoneR - 6, SHEET.cy + 90);
  const inHouse = houseStones([touching, outside]);
  assert.equal(inHouse.length, 1);
  assert.equal(inHouse[0].stone.team, 'crimson');
});

test('hammer passing: loser of the end gets it, blank end keeps it', () => {
  assert.equal(nextHammer('crimson', 'crimson'), 'azure');
  assert.equal(nextHammer('crimson', 'azure'), 'crimson');
  assert.equal(nextHammer('azure', 'azure'), 'crimson');
  assert.equal(nextHammer('azure', null), 'azure');
  assert.equal(nextHammer('crimson', null), 'crimson');
});

test('throw order: non-hammer first, alternating, eight each', () => {
  const order = throwOrder('azure');
  assert.equal(order.length, STONES_PER_END * 2);
  assert.equal(order[0], 'crimson');
  assert.equal(order[order.length - 1], 'azure');
  assert.equal(order.filter((t) => t === 'crimson').length, 8);
  assert.equal(order.filter((t) => t === 'azure').length, 8);
  for (let i = 1; i < order.length; i++) assert.notEqual(order[i], order[i - 1]);
});

test('AI draws into an empty house and solves the weight', () => {
  const state = {
    stones: [], team: 'azure', hammer: 'crimson',
    stonesLeft: { crimson: 8, azure: 8 }, end: 1, ends: 4,
    score: { crimson: 0, azure: 0 },
  };
  const shot = chooseShot(state, DIFFICULTIES.pro, makeRng(11));
  const sim = simulateShot([], { team: 'azure', angle: shot.angle, power: shot.power, spin: shot.spin });
  const d = Math.hypot(sim.stone.x - shot.target.x, sim.stone.y - shot.target.y);
  assert.ok(d < 42, `AI draw finished ${d.toFixed(0)} from its target`);
});

test('AI calls a takeout against an open counter, a guard when counting', () => {
  const base = {
    team: 'azure', hammer: 'crimson', stonesLeft: { crimson: 4, azure: 4 },
    end: 2, ends: 4, score: { crimson: 2, azure: 0 },
  };
  const attack = chooseCall({ ...base, stones: [at('crimson', SHEET.teeX - 8, SHEET.cy + 12)] }, DIFFICULTIES.club);
  assert.equal(attack.type, 'takeout');
  const defend = chooseCall({ ...base, stones: [at('azure', SHEET.teeX - 8, SHEET.cy + 12)] }, DIFFICULTIES.club);
  assert.equal(defend.type, 'guard');
  const guards = guardStones([at('azure', 812, SHEET.cy), at('crimson', SHEET.teeX, SHEET.cy)]);
  assert.equal(guards.length, 1);
});

test('AI execution error shrinks with difficulty and is seed-deterministic', () => {
  const state = {
    stones: [at('crimson', SHEET.teeX - 8, SHEET.cy + 12)], team: 'azure',
    hammer: 'crimson', stonesLeft: { crimson: 4, azure: 4 },
    end: 2, ends: 4, score: { crimson: 2, azure: 0 },
  };
  const a = chooseShot(state, DIFFICULTIES.club, makeRng(99));
  const b = chooseShot(state, DIFFICULTIES.club, makeRng(99));
  assert.equal(a.angle, b.angle);
  assert.equal(a.power, b.power);
  const spread = (diff) => {
    const rng = makeRng(5);
    let total = 0;
    for (let i = 0; i < 40; i++) {
      const s = chooseShot(state, diff, rng);
      total += Math.abs(s.power - a.power);
    }
    return total;
  };
  assert.ok(spread(DIFFICULTIES.rookie) > spread(DIFFICULTIES.pro));
});

test('AI sweepers work when the stone projects short', () => {
  const stone = at('azure', 600, SHEET.cy);
  stone.vx = 150;
  assert.ok(sweepIntensityFor(stone, { x: SHEET.teeX, y: SHEET.cy }) > 0);
  const fast = at('azure', 600, SHEET.cy);
  fast.vx = 420;
  assert.equal(sweepIntensityFor(fast, { x: SHEET.teeX, y: SHEET.cy }), 0);
});

test('speedForDistance inverts stoppingDistance', () => {
  const v = speedForDistance(900, 0);
  assert.ok(Math.abs(stoppingDistance(v) - 900) < 1e-6);
  const v2 = speedForDistance(500, 180);
  assert.ok(Math.abs(stoppingDistance(v2) - stoppingDistance(180) - 500) < 1e-6);
});

/** Play one full end with both sides using the AI brain (seeded). */
function playEnd(hammer, seed, difficulty = DIFFICULTIES.club) {
  const rng = makeRng(seed);
  const stones = [];
  const stonesLeft = { crimson: STONES_PER_END, azure: STONES_PER_END };
  for (const team of throwOrder(hammer)) {
    const shot = chooseShot({
      stones, team, hammer, stonesLeft, end: 1, ends: 4,
      score: { crimson: 0, azure: 0 },
    }, difficulty, rng);
    const sim = simulateShot(stones, { team, angle: shot.angle, power: shot.power, spin: shot.spin });
    stones.length = 0;
    stones.push(...sim.stones);
    settleStones(stones, sim.stone.id, sim.contact);
    stonesLeft[team] -= 1;
  }
  return { stones, result: scoreEnd(stones) };
}

test('a full simulated end completes with a legal score', () => {
  for (const seed of [1, 7, 42, 1234]) {
    const { stones, result } = playEnd('crimson', seed);
    assert.ok(stones.length <= 16);
    assert.ok(result.points >= 0 && result.points <= 8);
    if (result.points > 0) assert.ok(['crimson', 'azure'].includes(result.team));
    for (const s of stones) {
      assert.ok(s.inPlay);
      assert.ok(s.x - SHEET.stoneR > SHEET.hogFarX || s.x + SHEET.stoneR >= SHEET.hogFarX);
    }
  }
});

test('a full simulated 4-end match: hammer and totals stay consistent', () => {
  let hammer = 'crimson';
  const score = { crimson: 0, azure: 0 };
  for (let end = 1; end <= 4; end++) {
    const { result } = playEnd(hammer, 1000 + end);
    if (result.team) score[result.team] += result.points;
    const expected = result.team === null ? hammer : (result.team === 'crimson' ? 'azure' : 'crimson');
    hammer = nextHammer(hammer, result.team);
    assert.equal(hammer, expected);
  }
  assert.ok(score.crimson + score.azure >= 0);
  assert.ok(Number.isInteger(score.crimson) && Number.isInteger(score.azure));
});

test('pro AI outscores rookie AI over seeded ends (difficulty is real)', () => {
  let proPoints = 0;
  let rookiePoints = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const rng = makeRng(seed * 77);
    const stones = [];
    const stonesLeft = { crimson: 8, azure: 8 };
    // Crimson = pro, azure = rookie, hammer alternates by seed parity.
    const hammer = seed % 2 ? 'crimson' : 'azure';
    for (const team of throwOrder(hammer)) {
      const diff = team === 'crimson' ? DIFFICULTIES.pro : DIFFICULTIES.rookie;
      const shot = chooseShot({
        stones, team, hammer, stonesLeft, end: 1, ends: 4,
        score: { crimson: 0, azure: 0 },
      }, diff, rng);
      const sim = simulateShot(stones, { team, angle: shot.angle, power: shot.power, spin: shot.spin });
      stones.length = 0;
      stones.push(...sim.stones);
      settleStones(stones, sim.stone.id, sim.contact);
      stonesLeft[team] -= 1;
    }
    const result = scoreEnd(stones);
    if (result.team === 'crimson') proPoints += result.points;
    if (result.team === 'azure') rookiePoints += result.points;
  }
  assert.ok(proPoints >= rookiePoints, `pro ${proPoints} vs rookie ${rookiePoints}`);
});
