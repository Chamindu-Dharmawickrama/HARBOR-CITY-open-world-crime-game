# HARBOR CITY

**An original open-world crime game that runs in the browser.** Explore a procedurally generated harbour city on
foot, by car, by motorbike and by boat, by day and by night, in sun, rain, storms and fog, among AI traffic and crowds
of pedestrians, run from the police, play a ten-mission story, drive fares, parcels and street races, hunt Stashes, shop for
weapons and clothes, and save your game. Built with TypeScript, Three.js and
Rapier physics. Every building, vehicle, character, animation, sound and song is generated in code; the game uses no
external art or audio assets.

**Built by [Chamindu Dharmawickrama](https://github.com/Chamindu-Dharmawickrama) using Claude Opus 5.5.**

> **✅ Complete.** All 13 milestones (M0–M12) are done. You can play from the ferry to the end of the ten-mission
> story, and the city stays open after it: side jobs, street races, Mayhem, the Export Board and 50 Stashes, through a
> day and night cycle with changing weather, synthesised sound and three radio stations, with a map, shops,
> safehouses and saves. To play, see [Getting started](#getting-started) and [How to play](#how-to-play).

| | | | |
|---|---|---|---|
| ![Noon: the player and a pedestrian at a crossing, with sun shadows, cracked paving and glass offices](docs/screenshots/noon-shadows.jpg) | ![Dusk: a car at the crossing under a pink sky, with lit shopfronts](docs/screenshots/dusk-headlights.jpg) | ![Night in the rain: lit rooms behind the windows, a glowing sign and a wet street](docs/screenshots/night-rain.jpg) | ![Morning fog on the same street corner](docs/screenshots/morning-fog.jpg) |
| Noon: sun shadows, weathered paving, glass offices | Dusk: a pink sky and lit shopfronts | Night in the rain: lit rooms behind the windows, wet streets | Morning fog |

| | | | |
|---|---|---|---|
| ![A green sedan parked at the kerb, with its cabin, tail lamps and alloy wheels, in front of shopfronts with rooms behind the glass](docs/screenshots/car-sedan.jpg) | ![A red sports car parked by a park with broadleaf and conifer trees](docs/screenshots/car-sports.jpg) | ![A downtown sidewalk: recessed windows, shopfronts, cracked slabs, lamps and a hydrant](docs/screenshots/facades.jpg) | ![A suburban street with houses, garden trees and street lamps](docs/screenshots/suburbs.jpg) |
| Every car is modelled in code: cabin, lamps, wheels and clear-coat paint | A sports car by the park: leaf-cluster trees and tiered conifers | Recessed windows, shopfronts with rooms behind them, weathered slabs | Linden Heights: clapboard houses, garden trees, street lamps |

| | | | |
|---|---|---|---|
| ![Six generated pedestrians standing in a row, each with a different build, face, outfit and stance](docs/screenshots/people-lineup.jpg) | ![Dez, Marla Voss and Nico Pell up close](docs/screenshots/people-cast.jpg) | ![Three story characters walking, seen from the side](docs/screenshots/people-walk.jpg) | ![The player and two pedestrians walking along a downtown sidewalk](docs/screenshots/people-street.jpg) |
| Six generated pedestrians: every build, face, outfit and stance differs | Story characters up close: Dez, Marla Voss and Nico Pell | Walking is synthesised: heel strike, toe roll, arm swing | On the street: everyone walks a little differently |

| | |
|---|---|
| ![Copperline Bridge between the docks and downtown](docs/screenshots/copperline.jpg) | ![Meridian downtown seen from the harbour](docs/screenshots/downtown.jpg) |
| Copperline Bridge, from Gantry Point docks to Meridian | Meridian (downtown), seen from the harbour |
| ![AI traffic at a junction: a van, a sedan and pedestrians by the park](docs/screenshots/street-traffic.jpg) | ![Driving a taken police cruiser at 81 km/h with the chase camera](docs/screenshots/driving.jpg) |
| Street level: AI traffic and pedestrians at rush hour | Driving a taken police cruiser: chase camera, gear and speed readout |
| ![A firefight in the combat test arena](docs/screenshots/combat-arena.jpg) | ![A molotov fire on the road at dusk](docs/screenshots/molotov.jpg) |
| The combat test arena: the squad in cover, bullet holes in the wall | Molotov: ground fire and smoke at dusk |
| ![The opening cutscene: Cass on the quay with the ferry behind, and the title card](docs/screenshots/mission-start.jpg) | ![Mr. Brack and his cousins talk to Dez and Cass at the coffee cart, with a subtitle](docs/screenshots/mission-dialogue.jpg) |
| Mission 1 opens on the quay: a cutscene, with the ferry Cass came on | The coffee cart: Mr. Brack has come about Dez's debt |

<sub>Every screenshot was captured in the game on a Radeon 780M at 1920 × 1080: the city on the Medium preset, the
character lab (`?scene=lab`, third row except the last) on High. Retaken for the cars and city update (15 December 2026);
the two Mission 1 pictures for its rebuild (23 December 2026, RTX 3050).</sub>

---

## Contents

- [The game](#the-game)
- [Features](#features)
- [Getting started](#getting-started)
- [How to play](#how-to-play)
- [Controls](#controls)
- [Developer tools](#developer-tools)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Testing and quality gate](#testing-and-quality-gate)
- [Performance](#performance)
- [Project status](#project-status)
- [Known limitations](#known-limitations)
- [Original IP](#original-ip)
- [Credits](#credits)

---

## The game

Cass Moreno steps off the ferry into Harbor City with $500 and nothing else. An old friend, Dez, is waiting on the
quay with a car, a lot of promises and a loan shark behind him. Marla Voss, who runs a smuggling yard on the docks, needs a driver. Teo Krane, a club owner, has bigger plans for
Cass, until he sells Cass out to a police captain. Over ten story missions Cass goes from driving a stolen car
across the bridge to storming Krane's tower. On the way there are car chases, an escort through an ambush, a
midnight stealth job, a bank getaway, a speedboat chase, a sniper's roof, a rooftop fight and a run through
police roadblocks.

Between missions the city is yours. You can steal any car, drive fares in a cab, deliver parcels, chase suspects in
a police car, race three AI drivers, take on Mayhem challenges, sell cars to the Export Board and hunt 50 hidden
Stashes. You can buy guns and clothes, keep cars in your safehouse garages, and try to stay ahead of the Harbor City
Police Department. When the story ends, the city stays open.

The city is three islands joined by two bridges and a tunnel, with about 3 km² of land in a 2.6 × 2.2 km world:

| District | Character |
|---|---|
| **Meridian** (Downtown) | Towers, plazas, neon, nightlife |
| **Gantry Point** (Industrial docks) | Warehouses, cranes, container yards, piers |
| **Linden Heights** (Suburbs) | Houses, parks, strip malls, gentle hills |

**Copperline Bridge** joins the docks and downtown, **Halvard Bridge** joins downtown and the suburbs, and the
**Undertow Tunnel** runs under the water from the docks to the suburbs.

## Features

### The city
- Generated from a seed: islands, road network (warped grids, ring road, bridges, tunnel), blocks, lots, buildings,
  shop signs, street furniture and parking spots.
- Deterministic: the same seed produces a byte-identical city in Node and in Chrome, and a test checks this.
- Roads meet their junctions without a step that stops a car, on hillsides too. A test follows both wheel tracks of every lane
  and turn, 411 km, over the real ground.
- Generated in Web Workers and streamed in 128 m chunks, with near/mid/far detail rings and occlusion culling. A
  whole frame on the Medium preset takes about 160–290 draw calls: the city, traffic, people, shadows and
  post-processing all included.
- Facades are shaded in detail without textures. Windows are set back in the wall, so their reveals shift as you
  walk past, and behind every pane there is a room with a back wall, a floor, a ceiling with its lights and a piece of
  furniture, seen in true perspective. Windows have frames, mullions, sills and stone lintels, and many have blinds or
  curtains. Each building style has its own wall: brick laid course by course, precast concrete panels, painted
  render, corrugated metal and clapboard siding. Streaks run down below the sills and grime collects near the
  ground. Street level has shopfronts with sign fascias, glazed office lobbies, roller shutters on warehouses and
  front doors on houses. Glass towers reflect the sky pane by pane.
- Roads have worn markings, darker oil lines down each lane, polished wheel tracks, repair patches, crack networks
  and manhole covers. Sidewalks are weathered concrete slabs with stains and the odd broken slab. Yards are cracked
  hardstanding, and lawns have dry patches and worn earth.
- Trees are built from lumpy leaf clusters on real branches, with tiered conifers among them, and gardens in
  Linden Heights have their own trees. Lamps, benches, bins, hydrants and traffic lights are modelled in detail, and
  at night the street lamps light the trees and furniture under them.

### On foot
- Walk, sprint (with stamina), crouch, jump, climb ledges and swim. Falls cause damage. When you die the
  **FLATLINED** screen shows and you respawn.
- Crossfades between moves, an upper-body aim layer, hit flinches, and foot IK on kerbs and slopes (see People below).
- A third-person camera that does not clip through walls. Every frame is checked. There is also an over-the-shoulder
  aim view.
- Keyboard and mouse, or gamepad. Every control can be rebound, and settings are saved in the browser.

### People
- Everyone is built in code from an anatomical body with real proportions. Each head is sculpted, with eyes, brows,
  lips, ears and a hairline. Clothes have collars, necklines, hems, cuffs and open jackets over a shirt. Light wraps
  softly through skin, cloth catches light at its edges, and ambient occlusion is baked into armpits, collars and
  folds. Each person has a detailed mesh up close and a light one far away, both on one 22-bone skeleton. Crowds
  build the detailed mesh only when someone first comes near.
- Walking and running are synthesised from foot paths with leg IK rather than keyed by hand. The heel strikes, the foot
  rolls and pushes off the toes, and the pelvis bobs, sways and turns. The arms swing against the legs. Planted feet do
  not slide at any speed from a stroll to a sprint, and taller people take longer strides.
- No two people move quite alike. Arm swing, posture, how the shoulders and head are carried, and breathing come from
  each person's age, build and a personal seed. Older people stoop a little and swing their arms less.
- Standing still, people shift their weight from leg to leg. Some fold their arms or put their hands in their pockets
  or behind their back. They breathe harder after a sprint, lean into turns and acceleration, and glance at you when
  you pass close by.
- They stand still when they stand still. The character controller rests on any ground it can walk on instead of being
  pushed into it every step, so nobody shakes or bobs while standing or walking, and nobody creeps down a slope; ground
  too steep to stand on still slides you off. A physics test and an end-to-end test check this.
- They walk forwards, sideways, backwards and diagonally with a gait for each, upright and crouched. Starts, stops and turns are
  worked out foot by foot: a foot on the ground stays where it is until the body needs it elsewhere. Feet follow the slope.
- Falls have joints with limits and muscles. Whoever is awake raises their arms and bends their knees, and gets up sooner the
  better they are; the dead are limp.
- A shot in the leg, a crash or a deep fall leaves a limp that heals. Passers-by who are badly hurt stay down for a while, hold the
  wound, call for help, and are back on their feet sooner when somebody helps.
- The character lab (`?scene=lab`) lines people up to inspect their bodies, faces, stances and gaits from any angle.

### Vehicles
- 13 road vehicles (compact, sedan, taxi, sports, muscle, pickup, van, bus, motorbike, police, ambulance, SWAT truck,
  armoured truck) and 2 boats.
- Every car is modelled in code: a lofted body with shoulder lines and wheel arches, a glasshouse shaped around the
  seats, wrap-around headlamps with projectors and daytime running lights, tail lamps, grilles, mirrors, wipers,
  number plates, and a full cabin (seats, dashboard, steering wheel that turns with the wheels) behind tinted glass
  you can see through. Wheels have rims, tyres and brake discs; the front wheels steer and every wheel rides its
  suspension. Paint has a clear coat and metal flake, and each car carries its own share of road grime. Cars far
  away switch to a lighter model.
- Custom raycast vehicle physics: a tire model with combined slip, torque curves, clutch, an automatic gearbox (manual
  is optional), limited-slip differential, ABS with brake-force distribution, traction control, stability control and
  aerodynamic drag. Boats float on buoyancy springs.
- Steering is tuned for speed: full lock turns as hard as the tyres allow at any speed, keyboard steering ramps in
  faster on city streets and gentler on the highway, and stability control keeps a quick lane change or hard braking
  in a bend from spinning the car. A PIT or a shunt still spins you.
- What is under each wheel matters. In the rain a car needs about a third more road to stop, on grass three quarters more, and
  gravel lies in between. Two wheels on the verge brake less than two on the road.
- Every class moves in its own way: a sports car hardly leans, a van or a bus sways through a bend, and noses dip when you brake.
- An analog speedometer in the bottom-right corner: a needle over a dial printed for the car's top speed, a rev ring
  with its red zone, digital speed, gear, warning lamps (stability control, engine, heat, tyre, fuel, parking brake) and a trip meter.
- An automated handling harness tests every class for acceleration, top speed, braking, cornering grip, step-steer
  response, a lane change and braking in a bend at speed, and stability.
- You can steal parked cars, smash the window and hotwire locked ones, or pull drivers out.
- A car on its roof, side, nose or tail is not the end of the drive. Press **G** at the wheel to roll it back onto its
  wheels (it does so by itself after 8 seconds), or climb out and push it over from outside with **F**. People always get out onto
  clear ground beside the wreck. Where there is no room to stand it up, or it is jammed and going nowhere, it goes back to
  the nearest clear road.
- Crash damage goes by how suddenly the car was stopped or thrown. At 8 km/h into a wall nothing breaks, at 20 the
  windows crack, at 50 they are gone, and faster crashes ruin the engine. Engines catch fire, and explosions can set off nearby cars.
- Where a car was hit decides what goes wrong. A broken radiator lets the engine boil, a torn tank runs dry, a bent wheel pulls the
  car to one side, a corner loses its lamps, and wheels tear off in hard corner hits. Tyres can be shot. After one crash at 50 km/h
  every car can still be driven.
- Dents sit where the blow was and look the same from near and far. Bonnets spring open, bumpers hang down, doors stand ajar, and
  in harder crashes they come off and lie on the road.
- Crashes hurt the people inside, from about 40 km/h on. Drivers are dazed or knocked out over the wheel, and limp away later. How
  much a crash hurts you is a setting: off, mild or realistic.
- Tyres leave marks, smoke when they slide, throw up dust on gravel and spray on wet roads. Metal that scrapes along a wall or the
  road throws sparks.
- You feel a crash, a blast or a hard landing: the picture jolts for a moment and the controller vibrates. The views from the
  hood and the seat lean with the car. Each of these can be turned down or off.
- Street furniture gives way: bins, benches, hydrants, lamps and traffic lights break off and fly, and a car at city speed
  loses 4 to 11 % of its speed on one. A slow car is stopped by a lamp.
- Camera views: chase near, chase far, hood and driver's seat.

### Traffic and pedestrians
- Lane-following AI traffic: car-following, traffic lights with signal phases, right of way at junctions, lane
  changes, and stop-or-go decisions on amber.
- Drivers react to the world. They pull over for sirens, flee gunfire, put the hazards on or abandon the car after a
  knock, and you can carjack them. In the rain they drive slower, keep a longer gap and brake earlier for bends.
- Drivers who are stuck in front of something back out and drive round it.
- Pedestrians follow daily routines on the sidewalk network. They cross on the walk signal and walk round lamps, trees and parked
  cars. On the way they stop to talk, sit on benches, lean on walls, look at shop windows, phone, read or eat.
- They see and hear what goes on: crashes, fires, fights, horns, a drawn gun, somebody who lies there. Walls hide it, distance
  and darkness make it harder to notice, and nobody reacts at once. What they do depends on their character and on the
  danger: walk on, look, step back, film, help, call the police, freeze, hide, run, or tell somebody off.
- Whoever flees runs away from the attacker and looks for a corner, a car or a shop entrance to hide behind.
- People and parked cars come into being where you do not see it, or fade in far away, and nobody vanishes before your eyes.
- A car that rolls into someone pushes them aside, a faster one makes them stumble, and a fast
  one throws them. This works the same for passers-by, officers, fighters and you.
- Density follows the time of day and the district, capped by the quality preset.
- The test suite runs a 10-minute headless simulation of 160 cars: no red-light runs and no junction conflicts.

### Combat
- Nine weapons with their own handling: fists and a bat (melee combos with a knockdown finisher), a pistol, an SMG, a
  pump shotgun, an assault rifle, a scoped sniper rifle, frag grenades and molotovs. Fire modes, magazines, reloads,
  spread that blooms and recovers, learnable recoil patterns, damage falloff and headshot multipliers are all data.
- Shots are traced against per-bone hitboxes (head, torso, pelvis, arms, legs), so a headshot is a headshot. Bullets
  leave the gun toward the crosshair, so cover between you and the target stops them.
- Grenades bounce and go off on a fuse; molotovs break on impact and the fire spreads over the ground. Blasts knock
  people down, push and damage cars, and set off chain reactions.
- Effects: muzzle flashes, tracers, bullet holes, ejected casings, sparks and dust by surface, blood, glass, splashes.
- Ragdolls for everyone, the player included: shots push the body part that was hit, a car that hits you knocks you
  down, and people get back up after a knockdown, on real ground with room to stand, not under the road or inside a car.
- Enemy AI: fighters notice you by distance, light, stance and movement, hear gunshots and footsteps, remember where
  you were and tell their squad. They take cover, peek and shoot, flank a hiding player, throw grenades at you behind
  cover, rush when they have the upper hand, fall back when morale breaks, and some surrender. A test arena
  (`arena` command) shows it all, and a headless test checks cover, flanking and retreat every build.
- Sneak takedowns: come up behind a guard who has not spotted you and one melee strike takes them down.
- Gamepad lock-on (flick the right stick to switch targets), optional mouse aim assist, a sniper scope, and wall cover
  for the player (crouch behind low cover, step out from a corner).
- Punched pedestrians sometimes fight back. Drivers shot at the wheel slump over and their car rolls to a stop.

### Heat and police
- Crimes need witnesses. Shooting, assault, murder, car theft, carjacking, hit-and-run, explosions, arson and
  attacking officers all have a heat value, but nothing happens unless someone sees it: officers report at once,
  security cameras on downtown corners after a moment, and passers-by pull out a phone and call it in a few seconds
  later — unless you stop them first. No witnesses, no heat.
- Six heat badges, each sending more of the Harbor City Police Department (HCPD): patrol officers on foot and in
  cruisers; pursuit cruisers that ram, PIT and box you in; roadblocks with spike strips on the road ahead of you; SWAT
  vans and a helicopter with a searchlight; a second helicopter with a marksman; and armoured trucks with soldiers.
  Patrol cars already driving in traffic join the chase, and traffic pulls over for the sirens.
- At low heat officers walk up with their guns raised to arrest you; from three badges (or once you draw a gun or hurt
  one of them) they shoot. Officers use the same combat AI as the gangs: cover, flanking, radio calls.
- Losing them: the police know where you are only while they can see you. Out of sight, they search an area around
  where they last saw you; stay out of it and the badges drop one at a time. Hiding (crouched and still, or in a parked
  car with the engine off) and switching cars unseen speed it up. A **Fresh Coat** respray (one bay per island, marked
  by a glowing column) clears the heat for $200 — if nobody saw you pull in.
- **CUFFED**: stand still or get stopped near officers at low heat (or get knocked down at any heat) and you are
  arrested: a fine of $150 per badge, weapons confiscated, released at the nearest HCPD station. **FLATLINED**: you
  wake up at the nearest hospital with a $250 bill and no armour. Your cash is shown under the badges.

### Story missions
- Ten story missions, paying $500 to $15,000 each; better guns unlock at Ironside Arms as the story goes on.
  1. **Fresh Off the Ferry**: Dez wrote that he owns a restaurant. He doesn't. He owes $11,000 to Mr. Brack, who turns
     up at the coffee cart with his cousins. Fight them off, take Brack's red car, and outrun two more cousins over the
     Copperline Bridge. Then find out what keeps knocking in the trunk, and decide what happens to Brack. The mission
     teaches walking, driving, fighting and the getaway one at a time, with key hints, and has two endings.
  2. **Tailgate**: Nico Pell is taking Marla's books to the police. Find his car outside the diner and wreck it before
     he reaches the precinct, then lose the heat.
  3. **Precious Cargo**: escort Benny's van from the container yard, fight off a Tidebreakers ambush at their
     roadblock, then see the van home.
  4. **Night Shift**: at midnight, sneak into the Tidebreakers' lot, take their ledger and their van. Crouch in the
     dark and take guards down from behind: $1,000 extra if nobody ever raises the alarm.
  5. **Wheelman**: drive Teo's crew to the bank, wait outside with the engine running, get them on board when the
     alarm goes, lose three badges of heat and bring the car to Teo's garage.
  6. **Riptide**: take a speedboat from the pier and chase a Tidebreakers boat across the harbour before it reaches
     open water, then bring its crates back down the channel.
  7. **Clean Shot**: climb to a roof across from a hotel with a sniper rifle and one minute to find the harbour
     commissioner on the steps, then get down and away.
  8. **High Rise**: go up a tower in Meridian, clear Vesna Kroll's crew off the roof, take the case and make the
     helicopter.
  9. **Double Cross**: a police captain's payoff in Linden Heights is an ambush. Survive it, then break through four
     badges of heat and the roadblocks over the Halvard Bridge.
  10. **Harbor Lights**: the finale at night: storm Krane's tower with Marla's guns, ride up to his roof, finish
      him, and get out through every cruiser in the city.
- Passing the finale ends the story with a closing card: a short epilogue and your play statistics. Then the city
  stays open: free roam, every side activity, the Stashes and the Export Board go on.
- An amber column marks where the next mission starts. Walk into it (or stop a car in it) with no heat.
- The first mission plays its story in cutscenes: shots are framed from where the people stand (close-ups, over the
  shoulder, two-shots), they walk to their marks, turn to each other and use their hands while they talk. Hold **Space**
  to skip a scene; nothing that happens in it is lost. When a mission asks for a decision, two cards show what each
  choice means, and the characters remember it later.
- On screen: the objective, subtitles with the speaker's name, a waypoint (or an arrow at the screen edge when it is
  behind you), title cards and key hints.
- Mission characters drive by themselves: they plan a route through the city's lanes and brake for whatever is in
  front of them; a car you chase races for its destination.
- An overturned car never ends a mission. Your passengers climb out after you and get back in once the car stands on its
  wheels again, and the objective tells you what to do. Drivers on your side right their own car; one you are chasing gives
  up and runs. A car that is burnt out or sunk fails the mission, so you can retry from the checkpoint.
- Checkpoints: if you are FLATLINED or CUFFED, or a mission rule fails (Benny's van destroyed, Nico got away), press
  F within 15 seconds to retry from the last checkpoint, with no reload.
- Missions are plain data. A validator checks every reference, and every test run plays each mission through headless,
  including a retry from every checkpoint. Tests also check that every boat route stays in open water, that people on
  roofs stand on the roof, and that the sniper roof can see the hotel steps on the generated city.

### Side activities
- **Job key (J, gamepad D-pad down):** in a **cab** it starts **Fare Game**, in the **courier van** **Rush
  Delivery**, in a **police car** **Night Watch**; at a race or Mayhem marker it starts that challenge. Press it
  again to quit. The prompt in the corner says what the key would start.
- **Fare Game:** pick up a fare at the kerb, wait until they are in, drive them across town before the meter runs out.
  The fare grows with the distance by road, the tip with the time left, and every fifth fare in a row pays a $250
  bonus. Leave the cab too long and the shift ends.
- **Rush Delivery:** a round of parcels (three at level 1, one more each level, up to eight) with a timer per drop
  that gets tighter as the levels go up; $120 a parcel and a bonus for the round.
- **Night Watch:** chase down a suspect's car, from a city runabout at level 1 to a sports car later, and wreck or
  stop it before it gets away. The pay rises with each level.
- **Street races:** three courses laid along the city's streets (Meridian Circuit, two laps; Dockside Dash; Linden
  Hills Run) against three AI drivers, with a countdown (no false starts) and checkpoints. First, second and third
  pay $1,200, $500 and $200; best times are kept.
- **Mayhem:** six challenges at pink markers: take down a gang crew or wreck their cars in the time given. Bronze,
  silver or gold by the time left ($400 / $800 / $1,500); the best medal is kept.
- **Export Board:** the dock crane wants four cars at a time, some of them in one paint colour. Stop a matching car
  (not a wreck) under the crane to sell it; a full board posts a new list.
- **50 Stashes** lie hidden in yards and lot corners across the three districts. Each pays $100, and every ten found
  unlock a weapon kept stocked at every safehouse (pistol, SMG, shotgun, rifle, grenades).
- The map shows the races (R), Mayhem (M) and the Export Board (E). Records, found Stashes and the Export Board's
  list are saved; a job in progress is not.

### Time, weather and lighting
- A 24-hour clock (one game minute per real second) drives the sun and the moon across the sky, with the moon's phase
  changing night by night. Dawn and dusk tint the sky; stars come out on clear nights.
- Five kinds of weather blend into each other over about 45 seconds and change by themselves every few game hours:
  clear, overcast, rain, storm (with lightning) and fog. Clouds drift with the wind.
- Rain falls around the camera, tilted by the wind, with splashes on the ground. Streets soak in about a minute, grow
  puddles with rain rings and dry out over a few minutes; wet surfaces darken and turn glossy.
- Cascaded sun shadows, ambient occlusion (Medium and High), bloom, AgX tone mapping with a light colour grade, and
  SMAA anti-aliasing. On High, wet roads reflect the street in screen space. Daylight in the streets is mostly light
  bounced off sunlit walls and paving, so shade is cool but not blue.
- At night, rooms light up behind about a quarter of the windows (offices in neutral or cool white, homes warm, a few
  lit by a television), shopfronts stay lit, shop signs glow, street lamps throw pools of light on the pavement, and
  cars drive with headlight beams that show more in rain and fog. Under clouds the night sky glows orange with the
  city's light.
- Height fog that is thickest near the water and in bad weather; in thick fog the sky disappears too.
- `?time=HH:MM` and `?weather=<kind>` start the game at a given hour and hold a weather; `time` and `weather` do the
  same from the console.

### Sound and radio
- Every sound effect and all the music is generated in code with the Web Audio API. About 185 sounds are
  synthesised while the city loads, and the engines and the radio music are synthesised live. The only audio files
  are the spoken lines (below). Sound starts with your first click or key press.
- Engines are synthesised from each car's revs, throttle and load (an AudioWorklet synth: firing pulses from the
  cylinder count, exhaust resonance, intake noise), so you hear the revs climb and drop through the gears. The five
  nearest cars get their own engine voice and the rest of the traffic blends into a distant rumble. Tyres squeal when
  they slide, wind rises with speed, and cars, trucks and motorbikes have different horns.
- Sirens wail at speed and yelp when slow, and their pitch rises as they come toward you and falls as they pass
  (Doppler, calculated by the game).
- Every gun sounds different. A far gunshot arrives late (the speed of sound), duller and with more echo; shots in the
  tunnel ring longer than on the street. Explosions, bullet whizzes, ricochets, metal, glass, concrete and flesh hits,
  punches and bat swings, doors, window smashes, tyre bursts and the hotwire starter all have their own sounds.
- Footsteps land when the feet do: each step plays as the walk, run or crouch animation puts a foot down, so the
  rhythm follows the pace. A step is a heel strike and then the ball of the foot (one firm strike when running),
  with the body's weight, sole scuff and the ground's own sound: pavement, gravel crunch, grass, a hollow steel
  deck, or splashes on rain-soaked streets. Walking and running sound different, people wear trainers or hard
  shoes, and no variant repeats twice in a row; strokes splash when you swim.
- Sounds behind buildings are muffled. The echo follows where you are: open street, the tunnel, or under a bridge.
- Ambience follows the district, the hour and the weather: traffic rumble and horns downtown, gulls, foghorns and
  water at the docks, birds by day and crickets at night in the suburbs, nightlife after dark, rain and dripping
  gutters, and thunder that rolls in after the lightning.
- Three radio stations play generated music in any car: **NEON 88.3** (synthwave), **DRIFTWOOD 94.1** (lo-fi
  jazz-hop) and **DEEP HARBOR 102.7** (dub). Each song is composed from a seed (key, scale, tempo, chord progression,
  drums, bass line and melody). Between songs the DJs talk and invented ads play, with subtitles. Each DJ has their
  own voice and names the song that just played and the one coming up. Stations keep going while you are tuned away,
  so switching back picks up mid-song.
- Story characters speak their lines in clear English, each with their own voice. Every mission line, DJ link,
  station ident and ad is spoken (about 26 minutes of speech in 737 clips, 6 MB). The clips are rendered offline
  with the open Kokoro-82M speech model (`npm run voices`, below) and stored as Opus files. A pronunciation list fixes
  the city's names, every clip is levelled to the same loudness, and a speech recogniser compares each clip with its
  words and lists the ones to listen to again. The subtitles stay up until the line has been spoken. While someone
  talks, the radio, traffic and ambience drop under the voice. A character who is far away (on the phone) sounds like
  a telephone, and voices in a car have the cabin's short echo.
- Sound cues for heat badges, mission passed and failed, money, the menus and getting CUFFED or FLATLINED.
- Volume and mute for master, music, effects, vehicles, voices, radio talk, ambience and menus in **Esc → Settings →
  Audio**, applied as you drag and saved in the browser. **Music** is the background music (the radio's songs and
  jingles); **Radio talk** is its DJs and ads.

### Map, money and saving
- A **minimap** in the corner turns with the camera (or keeps north up) and zooms out as you speed up. It shows
  safehouses, Ironside Arms and Threadline shops, Fresh Coat, hospitals, police stations, the next story mission,
  your objective, police units and hostiles nearby, and the **police search circle** while they have lost sight of you.
- A **GPS route** (along the traffic lanes) leads to the mission objective or to your own waypoint.
- **M** opens the **full map**: drag or use WASD / the left stick to pan, the mouse wheel or Q / E to zoom, click (or
  Space / A at the cross) to set or clear a waypoint, with a legend.
- **Ironside Arms** (three branches) sells body armour, weapons and ammo; the better guns unlock as the story goes on.
  **Threadline** (two shops) sells six outfits. Walk up to the door and press **F**.
- Three **safehouses** (Meridian, Gantry Point, Linden Heights): save the game (three slots; saving fills up your
  health), and a **garage** for three cars. Stop a car in the green bay next to the door and press **F** to store
  it; take it out again from the safehouse menu.
- **Pickups:** health by the hospitals, armour by the police stations, weapons around the city (they come back after
  a while). People you take down drop cash; gang members and officers drop their weapons.
- **Saving** to the browser (IndexedDB): three manual slots plus an **autosave** at mission checkpoints and passes.
  A save holds where you are, health, armour, money, weapons and ammo, outfits, the time and weather, story
  progress, the garages and your statistics. The save format is versioned and older saves are upgraded on load.
- A **title menu** (Continue, New game, Load, Settings, Exit game), and a pause menu with the map, Load, **Settings** (gameplay,
  graphics, audio, controls) and **Stats**. Every menu works with the mouse, the keyboard (arrows or WASD, Space,
  Backspace, Esc) and a gamepad (D-pad, A, B, Start).
- Settings: manual gearbox, gamepad lock-on, mouse aim assist, minimap rotation, subtitles, tutorial hints, injuries in crashes,
  camera shake, field of view, views that lean with the vehicle, controller vibration; graphics
  preset (applies at the next start), resolution scale and view distance (apply at once).
- **Full screen** by default, from your first click or key press (browsers don't let a page do it on its own).
  Choose **Window** in **Settings → Graphics → Screen** to stay windowed; the choice is remembered. In Chrome and
  Edge a short Esc pauses and holding Esc leaves full screen.
- **Exit game** in the title menu (from play: **Esc → Quit to title**) closes the tab. Browsers only allow that in a
  tab opened from a link; in a tab where you typed the address, the game shuts down, leaves full screen and shows a
  page that says you can close the tab.
- A **weapon wheel** (hold Tab or LB): the game slows down while you point at a weapon with the mouse or the right
  stick.
- The HUD also shows a clock and a "Saving…" / "Loading area…" indicator.

### Engine and tooling
- Fixed 60 Hz simulation with interpolated rendering, a custom entity-component-system and Rapier physics (WASM).
- Every shader and every HUD style is compiled while the city loads, so play does not stall the first time something
  new appears (a police helicopter's searchlight, a kill marker).
- Debug overlay with per-system timings, a developer console, a free-fly camera and a GPU benchmark runner.

## Getting started

**You need** Node.js 22.12 or newer (developed on Node 24) and a desktop browser with WebGL2. It is developed and tested
in Chromium-based browsers (Chrome, Edge).

```bash
git clone https://github.com/Chamindu-Dharmawickrama/HARBOR-CITY-open-world-crime-game.git
cd HARBOR-CITY-open-world-crime-game
npm install
npm run dev
```

Open the printed URL (default http://localhost:5173). The title menu offers Continue (your latest save), New game
and Load; then click the view to capture the mouse and start playing.

For a production build, run `npm run build` (output in `dist/`) and then `npm run preview`.

The game picks the **Medium** preset by default. On an older or slower GPU, choose **Low** in **Esc → Settings →
Graphics** (it applies at the next start) or lower the resolution scale (it applies at once). Low also leaves out the
rooms behind the windows and the road cracks, patches and manholes. On a dedicated GPU, **High** adds full-resolution
ambient occlusion, wet-road reflections, longer shadows and detailed cars to a greater distance.

**URL options**

| Option | Effect |
|---|---|
| `?preset=low\|medium\|high` | Graphics quality preset |
| `?seed=<number or text>` | Generate a different city |
| `?debug=1` | Show the debug overlay at start |
| `?scene=playground` | Load the physics playground instead of the city |
| `?scene=lab` | Load the character lab: a lineup of people to inspect bodies, faces, stances and gaits |
| `?time=HH:MM` | Start at this time of day (default 10:00) |
| `?weather=clear\|overcast\|rain\|storm\|fog` | Start in this weather and hold it (by default the weather changes by itself) |

## How to play

1. **Start.** Choose **New game** in the title menu, then click the view to capture the mouse (this also turns the
   sound on). Cass stands on a Meridian sidewalk near the ferry landing with $500.
2. **The first mission.** The amber column a short walk away starts **Fresh Off the Ferry**. It shows the keys as
   you need them: running, getting into a car, driving, fighting, the handbrake in a chase. After each mission the minimap marks
   where the next one starts. A mission starts only when you have no heat.
3. **Money.** Missions pay $500 to $15,000. Side jobs, races, Mayhem, the Export Board, Stashes and the cash people
   drop add more. Spend it at **Ironside Arms** (armour, weapons and ammo; more guns unlock as the story goes on) and
   **Threadline** (outfits).
4. **Heat.** A crime someone sees earns heat badges. To lose them, get out of sight and out of the search circle on
   the minimap, hide, switch cars where nobody sees you, or pay $200 for a **Fresh Coat** respray. Getting **CUFFED**
   costs a fine and your weapons; being **FLATLINED** costs a hospital bill and your armour.
5. **Saving.** Save at any of the three safehouses (three slots; saving also restores your health). The game
   autosaves at mission checkpoints and when a mission passes. A mission or side job in progress is not saved.
6. **Scenes and choices.** Hold **Space** (gamepad **A**) to skip a cutscene. When a mission gives you a choice, press
   **1** or **2** (gamepad: D-pad left or right).
7. **Failing.** If a mission fails, press **F** within 15 seconds to retry from the last checkpoint.
8. **After the story.** Passing the finale shows a closing card with your statistics. Then free roam goes on with
   every side activity still open.

## Controls

Click the view to capture the mouse (this also starts the sound). Every control can be rebound in **Esc → Settings →
Controls**, and your bindings are saved in the browser. **Esc → Settings → Audio** has a volume slider and a mute
switch for each sound channel.

### On foot

| Action | Keyboard / mouse | Gamepad |
|---|---|---|
| Move | W A S D | Left stick |
| Look | Mouse | Right stick |
| Sprint (uses stamina) | Shift | Left stick click |
| Walk (hold) | Z | Tilt the stick gently |
| Jump / climb a ledge / climb out of water | Space | A |
| Crouch (toggle) | C or Left Ctrl | B |
| Aim (over the shoulder; on a gamepad this locks onto a target) | Right mouse | LT |
| Fire / punch / swing / throw | Left mouse | RT |
| Reload | R | X |
| Weapons: melee, pistol, SMG, shotgun, rifle, sniper, thrown | 1–7 (press again to swap within a slot) | |
| Next / previous weapon | Mouse wheel or ] / [ | D-pad right / left |
| Weapon wheel (hold, point, release) | Tab + mouse | LB + right stick |
| Shop, safehouse or garage bay | F at the door (in the bay: F stores the car) | Y |
| Side job (start / quit) | J | D-pad down |
| Map | M | |
| Switch lock-on target | | Flick the right stick |
| Take cover at a wall / leave it | Q | RB |
| Swap aim shoulder | X | Right stick click |
| Camera distance | V | Back |
| Pause menu | Esc or P | Start |

### Vehicles

| Action | Keyboard / mouse | Gamepad |
|---|---|---|
| Get in / out (walk up to a car; at speed this bails out) | F | Y |
| Accelerate / brake and reverse | W / S | RT / LT |
| Steer | A D | Left stick |
| Handbrake | Space | RB |
| Put an overturned vehicle back on its wheels, or free a stuck one | G | A |
| Horn / siren (emergency vehicles) | H | Left stick click |
| Camera: chase near → far → hood → driver's seat | V | Back |
| Look around | Mouse | Right stick |
| Manual gearbox (Settings → Gameplay) | E up / Q down | B / X |
| Radio: next / previous station (off is one of the stops) | R / T | D-pad right / left |
| Side job in a cab, courier van or police car (start / quit) | J | D-pad down |

For a locked car, press F to smash the window, then hold still while it hotwires. For an occupied car, F pulls the
driver out. For an overturned car, F pushes it back onto its wheels first, then you get in.

### Menus

| Action | Keyboard / mouse | Gamepad |
|---|---|---|
| Move the selection / change a slider | Arrows or W A S D | D-pad |
| Choose | Space, Enter or click | A |
| Back | Backspace or Esc | B |
| Full map: pan / zoom / waypoint | Drag or W A S D / wheel or Q E / click or Space | Left stick / D-pad up-down / A |

### Missions

Walk into an amber column to start the next mission (you need zero heat; the minimap shows where). After a failed
mission, press **F** (gamepad **Y**) within 15 seconds to retry from the last checkpoint. At a marked door or roof
edge, **F** takes the stairs or the lift.

| Action | Keyboard / mouse | Gamepad |
|---|---|---|
| Skip a cutscene (hold) | Space | A |
| First / second choice | 1 or ← / 2 or → | D-pad left / right |

## Developer tools

| Tool | How |
|---|---|
| Debug overlay | F3 (or `?debug=1`): FPS, frame-time graph, per-system timings, draw calls, streaming queue |
| Physics collider lines | F4 |
| Console | `` ` `` (backtick), then type `help` |
| Free-fly camera | `fly` (WASD, E/Q up/down, Shift fast); `goto <place>` also switches to it; `goto <x> <y\|+h> <z> [yaw°] [pitch°]` places it exactly (`+h` = metres above the ground) |
| Obstacle course | `course`, then `tpplayer wall12\|wall26\|tower10\|tower30\|water\|ceiling\|wallwalk` |
| Player state | `damage <n>`, `heal`, `armor`, `kill`, `respawn`, `tpplayer <x> <z>` |
| Character lab (`?scene=lab`) | `lab cast random [seed] [count]\|story\|player`, `lab mode idle\|walk\|tread\|circle\|aim\|compass\|stops [m/s]`, `lab cam lineup\|close\|face\|profile\|torso\|side\|back\|feet\|free [index] [extra distance]`, `lab arms auto\|hang\|pockets\|behind\|folded`, `lab style on\|off`, `lab detail near\|far`, `lab gesture <name\|off>`, `lab limp <left\|right\|off>`, `lab rate <k>` (0 pauses), `lab step <s>` |
| Motion trace | `animtrace [seconds] [people]` records the player and the nearest people every frame (root, speed, heading, joint angles, stride) and the player's height every physics step; read it with the `animTrace` probe |
| Vehicles | `spawncar <id> [enter\|locked\|driver\|parked]`, `viewcar [front\|side\|left\|rear\|top\|<degrees>] [distance] [height]` (look at the nearest vehicle), `clearcars`, `flip [roof\|left\|right\|nose\|tail] [nearest\|#id]` (overturn a vehicle), `fix`, `explode`, `vdamage <n>`, `siren`, `gearbox manual\|auto`, `telemetry on` (with F3; also shows the grip of each wheel) |
| Damage and crashes | `harm` (what is wrong with the car), `harm <front\|rear\|left\|right\|roof\|flat\|bend\|lamps\|coolant\|fuel\|door\|bonnet\|bumper> [amount]` (damage one part), `jolt <km/h> [front\|rear\|left\|right\|roof] [nearest\|#id]` (the people inside feel a crash of that speed), `traces on\|off\|clear` (tyre marks, smoke, dust, spray, sparks) |
| Vehicle ids | `brisa` `meridian` `cab` `vireo` `brakker` `haul` `courier` `linewalker` `sprint` `interceptor` `medic` `bulwark` `vaultline` `gullwing` `patrol` |
| Driving pad | `course`, then `tpplayer pad` (200 m pad with ramp), `tpplayer barrier` (crash wall), `tpplayer mooring` (boats) |
| Traffic and crowds | `traffic on\|off\|clear`, `peds on\|off\|clear`, `time HH:MM [game min/s]`, `lanes` (draws lanes, junction paths, signals and pedestrian routes), `nearsignal`, `gunshot`, `pedtest`, `mind [n]` (what the nearest people are like and think), `pastime <kind>` (the nearest person who can does it) |
| Weapons | `give <id\|all> [rounds]`, `weapon <id>`, `ammo`, `god on\|off`, `aimassist lockon\|soft on\|off`, `combat` (statistics) |
| Weapon ids | `fists` `bat` `pistol` `smg` `shotgun` `rifle` `sniper` `grenade` `molotov` |
| Targets and enemies | `dummy [count] [distance]` (people to shoot at), `knock [count] [m/s] [dead]` or `knock player [m/s]` (throw them over), `injure <left\|right\|badly> [count]`, `arena [types…]` (combat test arena with a squad), `enemies <types…\|clear>`, `enemyai on\|off`, `hurtenemies <n> [count]`, `viewplayer <angle\|off>` |
| Enemy types | `brawler` (bat) `gunman` (pistol) `rifleman` (rifle, grenade) `runner` (SMG, grenade) `enforcer` (shotgun) |
| Missions | `mission list`, `mission start <id>`, `mission skip` (complete the current objective), `mission pass\|fail\|retry\|quit`, `mission unlock [id\|all]`, `mission tp [place]`, `mission places` |
| Mission ids | `fresh-off-the-ferry` `tailgate` `precious-cargo` `night-shift` `wheelman` `riptide` `clean-shot` `high-rise` `double-cross` `harbor-lights` |
| Side activities | `job taxi\|courier\|vigilante` (in a fitting vehicle), `job race <id>`, `job mayhem <id>`, `job stop\|status`, `activity tp <race\|mayhem id\|crane>`, `stash list\|tp <n>\|find <n>` |
| Shadows and faults | `farshadows on\|off` (distant shadows every second frame, or off: every frame), `fault once\|always\|event\|fatal` (lets a system fail, to test the recovery) |
| Time and weather | `time HH:MM [game min/s]` (0 stops the clock), `weather clear\|overcast\|rain\|storm\|fog [seconds]` (0 = at once, wet roads included), `weather auto` (resume the cycle), `weather strike` (lightning) |
| Audio | `audio` (status), `audio start\|mute\|unmute\|reset`, `audio volume <channel> <0..1>`, `audio test <sound>`, `audio burst [n]` (many gunshots at once: voice limiter test), `radio <neon\|driftwood\|deepharbor\|next\|prev\|off\|on\|auto>`, `passby [m/s]` (a police car drives past with its siren on) |
| Places and money | `place list`, `place tp <shop or safehouse id>`, `place bay <safehouse>`, `place open <id>`, `pickup <health\|armor\|cash\|weapon:<id>> [amount] [metres ahead]`, `garage [safehouse] [vehicle ids…]`, `outfit <id>`, `waypoint [x z\|clear]` |
| Saves | `save [slot]`, `load [slot]`, `saves` (list), `saves delete <slot>`, `newgame`; slots `auto` `slot1` `slot2` `slot3` |
| Heat and police | `heat <0..6>`, `police on\|off\|clear\|hold on\|off`, `crime <id>` (commit a crime where you stand; witnesses decide), `money [n]`, `services` (stations, hospitals, Fresh Coat), `freshcoat [distance] [district]` (line your car up at a bay), `roadblock [distance]`, `spikes [distance]` |

The physics playground (`?scene=playground`) uses the fly camera. Left click throws a box.

## Tech stack

| Area | Choice |
|---|---|
| Language | TypeScript 6.0 (strict) |
| Build and dev server | Vite 8 |
| Rendering | Three.js 0.187, WebGL2; pmndrs postprocessing 6.39 and N8AO 2.1 (ambient occlusion) |
| Audio | Web Audio API with an AudioWorklet engine synth; every sound effect and all the music generated in code; spoken lines pre-rendered with Kokoro-82M (Apache-2.0) as Ogg Opus |
| Physics | Rapier 0.21 (`@dimforge/rapier3d-compat`, WASM, loaded as its own chunk) |
| Tests | Vitest 5 (unit and physics integration, Rapier running in Node), Playwright 1.65 (end-to-end) |
| Code quality | ESLint 10 with typescript-eslint, Prettier, dependency-cruiser |
| CI | GitHub Actions |

The only runtime dependencies are Three.js, Rapier, postprocessing and N8AO. Everything else (ECS, vehicle physics, traffic model,
animation, city generator) is written for this project.

The voices are made offline by `npm run voices` (`scripts/voices.mjs`), which installs its own tools into
`tools/voice-render` on first use: kokoro-js and Transformers.js (the Kokoro-82M model, Apache-2.0, ~330 MB download),
phonemizer (eSpeak NG phonemes), ffmpeg-static (Opus encoding) and Whisper base.en for `--check`. None of these ship
with the game: the game plays only the rendered clips in `src/assets/voice`. The casting (which voice speaks for
whom) is in `src/content/voice-cast.ts` and the pronunciation list in `src/content/speech-lexicon.ts`. Changing a
line, a voice or a pronunciation re-renders only the clips it touches, and a test fails if a clip is missing or stale.
`npm run voices -- --say="Some text" --speaker=marla` renders one test clip; `tools/voice-render/review/index.html`
lists every clip to listen to, with what the recogniser heard.

## Architecture

```
src/
├── core/        game loop, events, seeded RNG, input, time of day, maths and pools
├── ecs/         entity-component-system (generational ids, typed-array stores, cached queries)
├── physics/     Rapier world wrapper, collision groups
├── audio/       mixer, voice limiter, spatial maths, sound synthesis, engine worklet, speech playback, radio music
├── rendering/   renderer, post-processing, sky, weather and light effects, quality presets, materials, cameras
├── save/        versioned settings storage, save games (IndexedDB), save migrations
├── world/       city generation (pure and deterministic), mesh building, chunk streaming
├── characters/  character controller, player, NPCs, procedural bodies, synthesised motion, animation, ragdolls
├── vehicles/    vehicle physics, boats, rendering, damage, driving and theft
├── combat/      weapons, hitboxes, hitscan, melee, projectiles, explosions, fire, effects, player weapons
├── ai/          traffic simulation, lane network, pedestrians and crowd, density, combat AI
├── police/      heat, witnesses, dispatch, pursuit driving, roadblocks, helicopter, arrests
├── missions/    mission data types, runner, validator, place resolver, start board, live stage, markers, side jobs
├── economy/     shop offers, pickups, garages, outfits, play statistics, shop and safehouse placement
├── ui/          HUD (vitals, heat, clock, mission objective, subtitles, weapon wheel), minimap and map, menus, status screens
├── debug/       overlay, console commands, probes, test API
├── game/        composition root: wires systems and scenes together
└── content/     pure data: vehicles, weapons, animations, population, crimes, missions, prices and outfits, …
```

Main ideas:

- **Strict layers.** Each folder may import only from the layers below it (core → ecs → physics/rendering/save →
  world → characters → vehicles → … → game). Lint enforces this with dependency-cruiser, so upward, sideways and
  circular imports fail the build.
- **Fixed-step simulation.** Gameplay runs at 60 Hz with up to 5 steps per frame. Rendering interpolates between
  ticks. Systems are registered in an explicit order, and the overlay times each one.
- **Deterministic and seeded.** `Math.random` is banned in favour of seeded RNG streams. Simulation code uses the game
  clock, never wall time. Lint enforces both rules.
- **No allocations on hot paths.** Hot code uses typed arrays, object pools and module-level scratch objects.
- **Procedural everything.** No textures, models or sound files are loaded. Looks come from per-vertex data and custom shader
  chunks on Three.js standard materials, so shadows and fog keep working.

[PLAN.md](PLAN.md) has the full architecture, system designs, performance budgets, risk register, the acceptance
criteria for each milestone and the Definition of Done the finished game was checked against.

## Testing and quality gate

| Command | What it does |
|---|---|
| `npm run typecheck` | TypeScript across the source, Node config and e2e projects |
| `npm run lint` | ESLint, Prettier check, layer rules (dependency-cruiser) |
| `npm run test` | Vitest unit tests and physics integration tests (Rapier in Node) |
| `npm run test:e2e` | Production build, then Playwright smoke tests (screenshots in `test-results/screenshots/`) |
| `npm run ci` | All of the above: the gate every milestone had to pass |
| `npm run bench` | Headed GPU benchmark → `bench-results/*.json` (`-- --presets=low,medium,high --scenario=flythrough\|street\|traffic\|combat\|police\|crash\|panic\|playground --vsync --time=HH:MM --weather=<kind>`; benchmarks run in clear weather unless `--weather` is given). It reports frame times, main-thread time per system, draw calls, triangles, heap growth, the tab's memory, the most awake physics bodies, hitches with their costliest systems, and any shader compiled while recording. `--profile[=seconds]` also samples the main thread with the DevTools profiler (unminified build; `.cpuprofile` saved); `--dist=<dir>` benchmarks an already built copy (for comparing two builds back to back) |

The end-to-end tests play the game through a virtual input device, the same input path a player uses, with no
shortcuts. GitHub Actions runs the same gate on every push to `main` and on every pull request: typecheck, lint and unit
tests in one job, and the production build plus the end-to-end suite in ten parallel Playwright shards (the suite
takes about half an hour on a single software-rendered runner).

## Performance

Targets at 1080p: **Medium** on an AMD Radeon 780M integrated GPU and **High** on an NVIDIA RTX 3050 Laptop GPU. The
Medium budget is 16.6 ms per frame on average, 20 ms at the 95th percentile, 10 ms of main-thread time per frame and at
most 1000 draw calls.

Results for the finished game (M12 build):

| Benchmark | Hardware · preset | Result |
|---|---|---|
| City flythrough (70 s loop over the city) | Radeon 780M · Medium | 111 fps uncapped (9.0 ms average, 12.7 ms p95, 8.1 ms CPU per frame, 161 draw calls); 89.6 fps with vsync; 0 frames over 50 ms |
| Street walk at noon (sidewalks, crowds, traffic) | Radeon 780M · Medium | 70–75 fps uncapped (11.9–12.7 ms CPU per frame, 15.9–20.5 ms p95, 192 draw calls, 282k triangles) |
| Street walk at noon, vsync | Radeon 780M · Low / Medium / High | 89.9 / 87.0 / 61.5 fps |
| Rush-hour traffic | Radeon 780M · Medium | 79–95 fps uncapped (9.9–11.9 ms CPU per frame, 14.2–15.2 ms p95, 183–210 draw calls) |
| Arena firefight (a squad of four against the player) | Radeon 780M · Medium | 90.0 fps with vsync, 4.2 ms CPU per frame, 0 frames over 50 ms |
| Police at heat 5, at night (cruisers, SWAT, officers, helicopters) | Radeon 780M · Medium | 65.7 fps with vsync, 14.1 ms CPU per frame, 288 draw calls, 0 frames over 50 ms |
| Street walk at noon | RTX 3050 Laptop · High | 63.2 fps uncapped, 14.4 ms CPU per frame, 371 draw calls (36 cars, 78 pedestrians) |
| Rush-hour traffic | RTX 3050 Laptop · High | 89.7 fps with vsync, 8.4 ms CPU per frame, 332 draw calls |

Every run above was measured while a program outside the game kept about four of the laptop's sixteen processor
threads busy. On this laptop the processor and the Radeon 780M share one power budget, so that load slows both, and
an idle machine will do better. With vsync on a 90 Hz screen a frame takes 11.1 or 22.2 ms, so vsync averages fall
between those two steps. Uncapped ranges are from two runs.

**Against the budget:** draw calls stay far below 1000 everywhere (161–371). On Medium the average frame stays within
16.6 ms in every scenario, and the flythrough, the firefight and the police chase had no frame over 50 ms. The main
thread meets 10 ms in the flythrough and the firefight and in traffic at its best, but takes 10–13 ms at street level
among crowds and about 14 ms in a heat-5 police chase under this background load.

**People update (after M12):** the new bodies and motion cost about 5 % at street level. Measured back to back against
the M12 build in the street walk on the Radeon 780M at Medium, under the same background load: 60–63 fps against
64–65 fps, 0.6–0.8 ms more CPU per frame (0.4 ms of it animating everyone) and 26–30k more triangles. People cast their
shadows with their light mesh, which keeps the triangle cost down.

**Cars and city update (after M12):** detailed car bodies with cabins, facades with recessed windows and rooms behind
them, worn roads, new trees and street furniture. Measured against the previous build, the two builds taking turns
twice, on the Radeon 780M at Medium under the same background load:

- Street walk: 57.8 and 58.3 fps against 61.9 and 62.5 fps (about 7 % slower), 14.9–15.2 ms CPU per frame against
  14.1 ms, about 405k triangles against 310k, 187–190 draw calls in both. This was measured before the last trim of
  the distant car model.
- Rush-hour traffic: 51.2 and 57.6 fps against 57.2 and 60.2 fps (4–10 % slower; the machine drifted between the
  rounds), 16.4–18.1 ms CPU per frame against 15.7–16.2 ms, about 430k triangles against 345k, 206–218 draw calls in
  both.

Part of the extra triangles comes from a fix: the old build left street props undrawn over large parts of the city,
because their batch's bounds were computed once and never updated. Cars within 30 m (Medium) use the detailed model
of about 11k triangles; beyond that they use a model of about 2k triangles, which also casts the car's shadow. On Low,
the rooms behind the windows, the road cracks, the patches and the manholes are left out. Under this background load the
street walk now averages 17.2 ms per frame on Medium, just over the 16.6 ms budget (16.0–16.2 ms before).

**Stabilise update (roadmap Phase 1):** new collisions, damage and falls, and a leaner frame. Measured against the build
before it on the Radeon 780M at Medium, the two builds taking turns while other programs kept the laptop busy:

- Street walk, three rounds: 11.4 ms CPU per frame on average against 14.2 ms, and about 160 draw calls against 190. With vsync,
  three rounds: 58.6–63.3 fps against 46.9–58.7, and 3 frames above 50 ms in all against 11.
- Police chase at night 21.6 ms against 25.1, shots in a full street 15.4 against 17.8, flythrough 9.8 against 11.8. Rush-hour
  traffic (12.3 against 12.6) and a pile-up of ten cars every ten seconds (18.3 against 19.1) are about the same.
- In the second after a cut to another street the pile-up has more long frames than before (with vsync 4 and 5 above 50 ms in
  70 s against 0 and 2), because streets now fill with people at once instead of staying empty.

The gain comes from skeletons that are computed only when somebody moves, distant shadows and hidden buildings worked out
every second frame, and work inside the physics and drawing libraries that the game never needed. Car models and the paint of near
cars are now ready before play begins; until then each could hold up a frame the first time it was needed.

**People update (roadmap Phase 2):** senses, decisions, new ways of moving, injuries and activities for everybody on the street.
Measured against the build before it on the Radeon 780M at Medium, the two builds taking turns on a quiet laptop:

- Street walk, three rounds: 9.7 ms CPU per frame on average against 9.3 ms, and 174 draw calls against 163. With vsync, two
  rounds: 87.3 fps against 88.2.
- Shots in a full street 9.8 ms against 8.9, rush-hour traffic 9.8 against 9.3, a pile-up of ten cars 11.9 against 11.0, police
  chase at night 13.1 against 11.4. Arena firefight (3.8 against 4.0) and flythrough (7.1 against 7.0) are about the same.

Most of the difference is people who are now nearer to the camera: they stop on their way, and new ones come where you are going
instead of in the distance. In the police chase the crowd reacts to what happens around it. The laptop was quieter than in the
measurements above, so the figures of the two updates cannot be compared with each other.

**Vehicles update (roadmap Phase 3):** grip by surface, body motion, damage zones, dents, loose parts, injured occupants, tyre marks,
smoke and spray, camera shake, and drivers who plan with the real grip. Measured against the build before it on the Radeon 780M at Medium, the
two builds taking turns, 4 to 9 runs each. Another program kept a quarter to two thirds of the processor busy, so each run is scaled by parts of
the game that did not change:

- Street walk: 11.3 ms CPU per frame against 11.4 ms, and 180 draw calls against 176. With vsync, two rounds: 64.2 fps against 65.3.
- Rush-hour traffic (12.9 ms in both), arena firefight (5.9), flythrough (9.0), shots in a full street (12.6) and police chase at night (15.7 against
  16.0) are the same within the accuracy of the measurement.
- A pile-up of ten cars every ten seconds takes 13.5 ms against 12.9, mostly for drawing dents and the parts that lie on the road.
- With vsync there are no more frames above 50 ms than before.

The laptop was busier than in the people update above, so the figures of the two cannot be compared with each other.

**Loading and memory:** the city loads in about 5 s on the test laptop, 1.4 s of it compiling shaders. Every shader and
HUD style is compiled during loading and kept, and no benchmark compiles a shader while recording. The tab uses 550–640 MB;
the browser's GPU process adds about 700–940 MB on the Radeon (shared system memory) and about 330 MB on the RTX 3050.

**The optimisation pass (M12):** every change was chosen from a CPU profile of the street walk and kept only when the
old and new builds, run in turns back to back, agreed. At street level and in traffic the main-thread time per frame
fell by a sixth to a third and the draw calls by about a quarter (street walk: 48–58 → 70–75 fps). Most of it came
from the shadow pass (shared depth materials, people's and cars' shadows limited to 60 m and 100 m, skeleton bones
out of the render traversals) and the props batch (only props in range). The single long frame the firefight had
shown since M5 was the browser compiling a drawing pipeline for the first kill marker. HUD styles are now drawn once
behind the loading screen, which removed it.

<details>
<summary><b>Benchmark history, M1–M12</b> (results recorded at each milestone)</summary>

| Benchmark | Hardware · preset | Result | Measured at |
|---|---|---|---|
| City flythrough | Radeon 780M · Medium | 90 fps with vsync, 3.6 ms CPU per frame, 0 frames over 50 ms | M3 |
| City flythrough | RTX 3050 Laptop · High | 90 fps with vsync | M1 |
| Rush-hour traffic | Radeon 780M · Medium | 90 fps with vsync, 7.9 ms CPU per frame (26 cars, 42 pedestrians) | M4 |
| Rush-hour traffic | RTX 3050 Laptop · High | 89 fps with vsync (38 cars, 62 pedestrians), 0 frames over 50 ms | M4 |
| Rush-hour traffic (recheck) | Radeon 780M · Medium | 90 fps with vsync, 8.0 ms CPU per frame, 0 frames over 50 ms | M5 |
| Arena firefight (squad of four vs the player) | Radeon 780M · Medium | 89.9 fps with vsync, 3.2 ms CPU per frame (combat AI 0.05 ms), 1 frame over 50 ms in 70 s | M5 |
| Arena firefight | RTX 3050 Laptop · High | 89.8 fps with vsync, 3.0 ms CPU per frame, 1 frame over 50 ms in 70 s | M5 |
| Rush-hour traffic (recheck, patrol cars in traffic) | Radeon 780M · Medium | 89.8 fps with vsync, 6.9 ms CPU per frame, 0 frames over 50 ms | M6 |
| Rush-hour traffic (recheck) | RTX 3050 Laptop · High | 90.0 fps with vsync, 7.2 ms CPU per frame (38 cars, 70 pedestrians), 0 frames over 50 ms | M6 |
| Arena firefight (recheck) | Radeon 780M · Medium | 89.9 fps with vsync, 3.1 ms CPU per frame, the same single frame over 50 ms (t ≈ 31.7 s) | M6 |
| Arena firefight (recheck) | RTX 3050 Laptop · High | 89.9 fps with vsync, 3.1 ms CPU per frame, the same single frame over 50 ms | M6 |
| Police at heat 5, at night (cruisers, SWAT, officers, two searchlight helicopters) | Radeon 780M · Medium | 89.7 fps with vsync, 8.5 ms CPU per frame (police AI 0.4 ms), 2 frames over 50 ms, both in the first second as the units arrive | M6 |
| Police at heat 5, at night | RTX 3050 Laptop · High | 89.5 fps with vsync, 7.9 ms CPU per frame, 3 frames over 50 ms | M6 |
| Mission 3 escort: following Benny's van through the docks (scripted ride-along, three 60 s runs) | Radeon 780M · Medium | 89.8–90.0 fps with vsync, 6.4–7.7 ms CPU per frame (26 cars, 38 pedestrians); the mission systems take 0.09 ms. The first run, straight after a build, read 60 fps at 16 ms CPU (mission systems 0.17 ms) and did not happen again | M7 |
| City flythrough (shadows, ambient occlusion, bloom, SMAA) | Radeon 780M · Low / Medium / High | 90.0 / 76.7 / 58.2 fps with vsync; Medium: 11.9 ms CPU per frame, 196 draw calls, 0 frames over 50 ms | M8 † |
| City flythrough, uncapped | Radeon 780M · Medium | 80.3 fps: 12.4 ms average, 17.5 ms p95, 11.6 ms CPU per frame, 193 draw calls | M8 † |
| City flythrough at 22:00 in the rain | Radeon 780M · Medium | 82.0 fps with vsync, 10.7 ms CPU per frame, 183 draw calls | M8 † |
| Rush-hour traffic | Radeon 780M · Medium | 57.4 fps with vsync, 16.7 ms CPU per frame, 279 draw calls (26 cars, 42 pedestrians); uncapped 54.2 fps, 33 ms p95 | M8 † |
| Police at heat 5, at night | Radeon 780M · Medium | 46–48 fps, 20 ms CPU per frame, 330–345 draw calls, 2 frames over 50 ms as the units arrive | M8 † |
| City flythrough | RTX 3050 Laptop · High | 74.3 fps with vsync, 12.6 ms CPU per frame, 290 draw calls | M8 † |
| Rush-hour traffic | RTX 3050 Laptop · High | 45.8 fps with vsync, 21.2 ms CPU per frame, 470 draw calls (36 cars, 70 pedestrians) | M8 † |
| The M7 and M8 builds back to back under the same load | Radeon 780M · Medium, uncapped | CPU per frame: flythrough 9.2 → 11.7 ms, rush-hour traffic 13.7 → 16.9 ms | M8 † |
| City flythrough with sound and the radio on, uncapped | Radeon 780M · Medium | 98.6 fps: 10.1 ms average, 16.8 ms p95, 9.4 ms CPU per frame (sound 0.21 ms), 192 draw calls, 0 frames over 50 ms | M9 † |
| City flythrough with sound, vsync | Radeon 780M · Medium | 90.0 fps, 7.2 ms CPU per frame (sound 0.19 ms), 199 draw calls, 0 frames over 50 ms | M9 † |
| The M8 and M9 builds back to back under the same load | Radeon 780M · Medium | Flythrough uncapped 83.0 → 98.6 fps, CPU per frame 11.2 → 9.4 ms; with vsync 90.0 → 90.0 fps, CPU 6.5 → 7.2 ms | M9 † |
| Arena firefight with the minimap and HUD, uncapped: the M9 and M10 builds taking turns (M10, M9, M10, M9) | Radeon 780M · Medium | M10 188.3 and 134.2 fps (4.6 and 6.5 ms CPU per frame); M9 183.3 and 120.2 fps (4.8 and 7.3 ms). The minimap, menus, weapon wheel and activity indicator take 0.03–0.05 ms per frame | M10 † |
| City flythrough, vsync | Radeon 780M · Medium | 89.4 fps, 8.0 ms CPU per frame, 198 draw calls, 1 frame over 50 ms (0.8 s after the start) | M10 † |
| Arena firefight, uncapped: the M10 and M11 builds taking turns (M11, M10, M11, M10) | Radeon 780M · Medium | M11 120.1 and 123.8 fps (7.2 and 7.0 ms CPU per frame); M10 122.7 and 112.6 fps (7.1 and 7.7 ms) | M11 † |
| City flythrough, vsync: the M10 and M11 builds back to back | Radeon 780M · Medium | M10 69.2 fps, 13.2 ms CPU per frame; M11 68.6 fps, 13.3 ms; about 194 draw calls, 0 frames over 50 ms | M11 † |
| Side activities in play (development build, vsync off): free roam at a Mayhem marker / a Mayhem crew of eight attacking / the first 10 s of a race against three AI drivers | Radeon 780M · Medium | 56.5 / 46.5 / 50.3 fps, 17.0 / 20.7 / 19.2 ms CPU per frame. The activity systems take 0.01–0.09 ms, the mission systems 0.05–0.3 ms, the eight fighters' AI 1.35 ms | M11 † |
| Walking the sidewalks at noon (new street-level benchmark), uncapped: the M11 and M12 builds taking turns (M11, M12, M11, M12) | Radeon 780M · Medium | M11 48.5 and 57.5 fps (18.9 and 16.2 ms CPU per frame, p95 35.3 and 33.7 ms, 268 draw calls, 400k triangles); M12 70.1 and 75.4 fps (12.7 and 11.9 ms CPU, p95 20.5 and 15.9 ms, 192 draw calls, 282k triangles) | M12 ‡ |
| Rush-hour traffic, uncapped: the M11 and M12 builds taking turns | Radeon 780M · Medium | M11 67.3 and 74.5 fps (14.2 and 12.7 ms CPU per frame, 255–289 draw calls); M12 79.0 and 94.6 fps (11.9 and 9.9 ms CPU, p95 15.2 and 14.2 ms, 183–210 draw calls) | M12 ‡ |
| City flythrough | Radeon 780M · Medium | Uncapped 111.4 fps (9.0 ms average, 12.7 ms p95, 8.1 ms CPU per frame, 161 draw calls); vsync 89.6 fps; 0 frames over 50 ms | M12 ‡ |
| Street walk, vsync | Radeon 780M · Low / Medium / High | 89.9 / 87.0 / 61.5 fps; Medium 9.4 ms CPU per frame, 201 draw calls (an earlier Medium run in the same session: 71.6 fps, 12.4 ms CPU) | M12 ‡ |
| Arena firefight, vsync | Radeon 780M · Medium | 90.0 fps, 4.2 ms CPU per frame, 0 frames over 50 ms (the single t ≈ 31.7 s frame since M5 is gone) | M12 ‡ |
| Police at heat 5, at night, vsync | Radeon 780M · Medium | 65.7 fps, 14.1 ms CPU per frame, 288 draw calls, 50 awake physics bodies at most, 0 frames over 50 ms | M12 ‡ |
| Street walk, uncapped / rush-hour traffic, vsync | RTX 3050 Laptop · High | 63.2 fps (14.4 ms CPU per frame, 371 draw calls, 36 cars, 78 pedestrians) / 89.7 fps (8.4 ms CPU, 332 draw calls) | M12 ‡ |

† Measured while another program kept about 10 of the processor's 16 threads busy for the whole session. On this
laptop the CPU and the Radeon 780M share one power budget, so the load slows both: the M7 build ran rush-hour traffic
at 13.7 ms CPU per frame under it, against 6.9 ms when it was measured at M6. These rows are therefore not comparable
with the earlier ones; the back-to-back comparison shows what M8 itself costs. Earlier the same day, under a lighter
load, Medium rush-hour traffic ran at 97.6 fps uncapped (10.2 ms average, 13.7 ms p95, 9.6 ms CPU per frame).

At M9 the same background program was still running. The sound systems take about 0.2 ms of the main thread per
frame (the target was at most 0.5 ms); the generated music and the engine synth run on the browser's audio thread.
The M9 rush-hour traffic, police and RTX 3050 runs are not listed: the laptop was running on battery and, partway
through the session, slowed to about a quarter of its speed for both builds alike, and Chrome ran the High benchmark
on the Radeon.

At M10 the background program was still running, lighter (about 30 % of the processor in total), and the laptop
was on mains power. Its speed still drifted by up to a third within minutes, for both builds alike: in the flythrough
(which has no player, so no minimap) the M9 build ran at 109.7 fps uncapped and the M10 build at 82.8 fps, with every
system slower by the same share, and then with vsync M9 read 75.8 fps and M10 89.4 fps. Alternating the two builds in
the firefight shows the M10 interface itself costs well under 0.1 ms per frame.

At M11 the background program was busier again (about four of the sixteen threads), on mains power. The flythrough
read 69 fps with vsync for both the M10 and the M11 build, against 89 fps at M10, so the difference is the machine,
not the build; the firefight runs of the two builds overlap. The new side-activity and mission systems cost well
under 0.5 ms per frame together.

‡ At M12 the background program was still running (about four of the sixteen threads), on mains power. These are the
results summarised above.

</details>

## Project status

_Last updated: 27 December 2026._ **Complete, and being raised to a higher standard.** The game was built in 13 milestones, each closed by the full quality
gate (typecheck, lint, unit and integration tests, and end-to-end tests on a production build). The checklist the
finished game was verified against is the Definition of Done in [PLAN.md §9](PLAN.md#9-definition-of-done-verified-at-m12).
What comes next is in the [master development roadmap](docs/MASTER_DEVELOPMENT_ROADMAP.md): seven phases, based on an
[audit of the code](docs/PROJECT_ARCHITECTURE_AUDIT.md) and a [list of known faults](docs/BUGS_AND_TECHNICAL_DEBT.md).
Phase 1 (Stabilise), Phase 2 (People) and Phase 3 (Vehicles) are finished and tested by hand. The physical world, connected events,
sound and performance follow.

| # | Milestone | Status | Highlights |
|---|---|---|---|
| M0 | Scaffold, game loop, debug overlay, CI | ✅ Done | Fixed-step loop, ECS, Rapier physics, input (keyboard, mouse, gamepad), dev console, CI |
| M1 | Terrain, roads, buildings, streaming | ✅ Done | Seeded city, worker generation, chunk streaming, LOD, occlusion culling |
| M2 | Player controller, camera, animation | ✅ Done | Character controller, climbing, swimming, procedural animation, camera never clips |
| M3 | Vehicles | ✅ Done | 13 road vehicles and 2 boats pass the handling harness; stealing, damage, explosions |
| M4 | Traffic and pedestrians | ✅ Done | Lane AI, traffic signals, crowds, ragdolls; 0 red-light runs in the 10-minute city sim |
| M5 | Combat, weapons, enemy AI | ✅ Done | 9 weapons, per-bone hitboxes, ragdolls, enemies that take cover, flank and retreat, gamepad lock-on |
| M6 | Heat (wanted level) and police | ✅ Done | Witnesses, six heat badges, pursuits with PIT and boxing, roadblocks, spike strips, searchlight helicopter, evasion, Fresh Coat, CUFFED / FLATLINED |
| M7 | Mission framework, missions 1–3 | ✅ Done | Missions as data with a validator, start markers, objectives, subtitles, waypoints, checkpoints and retry; Fresh Off the Ferry, Tailgate, Precious Cargo |
| M8 | Day/night, weather, lighting, post-processing | ✅ Done | Sun and moon, five blended weathers, rain and wet roads, cascaded shadows, SSAO, bloom, AgX, SMAA, lit windows, lamp light, headlight beams |
| M9 | Audio and radio | ✅ Done | Everything synthesised in code: engines, sirens with Doppler, gunshots with distance and echo, ambience by district, hour and weather, babble voices (now spoken lines, see below), three radio stations of generated music |
| M10 | HUD, menus, map, economy, save/load | ✅ Done | Minimap with GPS and the police search circle, full map with waypoints, title and pause menus with settings and gamepad navigation, weapon wheel, Ironside Arms and Threadline, safehouses with garages, pickups and drops, IndexedDB saves with versioned migrations |
| M11 | Missions 4–10 and side activities | ✅ Done | Missions 4–10 (stealth, getaway, boat chase, sniper roof, rooftop fight, ambush, finale), sneak takedowns, Fare Game, Rush Delivery, Night Watch, three street races against AI, Mayhem, Export Board, 50 Stashes that unlock weapons |
| M12 | Optimisation, polish, final playtest | ✅ Done | Profile-driven optimisation (street level: a sixth to a third less main-thread time, a quarter fewer draw calls), no more shader or drawing-pipeline stalls in play, story-complete ending, scripted playthrough of the story in the engine, Definition-of-Done checklist |
| + | People: bodies and motion (after M12) | ✅ Done | Anatomical bodies with sculpted heads and layered clothes, walking and running synthesised from foot paths, a personal motion style for everyone, idle weight shifts and arm habits, no more shaking while standing or walking, character lab |
| + | Spoken dialogue (after M12) | ✅ Done | Story characters, DJs and ads speak real English lines: 627 clips rendered offline with Kokoro-82M, a pronunciation list, loudness levelling and a speech-recognition check; subtitles timed to the voice, ducking, phone and in-car sound |
| + | Cars and city look (after M12) | ✅ Done | Cars modelled in detail (lofted bodies, wrap-around lamps, full cabins, steering front wheels, clear-coat paint) with a light distant model; facades with recessed windows and rooms behind them, brick, panels, siding and weathering; worn roads with cracks, patches and manholes; new trees and street furniture; bounce light and a colour grade |
| + | Mission 1 rebuilt (after M12) | ✅ Done | Fresh Off the Ferry as a full opening: cutscenes with staged people and camera shots, a fist fight, a bridge chase, a voice in the trunk and a choice with two endings; 110 new spoken lines; the map route plans like a driver, cars climb kerbs, and beaten fighters get up again |
| + | Overturned and stuck vehicles (after M12) | ✅ Done | Any vehicle in any position can be put back on its wheels, from inside or outside; safe exits for everyone; passengers get out and back in; missions wait for them; stuck cars go back to the road |
| + | Roadmap Phase 1: Stabilise | ✅ Done | One account of every contact for damage, sound and police; cars no longer stopped by a bin or pushed by people; the same rules for everybody a car hits; crash damage by change of speed; getting up on real ground; smooth motion on any screen; a fault in one system no longer ends the game; solid roofs; roads that meet their junctions without a step; tunnel walls and bridge sides that can be seen; about a fifth less main-thread time at street level |
| + | Roadmap Phase 2: People | ✅ Done | People see and hear what happens and decide by character what to do; they walk round everything, flee from the attacker and hide; gaits for every direction, feet that stay where they stand and follow slopes; falls with joints and muscles; limps, wounded people and helpers; gestures; people who sit, talk, phone, read or look at shop windows; nobody appears or vanishes before your eyes |
| + | Roadmap Phase 3: Vehicles | ✅ Done | Grip by surface and rain; every class leans, dips and sways in its own way; damage where the car was hit, with leaks, bent wheels, flat tyres and broken lamps; dents that look the same from near and far, and parts that come off; drivers who are dazed, knocked out or limp away, with a setting for you; tyre marks, smoke, dust, spray and sparks; a camera and controller you feel crashes with; traffic that drives carefully in the rain, police and story cars that free themselves; people who fit in their seats |

**Tests:** 1582 unit and physics integration tests and 86 Playwright end-to-end tests. Every story mission and every
side activity is played through headless on each test run, including a retry from every checkpoint. A script also
played the story in the real build with a virtual gamepad, with police and pedestrians on the streets: all ten missions passed
without skipping an objective and without console errors, two of them after one retry.

**Still to do:** the owner's own hand playtest of the whole game, and the benchmarks on the RTX 3050 at High on an idle machine (see [Performance](#performance)).

## Known limitations

The full list is in [PLAN.md §8](PLAN.md#8-known-limitations-smaller-but-fully-working-versions). The main ones:

- On a quiet laptop the main thread takes about 9.7 ms per frame at street level on the Radeon 780M (Medium), but 13 ms in a
  heat-5 police chase, above the 10 ms target. Other programs at work make both slower (see [Performance](#performance)).
  Physics runs on the main thread.
- Rain falls under bridges and in the tunnel too, and cars and people do not look wet. Street lamp light is baked at
  load (a knocked-down lamp still lights the ground) and lights only the ground, low walls and street furniture;
  headlight pools lie flat on the road. Lightning is a flash without a bolt.
- Sun shadows reach 110 m (Low), 200 m (Medium) or 320 m (High) from the camera, in two cascades on every preset;
  people cast them within about a third of that distance and vehicles within half (Medium: 60 m and 100 m).
  A car's shadow is cast by its whole body, windows included, so a car with shattered glass still casts a solid
  shadow. Ambient occlusion is not masked behind glass, water or rain, so a dark corner can show faintly through a
  window.
- Buildings are solid and cannot be destroyed. There are no interiors: shops and safehouses are doors that open a
  menu, and the stairs or lift up to a mission roof are a cut. The rooms seen through windows are painted by the
  facade shader (one room per window, a few layouts per building type) and are left out on Low.
- Combat AI has no navmesh: fighters plan around obstacles near them and stay on their own level (no ladders or
  jumps). Gangs and the police fight only the player, not each other.
- You cannot shoot from a vehicle.
- Motorbikes and boats get dents but lose no parts, and all windows of a car break at once. Only the 12 dented vehicles nearest to you show
  their dents. Tyre marks fade after a while (the oldest first) and are not saved.
- Police helicopters are AI only and cannot be shot down. Fresh Coat is a marked bay on the street rather than a garage,
  and stations and hospitals are respawn points (with map blips) without buildings.
- Side activities: AI racers follow the traffic lanes and ease off at each checkpoint (no rubber-banding); fares are
  silent strangers; mission helicopters are scenery that lands and takes you away in a cut. The Export Board wants the
  factory paint, so a Fresh Coat respray can spoil a match. Stashes lie on the ground, never on roofs.
- A burning, burnt-out or sunken vehicle cannot be put back on its wheels. If a mission needs that vehicle, the mission fails
  and you retry from the checkpoint.
- A mission or side job in progress is not saved: loading a game starts in free roam (the checkpoint autosaves keep everything up
  to that point).
- Only Fresh Off the Ferry has cutscenes and a choice. In the other nine missions dialogue plays as spoken lines with
  subtitles while you keep control.
- Saves live in this browser only. Garages keep a car's model and colour, not its damage. The graphics preset changes
  at the next start (resolution scale and view distance change at once). The map is drawn once from the city layout,
  without live traffic.
- People's hands are one piece (the skeleton has no finger bones) and their faces do not move: no expressions,
  blinking or lips moving when they talk.
- Passers-by who call for help or shout at somebody do it with gestures; they have no voices yet. Doors do not open, so
  nobody comes out of a house. You do not limp yourself, whatever you were hit by.
- Mission drivers ignore traffic lights and never overtake. They brake for whatever is in front of them, so they queue
  behind traffic stopped at a light.
- Sound: only the five nearest cars have their own engine sound (the rest are a shared rumble); sounds are muffled
  by buildings only inside the physics range around you (about 150–210 m); the radio plays only in your own car, and
  every page load starts the stations' rotation from the same point. Voices are synthetic: they are clear, but a
  listener can tell, and they do not act out anger or fear. Each line is a fixed recording, so a line said twice sounds
  the same both times. Sound
  starts with the first click or key press.
- City generation is verified identical in Chrome and Node. Other browser engines may differ in rare details for the
  same seed.

## Original IP

Harbor City is an original game. Its districts, characters, vehicles, shops and radio stations are all invented. Genre
staples have their own names: **FLATLINED** (death), **CUFFED** (arrest), **Fresh Coat** (respray), **heat badges**
(wanted level), **Stashes** (hidden collectibles) and **Mayhem** (rampages). A test scans all source files for
franchise names and real-world brands, and the build fails if it finds one.

## Credits

**Built by [Chamindu Dharmawickrama](https://github.com/Chamindu-Dharmawickrama) using Claude Opus 5.5.**

Every milestone commit is co-authored with Claude Opus 5.5.
