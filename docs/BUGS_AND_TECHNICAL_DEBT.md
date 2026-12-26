# Bugs and technical debt

State of the code: commit `68aca9c`, audited on 2026-12-23. Nothing in the game was changed for this audit.

This document lists 82 findings: 76 from the audit, five that turned up while Phase 1 was tested (W-07 to W-09, R-11, R-12)
and one from Phase 2 (N-12).
Each one has an ID that the other audit documents use as well. A finding says what happens, why, which component is
responsible, what else it affects, how to fix it, and what could go wrong with the fix. Suspicions and what became of them
are kept apart, and so are suspicions that turned out to be wrong.

## How to read this

| Label | Meaning |
|---|---|
| Confirmed (code) | Follows from the source, traced from cause to effect |
| Confirmed (test) | Measured with the unmodified source in a headless physics run (experiments E1–E53, see the appendix) |
| Confirmed (play) | Also seen in the real production build, driven through its test API |
| Suspected | Plausible from the code, not reproduced |

| Severity | Meaning |
|---|---|
| Critical | Breaks what a player expects in ordinary play, and other work depends on it |
| High | Often visible, or blocks the planned improvements |
| Medium | Noticeable, limits realism |
| Low | Rare or cosmetic |

IDs: **K** collisions, **V** vehicles, **C** characters, **N** people and traffic behaviour, **F** fighting and police,
**W** world, **A** audio, **R** rendering, loop and performance, **M** missions, saves and structure, **Q** quality
assurance. `P1-07` is a task in `MASTER_DEVELOPMENT_ROADMAP.md`. `REG-K02` is the regression test for finding K-02 in
`TESTING_AND_QUALITY_ASSURANCE_PLAN.md`; every finding has one with the same number. "Done" behind a task means that the
finding is fixed; its text below still describes the state at the audit.

## Overview

| ID | Finding | Severity | Status | Task |
|---|---|---|---|---|
| K-01 | A contact reaches the game as two handles and one number | **Critical** | code, test | P1-02, done; P5-08 |
| K-02 | A litter bin stops a car dead | **Critical** | test, play | P1-07, done |
| K-03 | People on foot stop, push and wreck cars | **Critical** | test, play | P1-03, P2-03, done |
| K-04 | People get up under the road or inside a car | High | test, play | P1-05, done |
| K-05 | Two different systems decide what happens when a car hits a person | High | code | P1-04, done |
| K-06 | One of them has its approach test reversed | Medium | test | P1-04, done |
| K-07 | Hitting a person does nothing to the vehicle | Medium | test | P1-04, done |
| K-08 | Every flat roof collides 1.1 m above the drawn roof | High | test, play | P1-11, done |
| K-09 | Pitched and sawtooth roofs have no collider | Low | test | P4-07 |
| K-10 | One walks and drives through dock cranes and roof equipment | Medium | play | P1-11, done |
| K-11 | A flat wall stops a car that slides along it | High | test | P3-02, done |
| K-12 | The police cars of a roadblock fly into the air | High | test, play | P3-03, done |
| K-13 | Traffic lights and bins stand in the way of the traffic | Medium | test | P3-08, done |
| K-14 | Some ways through junctions cannot be driven | Medium | test | P3-08, done |
| K-15 | Cars of the traffic do not see each other where two junctions, a turn or an overtaking car meet | Medium | test | P3-08, done |
| K-16 | A wedge of open ground, 12 cm high, between two junctions | Low | test | open |
| V-01 | Wheels never come off | Medium | test | P1-08, done |
| V-02 | Damage saturates at walking-to-town speeds | High | test, play | P1-08, done |
| V-03 | Landing on the roof does no damage | High | test | P1-08, done |
| V-04 | One health value for the whole vehicle | Medium | code | P3-03, done |
| V-05 | Dents show only up close and with wrong shading | Medium | code | P3-04, done |
| V-06 | Damage is placed with the drawn pose and one arbitrary contact point | Medium | code | P1-08, done |
| V-07 | Surface and weather do not change grip | High | code | P3-01, done |
| V-08 | Bodies hardly roll or dive | Medium | test | P3-02, done |
| V-09 | Crashes never hurt the people inside | Medium | code | P3-05, done |
| V-10 | No tyre marks, tyre smoke, dust, spray or scrape sparks | Medium | code | P3-06, done |
| V-11 | Recovery repairs wheels; only the player's car can be "stuck" | Low | code | P3-08, done |
| V-12 | Wheels push nothing and do not feel props | Low | code | P3-08, done |
| V-13 | The driver's shoes stick out under the floor of the car | Low | play | P3-08, done |
| V-14 | The hands of a motorbike rider are beside the tank, not on the handlebar | Low | play | open |
| C-01 | The ragdoll limit freezes people in mid-air | High | test | P1-06, done |
| C-02 | Ragdolls are limp and their ball joints have no limits | Medium | code | P2-07, done |
| C-03 | Locomotion knows the speed but not the direction | High | code | P2-05, done |
| C-04 | No turning on the spot, starting or stopping | Medium | code | P2-06, done |
| C-05 | Nobody can be injured | Medium | code | P2-08, done |
| C-06 | Small repertoire, no faces or fingers | Medium | code | P2-09, done; faces and fingers open |
| C-07 | Feet follow the height of the ground, not its slope | Low | code | P2-06, done |
| C-08 | Player melee is thin | Low | code | P2-11 |
| C-09 | A wall does not take away the speed of a person who runs into it | Low | test | P2-06, done |
| N-01 | Civilians react to a radius, not to what they notice | High | code, play | P2-01, P2-02, done |
| N-02 | Civilians ignore crashes, fires, bodies, fights, horns and drawn guns | High | code, play | P2-01, P2-02, done; P5-02 |
| N-03 | Dodging, fleeing and walking go through solid things | High | test | P2-03, done |
| N-04 | Victims run towards their attacker half of the time | Medium | test | P2-04, done |
| N-05 | Traffic ignores height | Medium | test | P1-12, done |
| N-06 | Traffic does not brake for officers, enemies, story characters or ejected drivers | High | code | P1-12, done |
| N-07 | Traffic never drives round a wreck | High | test | P5-03 |
| N-08 | A crash has no aftermath | High | code | P5-01 to P5-04 |
| N-09 | People and parked cars appear in view | Medium | test | P2-10, done |
| N-10 | The three islands have separate sidewalk networks | Low | test | P4-07 |
| N-11 | Around some blocks people walk on the edge of the kerb | Low | test | P4-07 |
| N-12 | Who was run over and got up stands there for ever | Medium | test | P2-08, done |
| F-01 | Police crews are swapped when they get out | Medium | code | P2-10, done; P5-07 |
| F-02 | Fighters and officers only know the player and do not dodge cars | Medium | code | P5-06 |
| F-03 | The player is blamed for any vehicle hit within 8 m | Medium | code | P1-04, done; P5-05 |
| F-04 | Police helicopter and cameras cannot be hit | Low | code | P4-07 |
| F-05 | Bullets never go through anything, and only spikes burst tyres | Low | code | P3-03 (tyres), done; P5-09 |
| W-01 | Blasts and bullets move only vehicles and people | High | code | P4-02 |
| W-02 | Twelve kinds of props, five can be knocked over, none breaks | Medium | code | P4-01, P4-03 to P4-05 |
| W-03 | Trees and lamps stand in the walking line | Medium | test, play | P2-03, done; P4-04 |
| W-04 | The surface lookup returns grass or plaza on roads | Medium | test | P1-12, P3-01, done |
| W-05 | Weather and time of day change only looks and sound | Medium | code | P4-08 |
| W-06 | It rains under bridges and in the tunnel | Low | code | P4-06 |
| W-07 | Junctions on slopes meet their roads with a step of up to 2.5 m | High | test, play | P1-16, done |
| W-08 | Walls of the tunnel, bridge sides and waterfront kerbs cannot be seen from the road | Medium | test, play | P1-16, done |
| W-09 | Roads lie level across a slope, so kerbs are up to 0.7 m high | Low | test | P4-07 |
| A-01 | The crash sound knows neither material nor scale nor scraping | High | code | P6-01, P6-02 |
| A-02 | No human voice outside scripted dialogue | High | code | P6-03 |
| A-03 | One skid loop and one road loop for everything | Medium | code | P6-04 |
| A-04 | Many events are silent | High | code | P1-08 (glass), done; P6-05 |
| A-05 | No engine Doppler, one horn per class, one fire loop | Low | code | P6-06 |
| A-06 | Footsteps come from the first six walkers in a list, not the nearest | Low | code | P1-12, done |
| R-01 | Wheels, ragdolls and thrown objects are drawn at the raw 60 Hz pose | High | test | P1-09, done |
| R-02 | Rules read the drawn pose | Medium | code | P1-09, done |
| R-03 | One exception in any system stops the game for good | High | code | P1-10, done |
| R-04 | A crashed mesh worker leaves holes in the city | Medium | code | P1-10, done |
| R-05 | Half of the main thread goes into draw submission; street level has little reserve | High | measured | P1-14, done; P7-01 |
| R-06 | Quality never adapts to the machine | Medium | code | P7-02 |
| R-07 | Crashes and blasts do not move the camera or the controller | Medium | code | P3-07, done |
| R-08 | Every person has a unique mesh | Medium | code | P7-03 |
| R-09 | Small avoidable costs | Low | code | P7-04 |
| R-10 | A lost graphics context leaves a white screen while the game runs on | Medium | play | P1-10, done |
| R-11 | The first car of each model is built in the frame in which it appears | Medium | measured | P1-17, done |
| R-12 | Prepared shaders are thrown away again and compiled during play | Medium | measured | P1-17, done |
| M-01 | The ram threshold in missions never matters | Low | code | P1-10, done; P5-08 |
| M-02 | An unknown place ID throws inside the loop | Low | code | P1-10, done |
| M-03 | Seven files between 1,000 and 1,800 lines carry most of the wiring | Medium | measured | P7-05 |
| M-04 | Gaps in saves and statistics | Low | code | P4-05, P5-05 |
| Q-01 | No tests where the worst bugs are | High | code | P1-01, done |
| Q-02 | No benchmark for crashes, panic or cutscenes | Medium | code | P1-13, done |
| Q-03 | Browser tests run only on a software renderer at Low | Low | code | P7-08, P7-09 |

3 Critical, 23 High, 36 Medium, 19 Low.

## Symptoms and where they come from

| What a player sees | Cause |
|---|---|
| Characters shake | Not in normal walking: 22 recordings in the real build show no heading reversals and no vertical jitter. Ragdolls and wheels do judder on screens that do not run at 60 Hz (R-01) |
| Characters move unnaturally | Sideways and backward movement plays the forward walk (C-03); no start, stop or turn animations (C-04); people walk through trees and lamps (N-03, W-03) |
| Characters get stuck | They stand up inside vehicles or under the ground (K-04), or push against a car that blocks the sidewalk (K-03) |
| Characters disappear | Removal by distance, even in view, beyond 95–135 m for civilians and 160 m for officers (N-09, F-01). Not observed at normal travel speed; appearing in view was |
| Characters behave unrealistically | Reactions are radius checks without senses, delay or memory (N-01), and most events have no reaction at all (N-02, N-08) |
| Cars stop as if they hit a wall | Street furniture is a fixed collider until after the hit (K-02) |
| Cars look new after a crash | Dents only on the near mesh (V-05); wheels never come off (V-01); no scrape marks or sparks (V-10) |
| Crashes sound alike | One size-based metal sound, no material, no scraping (A-01) |

## The twelve root causes

Most findings are symptoms of a small number of design decisions. Fixing the causes in this order removes the largest
number of symptoms per change.

