# Next-generation game vision

State of the code: commit `68aca9c`, audited on 2026-12-23.

This document describes the game that Harbor City should become, and for every improvement whether it can run in a
browser and what it costs. The order of the work is in `MASTER_DEVELOPMENT_ROADMAP.md`; the reasons for keeping the
present technology are in `TECHNOLOGY_AND_ARCHITECTURE_RECOMMENDATIONS.md`. IDs such as K-02 refer to
`BUGS_AND_TECHNICAL_DEBT.md`, IDs such as P2-01 to tasks in the roadmap.

**Contents:** [1 The target](#1-the-target) · [2 How to read the tables](#2-how-to-read-the-tables) ·
[3 A: Human behaviour](#3-a-human-behaviour) · [4 B: Vehicles](#4-b-vehicles) · [5 C: Environment](#5-c-environment) ·
[6 D: A world that reacts](#6-d-a-world-that-reacts) · [7 E: Sound](#7-e-sound) ·
[8 F: Realism and immersion](#8-f-realism-and-immersion) · [9 What we leave out](#9-what-we-leave-out) ·
[10 Can we afford it?](#10-can-we-afford-it) · [11 How we know we are there](#11-how-we-know-we-are-there)

## 1 The target

One minute in the finished game: you take a wet bend too fast. The sedan leans, the tyres hiss instead of squealing, the
tail steps out. The bumper catches a litter bin, which flies off with a hollow bang, and the car goes on with a dented
corner. Then it hits an oncoming taxi. Both cars crumple where they touched and slide apart, one with a flat front wheel.
A woman on the sidewalk jumps back, a man raises his phone, someone behind the corner looks up because of the noise but
sees nothing. The taxi driver climbs out, holding an arm, and shouts. Traffic slows down, then steers round the wrecks.
A minute later an ambulance arrives, and somebody has called the police if anyone saw you leave.

Most parts of this scene exist already: the crash, the people, the witnesses, the traffic, the ambulance model. What is
missing is what connects them.

**Five principles**

1. **Weight.** Everything that moves has mass, takes a moment to start and to stop, and pushes back when hit.
2. **Consequence.** Events leave traces and have a sequel: marks, wrecks, injuries, calls, repairs.
3. **Honest senses.** Everyone reacts to what they could see or hear, and only to that.
4. **Individuals.** People differ, and each of them stays the same person.
5. **One truth.** A physical event is evaluated once. Damage, sound, picture and people all use the same result.

**What this does not mean.** The look stays that of a generated city, without scanned textures or motion capture. The
gain lies in behaviour and physics, where a browser game can come close to large productions, and not in asset volume,
where it cannot.

## 2 How to read the tables

- **Today** is confirmed by the audit.
- **In the browser?** *Yes*: possible with the present architecture. *Limited*: possible within the stated limits.
  *No*: see section 9.
- **Cost** is time on the main thread per frame at street level on the Medium reference machine (Radeon 780M), where a
  frame now takes 10.7 ms of it. Costs are **estimates** unless marked *measured*. They are based on measured values:
  0.5 ms for the behaviour of 47 pedestrians, 0.7 ms for their animation, about 29 µs per draw call, 3 to 4 µs per
  line-of-sight ray. **S**, **M**, **L** stand for small, medium and large development work.

## 3 A: Human behaviour

| Improvement | Today | Approach | In the browser? | Cost | Task |
|---|---|---|---|---|---|
| More natural walking and running | Six synthesised forward gaits with personal style; good (measured without shaking) | Keep `synthesizeGait()`. Add side, back and diagonal gaits, a limp, and feet that tilt with the ground | Yes. The gaits are computed at start, no download | Under 0.05 ms · M | P2-05, P2-06, P2-08 |
| Better transitions and blending | Speed blend and crossfades; no start, stop or turn (C-04) | Start, stop, turn-on-the-spot and landing clips chosen by the change of velocity; blend by direction and speed in `Animator` | Yes | Under 0.05 ms · M | P2-05, P2-06 |
| Advanced pedestrian AI | Eight states, one dice roll for variety (N-01) | Three layers: senses → short memory and traits → scored choice, as `scoreTactics()` already does for fighters | Yes. 48 people × 5 decisions per second = 4 per frame | 0.1 ms · L | P2-01, P2-02 |
| Reactions that fit the situation | Shots and explosions only (N-02) | Stimuli with place, loudness and visibility: crash, fire, body, fight, horn, drawn gun, scream, running person | Yes. At most 20 sight rays per step | 0.1 ms · M | P2-01, P5-02 |
| Awareness of nearby vehicles | Jump aside at the last second, partly into walls (N-03) | Vehicles in the neighbour query: look, wait at a driveway, step back, hurry; one ray to choose the free side | Yes | 0.05 ms · M | P2-03 |
| Believable collisions and accidents | Limp body, gets up under the road or in a car (K-04, C-02) | Joint limits and muscle tone, getting up on real ground, stumbling after a light touch, injuries with a limp or crawling | Limited to 8 ragdolls at once; others fall by animation | 0.2 ms while 8 bodies move (*measured* in a prototype) · M | P1-05, P2-07, P2-08 |
| Panic, fleeing, hiding, seeking help | Everyone runs at the same moment, half of the victims towards the attacker (N-04) | Flight goals by first direction, distance and cover: round the corner, behind a car (`CoverIndex`), through a shop door. Fear spreads by screams, others call for help | Yes. Path searches are queued, two per step at most | 0.05 ms, short peaks · M | P2-04, P5-02 |
| People dealing with people | Pairs walk side by side, silently | Greeting, chatting, arguing after a bump, asking, helping someone up, a ring of onlookers round an incident | Yes | 0.05 ms, clips and voice lines · L | P2-09, P5-02, P5-03 |
| Believable idle behaviour | Weight shifts, three arm habits | Activity points generated from what is there: bench, shop window, bus stop, wall, railing. Sit, lean, phone, eat, wait | Yes | No CPU worth noting; about 15 clips · L | P2-09, P4-04 |
| Better navigation and avoidance | A line per sidewalk that ignores trees, lamps and cars (N-03, W-03) | Each sidewalk link knows its furniture; parked cars and wrecks become temporary obstacles; `LocalPlanner` for short detours | Yes. No navigation mesh needed | 0.05 ms, under 1 MB · M | P2-03 |
| Natural responses to the player | People notice shots, blows and being pushed | Noticing a drawn gun, tailing, bumping, honking or theft of a car nearby; a memory of the player for some minutes; warning before fleeing | Yes | Part of the senses · M | P2-01, P2-02 |

**Quality target.** Twenty people at a crash do at least four different things, and start between 0.2 and 1.5 seconds
after it. The same person reacts in the same way next time.

## 4 B: Vehicles

The core (`RaycastVehicle`, tyre model, drivetrain, assists) is strong and stays. Most improvements feed it with better
input or show what it already computes.

| Improvement | Today | Approach | In the browser? | Cost | Task |
|---|---|---|---|---|---|
| Acceleration and braking | Realistic values per model, held by tests | Show the forces: nose dives, tail squats; wheels spin or lock depending on the surface | Yes | None · S | P3-01, P3-02 |
| Steering and handling | Precise, the same on every surface (V-07) | Grip from tyre × surface × wetness; more difference between classes | Yes. `computeTireForces()` has the parameter | Under 0.05 ms · M | P3-01, P3-02 |
| Suspension | Ray springs with anti-roll bars, too stiff to see (V-08) | Lower roll centre, softer bars and dampers per class; interpolated wheels | Yes | None · M | P1-09, P3-02 |
| Contact between wheel and ground | One ray per wheel, which ignores what it hits | The ray reports material and body; the wheel presses on loose objects and bodies | Yes | Under 0.05 ms · M | P3-01, P3-08 |
| Tyre friction and grip | Combined slip model | Table per surface; marks, smoke and sound follow slip and surface | Yes | One draw for all marks, some fill rate · M | P3-01, P3-06, P6-04 |
| Weight transfer and stability | Computed, barely visible | Follows from the softer body; stability control stays an option per class | Yes | None · M | P3-02 |
| Rollovers | Good recovery; roof hits do nothing (V-03) | Roof contacts count, sliding on the roof with sparks and noise, hurt occupants | Yes | None · S | P1-08, P3-05, P3-06 |
| Collision response | Stops within one step, no rebound (V-02) | One impact per crash with both bodies and materials; a crush phase of 0.05 to 0.15 s; damage from the change of speed | Yes. Rapier delivers the data (*measured* in a prototype) | 0.05 ms · L | P1-02, P1-08 |
| Damage and deformation | One health value, dents near by only (V-04, V-05) | Zones that affect driving; dents in both detail levels with correct light; bumpers, bonnet, doors and wheels come loose | Limited: no soft bodies. About 1 MB per dented car, 12 at most | Under 1 ms once per crash · L | P3-03, P3-04 |
| Recovery | Player's car only; repairs wheels (V-11) | Keeps the damage; traffic and police use it too | Yes | None · S | P3-08 |
| Character per class | 13 models, similar body motion | Bus and van sway, sports car flat, pickup light at the rear, motorbike leans; each with measured targets | Yes | None · M | P3-02 |

**Quality target.** With the sound off, a player can tell from the movement alone whether they drive a bus, a pickup or a
sports car, and whether the road is wet.

## 5 C: Environment

| Improvement | Today | Approach | In the browser? | Cost | Task |
|---|---|---|---|---|---|
| Dynamic objects | Five types fall over, late (K-02) | Each prop type is data: mass, material, break speed, stages, effects. It comes loose before the hit | Yes. `BatchedMesh` draws all props in one call | 0.1 ms in a crash · M | P1-07, P4-01 |
| Movable, usable objects | None | Cones, crates, café chairs, barriers, bins with lids: pushed by feet, cars and blasts. Benches to sit on | Limited to about 60 loose objects at once | 0.1 ms · M | P4-04 |
| Collisions between objects | Props start at rest and make no sound (W-01) | Full momentum, friction and sound by material; blasts and bullets act on them | Yes | Part of the above · M | P4-02, P6-01 |
| Destruction where practical | None (W-02) | Stages instead of simulation: whole → damaged → broken with a few loose parts. Street furniture, fences, shop windows, booths. Buildings get marks only | Limited, see section 9 | Few MB of geometry · L | P4-01, P4-03 |
| Water and diving | Buoyancy, sinking, view under water: strong. Surface flat for physics | One wave function for picture, boats and swimmers; wakes; splashes by weight | Yes. Twelve samples per hull | Under 0.05 ms · M | P4-09 (optional) |
| The world reacts to vehicles and people | Trees sway in the wind only | Tree shakes when hit, puddles splash, birds take off, bushes bend | Yes, in the vertex shader | Little fill rate · S | P3-06, P4-08 |
| Terrain and surfaces | Five sound surfaces, wrong on roads (W-04) | One registry: material, grip, roughness, mark, sound, dust; also for roofs, bridges, tunnel | Yes | Under 0.05 ms · M | P1-12, P3-01 |
| Effects that follow events | Fire, smoke, explosions | Hydrant jet and puddle, dark lamp, dead traffic light (junction becomes a four-way stop), burnt spots, spreading fire | Yes; the lamp map is updated in one small area | None in normal play · M | P4-03 |

**Quality target.** After ten minutes of chaos a street looks like it. It is tidy again some game hours later.

## 6 D: A world that reacts

Today one event reaches all systems: a shot. It carries place, loudness and shooter, so police, enemies, traffic,
civilians and sound each do their part. The target is to give every important event the same treatment.

```mermaid
flowchart LR
  P[Physics contact] --> I[Impact: who, what, where, how hard]
  I --> D[Damage, props, glass]
  I --> S[Sound and effects]
  I --> T[Stimulus: seen or heard by whom?]
  T --> C[Civilians decide]
  T --> R[Traffic decides]
  I --> N[Incident: place, victims, blocked lane]
  C -- call --> N
  N --> M[Ambulance]
  N --> O[Police]
  N --> R
  N --> C
```

Your example, step by step:

| Step | Today | Target | Component | Task |
|---|---|---|---|---|
| 1. A vehicle hits another vehicle | Works, with coarse damage | Crush, rebound, scraping, loose parts | `RaycastVehicle`, `VehicleDamage` | P1-08, P3-04 |
| 2. An event is generated | `vehicle:impact`: one vehicle, a force, a point | One impact with both bodies, materials, speeds and the cause | New: impact pipeline in `src/physics` | P1-02 |
| 3. People notice by distance and sight | Nobody | Loudness and visibility against distance, walls, viewing direction, noise | New: stimulus bus; `noticeRate()` | P2-01 |
| 4. Individual responses | One dice roll, for shots only | Traits (nervous, curious, helpful, bold), memory, scored choice | `Crowd`, split into parts | P2-02 |
| 5. Some leave, some watch | – | Onlookers find free places in a ring at a safe distance; others pass by with a look | `Crowd`, `LocalPlanner` | P5-02 |
| 6. Someone calls or helps | Only for crimes, without a gesture | Phone clip, call, help for the injured, a driver who gets out | `Witnesses`, new `IncidentManager` | P5-01 to P5-04 |
| 7. Traffic deals with the obstacle | Stands still for good (N-07) | Slows down, warns, drives round the wreck, horn after a while | `TrafficSim`, `TrafficManager` | P5-03 |
| 8. Picture and sound fit | Metal sound by size | Glass, metal, plastic by material; hiss, horn stuck, alarm; voices | `src/game/scenes/audio-setup.ts` | P6-01, P6-03 |

**In the browser?** Yes. An incident is a small data record, and there are rarely more than five at a time. Estimated
cost: 0.1 to 0.2 ms, plus the people and vehicles who come to help, which count against the existing limits.

**An incident ends.** It is fresh, then reported, then attended, then cleared. Each state has a time limit, so that
nothing stays blocked for ever:

```mermaid
stateDiagram-v2
  [*] --> Fresh
  Fresh --> Reported: somebody calls
  Fresh --> Fading: nobody hurt, road free
  Reported --> Attended: help arrives
  Reported --> Fading: too far away or timeout
  Attended --> Fading: work done
  Fading --> [*]: out of view, wreck removed
```

The same chain serves other causes:

| Cause | Civilians | Traffic | Services | World |
|---|---|---|---|---|
| Person run over | Scream, help, accuse the driver | Stops, goes round | Ambulance; police if seen | – |
| Fight | Ring of onlookers, cheer or leave | Slows down | Police after a call | Things get knocked over |
| Drawn gun | Hands up, back away, flee | Avoids, reverses out | Police after a call | – |
| Burning car | Keep a distance, warn others | Keeps a distance | Police block the road | Fire spreads, burnt spot |
| Broken hydrant or traffic light | Walk round the water | Four-way stop | – | Jet, puddle, repair later |

## 7 E: Sound

The engine is ready: mixer, 32 voices by importance, HRTF near by, occlusion, reverb, a physical engine model. What is
missing are events and content.

| Improvement | Today | Approach | In the browser? | Cost | Task |
|---|---|---|---|---|---|
| Sounds that fit the situation | One rule per event, written by hand | Rules by body kind, material and energy | Yes | 0.05 ms · M | P6-01, P6-05 |
| Physically plausible crash sounds | Seven metal samples by size, full volume from 30 km/h (A-01) | Layers: thud (energy), body (material), detail (glass, plastic), tail (space); a loop for scraping, driven by sliding speed | Yes | 3 to 5 voices per crash · M | P6-01, P6-02 |
| Different materials | Metal, concrete, glass, flesh; chosen per event | Pairs of materials for all impacts; new: wood, plastic, sheet metal, earth | Yes, synthesised at start | About 5 MB of memory, 0.3 s of start time · M | P6-01 |
| Engine by speed and throttle | Exists and is good | Doppler for all vehicles, damaged-engine character, turbo and gear noise per class | Yes. `dopplerFromMotion()` exists | Under 0.05 ms · S | P6-06 |
| Tyres by surface and movement | One squeal, one road loop (A-03) | Loops for asphalt, wet, grass and gravel, metal deck; mix by slip and surface | Yes | 0.8 MB per loop · M | P6-04 |
| Spatial audio | HRTF within 12 m, rays against buildings | Same for the new sources; vehicles block sound too | Yes | A few rays · S | P6-06 |
| Ambience | By district, hour, weather, traffic density | From what is really there: number of people, mood of the crowd, cars, water, birds that fall silent after a shot | Yes | None · S | P6-07 |
| Variation | One to six variants per sound | Random layers, pitch and timing; never the same sample twice in a row; voices with a cool-down | Yes | None · S | P6-01, P6-03 |
| In step with animation and physics | Footsteps in phase with the gait; crashes on the event | Every sound starts from the physical or animation event, and a test measures the delay | Yes | None · S | P6-08 |
| Human voices | None outside dialogue (A-02) | Short lines from the existing speech pipeline: fright, pain, anger, calls, orders | Yes | 1 to 2 MB of download · M | P6-03 |

**Quality target.** With closed eyes, a player can tell what was hit, how hard, and roughly where.

## 8 F: Realism and immersion

| Area | Today | Next step | In the browser? | Cost | Task |
|---|---|---|---|---|---|
| Characters | Lofted bodies, clothes, hair; no faces, fists or fingers in motion (C-06) | First 15 clips. Then a jaw driven by the loudness of the voice, blinking, three hand shapes. Shared meshes | Yes; faces near by only | 0.05 ms · L | P2-09, P7-03 |
| Vehicles | Detailed near model with cabin, glass, lights | Dirt, scratches, number plates, wipers, loose panels | Yes, attributes and bones | Few MB · M | P3-04, P4-08 |
| Environment | 12 kinds of props, facades with rooms behind the glass | About 25 kinds, street clutter by district | Yes, all in one batch | Few MB · M | P4-04 |
| Light and shadow | Sun and moon, two shadow cascades, baked lamps | Lamps that can go out, one light flash for explosions, shadows that stay stable when redrawn less often | Yes. The number of lights must stay constant because it is part of every shader | GPU time not measured · M | P1-14, P4-03 |
| Camera | Smooth, never in a wall; calm in every crash (R-07) | Shake from impacts, roll in the bonnet view, slight push at speed; field of view and motion in the settings | Yes | None · S | P3-07 |
| Weather | Beautiful, without effect (W-05, V-07) | Grip, driving speed, umbrellas, shelter, wipers, dry ground under bridges | Yes | 0.1 ms, one texture lookup · M | P3-01, P4-06, P4-08 |
| Visual effects | Muzzle flash, sparks, blood, smoke, fire, splash | Tyre marks and smoke, dust by surface, spray on wet roads, scrape sparks, broken glass that stays | Yes, with a cap on overlapping particles | One draw, fill rate · M | P3-06 |
| Use of the world | Doors of shops, cars, cover, climbing | Benches, more kinds of cover, things to knock over; no enterable interiors in this plan | Limited | – · M | P4-04 |
| Feedback | HUD, sound | Controller vibration, damage visible on the car and in the way it drives, voices | Yes. Vibration depends on browser and pad | None · S | P3-03, P3-07, P6-03 |

## 9 What we leave out

| Idea | Why not | Instead |
|---|---|---|
| Soft-body vehicles | Several milliseconds per car on one thread, hard to keep stable at speed. Rapier has soft bodies, but not for drivable cars | Dented vertices, zones, loose panels |
| Walking driven fully by physics | Expensive, hard to control, less precise steering | Synthesised gait; physics only while falling |
| Collapsing buildings | Colliders, streaming and navigation are built on fixed buildings | Broken street furniture, windows, marks |
| Simulated water and gases | No compute shaders in WebGL2 | Wave function, particles |
| Enterable buildings everywhere | Content, streaming, navigation and lighting for thousands of rooms | Rooms behind the glass. Single interiors for missions can come later |
| Ray-traced light | Not available in browsers for this class of hardware | Present sky light, ambient occlusion, reflections on wet ground |
| Every citizen with a full daily life | Memory and content; players cannot see the difference | People with traits, and memory for those who are near |
| Motion capture and scanned models | Licences, download size, a different look | Synthesis. If hand-made clips become the bottleneck, freely licensed motion data can be converted to the 22-bone skeleton: a decision for the owner after Phase 2 |
| Multiplayer | Needs a server and a different simulation model | – |

## 10 Can we afford it?

Main thread at street level, Medium, Radeon 780M. Budget: 10 ms. The first row is measured, the others are planning
values.

| After | Change | Sum |
|---|---|---|
| Today | | 10.7 ms |
| Phase 1, stabilise | −1.2 to −1.6 (bones, shadows, culling), +0.1 | 9.4 ms |
| Phase 2, people | +0.5 | 9.9 ms |
| Phase 3, vehicles | +0.3 | 10.2 ms |
| Phase 4, physical world | +0.2 | 10.4 ms |
| Phase 5, events | +0.2 | 10.6 ms |
| Phase 6, sound | +0.1 | 10.7 ms |
| Phase 7, performance | −0.5 to −1.5 (fewer draws) | 9.7 ms |

Three conclusions:

1. **The target fits, but only just.** Without the savings in Phase 1 it does not fit.
2. **New behaviour is cheap, new objects on screen are not.** An additional pedestrian costs about 0.06 ms and a car about
   0.14 ms, mostly for drawing. The plan therefore makes 48 people interesting instead of showing 150.
3. **Every phase is measured.** If a phase ends above 10.7 ms, today's value, the draw merging of P7-01 is brought
   forward.

Scenes with police are more expensive (13.8 ms today) and need the adaptive quality of P7-02 on weaker machines.

Memory: new sounds, dents and props add an estimated 30 to 60 MB to a tab of 540 to 690 MB; the limit is 1.2 GB. Download:
1 to 2 MB of voices, fetched after the start.

## 11 How we know we are there

| Measure | Today | Target | Phase |
|---|---|---|---|
| Speed lost when a sedan hits a litter bin at 58 km/h | All of it | At most 10 % | 1 |
| Distance a crowd pushes a car left on the sidewalk | Up to 10 m | 0 m | 1 |
| Falls that end under the road or in a car | Every fall uphill | None | 1 |
| Speed at which one crash does its maximum damage | 43 km/h | Above 100 km/h | 1 |
| Main thread at street level | 10.7 ms | At most 9.5 ms after Phase 1, never above 10.7 ms, at most 10 ms at the end | 1–7 |
| People who notice a crash in plain view at 20 m | None | At least 80 % within 1.5 s | 2 |
| Different reactions among 20 onlookers | None | At least four | 2 |
| New pedestrians that appear in view | 14 % | Below 1 % | 2 |
| Body roll of a sedan | 1.1° per g | 3 to 4° per g; classes from 2 to 6° | 3 |
| Braking distance on wet asphalt and on grass | As on dry asphalt | About +35 % and +80 %, tuned by feel | 3 |
| Prop types that break in stages | None | At least ten | 4 |
| Time until traffic passes a wreck | Never | Below 30 s | 5 |
| Kinds of physical events without a sound (list in A-04) | 8 | None | 6 |
| Delay between impact and sound | Not measured | At most two frames plus the travel time of sound | 6 |
