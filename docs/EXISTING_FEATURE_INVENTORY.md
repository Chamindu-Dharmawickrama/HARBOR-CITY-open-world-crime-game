# Existing feature inventory

State of the code: commit `68aca9c`, audited on 2026-12-23.

This document lists what the game contains today and how well each part works. The status describes behaviour, not the
existence of code. IDs such as K-02 are explained in `BUGS_AND_TECHNICAL_DEBT.md`.

| Status | Meaning |
|---|---|
| **Working** | Does what it should; no defect that a player would notice was found |
| **Partial** | Usable, with a limitation that players notice or that blocks the target |
| **Broken** | The code exists, the result is wrong in ordinary situations |
| **Missing** | Not there |

The letters behind the status say how it was checked: **T** automated test, **E** experiment of this audit, **P** play
session in the production build, **C** reading the code only.

File paths are relative to `src/`. "Depends on" names the systems a change would touch.

## Summary

| Category | Working | Partial | Broken | Missing | Rows |
|---|---|---|---|---|---|
| 1 Player and character | 10 | 3 | 1 | 2 | 16 |
| 2 Pedestrians and other people | 8 | 5 | – | 5 | 18 |
| 3 Vehicles and traffic | 16 | 6 | 2 | 4 | 28 |
| 4 World | 10 | – | 3 | 4 | 17 |
| 5 Physics and collision | 5 | 5 | 2 | – | 12 |
| 6 Combat, police and interaction | 12 | 1 | – | 3 | 16 |
| 7 Missions and activities | 8 | 2 | – | 1 | 11 |
| 8 Audio | 10 | 4 | – | 3 | 17 |
| 9 Camera | 4 | – | – | 2 | 6 |
| 10 Interface | 9 | 1 | – | 2 | 12 |
| 11 Time, weather and light | 6 | 2 | – | 2 | 10 |
| 12 Saves, state and stability | 5 | 2 | – | 3 | 10 |
| **All** | **103** | **31** | **8** | **31** | **173** |

Three observations:

- **All eight broken features are about bodies that touch each other or the ground:** getting up, roof landings, torn-off
  wheels, roofs, street furniture, roof equipment, people against vehicles, ragdolls in the air. Phase 1 deals with them,
  except for pitched roofs and breaking props (Phase 4).
- **Missions, interface, police, weapons, saves and the city itself are solid.** They need protection, not work.
- **What is missing is mostly reaction:** of people to events, of vehicles to the road surface, of sound to material.

## 1 Player and character

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Walk, run, sprint, stamina | Rapier character controller with a motor per character; 1.6 / 4.6 / 7.2 m/s | `characters/controller/character-motor.ts`, `characters/player/player-character.ts`, `characters/stats/vitals.ts` | **Working** (T, P) | Full speed in under 0.2 s feels weightless (C-04) | Physics, input |
| Jump, fall, fall damage | Motor modes ground and air; damage from impact speed | `character-motor.ts`, `vitals.ts` | **Working** (T) | – | Physics |
| Crouch | Lower capsule and own clips | `character-motor.ts` | **Working** (T) | – | Animation |
| Climb over walls | Ray probes, climb mode up to about 1.2 m | `character-motor.ts` | **Working** (T) | One clip for all heights | Animation |
| Swim, drown | Swim mode at the surface, 9 s of breath under water | `character-motor.ts`, `vitals.ts`, `game/scenes/vehicle-water.ts` | **Working** (T) | No diving | Water |
| Cover | Finds walls and low objects, peeks to shoot | `characters/player/player-cover.ts` | **Working** (T) | None known. Cover ends when what gave it is gone (S-02, fixed) | Physics, combat |
| Movement animation | Six synthesised gaits blended by speed, personal style | `characters/anim/gait.ts`, `animator.ts`, `blend-1d.ts`, `motion-style.ts` | **Partial** (T, P) | Sideways and backwards play the forward walk (C-03); no start, stop or turn (C-04) | Motor, combat |
| Foot placement | Two-bone inverse kinematics near the camera | `characters/rig/character-view.ts`, `characters/anim/ik.ts` | **Partial** (T) | Height only, no tilt on slopes (C-07) | Physics rays |
| Hit reactions | Jolt per body zone, stagger, collapse before death | `characters/anim/animator.ts`, `characters/npc/npc-character.ts` | **Working** (T) | – | Combat |
| Ragdoll | 11 bodies, capsules follow the pose at the moment of the hit | `characters/ragdoll/ragdoll.ts` | **Partial** (T, E) | No limits in ball joints, no muscle tone (C-02); drawn at 60 Hz (R-01) | Physics |
| Getting up | Lying pose blends to standing | `player-character.ts`, `npc-character.ts` | **Broken** (E, P) | Under the ground on slopes, inside cars (K-04) | Physics |
| Health, armour, healing | Pure functions over a vitals record | `vitals.ts` | **Working** (T) | – | Combat, shops |
| Injuries | – | – | **Missing** (C) | C-05 | Animation, AI |
| Death and respawn | FLATLINED screen, hospital, costs | `player-character.ts`, `game/scenes/police-setup.ts` | **Working** (T) | – | Police, economy |
| Outfits | Clothing and colours from the shop | `economy/outfits.ts`, `characters/rig/appearance.ts` | **Working** (T) | Changes looks only | Economy |
| Faces, lips, fingers | – | `characters/rig/skeleton-def.ts` | **Missing** (C) | No bones for them (C-06) | Bodies, dialogue |