| # | Root cause | Findings |
|---|---|---|
| 1 | Contacts carry no context, and damage is computed from the solver force of a single step | K-01, V-01, V-02, V-03, V-06, A-01, F-03, M-01 |
| 2 | Several authorities move or hit characters: kinematic capsules with infinite mass, two box tests, and a get-up that checks neither ground nor free space | K-03 to K-07 |
| 3 | Props are fixed first and loose afterwards, so they absorb the whole hit | K-02, V-12 |
| 4 | The drawn pose and the physics pose are mixed | R-01, R-02, V-06 |
| 5 | Civilians have no perception, memory or personality | N-01, N-02, N-04, N-08 |
| 6 | Budgets and removal go by count and distance, not by what the player sees | C-01, N-09, F-01 |
| 7 | The world is treated as flat | K-04, N-05, W-04 |
| 8 | The body is tuned stiff, and tyres do not know the surface | V-07, V-08 |
| 9 | Sound and effects are attached to the vehicle only | A-01, A-04, V-10, R-07 |
| 10 | Animation gets a single speed number | C-03, C-04 |
| 11 | World objects are outside the event chain | K-10, W-01, W-02, N-07 |
| 12 | Very large wiring classes and no fault isolation | R-03, R-04, R-10, M-03 |

---

## Critical findings

### K-01 · A contact reaches the game as two handles and one number

**Critical** · Confirmed (code, test) · Fix: P1-02, last listeners in P5-08 · Test: REG-K01

**What happens.** One crash raises several events: one to four in most wall tests, up to eleven in the longest ones.
Every listener decides for itself which of them belong together, and none of them knows what was hit, from which
direction, or whether the bodies were sliding along each other.

**Why.** `PhysicsWorld.step()` in `src/physics/physics-world.ts` reads only `totalForceMagnitude()` from Rapier's
contact-force event and calls `ContactForceListener(collider1, collider2, magnitude)`. The bus event `vehicle:impact`
in `src/core/events.ts` carries a vehicle, a force and a point. Five listeners then apply five rules: `VehicleDamage`
uses a window of 0.3 s, the crash sound in `src/game/scenes/audio-setup.ts` 0.25 s, `MissionStage.rammed()` 0.6 s,
`TrafficManager.onImpact()` and `PlayerVehicleController.onImpact()` none.

**Responsible.** `PhysicsWorld`, the payload of `vehicle:impact`, and `VehicleDamage`, which is the only component that
turns forces into events. Only the main collider of a vehicle and the knockable props ask for contact events; cabins,
people and debris do not.

**Also affected.** Damage, props, glass, sound, particles, traffic, missions and crime attribution. This is the common
cause behind V-01, V-02, V-03, V-06, K-07, W-01, A-01, A-04, N-08 and F-03.

**Fix.** Pass a contact record instead of a number, and add one resolver that merges the contacts of a pair of bodies
into one impact (both bodies, their materials, strongest point, normal, approach speed, slide speed, impulse, change of
velocity) and one scrape that lasts as long as they slide. Damage, props, glass, sound, effects, traffic and AI all
listen to the same impact. The data is there: in a prototype on the unmodified source, Rapier 0.21 delivered the
direction, five contact points, and impulses whose sum matches the lost momentum within 0.3 % (E51). One gap: the
tangent impulses read zero although friction acts, so the slide speed has to come from the velocities of both bodies.

**Risk.** Every damage number changes its meaning, so the change must land together with the calibration in V-02. Keep
`vehicle:impact` as a derived event until the last listener has moved.

**Added in P1-02.** The first step of a crash carries 95 % or more of the change of speed, so the impact can be reported
at first contact. Against triangle meshes (the ground, bridges) Rapier solves joined manifolds: their points come
without impulses, and only the force event knows the force. The resolver therefore takes the force from the event and
the points from the manifolds.

### K-02 · A litter bin stops a car dead

**Critical** · Confirmed (test, play) · Fix: P1-07 · Test: REG-K02

**What happens.** Every knockable prop stops a 1,480 kg sedan at any speed. In the real build the car hit a lamp at
58 km/h and stood still one simulation step later: engine health fell from 1,000 to 600 and all windows shattered. A
25 kg litter bin did exactly the same. The headless run gives the same result for bin, bench, hydrant, lamp and traffic
light at 28, 49 and 79 km/h (E9, E35). At full throttle the car needs about 2.8 s to get back to 34 km/h.

**Why.** `PropManager.addColliders()` creates a fixed cuboid. When the contact force passes `knockForce`,
`PropManager.knock()` replaces it with a dynamic body, but only in the `postPhysics` phase of the same step. By then
the solver has already stopped the car against an immovable object. The new body starts at rest, so the energy of the
hit is lost: the fastest prop measured moved at 0.49 m/s.

**Responsible.** `src/world/props/prop-manager.ts` and the thresholds in `PROP_PHYSICS`
(`src/world/props/prop-library.ts`).

**Also affected.** Vehicle damage, chases, races, police pursuit, and every mission that is lost because of a bin.

**Fix.** Turn a prop loose one step before the bumper reaches it: test the swept box of each fast vehicle against
nearby knockable props, and free those whose break speed is exceeded. A prototype on the unmodified source gives a car
that loses 3 % of its speed on a bin, 5 to 7 % on a bench or lamp and 7 to 10 % on a hydrant, while the prop flies off
at 7 to 23 m/s and the engine stays above 94 % (E40).

**Added in P1-01.** In the test with real deliveries a van runs wide in a bend, touches a bin and stands in front of it
until the time is up. The bin does not give way, and `PursuitDriver` only counts itself as stuck while it wants to drive
faster than 3 m/s, which an obstacle right ahead prevents. Fixed in P3-08: it backs out and drives round.

**Risk.** Props freed by a near miss would fall over for no reason, so the test needs the real path and a minimum
speed. Trees, containers and bollards must stay fixed. A flying lamp can hit people, which then needs K-05.

### K-03 · People on foot stop, push and wreck cars

**Critical** · Confirmed (test, play) · Fix: P1-03, then P2-03 · Test: REG-K03

**What happens.** A car that rolls at 11 km/h into a standing person stops dead, cracks its windows and loses 8 % of
its engine health (E3). A pedestrian who walks into a parked car pushes it: a sedan 3.5 m in 6 s, an 11-tonne bus
3.9 m (E4). With the real crowd, a car left across a sidewalk for a minute was pushed up to 10 m, lost all its windows,
and its engine was destroyed in four of six runs (E4b). In the real build at 17:30, passers-by pushed such a car 3 m
and took 32 % of its engine health within 88 simulated seconds.

**Why.** People are kinematic capsules (`CharacterMotor` in `src/characters/controller/character-motor.ts`). A
kinematic body has infinite mass for the solver. The crowd places its people with `NpcCharacter.moveTo()`, whatever
stands in the way, so the car has to give. The contact force is then counted as a crash by `VehicleDamage`.

**Responsible.** The collision set-up of the capsules, `Crowd` in `src/ai/pedestrians/crowd.ts` (its `avoidance()` sees
only people and the player, not cars), and `VehicleDamage`, which does not ask who caused the force.

**Also affected.** Parked cars, mission cars, police cars at the scene, traffic drivers who leave their car after
enough damage, and the people themselves, who walk inside the body of the car.

**Fix.** Two steps. First, take the pair "person and vehicle" out of the solver and push the person out of the car
instead. The prototype needs collision groups on both sides: `setSolverGroups` without the vehicle group on the
capsules, and an explicit membership on the vehicle colliders, because Rapier's default membership contains every
group. With both, the crowd moved the car 0.00 m in 40 s, with no impact and no damage (E41). Second, let people walk
round vehicles (P2-03).

**Risk.** Between the two steps, people may clip into cars. The player must still be blocked by cars and able to stand
on them; that comes from the character controller's own sweep and is not affected, but it needs a test.

**Added in P1-03.** Two more ways to move a car turned up. The character controller pushes everything it touches with its
own impulse of 80 kg (`setApplyImpulsesToDynamicBodies`), so the player moved a parked sedan by 5.6 m in 5 s even without
the solver. And with solver groups the pair still counts as a contact: it wakes a sleeping car in Rapier while
`isSleeping()` stays true, `RaycastVehicle.step()` returns early, and the car drops on its floor and jumps on its springs.
Collision groups of the capsule without vehicles avoid both; sweeps and rays still find people and cars. People of the
crowd already walk round standing vehicles, because walking through them would have been more visible than pushing them.

---

## High findings

### K-04 · People get up under the road or inside a car

**High** · Confirmed (test, play) · Fix: P1-05 · Test: REG-K04

**What happens.** Whoever is thrown uphill lies down and gets up below the ground: 0.51 m deep on a 5 % slope, 0.94 m
on 10 %, in every one of the test runs (E48). In the real build the player bailed out of a car at 45 km/h on an 8 %
street, lay 0.64 m under the road and stood up there; the camera was under the road as well. Whoever comes to rest on
top of a car stands up inside it at street height and is squeezed out through the body: 30 of 40 people dropped onto
cars (E47).

**Why.** `NpcCharacter.freeze()` and `PlayerCharacter.stepDown()` set the lying height to the smaller of "ground height
where the person stood before the hit" and "pelvis minus 0.1 m". Nobody looks at the ground under the body, and nobody
checks whether a standing person fits there.

**Added in P1-01.** On a 10 % slope single persons end up to 2.3 m too deep. Placing the player has the same gap: a
player who respawns where a bus stands pushes the bus 0.63 m away, because `PlayerCharacter.placeAt()` does not test for
free space either. Where a sedan stands, nothing moves.

**Responsible.** `src/characters/npc/npc-character.ts` and `src/characters/player/player-character.ts`.

**Also affected.** The camera, police arrests, boss fights in which the enemy gets up again, and any fight on a hill.
13 % of the sidewalks and lanes in Linden Heights are steeper than 5 %, and so are 54 % of the bridge and tunnel
ramps (E49).

**Fix.** Cast a ray down from the pelvis to find the real support, then test the standing capsule for free space. If it
does not fit, search the ring around the body as `ExitSpots.find()` already does for people who leave a car.

**Risk.** Low. Special cases: a body on a moving vehicle, on stairs, or at the edge of a roof.

### K-05 · Two different systems decide what happens when a car hits a person

**High** · Confirmed (code) · Fix: P1-04 · Test: REG-K05

**What happens.** A civilian and an officer hit by the same car at the same speed get different results.

| | Crowd people | Player, officers, enemies, story characters |
|---|---|---|
| Code | `Crowd.vehicleHits()` and `struck()` | `VehicleImpacts` in `src/combat/vehicle-impacts.ts` |
| Damage | 0.8 × speed² | 0.7 × speed² |
| Below 3.5 m/s | A nudge aside, no damage | 2 damage and a flinch |
| Repeat | At once | After 1.5 s |
| Event | `ped:hitByVehicle` | `combat:hit`, `combat:killed` |
| Sound | A heavy punch at the vehicle's position | None |
| Statistics and money drops | None | Yes |

**Why.** The crowd came first (M4), the combat targets later (M5), each with its own box test.

**Responsible.** The two files above.

**Also affected.** Sound, statistics (a pedestrian killed by a car counts nowhere), witness reports and mission rules
for story characters.

**Fix.** One system for every person, fed by the impact pipeline of K-01, with one damage curve, one event that carries
position, person and cause, and one reaction impulse for the car (K-07).

**Risk.** Crime, statistics and missions listen to the old events; both can be sent from the new system at first.

### K-08 · Every flat roof collides 1.1 m above the drawn roof

**High** · Confirmed (test, play) · Fix: P1-11 · Test: REG-K08

**What happens.** On a flat roof the player floats about a metre above the surface, with the shadow far below the feet.
This happens on all 605 flat roofs that are not houses, including the three mission roofs: the player stands at 27.49,
143.94 and 176.09 m, the drawn roofs are at 26.39, 142.84 and 174.99 m (E17).

**Why.** `buildingHulls()` in `src/world/mesh/building-mesh.ts` raises the convex hull of the top storey to the top of
the parapet (`PARAPET` = 1.1 m), while the visible roof is drawn between the parapet walls at the lower height.

