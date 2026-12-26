# Master development roadmap

State of the code: commit `68aca9c`, audited on 2026-12-23. **Approved by the owner on 2026-12-23. Phase 1 is finished
(2026-12-24), Phase 2 as well (2026-12-25), and Phase 3 (2026-12-27).** Finished tasks are marked in sections 3 to 5.

This document says what to build, in which order, and how to tell that it is done. The reasons are in
`BUGS_AND_TECHNICAL_DEBT.md` (findings such as K-02), the target in `NEXT_GENERATION_GAME_VISION.md`, the technical
choices in `TECHNOLOGY_AND_ARCHITECTURE_RECOMMENDATIONS.md`, the tests (such as REG-K02) in
`TESTING_AND_QUALITY_ASSURANCE_PLAN.md`.

**Contents:** [1 The plan at a glance](#1-the-plan-at-a-glance) · [2 Rules for every phase](#2-rules-for-every-phase) ·
[3 Phase 1: Stabilise](#3-phase-1-stabilise) · [4 Phase 2: People](#4-phase-2-people) ·
[5 Phase 3: Vehicles](#5-phase-3-vehicles) · [6 Phase 4: Physical world](#6-phase-4-physical-world) ·
[7 Phase 5: Connected events](#7-phase-5-connected-events) · [8 Phase 6: Sound](#8-phase-6-sound) ·
[9 Phase 7: Performance and scale](#9-phase-7-performance-and-scale) ·
[10 Risks and a smaller version](#10-risks-and-a-smaller-version) ·
[11 Decisions for the owner](#11-decisions-for-the-owner) · [12 Not in this plan](#12-not-in-this-plan)

## 1 The plan at a glance

| Phase | Aim | Complexity | Priority | Needs |
|---|---|---|---|---|
| 1 Stabilise | Contacts, falls and collisions give the right result; faults no longer end the game; time for new features is freed | High | **Critical** | – |
| 2 People | Civilians notice, decide and move like individuals | High | **High** | Phase 1 |
| 3 Vehicles | Weight, grip, damage and traces | High | **High** | Phase 1 |
| 4 Physical world | Objects break, move and stay broken | Medium | Medium | Phase 1, P3-01 |
| 5 Connected events | Something happens, and the city deals with it | High | **High** | Phases 1 and 2, P3-03 |
| 6 Sound | Every physical event is heard as what it is | Medium | Medium | Phase 1, P3-01 |
| 7 Performance and scale | Smooth on weaker machines, ready for more | Medium | Medium | Measured in every phase, finished last |

```mermaid
flowchart LR
  P1[1 Stabilise] --> P2[2 People]
  P1 --> P3[3 Vehicles]
  P2 --> P5[5 Connected events]
  P3 --> P4[4 Physical world]
  P3 --> P5
  P4 --> P5
  P3 --> P6[6 Sound]
  P5 --> P6
  P6 --> P7[7 Performance and scale]
  P1 -. frees time .-> P7
```

**Why this order.** Phase 1 comes first because nearly every later feature reads contacts, moves people or needs frame
time. Phases 2 and 3 do not depend on each other and can be swapped; people come first because they appear in more
findings and Phase 5 waits for them. Sound comes late because it needs the events of the other phases. Its two most
missed parts, impact sounds (P6-01) and voices (P6-03), can be brought forward as soon as P1-02 and P2-02 are finished.

**How priorities were set:** first by severity of the finding, then by how many other tasks wait for it, then by effect
on play, then by effort and frame time. *Complexity* is Low, Medium or High and means development effort and risk
together. The plan gives no dates, because the audit offers no basis for them.

## 2 Rules for every phase

1. **One branch per phase.** `main` stays playable. A phase is merged when its acceptance criteria are met and the owner
   has played it.
2. **Test first.** Each task starts with a failing test from the QA plan and ends when it passes.
3. **Gate.** `npm run ci` is green, all ten missions and all jobs pass headless, and no error appears in the console.
4. **Measure against the last phase.** Builds are compared back to back on the reference laptop
   (`npm run bench -- --dist=<old build>`), in the scenarios street, traffic, police, crash and panic. No phase may leave
   the street scenario above 10.7 ms on the main thread, which is today's value. If one does, P7-01 is brought forward.
5. **Replace, then delete.** For risky replacements the old path stays switchable through the console until the phase
   ends. Then it is removed.
6. **Saves stay loadable.** A change of the format gets a version, a migration and a fixture.
7. **Small steps in large files.** When a task touches one of the seven large files, it moves the part it needs into a
   module of its own (M-03).
8. **Later phases are refined when they begin.** Phase 1 is planned in detail. The others state aim, tasks and criteria;
   their numbers are starting values.

## 3 Phase 1: Stabilise

| Field | |
|---|---|
| Objective | The physical basics are right, a fault does not end the game, and 1.2 ms or more of frame time is free |
| Existing problems | K-01 to K-08, K-10, V-01 to V-03, V-06, C-01, N-05, N-06, W-04, A-06, R-01 to R-05, R-10, M-01, M-02, Q-01, Q-02 |
| Proposed solution | One impact pipeline; one authority for vehicles against people; props that break away; calibrated damage; getting up on real ground; interpolation of everything that moves; isolation of faults |
| Affected systems | Physics, vehicles, characters, crowd, props, traffic, combat, main loop, rendering, streaming |
| Relevant files | `src/physics/physics-world.ts`, `src/physics/collision-groups.ts`, `src/vehicles/damage/vehicle-damage.ts`, `src/vehicles/sim/raycast-vehicle.ts`, `src/combat/vehicle-impacts.ts`, `src/ai/pedestrians/crowd.ts`, `src/characters/npc/npc-character.ts`, `src/characters/player/player-character.ts`, `src/characters/ragdoll/ragdoll.ts`, `src/world/props/prop-manager.ts`, `src/world/mesh/building-mesh.ts`, `src/core/loop.ts`, `src/ecs/scheduler.ts`, `src/world/streaming/worker-pool.ts`, `src/rendering/game-renderer.ts` |
| Dependencies | None |
| Implementation tasks | P1-01 to P1-17, below |
| Complexity | **High** |
| Priority | **Critical** |
| Risks | Changed damage affects every chase and mission; changed collision groups can let people fall into vehicles; saved time can be lost through flickering shadows |
| Expected outcome | Cars drive through bins, people no longer move buses, nobody stands up under the road, crashes scale with speed, movement is smooth on every screen |

### Tasks

Suggested order: safety net (01, 13, 10) → contacts (02, 03, 04, 07, 08) → falls (05, 06) → corrections (09, 11, 12, 15) →
frame time (14).

**P1-01 · Collision test rig** · Q-01 · Complexity Medium · Priority High · **done**

- A harness in the style of `src/vehicles/handling-harness.ts` that puts vehicles, people, crowd, props, walls and slopes
  together and runs the real systems in the order of the game. The experiments of the audit are the starting point.
- For every finding of this phase a test that shows the error, marked as expected to fail.
- *Done when* these tests fail for the right reason and the whole set runs in under two minutes.
- *Result:* `src/game/rig`, described in section 5 of the test plan. 70 tests in Vitest and one in the browser show
  the findings of this phase; the rig needs about half a minute.

**P1-02 · Impact pipeline** · K-01 · Complexity High · Priority **Critical** · after P1-01 · **done**

- `PhysicsWorld.step()` passes on collider pair, force direction and contact points.
- A registry tells for every collider: kind, ID, material, part, and who set it in motion.
- A resolver produces one impact per crash of two bodies at first contact. Speed of approach and both masses give the
  energy; the impulses confirm it. While bodies slide along each other, it reports a scrape with speed and force.
- `vehicle:impact` stays as an event derived from it.
- *Done when* one crash gives one impact per pair of bodies, the normal is right within 10° and the speed within 5 %, and
  the pile-up scenario needs less than 0.2 ms for it.
- *Result:* `src/physics/contacts.ts`. After each step the systems read `PhysicsWorld.contacts.touches`: who met whom,
  where, how fast, how hard, and whether they scrape. `vehicle:impact` comes once per crash and vehicle and carries
  direction, speed, change of speed and the other body; `vehicle:scrape` tells begin and end. Every road vehicle passes at
  50 km/h, a sedan also at 70°, 45° and 30°. Ten cars in a pile-up cost 0.03 ms on average and 0.1 ms in the 95th
  percentile. Listeners use the change of speed instead of a force; the amount of damage is unchanged until P1-08.

**P1-03 · People cannot push vehicles** · K-03 · Complexity Medium · Priority **Critical** · after P1-01 · **done**

- Solver groups on capsules and vehicles so that the pair no longer meets in the solver. Persons who overlap a vehicle are
  moved out by the shortest free way.
- *Done when* a full crowd moves a car on the sidewalk by less than 5 cm in 60 s without damage, a slow car pushes a
  person aside without stopping, and the player can still stand on a car roof.
- *Result:* capsules and vehicles no longer meet in the physics step (collision groups of the capsule, because solver
  groups alone still woke parked cars). `PeopleAndVehicles` in `src/combat` moves whoever overlaps a vehicle out by the
  shortest way, and to the side when its nose or tail pushes. 24 people who walk (60 s) or run (20 s) past a car move
  it by 0.00 m, and so does the player who walks against it. The crowd walks round standing cars and buses, past the free
  end when the other one is blocked. As a side effect nobody stays inside a car after getting up or respawning (part of
  P1-05).

**P1-04 · One system for vehicles against people** · K-05, K-06, K-07 · Complexity Medium · Priority High · after P1-02,
P1-03 · **done**

- New module in `src/combat` that replaces `VehicleImpacts` and the hit part of `Crowd`. One damage curve, three results:
  nudged, stumbling, thrown. The car receives the counter-impulse of 75 kg.
- One event with person, vehicle, cause, speed and place. Sound, statistics, police and witnesses use it.
- *Done when* civilians, officers, fighters and the player get the same result at the same speed.
- *Result:* `PeopleAndVehicles` looks one step ahead, right before the physics step, so nobody slips through a car at
  200 km/h. What counts is how fast the vehicle comes at the person: from 1.2 m/s they are nudged, from 2.5 m/s they
  stumble, from 4 m/s they are thrown; damage is 0.7 × speed². Running into a parked car, or a car that drives past or
  away, hurts nobody. The vehicle gets the counter-impulse: a sedan at 50 km/h loses 0.6 m/s, a motorbike throws
  its rider. The blow goes through the contact list, so `vehicle:impact` comes with it, once. `person:struck` names the
  person, the vehicle and the vehicle that caused it. The police go by that cause and no longer by distance (F-03), and
  civilians killed by a car now drop money like all others. Cost with 60 vehicles and 60 people: 0.02 to 0.04 ms.

**P1-05 · Getting up on real ground** · K-04 · Complexity Medium · Priority High · after P1-01 · **done**

- A ray from the pelvis finds the support, including vehicles. A capsule test checks the free space. If there is none, a
  free place in a ring around the body is searched, as `ExitSpots.find()` does.
- For NPCs and the player.
- *Done when* none of 200 falls on slopes, on cars, beside walls and on roofs ends below the ground or inside something.
- *Result:* `LyingBody` in `src/characters/ragdoll`, for NPCs and the player. Whoever lies still rests on what is below
  the hips. To get up they need ground that is not a vehicle and room for a standing body: where they lie, else the
  nearest free place within 3.2 m that no wall separates from them. They glide there during the movement of getting up;
  without room they stay down and try again. A body on the roof of a car falls off when the car drives away. In
  240 falls of NPCs and 16 of the player nobody ends below the ground, inside something or in the air.

**P1-06 · Ragdoll budget** · C-01 · Complexity Low · Priority High · after P1-01 · **done**

- Reuse a body that lies still, then the farthest one out of view. Otherwise the new victim falls by animation.
- *Done when* twelve people thrown at once never leave anybody hanging in the air.
- *Result:* when all eight ragdolls are in use, the body that has lain still for longest gives way, then the farthest one
  the camera does not see (it is set down on the ground). If neither exists, the new victim sinks to the ground by
  animation and gets the next ragdoll that is free. A body that keeps tumbling is no longer frozen in the air after 9 s;
  it has 20 s to come to rest.

**P1-07 · Street furniture breaks away** · K-02 · Complexity Medium · Priority **Critical** · after P1-01 · **done**

- Test the path of each fast vehicle against nearby props and free those that will break one step before contact. The prop
  gets its impulse from the solver, the car loses the matching speed.
- *Done when* a sedan at 50 to 80 km/h loses at most 12 % of its speed on a bin, bench, lamp, traffic light or hydrant
  (the prototype lost 3 to 10 %), and a car that passes close by knocks nothing over.
- *Result:* `Breakaway` sweeps each moving vehicle against the props around it, one step ahead. A prop comes off when
  the vehicle brings more energy than its foundation holds (`breakEnergy`: bin 60 J, bench 1.2 kJ, hydrant 4 kJ, traffic
  light 5 kJ, lamp 6 kJ). A sedan at 50 to 80 km/h now loses 4 to 11 % instead of everything, and the prop flies off at
  5 to 22 m/s. A slow car pays more: a lamp takes 38 % of its speed at 15 km/h and stops it at 6 km/h. The delivery that
  was lost because of a bin can be won. Cost: 0.03 ms per step for 30 moving cars between 200 lamps. A car that ends up
  on top of a knocked-off lamp or bench took up to 20 s to come to rest; P1-09 found the cause (now at most 8 s).

**P1-08 · Calibrated crash damage** · V-01, V-02, V-03, V-06, part of A-04 · Complexity High · Priority High · after
P1-02 · **done**

- Damage from the change of speed, with thresholds in km/h as data. Contact events on hull and cabin. Dents from the
  physics pose and all contact points. Repaired wheel rule. An event for breaking glass.
- A crush zone of 0.3 to 0.5 m as a progressive spring in front of the hull, first as a prototype. If it is not stable,
  the crash stays short and only the damage is spread.
- Starting values: no glass damage below 10 km/h, cracks from 15, shattering from 30, engine damage growing up to
  120 km/h, wheels off from about 60 km/h when hit at the corner.
- *Done when* the measured curve matches the table in the tests, a roof landing from 2 m counts, and the missions are
  still winnable with the present `frailty` values or with new ones.
- *Result:* damage follows the change of speed of the vehicle (`DAMAGE` in `vehicle-damage.ts`, km/h). A sedan against a
  wall: at 8 km/h nothing breaks, at 20 the windows crack, at 50 they are gone and the engine has 77 % left, at 80 it has
  59 % and at 120 km/h 40 %. An equal car standing in the way halves the blow. A corner hit from 55 km/h takes a wheel
  off, a crash across the whole front only from about 120 km/h. A roof landing from 2 m cracks the glass and dents the
  roof. Dents cover the whole area that was hit, and `vehicle:glass` gives broken windows a sound.
- *Around the lost wheel:* the car stands on its brake disc and limps on at 15 to 35 km/h. Traffic drivers leave
  such a car, police crews go on on foot, Fresh Coat puts the wheel back. Mission cars keep their wheels.
- *Crush zone:* prototype built and measured, not adopted. A spring of 0.4 m is stable, but at 60 steps per second it
  stretches a crash at 50 km/h from one step to three (50 ms), and the contacts no longer see an impact, so sound,
  damage, police and missions would need a second source. Instead the hull is a little springier: a sedan comes back
  from a wall at 3 to 4 km/h after 50. The feeling of a long crash has to come from body motion and camera (P3-02).
- *Found on the way:* wrecks that lean on each other woke each other every second and never slept. Vehicles that touch
  now fall asleep together; 8 of 9 test piles come to rest within 25 s, 6 of 9 before.

**P1-09 · Smooth motion, honest rules** · R-01, R-02 · Complexity Medium · Priority High · **done**

- Previous and current values for wheels, steering, lean, ragdoll parts, loose wheels, debris and grenades, blended in the
  frame. `CombatTarget` offers the simulation position; rules no longer read the view.
- *Done when* at 90 and 144 Hz the steps of a flying body differ by less than 1 cm from a smooth path.
- *Result:* `PhysicsWorld.follow` remembers where a body was before the last step (ragdoll parts, loose wheels,
  grenades); wheels, steering, suspension, the lean of motorbikes and the helicopters keep their last values as well. All
  are drawn less than 1 cm from a smooth path at 90 and 144 Hz (up to 14 cm before).
- *Rules:* `CombatTarget.feet` is where someone is in the simulation, on foot, lying, tumbling or in a seat. Shots, blows,
  blasts, fire, the fighters and the police go by it. For hit zones and at the start of a fall the skeleton is brought to
  the moment of the simulation first (`poseNow`), so the same blast does the same damage at 20 and at 144 pictures per
  second; the hit zones differ by 2.4 cm at most (the swing of the arms while someone speeds up). The player's own aim
  still comes from the picture, because that is what the player sees.
- *Animation* follows the simulated time: slow motion slows it down, the pause menu stops it.
- *Found on the way:* a parked vehicle that fell asleep with something moving on it dropped by 20 cm every two seconds,
  because Rapier woke its body and still called it asleep. It wakes up properly now.

**P1-10 · Faults stay small** · R-03, R-04, R-10, M-01, M-02 · Complexity Medium · Priority High · **done**

- Catch per system and per event handler; report once; switch off after repeated failures. Physics and player remain
  fatal, but the game is saved first. Development builds and tests still stop at once.
- A worker that dies is replaced and its requests are repeated. A lost graphics context pauses the game with a message and
  rebuilds the sky light afterwards. Unknown mission places fail the mission. The ram threshold compares speeds.
- *Done when* a test system that throws, a killed worker and a lost context each leave a playable game.
- *Result:* a system that throws misses that step and is switched off after five faults close together; the player gets a
  notice and an autosave. Physics, the player and the picture stay fatal, after a save. After a lost context the picture
  is back within 3 to 5 s and 1 % as bright as before (High, real GPU). A ram counts from about 12 km/h. The console
  command `fault` breaks things on purpose.

**P1-11 · Roofs and missing colliders** · K-08, K-10 · Complexity Low · Priority High · **done**

- Hulls end at the visible roof, with thin boxes for the parapet. Colliders for cranes, water tanks, air-conditioning
  units and billboard frames.
- *Done when* the player stands within 2 cm of the visible roof on all three mission roofs and is stopped by a crane.
- *Result:* all 605 flat roofs carry at the drawn height, and every parapet is a low wall of its own (1.1 m), on the
  terraces of towers as well. This makes 3,820 blocks instead of 724; the fullest chunk needs 0.8 ms for them, once.
  Seven roofs whose sides are too short for a parapet had been drawn as a solid block 1.1 m too high, with the equipment
  sunk into it; they are now plain flat roofs.
- *Equipment:* cranes, water tanks, air units and billboards are solid. The boxes that are drawn are the ones that collide,
  so the two cannot drift apart. None stands on a lane, a path, a parking spot or a place of the story (tested).
- *Clean Shot:* a bullet left the chest and hit the parapet unless the player touched it. Through a scope it now starts at
  the eye, where the scope is, and the hint sends the player to the edge of the roof.

**P1-12 · Obstacles and surfaces** · N-05, N-06, W-04, A-06, S-08 · Complexity Low · Priority High · **done**

- Traffic gets every person on foot with the real height and ignores what is more than 2.5 m above or below. A lookup for
  "what does a foot touch" that knows roads. The nearest walkers get the footsteps. Red-light cases are logged and traced.
- *Done when* traffic brakes for officers and mission people, does not stop in the tunnel for people above, and steps on
  roads sound like asphalt in all districts.
- *Result:* traffic sees everybody on foot (`NpcManager.npcs`) at the height where they are, and leaves out what is more
  than 2.5 m above or below its road. As before, it also waits in front of someone lying there.
- *Surfaces:* `SurfaceIndex.underfoot(x, y, z)` answers for feet, and later for wheels: roads, both bridges with their
  walkways, the tunnel, the sidewalks along the water, roofs. It is right on every lane and on 99.9 % of the sidewalk nodes.
  `sample` stays as it is for the terrain mesh.
- *Footsteps* belong to the nearest people who are walking; those who stand no longer take a place.
- *Red lights:* confirmed. In 15 simulated minutes at three crossroads there were three violations, all by cars less than a
  second old that had appeared at 11 to 13 m/s about five metres before a red light. New cars now start at a speed from
  which they can stop at the line and behind the next car.
- *Found on the way:* around 27 of 254 blocks people walk on the edge of the kerb (N-11). The repair changes the city
  layout, so it belongs to P4-07.

**P1-13 · Benchmarks for the worst scenes** · Q-02 · Complexity Low · Priority High · **done**

- `crash`: a pile-up of ten cars with props and people. `panic`: shots in a full street.
- *Done when* both run through `npm run bench` and their values are recorded for the unchanged game.
- *Result:* `npm run bench -- --scenario=crash` and `--scenario=panic`. The unchanged game needs 17.6 and 16.4 ms on the
  main thread (PT-6 and PT-7 in the test plan).

**P1-14 · Free frame time** · R-05 · Complexity Medium · Priority High · after P1-13 · **done**

- Bones outside the scene graph, computed only for a new pose. The far shadow cascade every second or third frame.
  Occlusion culling every second frame. Each step is measured on its own and kept only if it helps.
- *Done when* the street scenario needs at least 1.2 ms less than the last build in alternating runs.
- *Result:* measured on the reference laptop at Medium, builds in turn, with other programs keeping the processor busy.
  Average of three rounds: 13.1 ms on the main thread instead of 17.7 ms for the build before this task and 16.4 ms for the build
  before Phase 1. The load changes from run to run. Compared with the systems that no step touched, the new build needs
  about 18 % less than the one before this task. Draws fell from about 190 to 155, triangles from 405,000 to 325,000.
- *Kept, each measured on its own:* bones outside the scene graph (`src/rendering/body-skeleton.ts`), about 10 % of the main
  thread; occlusion culling every second frame, 3 % more; the far shadow cascade every second frame
  (`src/rendering/environment/far-cascade.ts`), 4 % more. After a cut or a quick turn both are drawn at once.
  `farshadows off` in the console draws every shadow in every frame, to compare.
- *Found with the profiler:* after each step the physics library looked through every body and collider for torn soft bodies,
  which the game does not have (5 %). Three.js worked out Euler angles for every bone that nobody read (3 %), and matrices for
  city meshes that never move. Wheels of parked cars were placed again in every frame. All four are gone.
- *Found with the crash benchmark:* the quick filling of streets from P1-15 put up to a dozen people and cars into one frame.
  That made 17 to 22 frames above 50 ms in 70 seconds with seven cuts, instead of 0 to 5. Now one arrives after the other, and
  detailed bodies are built one per frame, the nearest first: 4 to 8 such frames remain, all within a second of a cut. Before
  Phase 1 there were fewer because the streets stayed empty for a while. A person has to become cheaper for more (P7-03).

**P1-15 · Check the suspicions** · S-01 to S-03, S-05 to S-07, S-09 · Complexity Low · Priority Medium · **done**

- *Done when* each is confirmed with a number and a task, or closed.
- *Result, fixed:* streets are full again one second after a respawn (39 people instead of 9). Cover ends when the car that
  gave it drives away. While checking these a third fault turned up (S-09): a car left with its engine running, or on its
  roof, fell out of the world once the player was about 270 m away. Such cars are now held until their street is back.
- *Result, closed:* nobody gets up on or inside a moving vehicle (18 runs), and the time on the ground does not depend on the
  slope (144 falls). It is long because the body is limp, which P2-07 changes.
- *Found by the browser tests:* a driver who waits in a parked car stayed at the wheel when it lay on its roof or burned.
  They now climb out like traffic drivers.
- *Result, passed on:* 4 of 129 parked cars appeared in plain view, at 96 to 138 m. P2-10 covers them together with the
  pedestrians. Most of the time in single long frames at street level (S-05) is not spent in the systems of the
  game; the cause is not proven, and P7-08 looks at them on a quiet machine.

**P1-16 · Roads without walls** · W-07, W-08 · Complexity Medium · Priority High · added while the phase was tested · **done**

- *Found by the scripted run through the missions:* on the way to the bridge in mission 9 the car stopped dead on a clear road.
  Junctions were drawn flat, 10 to 25 m from the ends of their roads, and on a hillside that made a step of up to 2.5 m.
- *Done when* no road of the city has a step that stops a car, and no hole beside it.
- *Result:* a test follows both wheel tracks of every lane and of every turn, 411 km, over the ground as it is drawn and
  collided with. Steps above 0.4 m: none on the roads instead of 217, three in the turns instead of 390, where a corner is cut across
  the kerb. Seven roads that lay buried under yards are back, and so is the missing ground at the tunnel. Roads,
  blocks, buildings, props and places are where they were.
- *Also fixed:* the walls of the tunnel ramp, the sides of the bridges and the kerbs along the water could not be seen from the
  road (W-08), and the pale teeth along the pavements of Linden Heights are gone.
- *Left for later:* roads still lie level across a slope, which makes high kerbs on some hillsides (W-09, P4-07).

**P1-17 · Nothing built late** · R-11, R-12 · Complexity Low · Priority Medium · added while the phase was measured · **done**

- *Found by the benchmarks at the end of the phase:* the flythrough compiled a shader while it was recorded, the first car of
  each model was built in the frame in which it appeared, and up to four people were built in one step. All three are older than this phase.
- *Done when* no benchmark compiles a shader while recording, every car model is ready when play begins, and one person at most is
  built per step.
- *Result:* shaders that loading has prepared stay (two flythroughs without a late one; before, every flythrough had one). People arrive
  one per step, as many per second as before.
- *Did not help:* the long frames after a cut in the crash benchmark. Three runs each, in turn, with vsync: 1, 4 and 5 frames above
  50 ms with the change, 0, 2 and 5 without it.
- *Car models:* all 15 are built while the city loads, 0.3 s together, instead of 24 to 33 ms each during play.

### Acceptance criteria

- All REG tests for the findings of this phase pass; none is marked as expected to fail any more.
- All existing tests pass, `handling.int.test.ts` with unchanged targets.
- All missions and jobs pass headless, and a scripted run through the real build passes them as well.
- Street scenario at or below 9.5 ms on the main thread at comparable load.
- The owner has driven, walked and crashed for a while and agrees with the feel of the new damage.

### Measured at the end of the phase

Radeon 780M, Medium, 1080p, no vsync, the build before this phase and the one after P1-16 in turns. Other programs kept the processor
busy all the time, so only the comparison counts. Main thread per frame in ms, average of the runs:

| Scenario | Runs each | Before | After | Draws before | Draws after |
|---|---|---|---|---|---|
| PT-1 `street` | 3 | 14.2 | 11.4 | 190 | 161 |
| PT-2 `traffic` | 2 | 12.6 | 12.3 | 225 | 176 |
| PT-3 `combat` | 2 | 6.8 | 6.3 | 62 | 57 |
| PT-4 `police` | 2 | 25.1 | 21.6 | 294 | 258 |
| PT-5 `flythrough` | 2 | 11.8 | 9.8 | 162 | 146 |
| PT-6 `crash` | 2 | 19.1 | 18.3 | 278 | 264 |
| PT-7 `panic` | 2 | 17.8 | 15.4 | 202 | 172 |

- *Street:* 20 % less than before the phase. The audit measured 10.7 to 11.6 ms with less load, which would make 8.6 to 9.3 ms today. The
  limit of 9.5 ms itself was reached in one of three runs (9.4 ms); a quiet machine has to confirm it.
- *Traffic and crash:* the difference is smaller than the scatter between runs.
- *Long frames with vsync,* as people play, above 50 ms in 70 s: street 1, 5 and 5 before and 2, 1 and 0 after; flythrough none in any run;
  crash 0 and 2 before and 4 and 5 after. The crash scenario misses its target of none: after a cut the new street fills at
  once, and every person and car has to be built (P7-03).

### Missions in the real build

A script played all ten missions in the production build after P1-16 through the virtual pad: preset Low, no traffic, no
pedestrians, a player who cannot be shot dead, time at 1.5 times the normal speed. P1-17 came later and touches no mission. An objective that the script
could only skip counts as not passed. There was no console error and no contained fault in any of these runs.

| Missions | Result |
|---|---|
| 1, 4, 5, 7, 8 and 10 | Passed without a retry |
| 6, Riptide | Passed without a retry once the script could steer a boat. Until then it lost the boat it chased, run after run: it slowed down to turn, and a slow boat hardly turns |
| 2, Tailgate | Passed three times in a row. In one earlier run the script drove much faster than the car it chased, hit parked cars until its own car exploded, and did not finish |
| 3, Precious Cargo | Passed with one retry: the script lost the van it escorts |
| 9, Double Cross | Passed when the police were switched off. With the police after it the script did not escape: four runs in this build and two in the build before this phase, with arrests and wrecked cars in both. It drives too simply for a chase, and so few runs do not show whether the new crash damage made the escape harder |

Left to the owner's hand test: whether the escape in mission 9 is fair with the new damage.

## 4 Phase 2: People

| Field | |
|---|---|
| Objective | Civilians notice what they could notice, decide by character and situation, and move accordingly |
| Existing problems | N-01 to N-04, N-09, C-02 to C-09, W-03, part of K-03 and F-01 |
| Proposed solution | Stimuli and senses; traits, memory and scored choice; walking round obstacles; movement in all directions; better falls and injuries; new clips |
| Affected systems | Crowd, animation, ragdolls, fighters (shared senses), police witnesses, voices (prepared) |
| Relevant files | `src/ai/pedestrians/crowd.ts`, `src/ai/pedestrians/sidewalk-nav.ts`, `src/ai/combat/perception.ts`, `src/ai/combat/tactics.ts`, `src/ai/combat/local-planner.ts`, `src/characters/anim/animator.ts`, `src/characters/anim/blend-1d.ts`, `src/characters/anim/gait.ts`, `src/characters/anim/motion-style.ts`, `src/content/animations.ts`, `src/content/population.ts`, `src/game/scenes/combat-setup.ts` |
| Dependencies | P1-02 (crash as stimulus), P1-04, P1-05, P1-14 |
| Implementation tasks | P2-01 to P2-11, below |
| Complexity | **High** |
| Priority | **High** |
| Risks | A city that overreacts; jams on narrow sidewalks; sliding feet; frame time |
| Expected outcome | A crash or a drawn gun changes a street visibly, and no two people do the same |

| Task | What is done | Findings | Complexity | Priority | Done when |
|---|---|---|---|---|---|
| **P2-01 Stimuli and senses** | A list of stimuli per step; one shared spatial index for people, vehicles and props; seeing with distance, angle, light and walls; hearing with distance and walls; a delay before the reaction; the field "controlled by" (REC-18) | N-01, N-02 | High | High | In a test street, people with a clear view notice a crash within 1.5 s; those behind a building only hear it; cost at most 0.15 ms for 48 people |
| **P2-02 Traits, memory, choice** | `Crowd` split into population, steering and mind. Traits from the appearance seed. Scored actions: ignore, look, step back, watch, film, help, call, freeze, hide, flee, confront. The panic rule is removed at the end | N-01, N-02 | High | High | Twenty onlookers do at least four different things; the same seed gives the same choice; choices can be read in the overlay |
| **P2-03 Walking round things** | Furniture lists per sidewalk link, walking line moved aside; parked cars and wrecks as temporary obstacles (a first version came with P1-03); dodging tests the free side with a ray | N-03, K-03, W-03 | Medium | High | No walk through trees, lamps, cars or walls in 60 s per district; the crowd test stays smooth |
| **P2-04 Fleeing and shelter** | Attacker's position passed on; routes scored by their first 10 m; corners, cars and shop doors as shelter | N-04 | Medium | Medium | At least 90 % of first steps lead away from the attacker |
| **P2-05 Movement in all directions** | Velocity in body axes; side, back and diagonal gaits; blend by direction and speed | C-03 | High | High | The standing foot slips less than 5 cm per step in eight directions |
| **P2-06 Start, stop, turn, feet** | Clips for starting, stopping, turning on the spot; feet tilt with the ground; slightly softer acceleration; walls take away the speed into them | C-04, C-07, C-09 | Medium | Medium | Input is visible within 100 ms; feet touch a 10 % slope with heel and toe; no speed is left at a wall |
| **P2-07 Limits and muscle tone** | Adapter for ball joints in `src/physics`; limits per axis; tone by state of consciousness; new settling rule | C-02 | Medium | Medium | Joints stay within 15° of their limits (median); unhurt people act again after 3 s (median) |
| **P2-08 Injuries** | Injury level from hits, falls and crashes: limp, crawl, lie and call | C-05 | Medium | Medium | A leg hit at walking speed leads to a limp; severe injuries wait for help or end after a time |
| **P2-09 Clips and activities** | About 15 clips: phone, film, point, argue, wave, hands on head, examine, help up, lean, sit, eat, look around, limp idle, flinch, beckon. Activity points at benches, walls, shop windows, bus stops | C-06 | High | Medium | Each reaction of P2-02 has a visible gesture; a street at noon shows at least five activities |
| **P2-10 Appearing and disappearing** | New people behind corners, in doors or far away with a fade; removal only when hidden or tiny; parked cars with the same rule | N-09, F-01 | Medium | Medium | Below 1 % appear in view in the driving test |
| **P2-11 Player melee** (optional) | Block, dodge, grab | C-08 | Medium | Low | Owner's decision |

### The tasks, matched to the code

Started on 2026-12-25 on the branch `phase-2-people`, after reading the code each task touches. The table above stays the
order; this is what the code adds to it.

**P2-01 · Stimuli and senses** · **done**

- What happens reaches the crowd through the event bus (`combat:shot`, `vehicle:impact`, `person:struck`, `combat:hit`,
  `vehicle:horn`). Fires, bodies and drawn weapons have no event, because they go on. So there are two ways in: raised once,
  or asked for four times per second.
- *Shared index:* people on foot and vehicles. Street furniture never moves and gets its own fixed lists in P2-03. Traffic
  keeps its obstacle field, which holds shapes and not places.
- *Controlled by:* a field with a hand-over for people (`NpcCharacter.handTo`). Vehicles have `owner` and `handOver()`
  already; what is missing there belongs to P5-03.
- *Result:* ten kinds of stimuli, each a row of numbers in `src/content/senses.ts`. At least 80 % of 20 people in plain
  view at 20 m notice a crash, a fire, a body, a fight, a horn and a drawn weapon within 1.5 s. Behind a house they hear the
  crash and nobody sees it. A shot moves 40 people one by one, 0.2 to 1.6 s later, never more than five in one step.
- *Cost:* 0.02 ms per step in a quiet street and 0.06 ms with a fire and a shooter for 46 people (city rig in Node), at
  most 20 lines of sight per step.
- *Until P2-02* people flee or cower from shots and explosions as before and only look at everything else.

**P2-02 · Traits, memory, choice** · **done**

- `crowd.ts` had 1,367 lines. The part that adds and removes people (`population`), the one that moves bodies
  along the sidewalk (`steering`) and the one that carries out a decision (`responses`) are now files of their own, and
  `mind/` holds what is new: character, situation, choice.
- *Character:* nervous, curious, helpful, bold and alert, plus a small habit per reaction, all from the seed of the
  appearance. The same person is always the same.
- *Choice:* eleven reactions get a score from danger, interest, need, blame, cover and traits. The best one wins and holds for
  at least 2 s. Durations and the room for each reaction at one place are data (`src/content/reactions.ts`).
- *Witnesses:* whoever phones the police about a crime now stands there with the phone, so the player can see and stop them.
  A person whose companion is hurt stays with them, helps or calls.
- *Removed:* the old panic rule, under which everybody within a fixed radius of a shot or a blast ran. `Crowd.panic` is left for tests and the console.
- *Found on the way:* people chose destinations on another island, searched the whole graph in vain and stood still for
  up to 3 s, after a dodge also in the road. `SidewalkNav.connected` rules those out.
- *Result (1,000 characters):* a crash at 20 m, a body, a fight and a fire each lead to at least four different reactions, none
  chosen by more than 60 %. After a light bump fewer than 10 % leave. Same seed, same choices.
- *Cost:* the crowd step for 46 people takes 0.08 ms in a quiet street, 0.12 ms after a crash and 0.17 ms with a fire and
  a shooter (Node).
- *Overlay:* a line `minds` with the last decisions; console `mind [n]`; probe `peds.choices`, `peds.decisions`.
- *Test changed:* the scene of REG-N06 picked its car in the first step, while the streets were still filling, and a lorry
  appeared on the spot. It now waits 3 s and takes a car within 60 m. Its limit is the same.

**P2-03 · Walking round things** · **done**

- `WalkingLine` looks at each sidewalk link when somebody first walks there: which furniture stands beside it, what stands so
  close together that nobody fits between, and on which side there is room. The line swings out before a prop and back
  behind it, farther ahead the faster somebody goes. The generated city and its hash stay the same. Knocked-over
  furniture no longer counts.
- *Off the line* (jumping aside, helping, returning to the sidewalk, walking round a car) people feel ahead with a ball at
  chest height. They go past what is in the way, or stop. The same applies where two links meet beside furniture.
- *Jumping aside:* if a wall leaves no room on the near side, they jump to the other one.
- New people appear beside a tree, no longer in it. Couples walk in file where there is no room for two.
- Parked cars and wrecks were done in P1-03.
- *Result:* on all sidewalk links the line keeps at least 0.5 m from everything solid (1.1 million points). In 60 s of walking
  per district 46 people went through something before (31 of them in Linden Heights) and none do now. Beside a wall the
  jump used to end 3 m deep in it, now outside.
- *Cost:* 0.05 to 0.07 ms per step for 35 to 48 people (Node).
- *Left for P4-07:* on slopes some sidewalks have a step of up to 0.9 m beside or in them (W-09). People walk over it. The
  test does not count such steps as walls.

**P2-04 · Fleeing and shelter** · **done**

- *Who from:* `combat:hit` names the attacker, so victims run from where the attacker stands. If nobody knows who it was, they
  run from the blow. Whoever is attacked runs for 10 to 15 s and does not stop to watch.
- *Which way:* `Escape` searches the sidewalks within 90 m once. A stretch that leads closer to the danger than somebody is
  now counts as up to 60 m longer, so the first steps matter as much as the goal.
- *Shelter:* behind the next corner (a line of sight per corner, at most five), behind a parked car, or in the entrance of a
  shop (its place is known from the sign). Whoever is out of sight already stays there. After 25 m out of sight people get
  their breath back before they go on.
- *Result (REG-N04):* in three districts 105 of 106 people take their first steps away from the attacker (before: 51 %). Ten
  seconds after a shot at least 90 % of those who ran are farther away or out of sight.
- *Cost:* 0.27 ms per step for 47 people, in a calm street and during 16 s of shooting (Node). The highest single step while
  shooting was 2 ms.

**P2-05 · Movement in all directions** · **done**

- *Gaits:* `synthesizeGait` builds a gait for any way of travel. Seven more directions at four paces (slow walk to run) and
  eight for a crouch come from one table in `src/content/gaits.ts`. Going sideways, the foot that follows passes in front of
  the other one; backward, people land on the ball of the foot.
- *Blend:* `GaitWheel` blends by direction and speed. The strides of two neighbouring directions add up to the way of travel,
  and the phase follows the ground covered, so a standing foot stays where it is at any speed and direction.
- *Pelvis:* it turns up to 34° along the way; the turn is taken out again above the waist after all other layers, so whoever
  aims goes on aiming at the same point.
- *Who:* `AnimatorInput.course`, filled from the velocity of the motor for the player and everybody else.
- *Result (REG-C03):* eight directions at 1.4, 3 and 4.6 m/s, and in-between speeds and directions, upright and crouched: the
  standing foot moves less than 5 cm per step (before: 41 cm to 1.2 m in every direction but straight ahead).
- *Cost:* 0.004 ms per person and picture walking straight ahead (as before), 0.0085 ms sideways; 35 ms more while loading.
- *To look at:* `?scene=lab`, then `lab cast random 4 8` and `lab mode compass 1.4` (also `4.6` and `1.8 low`).

**P2-06 · Start, stop, turn, feet** · **done**

- *Walls:* `CharacterMotor.slideAlongWalls` used the normal of the wall the wrong way round. Of the speed into a wall only what
  the step really covered is kept now; kerbs and steps up to 0.42 m are not walls and cost no speed.
- *Acceleration:* the player starts as before, takes a little longer from a walk to a run and to stop (`PLAYER_PACE`: 26, 14
  and 21 m/s²). Fighters, officers and the crowd keep theirs: the arena test depends on their pace.
- *Starting, stopping, turning* (`footwork.ts`, `leg-solver.ts`): instead of fixed clips, each foot is followed. A foot on the
  ground stays there until the body has moved or turned away from it, then it takes a step to where it is needed; a hard stop is
  caught by the front foot. A clip fits one size of turn only, this fits all, and costs nothing while somebody just walks.
- *Lean:* by the acceleration in every direction, so people lean into a start, a stop and a turn.
- *Slopes:* `CharacterView.plantFeet` tilts each foot with the ground. People nearby do it as well, with the slope that the
  look at the ground under them finds anyway (no additional rays).
- *Result (REG-C04, REG-C07, REG-C09):* a start, a stop and a turn show within 100 ms; standing feet slide less than 5 cm and sink
  less than 2 cm in thirteen cases, up to a run that turns back. On a slope of 10 %, heel and toe are within 2 cm of where they are on
  level ground, standing and walking (before: up to 3.4 cm). Running into a wall leaves less than 0.3 m/s (before: 4.6 m/s); a
  running jump still reaches a ledge of 0.9 m.
- *Cost:* 0.0005 to 0.001 ms per person who starts, stops or turns; 0.003 ms per person nearby on a slope, nothing on level ground.
- *To look at:* `?scene=lab`, then `lab cast player` and `lab mode stops 1.5` (also `4.6`), camera `lab cam side`.

**P2-07 · Limits and muscle tone** · **done**

- *Adapter:* `src/physics/ball-joint.ts` gives ball joints limits and motors per axis. It uses the set behind Rapier's JavaScript
  classes, so `ball-joint.int.test.ts` checks after every update of the library that limits, frames and muscles still do what
  the game relies on. Two things worth knowing: motors go by force here (by default they are too weak to hold a limb), and
  a motor with neither stiffness nor damping holds like a weld.
- *Joints* (`ragdoll/anatomy.ts`): range, strength and two postures for waist, neck, shoulders and hips, elbows and knees. A
  range that the pose of the animation was beyond of closes in over the first moments.
- *Tone* (`muscles.ts`, `tone.ts`): the dead are limp. Whoever is awake braces in a fall (arms up, knees bent, chin on the chest)
  and lets go once the trunk has come to rest. The tone follows health, from 1 at 70 and more down to 0.3.
- *Settling:* a fall is over for somebody awake as soon as the trunk lies still and the limbs have come down. Then they rest 0.15 s
  unhurt, up to 1.4 s badly hurt (before: always 1.2 s, the player 0.9 s).
- *Result (REG-C02):* sixteen falls from 2 to 10 m/s. Beyond the limits, median per joint: 0° awake, at most 9° dead; the worst
  single one 27° (before: medians from 58 to 104°, worst 148°). People act again after 2.9 s (median; before 5.0 s).
- *Cost:* 0.09 ms per step for eight bodies that move at the same time (0.25 → 0.34 ms).
- *Changed test:* people with muscles roll off a car more often than limp ones. The test with falls onto cars throws them 0.4 m/s
  slower, so that enough of them still land on top; its limits are the same.
- *To look at:* `dummy 5 5`, then `knock 5 5`; `knock 5 5 dead` for limp bodies, `knock player 6` for yourself.

**P2-08 · Injuries** · **done**

- *Injury* (`characters/injury.ts`): a blow, a crash or a fall from 2.5 m hurts a leg. It gets better at one fiftieth per second, so
  a pistol bullet leaves a limp for about half a minute. A hurt leg also sets how fast they can go, on the sidewalk, in flight,
  in a fight and in uniform alike.
- *Limp* (`GaitSpec.limp`): three gaits per side from the same synthesis as the others. The hurt foot stands for a short moment, the
  good one hurries down, the trunk leans over. Footstep sounds follow the uneven beat. Standing, the weight is on the good leg.
- *Laid up* (`npc/wounded.ts`): one blow of 45 % of the health, or less than 30 % left, and people of the street sink down. On their
  back they hold the wound, wave and call; on their front they drag themselves 1.5 to 4.5 m out of the way first. With no room to
  stretch out they stay as they fell. After 30 to 50 s they get up with a limp.
- *Help:* a new stimulus `cry` (heard 30 m away) brings passers-by. Every second a helper is at their side takes three more seconds off the time they lie there.
- *Figures* (`anim/figure.ts`): clips given by where hands and feet are. P2-09 builds its gestures the same way.
- *Decided:* who fights, officers, story characters and the targets of the console command `dummy` limp or not at all, but
  never stay down: fights and missions stay as they were. The player does not limp. Calls are a gesture and a stimulus, there is
  no voice for them yet.
- *Found on the way:* somebody run over who had got up again stood there for ever, on `main` as well. They walk on now.
- *Result (REG-C05):* shot in the leg they limp off, the hurt foot on the ground less than 0.8 times as long as the good one, at under
  70 % of the pace of an unhurt runaway (before: no difference). Hit at 35 km/h they lie for 20 to 90 s, with helpers less than
  80 % of that (before: up after 3.8 s).
- *To look at:* `dummy 5 5`, then `injure badly 5` or `injure left 5`; in the lab `lab limp left` with `lab mode walk 1.4`, and
  `lab clip crawlL 70`.

**P2-09 · Clips and activities** · **done**
- 25 gestures as figures (`content/gestures.ts`: where hands and feet are, key by key): phone, film, read, eat, point, argue,
  wave, beckon, hands on the head, hand to the mouth, palms up, startle, crane the neck, look round, look over the shoulder,
  look at a window, hands on the knees, hold a hurt leg (left, right), sit, sit and read, lean on a wall, kneel beside
  somebody, help up, duck.
- `characters/anim/gesture.ts` (`GestureLayer`) lays them over standing and walking. Those that move the pelvis take standing
  still; a seat is as high for tall people as for short ones. Near by, a phone or a snack is in the hand (`hand-items`).
- Every reaction names its gestures (`content/reactions.ts`). Whoever ignores a thing only glances at it: it has none. A call ends
  with waving others over; helpers kneel, then pull them up; whoever tells somebody off argues and points in turn.
- `ai/pedestrians/pastimes` + `content/pastimes.ts`: talking in pairs (also while walking, one at a time), sitting on benches, shop
  windows, leaning on walls, phoning, reading, eating, looking round, joggers out of breath. They begin on arrival and about
  every 110 m on the way; up to 45 % of those who have just come are in the middle of something. Called pastimes in the code because
  the side jobs are the activities there.
- *Another way than planned:* the city has no bus stops, so none are used. Seats with a lamp or a tree in them are left out.
- *Result (REG-C06):* before: three arm positions and no gesture for any reaction. Now every reaction but `ignore` has clips that exist,
  and forty seconds of a street at noon show at least five pastimes (nine in ninety seconds).
- *Changed test:* REG-N03 (nobody walks through anything) does not count people within 0.65 m of the seat or wall they use: they touch
  it on purpose. Everywhere else it holds as before.
- *Cost:* 0.04 ms per step for 47 people downtown; finding the 7,215 places takes 6 ms once.
- *To look at:* `pastime rest`, `pastime lean`, `pastime chat` (the nearest person who can), `injure badly 2` and then watch the
  others; in the lab `lab gesture <name>`. Probe `peds.gestures`.

**P2-10 · Appearing and disappearing** · **done**
- One question decides everything: would the player see it? `Onlooker.sees` (`src/world/onlooker.ts`) looks at the picture of
  the camera and sends up to nine rays past buildings and hills. What is lower than 8 lines of a full-HD picture counts as tiny
  (a person beyond about 210 m, much farther through a scope).
- New people come behind corners or behind the player. Only when four searches in a row find no such place, somebody comes in plain
  view, in the outer tenth of the ring (81 to 90 m on Medium), and fades in over 1.5 s. While the camera travels, places ahead
  of it are tried first. Without that the street ahead was a third emptier than before.
- Parked cars follow the same rule. In plain view they come only from 112 m on (Medium) and fade in.
- Nobody is removed in sight: pedestrians, parked cars, officers, the dead. Up to a quarter of the budget may stay
  longer for that reason without taking the place of somebody new. Exceptions: where the solid ground ends (at least
  160 m away), scenes of the story, a respawn, and the seated officer who makes way for the crew that gets out (F-01, P5-07).
- Every removal of a person has a reason and is counted, with how many were in sight: probe `peds.removals`.
- *Result (REG-N09, a camera at 50 km/h for 60 s, three seeds):* before, 73 of 761 new people and parked cars (9.6 %) appeared in
  plain view at 45 to 90 m; now none of 639, and one parked car faded in 121 m away. Looking back while driving away, 31 of 83 were
  removed in plain view; now none of 95. People within 70 m ahead: 7.5, 6.5 and 7.3 on average (before 6.5, 4.9 and 5.6).
- *Not done:* people who step out of doors. Hidden places were enough, and the doors of the city do not open.
- *Found on the way:* people who got up from a bench stopped dead for a moment before they walked on (P2-09). They now come to a stand first.
- *Cost:* 6 to 9 µs per look, 1.3 µs per step on average in the driving test. Four more shader variants, all in the warm-up.
- *To look at:* drive down a long street, and look back.

### Acceptance criteria

- REG tests for N-01 to N-04, N-09, C-02 to C-07 and W-03 pass; `crowd.int.test.ts` still passes with its present limits.
- In the benchmark `panic`, the main thread stays below 16 ms; the street scenario rises by at most 0.5 ms.
- All missions pass. Civilians do not block mission scenes.
- The owner has watched a crash, a shooting and a quiet street and finds the reactions believable.

### Result of Phase 2

Tasks P2-01 to P2-10 are built. P2-11 (block, dodge, grab) was left out: it is the owner's decision. All tests pass, 1,338 unit and
physics tests and 82 browser tests; the limits of `crowd.int.test.ts` are the same as before. The owner passed the hand test (HT-4) on 2026-12-25.

*Frame time.* Radeon 780M, Medium, 1080p, no vsync, `main` and this phase in turns on a quiet laptop. Main thread per frame in ms,
average of the runs:

| Scenario | Runs each | `main` | Phase 2 | Draws `main` | Draws Phase 2 |
|---|---|---|---|---|---|
| PT-1 `street` | 3 | 9.3 | 9.7 | 163 | 174 |
| PT-2 `traffic` | 2 | 9.3 | 9.8 | 190 | 187 |
| PT-3 `combat` | 2 | 4.0 | 3.8 | 56 | 55 |
| PT-4 `police` | 2 | 11.4 | 13.1 | 260 | 278 |
| PT-5 `flythrough` | 2 | 7.0 | 7.1 | 146 | 144 |
| PT-6 `crash` | 2 | 11.0 | 11.9 | 266 | 262 |
| PT-7 `panic` | 2 | 8.9 | 9.8 | 168 | 190 |

- *Limits:* `panic` stays far below 16 ms, `street` rises by 0.4 ms (0.5 allowed).
- *Read the small differences with care:* the first run after a pause is 10 to 15 % faster because the laptop is still cool, and
  in most rows that was a run of `main`. Warm, the street needs 9.7 ms in both builds; cool, 8.4 against 7.8 to 8.3 ms.
- *Where the time goes:* more people and cars are near the camera, because people stop on their way and new ones come ahead of
  it (street, a sample of 900 pictures: 14 people drawn instead of 10, with their shadows). Animating people costs 0.1 ms more and the crowd 0.1 ms.
- *Police* rises most, 1.6 ms: 0.4 for drawing, 0.4 for a crowd that now reacts to the chase, and 0.3 for officers, who in one
  of the two runs searched for ways to the player all the time (S-10). That code is the same as in `main`.
- *Found with this benchmark:* each bone looked through up to 48 key times on its own although all bones of a clip share them. Now
  the place is found once, which takes 0.2 ms off the animation of people. All poses are the same as before.
- *With vsync,* street, two runs each: 88.2 fps in `main` and 87.3 now, frames above 50 ms 0 and 1 before, none now.

*Missions in the real build.* The script of Phase 1 played all ten, this time with pedestrians on the streets and with the police:
ten of ten passed, no console error, no contained fault, and no scene got stuck. The change to the reading of clips came after
that; it alters no pose.

| Missions | Result |
|---|---|
| 4, 5, 6, 7, 8 and 10 | Passed without a retry |
| 2, 3 and 9 | Passed with one retry each: the script was arrested, lost the van it escorts, and wrecked its car on the bridge |
| 1, Fresh Off the Ferry | Passed with three retries, all on the last drive. The script runs somebody over at 70 km/h, a witness reports it, and the police box it in. Seven more runs: four without a retry, two with one, and one given up after four attempts. `main` does the same: of seven runs, five without a retry, one with one and one with three |

## 5 Phase 3: Vehicles

| Field | |
|---|---|
| Objective | Vehicles have weight, grip depends on the road, and crashes leave damage that can be seen and felt |
| Existing problems | V-04, V-05, V-07 to V-12, W-04, F-05, R-07 |
| Proposed solution | Surface registry; softer bodies per class; zones of damage; deformation in both detail levels; traces and particles; camera and controller feedback |
| Affected systems | Vehicle physics, damage, vehicle drawing, effects, traffic and police drivers, camera, settings |
| Relevant files | `src/vehicles/sim/raycast-vehicle.ts`, `src/vehicles/physics/tire.ts`, `src/vehicles/damage/vehicle-damage.ts`, `src/vehicles/body/vehicle-view.ts`, `src/vehicles/recovery/vehicle-recovery.ts`, `src/content/vehicles.ts`, `src/world/mesh/surface-index.ts`, `src/rendering/effects/decal-renderer.ts`, `src/rendering/camera/chase-camera.ts`, `src/ai/traffic/physics-driver.ts`, `src/police/pursuit-driver.ts` |
| Dependencies | P1-02, P1-08, P1-09, P1-12 |
| Implementation tasks | P3-01 to P3-08, below |
| Complexity | **High** |
| Priority | **High** |
| Risks | The handling that the owner approved changes; AI drivers slide off; missions with driving become harder; fill rate on the integrated graphics chip |
| Expected outcome | Each class drives differently, rain matters, and a crash changes the car |

| Task | What is done | Findings | Complexity | Priority | Done when |
|---|---|---|---|---|---|
| **P3-01 Surfaces and grip** | Table of surfaces (grip dry and wet, roughness, mark, dust, sound); each wheel knows its surface; wetness from the weather | V-07, W-04 | Medium | High | Braking distance grows by about 35 % on wet asphalt and 80 % on grass; handling tests run per surface |
| **P3-02 Body motion per class** | Roll centre, anti-roll bars, springs and dampers retuned; targets per class in the handling tests | V-08 | Medium | High | Roll between 2 and 6° per g by class; all present handling targets still met; owner approves by driving |
| **P3-03 Zones of damage** | Front, rear, sides, roof, each wheel; effects on power, cooling, steering, suspension, tyres, lights, fuel. Tyres can be shot | V-04, F-05 | High | High | A damaged front corner pulls the car to one side; the car stays drivable up to a stated severity |
| **P3-04 Visible deformation** | Same dents on near and far mesh, new normals, bent and lost bonnet, doors and bumpers; at most 12 individually dented cars | V-05 | High | Medium | A wreck looks like one at 60 m; at most 1 ms per crash |
| **P3-05 Injured occupants** | Injury from the change of speed, protection by class, slumped or dazed drivers; a setting for the player | V-09 | Medium | Medium | No injury at 30 km/h, severe above 100 km/h; missions stay winnable |
| **P3-06 Traces and particles** | Ribbon buffer for tyre marks; smoke, dust, spray and sparks by surface, slip and scrape | V-10 | Medium | Medium | One draw for all marks; the bench rises by at most 0.3 ms |
| **P3-07 Camera and controller** | Shake from impacts, roll in the bonnet view, vibration; settings for shake and field of view | R-07 | Low | Medium | Can be switched off; no movement of the camera without a cause |
| **P3-08 AI drivers and recovery** | Traffic and police drivers plan with the real grip; recovery keeps the damage and serves AI cars; wheels press on loose objects and bodies | V-11, V-12 | Medium | Medium | Ten minutes of rain in the traffic test without a crash caused by a bend |

### The tasks, matched to the code

Started on 2026-12-26 on the branch `phase-3-vehicles`. The owner's order: P3-01 and P3-02 first, then the driving test (HT-2)
before anything else is built. HT-2 was passed on 2026-12-26; P3-03 and P3-04 followed. The crash test (HT-3) was passed the same day, which opened P3-05 and P3-06; P3-07 came after that. The table above stays the order; this is what the code adds to it.

**P3-01 · Surfaces and grip** · **done**
- One table for all kinds of ground, `src/content/surfaces.ts`: grip dry and wet, how much soft ground holds a wheel back, bumps,
  mark, dust, sound. Wheels, footsteps and tyre squeal read it; marks and dust wait for P3-06.
- `GameRoad` (`src/game/road-conditions.ts`) answers what a wheel touches: the map for the ground, steel on top of another vehicle,
  the bed of the harbour under water; wetness comes from the weather. Each wheel asks again after 0.8 m, so two wheels on the
  verge brake less than two on the road.
- Steering, stability control and the balance of the motorbike know the grip as well (`RaycastVehicle.roadGrip`). Full lock
  still means "as hard as the tyres allow", in the rain too.
- *Result (REG-V07), stopping from 100 km/h against dry asphalt:*

  | | Wet asphalt | Gravel | Grass | Wet grass |
  |---|---|---|---|---|
  | Sedan | + 34 % | + 57 % | + 76 % | + 122 % |
  | The other cars, van, ambulance, both trucks | + 29 to 34 % | + 53 to 59 % | + 72 to 80 % | + 119 to 133 % |
  | Bus and motorbike | + 18 % | + 38 % | + 55 % | + 92 to 97 % |

  Bus and motorbike lose less because on a dry road the tyres are not their limit: the bus has weak brakes, and the motorbike
  has to ease its front brake before the rear wheel lifts. All 13 also turn, change lane and brake in
  a bend on every surface without spinning. On dry asphalt nothing has changed.
- *Taken from P3-08:* the driver of police, mission and racing cars planned bends with dry grip and missed half of the timed drives
  in the rain. `PursuitDriver` now plans with the real grip; the same drives in the rain are a test (`drives.int.test.ts`). Traffic needed
  nothing: it drives so gently that it stays on its lane in the rain. Slower traffic in the rain and the ten-minute test followed in P3-08.
- *Not done:* the road in the tunnel and under bridges gets as wet as it looks. Dry ground there is P4-08, for look and grip together.
- *Cost:* about 1 µs per look, 2 to 4 µs per moving car and step.
- *To look at:* `weather rain 0` and `weather clear 0` on the driving pad; two wheels on the lawn in Linden Heights. `telemetry on` shows the
  grip per wheel (μ), the probe `vehicle` has `roadGrip` and `wheelGrip`.

**P3-02 · Body motion per class** · **done, approved in the driving test on 2026-12-26**
- Every model has four numbers (`motion` in `src/content/vehicles.ts`): ride frequency front and rear, lean per g, damping, height of the
  roll centre. Springs, dampers and anti-roll bars are worked out from them. The lean that is written there is the lean that is measured.
- *Result (REG-V08), before → now.* Swaying: how long the body takes to be level again after a bend.

  | Class (model) | Lean, ° per g | Nose dip in braking, ° per g | Swaying, s |
  |---|---|---|---|
  | Compact (brisa) | 1.2 → 4.1 | 1.5 → 2.3 | 0.4 |
  | Sedan (meridian) | 1.1 → 3.5 | 1.3 → 2.1 | 0.4 |
  | Taxi (cab) | 1.1 → 4.2 | 1.3 → 2.5 | 0.4 |
  | Sports car (vireo) | 0.5 → 2.3 | 0.8 → 1.2 | 0.4 |
  | Muscle car (brakker) | 0.9 → 3.1 | 1.0 → 1.8 | 0.4 |
  | Pickup (haul) | 1.2 → 4.7 | 1.6 → 1.8 | 0.7 |
  | Van (courier) | 0.9 → 5.1 | 2.0 → 2.9 | 0.8 |
  | Bus (linewalker) | 0.9 → 5.4 | 0.8 → 1.3 | 0.9 |
  | Police car (interceptor) | 0.8 → 2.7 | 1.0 → 1.4 | 0.4 |
  | Ambulance (medic) | 0.9 → 4.9 | 1.7 → 2.9 | 0.9 |
  | SWAT truck (bulwark) | 0.8 → 4.3 | 1.9 → 2.5 | 0.8 |
  | Armoured truck (vaultline) | 0.9 → 4.3 | 1.8 → 2.4 | 0.9 |

  The motorbike leans as before; its front dips 3.8° per g (3.6° before). All older targets hold without a change: acceleration, top speed, braking,
  skid pad, lane change, drift, kerb. New in the tests: a swerve from side to side at 70 km/h, in which no vehicle may tip by more than 14°.
- *Found on the way:* K-11. A flat wall could stop a car that slides along it, before this task as well (own commit). And each axle needs its
  own end of the travel with its own rubber stop, else the floor hits the road in hard crashes.
- *Rule 5:* for the driving test, the console command `bodymotion` brought back the suspension from before. After the owner's approval the command
  and the old values were removed (end of the phase, 2026-12-26).
- *Not done:* the camera still follows the car as before (P3-07).
- *Cost:* none; the same calculation with other numbers.
- *To look at:* `tpplayer pad`, `spawncar <model> enter`.

**P3-03 · Zones of damage** · **done**
- What is hit decides what goes wrong. The rules and all numbers are in `src/vehicles/damage/harm.ts`:

  | Hit | What follows |
  |---|---|
  | Front | The radiator leaks (from a blow of about 30 km/h), the engine gets hot, steams, and keeps half of its power |
  | Rear | The tank leaks (from about 50 km/h); when it is empty the engine stops |
  | Beside a wheel | From 20 km/h its suspension is bent: the car pulls to that side, sits lower there, grips less, drags. From 46 the tyre bursts, from 55 the wheel comes off (P1-08) |
  | A corner | Its lamps break: dark at night, and its beam is gone |

  Damage to the sides and the roof matters for the people inside (P3-05). The condition of the engine is as before: every
  blow costs the same, whichever side it hits, so smoke, fire and the ramming missions stay as they were. New is that a worn engine
  loses power little by little, down to 65 % before it burns.
- *Tyres can be shot.* A bullet that meets a wheel bursts the tyre (one hit of any weapon; the SWAT truck and the armoured truck need several).
  Bullets elsewhere damage the front, the rear or a lamp besides the engine. The tyres of a story car can be burst only by the player.
- Traffic drivers with a flat tyre or no fuel stop, get out and leave. While they flee from shots they drive on, on the rim.
- *Story cars* keep their coolant, fuel and tyres, and bend less, so no drive against the clock is lost to a repair.
- The dashboard has three more lamps (heat, tyre, fuel), and a few words say what has just happened. Fresh Coat and a repair mend all of it.
- *Result (REG-V04).* Sedan against a tree with its left front corner, then driven at 50 km/h with the hands off the wheel:

  | Blow | Drifts to the left in 100 m | Engine boils after | 0 to 60 km/h |
  |---|---|---|---|
  | None | 0 m | never | 3.9 s |
  | 30 km/h | 5 m | never | 3.9 s |
  | 45 km/h | 11 m | 3½ minutes | 3.9 s, boiling 8 s |
  | 60 km/h | wheel lost, 5 m | 2 minutes | 7 s, boiling 10 s |

  4 % of the steering holds the 45 km/h car straight in town, 7 % at 100 km/h. **Stated severity:** after any one crash at 50 km/h, wall or corner,
  every car still reaches 60 km/h, with a boiling engine as well.
- *Found on the way:* smoke and dust were as bright at night as by day. They are darker now.
- *Not done:* bent axles of motorbikes (no zone for them yet); police cars drive on with flat tyres, as they do over spikes (changed in P3-08).
- *Cost:* 1 µs per step for 40 vehicles together, 2.5 µs per bullet.
- *To look at:* `harm` tells what is wrong with the car. `harm front`, `harm bend 0 1`, `harm flat 2`, `harm coolant`, `harm fuel 0.1`, `harm lamps` each damage
  one thing; `fix` mends all.

**P3-04 · Visible deformation** · **done**
- A vehicle remembers its dents (up to 8: where, which way, how deep), not moved corners. Every mesh of it (near, far, shadow) is pressed from
  that same record, so it looks the same from any distance. The code is in `src/vehicles/body/dents.ts` and `dented-shape.ts`.
- *Light:* the normals turn with the metal, also across the seams between two pieces. The paint shader adds creases and scraped paint where a panel
  was pushed in.
- *Parts:*

  | Part | Starts to bend at | Comes off at |
  |---|---|---|
  | Bumper | 15 km/h | 50 km/h |
  | Bonnet | 20 km/h | 65 km/h |
  | Door (hit from the side) | 22 km/h | 60 km/h |

  Several blows add up. A bent bonnet stands open, a bumper hangs down on the side that was hit, a door stands ajar. What comes off lies on the road
  for 30 seconds, at most 14 pieces at a time. Where a part is missing one sees the engine, the beam behind the bumper, or the cabin.
- An exploded car is a bulged shell on bare rims, without its bonnet and about half of its other parts.
- *Story cars* bend but lose nothing, because scenes are played round them. A repair and Fresh Coat bring everything back.
- *Limit:* the 12 dented vehicles nearest to the camera have meshes of their own. One farther away is drawn without its dents until it is nearer;
  its bent and missing parts always show.
- *Result (REG-V05).* Front against a wall, corner against a tree, fall on the roof. The far mesh was up to 25 cm off, now less than 5 cm. The light was
  wrong (by more than 5°) at 43 to 54 % of the dented corners, now at 0 to 0.6 %.
- *Done when:* at 60 m a wreck can be told from a sound car by its open engine bay, its dark nose and its missing windows. Judged in enlarged pictures of
  a compact car by day (1920 × 1080). The owner passed the hand test (HT-3) on 2026-12-26.
- *Cost:* the work of one crash is spread over some frames: 0.2 to 1 ms in each, in all 1 to 3 ms. The very first crash after the start takes about 3 ms in one
  frame. No shader is compiled during a crash. A near car has 2,000 to 3,400 triangles more (now 12,400 to 15,700), because panels as wide as
  the car could not crumple on one side only. Loading takes about 0.25 s longer (models and one rehearsed crash). The frame rate is measured at
  the end of the phase.
- *Not done:* motorbikes and boats have dents but no loose parts; broken glass is as before (all windows at once).
- *To look at:* `tpplayer barrier`, `spawncar <model> enter`, drive into the wall. Or without a crash: `harm bonnet 0.5`, `harm bumper 0.7`, `harm door 0.6`
  bend a part, the same with 1 takes it off. `viewcar 40 5` and `viewcar 90 60` show it from near and far.

**P3-05 · Injured occupants** · **done**
- What counts is the change of speed that the vehicle feels, as for its own damage. The rules are in `src/vehicles/damage/occupant-injury.ts`: nothing
  up to 40 km/h, then more and more. The owner asked for injuries that are milder than in real life: a wall at 100 km/h costs half of the health.
- *Protection* belongs to the class (`PROTECTION` in `src/content/vehicles.ts`). Backrests help when the blow comes from behind; a side or a roof that is
  pushed in helps less, and most on the side where somebody sits. Several blows within half a second count as one crash.
- *Result (REG-V09).* Health lost by a driver in a crash against a wall:

  | km/h | 30 | 45 | 60 | 80 | 100 | 115 | 130 |
  |---|---|---|---|---|---|---|---|
  | Compact | 0 | 5 | 17 | 36 | 58 | 77 | 96 |
  | Sedan, taxi | 0 | 3 | 13 | 30 | 51 | 67 | 85 |
  | Sports, muscle | 0 | 3 to 4 | 14 to 15 | 32 to 33 | 53 to 54 | 70 to 71 | 89 to 90 |
  | Pickup, van | 0 | 2 | 11 to 12 | 26 to 28 | 45 to 47 | 60 to 64 | 77 to 81 |
  | Police car, ambulance | 0 | 0 to 1 | 9 | 18 to 24 | 40 to 41 | 55 to 56 | 70 to 71 |
  | Bus | 0 | 0 | 8 | 21 | 38 | 52 | 66 |
  | SWAT truck, armoured truck | 0 | 0 | 3 to 5 | 13 to 17 | 25 to 31 | 36 to 43 | 47 to 55 |

  Against another car it takes more speed, because both give way.
- *From about 60 km/h on they are dazed:* they hang over the wheel for 4 to 12 seconds. *From about 95 km/h on* they are unconscious for 35 to 55 seconds, and spare a
  leg afterwards. Whoever is pulled out of the car in that state falls and lies there.
- *Traffic:* a dazed driver stands with the hazard lights on and drives on later. After waking up from unconsciousness they get out and limp away. A dead driver stays in the seat.
- *Police:* a car whose driver cannot drive rolls to a stop; the others get out and go on on foot. Before, a patrol car drove on with a dead driver.
- *The player:* the same table, but one crash never takes more than 85 of 100. From about 60 km/h on they let go of the wheel for 0.8 to 2.2 seconds: the picture darkens
  at the edges and everything sounds dull. Killed in a crash, they stay in the seat.
- *The setting:* Settings → Gameplay → "Injuries in crashes": Off, Mild (as above, the default) or Realistic (1.7 times as much; a wall at about 115 km/h kills).
- *Motorbikes* still throw the player off at any hard touch. That costs less than before in small crashes (nothing below 21 km/h; before, 20 of 100 at 7 km/h) and
  as much as before at 60.
- *Missions stay winnable:* the people of a story, and whoever sits in a car of a story, are thrown about but never hurt. The player survives five crashes at 60 km/h in a row.
- Whoever knocks out or kills somebody by ramming their car has committed a crime, if there are witnesses.
- *Not done:* people in cars do not bleed or cry out; nobody calls an ambulance (Phase 5).
- *Cost:* nothing per step; a few microseconds per crash.
- *To look at:* `tpplayer barrier`, `spawncar <model> enter`, drive into the wall. Without a crash: `spawncar meridian driver`, then `jolt 70 front nearest` (dazed) or
  `jolt 110 front nearest` (unconscious). `jolt 80` is for the player at the wheel.

**P3-06 · Traces and particles** · **done**
- What a wheel leaves behind follows from its slip, its speed, the kind of ground and how wet it is (`src/vehicles/effects/wheel-traces.ts`). Ordinary
  driving leaves nothing on asphalt.

  | What | When |
  |---|---|
  | Tyre marks | The tyre slides beyond its best grip: full braking (mainly the rear tyres, because the ABS holds back the front), handbrake turns, hard cornering, hard starts |
  | Tyre smoke | The tyre slides faster than 5 m/s: locked or spinning wheels. With the ABS working only a few puffs, at high speed |
  | Furrows | Any wheel on grass or gravel, deeper when it slides; then bits of soil fly too |
  | Dust | Grass (little) and gravel (much) while they are dry |
  | Spray | Wet roads from about 20 km/h on, more with speed, mainly behind the rear wheels |
  | Sparks | Metal that slides along something hard faster than 11 km/h: a wall, another car, the road under the roof; also the rim of a burst tyre and a hub without a wheel |

- Traffic and police leave the same traces as the player.
- On a wet road marks are faint and smoke is gone. In dense traffic the vehicles nearest to the camera come first.
- *Marks* are one mesh and one draw, however many there are (`src/rendering/effects/ground-marks.ts`). About 550 m (Low), 1,500 m (Medium) or 3,000 m (High)
  are kept, counted per tyre; then the oldest fade. They can be seen up to about 100 m away.
- *Sparks are short lines now* instead of dots, also those of bullets and explosions.
- *Result (REG-V10).* A sedan that brakes fully from 80 km/h stops after 25 m and leaves about 20 m per tyre, dark at the rear and pale in front; the test asks for at least 10 m
  from each rear tyre, within 2 cm of the road. No shader is compiled while driving.
- *Cost:* 0.02 ms per step for 40 vehicles together. With 330 m of marks in view the graphics card (Medium, 1920 × 1080) needs as long as without them: 6.5 ms,
  the difference is smaller than what can be measured. Smoke and spray share the particles that were there before, and leave a third of them to
  fires and explosions. The whole phase is measured at its end.
- *Not done:* marks are not saved, and rain does not wash away old ones. There is no sound for scraping (Phase 6).
- *To look at:* `tpplayer pad`, `spawncar brakker enter`, then brake hard or turn with the handbrake; `viewcar rear 14 11` shows it from above. `weather rain 0` for the
  spray, `harm flat 0` for a rim on the road. `traces off` and `traces on` compare, `traces clear` wipes the marks away.

**P3-07 · Camera and controller** · **done**
- The picture moves only when something hits the player. The rules are in one place (`src/game/felt-forces.ts`):

  | Cause | Felt from | Strongest at |
  |---|---|---|
  | Crash of the own vehicle | A change of speed of 6 km/h | 75 km/h |
  | Blast | 5 times its radius (45 m for a grenade), weaker with every metre | The centre |
  | Hit by a vehicle on foot | Any touch | Thrown over |
  | Landing on their feet | A drop of 2 m; a jump is nothing | 10 m |

- *How it moves* (`src/rendering/camera/camera-shake.ts`): first a nod the way the head goes (forward in a frontal crash, to the side that is hit), then a short
  trembling, all of it over after 0.4 to 1.1 s. It only turns the picture and never moves the camera, so it cannot end up in a wall. The limit is 4° up or
  down at 100 %; a light blow never cuts off what is left of a hard one. Through a scope it is not worse than without.
- *Views from the bonnet and the seat* lean with the vehicle: about 3° in a fast bend, all the way round in a rollover. On its roof the bonnet view was below
  the ground; now it comes closer to the car. The views from behind stay level.
- *The controller vibrates* with the same blows, and shortly with wounds and own shots. These two do not move the picture, because that would spoil the aim. Chrome, Edge and
  Safari can do it with most controllers; elsewhere nothing happens. Only while the player is using the controller.
- *Settings → Gameplay:* "Camera shake" (0 to 100 %, starts at 60 %), "Field of view" (50 to 85°, starts at 62° as before), "View leans with the vehicle" and "Controller
  vibration". At 0 % nothing moves. Old settings are kept (version 7).
- *Not done:* no shaking from bad roads, scraping along a wall or a hard landing on the wheels. Vibration is tested with a pretended controller only: a real one has to be
  tried by hand.
- *Cost:* nothing while nothing happens; a few sums per picture for a second after a blow.
- *To look at:* `tpplayer barrier`, `spawncar meridian enter`, drive into the wall. `jolt 30`, `jolt 80` or `jolt 60 left` give a blow without a crash. V changes the view; `flip left` and
  `flip roof` lay the car down. For a blast: stand beside a car and use `explode`.

**P3-08 · AI drivers and recovery** · **done**
- *Traffic plans with the grip of the road.* Every lane knows its bends, and drivers brake for them in time. In the rain they drive slower, keep a longer gap,
  brake earlier and wait for a larger gap at a junction.
- *Result.* Ten minutes of rain at five places of the city: no crash. Before there were 80 (56 on dry roads). Most of them had nothing to do with
  bends: cars did not see each other (K-15), street furniture stood on the lanes (K-13) and some ways through junctions could not be driven (K-14). All three
  are fixed.
- *Police cars and cars of a story* brake for bends with the grip they have, also with a flat tyre. A police car that drove at full speed through the city hit something 44 times,
  now never; it leaves the middle of its lane by 2 to 3 m at most, and reaches 165 km/h.
- *An AI car that is jammed:*

  | Who | What they do |
  |---|---|
  | All | After 1.8 to 2.5 s in front of something they back out, farther each time, and drive round it. That takes 11 to 13 s |
  | Police | If that fails: a car that nobody sees is put back on the road; else the crew goes on on foot. With two flat tyres they get out, too |
  | Cars of a story | Put back on the road unseen, or before the eyes of the player after 25 s, so no mission is lost |
  | Traffic | Disappears if nobody sees it; else the driver gets out and leaves the car there |

  They wait patiently for people, for the car of the player and 12 s for other cars with a driver.
- *Recovery repairs nothing any more.* A lost wheel stays lost, and so does the rest of the damage. A car on three wheels can still drive away. The player is not
  asked to press G when the car has no driven wheel left.
- *Wheels press on what they stand on.* A van feels the car on its roof (within 5 % of its weight), and both come to rest within 4 seconds. A flat thing on the road
  lifts the wheel that rolls over it. Somebody who lies on the road is felt, and moved, by the car that drives over them.
- *People fit in their seats* (V-13). Shoes stand on the cabin floor, hands hold the steering wheel, and no head comes through a roof, from 1.55 to 1.98 m and in every
  model. The seats of the sports car and the muscle car are lower and lean back, and the view from the seat is inside the car now.
- *Cost:* the frame rate is measured at the end of the phase. Fitting somebody to a seat takes 4 µs per picture; drivers farther away than 30 m are animated only in every
  fourth one, which saves more than that.
- *Not done:* in a very tight hairpin (3 m radius, near (−223, 412)) police cars still swing wide. Somebody who lies on the road is pushed but not hurt again. A wedge of ground
  on one lane (K-16) and the hands of motorbike riders (V-14) are open.
- *To look at:* `weather rain 0` and `time 08:00` for traffic in the rain. `spawncar vireo enter`, then `viewcar left 3.2 0.9` for the seat. `spawncar courier`, then a second car on its
  roof for the weight.

**K-12 · Roadblocks** · **done** (own commit)
- The police cars of a roadblock were set up inside each other and flew 2.5 to 5 m into the air. They now stand side by side across the road. The
  fault is older than this phase; a browser test that failed now and then led to it.

### Acceptance criteria

- REG tests for V-04, V-05, V-07 to V-13 and R-07 pass.
- The handling suite passes with extended targets (surface, roll per class).
- The owner has driven all 13 road vehicles in dry and wet conditions. **This hand test is a gate:** without approval the
  tuning is changed or taken back.
- All driving missions, races and police pursuits pass; the street scenario rises by at most 0.3 ms.

### Result of Phase 3

Tasks P3-01 to P3-08 are built, and the owner has passed all hand tests (driving, crashes, and everything after them). On the way five more
faults were found and fixed (K-11 to K-15). All tests pass, 1,582 unit and physics tests and 86 browser tests. The suspension from before and its console
command are removed. **Phase 3 is completed (2026-12-27).**

*Frame time.* Radeon 780M, Medium, 1080p, `main` and this phase in turns. Main thread per frame in ms, at the same speed of the machine
(see below), with the standard error of the difference:

| Scenario | Runs each | `main` | Phase 3 | Difference | Draws `main` | Draws Phase 3 |
|---|---|---|---|---|---|---|
| PT-1 `street` | 9 | 11.4 | 11.3 | 0.0 ± 0.2 | 176 | 180 |
| PT-2 `traffic` | 4 | 12.9 | 12.9 | 0.0 ± 0.9 | 205 | 174 |
| PT-3 `combat` | 4 | 5.9 | 5.9 | 0.0 ± 0.1 | 56 | 56 |
| PT-4 `police` | 5 | 16.0 | 15.7 | − 0.3 ± 0.2 | 276 | 283 |
| PT-5 `flythrough` | 5 | 9.0 | 9.0 | 0.0 ± 0.5 | 145 | 144 |
| PT-6 `crash` | 7 | 12.9 | 13.5 | + 0.6 ± 0.2 | 263 | 275 |
| PT-7 `panic` | 4 | 12.6 | 12.6 | + 0.1 ± 0.2 | 189 | 193 |

- *Limits:* `street` does not rise (0.3 ms allowed), `panic` stays below 16 ms, and at most 113 bodies are awake in `crash` (150 allowed).
- *The same speed of the machine:* a program that does not belong to the game kept four processor cores busy all evening, at times up to ten, and the
  laptop changes its clock as well. One and the same build took between 8.9 and 13.2 ms in the street. So every run was scaled by the systems that this phase did not
  touch (city, people's animation, map, sound), and the work per physics step was counted for 80 pictures a second. Without that, the averages of the new build are
  higher in some rows (street 12.0 against 11.6, crash 14.6 against 13.7) and lower in others (traffic 13.2 against 13.8).
- *What the new things cost in the street:* wheels that know their ground 0.07 ms, traffic that knows its bends 0.04, tyre marks and spray 0.03.
- *Where the time goes in a pile-up:* 0.4 for drawing (dents, and parts that lie on the road), the rest in small pieces for physics, tyre marks, sparks and
  people near cars. For the last one, people who were already tumbling were compared with every car again; that is gone now.
- *Long frames, with vsync:* above 50 ms were 5 in two runs of `crash` (`main`: 8), 2 in one run of `police` (2), none in one flythrough (none) and
  1 in two runs of `street` (6). Without vsync, `crash` and `police` have more of them than `main` when several cars crash at the same moment.
- No shader was compiled while playing, and there was no error, in any run.

*Missions in the real build.* The script of Phase 2 played all ten, with pedestrians and police: ten of ten passed, no console error, no fault.

| Missions | Result |
|---|---|
| 2 to 8 and 10 | Passed without a retry |
| 1 and 9 | Passed with one retry each: the script was arrested on the last drive, and its car was destroyed on the bridge. Both happened in Phase 2 as well |

*Open, none of it stops the phase:* K-16 (a wedge of ground on one lane), V-14 (the hands of motorbike riders), police cars that swing wide in one very tight hairpin, and
people who lie on the road and are run over are moved but not hurt again. Vibration still has to be tried with a real controller.

## 6 Phase 4: Physical world

| Field | |
|---|---|
| Objective | Things in the city can be moved and broken, with consequences that last for a while |
| Existing problems | W-01 to W-03, W-05, W-06, W-09, K-09, N-10, N-11, F-04, part of M-04 |
| Proposed solution | Props as data with stages of damage; blasts, bullets and fire act on them; broken things change the world; repair after some hours |
| Affected systems | Props, explosions, gunfire, traffic signals, street light, rain, saves, city generator |
| Relevant files | `src/world/props/prop-library.ts`, `src/world/props/prop-manager.ts`, `src/world/gen/props.ts`, `src/world/gen/nav.ts`, `src/combat/explosions.ts`, `src/combat/gunfire.ts`, `src/rendering/environment/light-map.ts`, `src/rendering/environment/rain.ts`, `src/ai/traffic/signals.ts`, `src/ai/density.ts`, `src/save/save-game.ts` |
| Dependencies | P1-07, P1-02, P3-01 |
| Implementation tasks | P4-01 to P4-09, below |
| Complexity | Medium |
| Priority | Medium |
| Risks | Many small rules; number of awake bodies; changes in the generator can move stashes and mission places, on which old saves rely |
| Expected outcome | A street shows what happened in it |

| Task | What is done | Findings | Complexity | Priority | Done when |
|---|---|---|---|---|---|
| **P4-01 Props with stages** | One definition per type: mass, material, break speed, stages, parts, effects; validated like the other content | W-02 | Medium | High | The present twelve types run through the new data without a visible change |
| **P4-02 Forces on objects** | Blasts, bullets and fire use the impact record for props, debris and bodies on the ground | W-01 | Medium | High | A car that explodes moves everything loose within 5 m outwards |
| **P4-03 Consequences** | Hydrant jet with puddle, dark lamp (its part of the light map is recomputed), dead traffic light with a four-way stop, broken glass | W-02 | Medium | Medium | Ten minutes of traffic at a dead signal without a jam or crash |
| **P4-04 More kinds, better places** | About 25 types: cones, crates, barriers, café tables, parking meters, mailboxes, bus shelters, fences and others; furniture near the kerb, not in the walking line; benches to sit on | W-02, W-03 | Medium | Medium | Still one draw for all props; no furniture on walking lines |
| **P4-05 Damage that lasts** | Debris stays until it is out of view and over budget; repair after some game hours; state saved; gaps in the save closed (heat, current car) | W-02, M-04 | Medium | Medium | Save and load give the same street; a fixture of the present format still loads |
| **P4-06 Shelter from rain** | A height mask of what is above; no rain or wet ground under bridges, awnings and in the tunnel | W-06 | Low | Low | Dry ground in the tunnel in a storm |
| **P4-07 Missing bodies and walkways** | Colliders for pitched and sawtooth roofs, helicopter and cameras as targets, walkways on both bridges, paths in the middle of every sidewalk, roads that lean with the hill | K-09, F-04, N-10, N-11, W-09 | Medium | Low | People walk over the bridges; positions of stashes are unchanged or migrated |
| **P4-08 Weather and hour matter** | Density, routes, walking speed, umbrellas, shelter, wipers, slower traffic, lit windows by hour, trees that shake when hit | W-05 | Medium | Medium | A storm halves the number of people in the open and slows traffic |
| **P4-09 Water in motion** (optional) | One wave function for picture, boats, swimmers and wakes | – | Medium | Low | Boats rock in a storm; the boat mission is still winnable |

### Acceptance criteria

- REG tests for W-01 to W-03, W-05, W-06, W-09, K-09, F-04, N-10 and N-11 pass.
- At least ten types have two or more stages. Never more than about 60 loose objects, and in the crash scenario at most
  150 awake bodies.
- All missions pass in the changed city. Old saves load, and found stashes stay found.
- The street scenario rises by at most 0.2 ms.

## 7 Phase 5: Connected events

| Field | |
|---|---|
| Objective | Crashes, injuries, fights and fires have a sequel in which people, traffic and services take part |
| Existing problems | N-07, N-08, F-01 to F-03, F-05, rest of N-02, part of M-04 |
| Proposed solution | Incidents as shared facts; tasks for civilians, drivers, police and ambulance; causes that can be followed |
| Affected systems | Traffic, crowd, police, fighters, missions, statistics |
| Relevant files | `src/ai/traffic/traffic-sim.ts`, `src/ai/traffic/traffic-manager.ts`, `src/ai/pedestrians/crowd.ts`, `src/ai/combat/enemy-manager.ts`, `src/ai/combat/enemy.ts`, `src/police/police-manager.ts`, `src/police/witnesses.ts`, `src/police/lane-router.ts`, `src/game/scenes/police-setup.ts`, `src/game/scenes/population-setup.ts`, `src/missions/mission-stage.ts` |
| Dependencies | P1-02, P1-04, P2-01, P2-02, P2-08, P2-09, P3-03 |
| Implementation tasks | P5-01 to P5-09, below |
| Complexity | **High** |
| Priority | **High** |
| Risks | Blocked streets and endless tasks; two systems that move one person; police balance; missions disturbed by helpers |
| Expected outcome | The example in the vision plays out without a script |

| Task | What is done | Findings | Complexity | Priority | Done when |
|---|---|---|---|---|---|
| **P5-01 Incidents** | `IncidentManager`: groups impacts, bodies, fires and blocked lanes; severity, needs, states with time limits; view in the overlay | N-08 | Medium | High | A crash of three cars is one incident and ends within five minutes in every case |
| **P5-02 Civilians at an incident** | Ring of onlookers with places, filming, calling, first help, spreading fear | N-02, N-08 | Medium | High | Onlookers keep out of lanes and fire; calls can be seen and interrupted |
| **P5-03 Drivers at an incident** | Get out, look, argue or flee, get in again; traffic passes a wreck through the oncoming lane | N-07, N-08 | High | High | A blocked lane flows again within 30 s; ten minutes headless without a collision |
| **P5-04 Ambulance** | The `medic` vehicle with a crew finds the way with `LaneRouter`, treats the injured, leaves | N-08 | High | Medium | Arrives within 90 s on a free route; gives up in an orderly way otherwise |
| **P5-05 Who did it** | Cause chain in the impact record for crimes and statistics; people killed by cars are counted | F-03, M-04 | Low | High | No blame for a stranger's accident; blame for pushing one car into another |
| **P5-06 Fighters see everyone** | Targets by hostility instead of "the player"; fighters and officers dodge cars | F-02 | High | Medium | Police and gang fight each other; cost at most 0.2 ms for eight fighters |
| **P5-07 The same officers** | Crews move between seat and street and back | F-01 | Medium | Medium | The same faces before and after getting out |
| **P5-08 Missions use the same events** | `MissionStage` reads impacts and incidents; helpers and onlookers stay out of mission scenes | K-01, M-01 | Medium | High | All missions pass, headless and in the real build |
| **P5-09 Bullets through thin things** | Penetration by material for glass, wood and sheet metal | F-05 | Medium | Low | Cover behind a wooden fence protects less than a wall |

### Acceptance criteria

- REG tests for N-02, N-07, N-08, F-01 to F-03 and F-05 pass.
- A thirty-minute automatic run through the city ends without blocked streets, orphaned people or growing lists.
- All missions, jobs, races and police scenes pass; the police scenario is not slower than after Phase 4 by more than
  0.5 ms.
- The owner has caused three accidents and watched what happens.

## 8 Phase 6: Sound

| Field | |
|---|---|
| Objective | Every physical event is heard as what it is, and people have voices |
| Existing problems | A-01 to A-05 |
| Proposed solution | A table from material pair and energy to layered sounds; loops for scraping and tyres; short voice lines; checks for silent events |
| Affected systems | Sound library, voices, audio set-up, speech pipeline |
| Relevant files | `src/audio/sound-library.ts`, `src/audio/synth/impact-sounds.ts`, `src/audio/synth/loop-sounds.ts`, `src/audio/voices/voice-pool.ts`, `src/game/audio/vehicle-sounds.ts`, `src/game/scenes/audio-setup.ts`, `src/content/audio.ts`, `src/content/voice-cast.ts`, `scripts/voices.mjs` |
| Dependencies | P1-02, P3-01; P2-02 for the voices |
| Implementation tasks | P6-01 to P6-08, below |
| Complexity | Medium |
| Priority | Medium; P6-01 and P6-03 High and movable to an earlier phase |
| Risks | Noise clutter, repetition, more start time and memory |
| Expected outcome | A crash can be understood with closed eyes |

| Task | What is done | Findings | Complexity | Priority | Done when |
|---|---|---|---|---|---|
| **P6-01 Impact sounds** | New recipes for wood, plastic, sheet metal and earth; layers thud, body, detail, tail; volume over the whole range of speeds | A-01 | Medium | High | Each pair of materials differs measurably in its spectrum; volume grows up to 120 km/h |
| **P6-02 Scraping and rolling** | Loops driven by sliding speed and force; rolling wheels and debris | A-01 | Medium | Medium | Sound starts and ends with the contact |
| **P6-03 Voices** | About 400 short lines from six to eight speakers through `npm run voices`: fright, pain, anger, calls, orders; cool-down per person and street | A-02 | Medium | High | No line twice within 30 s near the player; at most 2 MB more download |
| **P6-04 Tyres and road** | Loops for asphalt, wet, grass and gravel, metal deck | A-03 | Medium | Medium | Surface changes are audible within 0.2 s |
| **P6-05 No silent events** | Glass, falling props, bouncing parts, falling bodies, brakes, suspension; events without listeners used or removed | A-04 | Medium | High | Every entry in the list of A-04 has a sound |
| **P6-06 Space** | Doppler for all engine voices, varied horns, several fires, vehicles that block sound | A-05 | Low | Low | A car that passes at 80 km/h changes its pitch |
| **P6-07 Ambience from the street** | Murmur from the number and mood of people near by, birds that fall silent after shots | – | Low | Low | An empty street sounds empty |
| **P6-08 Synchronisation test** | Measures the delay from event to sound start | – | Low | Medium | At most two frames plus the travel time of sound |

### Acceptance criteria

- REG tests for A-01 to A-05 pass; at most 32 voices; audio below 0.5 ms on the main thread.
- Start time grows by at most 0.5 s.
- The owner recognises the material in at least 16 of 20 test sounds.

## 9 Phase 7: Performance and scale

| Field | |
|---|---|
| Objective | Smooth on the reference machine in every scene, usable on weaker ones, and proven over long sessions |
| Existing problems | R-05, R-06, R-08, R-09, M-03, Q-03, S-04 |
| Proposed solution | Fewer draws, shared bodies, adaptive quality, tests on real graphics hardware and in other browsers |
| Affected systems | Rendering, characters, quality settings, tests, large classes |
| Relevant files | `src/rendering/game-renderer.ts`, `src/rendering/quality.ts`, `src/rendering/shadow-depth.ts`, `src/characters/rig/character-mesh.ts`, `src/vehicles/body/vehicle-view.ts`, `src/game/bench.ts`, `scripts/bench.mjs`, `playwright.config.ts` |
| Dependencies | P1-14; best after the content of the other phases exists |
| Implementation tasks | P7-01 to P7-09, below |
| Complexity | Medium |
| Priority | Medium; P7-01 becomes **High** as soon as a phase misses its frame time |
| Risks | Visible loss of variety; visible changes of quality; test machine needed |
| Expected outcome | 10 ms on the main thread at street level with everything switched on |

| Task | What is done | Findings | Complexity | Priority | Done when |
|---|---|---|---|---|---|
| **P7-01 Fewer draws** | One draw for a distant car, merged pieces of chunks, distant people in groups | R-05 | High | High | 25 % fewer draws in the street scenario without a visible difference |
| **P7-02 Adaptive quality** | Slow controller for people, shadow range and resolution; off in benchmarks | R-06 | Medium | Medium | With the processor slowed to half, the frame rate stays above 45 |
| **P7-03 Shared bodies** | Pool of 12 to 16 shapes with colours and proportions as attributes | R-08 | High | Medium | A new person costs below 0.5 ms; no two alike in one street |
| **P7-04 Small costs and leftovers** | R-09, version number, unused event and pool | R-09 | Low | Low | List closed |
| **P7-05 Split the large files** | What rule 7 has left over | M-03 | Medium | Medium | No file above 1,000 lines without a stated reason; checked by lint |
| **P7-06 Physics worker** (optional) | Trial with one scene and a decision | – | High | Low | A number for gain and delay |
| **P7-07 WebGPU** (optional) | Test scene with 100 animated people in both renderers | – | Medium | Low | A number and a decision |
| **P7-08 Long runs and real graphics** | One hour of automatic play with memory samples; browser tests on a real graphics chip; then a trial with more people and cars | Q-03, S-04 | Medium | Medium | Memory grows by less than 50 MB after the first ten minutes |
| **P7-09 Other browsers** | Browser tests in Firefox, a manual run in Safari; differences fixed or documented | Q-03 | Medium | Medium | A table of supported browsers in the README |

### Acceptance criteria

- Reference laptop, less than 30 % foreign load, Medium: street at most 10 ms on the main thread, police at most 12 ms,
  p95 at most 20 ms.
- One hour of automatic play without an error and without growing memory.
- Browser tests pass on a real graphics chip and in Firefox.

## 10 Risks and a smaller version

### Risks of the whole plan

| Risk | Sign | Answer |
|---|---|---|
| The frame time does not suffice | A phase ends above 10.7 ms at street level | P7-01 is brought forward; fewer people before simpler behaviour |
| Missions become too hard or too easy | Drive test or hand test fails | Values per mission (`frailty`, time limits) before changes to the physics |
| The city overreacts | People flee at every bump | Weights and cool-down as data, tuned in P2-02 with the owner |
| A large file breaks while it is split | Tests of the area fail | Split only what a task needs, tests first |
| Long work without a visible gain | – | Every phase ends with something the player sees: cars that drive through bins (1), a street that reacts (2), cars with weight (3) |
| Measurements mislead | Differences below 5 % on a laptop with background load | Alternating runs, a second machine if possible |

### If less time is available

This selection still closes every Critical and High finding, except for two parts: no ambulance comes (N-08), and scraping
stays silent (A-01). Everything else can follow later without rework.

| Phase | Keep | Postpone |
|---|---|---|
| 1 | All of it | – |
| 2 | P2-01 to P2-05, P2-07, half of the clips in P2-09, P2-10 | P2-06, P2-08, P2-11 |
| 3 | P3-01, P3-02, P3-06, P3-07 | P3-03, P3-04, P3-05, P3-08 |
| 4 | P4-01, P4-02 | P4-03 to P4-09 |
| 5 | P5-01 to P5-03, P5-05, P5-08 | P5-04, P5-06, P5-07, P5-09 |
| 6 | P6-01, P6-03, P6-05 | P6-02, P6-04, P6-06 to P6-08 |
| 7 | P7-01, P7-02 | The rest |

One dependency needs care in the small version: drivers who get out (P5-03) then react to light damage only, because zones
of damage (P3-03) and injuries (P2-08) are missing.

## 11 Decisions for the owner

| Decision | When | Recommendation |
|---|---|---|
| Start with Phase 1 as described? | Now | Yes |
| People (Phase 2) or vehicles (Phase 3) first? | End of Phase 1 | People |
| How fragile should cars be, and how much should a crash hurt the player? | P1-08, P3-05 | More forgiving than reality, with a setting. **Decided on 2026-12-26:** injuries milder than in real life, with a setting |
| How much body roll? | P3-02 | Decide by driving, class by class |
| Tone of the voices (language, how drastic)? | P6-03 | As in the present dialogue |
| Hand-made clips only, or converted motion data as well? | End of Phase 2 | Hand-made first, then compare |
| May the city layout change (walkways, moved furniture)? | P4-04, P4-07 | Yes, if old saves stay valid |
| Is there a second test machine without background load? | Phase 1 | Useful; results on the present laptop vary by a factor of 1.7 |

## 12 Not in this plan

New story missions, enterable interiors, new districts, multiplayer, phones and tablets, translation, and options for
accessibility beyond camera movement. None of these is excluded for later. They are left out because they add content to
a base that should be repaired first. `NEXT_GENERATION_GAME_VISION.md` explains the technical exclusions.