## 2 Pedestrians and other people

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Population by district and hour | Five archetypes, density curve, caps 24 / 48 / 80 | `ai/pedestrians/crowd.ts`, `ai/density.ts`, `content/population.ts` | **Working** (T) | Weather has no influence (W-05) | Clock, quality |
| Routes to destinations | A* over the sidewalk graph, points of interest by kind | `ai/pedestrians/sidewalk-nav.ts` | **Partial** (T, E) | Leads through trees and lamps (N-03, W-03); not over the bridges (N-10) | City generator |
| Smooth walking | Path point ahead of the body, limited acceleration | `crowd.ts` | **Working** (T, P) | – | Motor, animation |
| Crossing the street | Waits for the signal or a gap | `crowd.ts`, `ai/traffic/signals.ts` | **Working** (T) | – | Traffic |
| Walking in pairs | Companion copies the route | `crowd.ts` | **Working** (T) | They do not talk | – |
| Avoiding other people | Sideways offset | `crowd.ts` | **Working** (T) | – | Spatial hash |
| Avoiding parked cars, walls | – | `crowd.ts` | **Missing** (E, P) | They push cars instead (K-03) | Physics |
| Jumping aside from cars | Time to impact below 1.1 s and in sight | `crowd.ts` | **Partial** (T, E) | Ends inside walls (N-03) | Vehicles |
| Fleeing from shots and explosions | Everyone in a radius flees or cowers | `crowd.ts` | **Partial** (T, P) | No senses, delay or variety (N-01); half run towards an attacker (N-04) | Combat events |
| Reacting to crashes, fires, bodies, fights, horns, drawn guns | – | – | **Missing** (C, P) | N-02 | Events |
| Fighting back | Some victims of punches turn into simple fighters | `ai/combat/enemy-manager.ts`, `game/scenes/enemy-setup.ts` | **Working** (T) | – | Combat AI |
| Being hit by a car | Thrown as a ragdoll, damage by speed | `crowd.ts`, `combat/vehicle-impacts.ts` | **Partial** (T, E) | Two rule sets (K-05), no effect on the car (K-07) | Physics |
| Witnesses call the police | Perception with line of sight, can be stopped | `police/witnesses.ts` | **Working** (T) | No phone gesture (C-06) | Police |
| Help for the injured, ambulance | – | – | **Missing** (C) | N-08 | – |
| Memory, relationships, moods | – | – | **Missing** (C) | N-01 | – |
| Voices | – | – | **Missing** (C) | A-02 | Audio |
| Appearing and disappearing | Rings around the player with a view test | `crowd.ts` | **Partial** (E) | 14 % of new people appear in view (N-09) | Camera |
| Variety of looks | Age, build, skin, hair, clothes from a seed | `characters/rig/appearance.ts`, `characters/rig/body/` | **Working** (T, P) | Every person is a unique mesh (R-08) | Memory |