**Responsible.** `buildingHulls()`.

**Also affected.** The sniper mission, the rooftop fight, cover on roofs, helicopters that land, bodies and grenades on
roofs.

**Fix.** Hull up to the real roof, plus one thin box per parapet edge. The parapet then also works as low cover.

**Risk.** Low. Mission places on roofs snap to the collider height and must be checked again.

### V-02 · Damage saturates at walking-to-town speeds

**High** · Confirmed (test, play) · Fix: P1-08 · Test: REG-V02

**What happens.** A wall hit at 5 km/h cracks the windows, at 11 km/h it shatters them all, and at 43 km/h the engine
has lost the full 40 % that a single crash can cost. A crash at 160 km/h does no more. Between two cars the windows
crack at 11 km/h and shatter in both at 25 km/h. After every wall hit the car stands still at once, without any
rebound (E1, E7).

**Added in P1-01.** More speed can even do less: a wall hit at 160 km/h leaves a dent of 4 cm, one at 10 km/h a dent of
9 cm.

**Why.** `VehicleDamage` divides the contact force of one physics step by the mass and compares it with fixed
accelerations (`DAMAGE` in `src/vehicles/damage/vehicle-damage.ts`: crack 70, shatter 170, wheel 260 m/s²). One step
lasts 1/60 s, so 70 m/s² is a speed change of only 1.2 m/s. The solver also stops the car within one step instead of
the 0.1 s in which a real car crumples.

**Responsible.** `DAMAGE`, `VehicleDamage.applyImpact()` and the stiff contact of the vehicle hull (restitution 0.05,
no crush).

**Also affected.** Engine fires, traffic drivers who leave their car, mission cars (which already need the `frailty`
option to survive), and police pursuits.

**Fix.** Compute the change of velocity over the whole crash from the impact record, calibrate the thresholds in km/h,
and let damage keep growing up to high speed. Add a short crush phase so that the car decelerates over several steps.

**Risk.** The balance of every chase changes. Mission cars and pursuit tests need a new check. Because V-01 hides behind
a wrong transform, repairing it without new thresholds would tear wheels off at 16 km/h.

### V-03 · Landing on the roof does no damage

**High** · Confirmed (test) · Fix: P1-08 · Test: REG-V03

**What happens.** Four vehicles dropped upside down from 2, 5 and 10 m (up to 50 km/h at the ground) raised no impact
at all: engine 100 %, windows intact (E2). The same 2 m drop onto the wheels shatters the windows.

**Why.** `RaycastVehicle.createColliders()` asks for contact events only on the main hull. The cabin collider, which
takes the hit on a roof landing, has none.

**Responsible.** `src/vehicles/sim/raycast-vehicle.ts`.

**Also affected.** Rollovers, jumps, sound (a roof landing is silent) and the people inside.

**Fix.** Contact events on every vehicle collider, with the collider identified in the impact record, so that a roof hit
dents the roof and breaks the glass there.

**Risk.** More events per step; the resolver of K-01 absorbs them.

### V-07 · Surface and weather do not change grip

**High** · Confirmed (code) · Fix: P3-01 · Test: REG-V07

**What happens.** A car brakes and corners on wet grass exactly as on dry asphalt. Rain is only visible and audible.

**Why.** `computeTireForces()` in `src/vehicles/physics/tire.ts` has a `grip` parameter for this purpose, but
`RaycastVehicle` fills it only from the car's own grip, a flat tyre and the handbrake. The wheel ray does not report
what it touched, and `WeatherState.wetness` never reaches the vehicles.

**Responsible.** `RaycastVehicle` and the missing link to `SurfaceIndex` and the weather.

**Also affected.** Driving feel, tyre sound, tyre marks, traffic and pursuit speeds.

**Fix.** A surface registry (material per point, with grip, roughness, sound and mark) that wheels, feet and impacts all
ask. Grip = tyre × surface × wetness.

**Risk.** AI drivers plan with dry grip and would slide off in bends; they need the same factor (P3-08). The handling
tests must run per surface.

### C-01 · The ragdoll limit freezes people in mid-air

**High** · Confirmed (test) · Fix: P1-06 · Test: REG-C01

**What happens.** When a ninth person is knocked down, the oldest ragdoll stops where it is, even in flight. In the test
three people froze with the pelvis at 1.15, 1.57 and 2.12 m and still hung there half a second later (E6a).

**Why.** `NpcManager.knockDown()` keeps at most 8 ragdolls (5 on Low) and calls `freeze()` on the first in the list,
whatever it is doing.

**Responsible.** `NpcManager` in `src/characters/npc/npc-character.ts`; the limit is set in
`src/game/scenes/population-setup.ts`.

**Also affected.** Explosions in a crowd, cars that drive through a group, K-04.

**Fix.** Reuse a body that already lies still first, then the one farthest from the camera. If none qualifies, let the
new victim fall with the `collapse` animation instead of a ragdoll. Never freeze a body that is not supported.

**Risk.** Low.

### C-03 · Locomotion knows the speed but not the direction

**High** · Confirmed (code) · Fix: P2-05 · Test: REG-C03

**What happens.** Whoever moves sideways or backwards while facing forward (aiming, cover, firing from the hip, enemies
who circle, officers) plays the forward walk, and the feet slide over the ground.

**Why.** `AnimatorInput.speed` in `src/characters/anim/animator.ts` is one number, and `Blend1D` blends six forward
gaits by that number.

**Responsible.** `Animator`, `Blend1D`, and the callers that fill `AnimatorInput`.

**Also affected.** Every firefight, foot placement, the credibility of enemies.

**Fix.** Pass velocity in the character's own axes. Synthesise side, back and diagonal gaits with the existing
`synthesizeGait()` (`src/characters/anim/gait.ts`), which builds a gait from foot paths, and blend in two dimensions.

**Risk.** Medium. The blend must keep the feet in phase. `animator.test.ts` and the character lab
(`?scene=lab`) are good places to check that.

### N-01 · Civilians react to a radius, not to what they notice

**High** · Confirmed (code, play) · Fix: P2-01, P2-02 · Test: REG-N01

**What happens.** A shot makes everyone within a fixed radius flee in the same tick, also people behind a building or
far round the corner. Nobody hesitates, looks, freezes or does something of their own. Within 10 m, 35 % cower; that
dice roll is the whole variety.

**Why.** `Crowd` subscribes to `combat:shot`, `combat:explosion` and `vehicle:exploded` and calls
`panic(x, z, radius)`, a distance test over all pedestrians. There is no line of sight, hearing, delay, memory or
personality.

**Responsible.** `src/ai/pedestrians/crowd.ts`.

**Also affected.** Witnesses (a separate system with its own perception), the credibility of every violent scene.

**Fix.** Send stimuli (what, where, how loud, how visible) to a small sense model per person. The parts exist:
`Awareness`, `noticeRate()` and `footstepRange()` in `src/ai/combat/perception.ts`, line of sight in `Hitscan`. Add a
reaction time, traits from the person's appearance seed (`motionStyleFor()` already derives gait style from it), a
short memory, and a scored choice between watching, filming, freezing, helping, calling and fleeing.

**Risk.** CPU: 48 to 80 people. Senses must be spread over frames (see P2-01 for the budget).

### N-02 · Civilians ignore crashes, fires, bodies, fights, horns and drawn guns

**High** · Confirmed (code, play) · Fix: P2-01, P2-02, P5-02 · Test: REG-N02

**What happens.** In the real build a car hit a pedestrian at 50 km/h with 47 people around. Two ran: the two who had to
jump aside. Another walked on past the body. The panic counter stayed at 0.

**Why.** The crowd has no listener for `vehicle:impact`, `combat:fire`, `ped:hitByVehicle` or `vehicle:horn`, and no
notion of a body, a fight, a burning car or an aimed weapon. `ped:panicked` is sent but nobody listens, so fear does not
spread either.

**Responsible.** `Crowd` and the event matrix (see `PROJECT_ARCHITECTURE_AUDIT.md`).

**Also affected.** Police witnesses, immersion, the event chain in Phase 5.

**Fix.** With the stimuli of N-01, each of these becomes one more stimulus type with its own weight.

**Risk.** Overreaction: a city that panics at every bump. Weights and a cool-down per district are needed.

### N-03 · Dodging, fleeing and walking go through solid things

**High** · Confirmed (test) · Fix: P2-03 · Test: REG-N03

**What happens.** A pedestrian who jumps aside next to a building ends up to 2 m inside the wall (E8). Fleeing and
walking people cross the inside of parked cars (E4b). In Linden Heights a walker passes through a tree, lamp, hydrant
or bin once every 63 m on average (E20).

**Why.** The crowd moves people along sidewalk links and, for `evade`, in a straight line at constant speed.
`avoidance()` considers other people and the player only. The capsule is moved kinematically, so nothing stops it.

**Responsible.** `Crowd.evade()`, `Crowd.avoidance()`, `SidewalkNav`.

**Also affected.** K-03, W-03, ragdolls that start inside a wall.

**Fix.** Give each sidewalk link the list of furniture beside it and steer round it. Add vehicles to the neighbour
query. Test a dodge with one ray and choose the free side. `LocalPlanner` (`src/ai/combat/local-planner.ts`) already
finds short detours for fighters.

**Risk.** Narrow sidewalks can jam. `crowd.int.test.ts` guards smoothness and must be extended.

### N-06 · Traffic does not brake for officers, enemies, story characters or ejected drivers

**High** · Confirmed (code) · Fix: P1-12 · Test: REG-N06

**What happens.** Traffic brakes for the player, for the crowd and for cars. It drives through everybody else on foot.

**Why.** `fillObstacles` in `src/game/scenes/population-setup.ts` adds the player, vehicles that are not traffic, and
crowd pedestrians. Officers and fighters (`EnemyManager`), mission people (`MissionStage`) and drivers who were pulled
out of their car are missing.

**Responsible.** `fillObstacles`.

**Also affected.** Missions with people beside a road, police stops, the player's reputation (F-03 may blame the
player).

**Fix.** Build the list from all standing characters (`NpcManager.npcs`) with their real height.

**Risk.** More cars wait near a firefight; the flee reaction covers that case.

### N-07 · Traffic never drives round a wreck

**High** · Confirmed (test) · Fix: P5-03 · Test: REG-N07

**What happens.** A wreck in a street with one lane per direction blocks it for good: no car passed within 180 s. With
two lanes, three of four passed and the first one stayed stuck (E15).

**Why.** `TrafficSim.considerLaneChange()` needs a second lane, a speed above 3 m/s and 30 m of free lane. There is no
rule for passing a standing obstacle through the oncoming lane. `TrafficManager` removes jammed cars only out of view.

**Responsible.** `src/ai/traffic/traffic-sim.ts`.

**Also affected.** Every street after a crash, police cars left at a scene, missions with a blocked route.

**Fix.** An overtaking manoeuvre: after some seconds behind a standing object, check the oncoming lane for a gap, move
sideways by a lane offset (`lat` already exists), pass, return.

**Risk.** Conflicts with oncoming cars and junction admission; the headless traffic test (`traffic-sim.test.ts`) must
stay free of collisions.

### N-08 · A crash has no aftermath

**High** · Confirmed (code) · Fix: P5-01 to P5-04 · Test: REG-N08

**What happens.** After a crash a traffic car waits 2.5 to 5.5 s with its hazard lights on and drives on, or its driver
runs away if the car is badly damaged. Nobody gets out to look, helps, calls or comes. Bodies lie until they are out of
view.

**Why.** Events have no memory. There is no object that says "something happened here, this many are hurt, this is what
has been done about it".

**Responsible.** Missing component. `TrafficManager.onImpact()` handles the single car that was hit.

**Also affected.** The whole target of a living city, police (crime reports are a separate path), sound.

