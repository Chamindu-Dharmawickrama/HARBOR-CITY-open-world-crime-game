# Technology and architecture recommendations

State of the code: commit `68aca9c`, audited on 2026-12-23.

This document answers two questions: is the present technology good enough for the target in
`NEXT_GENERATION_GAME_VISION.md`, and what has to change in the architecture? IDs such as K-02 refer to
`BUGS_AND_TECHNICAL_DEBT.md`, P1-02 to a task in `MASTER_DEVELOPMENT_ROADMAP.md`, E51 to an experiment of the audit.

**Contents:** [1 Result](#1-result) · [2 Your questions](#2-your-questions) ·
[3 All candidates at a glance](#3-all-candidates-at-a-glance) · [4 Necessary changes](#4-necessary-changes) ·
[5 Technologies to keep and extend](#5-technologies-to-keep-and-extend) · [6 Where new parts belong](#6-where-new-parts-belong) ·
[7 Data shapes](#7-data-shapes) · [8 Sources](#8-sources)

## 1 Result

- **No library has to be replaced, and none has to be added.** Three.js with WebGL2, Rapier, the project's own entity
  system and Web Audio carry the target.
- **Eight changes in the architecture are necessary.** Five of them add a missing connection between systems, three make
  the base reliable and faster (section 4).
- **A rewrite is not justified.** The weaknesses lie between the systems. The systems themselves are tested, separated by
  enforced layers, and mostly strong.

## 2 Your questions

| Question | Answer | Basis |
|---|---|---|
| Is the rendering engine sufficient? | Yes. The limit is the number of separate animated objects, which every engine in the browser shares | 190 draws take 5.5 ms at street level; without people and traffic the main-thread time halves |
| Can the physics engine support the simulations? | Yes. It delivers everything that is missing today: force direction, contact points, impulses, joint limits and motors | Prototypes E51 and E52 |
| Is the animation architecture scalable? | Yes. 47 people cost 0.7 ms. It needs direction and transitions, not a new system | Benchmark; `Animator` is layered |
| Can the NPC architecture support smarter behaviour? | Partly. Fighters already have senses, memory and scored tactics. Civilians need the same, and `Crowd` must be split | `src/ai/combat`, `src/ai/pedestrians/crowd.ts` |
| Does the audio architecture need restructuring? | No. The engine is strong; events and content are missing | A-01 to A-04 |
| Is the game loop suitable? | Yes: fixed 60 Hz with interpolation. Three repairs: interpolate everything, isolate faults, let rules read the simulation | R-01 to R-03 |
| Do WebGL, WebGPU or other browser technologies offer an advantage? | WebGL2 is right today. WebGPU would mean rewriting all materials, and is reported to be slower for scenes like this one | Section 5, sources |

## 3 All candidates at a glance

| Candidate | Verdict | Where |
|---|---|---|
| Three.js and its ecosystem | **Keep.** Version 0.187 is one release behind; update once per phase, never in the middle of one | [REC-09](#rec-09-rendering-engine-stay-with-threejs-on-webgl2) |
| Babylon.js | **No.** Same browser limits; 109 files and all materials would have to be rewritten | [REC-09](#rec-09-rendering-engine-stay-with-threejs-on-webgl2) |
| WebGPU | **Not now.** One small test at the end of the plan decides | [REC-10](#rec-10-webgpu-wait-and-test-once) |
| Rapier | **Keep, use more of it** | [REC-11](#rec-11-physics-engine-stay-with-rapier-and-use-more-of-it) |
| Cannon-es | **No.** Last release in 2022, slower JavaScript solver, fewer features | [REC-11](#rec-11-physics-engine-stay-with-rapier-and-use-more-of-it) |
| Ammo.js | **No.** Last release in 2022, manual memory management, no gain over Rapier | [REC-11](#rec-11-physics-engine-stay-with-rapier-and-use-more-of-it) |
| Web Audio API | **Keep** | [REC-15](#rec-15-audio-keep-the-engine-feed-it-better) |
| Behaviour trees | **No.** State machine plus scored choice is already here and enough | [REC-04](#rec-04-senses-and-decisions-for-civilians) |
| Finite state machines | **Keep** for the body states (walking, fallen, seated), with scored choice on top | [REC-04](#rec-04-senses-and-decisions-for-civilians) |
| Navigation meshes | **No.** Sidewalk graph, lane graph and local planner cover the city | [REC-14](#rec-14-navigation-graphs-and-a-local-planner-no-navigation-mesh) |
| Event-driven architecture | **Extend.** The bus is fine; its messages need content, and incidents need memory | [REC-01](#rec-01-contacts-become-impacts), [REC-05](#rec-05-incidents-events-with-a-memory) |
| Procedural animation | **Keep and extend.** The strongest asset for new movement | [REC-13](#rec-13-animation-extend-the-synthesis) |
| Physics-based animation | **Only while falling and lying** | [REC-13](#rec-13-animation-extend-the-synthesis) |
| Object pooling and spatial partitioning | **Extend.** One shared index for people, vehicles and props; shared meshes for people | [REC-17](#rec-17-pooling-and-spatial-partitioning) |

## 4 Necessary changes

### REC-01 Contacts become impacts

| | |
|---|---|
| Current approach | `PhysicsWorld.step()` reports two handles and a force. Five listeners interpret them with five rules (K-01) |
| Recommended approach | A registry tells for every collider what it is (kind, ID, material, who set it in motion). A resolver merges the contacts of two bodies into one impact and, while they slide, one scrape. All other systems listen to these two events |
| Why | One cause, one evaluation. Closes K-01, V-01 to V-03, V-06, A-01, F-03, M-01 and makes W-01, A-04, N-02 and N-08 possible |
| Compatibility | High. The code sits in `src/physics`, below everything else. `vehicle:impact` stays as a derived event until the last listener has moved |
| Performance | Small: records only for pairs above a force threshold, reused objects. Estimate below 0.05 ms, 0.2 ms in a pile-up |
| Migration | Medium. One new module, registration where colliders are created, five listeners |
| Risks | Damage numbers change their meaning and must be calibrated in the same phase. Rapier reports tangent impulses as zero (E51), so sliding speed comes from the velocities of the bodies |
| Necessity | **Necessary** · P1-02 |

### REC-02 One authority for vehicles against people

| | |
|---|---|
| Current approach | `Crowd.vehicleHits()` for civilians, `VehicleImpacts` for everyone else, and Rapier for slow contacts, with kinematic capsules of infinite mass (K-03 to K-07) |
| Recommended approach | One system in `src/combat` handles every person. Capsules and vehicles no longer meet in the solver; the person is moved out of the car, and the car gets the impulse of a 75 kg body. Getting up asks the ground and the free space first |
| Why | Removes three of the most visible errors: pushed cars, stopped cars, people inside cars and under roads |
| Compatibility | High. `Crowd` keeps its steering and gets the result as an event. The solver change was tested as a prototype: a crowd moved the car by 0.00 m (E41) |
| Performance | Neutral: one box test instead of two |
| Migration | Medium. `crowd.ts`, `vehicle-impacts.ts`, `npc-character.ts`, `player-character.ts`, collision groups |
| Risks | Rapier's default groups contain every membership, so both sides must be set. The player must still be able to stand on cars |
| Necessity | **Necessary** · P1-03 to P1-05 |

### REC-03 Surface and material registry

| | |
|---|---|
| Current approach | `SurfaceIndex` knows the ground for the terrain mesh and answers "grass" on suburban roads (W-04). Wheels, impacts and decals do not ask at all |
| Recommended approach | A table of surfaces and materials as data in `src/content`, and one question: "what does this wheel, foot or bullet touch?" Ground by position, everything else by collider |
| Why | Grip, tyre sound, footsteps, marks, dust, impact sound and bullet effects need the same answer |
| Compatibility | High. The old function stays for the mesh builder; a second one asks `inRoad()`, bridges, tunnel and roofs first |
| Performance | About 40 lookups per step for ten cars; repeated per wheel only every few steps |
| Migration | Low to medium. New table, one function, four callers |
| Risks | Wrong borders at kerbs; needs tests with known points in all three districts |
| Necessity | **Necessary** · P1-12, P3-01 |

### REC-04 Senses and decisions for civilians

| | |
|---|---|
| Current approach | A radius check starts flight or cowering (N-01). One class of 1,266 lines holds steering, population and reactions |
| Recommended approach | Stimuli with place, loudness, visibility and threat go to people within reach. Each person senses them with a delay, keeps a short memory, and picks the best action by score, weighted by traits from the appearance seed. The body keeps its simple state machine |
| Why | Reactions become individual, explainable and testable. New situations are new data, not new code |
| Compatibility | High. `noticeRate()`, `Awareness`, `scoreTactics()` and `motionStyleFor()` are the pattern. `Crowd` is split into population, steering and mind |
| Performance | Five decisions per person and second, at most 20 sight rays per step at 3 to 4 µs (E53): about 0.1 ms |
| Migration | Medium to high, step by step: the old panic rule stays until the new one passes the same tests |
| Risks | Overreaction and chaos. Weights, a cool-down per street and a log of decisions in the debug overlay are part of the task |
| Necessity | **Necessary** · P2-01, P2-02 |

**Why no behaviour trees?** They help when many designers combine long sequences. Here a person has about ten possible
actions, chosen by situation. A tree would add a library or an interpreter, an editor question and a second way of
thinking beside `scoreTactics()`. Long sequences such as "get out, look, argue, get in again" are short scripts inside
one action.

### REC-05 Incidents: events with a memory

| | |
|---|---|
| Current approach | Events are gone after the step in which they were sent. Nobody knows that a wreck, a body and a blocked lane belong together (N-08) |
| Recommended approach | An `IncidentManager` groups impacts, bodies, fires and blocked lanes into a small record with place, severity, needs and state. Civilians, drivers, police and ambulance take tasks from it |
| Why | Aftermath, help, onlookers and detours all need one shared fact |
| Compatibility | High. The bus stays. `Witnesses` reports into it, `LaneRouter` brings helpers |
| Performance | Rarely more than five incidents; negligible |
| Migration | Medium. New module in `src/ai`, responders in `src/police` |
| Risks | Tasks that never end. Every state has a time limit |
| Necessity | **Necessary** for Phase 5, not before · P5-01 |

### REC-06 Fault isolation

| | |
|---|---|
| Current approach | One exception in any system ends the game (R-03). A dead worker leaves holes (R-04). A lost graphics context leaves a white screen (R-10) |
| Recommended approach | Catch per system and per event handler, report once, switch a system off after repeated failures (`Scheduler.setEnabled()` exists), keep physics and player fatal but save first. Restart workers. Pause and rebuild after a lost context |
| Why | Every later phase adds systems. A mistake in one of them must not cost the player the game |
| Compatibility | High. `Scheduler`, `EventBus.flush()`, `WorkerPool`, `GameRenderer` |
| Performance | None worth noting |
| Migration | Low |
| Risks | Hidden errors. Tests and development builds must still stop at once |
| Necessity | **Necessary** · P1-10 |

### REC-07 One pose for rules, one for the picture

| | |
|---|---|
| Current approach | Bodies are interpolated, but wheels, ragdolls, loose parts and grenades are drawn at the raw 60 Hz pose (R-01). Combat rules read the drawn pose (R-02) |
| Recommended approach | Everything that moves keeps its previous and current value and is blended in the frame. Rules read the simulation only |
| Why | Smooth pictures at 90, 120 and 144 Hz and in slow motion; results that do not depend on the frame rate |
| Compatibility | High. `interpolatePose()` shows the pattern |
| Performance | About 0.05 ms |
| Migration | Low to medium: four drawing places, eight reading places |
| Risks | Hit zones of fast targets need a check |
| Necessity | **Necessary** · P1-09 |

### REC-08 Cheaper drawing

| | |
|---|---|
| Current approach | 190 to 300 draws per frame, two shadow cascades redrawn in every frame, 1,824 bones in the scene graph (R-05) |
| Recommended approach | First: bones outside the scene graph, computed only for a new pose; the far cascade redrawn every second or third frame; occlusion culling every second frame. Later: one draw for a distant car, shared meshes for distant people |
| Why | Half of the main thread is drawing. Every planned feature needs that time |
| Compatibility | Good. `skipUnchangedBones()` and the far meshes exist. Three.js clears both cascades together, so its `SunLightShadow` needs a small extension |
| Performance | Saves an estimated 1.2 to 1.6 ms, later another 0.5 to 1.5 ms |
| Migration | Medium |
| Risks | Whatever reads bone positions (weapons, hit zones, head lamps) must follow. Flicker of fast shadows in the far cascade |
| Necessity | **Necessary** · P1-14, P7-01 |

## 5 Technologies to keep and extend

### REC-09 Rendering engine: stay with Three.js on WebGL2

| | |
|---|---|
| Current approach | Three.js 0.187 with patched standard materials, own sky, fog, water and particles, postprocessing and n8ao |
| Recommended approach | Keep it. Update the library once per phase with a picture comparison |
| Why | The look is finished and consistent, and shader stalls are solved. The cost lies in the number of draws. Babylon.js would have the same cost, because the browser and the graphics driver set it |
| Compatibility | Full |
| Performance | Unchanged |
| Migration | None. For comparison, a change to Babylon.js would touch 109 files, nine patched materials, six own shaders, the post effects and the warm-up system |
| Risks | Updates can change light and shadow slightly |
| Necessity | **No change needed** |

### REC-10 WebGPU: wait and test once

| | |
|---|---|
| Current approach | `WebGLRenderer` |
| Recommended approach | Not now. At the end of the plan, one test scene with 100 animated people decides whether to look further |
| Why wait | 1. The Three.js manual says that `ShaderMaterial` and `onBeforeCompile()` do not work with `WebGPURenderer`. This project uses the first in 6 files and the second in 9, and changes the fog code of all materials. 2. postprocessing and n8ao do not support that renderer. 3. Public reports describe it as up to twice as slow per draw in scenes with many separate meshes, which is exactly the bottleneck here. 4. Support on Linux and Android was still incomplete in the source found |
| Compatibility | Low: every material would be rewritten in the node language of Three.js |
| Performance | Unknown for this game. Possible gains: compute shaders for skinning and particles |
| Migration | High |
| Risks | Months without visible progress, two render paths to maintain |
| Necessity | **Optional** · P7-07 |

### REC-11 Physics engine: stay with Rapier and use more of it

| | |
|---|---|
| Current approach | Rapier 0.21 in WebAssembly on the main thread, 0.7 to 1.2 ms per frame |
| Recommended approach | Keep it. Use contact direction and impulses, solver groups, limits and motors of ball joints |
| Why | Fast, deterministic in tests, current. The errors found come from how it is used, not from the engine |
| Compatibility | Full. 21 files use it directly |
| Performance | Eight moving ragdolls with limits cost 0.2 ms more (E52) |
| Migration | Low. One adapter for ball joints, because the JavaScript wrapper returns them without the methods its type definitions promise (E52) |
| Risks | The adapter uses an internal interface: keep the exact version pinned and test it |
| Necessity | Keeping: **no change**. Adapter: **necessary** for P2-07 |

The alternatives:

| Engine | State | Verdict |
|---|---|---|
| Cannon-es | 0.20, August 2022 | JavaScript solver without active development. From general knowledge, it lacks the character controller and the continuous collision detection that the game relies on |
| Ammo.js | 0.0.10, 2022 | Port of Bullet, manual memory, large interface, no advantage for this game |
| Jolt (`jolt-physics` 1.1) | Active | Technically strong with its own vehicle and ragdoll features. A change would touch 21 files, all tuned values and every physics test. Worth a look only if Rapier were abandoned |
| Havok for the web | Active | Closed source, interface made for Babylon.js |

### REC-12 Vehicle model: keep and extend

| | |
|---|---|
| Current approach | Own model: ray per wheel, combined-slip tyres, drivetrain, stability aids, tested per class |
| Recommended approach | Keep it. Feed grip per surface, soften the body, add zones of damage |
| Why | It is better than the vehicle controller that Rapier brings along and has measured targets. Realism is lost in the tuning (V-08) and in the missing surface (V-07) |
| Compatibility | Full |
| Performance | None worth noting |
| Migration | Low per step |
| Risks | The present handling was approved by the owner. Every step needs the handling tests and a hand test |
| Necessity | Grip: **necessary**. Body motion: **recommended** · P3-01, P3-02 |

Soft bodies are not an option for drivable cars: too expensive on one thread and unstable at speed. Dents remain moved
vertices, but on both detail levels and with correct normals.

### REC-13 Animation: extend the synthesis

| | |
|---|---|
| Current approach | Gaits computed from foot paths, 36 clips written by hand, layers in `Animator`, limp ragdoll |
| Recommended approach | Direction as a second blend axis; start, stop and turn clips from the same generator; about 15 new hand-made clips; limits and muscle tone while falling |
| Why | Closes C-02 to C-07 without download size or licences, and keeps the personal style |
| Compatibility | High. `synthesizeGait()`, `MotionStyle`, `Blend1D`, character lab |
| Performance | Below 0.1 ms for a full street |
| Migration | Medium |
| Risks | Sliding feet in blends. A test measures the slip of the standing foot |
| Necessity | Direction and ragdoll limits: **necessary**. Clips: **recommended**. Movement driven fully by physics: **not recommended** (cost, precision of control) · P2-05 to P2-09 |

If the hand-made clips become the bottleneck, freely licensed motion data can be converted to the 22-bone skeleton. That
adds 1 to 3 MB of download and changes the style. It is a decision for the owner after Phase 2.

### REC-14 Navigation: graphs and a local planner, no navigation mesh

| | |
|---|---|
| Current approach | `SidewalkNav` (7,618 nodes) for walking, `LaneRouter` for driving, `LocalPlanner` (small grid) for fighters |
| Recommended approach | Keep all three. Every sidewalk link gets the list of its furniture; parked cars and wrecks count as temporary obstacles; civilians use the local planner for detours |
| Why | The errors (N-03, W-03) come from missing knowledge about obstacles, not from the graph |
| Compatibility | High |
| Performance | Lists below 1 MB, computed once per city |
| Migration | Low to medium |
| Risks | Jams on narrow sidewalks |
| Necessity | **Necessary** · P2-03 |

A navigation mesh for the whole city would have to be computed in the workers, streamed and corrected for every moved
car. It pays off for interiors and open squares, which the game does not have in number.

### REC-15 Audio: keep the engine, feed it better

| | |
|---|---|
| Current approach | Web Audio with synthesis at start, 32 voices by importance, worklet for engines, HRTF, occlusion, reverb |
| Recommended approach | Keep it. A table from material pair and energy to layers, loops for scraping and tyres, short voice lines from the existing speech pipeline |
| Why | The weaknesses A-01 to A-04 are missing events and content |
| Compatibility | Full. `VoicePool`, `SoundBank`, `SpeechLibrary`, `npm run voices` |
| Performance | Below 0.1 ms; about 10 MB of memory; 1 to 2 MB of download |
| Migration | Low |
| Risks | Noise clutter, repeated lines |
| Necessity | **Necessary** for the target; no restructuring · P6-01 to P6-05 |

### REC-16 Game loop: keep, repair three points

| | |
|---|---|
| Current approach | One loop, fixed 60 Hz, at most five steps per frame, interpolation |
| Recommended approach | Keep it, with REC-06 and REC-07. No separate thread for physics for now |
| Why | Simple, reproducible, testable |
| Compatibility | Full |
| Performance | A physics worker could free 0.7 to 1.0 ms. But 23 files cast rays and expect the answer at once. Shared memory between threads also needs special headers from the web server |
| Migration | Loop: none. Worker: high |
| Risks | Worker: one step more delay, two sources of truth |
| Necessity | Loop: **no change**. Worker: **optional**, only after a trial · P7-06 |

### REC-17 Pooling and spatial partitioning

| | |
|---|---|
| Current approach | `SpatialHash2D` separately for pedestrians and traffic obstacles. Ring buffers for particles, decals, casings. Every person has an own mesh (R-08). `ObjectPool` in `src/core/pool.ts` is unused |
| Recommended approach | One shared index for all people, vehicles and loose props per step. A pool of 12 to 16 body shapes with colours and proportions as attributes |
| Why | Senses, avoidance, traffic and dodging ask the same question: who is near? Shared meshes make people cheap to create |
| Compatibility | High for the index, medium for the bodies |
| Performance | Index neutral. Bodies: about 6 ms less per person created, less memory |
| Migration | Index low, bodies high |
| Risks | Visible twins on the street if the pool is too small |
| Necessity | Index: **necessary** for P2-01. Bodies: **recommended** · P7-03 |

### REC-18 State: clear ownership instead of a full entity system

| | |
|---|---|
| Current approach | The entity system holds transforms, body references and render objects. People, vehicles and units are objects in managers. Who controls them is spread over flags (`driven`, `pinned`, `held`, `aiDriven`, `owner`) |
| Recommended approach | Keep the managers. Introduce one field "controlled by" with a hand-over function for people and vehicles, as `TrafficManager.handOver()` already does for one case |
| Why | Phase 5 lets drivers get out, talk and get in again. That fails first where two systems move the same person |
| Compatibility | High |
| Performance | None |
| Migration | Low to medium, together with P2-01 and P5-03. Moving everything into the entity system would be a rewrite without a visible gain |
| Risks | Forgotten hand-overs; a check in development builds reports two controllers |
| Necessity | Field and hand-over: **necessary** before Phase 5 · P2-01, P5-03 |

### REC-19 Adaptive quality

| | |
|---|---|
| Current approach | Three presets chosen by hand, a restart for a change (R-06) |
| Recommended approach | A slow controller: if the main thread is the limit, fewer people and shorter shadows; if the graphics chip is the limit, lower resolution |
| Why | The target machines differ by a factor of three or more, and foreign load costs as much as all planned features together |
| Compatibility | High. `applyGraphics()` changes resolution and view distance live |
| Performance | Keeps the frame rate instead of raising it |
| Migration | Low |
| Risks | Visible pumping; off in benchmarks |
| Necessity | **Recommended** · P7-02 |

### REC-20 Assets: keep generating them

| | |
|---|---|
| Current approach | Geometry, materials and sounds are generated, speech is rendered offline |
| Recommended approach | Keep it. New props, clips and sounds follow the same way |
| Why | No licences, 6 MB of assets, one consistent look |
| Compatibility | Full |
| Performance | Start time grows with content: 7 to 16 s today. New sounds and clips may add 0.5 s at most |
| Migration | None |
| Risks | Work by hand limits the amount of content |
| Necessity | **No change needed** |

## 6 Where new parts belong

The import rules stay as they are. Every new part has a natural place, and only one existing file moves.

```mermaid
flowchart TB
  subgraph physics
    R[Body registry] --> X[Impact resolver]
    J[Ball joint adapter]
  end
  subgraph world
    SU[Surface lookup]
    PR[PropManager: breakaway, stages]
  end
  subgraph vehicles
    VD[VehicleDamage: zones]
    GR[Grip per wheel]
  end
  subgraph combat
    VS[Vehicle strikes: car against person]
  end
  subgraph ai
    ST[Stimuli and senses]
    MI[Civilian mind]
    IN[IncidentManager]
  end
  subgraph police
    AM[Ambulance, crews]
  end
  X --> PR & VD & VS
  SU --> GR
  VS --> ST
  X --> IN
  ST --> MI
  IN --> MI & AM
```

| New part | Folder | Note |
|---|---|---|
| Body registry, impact resolver, joint adapter | `src/physics` | Knows kinds and materials as numbers only |
| Surface lookup | `src/world` | Data in `src/content` |
| Breakaway test | `src/vehicles` | May call `PropManager`, which lies below |
| Vehicle strikes | `src/combat` | Replaces `vehicle-impacts.ts` and the hit part of `crowd.ts` |
| Stimuli, senses, civilian mind | `src/ai` | `perception.ts` moves from `src/ai/combat` to a shared place |
| Incidents | `src/ai` | Plain data, testable without physics |
| Ambulance | `src/police` | `LaneRouter` and units live there |
| Impact sounds | `src/audio` (sounds), `src/content` (table), `src/game/audio` (link) | – |

## 7 Data shapes

A proposal for the four central records, to make the plan concrete. Nothing of this exists yet.

```ts
/** What a collider is. Registered where the collider is created. */
interface BodyInfo {
  kind: 'ground' | 'building' | 'vehicle' | 'person' | 'ragdoll' | 'prop' | 'debris';
  id: number;
  material: MaterialId;
  part: number; // hull, cabin, wheel, bone
  cause: number; // who set it in motion last: a person or vehicle, 0 = nobody
}

/** One crash of two bodies, however many steps and contacts it takes. */
interface Impact {
  a: BodyInfo;
  b: BodyInfo;
  point: Vec3; // strongest contact
  normal: Vec3; // from a to b
  approach: number; // closing speed along the normal, m/s
  slide: number; // speed across it, m/s
  impulse: number; // N·s: estimated at first contact, corrected when the bodies part
  dvA: number; // change of speed of a, m/s, estimated and corrected in the same way
  dvB: number;
}

/** Something people may notice. */
interface Stimulus {
  kind: 'shot' | 'explosion' | 'crash' | 'fire' | 'body' | 'fight' | 'horn' | 'weapon' | 'scream';
  point: Vec3;
  loudness: number; // metres at which it is just heard
  visibility: number; // metres at which it draws the eye
  threat: number; // 0..1
  source: number;
}

/** Something that happened and is not finished. */
interface Incident {
  kind: 'crash' | 'injured' | 'fire' | 'fight' | 'blockage';
  point: Vec3;
  lane: number; // blocked lane or -1
  severity: number;
  victims: number[];
  vehicles: number[];
  state: 'fresh' | 'reported' | 'attended' | 'fading';
  since: number;
}
```

## 8 Sources

Facts about this project come from the audit. Versions of public packages were read from the package registry on
2026-12-23. The statements about WebGPU are public reports, not own measurements:

- [Three.js manual: WebGPURenderer](https://threejs.org/manual/en/webgpurenderer.html): no `ShaderMaterial`,
  `RawShaderMaterial` or `onBeforeCompile()`; new post-processing system
- [Three.js forum: WebGPURenderer slower on scenes with many meshes](https://discourse.threejs.org/t/webgpurenderer-2x-slower-cpu-and-5-10x-slower-first-frame-than-webglrenderer-on-many-mesh-scenes-r183-same-on-both-backends/91904)
  and [an earlier thread](https://discourse.threejs.org/t/why-webgpurenderer-performance-significantly-lower-than-webglrenderer/77629)
- [web.dev: WebGPU in the major browsers](https://web.dev/blog/webgpu-supported-major-browsers) (late 2025): Chrome, Edge,
  Firefox and Safari on Windows and macOS; Linux and Android partly
