# Testing and quality assurance plan

State of the code: commit `68aca9c`, audited on 2026-12-23. No test was added or changed for this audit.

This document describes which tests exist, what they miss, and which tests each phase of `MASTER_DEVELOPMENT_ROADMAP.md`
has to bring along. IDs such as K-02 are findings in `BUGS_AND_TECHNICAL_DEBT.md`; REG-K02 is the regression test for
that finding.

**Contents:** [1 In short](#1-in-short) · [2 What exists today](#2-what-exists-today) ·
[3 What is missing](#3-what-is-missing) · [4 Levels of testing](#4-levels-of-testing) ·
[5 The collision rig](#5-the-collision-rig) · [6 Rules that must always hold](#6-rules-that-must-always-hold) ·
[7 Regression test for every finding](#7-regression-test-for-every-finding) ·
[8 Scenario catalogue](#8-scenario-catalogue) · [9 Missions after physics changes](#9-missions-after-physics-changes) ·
[10 Tests for the new systems](#10-tests-for-the-new-systems) · [11 Performance tests](#11-performance-tests) ·
[12 Hand tests](#12-hand-tests) · [13 When what runs](#13-when-what-runs) · [14 Limits](#14-limits)

## 1 In short

All 1,023 unit and integration tests and all 78 browser tests pass, and the audit still found 74 problems. The tests are
good, but they check the parts and rarely the places where parts meet. They also often check *that* something happened,
not whether it was right.

The plan has six parts:

1. A **collision rig** that runs vehicles, people, props and walls together without a browser (task P1-01).
2. **Rules that must always hold**, checked by one small audit function in every test level and in long runs.
3. **One regression test per finding**, written before the fix and failing at first.
4. A **catalogue of scenarios** for collisions, people, world, water and sound.
5. **Benchmarks as a gate** after every phase, with two new worst-case scenes.
6. **Hand tests by the owner** for what no test can judge: feel, sound and look.

## 2 What exists today

### Automated

| Kind | Tool | Amount | Time | Runs |
|---|---|---|---|---|
| Types | TypeScript, strict | Game, Node scripts, browser tests | – | Every push, `npm run typecheck` |
| Code rules | ESLint, Prettier, dependency-cruiser | 548 modules, layers without cycles, no `Math.random`, no wall clock in the simulation | – | Every push, `npm run lint` |
| Unit and integration | Vitest | 113 files, 1,023 tests, of which 197 in 15 files run real physics in Node | 25 to 46 s, depending on load | Every push, `npm run test` |
| Browser | Playwright, production build, software renderer, preset Low | 18 files, 78 tests | 35 min in one run; 10 parallel parts on GitHub | Every push, `npm run test:e2e` |
| Benchmarks | `scripts/bench.mjs` | 6 scenarios | About 70 s each | By hand, `npm run bench` |

**Unit and integration tests by area**

| Area | Files | Tests | Well protected | Thin or not covered |
|---|---|---|---|---|
| `vehicles` | 8 | 171 | Handling of all 13 road vehicles, recovery, sinking, boats | Damage, dents, glass, drawing |
| `audio` | 9 | 139 | Synthesis, music, voices limit, spatial maths | Which event plays which sound |
| `core`, `ecs` | 14 | 111 | Loop, random numbers, input, weather, sky, entities | Failures inside a system |
| `missions` | 8 | 95 | Runner, validator, activities, overturned mission cars | `MissionStage` |
| `characters` | 10 | 80 | Motor, player, animation, body shape | Getting up, budget of ragdolls |
| `content` | 7 | 72 | Every mission from start to end, prices, radio, names | – |
| `world` | 10 | 69 | Generator, meshes, streaming plan | Props, workers, streaming in operation |
| `ai` | 12 | 59 | Traffic rules, combat tactics, crowd smoothness | Reactions, traffic manager |
| `combat` | 5 | 43 | Weapons, hit zones, fire spread, lock-on | Explosions, cars against people |
| `rendering` | 9 | 43 | Culling, light map, fog, sky model, camera | Lost graphics context |
| `police` | 6 | 34 | Heat, witnesses, routes, pursuit | `PoliceManager` |
| `game` | 6 | 31 | Footsteps, voice files, start parameters | Wiring of the scenes |
| `save` | 3 | 26 | Migrations, slots, settings | – |
| `economy`, `ui`, `physics`, `debug` | 6 | 50 | Shops, dials, key bindings, collision groups | Contacts |

**Integration tests with real physics** (all in `src/`)

| File | Tests | Covers |
|---|---|---|
| `vehicles/handling.int.test.ts` | 66 | Acceleration, top speed, braking, grip, stability, kerbs, thin walls, per model |
| `vehicles/recovery/vehicle-recovery.int.test.ts` | 44 | Every model in five positions, walls, slopes, getting out |
| `missions/rollover.int.test.ts` | 15 | Mission cars on their roof, passengers, escorts |
| `characters/controller/character-motor.int.test.ts` | 12 | Walking, kerbs, jumping, climbing, swimming, slopes |
| `vehicles/vehicle-world.int.test.ts` | 10 | Parked cars stay still, one crash, explosion, repair, parking |
| `characters/player/player.int.test.ts` | 8 | Running, falls, death, camera along walls |
| `physics/physics.int.test.ts` | 8 | Groups, free fall, rays, resting stacks |
| `vehicles/sim/boat-sim.int.test.ts` | 7 | Floating, speed, reversing |
| `combat/hitscan.int.test.ts` | 6 | Hit zones, walls, armour, deadly shots |
| `vehicles/sim/hull-water.int.test.ts` | 6 | Floating, flooding, sinking of every road vehicle |
| `characters/ragdoll/ragdoll.int.test.ts` | 4 | Falling, taking over the pose, start inside a solid |
| `police/pursuit.int.test.ts` | 4 | Spike strips, chase, ramming |
| `ai/combat/arena.int.test.ts` | 3 | Cover, flanking, retreat, fist fights |
| `ai/pedestrians/crowd.int.test.ts` | 2 | Smooth walking and panic for 60 s |
| `ai/traffic/physics-driver.int.test.ts` | 2 | Driving through junctions, switching to physics |

**Browser tests** (all in `e2e/`)

| File | Tests | Covers |
|---|---|---|
| `m0-boot.spec.ts` | 5 | Start, falling boxes, input, console, pause |
| `m1-city.spec.ts` | 10 | Same city as in Node, seven views, ground colliders, a prop is knocked over |
| `m2-player.spec.ts` | 7 | Walking, climbing, falling, swimming, camera, key bindings |
| `m3-vehicles.spec.ts` | 6 | Driving, stealing, hot-wiring, crash and explosion, bike and boat |
| `m4-traffic.spec.ts` | 6 | Traffic, crossings, gunshot, a pedestrian is hit, density |
| `m5-combat.spec.ts` | 6 | All weapons, gamepad aim, arena, cover, death |
| `m6-police.spec.ts` | 7 | Witnesses, units per level, spikes, arrest, respawn, evasion, respray |
| `m7-missions.spec.ts` | 3 | First mission, choice, retry |
| `m8-environment.spec.ts` | 3 | Hours and weather |
| `m9-audio.spec.ts` | 7 | Start of sound, voice limit, siren, radio, footsteps, speech |
| `m10-economy-save.spec.ts` | 3 | Shop, garage, save and load, map, weapon wheel |
| `m11-story-activities.spec.ts` | 3 | Two late missions, taxi and race |
| `m12-polish.spec.ts` | 2 | End of the story, shadow materials |
| `people.spec.ts`, `rollover.spec.ts`, `water.spec.ts` | 7 | Bodies and stance, overturned cars, sinking and drowning |
| `screen-mode.spec.ts`, `exit-game.spec.ts` | 3 | Full screen, leaving the game |

### Manual

There is no written procedure for tests by hand. This is what exists:

- `PLAN.md` asks for a driving test by the owner after M3, which took place, and for a final playthrough (§9, item 17),
  which is **still open**.
- Good tools: a console with 92 commands, 44 state views (probes), an overlay (`?debug=1`), a test course (`course`,
  `tpplayer pad`), a character lab (`?scene=lab`), a physics playground (`?scene=playground`), recorders for jitter
  (`animtrace`) and for camera errors (`camaudit`).

Section 12 turns these tools into ten short test scripts.

### Why the present tests did not find the bugs

| Test | What it checks | What it lets through |
|---|---|---|
| "a heavy impact knocks a street prop loose" (`m1-city.spec.ts`) | At least one prop is loose afterwards | The body that hit it stops dead (K-02) |
| "a wheel that came off is back on" (`vehicle-recovery.int.test.ts`) | Sets `detached = true` by hand, then repairs | Wheels never come off in a crash (V-01) |
| "a car hitting a pedestrian ragdolls them" (`m4-traffic.spec.ts`) | The person falls | The car feels nothing (K-07), nobody around reacts (N-02) |
| "a hard crash dents the body and hurts the engine" (`vehicle-world.int.test.ts`) | One speed, one wall | The damage is the same from 43 km/h on (V-02), a roof landing does none (V-03) |

## 3 What is missing

No tool measures coverage in this project; that would need one more development package. This list was made by reading.

| Component | Lines | Tested today by | What can break unnoticed |
|---|---|---|---|
| `src/vehicles/damage/vehicle-damage.ts` | 538 | Five cases in `vehicle-world.int.test.ts` | Thresholds, dents, glass, wheels, fire |
| `src/combat/vehicle-impacts.ts` | 102 | Nothing | Everything about cars that hit officers, fighters or the player |
| `src/combat/explosions.ts`, `src/combat/fire/fire-system.ts` | 222 | One browser test, in passing | Radius, cover, chain reactions |
| `src/world/props/prop-manager.ts` | 335 | Two tests, both about drawing | Knocking over, debris, colliders |
| `src/characters/npc/npc-character.ts` | 808 | In passing | Getting up, ragdoll budget, dying |
| `src/ai/traffic/traffic-manager.ts` | 674 | Browser tests, in passing | Reactions, change between simple and full physics |
| `src/vehicles/player/player-vehicle-controller.ts` | 767 | Browser tests, `rollover.int.test.ts` | Getting in and out, bailing out |
| `src/missions/mission-stage.ts` | 1,757 | `rollover.int.test.ts` | Spawning, rams, removal of actors |
| `src/police/police-manager.ts` | 1,294 | Browser tests | Crews, dispatch, clean-up |
| `src/game/scenes/audio-setup.ts`, `src/game/audio/vehicle-sounds.ts` | 1,412 | Browser tests for siren and footsteps | Which sound belongs to which event |
| `src/world/streaming/worker-pool.ts`, `src/world/streaming/chunk-streamer.ts` | 485 | Nothing direct | Lost chunks, order, dead workers |
| `src/vehicles/body/vehicle-view.ts` | 288 | Nothing | Detail levels, dents, lights |

Kinds of tests that do not exist at all:

- Any display rate other than 60 Hz in motion tests (R-01, R-02)
- Sessions longer than two minutes (S-04)
- Real graphics hardware, presets Medium and High, other browsers (Q-03)
- Mission drives with real vehicle physics: the headless player jumps from place to place
- Failures on purpose: an exception in a system, a dead worker, a lost graphics context (R-03, R-04, R-10)
- Sound compared with the event that caused it (A-04)

## 4 Levels of testing

Use the cheapest level that can show the error.

| Level | What it is | Time budget | Right for |
|---|---|---|---|
| **Unit** | Pure functions | Milliseconds | Damage curves, choices, state machines, tables |
| **Rig** | Real physics and systems on a small test yard in Node (section 5) | All together under 2 min | Collisions, falls, props, people against cars |
| **City** | Real physics and systems in the generated city, seed 74613 | All together under 2 min | Walking lines, surfaces, roofs, traffic, routes |
| **Browser** | Production build with virtual keys | At most 40 min in one run | Whole chains, drawing, sound, menus |
| **Bench** | Measured scene on the reference laptop | 70 s per run | Frame time, memory |
| **Hand** | The owner plays a script | 10 to 15 min per script | Feel, look, sound |

Rules for new tests, drawn from the errors above:

1. **Check amount and direction, not only existence.** "The car loses 3 to 12 % of its speed", not "the bin is loose".
2. **Let the real event cause the state.** Do not set `detached = true`; crash the car.
3. **Look at both sides of a contact,** and at what happens around it.
4. **Test a range, not a point:** several speeds, angles, masses, slopes.
5. **Fixed random seeds.** For behaviour with chance: three seeds, and statements about shares ("at least 80 %").
6. **Wait in simulated time,** with `waitTicks` and `waitProbe` from `e2e/helpers.ts`, never in milliseconds.
7. **A test that fails now and then is a finding.** It is examined, not repeated until it passes.

## 5 The collision rig

Built in task P1-01, in `src/game/rig`. Run it with `npx vitest run src/game/rig`.

**What it contains.** Flat ground, walls at any angle, slopes of 5, 10 and 20 %, a flat roof, a quay with water, all
prop types, a straight sidewalk with a crowd, and vehicles of every class. It uses the real classes `VehicleManager`,
`VehicleDamage`, `NpcManager`, `Crowd`, `PropManager` and `EventBus`, in the order in which `src/game/engine.ts` and the
set-ups in `src/game/scenes` register them: `CollisionRig` calls the same set-up functions as the game on an engine
without a page (`createHeadlessEngine()`). `SIMULATION_ORDER` and `PICTURE_ORDER` in `src/game/rig/system-order.ts` hold
the order, and `e2e/rig.spec.ts` compares them with the running game. The ground is a triangle mesh like the one of the
city, because people sink into very large boxes (single precision). A second kind of ground is a piece of the real city,
seed 74613.

**What it offers.** A few functions that return a report instead of asserting inside: a crash (vehicle, speed, target,
angle, offset), a fall (person, impulse, ground), a crowd run (people, obstacles, seconds). The report holds speed before
and after, all impacts and events with their step, health, glass, wheels, and the final position of everything.

**How it is used.** In the first task each finding gets a test marked as expected to fail (`it.fails` in Vitest). The fix
removes the mark. When a test starts to pass by accident, Vitest reports that as well. Two helpers in
`src/core/testing/known-bug.ts` keep these marks honest:

- `knownBug(name, body)` accepts only a failed expectation as the known error. Any other exception fails the run.
- `given(condition, what)` states what must be true before the test can say anything, such as "the car reached the wall".

`VITE_SHOW_BUGS=1 npx vitest run <file>` runs them as ordinary tests and prints how each one fails.

| File in `src/game/rig` | Covers |
|---|---|
| `vehicle-crash.int.test.ts` | REG-K01, REG-K02, REG-K11, REG-V01 to REG-V03, REG-V06, REG-A04 (glass) |
| `vehicle-damage.int.test.ts` | REG-V04, REG-F05 (tyres) |
| `vehicle-wrecks.int.test.ts` | REG-V05 |
| `occupants.int.test.ts` | REG-V09 |
| `traces.int.test.ts` | REG-V10 |
| `forces.int.test.ts` | REG-R07 |
| `city-traffic.int.test.ts` | P3-08: ten minutes of rain; REG-K15 with real cars |
| `pursuit-drives.int.test.ts` | P3-08: police cars at full speed through the city, dry, wet and with a flat tyre |
| `jammed.int.test.ts` | REG-V11 |
| `wheels.int.test.ts` | REG-V12 |
| `seats.int.test.ts` | REG-V13 |
| `people-and-cars.int.test.ts` | REG-K03, REG-K05 to REG-K07, REG-S02 |
| `falls.int.test.ts` | REG-K04, REG-C01 |
| `display-rate.int.test.ts` | REG-R01, REG-R02, PV-7 |
| `city.int.test.ts` | REG-K08, REG-K10, REG-N06, REG-W04, REG-S01, REG-S08, REG-S09 |
| `senses.int.test.ts` | REG-N01, REG-N02 |
| `city-people.int.test.ts` | REG-N03: walking round things in every district |
| `city-flight.int.test.ts` | REG-N04 |
| `feet.int.test.ts`, `joints.int.test.ts`, `injuries.int.test.ts` | REG-C07, REG-C02, REG-C05 |
| `city-pastimes.int.test.ts` | REG-C06 |
| `city-drive.int.test.ts` | REG-N09 |
| `drives.int.test.ts`, `mission-ram.int.test.ts` | Taxi fares and deliveries with real physics (section 9), REG-M01 |
| `physics-laws.int.test.ts` | PV-2 to PV-6, PV-8 |
| `rig.int.test.ts` | REG-Q01: order of the systems, PV-1, PV-10, what we rely on in Rapier, and that the check of the rules in section 6 finds planted errors |

Findings that need no rig have their test beside the code: REG-N05 in `traffic-sim.test.ts`, REG-A06 in
`footsteps.test.ts`, REG-M02 in `mission-runner.test.ts`, REG-R03 in `events.test.ts` and `scheduler-faults.test.ts`,
REG-R04 in `worker-pool.test.ts`, REG-C03 in `movement.test.ts`, REG-C04 in `transitions.test.ts`, REG-C09 in
`character-motor.int.test.ts`, REG-W03 in `walking-line.test.ts`. The choices behind REG-N01 and REG-N02 are also tested in
`mind.test.ts`, the feet of REG-C07 in `slopes.test.ts`. REG-R10 is `e2e/context-loss.spec.ts`.

### Experiments that become permanent tests

| Experiment of the audit | Becomes |
|---|---|
| E1, E2, E7 crashes and drops | REG-V01, REG-V02, REG-V03 |
| E3, E10, E42 cars against people | REG-K05, REG-K06, REG-K07 |
| E4, E4b, E41 people against cars | REG-K03 |
| E5 body motion | REG-V08, in `handling.int.test.ts` |
| E6, E47, E48, E50 falls | REG-C01, REG-K04, REG-C02 |
| E8, E14, E20 walking and fleeing | REG-N03, REG-N04, REG-W03 |
| E9, E40 street furniture | REG-K02 |
| E12, E15 traffic | REG-N05, REG-N07 |
| E13, E17 surfaces and roofs | REG-W04, REG-K08, REG-K09 |
| E16 display rate | REG-R01 |
| E25 appearing and disappearing | REG-N09 |
| E51, E52 abilities of Rapier | Contract tests: they fail when a library update changes what we rely on |

### Validation of the physics

These checks compare the simulation with physical laws, not with the present behaviour.

| ID | Check | Limit |
|---|---|---|
| PV-1 | Impulse of an impact equals mass × change of speed | 5 % (prototype: 0.3 %) |
| PV-2 | A collision never adds energy | Sum afterwards at most 102 % of the sum before |
| PV-3 | A crash mirrored left to right gives the mirrored result | 5 % |
| PV-4 | More speed never means less damage | Always, from 5 to 160 km/h |
| PV-5 | Speeds after a crash follow the ratio of the masses | 10 % |
| PV-6 | Stacks and wrecks come to rest | After 10 s all asleep, drift below 5 cm |
| PV-7 | The result does not depend on the display rate | Same result when drawn at 30, 60, 90 and 144 Hz and in slow motion |
| PV-8 | Braking distance equals speed² ÷ (2 × grip × 9.81) on every surface | 15 %; 20 % above 3,000 kg, whose rear brakes are held back on purpose |
| PV-9 | Free fall | 1 % (exists in `physics.int.test.ts`) |
| PV-10 | The same run twice gives the same result | Same positions at the end |

## 6 Rules that must always hold

One small function checks these rules on the living world: positions, contacts, counters. The rig, the city tests, the
browser tests and the long run call it, and the debug overlay shows its findings. The first eight rules are the ones the
owner asked for.

| ID | Rule | Limit | Guarded today by | Gap to close |
|---|---|---|---|---|
| INV-1 | A vehicle does not turn its wheels while it stands still | Below 0.1 m/s and without throttle: wheels below 0.05 rad/s | `vehicle-world.int.test.ts` (engine idling, all three kinds of drive, reverse gear) | Traffic at a red light, after a crash, on slopes, after being righted, and the *drawn* wheel |
| INV-2 | People do not disappear unexpectedly | Nobody is removed while in view and larger than a few pixels | Nothing | Record a reason for each removal; REG-N09, REG-F01 |
| INV-3 | Characters do not shake in normal movement | No reversal of heading, height within 4 mm per step on level ground | `crowd.int.test.ts`, `character-motor.int.test.ts`, `people.spec.ts` | Slopes, stairs, crowds at an obstacle, 90 and 144 Hz (REG-R01) |
| INV-4 | Vehicles behave correctly after rolling over | They can be righted or left, and drive on | `vehicle-recovery.int.test.ts`, `rollover.int.test.ts`, `rollover.spec.ts` | – |
| INV-5 | Characters and vehicles interact correctly with water | They float, sink, swim and drown by the rules | `hull-water.int.test.ts`, `boat-sim.int.test.ts`, `character-motor.int.test.ts`, `water.spec.ts` | Ragdolls, props and traffic cars that fall into the water |
| INV-6 | Collisions trigger the right responses | Each pair of bodies in section 8.2 has its result | One wall crash, one pedestrian, one prop | The whole matrix |
| INV-7 | Sound corresponds to the physical event | One sound per event, right material, at most two frames late | `footsteps.test.ts` and `m9-audio.spec.ts` for steps and sirens | Crashes, scraping, glass, props, bodies (REG-A01, REG-A04) |
| INV-8 | Missions stay intact after changes to the physics | All ten missions and all jobs can be finished | `missions.test.ts`, `activities.test.ts`, `rollover.int.test.ts`, `m7-missions.spec.ts`, `m11-story-activities.spec.ts` | Drives with real physics (section 9) |
| INV-9 | Nobody stands under the ground or inside something solid | At most 5 cm of overlap | Nothing | REG-K04, REG-N03 |
| INV-10 | Nothing hangs in the air | A body at rest has support within 10 cm | Nothing | REG-C01 |
| INV-11 | A standing vehicle is moved only by a vehicle, a blast, water or a person who rights it | Below 5 cm per minute | `vehicle-world.int.test.ts`, without people | REG-K03 |
| INV-12 | A light object never stops a heavy one | Loss of speed at most twice the share of the masses, plus 5 % | Nothing | REG-K02, REG-K07 |
| INV-13 | A fault in one system does not end the game | The game goes on or saves and explains | Nothing | REG-R03, REG-R04, REG-R10 |
| INV-14 | Numbers stay finite and counts stay within limits | No NaN; at most 150 awake bodies, 32 voices, limits of the preset for people and cars | `voice-limiter.test.ts`, `m4-traffic.spec.ts` | Bodies, debris, lists that only grow |
| INV-15 | Old saves can be loaded | Every fixture in `src/save/fixtures` | `save-migrations.test.ts` | A new fixture with each change of the format |

## 7 Regression test for every finding

*Today* is the value measured or read in the audit. It should be reproduced before the fix. *Level* is explained in
section 4.

### Collisions

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-K01** | Every road vehicle against a wall, a sedan also at 70° to 20°; ten cars in a pile-up; the resolver alone (`src/physics/contacts.int.test.ts`) | One impact per pair of bodies; normal within 10°, speed within 5 %; a scrape as long as the contact | 1 to 11 events, no direction | Rig | P1-02, P5-08 |
| **REG-K02** | Sedan at 50 and 80 km/h into bin, bench, lamp, traffic light, hydrant | At most 12 % of the speed lost (bin 10 %), engine above 90 %; the prop flies off; passing at 0.3 m knocks nothing over; trees and bollards still stop the car | Standstill in one step | Rig, Browser | P1-07 |
| **REG-K03** | 24 people, a car or a bus across the sidewalk, 60 s; the player walking against a car; a car at 11 km/h into a person; the player on a car roof | Car moves less than 5 cm, no damage; the person is pushed aside; the player stands and is blocked by the side of the car | Up to 10 m, engine destroyed in 4 of 6 runs | Rig, Browser | P1-03, P2-03 |
| **REG-K04** | 200 falls: slopes of 5 and 10 %, on cars, beside walls, on roofs; NPC and player | Nobody ends more than 5 cm below the ground or inside something | 0.51 and 0.94 m too deep; 30 of 40 inside the car | Rig, Browser | P1-05 |
| **REG-K05** | The same car at 3, 5, 10 and 20 m/s into a civilian, an officer, a fighter, a story character and the player | Same damage, same kind of result, exactly one event with person, vehicle, cause and speed | Two sets of rules | Rig | P1-04 |
| **REG-K06** | A car rolls towards and away from a person at 3 m/s | Nothing happens when it moves away | Damage when it moves away | Rig | P1-04 |
| **REG-K07** | Sedan at 50 km/h into a person; a motorbike likewise | The car loses 0.7 m/s (± 20 %) and reports an impact; the rider falls | No effect | Rig | P1-04 |
| **REG-K08** | Height of every flat roof against its collider; walking against the parapet | At most 2 cm of difference; the parapet blocks | 1.10 m on all 605 roofs | City | P1-11 |
| **REG-K09** | A box dropped on every pitched and sawtooth roof | It rests on the drawn roof, ± 10 cm | Sinks in | City | P4-07 |
| **REG-K10** | Player and car against crane, water tank, air-conditioning unit, billboard | Both are stopped | No resistance | City, Browser | P1-11 |
| **REG-K11** | Sedan at 40 and 60 km/h along a flat wall, at 10 to 34° | Every push is square to the wall, ± 3° | Up to 20° off, up to 9 m/s against the way of the car | Rig | P3-02 |
| **REG-K13** | All lanes of three cities, all props | Nothing lower than 3 m within 1.25 m of the middle of a lane | 36 props in the way | City data | P3-08 |
| **REG-K14** | All ways through the junctions of three cities; a car at the end of every lane | None folds back; no car stays behind on its lane | 17 to 36 folded per city, cars lost on 3 lanes | City data, traffic model | P3-08 |
| **REG-K15** | Ways of junctions side by side; a car turns off in front of another; a car passes another | Crossing ways are known; the bodies never touch | 56 crashes in 10 minutes, 80 in the rain | City data, traffic model, Rig | P3-08 |

### Vehicles

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-V01** | Front corner against a wall at 30 and 80 km/h | At 80 a wheel comes off and lies in the street, at 30 not | Never in 24 crashes | Rig | P1-08 |
| **REG-V02** | Wall and car against car, 5 to 160 km/h, all 13 road vehicles | No glass damage below 10 km/h, cracks from 15, shattering from 30, engine damage grows up to 120 km/h | Cracks at 5, shattered at 11, maximum at 43 km/h | Rig | P1-08 |
| **REG-V03** | Drop onto the roof from 2, 5 and 10 m | An impact, a dented roof, broken glass, damage that grows with height | No event | Rig | P1-08 |
| **REG-V04** | Damage to one zone at a time | Front corner pulls to one side, cooling costs power, a flat tyre drags; at moderate damage the car still reaches 60 km/h | One number for everything | Rig | P3-03 |
| **REG-V05** | One crash, then compare near and far mesh and their normals | Same dent within 5 cm, normals within 5° of the surface; at most 1 ms | Far mesh unchanged | Unit, Browser | P3-04 |
| **REG-V06** | Hit at 30 m/s; a wide hit | Dent within 10 cm of the contact; several dents for a wide hit | Up to 0.5 m beside it | Rig | P1-08 |
| **REG-V07** | Braking from 100 km/h on dry and wet asphalt, grass, gravel | Wet + 35 % (± 10), grass + 80 % (± 20) | No difference | Rig | P3-01 |
| **REG-V08** | Steady bend, braking and a swerve from side to side, per class | Roll 2 to 6° per g by class, sedan 3 to 4°; dive by class; level again within 1.6 s; at most 14° from upright; all other targets unchanged | 0.5 to 1.2° | Rig | P3-02 |
| **REG-V09** | Driver in a wall crash at 30, 60, 100 and 130 km/h | None at 30, severe above 100, never less with more speed | No injury | Rig, Browser | P3-05 |
| **REG-V10** | Full braking from 80 km/h; sliding along a wall; driving on grass | A mark of at least 10 m, sparks, dust; one draw for all marks | Nothing | Rig, Browser | P3-06 |
| **REG-V11** | A damaged car is righted; an AI car is jammed: something in its way, a parked car, its nose at a wall, walls all round | Damage and missing wheel stay; the AI car is free within 30 s | Repaired; AI cars not covered | Rig | P3-08 |
| **REG-V12** | A car on top of a car; the lower one drives off; wheels over a flat slab and over somebody who lies there | The lower one feels the weight (± 5 %), the wheel is lifted; the stack rests after 10 s | No force | Rig | P3-08 |
| **REG-V13** | People of 1.55 to 1.95 m on every seat of every car | Shoes at most 4 cm under the cabin floor, 2 cm of air above the head, hands on the wheel | 26 to 33 cm too low, up to 21 cm through the roof | Rig | P3-08 |
| **REG-S09** | The player leaves a car with a running engine, or one on its roof, by 330 m and comes back | It stands where it was, ± 10 cm | Fell out of the world | City | P1-15 |

### Characters

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-C01** | Twelve people thrown at once | Nobody freezes without support | Three hang at 1.15 to 2.12 m | Rig | P1-06 |
| **REG-C02** | 16 falls with different impulses | Joints at most 15° beyond their limit (median); unhurt people act after 3 s (median) | 115 to 139°; 3.3 s | Rig | P2-07 |
| **REG-C03** | Movement in eight directions at three speeds | The standing foot slips less than 5 cm per step | Forward walk in all directions | Unit | P2-05 |
| **REG-C04** | Standing to running, stopping, turning by 180° | Visible within 100 ms; a clip for each; the feet do not slide | No clips | Unit, Browser | P2-06 |
| **REG-C05** | A shot in the leg; a severe hit | A limp for at least 10 s; the severely injured stay down | Runs after 1.2 s | Rig | P2-08 |
| **REG-C06** | Every reaction of P2-02; ten minutes of a street at noon | Each reaction names a clip that exists; at least five activities appear | Three arm positions | Unit, City | P2-09 |
| **REG-C07** | Standing and walking on 10 % slopes | Heel and toe within 2 cm of the ground | Feet stay level | Unit | P2-06 |
| **REG-C08** | Block, dodge, grab | Written together with P2-11, if the owner wants it | – | Unit | P2-11 |
| **REG-C09** | Running against a wall, along it, off its end; jumping onto a ledge | No speed into the wall is left; the ledge is still reached | 4.6 m/s left while standing still | Rig | P2-06 |

### People and traffic

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-N01** | A shot in a street with 40 people, some behind a building | Reactions start 0.2 to 1.5 s later, not all in one step; who cannot see only hears; at least four kinds among 20 people | All in the same step | City | P2-01, P2-02 |
| **REG-N02** | Crash, fire, body, fight, horn and drawn weapon, each at 20 m in plain view; a light bump | At least 80 % notice within 1.5 s; after a light bump fewer than 10 % leave | 2 of 47 moved | City, Browser | P2-01, P2-02, P5-02 |
| **REG-N03** | 60 s of walking in each district; jumping aside beside a wall; fleeing past parked cars | Nobody passes through anything solid | One walk-through per 63 m; 2 m inside a wall | City | P2-03 |
| **REG-N04** | 100 punches from different sides | At least 90 % of the first steps lead away | 51 % | City | P2-04 |
| **REG-N05** | A person 8 m above, 8 m below and on the road | Traffic stops only for the last one | Stops for all three | Unit | P1-12 |
| **REG-N06** | Officer, fighter, story character and ejected driver standing in a lane | The car stops at least 1 m before each | Drives on | City | P1-12 |
| **REG-N07** | A wreck in a street with one lane per direction | Traffic passes within 30 s; ten minutes without a collision | No car in 180 s | City | P5-03 |
| **REG-N08** | A crash of three cars with two injured people | One incident; drivers, onlookers and help appear; closed within five minutes; nobody left behind | No sequel | City, Browser | P5-01 to P5-04 |
| **REG-N09** | 60 s of driving at 50 km/h, three seeds | Below 1 % of new people and parked cars appear in view; nobody is removed in view | 14 % | City | P2-10 |
| **REG-N10** | A route on foot between the islands | It exists | Three separate networks | City | P4-07 |
| **REG-N11** | All sidewalk nodes | At least 0.5 m from the kerb | 652 of 7,618 on the kerb | City | P4-07 |
| **REG-S01** | The camera jumps to another district | After 2 s at least 70 % of the cars and people that are there later | 2 cars and 9 people after 1 s | City | P1-15 |
| **REG-S08** | 25 s at a crossroads while traffic appears | No car runs a red light; new cars brake with less than 5 m/s² for it | One runs it | City | P1-12 |

### Fighting and police

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-F01** | A patrol car stops, the crew gets out and in again | The same two people all the time; none removed in view | Exchanged | City, Browser | P5-07, P2-10 |
| **REG-F02** | Officers and gang in one street without the player; a car drives at them | They fight each other; they step aside | They ignore each other and the car | Rig | P5-06 |
| **REG-F03** | A traffic car hits an officer beside the player's car; the player pushes a car into a person | No heat in the first case, heat in the second | Heat in the first case | Rig: the cause (P1-04); heat still open | P5-05 |
| **REG-F04** | Shots at helicopter and camera | Both are hit and can fail | No collider | Rig | P4-07 |
| **REG-F05** | Shots at tyre, glass, wood, sheet metal and concrete | The tyre goes flat; thin materials let part of the energy through; concrete none | Everything stops the bullet | Rig | P3-03, P5-09 |
| **REG-S02** | The player in cover behind a car that is taken away | Stands up again at once | Stayed in cover behind nothing | Rig | P1-15 |

### World

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-W01** | A car explodes between bin, bench and lamp; rifle shots at a bin | Everything loose within 5 m moves outwards; the bin falls over | Nothing moves | Rig | P4-02 |
| **REG-W02** | Every prop type through all its stages; traffic at a dead signal for ten minutes | Stages in order with their effect; repaired after the set time; no jam, no crash | Five types fall, none breaks | Rig, City | P4-01, P4-03 to P4-05 |
| **REG-W03** | All sidewalk links against all furniture | The walking line keeps 0.5 m from every solid object | 1,270 trees stand on it | City | P2-03, P4-04 |
| **REG-W04** | 4,000 points on the lanes of each district, bridges and tunnel | Asphalt or bridge deck everywhere | Plaza or grass | City | P1-12, P3-01 |
| **REG-W05** | The same hour in clear weather and in a storm | At most half as many people in the open; slower traffic | No difference | City | P4-08 |
| **REG-W06** | Storm: tunnel, under a bridge, under an awning | No drops, dry ground | It rains | Browser | P4-06 |
| **REG-W07** | Both wheel tracks of every lane and turn, over the ground of the whole city; the ground around every junction | No step above 0.4 m on a road, at most five in the turns; no hole; no road under the ground beside it | 217 and 390 steps, up to 2.5 m; 45 m² without ground; seven buried roads | City (`road-surface.test.ts`) | P1-16 |
| **REG-W08** | Upright faces beside the carriageway of tunnel, bridges and ring roads | They face the road; the outside of a deck faces outward | All turned away | City (`road-surface.test.ts`) | P1-16 |
| **REG-W09** | The height of every kerb above its road | Between 0.05 and 0.3 m for 99 % | 5 % above 0.43 m, 5 % more than 0.10 m below the road | City | P4-07 |

### Sound

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-A01** | Impacts for each pair of materials, computed offline; a scrape along a wall | Spectra differ measurably; volume grows up to 120 km/h; the scrape starts and ends with the contact | One set for all, full volume from 30 km/h | Unit, Browser | P6-01, P6-02 |
| **REG-A02** | Fright, pain, anger, calls and orders in a full street | A voice from the right place; no line twice in 30 s; every line has its file | Silence | Unit, Browser | P6-03 |
| **REG-A03** | A slide from asphalt onto grass | The sound changes within 0.2 s | Same squeal | Browser | P6-04 |
| **REG-A04** | Each silent event listed in A-04, once | Exactly one sound each | None | Rig | P6-05, P1-08 |
| **REG-A05** | A car passes at 80 km/h; two fires | Pitch above 1, then below 1; both fires are heard | Constant pitch, one fire | Browser | P6-06 |
| **REG-A06** | 20 walkers around the player | The six nearest are heard | The first six in the list | Unit | P1-12 |

### Rendering, loop, performance

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-R01** | Flying body, wheel, steering, grenade, drawn at 90 and 144 Hz | Less than 1 cm from the smooth path | Up to 14 cm | Rig | P1-09 |
| **REG-R02** | The same shot and blast with drawing at 20 and at 144 frames per second | Same hits, same damage | Depends on the drawn pose | Rig | P1-09 |
| **REG-R03** | A test system that throws once, always, and in an event handler | Reported once, switched off after repeated failure, the game goes on; for the player and physics it saves first | The loop ends | Unit, Browser | P1-10 |
| **REG-R04** | A worker is stopped while chunks are on their way | All chunks arrive within 10 s | They never arrive | Unit | P1-10 |
| **REG-R05** | Street scenario against the last build | At least 1.2 ms less after P1-14; bones are not part of the scene | 10.7 ms | Bench | P1-14, P7-01 |
| **REG-R06** | Processor slowed to half | At least 45 frames per second after 20 s; at most one change in 10 s | No reaction | Unit, Bench | P7-02 |
| **REG-R07** | A crash and a blast with the setting on and off | The camera moves within its limit; no movement when off | None | Unit, Rig, Browser | P3-07 |
| **REG-R08** | 200 people are created | At most 16 body shapes, below 0.5 ms per person | One mesh each, 6 ms | Unit | P7-03 |
| **REG-R09** | Ten minutes without change in stashes; 500 vehicles come and go | No uploads without a change; the maps are empty again | Uploads every frame, map grows | Unit | P7-04 |
| **REG-R10** | Take away and return the graphics context (`WEBGL_lose_context`) | Pause with a message; same brightness within 3 % afterwards | White, then darker | Browser | P1-10 |
| **REG-R11** | The vehicle models that are ready when play begins | All 15 | Only those that stood near the start; each other one cost 24 to 33 ms later | Browser | P1-17 |
| **REG-R12** | A program whose last material is disposed after loading; flythrough | The program stays; no shader compiled while recording | One compiled in every flythrough, 78 ms with the profiler on | Unit (`kept-programs.test.ts`), Bench | P1-17 |

### Missions, structure, quality assurance

| Test | Set-up | Passes when | Today | Level | Task |
|---|---|---|---|---|---|
| **REG-M01** | Touch the target car at 5 km/h and hit it at 40 km/h | Only the second counts as a ram | Both count | Rig | P1-10, P5-08 |
| **REG-M02** | A mission names a place that does not exist | The mission fails with a message, the game goes on | The game stops | Unit | P1-10 |
| **REG-M03** | Lint rule for file length | No file above 1,000 lines without a stated reason | Seven files | Lint | P7-05 |
| **REG-M04** | A pedestrian is killed by a car; a car explodes without the player; save and load with heat and a damaged car | Counted; not credited; everything is there again | Three gaps | Unit, Browser | P4-05, P5-05 |
| **REG-Q01** | The rig itself | Runs in under 2 min and contains a test for each finding of Phase 1 | Does not exist | Rig | P1-01 |
| **REG-Q02** | `npm run bench` with `crash` and `panic` | Both run and are recorded for the unchanged game | Both run (section 11) | Bench | P1-13 |
| **REG-Q03** | The browser tests on a real graphics chip and in Firefox | They pass | Software renderer only | Browser | P7-08, P7-09 |

**Suspicions.** What became of each is in the table of suspicions in `BUGS_AND_TECHNICAL_DEBT.md`. The confirmed ones have
tests of their own (REG-S01, S02, S08 and S09). S-04 is open until P7-08.

## 8 Scenario catalogue

Regression tests prove that a known error is gone. Scenarios look for unknown ones. Each has an expected result, so that a
test or a person can judge it.

### 8.1 Gameplay

| ID | Scenario | Expected |
|---|---|---|
| GP-1 | New game, first mission, both endings | As today, without a stop |
| GP-2 | Steal a car, drive through three districts, park, walk away, come back after two minutes | The car stands where it was, with its damage |
| GP-3 | Chase at heat 3 through a rush-hour street, escape on foot | Police follow, traffic reacts, the heat ends by the rules |
| GP-4 | Firefight between parked cars and street furniture | Cover works, objects break, civilians flee |
| GP-5 | Bail out of a moving car on a hill, in a tunnel, on a bridge | The player lies on the road and gets up on the road |
| GP-6 | Taxi fare, delivery, night watch, race, one Mayhem | Can be won with the new damage and grip |
| GP-7 | Save beside a broken lamp in a dented car, reload | Same place, car, heat and lamp (after P4-05) |
| GP-8 | Weapon wheel, pause menu and map in the middle of a crash | Time slows or stops for everything, sound included |
| GP-9 | One hour of free play | No error, no growing memory, no empty streets |

### 8.2 Vehicle collisions

Run for the sedan at all speeds, for the other twelve road vehicles at 50 km/h only. The expected speeds follow from
conservation of momentum.

| ID | Case | Speeds (km/h) | Expected |
|---|---|---|---|
| VC-1 | Wall, frontal | 5, 10, 15, 30, 50, 80, 120, 160 | Damage curve of REG-V02; the car rebounds a little |
| VC-2 | Wall at 20° | 30, 60, 100 | Slides along, loses less than a quarter of its speed, one scrape, damage on one side only |
| VC-3 | Standing car of the same mass, from behind | 15, 30, 50, 80 | Both move on at about half the speed; damage at the front of one and the rear of the other |
| VC-4 | Oncoming car of the same mass | 30 and 50 each | Both stop; nobody flies higher than 1 m |
| VC-5 | Into the side at a junction | 30, 50 | The struck car is pushed and turned; damage in the door zone |
| VC-6 | Sedan into a standing bus and the reverse | 50 | The sedan changes by 44 km/h, the bus by 6 km/h |
| VC-7 | Bin, bench, lamp, traffic light, hydrant | 30, 50, 80 | REG-K02 |
| VC-8 | Tree, bollard, container | 30, 50 | Like a wall, with a narrow dent |
| VC-9 | Standing person | 5, 11, 20, 50, 80 | Nudged, stumbling, thrown; REG-K05, REG-K07 |
| VC-10 | Group of twelve | 50 | All fall, nobody hangs in the air, the car slows with every person |
| VC-11 | Person on the ground, loose wheel, fallen lamp | 10, 30 | A bump and a sound; the car is neither stopped nor thrown higher than 0.5 m |
| VC-12 | Motorbike against a wall and a car | 30, 60 | The rider is thrown, the bike falls |
| VC-13 | Kerb, ramp, landing on the wheels from 1, 2 and 5 m | 30 to 120 | No damage at a kerb; damage grows with the height |
| VC-14 | Rollover and landing on the roof | 60, drops from 2, 5 and 10 m | REG-V03; the car can be righted and keeps its damage |
| VC-15 | Pile-up of ten cars | 50 to 80 | One impact per pair; no car inside another after 5 s; rest after 10 s |
| VC-16 | Boat against quay, pontoon and boat | 20, 50 | Impact and sound; the boat does not climb onto land |
| VC-17 | Police car rams the player's car | 60 to 100 | The player's car spins as today (`pursuit.int.test.ts`) and takes damage by the same curve |

### 8.3 Physics edge cases

| ID | Case | Expected |
|---|---|---|
| PE-1 | Top speed against a thin wall | No tunnelling (exists for all models) |
| PE-2 | Five steps in one frame, slow motion at 25 % | Same result as at normal speed |
| PE-3 | Driving or teleporting onto ground that is not loaded yet | Nobody falls through |
| PE-4 | The support disappears: a car drives away from under a person | The person falls, does not hang |
| PE-5 | Getting up at the edge of a roof or quay, on stairs, in shallow water, on a moving bus | Upright on real ground or in the water |
| PE-6 | A person between two cars or between car and wall | Injured or pushed upwards, never through the wall |
| PE-7 | A person under an 11-tonne bus | The bus is not thrown up |
| PE-8 | Two vehicles that overlap after a crash or at spawning | Apart within 2 s, below 5 m/s |
| PE-9 | A prop between car and wall | It is not shot away faster than 1.5 × the speed of the car |
| PE-10 | Five cars explode in a chain, in the open and in the tunnel | At most 150 awake bodies, no frame above 50 ms |
| PE-11 | A fall that starts half inside a wall or car | Eased out (exists in part in `ragdoll.int.test.ts`) |
| PE-12 | Body, prop and loose wheel fall into the water | They float or sink; none falls for ever |
| PE-13 | A loose wheel on a slope | Rolls, stops, is removed out of view |
| PE-14 | The edge of the map and under the seabed | Everything is caught or removed |
| PE-15 | A vehicle is removed in the same step in which it collides | No error, no entry for the wrong owner in the registry |
| PE-16 | 1,000 vehicles and people come and go | Number of bodies, colliders and registry entries as at the start |

### 8.4 People

| ID | Case | Expected |
|---|---|---|
| PB-1 | A shot in plain view at 20 m, round the corner at 40 m, far away at 150 m | Flight and cover; looking and moving away; turning the head |
| PB-2 | Light bump between two cars | A look, perhaps a shout, no flight |
| PB-3 | Severe crash | Watching, filming, helping, calling; nobody stands in a lane |
| PB-4 | A body on the sidewalk, found after the event | People stop, look, call |
| PB-5 | A burning car | A ring at a safe distance |
| PB-6 | A drawn weapon without a shot, pointed at someone, at nobody | Hands up or flight; unease |
| PB-7 | A fist fight | Onlookers, some step in, some leave |
| PB-8 | A car on the sidewalk, slow and fast | Stepping back; jumping to the side that is free |
| PB-9 | A parked car across the sidewalk, ten people from both sides | They walk round it, nobody waits longer than 10 s |
| PB-10 | One of a pair is hurt | The other stays and helps |
| PB-11 | A witness calls the police and is stopped | The call can be seen and ends |
| PB-12 | The player comes back after two minutes | People who saw the crime recognise the player |
| PB-13 | Rain begins, night falls | Fewer people, faster steps, shelter |
| PB-14 | Panic in a dead end | Hiding or cowering, no running against a wall |
| PB-15 | A driver is hit from behind | Gets out, looks, argues or drives on, by character and damage |
| PB-16 | A siren behind traffic in a street with one lane | Traffic makes way or stops at the kerb |
| PB-17 | Officers and gang on a roof, on stairs, at a quay | Nobody walks over the edge |
| PB-18 | The same seed twice | The same choices |

### 8.5 World

| ID | Case | Expected |
|---|---|---|
| WI-1 | Every prop type × car, blast, bullet, person | A table of results; each cell is decided on purpose |
| WI-2 | A hydrant is run over | A jet for some minutes, wet ground |
| WI-3 | A lamp falls at night | Its light goes out |
| WI-4 | A traffic light falls | The junction becomes a four-way stop |
| WI-5 | A car goes into the water: slowly, at 60 km/h, from a bridge | Floats, floods and sinks as in `hull-water.int.test.ts`; occupants act |
| WI-6 | People and traffic cars fall into the water | They swim, sink or drown by the same rules |
| WI-7 | Storm: open road, bridge, tunnel | Grip, spray and sound change with the surface |
| WI-8 | Flat and pitched roofs, parapets, cranes | One stands on what one sees |
| WI-9 | A broken street, once round the block, then after some game hours | Still broken; then repaired |
| WI-10 | A broken street leaves the loaded area and comes back | Same state |

### 8.6 Sound and picture in step

A log in the audio probe keeps the last 64 starts: sound, time of the event, time of the start, position. Without a
browser, a stand-in for `VoicePool` records the same data.

| ID | Case | Expected |
|---|---|---|
| AS-1 | Footsteps: walk, run, sprint, limp, sideways, stairs | Within one step of the foot's contact (exists for the forward gaits) |
| AS-2 | Crash at 5 m distance | At most two frames after the impact |
| AS-3 | Scrape | Starts and ends within 0.05 s of the contact |
| AS-4 | A lamp falls | Break, then one thud when it lands, then silence |
| AS-5 | Shots at 10, 100 and 300 m | 0.03, 0.29 and 0.87 s after the flash |
| AS-6 | Engine | Pitch follows the revs through gear changes; standing wheels make no tyre noise |
| AS-7 | Squeal | Only with slip, by surface |
| AS-8 | Siren and engine pass by | Pitch rises, then falls |
| AS-9 | Voice and gesture of a frightened person | Together, within 0.2 s |
| AS-10 | Speech and subtitle, skipping a line | The subtitle stays as long as the voice; both end together |
| AS-11 | Pause, weapon wheel, under water | World sounds fade, slow down or become dull, and come back |
| AS-12 | 60 sounds in one second | At most 32 voices; the near and important ones are heard |
| AS-13 | The first click comes 30 s after the start | No burst of old sounds |

## 9 Missions after physics changes

New damage, grip and reactions touch every mission. This table shows where to look first.

| Mission | Relies on | At risk in |
|---|---|---|
| 1 Fresh Off the Ferry | Car with `frailty` 0.35, pursuers who ram, fist fighters who give up | P1-02, P1-08, P2-08 |
| 2 Tailgate | Ramming a car until it stops (health limit 0.7) | P1-08, P1-10, P3-03 |
| 3 Precious Cargo | Escort of a van, ambush | P1-08, P3-01, P5-06 |
| 4 Night Shift | Stealth, delivery of a van at heat 2 | P2-01, P3-01 |
| 5 Wheelman | Passengers get in, time limit, heat 3 | P1-03, P3-01, P3-05 |
| 6 Riptide | Boat chase | P1-02, P4-09 |
| 7 Clean Shot | Roof height, line of sight, a shot from far away | P1-11, P2-01 |
| 8 High Rise | Fight on a roof, landing helicopter | P1-05, P1-11, P5-06 |
| 9 Double Cross | Ambush, escape at heat 4 | P1-08, P2-01, P3-01 |
| 10 Harbor Lights | Long fight at heat 5 | P1-06, P2-08, P5-06 |
| Taxi, delivery, night watch, races, Mayhem | Time limits, driving under pressure, explosions | P1-08, P3-01, P4-02 |

Five layers protect them:

1. **Script** (exists). `missions.test.ts` plays every mission without a browser, both endings, with a retry from every
   checkpoint. It proves the logic, not the driving.
2. **Drive test** (new, P1-01). An AI driver takes every timed leg in the generated city with real vehicle physics. At
   least 25 % of the time limit must be left, dry and wet.
3. **Stage test** (new, P1-08). The mission cars take the crashes that happen in a normal run, and must survive them. It
   extends `rollover.int.test.ts`, which already joins player, stage and runner.
4. **Browser run** (new, each phase). A script plays all ten missions in the production build, objective by objective.
   This was done once, at the end of M12 (`PLAN.md` §9, item 3), and is not part of the repository.
5. **Hand test** (section 12). Missions 1, 3 and 5 after every phase, all of them before the end of Phases 3, 5 and 7.

## 10 Tests for the new systems

| Phase | New part | How it is tested |
|---|---|---|
| 1 | Impact pipeline | Recorded contact streams as input, expected impacts as output (Unit); PV-1 to PV-5 (Rig); PE-15, PE-16 for the registry |
| 1 | Vehicles against people | One table of speed × person × vehicle (Unit), VC-9 to VC-11 (Rig) |
| 1 | Fault isolation | Faults thrown on purpose in each kind of system (Unit, Browser) |
| 2 | Senses | Distance, angle, light, walls and delay each on their own (Unit); share of people who notice (City); cost for 48 people (Bench) |
| 2 | Traits and choice | Same seed, same choice; spread over 1,000 seeds; no change of mind more than once in 2 s (Unit) |
| 2 | Movement in all directions | Foot slip and rhythm for each direction (Unit); character lab (Hand) |
| 2 | Joint adapter | Contract test for library updates (Rig) |
| 3 | Surfaces | Every surface has all values (Unit); braking and skid pad per surface (Rig) |
| 3 | Zones of damage | Table of hit place × effect (Unit); limping home after a moderate crash (Rig) |
| 3 | Deformation | No vertex moves farther than its limit; time per crash (Unit) |
| 4 | Prop definitions | Validator as for missions: every stage has parts, sound and an end (Unit) |
| 4 | Lamp that goes out | Recomputed region equals a full computation of the light map (Unit) |
| 4 | Saved state of the street | Round trip and old fixtures (Unit); GP-7 (Browser) |
| 5 | Incidents | 1,000 random crashes: each incident ends, no task is left over (Unit); 30 minutes in the city (City) |
| 5 | Overtaking | Traffic test with a wreck in every kind of street, no conflict (City) |
| 5 | Ambulance | Routes from its base to 50 random places (City) |
| 5 | Cause chain | Player → car → car → person; explosion → car → person (Unit) |
| 6 | Impact sounds | Spectrum and loudness, as in `recipes.test.ts` (Unit) |
| 6 | Voices | Same guard as for the dialogue: every line has an up-to-date file (`voice-assets.test.ts`) |
| 7 | Adaptive quality | Simulated frame times: right step, no swinging (Unit) |
| 7 | Shared bodies | Pictures of 20 people side by side, compared by eye (Hand) |

## 11 Performance tests

| ID | Scenario | Shows | Today, Medium (23 December 2026) | Limit after Phase 1 | Limit at the end |
|---|---|---|---|---|---|
| PT-1 | `street`, walking at noon | Ordinary play | 10.7 to 11.6 ms main thread, 190 draws | 9.5 ms | 10 ms |
| PT-2 | `traffic`, rush hour | Many vehicles | 12.7 ms, 214 draws | Not above today | Not above today |
| PT-3 | `combat`, arena | Fighters and effects | 4.4 ms, 62 draws | Not above today | 6 ms |
| PT-4 | `police`, heat 5 at night | Heaviest ordinary scene | 13.8 ms, 295 draws | Not above today | 12 ms |
| PT-5 | `flythrough` | Streaming | Not measured in this audit | No frame above 50 ms | Same |
| PT-6 | `crash`: ten cars, props, people | Contacts, bodies, damage, sound | 17.6 ms, 277 draws, one frame of 50.2 ms, 90 awake bodies (machine 65 % busy) | No frame above 50 ms, at most 150 awake bodies | Same |
| PT-7 | `panic`: shots in a full street | Senses, choice, animation | 16.4 ms, 201 draws (machine 65 % busy) | Recorded | 16 ms |
| PT-8 | `street` with `--time=22:00 --weather=storm` | Rain, wet ground, lamps | Not measured in this audit | Recorded | 2 ms above PT-1 |
| PT-9 | One hour of automatic play (new) | Memory, growing lists | – | – | Less than 50 MB of growth after ten minutes |
| PT-10 | Start | Time until the player can move | 7.4 s on a quiet machine | Not above today | At most 0.5 s more |

**How to measure on a laptop that is never quite idle**

1. Mains power, 1920 × 1080, one preset, no cap on the frame rate. A second run with `--vsync` for hitches.
2. Keep a copy of the last build and compare back to back: old, new, old, new, with `--dist=<folder>`.
3. Note the processor load before each run. Above 30 % the values count only as a comparison, above 50 % not at all. The
   same police scene took 14 ms at 28 % load and 24 ms at 73 %.
4. Differences below 5 % are noise.
5. Look at the main thread and p95, not only at the average frame rate. No shader may compile while recording; the bench
   lists them.
6. Record every result in the performance section of `README.md`, as before.
7. When the same build varies by more than the difference in question, make at least four runs per build and scale each run by the systems that did not
   change between the builds (the results list the time of every system). At the end of Phase 3 this brought the uncertainty in the street down to 0.2 ms.

## 12 Hand tests

Ten scripts of 10 to 15 minutes. The commands go into the console (backtick key; `help` lists them all). Write down
what you see, then compare it with the last phase.

| ID | Script | Set-up | Questions |
|---|---|---|---|
| HT-1 | Walk through two districts, up a hill, along a wall; aim and move sideways | `tpplayer spawn`, `viewplayer 90 4` | Do feet slide? Does anything shake? Do people walk through things? |
| HT-2 | Drive five classes on the driving pad, dry and wet | `course`, `tpplayer pad`, `spawncar <model> enter`, `weather rain 0` | Does each one feel different? Can you catch a slide? |
| HT-3 | Crash into wall, bin, lamp, car, each at three speeds; drive on with the damaged car | `course`, `tpplayer barrier`, `viewcar front`, `harm` | Does the damage match the speed? Does a wreck look like one, near and far? Is anything too fragile? Is it still fun to drive on? |
| HT-4 | Stand in a busy street for three minutes, then cause a bump, a crash, a shot | `time 12:00`, `gunshot` | How many different reactions? Too much, too little? |
| HT-5 | Escape from heat 2, 3 and 4; get arrested once | `heat 3`, `roadblock` | Fair? Do officers do silly things? |
| HT-6 | Drive into the harbour, swim, take a boat | `dunk`, `course`, `tpplayer mooring` | Is it clear what happens? |
| HT-7 | Night and storm, on foot and in a car | `time 22:00`, `weather storm 0` | Is it readable? Does the city feel different? |
| HT-8 | Listen with closed eyes to 20 recorded events | A recording of HT-3 and HT-4 | What was hit? How hard? From where? |
| HT-9 | Missions 1, 3 and 5, one race, one taxi fare | `mission start <n>`, `job taxi` | Harder or easier than before? Any dead end? |
| HT-10 | The start and ten minutes of play on another machine and in another browser | – | Does it start, look and sound the same? |

Two of them are **gates**: HT-2 for Phase 3 (passed on 2026-12-26), and HT-4 for Phases 2 and 5. Without the owner's approval the phase is not
merged. HT-3 was passed on 2026-12-26 as well, after P3-04, and the test of the whole phase on the same day.

## 13 When what runs

| When | What | Must be |
|---|---|---|
| While working on a task | The tests of the files touched, its REG test | Green |
| End of a task | `npm run typecheck`, `npm run lint`, `npm run test` with rig and city tests | Green, below 4 min |
| Every push | The same plus the browser tests in ten parts (exists in `.github/workflows/ci.yml`) | Green |
| End of a phase | `npm run ci`; benchmarks PT-1 to PT-7 against the last phase; all missions in the browser; hand tests | All limits met, owner agrees |
| Every night, once a machine is available (P7-08) | Browser tests on a real graphics chip, one hour of automatic play | Report |
| Update of Rapier or Three.js | Contract tests, rig, handling, one benchmark | Green before the update is merged |

**A task is done when** its REG test failed before and passes now, the rules of section 6 hold in all tests, no other test
was weakened, and the documents are up to date.

**A changed target is a decision.** When a new behaviour needs another number in an existing test, for example more body
roll in `handling.int.test.ts`, the change is made in its own commit with the reason.

## 14 Limits

- **Feel cannot be tested automatically.** The numbers in this plan are starting values. The hand tests decide.
- **The reference laptop is noisy.** Small differences in frame time cannot be proven on it.
- **The browser tests draw in software at Low.** They find errors in logic and wiring, not in the picture on real
  hardware.
- **Not planned:** tests with assistive technology, on phones, or over a network, because the game does not support them.