**Fix.** An `IncidentManager` that groups impacts, bodies and fires into incidents with a place, a severity and needs.
Drivers, civilians, police and an ambulance (the `medic` model exists) take tasks from it.

**Risk.** Complexity. It must come after stable contacts and civilian senses, not before.

### W-01 · Blasts and bullets move only vehicles and people

**High** · Confirmed (code) · Fix: P4-02 · Test: REG-W01

**What happens.** A car explodes beside a bench, a bin and a lamp: nothing moves. Bullets leave a mark on a bin but
never knock it over, and they do not push a car.

**Why.** `Explosions.detonate()` works through combat targets and `VehicleDamage.blast()` through vehicles. No code path
reaches `PropManager` or debris bodies.

**Responsible.** `src/combat/explosions.ts`, `src/combat/gunfire.ts`, `PropManager`.

**Also affected.** Grenades, vehicle explosions, the credibility of fights in the street.

**Fix.** One query for all bodies and props in the radius, and the same impact record as for collisions, with "blast" or
"bullet" as the cause.

**Risk.** Many bodies wake at once. The cap of loose props and the body budget apply.

### A-01 · The crash sound knows neither material nor scale nor scraping

**High** · Confirmed (code) · Fix: P6-01, P6-02 · Test: REG-A01

**What happens.** A car against a car, a wall, a tree or a hydrant sounds the same: one of seven metal samples, chosen
by size, plus a concrete sample for hard hits. Sliding along a wall is silent.

**Why.** The handler for `vehicle:impact` in `src/game/scenes/audio-setup.ts` only has a force. It scales with
(acceleration − 22) / 120, so it is at full volume from about 30 km/h.

**Responsible.** The event payload (K-01) and the sound library, which has no wood, plastic, sheet-metal or scrape
sounds.

**Also affected.** Feedback in every chase.

**Fix.** A table from material pair and energy to layered sounds, and a scrape loop driven by slide speed and force from
the scrape record.

**Risk.** Voice budget (32 voices). The priorities in `VoicePool` already handle that.

### A-02 · No human voice outside scripted dialogue

**High** · Confirmed (code) · Fix: P6-03 · Test: REG-A02

**What happens.** People are run over, shot, robbed and frightened in silence. Drivers do not shout. Officers give no
orders.

**Why.** `renderSoundLibrary()` (`src/audio/sound-library.ts`) has no vocal sounds. The speech renderer covers mission
lines and radio only.

**Responsible.** Missing content; the player for it (`VoicePool`, `SpeechLibrary`) exists.

**Also affected.** Everything in N-01 and N-02: a reaction without a voice is easy to miss.

**Fix.** Render short barks (scream, shout, call for help, insult, order, pain) offline with the existing
`npm run voices` pipeline for six to eight anonymous voices, and play them by stimulus and trait.

**Risk.** Download size (estimate: 1 to 2 MB for 400 clips at the present bit rate) and repetition. Barks need a
cool-down per person and per street.

### A-04 · Many events are silent

**High** · Confirmed (code) · Fix: P6-05, part in P1-08 · Test: REG-A04

**What happens.** No sound for: windows that shatter in a crash, a prop that falls over or lands, a wheel or debris that
bounces, a body that hits the ground or a car, a car driving over a body, an officer or the player hit by a car, brakes,
suspension.

**Why.** Sounds are attached one by one to bus events. `VehicleDamage.shatter()` sends no event, props and debris send
none, and `VehicleImpacts` reports a hit that the audio handler for `combat:hit` treats as bullets and blows only.

**Responsible.** `src/game/scenes/audio-setup.ts` and the missing events.

**Also affected.** All physical feedback.

**Fix.** With one impact pipeline, sound becomes a rule for body kinds and materials instead of a list of cases.

**Risk.** Noise clutter; needs thresholds and distance limits.

### R-01 · Wheels, ragdolls and thrown objects are drawn at the raw 60 Hz pose

**High** · Confirmed (test) · Fix: P1-09 · Test: REG-R01

**What happens.** On a 90 Hz screen a ragdoll flying at 8 m/s moves 0, 14, 14 cm in three successive frames and is up
to 14 cm away from its smooth path (E16). Wheels, steering, suspension, the lean of motorbikes, loose wheels and
grenades have the same judder, while the car body itself moves smoothly.

**Why.** Bodies are interpolated between two fixed steps (`interpolatePose()` in `src/ecs/transform.ts`). The render
system of `VehicleManager` then reads wheel values straight from the simulation, `Ragdoll` writes bones from the raw
body poses, and `VehicleDamage` and `Projectiles.sync()` do the same.

**Responsible.** `src/vehicles/vehicle-manager.ts`, `src/characters/ragdoll/ragdoll.ts`,
`src/vehicles/damage/vehicle-damage.ts`, `src/combat/projectiles/projectiles.ts`.

**Also affected.** Every screen that does not run at 60 Hz, and slow motion (the weapon wheel runs time at 25 %, where
the steps become clearly visible).

**Fix.** Keep the previous and current value of everything that moves and blend with the frame's alpha, as
`src/rendering/render-sync.ts` does for rigid bodies.

**Risk.** Low; about one frame of extra latency for wheels, the same as the body.

### R-03 · One exception in any system stops the game for good

**High** · Confirmed (code) · Fix: P1-10 · Test: REG-R03

**What happens.** Any uncaught error in a gameplay, sound or interface system ends the loop and shows the fatal error
page. Progress since the last save is lost.

**Why.** `GameLoop.onFrame()` in `src/core/loop.ts` catches the exception, sets `running = false` and calls `onError`.
`Scheduler` runs all systems without separation.

**Responsible.** `GameLoop`, `Scheduler` (`src/ecs/scheduler.ts`).

**Also affected.** M-02, which throws on purpose for a missing place.

**Fix.** Catch per system. A system that fails is reported and skipped for that step; after repeated failures it is
switched off, and the game saves and tells the player. Physics and the player stay fatal.

**Risk.** Hidden errors. Tests and development builds must still fail loudly.

### R-05 · Half of the main thread goes into draw submission; street level has little reserve

**High** · Measured · Fix: P1-14, P7-01 · Test: REG-R05

**What happens.** On the Medium target machine (Radeon 780M, 1080p) the main thread needs 10.7 to 11.6 ms per frame at
street level and 13.8 ms at heat 5, about half of it in the `render` system. The project's own budget is 10 ms. With
other programs busy, the heat 5 scene drops from 68 to 40 frames per second.

**Why.** Every frame walks the scene graph, updates matrices and sorts and submits about 190 draws, including two
shadow cascades. In the CPU profile, `WebGLRenderer.render` takes 43 % of the time, shadow maps 14 %,
`updateMatrixWorld` 11 %.

**Responsible.** `GameRenderer`, the number of separate objects (without pedestrians and traffic, the main-thread time
halves), and bones: 1,824 of 2,434 scene objects are bones, recomputed in every frame although distant people get a new
pose only every second to sixth frame.

**Also affected.** Every planned feature that needs CPU time.

**Fix.** First free 1.2 to 1.6 ms (bones outside the scene graph, far shadow cascade redrawn less often, culling every
second frame), later merge draws. See the performance section of `PROJECT_ARCHITECTURE_AUDIT.md`.

**Risk.** Shadows redrawn in turn can flicker on fast objects. Weapons in hands, headlights and hit zones read bone
positions and must follow the new arrangement.

### Q-01 · No tests where the worst bugs are

**High** · Confirmed (code) · Fix: P1-01 · Test: the rig itself

**What happens.** 1,023 unit and integration tests and 78 browser tests pass, and every bug above is still there.

**Why.** The tests cover pure logic very well and the seams between systems hardly. `vehicle-damage.ts` is covered only
in passing by `vehicle-world.int.test.ts`. There is no test file for `vehicle-impacts.ts`, `explosions.ts`,
`fire-system.ts`, `traffic-manager.ts`, `audio-setup.ts`, `vehicle-sounds.ts`, `worker-pool.ts`, `chunk-streamer.ts`,
`vehicle-view.ts`, `player-vehicle-controller.ts` or `police-manager.ts`.

**Responsible.** Test strategy.

**Also affected.** All later work: without these tests a change in contacts cannot be made safely.

**Fix.** A collision rig in the style of `src/vehicles/handling-harness.ts` that puts vehicles, people, props and walls
together, with one failing test per finding before the fix.

**Risk.** Test time: runs with the full crowd or the whole city need several seconds each. Most others are short.

---

## Medium findings

### K-06 · The approach test for fighters and the player is reversed

Confirmed (test) · Fix: P1-04 · Test: REG-K06

**What happens.** A car that rolls away from someone at 3 m/s hurts them (2 damage); one that rolls towards them at the
same speed does not (E10). **Why.** `VehicleImpacts.fixedUpdate()` computes the closing speed with a minus sign, so it
is negative on approach. **Responsible.** `src/combat/vehicle-impacts.ts`. **Also affected.** Slow contacts between 2.1
and 3.5 m/s only; faster hits skip the test. **Fix.** Remove the sign; the new system of K-05 replaces the code.
**Risk.** None.

### K-07 · Hitting a person does nothing to the vehicle

Confirmed (test) · Fix: P1-04 · Test: REG-K07

**What happens.** From 5 m/s on, a car goes through a person without a bump, a dent or a cracked windscreen. Driving
over someone on the ground lifts the car 1 to 3 cm, silently (E3, E42). **Why.** The box test switches the capsule off
before the bodies touch, and nobody applies the opposite impulse. **Responsible.** `Crowd.struck()`, `VehicleImpacts`.
**Also affected.** Sound, camera, damage. **Fix.** Apply the reaction impulse of a 75 kg body (0.7 m/s at 50 km/h), a
small dent or cracked windscreen by height and speed, and an impact event for sound and camera. **Risk.** Motorbikes: a
hit should throw the rider, which already exists for walls.

### K-10 · One walks and drives through dock cranes and roof equipment

Confirmed (code, play) · Fix: P1-11 · Test: REG-K10

**What happens.** In the real build the player walked at full speed through the leg of a dock crane, a yellow steel
post 1.1 m thick and 26 m high. The same holds for all 11 cranes, 56 water tanks, 1,648 air-conditioning units and 69
billboard frames. **Why.** `PropManager.addColliders()` skips every type without an entry in `PROP_PHYSICS`, and these
four have none. **Responsible.** `src/world/props/prop-library.ts`. **Also affected.** The export crane, to which the
player drives cars; cover and bullets on the mission roofs; cameras. **Fix.** Collider shapes for these types: four
boxes for a crane, one or two for the others. **Risk.** Low. Paths of missions and jobs at the docks need a check, and
one box per type is no longer enough in the data.

### K-11 · A flat wall stops a car that slides along it

Confirmed (test) · Found and fixed in P3-02 · Test: REG-K11

**What happens.** After a glancing hit a car slides along the wall. In 3 of 18 slides along one smooth wall it got a
second blow out of nowhere, up to 9 m/s (32 km/h), with the damage and the sound of a crash. **Why.** When the hull of a
car lies a hair's breadth inside the wall, Rapier can get the direction of the contact wrong, by 6 to 20°, so part of
the push goes against the car's way. It happens with the convex hull only, not with a box. **Responsible.**
`RaycastVehicle.createColliders()`. **Also affected.** Any car that slides along walls, barriers or other cars, also the
AI's. **Fix.** The hull keeps 5 mm away from what it touches (contact skin): no such blow in 28 different slides. **Risk.** Low:
the hull is 5 mm larger all round.

### K-12 · The police cars of a roadblock fly into the air

Confirmed (test, play) · Found and fixed in P3-03 · Test: REG-K12