## 3 Vehicles and traffic

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| 13 road vehicles, 2 boats | One definition per model, bodies generated in two levels of detail | `content/vehicles.ts`, `vehicles/body/` | **Working** (T, P) | – | – |
| Engine, gears, top speed | Torque curve, clutch, automatic and manual box | `vehicles/physics/drivetrain.ts` | **Working** (T) | – | – |
| Brakes, ABS, handbrake | Torque limits per axle | `vehicles/physics/chassis.ts` | **Working** (T) | – | Tyres |
| Reverse | Engages from standstill after a short press | `vehicles/sim/raycast-vehicle.ts` | **Working** (T) | – | – |
| Steering, stability control | Limit from tyre slip, brake intervention | `chassis.ts`, `raycast-vehicle.ts` | **Working** (T) | – | Tyres |
| Tyre model | Combined slip with a grip factor | `vehicles/physics/tire.ts` | **Working** (T) | – | – |
| Grip by surface and weather | – | `tire.ts` has the parameter | **Missing** (C) | V-07 | Surface lookup, weather |
| Roll, dive, suspension travel | Springs, dampers, anti-roll bars | `raycast-vehicle.ts` | **Partial** (T, E) | Too stiff: 0.5–1.2° per g (V-08) | Handling tests |
| Wheels and steering on screen | Bones of the vehicle mesh | `vehicles/body/vehicle-view.ts` | **Partial** (T, E) | Not interpolated (R-01) | Rendering |
| Overturning and recovery | Attitude detection, guided righting, tow to the road | `vehicles/recovery/` | **Working** (T) | Damage stays, AI cars use it too (P3-08) | Missions, traffic |
| Getting in and out, carjacking, hot-wiring, bailing out | Phases with walking, smashing the window, seat change | `vehicles/player/player-vehicle-controller.ts` | **Working** (T) | After a bail-out on a slope: K-04 | Characters |
| Crash damage | Contact force to health, glass, dents | `vehicles/damage/vehicle-damage.ts` | **Partial** (T, E, P) | Saturates at 43 km/h (V-02), one value (V-04) | Contacts |
| Damage from landing on the roof | – | `raycast-vehicle.ts` | **Broken** (E) | Cabin raises no contact (V-03) | Contacts |
| Dents | Vertices pushed in around the contact | `vehicle-damage.ts` | **Partial** (T, C) | Near mesh only, wrong shading (V-05) | Rendering |
| Wheels torn off | Loose wheel body | `vehicle-damage.ts` | **Broken** (E) | Never happens (V-01) | – |
| Doors, bonnet, bumpers coming loose | – | – | **Missing** (C) | V-05 | Bodies |
| Engine fire and explosion | Smoke, fire, fuse, chain reaction | `vehicle-damage.ts` | **Working** (T) | – | Effects |
| Tyres burst by spikes | Lower grip and radius | `police/spike-strips.ts`, `raycast-vehicle.ts` | **Working** (T) | Bullets do not burst tyres (F-05) | Police |
| Occupants hurt in a crash | Only motorbike riders are thrown | `player-vehicle-controller.ts` | **Missing** (C) | V-09 | Damage |
| Lights, indicators, horn, siren | Light codes in the mesh, beams at night | `vehicles/vehicle-manager.ts`, `rendering/effects/headlights.ts` | **Working** (T, P) | Light pools assume flat ground | – |
| Tyre marks, tyre smoke, dust, spray | – | – | **Missing** (C) | V-10 | Particles, decals |
| Motorbikes | Balanced by physics, visual lean | `raycast-vehicle.ts` | **Working** (T) | Lean not interpolated (R-01) | – |
| Boats | Buoyancy springs, stern thrust | `vehicles/sim/boat-sim.ts` | **Working** (T) | Flat water, no waves | Water |
| Sinking | Compartments flood, engine drowns | `vehicles/sim/hull-water.ts` | **Working** (T) | – | Water |
| Traffic: lanes, signals, junctions, lane change | Pure simulation, physical cars near the player | `ai/traffic/traffic-sim.ts`, `traffic-manager.ts` | **Working** (T) | No motorbikes, no parking or reversing | City generator |
| Traffic: obstacles | Circles along the path | `traffic-sim.ts`, `game/scenes/population-setup.ts` | **Partial** (E, C) | Ignores height (N-05) and many people (N-06), never passes a wreck (N-07) | Characters |
| Traffic: shots, sirens, knocks, carjacking | Flee, pull over, hazard lights, driver runs | `traffic-manager.ts` | **Working** (T) | Nobody gets out after a crash (N-08) | Events |
| Parked cars | Fixed spots with a deterministic model and lock | `vehicles/parked/parked-vehicles.ts`, `world/gen/parking.ts` | **Partial** (T, C) | Appear without a view test (N-09); pushed by people (K-03) | Streaming |

