# HARBOR CITY — Plan

Original-IP open-world third-person crime game for the browser. This document is the architecture, risk register,
milestone list with acceptance criteria, and the running list of known limitations. README.md holds setup, controls
and the current milestone status.

## 0. Decisions log

| Decision | Choice | Why |
|---|---|---|
| Renderer | Three.js `WebGLRenderer` (WebGL2) + pmndrs `postprocessing` + `n8ao` | Mature effects, every browser, works in headless Playwright (owner approved) |
| Naming | Original names for genre-signature terms: **FLATLINED** (death), **CUFFED** (arrest), **Fresh Coat** (respray), **heat badges** (wanted level), **Stashes** (hidden packages), **Mayhem** (rampages) | Keeps the IP clearly original (owner approved) |
| Cadence | Continue through milestones automatically; pause once after M3 for the owner's driving hand-test | Owner approved |
| ECS | Own small ECS (generational ids, typed-array stores for hot data, sparse sets for complex components) | Full control over typing and layout, no API churn |
| Vehicle physics | Own raycast vehicle on Rapier rigid bodies (not Rapier's `DynamicRayCastVehicleController`) | Tire curves, weight transfer, drivetrain, ABS all under our control and unit-testable |
| Physics package | `@dimforge/rapier3d-compat` | WASM embedded (no Vite plugin), runs in Node so Vitest can run physics integration tests |
| Perf reference | Radeon 780M iGPU = "mid-range laptop" for Medium; RTX 3050 Laptop for High | Both are in the dev machine |
| World openness | All islands open from the start; the story sets where you go | Simpler progression, more sandbox |
| Folder additions | `src/game/` (composition root) and `src/content/` (all data) in addition to the brief's folders | Prevents sideways domain imports; data in one place |
| TypeScript | 6.0.3 (not 7.x); `noUncheckedIndexedAccess` off | typescript-eslint supports TS < 6.1; typed-array numeric code dominates (M0) |
| City rendering | Ground and buildings are merged per 128 m chunk and per LOD (one draw call each); all street furniture is one `BatchedMesh`; signs are one `InstancedMesh` | ~95 draw calls for the whole visible city on Medium (M1) |
| Ground surfaces | One procedural ground material for terrain, roads (lane markings, crosswalks, stop lines), sidewalks, plazas, seawalls, tunnel tiles; one facade material for all buildings | No textures to stream; surface chosen per vertex (M1) |
| Generation determinism | City generation avoids `Math.hypot` (lint-enforced in `world/gen`) and quantises block outlines to 10 µm | Node and Chrome produce byte-identical layouts (verified by the M1 e2e hash test) (M1) |
| Streaming uploads | Per-frame GPU upload budget in bytes (768 KB) plus compact vertex formats (i8 normals, u8 colours, u16 indices) | Avoids GPU command-buffer stalls when many chunks stream in at once (M1) |
| Benchmark pacing | `npm run bench` reports uncapped headroom; `--vsync` is the real-world hitch check | Uncapped presentation on Windows saturates the D3D present queue (60–290 ms `Present` stalls in the GPU process) — an artefact absent with vsync (M1) |
| Character animation | Own pose system: hand-keyed Euler clips (Catmull-Rom) in `src/content/animations.ts`, phase-synced 1D speed blends, frozen-pose crossfades, masked upper-body layer, additive flinch, two-bone foot IK | No art assets, tiny data, deterministic and unit-testable (M2) |
| Characters | One procedural skinned mesh per character: rounded segments, vertex colours, rigid skinning blended with the parent bone near joints | One draw call per character, no textures (M2) |
| Character controller | Rapier `KinematicCharacterController`: skin 0.05 m, normal nudge 0.05, autostep 0.42 m, snap-to-ground 0.35 m, zero vertical speed while grounded; own ledge climb from ray probes | Measured in integration tests: no single-frame stalls, kerbs step cleanly (M2) |
| Third-person camera | Spring arm in `rendering/camera` with an injected sphere-sweep collision interface; snaps in on contact, eases out; ignores props and characters; every frame audited (near-plane overlap + sight lines) | Never clips through walls; testable with Rapier in Node and in the browser (M2) |
| Settings persistence | Versioned JSON in localStorage (`harbor-city:settings`), validated and clamped on load; corrupt, legacy or newer data falls back to defaults | Rebinding and look settings survive reloads without risking a broken config (M2) |
| Vehicle integration | Implicit wheel-spin integration in 4 substeps (tire slope linearised per substep); brakes inside the implicit solve | Stable at 60 Hz for light cars and 11 t buses alike; no ABS chatter (M3) |
| Two-wheelers | Physics holds the bike upright (stiff roll PD); lean is visual from v·yaw-rate/g; wheelie/stoppie control | A leaning rigid body slides its contact patches and weaves at speed; this rides predictably (M3) |
| Vehicle rendering | One skinned mesh per vehicle (paint/glass/lights groups, bones for doors/wheels/fork); lamp states via per-vehicle uniforms | ~3 draw calls per car, no textures; dents copy the geometry on write (M3) |
| Crash damage | Contact-force listener → per-vehicle crash window (only a harder hit adds damage), per-crash cap, spawn grace | One crash never wrecks a car outright; spawn overlaps are not crashes (M3) |
| Handling targets | Plan targets for cars; heavy classes get realistic skidpad ranges (bus 0.6–0.85 g, trucks 0.6–0.95 g) | A bus at 0.8 g would tip; every range is asserted by the harness (M3) |
| Traffic model | Own microscopic model in pure TS (`ai/traffic/traffic-sim`): IDM car-following, junction admission over precomputed geometric conflict sets (priority road, straight before turns, first come first served, "don't block the box"), amber stop-or-go, MOBIL-lite lane changes, path-sampled obstacle sensing | Runs headless for the 10-minute city test (160 cars, ~1 s); the same logic drives physics and kinematic cars (M4) |
| Traffic LOD | Within ~110–160 m of the camera cars are raycast-vehicle physics steered by pure pursuit; beyond they are kinematic Rapier bodies following their lanes, promoted once the ground collider under them exists | Physics only where colliders stream in; far cars cost one pose write (M4) |
| Close junctions | Links shorter than 12 m between two junctions are internal: no stop line or light, cars are admitted through the whole chain at once; a cluster's signals share one controller | Cars waiting on a 3 m link with their rear in the previous junction deadlocked the grid (M4) |
| Signal phases | Approaches 2-coloured on their straight-path conflict graph (3 phases where 2 cannot separate crossing flows; 14 such junctions on the default seed); walk aspect while the crossed approach is red | Skewed and split junctions had crossing flows sharing a phase (M4) |
| Gridlock measure | A car is "stalled" while it stands still and is not held by a red light; stalled > 40 s → gridlock flag (removed when out of view). The headless test requires max stalled < 60 s, zero flags, and total stand-still < 100 s | Waiting at a busy 3-phase light is delay, not gridlock (M4) |
| Pedestrian locomotion | Crowd NPCs move kinematically along the sidewalk graph (position set, ground by ray cast every other tick near the camera); the character controller only runs for free-running NPCs (drivers pulled from cars) | ~80 people without 80 controller sweeps per tick (M4) |
| Ragdolls | 11 Rapier bodies (box head, capsule limbs), spherical joints with strong angular damping, limited hinges at knees/elbows; pool of 8 (5 on Low); settled ragdolls freeze into a lying pose and blend back to standing | Stable, cheap, reusable by M5 combat (M4) |
| Time of day | `core/time-of-day` (1 game minute per second, starts 10:00) introduced in M4 to drive density; lighting follows in M8 | Density curves are per district and hour (M4) |
| Hit detection | One Rapier ray against world, props, vehicles and debris; characters are tested on 11 analytic per-bone capsules computed on demand from the posed skeleton (one capsule beyond 100 m) | No per-tick collider sync for ~100 characters; shots are rare, skeletons cheap; ragdolls and seated drivers are hit where they are drawn (M5) |
| Bullet path | The camera ray finds the point under the crosshair; the bullet then leaves the shooter's upper chest toward it | Cover between the gun and the target counts even when the camera can see past it (M5) |
| Pellets | Shotgun pellets are summed per target and shot: one hit, one event, the most damaging zone | Nine flinches and nine events per blast would flood the bus and the AI (M5) |
| Weapons in hand | Procedural meshes at the right hand; guns point along the aim direction while aiming (slerped from the hand pose), the left hand is pulled onto the fore-end / grip by two-bone IK | Hand-keyed arm poses are approximate; the barrel still lines up with the crosshair (M5) |
| Combat AI | Hierarchical state machine (idle → investigate → combat → surrendered / dead) with utility-scored tactics inside combat (cover, peek, flank, grenade, rush, search, shoot, retreat, surrender); fighters commit to a run until they arrive | Utility scores are pure and unit-tested; commitment stops flapping between close options (M5) |
| Cover | Points from box obstacles (all faces of low cover, ends of tall cover), convex building corners and stopped vehicles; ranked by a pure score per purpose (hold / flank / retreat), then validated by rays (hidden from the target, can see it when peeking) and a planned route | Works the same in the test arena, on streets and around parked cars (M5) |
| AI movement | Lazy grid A* (1 m cells probed against physics only when the search reaches them, cached 8 s) with string pulling, plus whisker steering and squad separation | No navmesh to build or stream; handles crate fields and street corners (M5) |
| Perception | Awareness meter filled by sight (rate by distance, light, stance, movement, peripheral vision; LOS ray every ~0.1 s), raised by gunshots, explosions and footsteps; memory of the last known position; squads share sightings | Time-to-notice is testable without rendering (M5) |
| Effects lights | One shared point light for muzzle flashes and grenade blasts (always in the scene, intensity 0 when idle) | Adding/removing lights changes the shader light count and recompiles programs (M5) |
| Player ragdoll | The player falls as a ragdoll when killed (not while swimming or seated), when knocked down by blasts, vehicles or heavy hits, and when bailing out above 7 m/s; it gets up by blending from the lying pose | Same ragdoll code as the NPCs; the camera follows the pelvis (M5) |
| Heat | Heat points per witnessed crime (catalogue in `content/crimes.ts`); levels at 1 / 100 / 250 / 500 / 900 / 1500 heat; crimes carry a minimum level. Evasion: unseen (0.75 s sight memory) outside a search circle around the last known position (70–260 m by level) for 10–33 s drops one level; hiding (crouched and still, or in a parked car with the engine off) counts 1.8× and also runs inside the circle at 0.6×; getting into another vehicle unseen is worth 45 % of a step | Pure state machine, unit-tested; the level always steps down one badge at a time (M6) |
| Witnesses | One check per crime (the same crime within 1.5 s merges): M5 `noticeRate` × 1.6 for officers / × 1.3 for cameras must reach 0.12 per second, plus a hitscan line-of-sight ray; loud crimes (shots, blasts) ignore facing. Officers see it at once; cameras report after 1.5 s; civilians call after 3.2 s + time to notice + up to 1.6 s, unless knocked down or killed first | Reuses the combat perception model; "no witness, no heat" is checked headless and in the browser (M6) |
| Officers on foot | A second `EnemyManager` (faction `police`) with police `EnemyDef`s; a new utility tactic `arrest` (walk up with the weapon raised, never fire) wins while the rules of engagement say arrest: level 1 always, level 2 unless the player holds a firearm, from level 3 they shoot; hurting an officer makes them shoot for 25–40 s at any level | Cover, flanking, hearing and squads come straight from M5 (M6) |
| Police driving | Own pursuit driver on the raycast vehicles: A* over the directed lane graph (cost = length / speed limit), pure pursuit with corner-speed planning; off the lanes toward a target in sight (lead on its velocity); PIT = line the front bumper up with the target's rear axle, then a 1 s turn-in; boxing roles (ahead / alongside); ramming for armoured trucks; obstacle rays; backs out when stuck | Traffic's lane model cannot leave its lane; a headless Rapier test checks catch-up, PIT spin-out and stopping short of a target on foot (M6) |
| Police units | Spawned 80–150 m out of view, inside the collider ring, around where the police think the player is (the last known position when unseen); a traffic patrol cruiser nearby joins first. Cars stop within 20 m of a player on foot or stopped and deploy their crew. Caps: Low 3 cars / 6 officers, Medium 5 / 10, High 6 / 14; 2 helicopters | Never cars without ground colliders; never spawns that "know" where an unseen player went (M6) |
| Helicopter | AI only, kinematic (no body): orbits 38 m from the point of interest at max(ground + 42 m, rooftops + 22 m) from a 32 m skyline grid; the beam spot moves at 30–48 m/s toward the player while seen and sweeps the search circle otherwise; one real `SpotLight` (always in the scene) follows the nearest beam, the cones are additive meshes | One light, no shader recompiles; cheap to fly (M6) |
| Spike strips | Wheel centres tested against each strip's box every tick (only near a strip); a burst sets the M3 `wheel.flat` (grip 0.45, radius 0.82) plus 9× rolling drag | A car on spikes slows down and steers badly but stays drivable (M6) |
| CUFFED / FLATLINED | CUFFED: fine $150 × level, weapons confiscated, released at the nearest HCPD station; FLATLINED: $250 bill, armour lost, nearest hospital; both clear the heat. A minimal `Wallet` starts at $1000 until the M10 economy | Penalties are pure functions; the M7 mission runner will listen to `player:arrested` / `player:died` (M6) |
| Mission scripting | Missions are plain data (typed TS helpers in `content/missions/dsl.ts` build serialisable objects): steps with an objective, start/done actions, triggers, fail rules, time limits and checkpoints. `MissionRunner` runs them against a `MissionWorld` interface: `ScriptWorld` (headless, scripted) in tests, `MissionStage` (real vehicles, NPCs, fighters) in the game | Every mission is played through headless on each test run, including a retry from every checkpoint; the validator checks every id, cast member and requirement before the game starts (M7) |
| Cutscenes and choices | A `scene` step is a list of shots: a camera described by who is in it (`close`, `over`, `two`, or a free `frame` in the axes of a place or person), its lines, actions, an optional condition and a fade or mask. `missions/shot-camera` (pure) computes the camera from where the people stand, flips to the other side of the line when a wall is in the way, and pushes in over the shot. A `choice` step shows two cards; the option is remembered (`chose` condition). `mark`, `walk`, `face` and `sound` stage the people. Skipping runs the remaining shots' actions, so the story state is the same | Scenes stay plain data, work at whatever spot a place resolves to on another seed, and play headless in the tests with both choices (post-M12) |
| Pursuers in missions | `pursue` sends AI cars after the player with the M6 `PursuitDriver`. A chaser bumps, then drops back for 3 s, and backs up when the player is stopped; one that falls far behind rejoins out of view. `frailty` is the share of a crash a story car feels | A chase for a new player: always close, but no car leans on the player or pins them for long (post-M12) |
| Mission places | Places are named spots (sidewalk node, street lane, kerb spot or raw point) snapped in the generated city per seed, with optional constraints (district, distance range from another place, clear line of sight, ahead/behind along its facing). A mission whose places do not resolve is not offered | The city is procedural, so no hand-placed coordinates; the test resolves every place on the default seed and checks that every AI drive routes (M7) |
| Mission actors | Spawned only once the ground under them has streamed and they are inside the collider ring (30 m margin); vehicles are owned by the mission (never despawned by parking or traffic), AI drivers reuse the M6 `PursuitDriver` (lane A* `goto`, stop on arrival), and vehicles near the ring edge freeze as kinematic bodies; story people stand and face the player | Nothing falls through unstreamed ground; one driving AI for police and missions (M7) |
| Mission start, fail and retry | A glowing start marker per available mission: walk in (or stop a car in it) with no heat. FLATLINED and CUFFED fail the mission (their penalties still apply); after a 4 s card the player has 15 s to press the interact key to retry from the last checkpoint (walking 20 m away gives up). A retry clears every mission actor, respawns the checkpoint cast and puts the player there | Retry without a reload, with no saves until M10 (M7) |
| Sun shadows | three r187's `SunLight` addon: two blended cascades with stable (texel-snapped) fits over the view frustum, up to `shadowDistance` (Low 110 m · Medium 200 m · High 320 m), shadow map 1024/2048/2048 per cascade. The key light is the sun by day and the moon by night, faded through zero at the switch (and held above 8° so shadows never stretch to infinity) | Built into the WebGL renderer, no shadow-frustum code of our own; the plan's 2/3/4 cascades per preset became 2 everywhere (the addon's count is fixed), with the distance and map size scaling instead (M8) |
| Sky, fog and exposure | `sky-model` (pure) turns sun/moon elevation, moon phase and the blended weather into sky colours, key and ambient light, fog, exposure, star and cloud amounts. The dome draws after the opaque world at the far plane; the PMREM environment map is rebuilt in two stages (cube, then filter, into a spare target) when the light turns 1.5° or the look shifts. Height fog replaces three's fog chunks once at boot (`HeightFog` keeps sea-level extinction in `Fog.near`, the draw-distance edge in `Fog.far`) | Every material keeps its built-in fog with no extra uniforms; looks are unit-tested and continuous through dusk (M8) |
| Weather | `core/weather` (pure, seeded): clear, overcast, rain, storm, fog with a 45 s smoothstep blend, an hourly cycle with weighted next kinds, wetness that soaks in ~50 s and dries in ~4 min, puddles following wetness², seeded lightning with thunder delayed by distance / 343 m/s. Events `weather:changed`, `weather:lightning`, `weather:thunder` (thunder for the M9 audio) | Benchmarks and `?weather=` pin it; tests drive it without a renderer (M8) |
| Street lamp light | Every lamp's pool baked once into a top-down R8 light map (2 m per texel over the whole city), sampled by the ground and by building walls below 10 m, times the night amount | A whole city of lamps costs one texture fetch, no lights and no extra draws (M8) |
| Headlights | Two instanced draws for all cars: additive cones (brightest seen side-on, fading along the beam, above the road and near the camera, stronger in rain and fog) and a pool of light on the road ahead; for running vehicles within 120 m at night | Volumetric-looking beams without lights or shadow maps (M8) |
| Post pipeline | pmndrs `postprocessing` 6.39.6 + `n8ao` 2.1.1 (exact pins): HDR render → N8AO (Medium half resolution, High full, off on Low) → wet-road reflections (High) → bloom (mip blur) + AgX tone mapping → SMAA (Medium/High). The renderer itself no longer tone maps; `toneMappingExposure` still sets the exposure. Wet-road reflections: a screen-space ray march (28 steps + 5 refinements) on up-facing wet pixels, faded at the screen edge and by Fresnel | One pipeline for every scene; Low keeps bloom and tone mapping only (M8) |
| Draw calls | Shadow maps are drawn once per frame (`shadowMap.autoUpdate` off; the renderer asks for one update before the post pipeline, so any further scene render reuses them). N8AO runs without its transparency mode. Vehicles cast through a single-material shadow proxy that shares their skeleton and geometry, on a layer only the sun's shadow camera sees | N8AO's transparency mode switched itself on (the city always has water, glass, rain or beams) and re-rendered the whole scene, both shadow cascades included, twice a frame; a vehicle cost one shadow draw per material group (paint, glass, lights) per cascade. Medium draws: flythrough 343 → 196, rush-hour traffic 594 → ~300, police at night 658 → ~340 (M8) |
| Menus | One `MenuHost` shows one screen at a time (pause and title menus, map, shops, safehouse, garage): it pauses the simulation, frees the mouse pointer and stops the player; the pause action goes back a page or closes. Menu actions (up/down/left/right/accept/back) live in their own `menu` input context, so they are rebindable and never conflict with gameplay keys; they move the DOM focus. Checkboxes, sliders and selects take menu actions instead of their native keys (only text fields keep the keyboard) | Keyboard, mouse and gamepad drive every menu the same way; Esc no longer stops working once a checkbox has focus (M10) |
| Saves | IndexedDB through a small native wrapper behind a `SaveBackend` interface (a memory backend in unit tests and as the fallback when the browser refuses storage, so no `fake-indexeddb` dependency). Format v2 (`save/save-game.ts`); ordered pure migrations, then a sanitiser (`readSave` → ok / empty / corrupt / newer); fixtures for v1 and v2. Slots: autosave + 3 manual. A save from another city seed reloads the page into that city (`?seed=&load=`) | The store logic is unit-tested in Node; the real IndexedDB round trip (save → reload → load) is the M10 Playwright test (M10) |
| Map and GPS | The city is rasterised once at load (1.5 m per pixel) from the layout; the minimap (30 Hz, turns with the camera unless north-up) and the full map draw blips, the route and the police search circle over it. GPS = the M6 lane A* to the objective or the player's waypoint, recomputed at most every 1.2 s once the player has moved 10 m | No tiles or extra workers; one router for police, mission drivers and the GPS (M10) |
| Economy | Pure `economy/` layer (sibling of `missions`): shop offers, the pickup field, garages, outfits, the stats ledger, shop and safehouse placement; prices, outfits and drops in `content/economy.ts`. Shops and safehouses are doors on the sidewalk that open a menu (interact); a garage bay is the parking spot nearest the safehouse, reserved so parked cars stay off it | Unit-tested without a renderer; placement validated on the default seed (M10) |
| Side activities as jobs | Fare Game, Rush Delivery, Night Watch, street races and Mayhem are generated mission definitions (`missions/activities`, pure) run on the story `MissionRunner` with a `job` tag: no start marker, no retry, no autosave, no story progress. The game keeps the session (streak, level, earnings), pays tips, prizes and medals from the runner's clocks and results, and saves records in `progress.activities`. One job key (J / D-pad down) starts what fits where the player is (cab, courier van, police car, race or Mayhem marker) and quits a running job | Every generator is played headless on the default seed with the same scripted world as the story; one runner, one HUD, one set of objective kinds (M11) |
| Race tracks | Laid along the lane graph per seed: A* from the start through the track's via points (and back for a loop), then a checkpoint every 260 m (never on a junction connector) and one at the finish. AI racers drive checkpoint to checkpoint with the M6 `PursuitDriver` | Courses follow real one-way streets on any seed; the test checks each checkpoint-to-checkpoint drive is short (M11) |
| Rooftops and lifts | Roof places snap to the flat top of a building in a height range (forward offsets run along its long side); a `use` step waits for the interact key at a door, and a `teleport` action moves Cass up (with the way down remembered: a mission given up on the roof puts Cass back at the door). Helicopters in missions are a flight path and a model (no physics) that land at a place | Buildings have no interiors; the content test checks every roof actor stands on its roof and the sniper roof sees the hotel steps (M11) |
| Passengers and stealth | `board`/`alight` walk a story person to a free door and seat them (passenger clip), with `aboard` as a condition. Fighters notice the player on their own (vision, light, crouch); `alerted` is a condition (Night Shift pays a bonus when it never holds). A melee strike from behind on an unaware fighter is a takedown (the combat layer asks an injected check; bosses survive it) | The same perception drives open fights and stealth (M11) |
| Stashes and the Export Board | 50 Stashes placed per seed in lot corners and middles away from sidewalks and outside buildings, spread apart; found ones are a bitset in the save; weapons unlock at 10/20/30/40/50 and are topped up when a safehouse door opens. The Export Board posts seeded rounds of four wanted models (half of them in a paint colour); a matching car stopped at the dock crane is taken and paid | Pure and deterministic per seed; the round and its done lines are all that is saved (M11) |
| Graphics settings | The preset applies at the next start (a `?preset=` in the address wins for the session); resolution scale and view distance apply at once (`scaleQuality`: render scale, draw and prop distance; the physics ring keeps the preset's size, the streaming rings follow the draw distance). Benchmarks ignore them | Switching a preset live would rebuild shadow maps, post passes and the environment map mid-game (M10) |
| Profiling | `npm run bench -- --profile` samples the main thread with the DevTools CPU profiler while the benchmark records (self and inclusive time per function, `.cpuprofile` saved); `--dist=<dir>` benchmarks an older build for back-to-back comparisons; a `street` scenario walks the sidewalks at noon (the free-roam case the flythrough misses). The benchmark lists shaders compiled while recording (with the cache-key part that changed) and the most awake physics bodies; the script adds the tab's memory | Every M12 change was chosen from a profile and kept only if the alternating A/B runs agreed (M12) |
| Shadow pass | One shared depth material per shader variant (skinned, batched, instanced, with or without colours) on every shadow caster without a custom one, so the shadow pass no longer flips a single depth material between variants (a program switch per draw); people cast shadows within 0.3 × the shadow distance and vehicles within 0.5 × (Medium: 60 m / 100 m), the sun's cascades reach the full distance for the world | The shadow pass was half of the render time at street level (~3.5 ms of 6.7) (M12) |
| Skeletons | Every rig's root bone is hidden (`visible = false`): three's render and shadow traversals stop at it, while bone matrices still update. A skeleton skips its bone-texture upload when no bone moved since the last frame | 1338 of 1832 scene objects were bones, walked twice per pass; parked cars and standing people re-uploaded unchanged bone textures every frame (M12) |
| Props batch | Only props within the prop distance are batch instances (added and removed as the camera moves, at most 8192; about 700 of the city's 12 000 at street level on Medium), instead of all of them with a visibility flag | three walks every instance of a BatchedMesh in each pass (main view and both cascades) (M12) |
| Shader warm-up | Systems register warm-ups (`gfx.addWarmUp`: put rare objects in the scene, return their removal); at the end of loading they run together, every shader is compiled for the post pipeline's HDR target with every light in place, and one frame is drawn without frustum culling behind the loading screen. HUD styles with masks, gradients or blurred shadows are shown there too | `renderer.compile` compiles for the canvas (sRGB), not the linear HDR target the game draws into; a warm-up made before a later system added its light (the helicopter searchlight) compiled the wrong light count; shadow-depth programs and Chrome's own raster pipelines (the first kill marker: an 89 ms frame) compile only when drawn (M12) |
| Occlusion raster | Occluder boxes rasterise front faces only, unless a corner is behind the near plane | Same culling decisions, measured over 60 random views × 100 query boxes (unit test), for half the triangles (M12) |
| Story ending | Passing the finale shows a story-complete card (epilogue, play stats) over the paused game, then free roam goes on with every activity open | The story has an end; the save keeps going (M12) |
| Overturned and stuck vehicles | `VehicleRecovery` notes how every vehicle lies and puts it back: rolled over in place (a kinematic turn about its middle, lowest edge on the ground), a step beside it, else on the nearest clear lane behind a short fade, else upright right there. `ExitSpots` finds clear ground around the hull in any attitude. The player has a key at the wheel (and 8 s of patience before it happens by itself) and pushes from outside; mission passengers climb out when nobody is at the wheel and get back in; the runner does not finish a drive while the car lies over or someone is left behind | Physics alone left cars, vans, trucks and buses on their roof for good, and the old door positions pointed into the ground or the air. A torque that "helps" a car over depends on mass, slope and walls; a guided roll always ends on its wheels (after M12) |

## 1. Product summary

You start with nothing, steal cars, take jobs from crime bosses, fight HCPD, and work through 10 story missions and
side activities. The city has three islands joined by two bridges and a tunnel:

| District | Character | Road style |
|---|---|---|
| **Meridian** (Downtown) | Towers, plazas, neon, nightlife | Perturbed grid, alleys, wide arterials |
| **Gantry Point** (Industrial Docks) | Warehouses, cranes, container yards, piers | Large lots, long arterials, service roads |
| **Linden Heights** (Suburbs) | Houses, parks, strip malls, gentle hills | Curvy streets, cul-de-sacs |

Links: **Copperline Bridge** (Docks–Downtown), **Halvard Bridge** (Downtown–Suburbs), **Undertow Tunnel**
(Docks–Suburbs). Land area ≈ 3 km² inside a world ≈ 2.6 × 2.2 km. Metres, Y up, origin at map centre.

## 2. Architecture

### Layers
Dependencies only point downward; dependency-cruiser enforces this and forbids cycles.

```
T0  core        math, seeded RNG streams, typed event bus, fixed-step loop, pools, spatial hash, input actions, sim clock
T1  ecs  physics  rendering  audio  save         (engine level, no game knowledge)
T2  world  characters  vehicles  combat           (domain simulation)
T3  ai                                            (uses world nav, characters, vehicles, combat)
T4  police  missions  economy  ui
--  debug       may import anything; only game/ imports debug
--  content     pure typed data; imports only `type`s from domains
--  game        composition root: builds services, registers systems, wires the bus, owns game states
```

### Communication rules
- **Discrete gameplay events** (crime committed, vehicle exploded, objective complete, …) go through the typed bus in
  `core/events.ts`. Event ids are `domain:verb`; payloads use only primitives and core types. Events raised during a
  fixed step are queued and flushed at the end of the step, so handlers never run re-entrantly.
- **High-frequency state** (transforms, velocities, health) lives in ECS components and is read directly — never on the bus.
- **Cross-domain queries** use narrow read-only interfaces injected by the composition root (`PhysicsQuery`,
  `NavQuery`, `PlayerQuery`, …). No module reaches into another's internals.

### Simulation loop
- Fixed step at 60 Hz with an accumulator, max 5 substeps per frame, interpolation between previous and current
  transforms for rendering.
- Fixed-step phases: `input → ai → gameplay → prePhysics → physics → postPhysics → events flush`.
- Render frame: `interpolate → animation → camera → audio listener → UI → render`.
- Every system reports its time to the debug overlay.

### ECS
- Entity = 32-bit id: 20-bit index + 12-bit generation.
- Hot numeric components are struct-of-arrays in `Float32Array`s; complex components are sparse-set object stores.
- Queries are cached by bitmask. Scheduler order is explicit in `game/`.

### Workers
- 2–4 workers for city generation and chunk mesh building, returning transferable typed arrays.
- AudioWorklet for the engine synth.
- Rapier stays on the main thread (moving physics to a worker is a documented future option, not planned work).

### Dependencies
- Runtime: `three`, `@dimforge/rapier3d-compat`, `postprocessing`, `n8ao`.
- Dev: `typescript`, `vite`, `vitest`, `@playwright/test`, `eslint`, `typescript-eslint`, `prettier`,
  `eslint-config-prettier`, `dependency-cruiser`, `@types/three` (saves are tested over a memory backend in Vitest
  and against the real IndexedDB in Playwright, so `fake-indexeddb` was not needed).
- Exact versions pinned in package.json.

## 3. System designs

### World generation (deterministic, seeded, in a worker)
1. **Islands:** coastline polygons from district parameters + seeded noise. Terrain is a trimesh per chunk (can carve
   the tunnel trench, unlike a heightfield). Docks flat; suburbs gently hilly.
2. **Roads:** a road generator per district writing into one planar graph. Arterials connect to the bridges and tunnel.
   Edges carry road class, lane count, speed limit.
3. **Blocks and lots:** blocks from planar-graph cycles, inset for road + sidewalk, split into lots by recursive OBB
   subdivision; land use from per-district tables (tower, midrise, shop, warehouse, house, park, plaza, pier).
4. **Buildings:** per-district rule grammar (footprint extrusion, setbacks, cornices, roof types, AC units, water tanks,
   signage, fire escapes). LOD0 full detail, LOD1 extruded shell, LOD2 merged boxes per chunk. Windows drawn by a
   procedural facade shader (`MeshStandardMaterial` + `onBeforeCompile`), per-building seed sets the window grid and
   per-window lit chance at night. Signage = canvas textures with invented business names.
5. **Road meshes:** intersection polygons, segment strips, curbs, sidewalks, crosswalks, lane markings in the road
   shader. Generated suspension/girder bridges. Tunnel with portals, lined tube, interior lights.
6. **Props:** lamps, hydrants, bins, benches, traffic lights, billboards, trees — placed by rule, drawn with
   **BatchedMesh**, culled per instance. Knockable props: past an impulse threshold the instance is hidden and a pooled
   dynamic body replaces it.
7. **Navigation data:** lane graph (turn connectors, signal ids), sidewalk graph (crosswalk edges), pedestrian POIs.
8. **Streaming:** 128 m chunks (~20 × 17). Desired set per LOD ring from predicted player position (velocity
   look-ahead). Workers build chunks; main thread uploads meshes/colliders with a 2 ms/frame budget. LRU cache of
   recently unloaded chunks. Resident global data: graph, lot list, minimap raster.
9. **Culling:** frustum culling per chunk and per instance + **CPU occlusion culling** (rasterise nearby large building
   boxes into a coarse 256×128 depth buffer, test chunk/instance AABBs). Deterministic, unit-testable, no GPU stalls.

### Player and characters
- **Rig:** procedural 22-bone skeleton (clavicles, toes) with real leg proportions (hip joint at 0.52 × height). The
  body is lofted from anatomical cross-section profiles (masculine ↔ feminine form, build), the head is a signed
  distance field (cranium, jaw, chin, nose, lips, brows, ears) sampled radially, and clothes are radius offsets with
  hem rings (necklines on the neck, open jackets over the shirt, tucked tops under skirts, drape on long tops). Baked
  capsule ambient occlusion plus seam blending between parts; vertex attributes carry colour, roughness, skin, sheen and
  occlusion for one shared `MeshStandardMaterial` extension (wrapped skin diffuse, cloth sheen, lamp light). Two LODs
  per person on one skeleton; crowds build the near LOD lazily within the detail distance, one per frame.
- **Animation:** own pose system (not `AnimationMixer`): TS keyframe clips plus clips synthesised at load with IK —
  gaits (walkSlow, walk, walkFast, jog, run, sprint) from foot trajectories (heel/flat/ball rockers, Hermite swing,
  pelvis bob/yaw/roll/shift, reach-limited pelvis height), weight-shift stances (contrapposto) and idle arm poses from
  wrist targets. Stride-matched 1D blend (cadence = speed ÷ blended stride × body scale), crossfades, upper-body layer,
  additive recoil/flinch, two-bone IK (steering wheel, aim, feet on slopes). A per-person `MotionStyle` (arm swing,
  carriage, stoop, head, shoulders, breathing, idle habit, curiosity) from the appearance; breathing with exertion,
  acceleration and turn leans, NPC glances at the player.
- **Controller:** Rapier `KinematicCharacterController` (capsule, autostep, ground snap, slope limit). Stamina (sprint,
  swim), fall damage by impact speed, low-ledge climb (0.5–1.8 m) via ray probes, surface swimming, cover snapping.
- **Camera:** orbit spring arm with Rapier shape-cast collision, critically damped follow, over-the-shoulder aim with
  shoulder swap. Vehicle chase/hood/interior cams; spline cinematic cam for missions.
- **Input:** action map for keyboard, mouse and Gamepad API (standard mapping); radial deadzones, sensitivity, invert,
  persisted rebinding, pointer lock. Tests drive it through a virtual device.

### Vehicles
- **Pure, unit-tested parts:** Pacejka-lite tire model (long/lat, load sensitivity, combined-slip ellipse); drivetrain
  (torque curve table, clutch, auto/manual gearbox with shift times, FWD/RWD/AWD diff); suspension (spring, bump/rebound
  damping, anti-roll bars); ABS/TCS slip limiters, optional yaw assist; drag, rolling resistance, downforce.
- **Integration:** per-wheel raycast/cylinder-cast against Rapier, forces at contact points (weight transfer emerges).
  Speed-sensitive steering. Handbrake drift = rear lock with reduced-grip curve. CCD on the player's car.
- **Classes:** compact, sedan, sports, muscle, pickup, van, bus, motorbike, + police cruiser, ambulance, taxi, SWAT van,
  armored truck. Boats (speedboat, police boat: buoyancy points, thrust, rudder). AI-only police helicopter. Motorbike =
  two raycast wheels + lean/balance controller; rider thrown off in big crashes.
- **Bodies:** procedural body generator per class: shell, glass, hinged doors, wheels, light emitters.
- **Damage:** contact impulses displace body vertices (radius, max depth), copy-on-write meshes. Glass intact →
  cracked → shattered with shards. Detachable wheels (pooled dynamic bodies). Engine health → smoke → fire → timed
  explosion (radial impulse + damage, chain reactions, burnt material).
- **Lights:** emissive headlights + additive volumetric cones + ground splats; real `SpotLight`s only for the player's
  and nearest few cars. Brake, reverse, indicators, police lightbars, sirens.
- **Enter/exit:** walk to door anchor, door opens, seat anim. Carjack pulls the occupant out (ragdoll/flee/fight).
  Locked parked cars: window smash + 2–3 s hotwire with HUD progress.

### Traffic and pedestrians
- **Traffic:** pure-pursuit lane following, Intelligent Driver Model car-following, signal controllers per
  intersection, gap acceptance/yielding on unsignalled roads, MOBIL-lite lane changes, forward sensing + emergency
  braking; honk when blocked, react to crashes, flee gunfire, pull over for sirens.
- **Traffic LOD:** full physics within ~150 m; kinematic lane-following beyond, promoted to physics when near/hit. Spawn
  and despawn in a ring outside view; gridlock detector clears cars that stay stuck.
- **Pedestrians:** sidewalk-graph A* to POIs, local avoidance via spatial hash, cross on walk signals, leader/follower
  groups, routines per archetype (commuter, shopper, jogger, dock worker, night crowd), hearing/sight → panic, flee or
  fight, witnesses report crimes, ragdoll on vehicle impact.
- **Density:** per-district, per-hour curves. Hard caps: Low 24 peds / 16 cars, Medium 48 / 30, High 80 / 45.

### Combat
- **Weapons (data-defined):** fists, bat, pistol, SMG, shotgun, assault rifle, sniper, grenade, molotov. Damage, fire
  mode, rate, magazine, reload, ammo type, spread model (base, bloom, recovery, movement/aim modifiers), recoil pattern,
  falloff, pellets, headshot multiplier.
- **Hits:** hitscan via Rapier raycasts against per-bone hitboxes (characters within 100 m; capsules beyond). Grenades
  and molotovs are physics projectiles (fuse/impact); molotov fire areas spread. Melee = shape-cast arcs, combos,
  knockdowns.
- **Aiming:** gamepad lock-on (angle/distance/threat score), optional soft assist, player cover snapping.
- **Enemy AI:** vision cone + LOS rays, time-to-notice by distance/light/crouch; hearing for gunshots, explosions,
  footsteps; last-known-position memory. Utility-scored tactics inside a hierarchical state machine: patrol,
  investigate, cover, peek-and-shoot, flank (cover-point scoring), grenade flush, rush, retreat/surrender on low morale.
  Cover points from building edges and walls; parked vehicles as dynamic cover.
- **Ragdolls:** 11 Rapier bodies, revolute joints with limits at knees/elbows, spherical elsewhere; pool of 8 active;
  settled ragdolls freeze into a static pose. Non-lethal hits: flinch/stumble.
- **Effects (pooled):** muzzle flash + short-lived light, tracers, surface-aligned decals, material sparks/dust, shell
  casings with simple particle physics, glass shards.

### Wanted and police
- **Witnessing:** crime catalogue with heat values. A crime event checks nearby peds, cops and cameras for LOS.
  Civilians report after a delay unless stopped; cops see instantly. **No witnesses → no heat.**
- **Response by level:** 1 patrol cops on foot and in cruisers · 2 pursuit cruisers, PIT and boxing · 3 roadblocks and
  spike strips on the predicted route · 4 SWAT vans + helicopter with searchlight · 5 more air units, helicopter
  sniper · 6 armored military trucks.
- **Search/evasion:** police know your position while they see you. Once LOS breaks they search a circle around the
  last known position (radius by level). Staying unseen outside it runs a timer that drops the level one step at a time.
  Switching cars unseen and hiding (crouched in an alley; parked car, engine off) speed this up. Fresh Coat clears heat
  if you weren't seen entering, for a fee.
- **CUFFED:** arrested when slow or on foot near cops (low level or stunned) → police station respawn, lose weapons,
  pay a fine. **FLATLINED:** hospital respawn, medical bill, lose armour. Both fail the active mission.

### Missions and story
- **Mission DSL:** typed TS DSL compiling to plain serialisable data (so JSON works too). Objectives (goTo, steal,
  deliver, kill, escort, follow, chase, survive, collect, evade, timed variants), triggers (area, timer, entity state,
  dialogue end, heat level), spawns, dialogue, checkpoints, fail conditions, rewards. Runner = step state machine with
  checkpoint restart. A content validator checks every referenced id.
- **Dialogue:** subtitles with speaker names; spoken lines pre-rendered offline (Kokoro-82M → Ogg Opus, one voice per
  character, `npm run voices`); a subtitle stays up for its reading time or its voice, whichever is longer. Formant
  babble (M9) is the fallback for a line without a clip.
- **Story:** Cass Moreno arrives on the ferry with nothing; works for Marla Voss (docks smuggler), then Teo Krane
  (downtown club owner and fixer). Ruth Halloran (crooked HCPD captain) and the Tidebreakers gang get in the way. Krane
  betrays Cass; it ends with an assault on Krane Tower.

| # | Mission | Variety | District |
|---|---|---|---|
| 1 | Fresh Off the Ferry | opening: cutscenes, drive, fist fight, car chase, a voice in the trunk, a choice with two endings | Meridian → bridge → Docks |
| 2 | Tailgate | chase and ram a snitch's car | Docks → Downtown |
| 3 | Precious Cargo | escort a contraband truck through an ambush | Docks |
| 4 | Night Shift | warehouse heist, optional stealth, escape with heat 2 | Docks |
| 5 | Wheelman | getaway driver, heat 3 pursuit, reach Fresh Coat | Downtown |
| 6 | Riptide | boat chase through the harbor | Harbor |
| 7 | Clean Shot | rooftop sniper assassination, then escape | Downtown |
| 8 | High Rise | rooftop shootout ending at a helipad | Downtown |
| 9 | Double Cross | betrayal ambush, bridge escape through roadblocks | Suburbs/bridge |
| 10 | Harbor Lights | multi-stage final assault on Krane Tower, boss, escape | Downtown |

- **Side activities:** Fare Game (taxi), Rush Delivery (timed courier), Night Watch (vigilante from a police car),
  street racing (3 checkpoint tracks vs AI racers), Export Board (deliver listed classes/colours to the dock crane),
  Mayhem (timed destroy-gang-vehicles/members challenges), 50 hidden Stashes (unlock weapons at safehouses).

### Economy, progression and save
- **Shops:** Ironside Arms (weapons/ammo), Threadline (outfits), Fresh Coat (respray).
- **Safehouses:** one per island, save point + garage for 3 cars.
- **Pickups:** health, armour, weapons, cash dropped by peds.
- **Save:** IndexedDB (native wrapper), 3 manual slots + 1 autosave. Each save has `version`; migrations are ordered
  pure functions vN→vN+1 tested against fixtures. Contents: player (position, health, armour, money, weapons, ammo,
  outfit), world (seed, time, weather), progress (missions, side activity stats, Stash bitset, export list), garages,
  stats. Settings stored separately. Autosave at mission checkpoints and completion.

### Time, weather and lighting
- **Time:** 24 h cycle, default 1 game minute per real second (adjustable); sun and moon arcs.
- **Sky:** physically based gradient, stars, animated cloud layer, height fog; PMREM environment rebuilt in stages as
  the sun moves.
- **Weather:** clear, overcast, rain, storm, fog with blended transitions. Wetness builds/dries; wet surfaces get lower
  roughness, darker albedo, world-noise puddle masks. Camera-wrapped rain streaks + ground splashes, wind tilts rain and
  sways trees, lightning flash + distance-delayed thunder event.
- **Rendering:** PBR everywhere; CSM (2/3/4 cascades for Low/Medium/High); N8AO SSAO (half-res on Medium); bloom from
  emissive > 1; AgX tone mapping; SMAA; emissive night windows and neon; volumetric headlight cones; **wet-road SSR on
  High only** (half-res depth ray march on upward-facing wet/puddle surfaces; Medium/Low use env-map reflections);
  street lamps light the ground with additive splats instead of real lights.

### Audio (procedural Web Audio)
- **Mixer:** buses sfx, vehicles, voice, radio (talk), music (radio songs), ambience, UI; master compressor + limiter; reverb sends with procedural
  impulse responses (street, tunnel, interior); occlusion low-pass behind buildings; HRTF near the listener; priority
  voice limiter (~32 voices).
- **Engine:** AudioWorklet synth — firing-pulse train from cylinder count and RPM, exhaust resonance, intake noise,
  load/throttle shape timbre. Nearest 4–6 cars get full voices; the rest share a traffic bed.
- **Other:** tire squeal from slip, speed-scaled wind, per-material collision synthesis (modal metal, glass, concrete),
  per-weapon gunshots with distance low-pass, speed-of-sound delay and reverb mix, per-surface footsteps, sirens with
  **manual Doppler** from radial velocity (`PannerNode` has none).
- **Ambience:** per district, time and weather: traffic rumble, horns, gulls, foghorns, water, birds, crickets,
  nightlife, rain, thunder.
- **Radio:** **NEON 88.3** (synthwave), **DRIFTWOOD 94.1** (lo-fi jazz-hop), **DEEP HARBOR 102.7** (dub). Seeded song
  generator (key, scale, tempo, chord grammar, drum patterns, bass lines, motif-based melodies) on a lookahead
  scheduler; DJ links, idents and invented ads spoken by pre-rendered voices with subtitles (a DJ link is its text
  clips with the song title and "by <artist>" clips spliced in); station position derived from the clock.
- **Speech:** the voice script (every mission line + the stations' talk) is rendered by `scripts/voices.mjs`: eSpeak NG
  phonemes with a pronunciation lexicon (`content/speech-lexicon.ts`) → Kokoro-82M (voice casting in
  `content/voice-cast.ts`, blends allowed) → silence trim, BS.1770 loudness to −20 LUFS, −1.5 dBFS peak ceiling →
  Opus 32 kbps, concatenated into packs (one per mission, two per station; each clip a whole Ogg stream decoded on
  demand). `--check` transcribes every clip with Whisper and flags a letter error rate over 12 %. In game: an LRU of
  decoded clips, a dialogue chain (high-pass, presence lift, gentle compression), the telephone band for distant
  speakers, a cabin early-reflection send in vehicles, and ducking of radio, ambience and vehicles while a line plays.

### UI and UX
- **HUD (DOM, updated only on change):** health, armour, weapon/ammo, money, heat badges, clock, mission text,
  subtitles, speedometer; rotating canvas minimap from a pre-rasterised map with blips, GPS route (A* on the road graph)
  and police search radius.
- **Screens:** full map (pan/zoom, waypoints, legend), main and pause menus, settings (presets + toggles, render scale,
  draw distance, audio buses, keyboard/gamepad rebinding), weapon wheel, loading screen + streaming indicator, CUFFED /
  FLATLINED, mission passed/failed banners.

### Debug and test hooks
- **Overlay (F3 or `?debug=1`):** FPS + frame-time graph, per-system timings, draw calls, triangles, entities, physics
  bodies, JS heap, streaming queue; toggles for physics draw, lane graph, ped paths, perception cones, vehicle telemetry.
- **Dev console (backtick):** spawn, give, time, weather, heat, teleport, mission, …
- **Test API:** `window.__HARBOR__` only in dev or `?test=1`. Tests send input through the real input layer via a
  virtual device, never via shortcuts that bypass systems.

## 4. Performance budgets (Medium, 1080p, Radeon 780M)
- Frame time average ≤ 16.6 ms, p95 ≤ 20 ms.
- Main thread ≤ 10 ms (simulation ≤ 5 ms, of which physics ≤ 2.5 ms).
- ≤ 1000 draw calls including shadows; ≤ 2.5M triangles.
- ≤ 150 active dynamic bodies.
- No allocations in hot paths; heap growth < 5 MB/s during a 60 s drive; tab < 1.2 GB.
- `npm run bench`: scripted flythrough + drive in headed Chromium on the GPU per preset → JSON results. Profile before
  optimising.

## 5. Testing strategy
- **Unit (Vitest, colocated `*.test.ts`):** pure logic of every system — core (RNG, bus, loop, ECS, pools, spatial
  hash), world gen (invariants, determinism hash, island connectivity), nav (lane graph, A*, signals, IDM), vehicles
  (tire, drivetrain, suspension), combat/police (spread, recoil, perception, morale, heat, witnesses), missions (runner),
  save (migrations), music (scales, determinism), occlusion rasteriser.
- **Physics integration (Vitest + Rapier in Node, `*.int.test.ts`):** vehicle handling harness (0–100, top speed,
  100–0, skidpad g, slalom, drift recovery, J-turn rollover, high-speed stability) per class against targets; character
  controller (steps, slopes, fall damage); ragdoll stability; projectiles.
- **Content:** every mission id reference resolves; vehicle/weapon definitions sane; **IP deny-list scan** of `src/`.
- **Playwright smoke (`/e2e`):** boot, spawn+walk, drive, shoot, save→reload→load, plus per-milestone tests. Every test
  asserts no console errors and a non-blank canvas. Screenshots → `test-results/screenshots/M<n>/`. Headless, Low
  preset, SwiftShader-safe flags.
- **Lint:** ESLint (typescript-eslint type-checked) + Prettier; dependency-cruiser layers + no cycles; `Math.random`
  banned; `TODO`/`FIXME` are lint errors.
- **CI:** `npm run ci` = typecheck → lint → test → build → e2e; `.github/workflows/ci.yml` runs the same steps as a
  `checks` job (typecheck, lint, test) and an `e2e` matrix of 10 Playwright shards (build + `--shard=i/10`; ~65–75 min on one
  SwiftShader worker of a GitHub runner did not fit a 30 min job). On CI Playwright has a 25 min `globalTimeout` and stops after 10 failures.

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Scope is enormous | Vertical slices; each milestone ships complete features; cut-backs recorded in §8 |
| Driving feel is subjective | Objective handling harness, live telemetry tuning, owner hand-test after M3 |
| Draw calls / skinning cost | BatchedMesh + multi-draw, LOD rings, kinematic far traffic, throttled far-ped animation, bench-checked budgets |
| GC hitches | Pools, scratch objects, SoA, heap-growth check in the bench |
| Rapier limits (joint limits, tunnelling) | Limited revolute joints where it matters, joint damping, CCD on fast bodies |
| Procedural city looks bland | Per-district style tables, palettes, signage, prop density, M8 lighting pass |
| Post FX too costly on iGPU | Half-res SSAO, SSR High-only, render-scale setting |
| WebGL in headless CI | SwiftShader flags, Low preset, small viewport; perf measured only by headed bench |
| Audio autoplay policy | Click-to-start screen; Playwright clicks it |
| Accidental IP overlap | Original names only + deny-list test |
| Long autonomous run loses context | Status table in README.md, commit per milestone, limitations in §8 |

## 7. Milestones and acceptance criteria
Every milestone ends with the same gate: `npm run ci` passes, Playwright smoke saves screenshots, README.md status
updated, commit `M<n>: …`, short report (what works, known-broken, how to hand-test).

**M0 — Scaffold, game loop, debug overlay, CI**
- Build: Vite + strict TS, folder layout, ESLint, Prettier, dependency-cruiser, Vitest, Playwright, CI workflow, git.
  Core: RNG, bus, fixed-step loop with interpolation, ECS + scheduler, pools, spatial hash, input action map (keyboard,
  mouse, gamepad, virtual device). Engine: renderer bootstrap with quality presets, Rapier init, debug overlay, dev
  console, test API.
- Accept: dev build shows a physics test scene (falling boxes) with the overlay; unit tests for every core module;
  Playwright boot test with screenshot and no console errors; `npm run ci` passes.

**M1 — Terrain, roads, buildings, streaming**
- Build: all of §3 World generation; basic sun, hemisphere light, single shadow, fog; free-fly debug camera; colliders
  on all static geometry.
- Accept: same seed → identical city (hash test); road graph connected across all 3 islands; no overlapping buildings
  or roads (invariant tests); free-fly over the whole city with no frame > 50 ms during streaming; Medium on the 780M
  averages ≥ 60 FPS in the flythrough bench (numbers recorded); screenshots of each district.

**M2 — Player controller, camera, animation**
- Build: all of §3 Player and characters; basic HUD for health and stamina; controls settings panel with rebinding.
- Accept: walk, sprint, crouch, jump, climb a 1.2 m wall, swim in the harbour; a 10 m fall hurts, 30 m kills; scripted
  camera-path test confirms no clipping through walls; Playwright spawn-and-walk test.

**M3 — Vehicles**
- Build: all of §3 Vehicles including boats; parked cars in streamed chunks; telemetry overlay.

| Class | 0–100 km/h | Top speed |
|---|---|---|
| Compact | 9–11 s | ≈ 165 km/h |
| Sedan / taxi | 8–9.5 s | ≈ 185 km/h |
| Sports | 3.8–4.8 s | ≈ 280 km/h |
| Muscle | 4.8–5.8 s | ≈ 250 km/h |
| Pickup | 8–10 s | ≈ 170 km/h |
| Van | 11–14 s | ≈ 150 km/h |
| Bus | 18–25 s | ≈ 110 km/h |
| Motorbike | 3.5–4.5 s | ≈ 230 km/h |
| Police | 5.5–6.5 s | ≈ 230 km/h |

  All classes: 100–0 braking 35–45 m (bus ≈ 60 m); skidpad 0.8–1.1 g (sports up to 1.25 g with downforce); drift
  recovery and J-turn tests pass.
- Accept: handling harness passes; no tunnelling at top speed; steal, carjack and hotwire flows; damage dents → fire →
  explosion; Playwright drive test. **Pause for the owner's hand-test.**

**M4 — Traffic and pedestrians**
- Build: all of §3 Traffic and pedestrians.
- Accept: 10-minute headless sim with no red-light running and no gridlock > 60 s; peds cross on walk signals and flee
  a gunshot event; car impact ragdolls a ped; density follows the hour and caps hold; bench with traffic within budget.

**M5 — Combat, weapons, enemy AI, ragdolls**
- Build: all of §3 Combat.
- Accept: all 9 weapons work with distinct handling; headshot multipliers apply; enemies take cover, flank and retreat
  in a test arena; ragdolls stable; gamepad lock-on works; Playwright shoot test.

**M6 — Wanted and police**
- Build: all of §3 Wanted and police.
- Accept: unwitnessed crime adds no heat; each level spawns its listed units; PIT, roadblocks and spike strips work
  (spikes deflate tires); helicopter searchlight tracks the player; evasion and Fresh Coat work; CUFFED and FLATLINED
  apply the correct penalties.

**M7 — Mission framework + missions 1–3**
- Build: DSL, runner, validator, mission markers, dialogue subtitles, checkpoints and retry, missions 1–3.
- Accept: runner unit tests; missions 1–3 completable by hand; Playwright starts mission 1 and completes its first
  objective.

**M8 — Day/night, weather, lighting, post-processing**
- Build: all of §3 Time, weather and lighting; graphics presets.
- Accept: screenshots for 4 times of day × 3 weather states; bench per preset, Medium within budget on the 780M.

**M9 — Audio engine + radio**
- Build: all of §3 Audio; babble voices on dialogue (replaced by rendered speech after M12; babble is the fallback).
- Accept: voice limiter holds; siren Doppler audible on a pass-by; music generator tests; Playwright confirms the
  AudioContext is running with no errors.

**M10 — Full HUD, menus, map, economy, save/load**
- Build: all of §3 UI and UX; shops, safehouses, garages, pickups, money; IndexedDB saves with migrations.
- Accept: Playwright save → reload page → load → state matches; migration fixture tests.

**M11 — Missions 4–10 + side activities**
- Build: rest of the story; every side activity.
- Accept: each mission completable by hand; runner tests with scripted event sequences per mission; activity scoring
  tested.

**M12 — Optimisation, polish, bug-bash, final playtest**
- Build: profile-driven optimisation to budgets, bug-bash, camera/feel/UI polish, README, Definition-of-Done checklist.
- Accept: every Definition-of-Done item verified; bench results recorded.

## 8. Known limitations (smaller but fully working versions)
- The police helicopter is AI-only; the player can't fly.
- Swimming is on the surface only.
- There are no interiors: shops and safehouses are doors on the sidewalk that open a menu (the game pauses inside); other buildings are solid.
- The rooms seen through windows are an interior-mapping effect in the facade shader: one box room per window cell with a few layouts per building type (office, home, shop, lobby), no people or moving objects; Low leaves them out (with road cracks, patches and manholes).
- Buildings can't be destroyed; props can be knocked over.
- Vehicle deformation is visual only; the collider stays convex.
- Passers-by who call for help or tell somebody off do it with gestures, without a voice; nobody steps out of a door; the player does not limp.
- SSR is on High only.
- Physics runs on the main thread.
- LOD changes pop (no cross-fade); rings and hysteresis keep them at a distance.
- Occlusion culling works per chunk piece (128 m), with nearly-rectangular buildings ≥ 14 m as occluders; it mostly helps at street level.
- Terrain surface types (lawn, lot paving, gravel) change on a 4 m grid inside blocks; kerbs and sidewalks hide the edges along streets.
- Generation is verified identical between Node and Chrome; other engines (Firefox, Safari) are not formally guaranteed identical transcendental Math results, so a city there could differ in rare details for the same seed.
- Bridges and the tunnel are always resident (not streamed); shop signs and billboards (~400) are all drawn by one instanced mesh.
- Foot IK corrects ankle height on kerbs, steps and slopes; feet do not tilt to match a slope.
- Ledge climbing covers 0.45–1.85 m on land (up to 4.6 m when pulling out of water); no ladders or vaults.
- The developer obstacle course (`course` command) is a test fixture floating in open water near the docks, not part of the city.
- Glass damage is per vehicle (intact → cracked → shattered), not per window.
- Motorbikes lean visually; the physics body stays upright. Riders thrown off in big crashes tumble as ragdolls.
- Boats: flat water in physics (no waves, no planing lift); boarding works from the water or right beside the hull.
- Curb parking uses a 2.1 m strip along each kerb of 9 m streets; their traffic lanes are narrowed to keep clear of it.
- NPC drivers of parked cars sit still with the engine running (they are carjack targets, not traffic).
- Traffic lights show the vehicle aspect only; pedestrian walk lamps are not drawn (people still obey the walk phase).
- Internal junction links (< 12 m) keep the painted stop line from the ground shader but have no stop of their own; their signal heads stay dark and pedestrians do not cross there. Unsignalled junctions inside a signalled cluster follow the shared controller without poles of their own.
- City-wide, beyond ~200 simultaneous cars two ring-road junction clusters saturate (waits over a minute); the in-game caps (≤ 45 cars around the camera) stay below that.
- Traffic has no motorbikes and no parking/unparking manoeuvres. A driver who is stuck in front of something backs out and drives round it; if that fails, the car is removed once out of view, or the driver gets out and leaves it there.
- Far (kinematic) traffic does not collide with other far traffic; it follows its lane model, which keeps the gaps.
- Pedestrians stay on the sidewalk graph (fleeing included; panicking people cross against the lights); they do not wander into park interiors. Some people punched by the player fight back with their fists (dock workers and the night crowd most often) and calm down once the player is gone; witnesses call the police (M6).
- Getting up after a ragdoll is a blend from the lying pose to standing (no dedicated get-up clip).
- The horn/siren key sounds the horn or, on emergency vehicles, toggles the light bar and siren (wail at speed, yelp when slow).
- Wheels can be torn off cars, not bikes; torn-off wheels are loose debris for 30 s.
- Combat AI moves without a navmesh: a grid A* around obstacles near the fighter (probes cached 8 s), so it stays on its own level — no ladders, jumps or climbing, and long detours around whole city blocks are not planned (it moves on from where it gets stuck).
- Gangs and the police fight the player only (never each other; civilians are hit by stray bullets, never targeted). Fighters drop their weapon (two magazines) and often cash, officers their weapon (one magazine); dropped pickups vanish after 45 s and at most 24 lie around at once.
- Hitboxes come from the last rendered pose (at most one frame old); far characters animate every few frames, so their limbs can be slightly off. Beyond 100 m a character is one capsule.
- Bullets do not pass through walls or vehicle bodies (only through vehicle windows to the people inside); they burst the tyres that they hit. Melee hits one person per strike.
- Bullet holes go on static world surfaces only (not on vehicles, props or people), in a ring buffer of 64 / 160 / 256 by preset.
- No shooting from vehicles (drive-bys) or while swimming or climbing; the weapon is put away.
- Player cover is wall-based (ray probes): slide along a wall, crouch behind low cover, stand or step out past a high cover edge to shoot. There is no blind fire and no automatic hop between covers.
- Gamepad lock-on targets people, not vehicles. Mouse soft assist (aim friction) is off by default (Settings → Gameplay).
- Molotov fire spreads over the ground only; it hurts people standing in it and sets vehicles over it alight, but people do not catch fire and flee burning.
- One point light is shared by every muzzle flash and grenade blast (the newest flash wins, a blast holds it).
- A driver killed at the wheel slumps in the seat and the car rolls to a stop; pulling the body out drops it as a ragdoll.
- Police helicopters are AI only: no collision, they cannot be shot down, and the marksman's shots come from the helicopter itself (no visible sniper).
- Spike strips are laid by roadblocks only (and the `spikes` command); far, kinematic traffic is not affected by them.
- Officers who get out of a car stay on foot (they do not get back in); deployed and roadblock cars are left behind and cleared once out of view. Officers on foot use the M5 local planner, so they do not chase across whole city blocks — new crews come by car instead.
- PIT attempts happen when a cruiser is lined up beside the target on a straight; cruisers do not plan a PIT through a corner. Boxing works on targets slower than 18 m/s.
- Fresh Coat is a marked bay on the street (a glowing column and ring at one street per island), not a garage building; driving in slowly resprays the car and also knocks out dents and fixes flat tyres.
- Police stations and hospitals are respawn points on the sidewalk with map blips; there are no station or hospital buildings.
- Security cameras watch some downtown street corners (one building in five); they cannot be shot out.
- Being cuffed has no cuffing animation: the player raises their hands until the screen fades; arrests in a vehicle pull the player out at once.
- The police bench (heat 5) still has 1–2 frames over 50 ms in its first seconds, as every unit spawns at once.
- A new game starts with $500; fines and bills never take money below $0. Money comes from missions, pickups and what people drop.
- A loaded game starts in free roam: a mission in progress is not saved (its checkpoint autosaves keep the position, the money and the story up to it).
- Only Mission 1 has cutscenes (camera shots, blocking, gestures) and a choice; in missions 2–10 dialogue plays as subtitles while you keep control. In a scene faces do not move and the lips stay still. All lines are spoken by pre-rendered synthetic voices. The voices are clear but recognisably synthetic and read every line in the same neutral-to-warm delivery (no shouting, fear or whispering); a line is one fixed clip, so repeats sound identical. A line added to a mission without running `npm run voices` falls back to babble (with a console warning) and fails the voice coverage test.
- Mission places are resolved per city seed and checked on the default seed; on another seed a mission whose places cannot be found is not offered (the console reports which).
- AI drivers in missions ignore traffic lights and never overtake: they brake for whatever is ahead, so they queue behind traffic waiting at a red light, and standing in front of an escorted vehicle stops it.
- Mission vehicles and people near the edge of the physics ring (about 150 m away on Low, 210 m on Medium) pause until you come closer, and they appear only inside it; a car you chase or escort keeps driving as long as you keep up.
- Rain falls everywhere near the camera, also under bridges and in the tunnel (splashes do land on roofs and bridges, not under them). Wet streets darken and turn glossy; cars and people do not look wet.
- Street lamp light is baked at load: a knocked-down lamp still lights the ground. Lamps light the ground, low walls, people and street furniture, not cars.
- Trees sway in the wind but their shadows do not; props have no wind besides trees.
- Headlight pools are flat quads at road level: they are cut off at kerbs and do not light walls, cars or people. Only running vehicles near the camera (120 m) cast beams; brake and tail lights glow without lighting anything.
- Lightning is a sky and ambient flash with no bolt geometry; its thunder rolls in after the flash (near or far by the strike's distance).
- Shadow cascades are two on every preset (the plan said 2/3/4): Low 110 m, Medium 200 m, High 320 m of shadows; aerial views of the far city have none.
- People cast sun shadows within 0.3 × the shadow distance of the camera and vehicles within 0.5 × (Medium: 60 m and 100 m); buildings, props and terrain over the whole distance.
- Shaders and the HUD's drawing pipelines are compiled behind the loading screen (about 1.4 s of the ~5 s load on the Radeon 780M, Medium). A shader or HUD effect added later must get a warm-up (`gfx.addWarmUp`, `ui/style-warm-up.ts`), or it compiles on first use and stalls that frame.
- Lit windows are a pattern in the building shader (about a quarter lit, warm or cool); they do not follow the hour beyond the night amount.
- Wet-road reflections (High) are screen-space: what is off screen is not reflected, and reflections fade at the screen edges.
- Ambient occlusion (Medium, High) is not masked behind transparent surfaces: glass, rain, smoke and headlight beams in front of a crease can look slightly darker.
- Vehicle shadows come from the whole body with its windows, also when the glass is shattered.
- Sound effects are synthesised at load, not streamed: about 185 sounds (~33 MB of buffers) are rendered before the city appears, which adds about a second to loading. Speech is the exception: 5 MB of Opus packs, a mission's pack fetched after load and a station's when it is tuned in, clips decoded on first use (about 150 s of decoded speech kept). Variety comes from up to four rendered variants per sound; footsteps have three per shoe type (trainers, hard soles) for each surface and gait, and also vary in pitch and level.
- Sound starts on the first click or key press (browser autoplay rules); until then the game is silent.
- Only the nearest 5 running vehicles have their own engine voice; every other car feeds one non-directional traffic bed whose level follows their count and distance. Engines have no Doppler; sirens do (three siren voices, nearest first).
- Occlusion is a single ray: one per gunshot or blast when it plays, and one per frame round-robin over the engine and siren voices. Rays test static world colliders, which exist only inside the physics ring (about 150 m on Low, 210 m on Medium); farther sounds get distance low-pass and delay but are never occluded. Sounds are occluded by buildings and terrain only, not by vehicles or props.
- Reverb spaces are guessed from three rays around the listener: open street, tunnel (roofed with walls close on both sides) and "interior" (any other roofed space — under a bridge or an overpass, since there are no enterable interiors yet).
- Footsteps play on the frame the animation puts a foot down (cycle phase 0 left, 0.5 right), so they are as precise as the frame rate (about 16 ms at 60 fps). NPC footsteps play for the first 6 walkers within 16 m. Surfaces: hard (asphalt, concrete, paving), gravel, grass, metal (steel) and wet paving in the rain; there is no wood, and shallow water at the shore sounds like the ground under it. Each set has three variants per shoe (trainers, hard soles), with pitch and level spread per step.
- Collision sounds come in four materials (metal in three sizes, glass, concrete, flesh); there is no wood or plastic.
- The radio plays only inside vehicles, the player's car; parked and traffic cars have no radio, and there are no radios in the world.
- The radio clock is the simulation clock since the page loaded: within a session re-tuning picks the station up mid-song, but every load starts the rotation from the same point, and the station does not follow the time of day.
- Radio music is synthesised live from oscillators, noise drums and a vinyl-crackle loop (no samples); songs are about 1.5–4 minutes. DJ links, idents and ads are spoken by rendered voices; the song names in a link are separate clips joined with short pauses, so they sound read from a list rather than said in one breath. Each station has a fixed pool of DJ lines and ads, so they repeat within an hour.
- Dialogue, DJ and ad voices are non-positional (2D) on the voice bus; a story character farther than 30 m (or not in the scene) is heard as a phone call. The radio, ambience and vehicles duck under mission dialogue.
- The engine synth uses an AudioWorklet; a browser without one (or a worklet load failure) keeps every other sound and drops engines to the traffic bed.
- On a software WebGL fallback (SwiftShader, no GPU) the Low preset draws about 5 frames a second at 720×405 and the simulation slows to about 0.4× real time (at most five fixed steps per frame), 0.2× on four CPU cores. The end-to-end tests (`?test=1` on a software renderer) therefore draw only some frames (`rendering/draw-pacer`): everything but the draw itself runs every frame, and a test that looks at the picture asks for a fresh one. Menus do not blur the game behind them there (`hc-software` on the page root): the blur, redone on the CPU every frame, held the title menu up for seconds per click.

(Updated as the build goes.)
- Saves live in this browser's IndexedDB (no cloud, no export). When the browser refuses storage, saving still works for the session and the slot list says so.
- The save format starts at v2: v1 is the first-draft format kept as the migration fixture (no v1 saves were ever released).
- Saving at a safehouse fills up health; the clock does not move on.
- Garages keep each car's model and colour, not its damage. A car taken out is a normal car (gone if destroyed or left far away); one bay per safehouse, three cars per garage. Police and mission vehicles and boats cannot be stored.
- The graphics preset changes at the next start; resolution scale and view distance change at once.
- The map is drawn once at load from the city layout: roads, blocks, buildings, parks and piers, not live traffic or knocked-over props. The GPS follows the traffic lanes (one-way streets included), also on foot.
- The weapon wheel slows the game to a quarter of normal speed (it does not pause); the mouse or the right stick points at a weapon.
- Outfits change the clothes (some add a cap) on the player's own body; they are not a disguise from the police.
- Stairs and lifts are a cut: the interact key at the door puts Cass on the roof (and back down). Buildings have no interiors.
- Mission helicopters fly in and land as scenery; reaching one ends that scene with a cut. The player still cannot fly.
- AI boats in missions steer straight between water waypoints (the route is checked to stay in open water); they do not avoid other boats.
- AI racers drive checkpoint to checkpoint along the traffic lanes and ease off near each checkpoint; there is no rubber-banding. A race is one job: leaving the car for 12 s ends it.
- Fares are strangers with random looks who do not talk; the tip comes from the time left. Night Watch sends one suspect car per call (faster and tougher each level); nobody bails out to fight.
- Mayhem crews and gang cars appear at the marker when the challenge starts; the medal comes from the time left.
- The Export Board matches the exact factory paint of a model (a Fresh Coat respray picks a new paint at random); it refuses wrecks and cars below 35 % engine health.
- Stashes lie on the ground in yards and lot corners (none on roofs). Their weapons are topped up each time a safehouse door is opened.
- Putting an overturned vehicle back is a guided motion, not physics: it takes 1–1.5 s, and nothing it touches on the way stops it. Damage stays as it was, except that lost wheels are back on.
- "Stuck" means 3.5 s on one pedal without getting 1.6 m; the player asks for help with the key, it never happens by itself. Pushing against a stopped car counts too, so the key can also be used to get past a jam.
- Vehicles that burn, are burnt out or are sinking are not put back. A mission vehicle at the bottom of the harbour counts as wrecked: the mission fails and restarts from the checkpoint.
- Somebody's locked car that lies where there is no room to stand it up stays there (the player is not moved to the road in a car they have not broken into).
- A sneak takedown needs a fighter who has not noticed you (idle or investigating), struck from behind with any melee attack; bosses survive it.
- A job in progress is not saved; records (best times, levels, medals, streaks), found Stashes and the Export Board round are.

## 9. Definition of Done (verified at M12)

Measured on the target laptop (Ryzen 7 8845HS, Radeon 780M for Medium, RTX 3050 Laptop for High, 1080p) while a
foreign background program kept about four of its sixteen threads busy for the whole session (see README
§Performance, where every run is listed). `npm run bench` writes each run's full JSON to `bench-results/` (kept
locally, not in the repository).

| # | Item | Evidence | Result |
|---|---|---|---|
| 1 | Every milestone's acceptance criteria (§7) | Each milestone's tests and recorded benchmarks (status table in README.md); the owner's driving hand-test after M3 | ✅ |
| 2 | Quality gate | `npm run ci`: typecheck (src, Node, e2e) → ESLint, Prettier, layer rules → 761 unit and physics tests → production build → 65 Playwright tests | ✅ (the full run passed 64 of 65: the new story-card test found the card's button below a 540 px window; the card now scrolls its stats list, and the M12 spec passes) |
| 3 | The whole game plays from start to finish | Every story mission and side activity is played headless on each test run, including a retry from every checkpoint. In the engine (Medium, Radeon 780M, production build, `mission start` + `mission skip` one objective every 4 s, the real actors, AI drivers, fighters, HUD and markers running): 9 of 10 missions passed with no console errors (the two rooftop fights with god mode, since the script does not shoot back); Wheelman failed by design ("You left the crew behind": skipping cannot put the player in the getaway car; the headless run plays it). Playwright: mission 1's first objective; the finale's pass → story-complete card → free roam | ✅ |
| 4 | No console errors | Every Playwright test asserts none; the in-engine playthrough and every benchmark logged none. The only console warning is the D3D compiler's note on the SMAA search loop in `postprocessing` (texture reads in a loop with `break`; harmless, its targets have no mipmaps) | ✅ |
| 5 | Frame time on Medium (780M): average ≤ 16.6 ms, p95 ≤ 20 ms | Uncapped runs: street walk 13.3–14.3 ms / p95 15.9–20.5, rush-hour traffic 10.6–12.7 / 14.2–15.2, flythrough 9.0 / 12.7. With vsync (90 Hz: frames take 11.1 or 22.2 ms): firefight 11.1 ms, police at heat 5 at night 15.2 ms | ✅ (one street run at p95 20.5 ms) |
| 6 | Main thread ≤ 10 ms | Flythrough 8.1 ms, firefight 3.2–4.2 ms, street with vsync 9.4 ms; under the foreign load the street walk and traffic read 9.9–12.7 ms and police at heat 5 10.7–14.1 ms (M11 under the same load: 12.7–18.9 ms) | ⚠️ met except at street level and in big pursuits under the foreign load |
| 7 | ≤ 1000 draw calls, ≤ 2.5M triangles | Medium at most 288 draws / 354k triangles (police); High at most 371 / 583k | ✅ |
| 8 | ≤ 150 active dynamic bodies | At most 50 awake (police at heat 5), 16–42 elsewhere | ✅ |
| 9 | Heap growth < 5 MB/s, tab < 1.2 GB | Heap −0.8…+0.7 MB/s over 70 s runs; the tab's renderer process 550–640 MB (the browser's GPU process: 690–940 MB on the Radeon's shared memory, ~330 MB on the RTX 3050) | ✅ |
| 10 | No compile stalls in play | Every benchmark lists shaders compiled while recording: none in any final run. Combat and police with vsync: 0 frames over 50 ms (the frame at t ≈ 31.7 s since M5 was the browser's first kill-marker pipeline) | ✅ |
| 11 | Saving and loading | Playwright save → reload → load → state matches; migration fixtures v1 → v2 | ✅ |
| 12 | Controls | Keyboard and mouse, gamepad, rebinding (M2, M10 tests); every menu navigable by keyboard and gamepad; every Playwright test plays through the virtual input device | ✅ |
| 13 | Same city everywhere | Layout hash in Node equals the browser's (M1 e2e) | ✅ |
| 14 | Original IP | Deny-list scan of `src/` (unit test) | ✅ |
| 15 | Code rules | Lint: no TODO/FIXME, no `Math.random`, no wall clock in sim code, layer rules without cycles | ✅ |
| 16 | Documentation | README.md (features, controls, developer tools, testing, performance, limitations), §8 known limitations, this checklist | ✅ |
| 17 | Final hand playtest | The owner's own playthrough | ⏳ for the owner |