**What happens.** The cars of a roadblock jumped 2.5 to 5 m into the air as soon as they were set up and landed anywhere, so
the road was often open. **Why.** One car was set up per 4.4 m of road at most, nose to tail, and a police car is 5 m
long: they stood inside each other and the solver pushed them apart. Also only the middle of the road was checked for
room, not the places of the outer cars. **Responsible.** `PoliceManager.roadblockAhead()`. **Also affected.** Spike
strips (cars drove round them), the browser test of the spike strip, which failed now and then. **Fix.** `carsAcross()`:
the same number of cars, side by side at an angle that fits the road. Only one-way lanes of up to 5.5 m get one car
instead of two: it fills them. Every place is checked for room. **Risk.** Low.

### K-13 · Traffic lights and bins stand in the way of the traffic

Confirmed (test) · Found and fixed in P3-08 · Test: REG-K13

**What happens.** 33 traffic lights, bins, benches and trees of the city stood less than a metre from the middle of a lane, some
right on it. Cars drove into them again and again. The same in every city (26 and 27 with two other seeds). **Why.** What
stands at a junction is placed along its kerbs. Where two junctions are close together they reach into each other, and
the kerb of one lies on the road of the other. **Responsible.** `placeProps()` (it does not know the lanes, which are laid out
later). **Fix.** `clearLanes()`: once the lanes are known, whatever is closer than 1.7 m to the middle of one moves to
the nearest clear place, up to 9 m away. The numbers of the props stay, so the lights still show the right signal. **Risk.**
Low.

### K-14 · Some ways through junctions cannot be driven

Confirmed (test) · Found and fixed in P3-08 · Test: REG-K14

**What happens.** Cars of the traffic ran up to 6 m wide in junctions, met others or hit walls. Of the 3,573 ways through the
junctions of the city 62 folded back on themselves, 143 turned more sharply than 2 m of radius (a car needs 4 to 5 m), and
for some lanes a right turn of 130° and more was the only way on. A few lanes ended in a tiny hook: a car that did not
reach its tip stayed on that lane for good and drove straight on, across the next junctions. **Why.** The way was a curve
toward the point where the lines of both lanes cross, also when that lies behind the car. The hook came from a corner of
the road a hand's breadth before its end, moved sideways for the lane. **Responsible.** `buildLaneGraph()`,
`trimPolyline3()`. **Fix.** `junctionPath()` starts and ends along the lanes, turns as gently as there is room for and stays
on the road. Turns sharper than 120° are closed where the road has another way on, and every lane leads somewhere. Corners
less than 1 m before the end of a road are left out. **Also.** Because the ways of all turns now lie side by side for
longer, a police or mission car that planned its route anew inside a junction could be put on the wrong one; it now goes
on from the one it has begun. **Risk.** Medium: every route in the city changes a little. The missions, jobs and timed drives
were tested again.

### K-15 · Cars of the traffic do not see each other

Confirmed (test) · Found and fixed in P3-08 · Test: REG-K15

**What happens.** In ten minutes of traffic with real cars there were 56 crashes on dry roads and 80 in the rain, nearly all
in or beside junctions. **Why.** A car knew only who drives on its own lane and through its own junction. It did not see a car
in a neighbouring junction that reaches into this one, the tail of a car that turns off in front of it, or the car it
pulls out to pass. Besides that it knew no bends: it took every one at the speed of the lane. **Responsible.** `LaneNetwork`
(crossings of ways), `TrafficSim`. **Fix.** Ways that cross are found over junction borders too, whoever drives behind a car
that turns off or is being passed keeps behind its tail, and every lane knows its bends. **Now.** No crash in ten minutes of rain
at five places. **Risk.** Medium: the traffic flows a little slower.

### K-16 · A wedge of open ground between two junctions

Confirmed (test) · Found in P3-08 · Open

**What happens.** Near (32, 68) a wedge of ground, up to 12 cm high, stands between the surfaces of two junctions, right on a
lane. Low cars touch it and lose a little speed. **Why.** The surfaces of the two junctions do not quite meet, and the open ground
shows in the gap. **Fix.** Close the gap between junction surfaces that touch (Phase 4, with the other work on the
ground). **Risk.** Changes the ground of the whole city a little.

### V-01 · Wheels never come off

Confirmed (test) · Fix: P1-08 · Test: REG-V01

**What happens.** No wheel came off in 24 wall crashes at up to 160 km/h, although the code for it exists (E1).
**Why.** `dent()` and `tearWheel()` share one scratch vector. `dent()` converts it to the car's own coordinates, then
`tearWheel()` converts it a second time and measures a distance of about 112 m to the nearest wheel; the limit is 0.9 m.
Even with the right conversion the contact is 0.93 to 1.16 m from the wheel, so the limit is too small as well.
**Responsible.** `src/vehicles/damage/vehicle-damage.ts`. **Also affected.** Loose-wheel physics, which is finished but
never runs. **Fix.** Separate vectors, distance to the wheel's outer face, threshold by speed change. **Risk.** With
today's threshold wheels would come off at 16 km/h: only together with V-02.

### V-04 · One health value for the whole vehicle

Confirmed (code) · Fix: P3-03 · Test: REG-V04

**What happens.** Damage is one number that ends in smoke, fire and explosion. A car with a crushed front corner
steers and rolls as new. **Why.** `VehicleInstance.engineHealth` is the only state besides glass and detached wheels.
**Responsible.** `VehicleDamage`, `VehicleInstance`. **Also affected.** Handling, sound, saves, garage. **Fix.** Zones
(front, rear, sides, roof, each wheel) that feed engine power, cooling, steering offset, suspension, tyres, lights and
fuel. **Risk.** Frustration: a car must stay drivable long enough to be fun.

### V-05 · Dents show only up close and with wrong shading

Confirmed (code) · Fix: P3-04 · Test: REG-V05

**What happens.** Beyond 20, 30 or 42 m (Low, Medium, High) a wreck looks new, and so does its shadow. Close up, dents
have the light of the undamaged panel. **Why.** `dent()` moves only the `position` attribute of the near geometry. The
far mesh and the shadow caster keep their shape, and normals are never recomputed. **Responsible.**
`VehicleDamage.dent()`, `VehicleView`. **Also affected.** Police chases seen from a distance, replayed crashes in
missions. **Fix.** Apply the same displacement to both meshes, recompute normals around the dent, bend door and bonnet
bones, shed bumpers. **Risk.** Memory for unique geometry (a near car has 10 to 12 thousand triangles); limit the number
of dented cars.

### V-06 · Damage is placed with the drawn pose and one arbitrary contact point

Confirmed (code) · Fix: P1-08 · Test: REG-V06

**What happens.** Dents can sit up to one step beside the real contact (0.5 m at 30 m/s), and a wide hit dents a single
spot. **Why.** `dent()` and `tearWheel()` read `v.view.root`, the interpolated pose of the last frame, and
`applyImpact()` takes the first solver point instead of the strongest. **Responsible.** `VehicleDamage`. **Also
affected.** V-01. **Fix.** Use the physics pose and all contact points from the record. **Risk.** None.

### V-08 · Bodies hardly roll or dive

Confirmed (test) · Fix: P3-02 · Test: REG-V08

**What happens.** A sedan leans 1.1° per g in a bend; the range over 12 vehicles is 0.5 to 1.2° (E5). As a reference
from general knowledge, road cars lean about 3 to 6° per g. The ride frequency is 1.3 to 2.0 Hz (road cars 1.0 to 1.5
Hz). Cars look as if they slide on rails, and all of them feel related. **Why.** Side forces act at 45 % of the height
of the centre of mass (`rollCentreFactor()`), with strong anti-roll bars. **Responsible.**
`src/vehicles/sim/raycast-vehicle.ts`, `src/content/vehicles.ts`. **Also affected.** Camera feel, sense of weight,
rollovers. **Fix.** Tune roll centre, anti-roll and dampers per class towards 2 to 6° per g (sedan 3 to 4°), with limits
in the handling tests. **Risk.** The handling was tuned with care after M12. Every change must pass
`handling.int.test.ts` and a hand test by the owner.

### V-09 · Crashes never hurt the people inside

Confirmed (code) · Fix: P3-05 · Test: REG-V09

**What happens.** A driver walks away from a wall at 160 km/h with full health. Only motorbike riders are thrown.
**Why.** `PlayerVehicleController.onImpact()` returns at once for anything but bikes, and NPC occupants have no
listener. **Responsible.** `src/vehicles/player/player-vehicle-controller.ts`, `TrafficManager`. **Also affected.**
Missions with passengers, police. **Fix.** Injury from the speed change of the crash, with protection by class, and a
slumped or stunned driver above a limit (`slumpSeated()` exists). **Risk.** Difficulty of driving missions.

### V-10 · No tyre marks, tyre smoke, dust, spray or scrape sparks

Confirmed (code) · Fix: P3-06 · Test: REG-V10

**What happens.** Drifts, burnouts and long braking leave no trace; a car sliding along a wall makes no sparks.
**Why.** `DecalRenderer` has bullet and scorch marks only, and no particle emitter is connected to wheel slip.
**Responsible.** Missing effects; the slip values exist in the telemetry of `RaycastVehicle`. **Also affected.**
Feedback about grip, the look of chases. **Fix.** A ribbon buffer for marks and emitters by surface and slip. **Risk.**
Overdraw on the integrated GPU; cap particles and mark length.

### C-02 · Ragdolls are limp and their ball joints have no limits

Confirmed (code) · Fix: P2-07 · Test: REG-C02

**What happens.** Bodies fold in ways a body cannot, and a living person who is knocked over has no reflexes. Control
returns late: people stay limp for 2 to 6 s, median 3.3 s (E50); in the two bail-outs measured in the real build the
player had no control for about 10 s. **Why.** Hips, shoulders, neck and waist are spherical joints without limits;
only elbows and knees have them. There are no joint motors. **Responsible.** `src/characters/ragdoll/ragdoll.ts`. **Also
affected.** K-04, deaths, vehicle hits. **Fix.** Limits per axis and muscle tone, higher for conscious people, and a
shorter time on the ground when unhurt. Rapier 0.21 supports both, but its JavaScript wrapper returns ball joints without
these methods, so a small adapter in `src/physics` has to reach the raw joint set. A prototype did that: in 16 falls the
joints went 2 to 13° beyond the limit instead of 115 to 139° (medians), without instability (E52). **Risk.** The adapter
uses an internal interface and needs its own test for library updates; about 0.2 ms more for 8 moving bodies; people
lay 0.6 s longer in the prototype, so the settling rule must change with it.

### C-04 · No turning on the spot, starting or stopping

Confirmed (code) · Fix: P2-06 · Test: REG-C04

**What happens.** The player changes from standing to running within a fifth of a second and turns on the spot by
rotating the whole body. **Why.** The motor accelerates with 26 m/s² and turns with 11 rad/s, and no clip covers the
transitions; the acceleration lean hides part of it. **Responsible.** `MOTOR` in `character-motor.ts`, the clip set.
**Also affected.** Sense of weight. **Fix.** Start, stop and turn clips from `synthesizeGait()`, chosen by the change of
velocity; slightly lower acceleration above walking speed. **Risk.** Controls that feel sluggish. Input response must
stay below 100 ms.

### C-05 · Nobody can be injured

Confirmed (code) · Fix: P2-08 · Test: REG-C05

**What happens.** A person hit in the leg or run over gets up after 1.2 s and runs at full speed. **Why.** Health is one
number, `down` has a fixed time, and there is no wounded gait. **Responsible.** `NpcCharacter`, `Vitals`,
`MotionStyle`. **Also affected.** Helpers and ambulances in Phase 5 need someone to help. **Fix.** An injury level that
sets time on the ground, a limp through `MotionStyle`, crawling, and staying down until help comes. **Risk.** Small.

### C-06 · Small repertoire, no faces or fingers

Confirmed (code) · Fix: P2-09 · Test: REG-C06