## 4 World

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Three islands with districts, hills, coast | Deterministic generator from a seed | `world/gen/city-layout.ts`, `world/gen/islands.ts` | **Working** (T) | – | – |
| Roads, ring road, two bridges, tunnel | Planar graph, chains, junctions | `world/gen/road-network.ts`, `road-topology.ts`, `nav.ts` | **Working** (T, P) | – | – |
| 1,261 buildings with rooms behind the glass | Lots, storeys, facade shader | `world/gen/buildings.ts`, `rendering/materials/facade-glsl.ts` | **Working** (T, P) | No interiors | – |
| Roofs | Flat with parapet, gable, sawtooth | `world/mesh/building-mesh.ts` | **Broken** (E, P) | Flat roofs collide 1.1 m too high (K-08), others not at all (K-09) | Missions |
| Enterable interiors | – | – | **Missing** (C) | Not planned so far | Everything |
| Streets: markings, cracks, manholes, puddles | Ground shader | `rendering/materials/ground-material.ts` | **Working** (P) | – | Weather |
| Street furniture | 12 kinds in one batch, five can be knocked over | `world/props/prop-library.ts`, `prop-manager.ts` | **Broken** (E, P) | Stops cars dead (K-02), nothing breaks (W-02), blasts ignore it (W-01) | Physics, damage |
| Trees | Generated crowns, sway in the wind | `world/props/tree-mesh.ts` | **Working** (T, P) | Stand in the walking line (W-03) | – |
| Signs and billboards | Texture atlas drawn at start | `world/props/sign-renderer.ts` | **Working** (P) | – | – |
| Harbour, sea bed, view under water | Water material, sea bed, murk, bubbles | `game/scenes/water-setup.ts`, `rendering/environment/underwater.ts` | **Working** (T) | No waves for physics | Weather |
| Parking lots, piers, containers | Generator and props | `world/gen/parking.ts`, `world/gen/props.ts` | **Working** (T) | – | – |
| Dock cranes, water tanks, roof units, billboard frames | Props without an entry in the physics table | `world/props/prop-library.ts` | **Broken** (C, P) | One passes through them (K-10) | Physics, jobs |
| Street lighting | Lamp light baked into a map | `rendering/environment/light-map.ts` | **Working** (T) | A fallen lamp still shines (W-02) | Props |
| Streaming | Three rings, workers, upload budget | `world/streaming/` | **Working** (T, P) | A crashed worker leaves holes (R-04); level changes pop | Workers |
| Destruction | – | – | **Missing** (C) | W-02 | Props |
| Lasting changes | – | `prop-manager.ts` | **Missing** (C) | Debris vanishes after 45 s, props never return | Saves |
| Animals | Calls only (birds, gulls, dogs) | `audio/synth/call-sounds.ts` | **Missing** (C) | – | – |

## 5 Physics and collision

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Fixed 60 Hz simulation | Accumulator, five steps at most | `core/loop.ts`, `physics/physics-world.ts` | **Working** (T) | Slow motion below 12 fps | – |
| Collision groups | Bit masks per kind | `physics/collision-groups.ts` | **Working** (T) | Vehicles keep Rapier's default solver groups (K-03) | – |
| Ground and building colliders | Triangle mesh per chunk, hull per storey | `world/mesh/ground-mesh.ts`, `building-mesh.ts` | **Partial** (T, E) | Roofs (K-08, K-09) | Streaming |
| Contact events | Force threshold, two handles, one number | `physics-world.ts` | **Partial** (E) | No direction, partner or sliding (K-01) | Damage, sound |
| People against vehicles | Kinematic capsules | `character-motor.ts`, `npc-character.ts` | **Broken** (E, P) | Infinite mass (K-03) | Crowd |
| Ragdoll budget | 5 or 8 at once | `npc-character.ts` | **Broken** (E) | Freezes bodies in the air (C-01) | – |
| Loose props and wheels | Dynamic bodies, limited number | `prop-manager.ts`, `vehicle-damage.ts` | **Partial** (T, E) | Start at rest after the hit (K-02) | – |
| Protection against tunnelling | Continuous collision detection | `raycast-vehicle.ts` | **Working** (T) | – | – |
| Rays and shape casts | Reusable results without allocation | `physics-world.ts` | **Working** (T) | – | – |
| Blast forces | Vehicles and people by distance | `combat/explosions.ts`, `vehicle-damage.ts` | **Partial** (T, C) | Not on props (W-01) | – |
| Buoyancy | Columns per hull, ragdolls float | `hull-water.ts`, `boat-sim.ts`, `ragdoll.ts` | **Working** (T) | – | Water |
| Interpolated display | Previous and current pose | `ecs/transform.ts`, `rendering/render-sync.ts` | **Partial** (T, E) | Bodies only (R-01) | Rendering |

