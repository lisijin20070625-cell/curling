# curling

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

[![rank](https://make.fun/badge/best-curling-game-20261228-2125/lisijin20070625-cell/curling/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

[![reward](https://make.fun/badge/best-curling-game-20261228-2125/lisijin20070625-cell/curling/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

# Frostline Curling — a complete curling match in your browser

You skip the **Crimson** rink against the **Azure AI** over 4 or 8 ends,
eight stones each per end, on a sheet seen from above: hack on the left,
house on the right, pebbled ice, painted rings, hog lines and all. Aim with
the mouse along a trajectory guide that is simulated with the real physics,
hold to charge your weight, pick in-turn or out-turn, release — then sweep
your sweepers' brushes across the pebble to stretch the stone and hold its
line while it curls into the house.

**The ice is honest:** one deterministic fixed-timestep simulation core
drives the aim guide, the AI's shot solver and the game itself. Curl grows
as the stone dies, sweeping cuts friction and straightens the line,
collisions transfer momentum with a spin kick, hog-line and out-of-play
stones come off, the closest stone counts, and the hammer passes to the
team that didn't score (a blank end keeps it). No network, no build step,
no external assets — every pixel and sound is generated in code.

## Open it

- **Local server:** `node serve.ts` then visit <http://localhost:8080>
  (Node 22+, standard library only).
- **Hand-in check:** `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts`
  copies `game/` and `screenshots/` to `out/` and writes `out/dossier.json`.
- **Tests:** `node --test tests/curling.test.mjs` — friction, curl, sweeping,
  collisions, hog line, scoring, hammer, AI shot choice and determinism,
  plus full simulated ends and a 4-end match.

## How to play

| Input | Action |
| --- | --- |
| Mouse | Aim (the dotted line is the true simulated path, curl included) |
| Hold mouse / Space, release | Charge power on the meter, throw on release |
| `Q` / `E` | In-turn (curls right) / out-turn (curls left) |
| `←` `→` / `↑` `↓` / `Enter` | Fine aim / preset power / throw at preset |
| Wiggle mouse, or hold Space / mouse | Sweep while your stone slides |
| `P` / `H` / `M` / `R` | Pause / help / mute / back to title |

The power meter is zoned like a skip's call: hog-line danger, guard weight,
draw weight, takeout, peel. The HUD always shows the end, who holds the
hammer, the running score, the per-end scoreboard and stones remaining.

## The Azure skip

The AI reads the house — who is counting, where the guards sit, stones left,
hammer — and calls draws, centre and corner guards, takeouts, peels,
freezes and hit-and-stays. It then solves angle and weight by simulating
the delivery on the same ice and correcting the error, so it genuinely
plays your sheet; difficulty (Rookie / Club / Pro) only changes its
execution error and ambition. Its sweepers judge weight and work the brush
when a stone projects short, leaving the same polished trail yours do.

Screenshot states: `game/index.html?shot=title|aim|sweep|score` (serve over
HTTP, e.g. `node serve.ts`).

## Layout

```
game/index.html   page shell (open via the local server)
game/style.css    overlay panels (title, help, end and match results)
game/physics.js   deterministic simulation core: friction, curl, collisions, rules
game/ai.js        the Azure skip: shot choice, physics-based solver, sweeping
game/render.js    all canvas artwork: sheet, house, stones, sweepers, HUD
game/audio.js     synthesized WebAudio: slide rumble, clacks, sweep, chimes
game/main.js      match controller, input, overlays, screenshot scenes
tests/            Node test suite for physics, rules and AI
screenshots/      1280×720 captures (title, aim, sweep, score)
main.ts           hand-in entrypoint (copies game/ + screenshots/, writes dossier)
serve.ts          local static server for game/
vendor/           vendored make.fun dossier library (from the kit)
```

One rules simplification, noted in the in-game help: there is no
free-guard-zone, so guards can be peeled from the first stone.

## License

MIT — see [LICENSE](LICENSE).