**What happens.** Civilians walk, stand with one of three arm habits, cower, flee and fall. Nobody phones, films,
argues, points, carries, leans or sits. A witness who calls the police shows no sign of it. Mouths do not move.
**Why.** 48 clips (36 written by hand, 12 synthesised), of which 4 are gestures that only story characters use
while they speak; the 22-bone skeleton has no jaw, eyes or fingers.
**Responsible.** `src/content/animations.ts`, `skeleton-def.ts`. **Also affected.** All reactions in Phase 2 and 5.
**Fix.** About 15 new clips first (phone, film, point, argue, help, examine, lean, sit, hands on head). A jaw bone and
blinking as a later option. **Risk.** Work: clips are written by hand as key frames.

### N-04 · Victims run towards their attacker half of the time

Confirmed (test) · Fix: P2-04 · Test: REG-N04

**What happens.** 49 % of people who were punched took their first steps towards the attacker (E14). **Why.** The
handler for `combat:hit` in `src/game/scenes/combat-setup.ts` passes the point of the hit, not the attacker's position,
to `Crowd.scare()`. The flee goal is also chosen on the sidewalk graph without looking at the first step: with the right
position it is still 45 %. **Responsible.** `combat-setup.ts`, `Crowd.startFleeing()`. **Also affected.** Fights, panic.
**Fix.** Pass the attacker, and score flee routes by the direction of their first 10 m. **Risk.** None.

### N-05 · Traffic ignores height

Confirmed (test) · Fix: P1-12 · Test: REG-N05

**What happens.** Traffic stops for a person 8 m above or 8 m below the road (E12). In the city that concerns the
tunnel, whose lanes pass under the ring road and 13 sidewalk nodes. **Why.** `ObstacleField` stores a height, but
`TrafficSim.senseObstacles()` never reads it, and the crowd is added with height 0. **Responsible.**
`src/ai/traffic/traffic-sim.ts`, `population-setup.ts`. **Also affected.** Phantom stops in the tunnel. **Fix.** Real
heights and a test of about 2.5 m. **Risk.** None.

### N-09 · People and parked cars appear in view

Confirmed (test) · Fix: P2-10 · Test: REG-N09

**What happens.** When driving at 50 km/h on Medium, 30 of 218 new pedestrians (14 %) appeared inside the camera's view,
74 to 90 m away; on Low 24 of 141, at 56 to 69 m (E25). Parked cars are created without any view test from 45 m on.
People beyond 95 to 135 m are removed even in plain view, which did not happen at normal travel speeds. **Why.**
`Crowd.spawnNear()` accepts visible spots from 80 % of the spawn radius, `despawnFar()` removes by distance first, and
`ParkedVehicles.spawnNear()` has no view parameter. **Responsible.** `crowd.ts`,
`src/vehicles/parked/parked-vehicles.ts`. **Also affected.** The impression of a stable world. **Fix.** Spawn behind
buildings (the occlusion culler knows them), at doors or far away with a fade; remove only what is hidden or tiny on
screen. **Risk.** Fewer people on wide open streets if no hidden spot exists.

### N-12 · Who was run over and got up stands there for ever

Confirmed (test) · Found and fixed in P2-08, not part of the audit · Test: REG-C05

**What happened.** A pedestrian who was knocked down by a car and got up again never walked on. **Why.** The code that sent them on
their way was inside the case for people who lie down, and as soon as they stood that case no longer ran. **Fix.**
`Crowd.backOnFeet()` runs when somebody who was down stands again. **Risk.** None.

### F-01 · Police crews are swapped when they get out

Confirmed (code) · Fix: P5-07, P2-10 · Test: REG-F01

**What happens.** The officer behind the wheel disappears and other people stand beside the doors. Officers farther than
160 m from the player are removed even in view. **Why.** `PoliceManager.deploy()` removes the seated person and spawns a
new crew; `cleanupOfficers()` works by distance. **Responsible.** `src/police/police-manager.ts`. **Also affected.**
Every police stop in close view. **Fix.** Move the same characters between seat and street, with the exit animation the
player uses; let them get back in when the chase goes on. **Risk.** Medium: the crew becomes state that must survive car
loss, arrest and respawn.

### F-02 · Fighters and officers only know the player and do not dodge cars

Confirmed (code) · Fix: P5-06 · Test: REG-F02

**What happens.** Gang members and police ignore each other. Neither steps aside for a car that speeds at them.
**Why.** `EnemyManager` feeds every `Enemy` with the player as the only possible target, and the dodge logic lives in
`Crowd`. **Responsible.** `src/ai/combat/enemy-manager.ts`, `enemy.ts`. **Also affected.** Missions with several
factions, chases on foot. **Fix.** Targets from `TargetRegistry` with `hostile()`; dodge as a shared behaviour. **Risk.**
Balance and CPU: awareness per pair of fighters.

### F-03 · The player is blamed for any vehicle hit within 8 m

Confirmed (code) · Fix: P5-05 · Test: REG-F03

**What happens.** If a traffic car hits an officer near the player's car, the player is wanted for it. **Why.**
Impacts have no attacker, so `byPlayerCar()` in `src/game/scenes/police-setup.ts` guesses by distance. **Responsible.**
The event payload (K-01). **Also affected.** Heat, statistics. **Fix.** The impact record names both bodies; the chain
"player's car → other car → person" can then be followed. **Risk.** None.

### W-02 · Twelve kinds of props, five can be knocked over, none breaks

Confirmed (code) · Fix: P4-01, P4-03 to P4-05 · Test: REG-W02

**What happens.** Lamps, hydrants, bins, benches and traffic lights fall over whole. A broken hydrant gives no water, a
fallen lamp still lights the street, a fallen traffic light still controls the junction. After 45 s the debris vanishes,
in view, and the prop never comes back in that session. **Why.** `PROP_PHYSICS` has one threshold per type,
`DEBRIS_LIFETIME` is a fixed time, `knocked[]` is never reset, and lamp light is baked into a map. **Responsible.**
`prop-manager.ts`, `prop-library.ts`. **Also affected.** Persistence, traffic signals, night lighting. **Fix.** A prop
definition with material, break stages and effects as data; debris removed by view and budget; repair after some game
hours. **Risk.** Many small rules; keep them in data and test them.

### W-03 · Trees and lamps stand in the walking line

Confirmed (test, play) · Fix: P2-03, P4-04 · Test: REG-W03

**What happens.** 1,270 of 2,738 street trees stand on the centre line that people walk along (median distance 0.26 m),
and 1,160 of 2,236 lamps within 0.6 m of it (E20). In the real build the player ran straight along a sidewalk and hit
one. **Why.** `placeProps()` in `src/world/gen/props.ts` insets trees by 1.7 m, which is the middle of the sidewalk.
**Responsible.** Generator and `SidewalkNav`, which do not know each other. **Also affected.** N-03. **Fix.** Move the
walking line of each link away from its furniture (no change to the world), and later place furniture near the kerb.
**Risk.** Moving props changes the layout hash and stash or mission places; the first way avoids that.

### W-04 · The surface lookup returns grass or plaza on roads

Confirmed (test) · Fix: P1-12, P3-01 · Test: REG-W04

**What happens.** Footsteps on the asphalt of Linden Heights sound like grass, in Meridian like a plaza (E13).
**Why.** `SurfaceIndex.sample()` returns the verge under a road on purpose, for the terrain mesh, and the sound code
uses the same function without asking `inRoad()` first. **Responsible.** `src/world/mesh/surface-index.ts`,
`src/game/scenes/audio-setup.ts`. **Also affected.** The surface registry of V-07 would inherit the error; roofs, bridges
and the tunnel are not covered either, because the lookup has no height. **Fix.** A second function "what does a foot or
wheel touch here" with road, bridge, tunnel and roof. **Risk.** None for the mesh, which keeps the old one.

### W-05 · Weather and time of day change only looks and sound

Confirmed (code) · Fix: P4-08 · Test: REG-W05

**What happens.** In a storm, people walk as on a sunny day; nobody opens an umbrella or seeks shelter, wipers do not
move, traffic does not slow down. Lit windows do not follow the hour. **Why.** `WeatherState` feeds rendering, audio and
the vision of fighters. Crowd density depends on the hour only. **Responsible.** `population-setup.ts`,
`src/ai/density.ts`. **Also affected.** V-07. **Fix.** Weather as an input to density, routes, speed and gait, and a few
visible props (umbrella, wipers, awnings). **Risk.** Small.

### W-07 · Junctions on slopes meet their roads with a step

Confirmed (test, play) · Found and fixed in P1-16, not part of the audit · Test: REG-W07

**What happened.** Cars stopped dead in the middle of a clear road and lost a wheel. In mission 9 the way to the bridge
ran into an invisible edge 0.7 m high after 35 m. Of 1,253 road ends 103 met their junction with a step of more than
0.4 m and 27 with more than 1 m; the worst was 2.5 m. Seven roads, most of them dead ends, were hidden under the ground of the
yard they lead into, and beside the tunnel mouths about 45 m² of ground were missing. **Why.** `buildRoads()` in
`src/world/mesh/ground-mesh.ts` drew each junction flat at the height of its node. The roads end 10 to 25 m before the node, at
their own height on the slope. The headless tests drove on a test ground, and nobody had followed the roads of the city
over the real ground. A scripted run through the missions found it. **Fix.** `JunctionSurface` in
`src/world/gen/junction-surface.ts` gives every junction a surface that continues each road at the height where it ends. Lanes and
ground use the same one. The ground beside a road no longer rises above it. **Risk.** Junctions have more
triangles (11 % more ground triangles in the whole city).

### W-08 · Walls that cannot be seen from the road

Confirmed (test, play) · Found and fixed in P1-16, not part of the audit · Test: REG-W08

**What happened.** On the ramp of the tunnel one looked through the retaining walls into the harbour, bridges had an
open gap between deck and parapet when seen from the side, and the kerbs along the water were missing. All of them were solid.
**Why.** `MeshBuilder.wall()` faces left of the direction in which it is built, its callers assumed right, and faces are
drawn from one side only. **Fix.** The callers in `src/world/mesh/landmark-mesh.ts` and `ground-mesh.ts` turned round, the comment put
right, a test that counts faces toward and away from the road. **Risk.** None.

### W-09 · Roads lie level across a slope

Confirmed (test) · Fix: P4-07 · Test: REG-W09

**What happens.** On hillsides the kerb is high on one side and lies below the road on the other: 5 % of the kerbs are
more than 0.43 m above the road (1 % more than 0.70 m) and 5 % more than 0.10 m below it (1 % more than 0.33 m). **Why.**
Roads are level from side to side, pavements follow the ground. **Responsible.** `emitRoadRibbon()` and `buildSidewalks()` in
`src/world/mesh/ground-mesh.ts`. **Fix.** Roads that lean with the hill, lanes and parking spots with them. **Risk.** Cars drift on a
leaning road, so handling and traffic have to be tested with it.

### A-03 · One skid loop and one road loop for everything

Confirmed (code) · Fix: P6-04 · Test: REG-A03

**What happens.** A slide on wet grass squeals like one on dry asphalt. **Why.** `VehicleSounds` has one squeal and one
road loop per voice, driven by slip and speed. **Responsible.** `src/game/audio/vehicle-sounds.ts`,
`src/audio/synth/loop-sounds.ts`. **Also affected.** Feedback about grip. **Fix.** Loops per surface group (asphalt, wet,
grass and gravel, metal deck), chosen by the surface registry. **Risk.** Memory: about 0.8 MB per loop.

### R-02 · Rules read the drawn pose

Confirmed (code) · Fix: P1-09 · Test: REG-R02

**What happens.** Hits, blasts and distances depend on the frame rate: the drawn pose lags the physics by up to one step
and, for distant people, by several frames. Ragdolls start from the drawn skeleton. **Why.** Combat code reads
`view.root.position` (`explosions.ts`, `fire-system.ts`, `hitscan.ts`, `melee.ts`, `targets.ts`, `vehicle-impacts.ts`,
`enemy-manager.ts`, `enemy.ts`). **Responsible.** The `CombatTarget` interface, which exposes the view. **Also affected.**
Determinism of tests. **Fix.** `CombatTarget` offers the simulation position; the view stays for hit zones only, sampled
at the simulation time. **Risk.** Hit zones for fast targets need a check.