## 6 Combat, police and interaction

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Nine weapons, inventory, reload | Data plus state machine | `content/weapons.ts`, `combat/weapons/` | **Working** (T) | – | – |
| Aim, spread, recoil, lock-on, aim assist | Pure functions, gamepad support | `combat/aim/lock-on.ts`, `combat/player/player-combat.ts` | **Working** (T) | – | Camera |
| Hit zones | Analytic capsules per bone | `combat/hitboxes/`, `combat/hitscan.ts` | **Working** (T) | Posed from the drawn skeleton (R-02) | Animation |
| Grenades, Molotov cocktails, fire | Projectiles, fire field | `combat/projectiles/`, `combat/fire/` | **Working** (T) | Grenades drawn at 60 Hz (R-01) | – |
| Explosions | Damage and push by distance | `combat/explosions.ts` | **Partial** (T, C) | Props ignore them (W-01) | Props |
| Melee and sneak takedown | Combos, bat, attack from behind | `combat/melee.ts` | **Working** (T) | No block, dodge or grab (C-08) | Animation |
| Bullet penetration, shooting tyres | – | – | **Missing** (C) | F-05 | Materials |
| Shooting from a vehicle | – | – | **Missing** (C) | – | Driving, animation |
| Fighters: perception, cover, flanking, retreat, surrender | State machine with scored tactics | `ai/combat/` | **Working** (T) | Only the player is a target; no dodging of cars (F-02) | – |
| Fights between factions | – | `ai/combat/enemy-manager.ts` | **Missing** (C) | F-02 | – |
| Heat, search area, evasion | Six levels, sightings | `police/wanted.ts` | **Working** (T) | Blame by distance (F-03) | Events |
| Patrols, pursuit, ramming, roadblocks, spikes | Drivers with route planning | `police/police-manager.ts`, `pursuit-driver.ts`, `roadblocks.ts` | **Working** (T) | Crews are swapped (F-01) | Traffic |
| Helicopter with searchlight | Flight path model | `police/helicopter.ts` | **Working** (T) | Cannot be hit (F-04) | – |
| Arrest, fines, hospital | CUFFED and FLATLINED rules | `police/arrest.ts` | **Working** (T) | – | Economy |
| Respray against heat | Fresh Coat shops | `police/fresh-coat.ts` | **Working** (T) | – | Vehicles |
| Doors, shops, prompts, pickups | One interact key with prompts | `game/scenes/economy-setup.ts`, `ui/hud/place-prompt.ts` | **Working** (T) | – | – |

## 7 Missions and activities

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Ten story missions | Data, runner, stage | `content/missions/`, `missions/mission-runner.ts`, `mission-stage.ts` | **Working** (T) | Real physics is tested in parts only (Q-03) | Everything |
| Checkpoints, failure, retry | Snapshot by step | `mission-runner.ts` | **Working** (T) | – | Saves |
| Choices with consequences | Two options, stored | `mission-runner.ts`, `game/scenes/cutscene-setup.ts` | **Working** (T) | Mission 1 only | – |
| Cutscenes | Shots as data, camera collision | `missions/shot-camera.ts`, `game/scenes/cutscene-camera.ts` | **Partial** (T) | Mission 1 only; mouths do not move (C-06) | Animation |
| Missions survive overturned cars | Climb out, push, replace | `missions/rollover.int.test.ts`, `mission-stage.ts` | **Working** (T) | – | Recovery |
| Taxi, courier, vigilante jobs | Generated from the city | `missions/activities/` | **Working** (T) | – | Runner |
| Races and Mayhem challenges | Three routes, six challenges | `missions/activities/race.ts`, `mayhem.ts` | **Working** (T) | – | Runner |
| Export orders, 50 stashes | Seeded orders, collectables | `economy/export-board.ts`, `economy/stashes.ts` | **Working** (T) | – | Saves |
| Shops, safehouses, garages | Data and menus | `economy/`, `game/scenes/economy-setup.ts` | **Working** (T) | Garage stores model and colour only (M-04) | Saves |
| Statistics | Counters | `economy/play-stats.ts` | **Partial** (T, C) | People killed by cars are not counted (M-04) | Events |
| Random events in the city | – | – | **Missing** (C) | N-08 | – |