### R-04 · A crashed mesh worker leaves holes in the city

Confirmed (code) · Fix: P1-10 · Test: REG-R04

**What happens.** If a worker dies after start-up (for example out of memory), its chunks never arrive. **Why.**
`worker.onerror` in `src/world/streaming/worker-pool.ts` only rejects the start-up promise; requests in flight stay
pending, and the pool keeps sending work to the dead worker. **Responsible.** `WorkerPool`. **Also affected.** Ground
colliders: whoever drives there falls. **Fix.** Reject and repeat the pending requests, replace the worker, count
failures. **Risk.** None.

### R-06 · Quality never adapts to the machine

Confirmed (code) · Fix: P7-02 · Test: REG-R06

**What happens.** A player on a weak machine gets a slow game until they find the settings, and a preset change needs a
restart. **Why.** Presets are chosen by hand (`src/rendering/quality.ts`). `engine.applyGraphics()` can already change
resolution and view distance live, but nothing calls it automatically. **Responsible.** Missing controller. **Fix.** A
controller with hysteresis that adjusts resolution first (GPU-bound) or population and shadow distance (CPU-bound).
**Risk.** Visible pumping; needs slow steps. **Also affected.** Benchmarks, which must switch it off.

### R-07 · Crashes and blasts do not move the camera or the controller

Confirmed (code) · Fix: P3-07 · Test: REG-R07

**What happens.** The picture stays calm in a frontal crash or beside an explosion; the bonnet view stays level in a
rollover. **Why.** `ChaseCamera` has no shake and sets roll to 0; no code uses gamepad vibration. **Responsible.**
`src/rendering/camera/chase-camera.ts`, `orbit-camera.ts`, `gamepad-device.ts`. **Also affected.** The sense of force in
every crash. **Fix.** A small trauma model fed by impacts, with a setting to reduce it. **Risk.** Motion sickness;
default moderate, switchable.

### R-08 · Every person has a unique mesh

Confirmed (code) · Fix: P7-03 · Test: REG-R08

**What happens.** Each pedestrian costs about 6 ms to build and holds its own near (9,500 triangles) and far (2,100
triangles) mesh. That limits how many people the city can show and how fast it can fill a street. **Why.**
`buildCharacter()` bakes shape, clothes and colours into one geometry. **Responsible.**
`src/characters/rig/character-mesh.ts`, `rig/body/*`. **Also affected.** Memory, spawn hitches (limited to one near build
per frame; with other programs busy that one took 12 to 33 ms in P1-14). **Fix.** A pool of shared body shapes with colours and proportions as attributes or bone scales.
**Risk.** Less variety if the pool is too small.

### R-11 · The first car of each model is built while it appears

Confirmed (measured) · Found and fixed in P1-17, not part of the audit · Test: REG-R11

**What happened.** Single steps in which a car appeared took 24 to 33 ms in the traffic system alone, in the build before Phase 1 as
well. **Why.** `buildVehicleModel()` in `src/vehicles/body/vehicle-mesh.ts` keeps the mesh of every model, but made it only when the first
vehicle of that model was needed, in the middle of play. **Fix.** `warmUpShaders()` in `src/game/scenes/vehicle-setup.ts` builds all 15
while the city loads. **Risk.** Loading takes up to 0.3 s longer.

### R-12 · Prepared shaders are thrown away again

Confirmed (measured) · Found and fixed in P1-17, not part of the audit · Test: REG-R12

**What happened.** In the flythrough the picture stood still for a moment when the first car came near: the profiler showed a frame of
95 ms, 78 of them for compiling the paint of near cars. The build before Phase 1 did the same. **Why.** Loading prepares every
shader on sample objects and removes them. Three.js deletes a program with the last material that uses it, so it was
gone if no car stood near the camera at that moment. **Fix.** `keepPrograms()` in `src/rendering/kept-programs.ts` counts as one more user
of everything that loading has compiled. **Risk.** None; the programs stay in memory, as intended.

### R-10 · A lost graphics context leaves a white screen while the game runs on

Confirmed (play) · Fix: P1-10 · Test: REG-R10

**What happens.** Browsers can take the graphics context away: driver reset, sleep, lack of memory. In the test the
picture turned white, the HUD stayed, no message appeared, and the simulation went on at 60 steps per second, so a player
can be arrested or die without seeing it. After the context came back, the city was drawn again without the light from
the sky, visibly darker. **Why.** Nobody listens to `webglcontextlost`. Three.js restores its own resources, but not the
environment map that `SkyEnvironment` renders. **Responsible.** `GameRenderer`,
`src/rendering/environment/sky-environment.ts`. **Also affected.** Machines with little graphics memory, which are also
the ones where it happens. **Fix.** Pause and explain when the context is lost; on return, rebuild rendered textures and
continue. **Risk.** None; `WEBGL_lose_context` makes it testable.

### M-03 · Seven files between 1,000 and 1,800 lines carry most of the wiring

Measured · Fix: P7-05 and whenever a file is touched · Test: lint rule

**What happens.** `mission-stage.ts` (1,757 lines), `police-manager.ts` (1,294), `crowd.ts` (1,266),
`mission-runner.ts` (1,263), `enemy.ts` (1,208), `raycast-vehicle.ts` (1,151) and `audio-setup.ts` (1,087) each mix
several duties. **Why.** Features were added milestone by milestone. **Responsible.** Structure. **Also affected.** Speed
and safety of every change in them; `mission-stage.ts`, `police-manager.ts` and `audio-setup.ts` have no unit tests of
their own. **Fix.** Split along existing seams when a phase touches the file (for example
`Crowd`: steering, population, reactions). **Risk.** Regressions; only with tests in place, and never as a separate big
rewrite.

### Q-02 · No benchmark for crashes, panic or cutscenes

Confirmed (code) · Fix: P1-13 · Test: the scenarios themselves

**What happens.** The benchmark scenarios are flythrough, street, traffic, combat, police and playground. Rain at night
can be chosen with options, but belongs to no fixed set. Between
14 December and this audit nothing was measured, although water, voices, cutscenes and vehicle recovery were added.
**Why.** Benchmarks run by hand. **Responsible.** `scripts/bench.mjs`, `src/game/bench.ts`. **Also affected.** Budgets of
all phases. **Fix.** Add `crash` (pile-up with props and ragdolls) and `panic` (gunfire in a full street), and record a
run per phase. **Risk.** The reference laptop often has background load; compare builds back to back.

---

## Low findings

| ID | What happens | Why, and where | Also affected | Fix | Risk |
|---|---|---|---|---|---|
| K-09 | One sinks into the pitched roofs of 629 houses and through the 27 sawtooth roofs | `buildingHulls()` ends at the top of the walls | Bodies, grenades, anyone who gets up there | Add a wedge per roof (P4-07) | More hull points per chunk |
| V-11 | Righting a car also puts torn-off wheels back; only the player's car is recognised as stuck | `VehicleRecovery.setDown()` re-attaches wheels; `stuck` is only counted for the player | Damage model, traffic | Done in P3-08: damage stays, cars with an AI driver back out, drive round or are helped | A three-wheeled car must still be able to drive away: tested |
| V-12 | A car on top of a body or another car does not press on it; wheels do not feel props | `RaycastVehicle` applies the wheel force only to itself; `WHEEL_RAY_GROUPS` leaves props out. Whoever lies still has no body in the simulation at all | Pile-ups, debris under a car | Done in P3-08: the opposite force goes to whatever carries the wheel; people who lie still are solid again when a vehicle comes over them | Jitter in stacks: they come to rest within 4 s |
| V-13 | The driver's shoes stick out under the floor, seen on the sedan from the side; in the sports car (vireo) the head comes through the roof | One seated pose for all people and all cars: shoes 26 to 33 cm under the floor in every model, heads up to 21 cm through the roof of the two low ones | Any car with a person in it; the view from the seat of the sports car was above its roof | Done in P3-08: the pose is fitted to the seat (`src/characters/anim/sitting.ts`) | None |
| V-14 | The hands of a motorbike rider are beside the tank, not on the handlebar | The pose `sitRide` is made of fixed angles. Found in P3-08 | Every motorbike | Fit it like the pose in cars, with the grips as the place of the hands | None |
| C-07 | Feet stand level on a slope and hover at the toe or heel | Foot IK adapts the height only (`CharacterView`) | Hills in Linden Heights | Tilt the foot to the ground normal (P2-06) | None |
| C-08 | Player melee has light combos, a bat and a sneak takedown; no block, dodge or grab | `Melee`, `WeaponState` | Fist fights in missions | Optional (P2-11) | Scope |
| C-09 | Whoever runs against a wall stands still but keeps the full running speed inside (4.6 m/s), and leaves at once with it when the wall ends | `CharacterMotor.slideAlongWalls()` reads `normal2` as pointing away from the wall; it points at it. Found in P1-03 | Starting along a wall, jumping up beside one | Use `normal1`, then check jumping, climbing and steps (P2-06) | Jumping onto ledges relies on the speed that is kept |
| N-10 | Nobody walks over the bridges | The sidewalk graph has three parts: 3,007, 2,804 and 1,807 nodes (`buildSidewalkGraph()`) | Lively bridges, routes for story characters | Walkways on both bridges (P4-07) | Changes the layout hash |
| N-11 | Around 27 of 254 blocks people walk on the edge of the kerb, half on the road | `buildSidewalkGraph()` moves the outline of a block inward with `insetPolygon`; where a side is too short for that it takes the kerb line itself (652 of 7,618 nodes). Found in P1-12 | Crowds beside traffic | `insetPolygonRobust`, which works for all 27 (P4-07) | Changes the layout hash; places of the story may move |
| F-04 | The helicopter and the cameras cannot be shot or hit | No collider and no combat target (`HeliView`, `createCctvMesh()`) | Police chases | Add a body and a target (P4-07) | Balance |
| F-05 | Glass, wood and thin metal stop every bullet; only spike strips burst tyres | `Hitscan` ends at the first hit; tyres are not a hit zone | Cover, chases | Tyre zone (P3-03), penetration by material (P5-09) | Difficulty |
| W-06 | Rain and wet ground under bridges, awnings and in the tunnel | `Rain` and the wetness uniform are global | Atmosphere | A cover mask from the height of the world above (P4-06) | One texture lookup |
| A-05 | Passing cars keep their pitch; one horn per class; only the nearest fire is heard | Doppler only in `SirenVoiceBank`; one fire loop | Traffic noise | Reuse `dopplerFromMotion()`, vary horns, share fire voices (P6-06) | Voice budget |
| A-06 | In a crowd, the steps you hear may belong to people farther away | `Footsteps.update()` takes the first six within 16 m in list order | None | Sort by distance (P1-12) | None |
| R-09 | 50 stash matrices are uploaded every frame; the GPS route runs on the main thread every 1.2 s; `requestMissing()` allocates; the crash-sound map never forgets a vehicle | `activity-setup.ts`, `map-setup.ts`, `chunk-streamer.ts`, `audio-setup.ts` | Frame time, memory | Small clean-ups (P7-04) | None |
| M-01 | In chases every reported impact within 8 m of the player's car counts as a ram | `STAGE.ramForce` is 8, the event is in newtons | Boss car health | Compare the speed change (P1-10), later read the impact record (P5-08) | Mission balance |
| M-02 | A mission that names an unknown place would stop the game | `MissionRunner.place()` throws; with R-03 that is fatal | None today: the validator catches it in tests | Fail the mission instead (P1-10) | None |
| M-04 | A pedestrian killed by a car is not counted; every exploding vehicle is credited to the player; heat, the current car, its damage and knocked props are not saved | `ped:hitByVehicle` without statistics; the `vehiclesDestroyed` counter in `economy-setup.ts`; `SaveGame` | Statistics, trust in saves | Attribution with the impact record (P5-05), saved state (P4-05) | A save migration |
| Q-03 | GPU problems, High settings and real frame rates are never tested automatically; headless mission tests teleport | SwiftShader in `playwright.config.ts`; `ScriptWorld` | Late discovery | A nightly run on a real GPU (P7-08), other browsers (P7-09) | Needs a machine |