## 8 Audio

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Engines | Physical model in a worklet, five voices | `audio/synth/engine-dsp.ts`, `audio/voices/engine-voices.ts` | **Working** (T) | No Doppler (A-05) | Telemetry |
| Traffic noise | One bed for all other cars | `game/audio/vehicle-sounds.ts` | **Working** (T) | – | Traffic |
| Tyres and road | One squeal, one road loop | `vehicle-sounds.ts` | **Partial** (C) | Same on every surface (A-03) | Surface |
| Crashes | Metal samples by size | `game/scenes/audio-setup.ts`, `audio/synth/impact-sounds.ts` | **Partial** (C, P) | No material, no scale above 30 km/h (A-01) | Contacts |
| Scraping | – | – | **Missing** (C) | A-01 | Contacts |
| Breaking glass | Only when the player smashes a window | `audio-setup.ts` | **Partial** (C) | Silent in crashes (A-04) | Damage |
| Brakes, suspension, body falls, props | – | – | **Missing** (C) | A-04 | Events |
| Footsteps | In phase with the gait, five surfaces | `game/audio/footsteps.ts` | **Partial** (T, E) | Wrong surface on roads (W-04), not the nearest people (A-06) | Animation |
| Weapons, ricochets, explosions | Recipes with distance delay and filter | `audio/synth/weapon-sounds.ts` | **Working** (T) | – | – |
| Ambience and weather | Mix by district, hour, weather, traffic | `audio/ambience/` | **Working** (T) | Not from the people around | – |
| Radio | Three stations, generated songs, presenters | `audio/music/` | **Working** (T) | Player's car only | – |
| Spoken dialogue | 737 rendered clips | `audio/voice/`, `game/voice/` | **Working** (T) | – | Missions |
| Voices of civilians, drivers, officers | – | – | **Missing** (C) | A-02 | – |
| Sirens with Doppler effect | Three voices | `audio/voices/siren-voices.ts` | **Working** (T) | Only sirens have it (A-05) | – |
| Position, occlusion, reverb | HRTF nearby, rays, three spaces | `audio/spatial/`, `game/audio/listener-space.ts` | **Working** (T) | Buildings only | Physics |
| Mixer, volume per channel | Buses, ducking, limiter | `audio/mix/mixer.ts` | **Working** (T) | – | Settings |
| Interface sounds | Synthesised cues | `audio/synth/ui-sounds.ts` | **Working** (T) | – | – |

## 9 Camera

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Third-person camera | Orbit with collision, audited every frame | `rendering/camera/orbit-camera.ts` | **Working** (T, P) | – | Physics |
| Aiming and scope | Over the shoulder, zoom | `characters/player/player-systems.ts` | **Working** (T) | – | Combat |
| Vehicle cameras | Near, far, bonnet, interior | `rendering/camera/chase-camera.ts` | **Working** (T, P) | Bonnet view stays level in a rollover (R-07) | Vehicles |
| Cutscene camera | Framing rules, avoids walls | `game/scenes/cutscene-camera.ts` | **Working** (T) | – | Missions |
| Reaction to crashes and blasts | – | – | **Missing** (C) | R-07 | Impacts |
| Field of view, motion options | – | `save/settings-store.ts` | **Missing** (C) | – | Settings |