---

## Suspected problems

| ID | Suspicion | Why it was only a suspicion | Result, or how to test it |
|---|---|---|---|
| S-01 | Streets stay empty for some seconds after a respawn or a long teleport | `Crowd.fillTime` and `TrafficManager.fillTime` are never reset, so the fast first fill happens once per session. The effect was not timed | **Confirmed and fixed in P1-15:** one second after a jump there were 2 cars and 9 people within 120 m, against 18 and 19 at the start of a session. The quick first fill now also follows every jump: 11 and 39 after one second |
| S-02 | A player in cover behind a car stays in cover when the car drives away | `PlayerCharacter.cover` keeps the spot; no test was run | **Confirmed and fixed in P1-15:** the player stayed crouched behind nothing. Cover now ends 0.3 s after whatever stood there is gone |
| S-03 | Bodies on a moving vehicle get up in its path or inside it | Follows from K-04, only standing cars were tested | **Closed in P1-15:** after the repairs of P1-05 nobody got up on or inside a moving vehicle in 18 runs (bus, van and sedan at 3, 8 and 15 m/s). Whoever lies on a vehicle that drives on stays limp and rides along |
| S-04 | Long sessions grow in memory | Benchmarks last about a minute; maps such as the crash-sound map only grow | A 60-minute automatic drive with memory samples (P7-08) |
| S-05 | Single frames of 60 to 200 ms at street level | Seen in the benchmark of 23 December with only 17 to 21 ms of main-thread work, so the cause is outside the script: GPU, driver or the machine | **Passed on to P7-08.** In 29 street runs of 70 s there were 0 to 4 frames above 50 ms each, in old and new builds alike. The longest took 121 ms, of which the game's script needed 17 ms. With vsync they came in one of two runs of the old build and in none of the new one. Other programs were busy during all of them, so the machine itself cannot be ruled out. At the end of Phase 1, three runs each in turn: with vsync 1, 5 and 5 such frames before the phase and 2, 1 and 0 after it; without vsync 0, 1 and 3 before and 5, 0 and 8 after. In the longest of them the systems of the game needed 26 of 209 ms. What fills the rest is not proven |
| S-06 | The player lies limp longer in the real game than in the test (7.6 and 8.8 s against a median of 3.3 s) | Two samples on a slope beside a rolling car | **Closed in P1-15:** 144 falls on 0, 5 and 10 % slopes at 4 to 18 m/s. The median is 2.7 to 4.2 s, the longest 6.9 s, and the slope makes no difference to the median. That is long because the body is limp, which is C-02 (P2-07) |
| S-07 | Parked cars visibly appear on long straight streets | The code has no view test (N-09); the moment was not filmed | **Confirmed, small:** in 160 s of driving at 50 km/h, 4 of 129 parked cars appeared in view with no building in between, at 96 to 138 m. It belonged to N-09 and is fixed with it (P2-10) |
| S-08 | Physical traffic cars sometimes run a red light | The counter showed 1 to 3 violations in four play sessions, the headless run with kinematic cars has none. `TrafficSim.track()` takes the position from the body, which can brake later than planned; the single case was not traced | **Confirmed and fixed in P1-12:** cars appeared at full speed a few metres before a red light |
| S-09 | A car the player has left falls out of the world when the ground under it is unloaded | Found while reading for P1-15: the solid ground ends at about 270 m on Medium, such cars are kept up to 400 m | **Confirmed and fixed in P1-15** for cars that are not asleep, with a running engine or on their roof: they fell through the street. They are now held in place until the ground is back |
| S-10 | Officers look for a way to the player again and again | In two of four police benchmarks at the end of Phase 2 the officers took 0.7 and 1.0 ms per frame instead of 0.2. In the profile of one of them most of it was the search in `LocalPlanner`. `Enemy` remembers a way it has found, but not that there is none. Whether that is the cause was not traced; the code is older than Phase 2 | Count failed searches; if that is it, remember them for a second or two (P7-04) |

## Checked and not confirmed

These were suspected at first and did not hold:

- **Shaking in normal walking.** 20 pedestrians and the player, recorded for 6 s in two districts: no heading reversals,
  body acceleration at most 3.6 m/s² for pedestrians, height changes below 4 mm per step. Fast changes in the legs
  belong to the heel strike.
- **People vanishing in plain view.** In 60 s of driving, 218 people were removed, none inside the view.
- **Bodies hurling cars away.** One of about 50 bodies that came to rest on a car threw it when standing up (38 m/s, a
  van). It is a rare side effect of K-04, not a normal case.
- **Wheels of parked cars turning.** Fixed before this audit; `vehicle-world.int.test.ts` guards it.
- **Errors in the console.** None in nine play sessions of the production build.

## Technical debt apart from bugs

| Item | Note |
|---|---|
| `GAME_VERSION` in `src/game/engine.ts` still says `0.10.0-m10` | Saves carry it; update it with each release |
| 20 of 64 events are sent but have no listener: `vehicle:damaged`, `vehicle:onFire`, `vehicle:drowned`, `ped:panicked`, `weather:changed`, `weather:lightning`, `crime:committed`, `crime:witnessed`, `crime:reported`, `crime:callStopped`, `enemy:surrendered`, `combat:weaponSwitched`, `shop:purchased`, `stash:found`, `mission:retried`, `mission:abandoned`, `game:ready`, `game:loaded`, `game:timeScaleChanged`, `debug:sceneReset` | Not harmful. Several are exactly what Phases 2, 5 and 6 need |
| `enemy:retreating` is declared but never sent | Remove or use |
| Interface texts are written in the code | No way to translate the game |
| No touch controls, colour-blind options, subtitle size, field of view or camera-motion setting | Accessibility |
| `README.md` still mentions checking the frame rate again as the next step | Can be closed with the numbers in the architecture audit |

---

## Appendix: experiments

All experiments ran against the unmodified source. The headless ones use Rapier in Node with the game's own classes
(`VehicleManager`, `VehicleDamage`, `NpcManager`, `Crowd`, `TrafficSim`, `PropManager`) on flat ground or in the
generated city with seed 74613. The scripts are not part of the repository; task P1-01 turns the useful ones into
permanent tests. The play sessions drove the production build through `window.__HARBOR__` at Medium, 1280 × 720, on the
Radeon 780M.

| Exp. | Question | Result |
|---|---|---|
| E1 | Does a wheel ever come off? | 24 wall crashes at 15–45 m/s, 3 models: peaks 756–2,737 m/s², no wheel lost, engine 60 % each time, 1–11 impact events |
| E2 | Is a roof landing noticed? | 12 drops from 2–10 m: 0 impacts. On the wheels from 2 m: 225 m/s², windows shattered |
| E3 | Car against a standing person | 3 m/s: 3 → 0.12 m/s, engine 91–92 %. From 5 m/s: no impact on the car. Death from about 11.6 m/s |
| E4 | Person walks into a parked car | Pushed in 6 s at 1.4 m/s: compact 3.4 m, sedan 3.5 m, bus 3.9 m; at 5 m/s the bus 12.1 m |
| E4b | Crowd of 24, car across the sidewalk, 60 s | Moved 1.4–10.1 m, 11–80 impacts, windows gone in all runs, engine 0 % in 4 of 6 |
| E5 | Body motion | Roll 0.46–1.18°/g, dive 0.90–2.35°/g, ride 1.34–2.04 Hz, braking 0.70–1.09 g |
| E6 | Ragdoll limit | The ninth victim freezes the oldest at 1.15, 1.57 and 2.12 m |
| E7 | Damage by speed | Wall: crack at 5 km/h, shatter at 11 km/h, −40 % at 43 km/h. Two cars: 11 and 25 km/h |
| E8 | Dodge beside a wall | 2.01 m inside the wall |
| E9, E35 | Street furniture | Sedan at 79 km/h ends at 1.3–1.8 m/s on all five types; lowest speed that topples: 0.8–1.2 m/s; back to 34 km/h after 2.8 s |
| E10 | Approach test | Away at 3 m/s: 2 damage. Towards at 3 m/s: none. Towards at 5 m/s: 17.5 |
| E12 | Height in traffic | Stops for people 8 m above and below |
| E13 | Surface on roads | Meridian "plaza" 4,037 of 4,051 samples, Linden "grass" 3,803 of 3,805 |
| E14 | Flee direction | 49 % towards the attacker, 45 % with the attacker's position |
| E15 | Wreck in the lane, 180 s | One lane: 0 of 4 pass. Two lanes: 3 of 4 |
| E16 | Ragdoll at 90 Hz | Steps of 0, 14.0, 13.9 cm; up to 14.1 cm off the smooth path |
| E17 | Roof heights | 605 of 605 flat roofs 1.10 m too high; 629 gable and 27 sawtooth roofs without a collider |
| E20 | Furniture on sidewalks | 90.7 km of links; trees 1,270 of 2,738 on the centre line; Linden: one walk-through per 63 m, Meridian: 1 in 2.9 km |
| E25 | Appearing and disappearing | Driving on Medium: 30 of 218 spawned in view, 0 removed in view |
| E40, E41 | Do the proposed fixes work? | Loose props: 3–10 % speed loss. Solver groups on both sides: car moved 0.00 m |
| E42 | Driving over a body | Lift 1–3 cm, sedan 10 → 7.5 m/s (8.6 on a free road), no event |
| E45–E47 | Getting up beside or on a car | On a car: 30 of 40 stand up inside it |
| E48 | Knocked down uphill | 0.51 m (5 %) and 0.94 m (10 %) under the ground, in all runs |
| E49 | Slopes in the city | Linden Heights: 13 % of sidewalks and lanes steeper than 5 % |
| E50 | Time on the ground | Median 3.3 s, usually 2–6 s, 2 of 72 above 8 s |
| E51 | Does Rapier deliver what an impact record needs? | Frontal hit: direction, 5 points, 21,431 N·s against 21,489 N·s of lost momentum. Glancing hit: 9 steps of contact at 17.8 m/s, tangent impulses always 0 |
| E52 | Limits and muscle tone for ragdolls | Beyond the limit, median: waist 137 → 11°, neck 115 → 2°, shoulder 122 → 13°, hip 139 → 7°; single shoulders still up to 94°. 8 moving bodies: 0.49 → 0.70 ms per step |
| E53 | Cost of a line-of-sight ray of 40 m downtown | 3 to 4 µs on a busy machine |
| Play 1 | Lamp and bin at 58 km/h | Standstill in one step, engine 1,000 → 600, windows shattered |
| Play 2 | Mission roofs | Player 1.10 m above the drawn roof on all three |
| Play 3 | Bail-out uphill and downhill | 0.64 m under the road; about 10 s without control |
| Play 4 | Walking people | No shaking; the player ran into a street tree or lamp |
| Play 5 | Pedestrian hit at 50 km/h, 47 people around | 2 ran, others walked on |
| Play 6 | Car left on a sidewalk, 88 s | Pushed 3.1 m (Meridian) and 4.0 m (Linden), engine −32 % and −13 % |
| Play 7 | Graphics context lost and restored | White screen, simulation continues, no message; darker picture afterwards |
| Play 8 | Walk through the leg of a dock crane | No resistance: 8 m in a straight line through the centre of the leg |
| Play 9 | What do people and traffic cost? | With 48 pedestrians and 24 cars 14.5 ms and 276 draws, without them 7.5 ms and 199 draws (busy machine); 1,824 of 2,434 scene objects are bones |