## 10 Interface

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Health, armour, breath, money, clock | DOM | `ui/hud/player-hud.ts` | **Working** (T, P) | – | – |
| Speedometer | SVG dial per model | `ui/hud/speedometer.ts` | **Working** (T, P) | – | Vehicles |
| Crosshair, ammunition, hit marks | DOM | `ui/hud/combat-hud.ts` | **Working** (T) | – | Combat |
| Heat badges, search hints | DOM | `ui/hud/heat-hud.ts` | **Working** (T) | – | Police |
| Minimap and map with route | Canvas, lane routing | `ui/map/`, `game/scenes/map-setup.ts` | **Working** (T, P) | – | Traffic lanes |
| Mission display and subtitles | DOM | `ui/hud/mission-hud.ts` | **Working** (T) | Fixed size | Missions |
| Title, pause, settings, load, statistics | One host, one screen at a time | `game/menu-host.ts`, `ui/menus/` | **Working** (T) | – | Saves |
| Key binding | Rebinding with conflict check | `ui/menus/controls-panel.ts`, `core/input/bindings.ts` | **Working** (T) | – | Input |
| Gamepad | Play, menus, weapon wheel | `core/input/gamepad-device.ts`, `ui/menus/menu-navigator.ts` | **Working** (T) | Tested with a virtual pad only; no vibration (R-07) | – |
| Loading and error screens | DOM | `ui/loading-screen.ts`, `ui/fatal-error.ts` | **Partial** (T, C) | Any error ends the game (R-03) | – |
| Accessibility options | Subtitles and hints on or off | `ui/menus/settings-panel.ts` | **Missing** (C) | No text size, colour or motion options | – |
| Other languages, touch control | – | – | **Missing** (C) | Texts are written in the code | – |

## 11 Time, weather and light

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Day and night | Sun and moon from hour and day | `core/celestial.ts`, `core/time-of-day.ts` | **Working** (T) | – | – |
| Sky, stars, clouds, fog | One model for all colours | `rendering/environment/sky-model.ts`, `sky-dome.ts`, `height-fog.ts` | **Working** (T, P) | – | – |
| Clear, overcast, rain, storm, fog | Blended states, automatic cycle | `core/weather.ts` | **Working** (T) | – | – |
| Rain, wet ground, puddles | Particles, shared uniforms | `rendering/environment/rain.ts`, `rendering/materials/glsl.ts` | **Partial** (T, C) | Also under bridges (W-06) | – |
| Lightning and thunder | Seeded strikes, delayed sound | `core/weather.ts` | **Working** (T) | – | Audio |
| Shadows | Two cascades, range by kind | `rendering/shadow-depth.ts` | **Working** (T) | Tree shadows do not sway | – |
| Reflections on wet streets | Screen-space effect | `rendering/post/wet-reflections-effect.ts` | **Working** (C) | High only | – |
| Lit windows, shop hours | Night factor in the facade shader | `facade-glsl.ts` | **Partial** (C) | Do not follow the hour (W-05) | – |
| Influence on driving | – | – | **Missing** (C) | V-07 | Vehicles |
| Influence on people | – | – | **Missing** (C) | W-05 | Crowd |

## 12 Saves, state and stability

| Feature | Implementation | Relevant files | Status | Limitations | Depends on |
|---|---|---|---|---|---|
| Three slots and automatic save | IndexedDB, memory as a fallback | `save/save-store.ts`, `game/save-service.ts` | **Working** (T) | – | – |
| Migration and repair of old saves | Ordered steps with fixtures | `save/save-migrations.ts` | **Working** (T) | – | – |
| Saved content | Position, money, weapons, outfits, missions, stashes, garages, hour, weather, statistics | `save/save-game.ts` | **Partial** (T, C) | Not: heat, day, current car and its damage, knocked props (M-04) | – |
| Settings | Versioned, localStorage | `save/settings-store.ts` | **Working** (T) | – | – |
| Entities and components | Structure of arrays, cached queries | `ecs/world.ts` | **Working** (T) | Most state lives in managers | – |
| Event bus | Typed, queued | `core/events.ts` | **Partial** (T, C) | Payloads without context (K-01) | All |
| Reproducible city | Seed, hash compared in browser and Node | `world/gen/city-layout.ts` | **Working** (T) | – | – |
| Behaviour after an error | Error page | `core/loop.ts` | **Missing** (C) | R-03 | – |
| Behaviour after a lost graphics context | – | `rendering/game-renderer.ts` | **Missing** (P) | R-10 | Rendering |
| Automatic quality | – | `rendering/quality.ts` | **Missing** (C) | R-06 | Rendering |
