import type { MissionDef } from '../../missions/mission-def';
import {
  attack,
  dead,
  drive,
  enemy,
  farFrom,
  give,
  help,
  person,
  remove,
  say,
  spawn,
  stop,
  vehicle,
} from './dsl';

const marla = person('marla', 'marlaSpot', 'marla', { label: 'Marla', marker: 'friend' });
const pickupTruck = vehicle('haul', 'yardBay', 'haul', {
  label: 'the pickup',
  marker: 'vehicle',
  colour: 0x2f4f6f,
});
const van = (at: string): ReturnType<typeof vehicle> =>
  vehicle('van', at, 'courier', {
    label: "Benny's van",
    marker: 'friend',
    driver: 'benny',
    engineOn: true,
    colour: 0xe8e2d0,
  });
/** The Tidebreakers' roadblock, ahead of the van where it stops (right, forward in metres). */
const crew = [
  enemy('tide1', 'ambushPoint', 'gunman', { offset: [-2, 18], facing: Math.PI, group: 'tide' }),
  enemy('tide2', 'ambushPoint', 'gunman', { offset: [3, 21], facing: Math.PI, group: 'tide' }),
  enemy('tide3', 'ambushPoint', 'brawler', { offset: [1, 14], facing: Math.PI, group: 'tide' }),
  enemy('tide4', 'ambushPoint', 'rifleman', { offset: [-5, 26], facing: Math.PI, group: 'tide' }),
  enemy('tide5', 'ambushPoint', 'gunman', { offset: [6, 24], facing: Math.PI, group: 'tide' }),
];

/** Mission 3: escort Benny's van from the container yard; fight off an ambush on the way. */
export const M03_PRECIOUS_CARGO: MissionDef = {
  id: 'precious-cargo',
  title: 'Precious Cargo',
  order: 3,
  giver: 'marla',
  district: 'gantry',
  start: 'yardStart',
  requires: ['tailgate'],
  reward: 1500,
  tagline: 'Benny drives. You make sure he gets there.',
  fail: [
    { when: dead('marla'), reason: 'Marla is dead.' },
    { when: dead('van'), reason: "Benny's van was destroyed." },
  ],
  steps: [
    {
      kind: 'talk',
      id: 'brief',
      start: [
        ...spawn(marla, pickupTruck),
        give('pistol', 60),
        say(
          [
            'marla',
            "Benny's picking up a crate at the container yard. The Tidebreakers have been asking about it.",
          ],
          ['marla', 'You follow him from the yard to my warehouse. Anyone gets close, they regret it.'],
          [
            'marla',
            "Take the pistol. Try not to need it. And take the pickup, it's got more steel than sense.",
          ],
        ),
        help('Hold {aim} to aim, {fire} to shoot, {reload} to reload. Number keys switch weapons.', 9),
      ],
    },
    { kind: 'enter', id: 'mount', text: 'Get in the pickup', vehicle: 'haul', any: true },
    {
      kind: 'goTo',
      id: 'yard',
      text: 'Meet Benny at the container yard',
      place: 'containerYard',
      radius: 22,
      mode: 'vehicle',
      start: [...spawn(van('truckBay'))],
      triggers: [{ when: farFrom('player', 'marla', 150), do: [remove('marla')] }],
    },
    {
      kind: 'escort',
      id: 'escort',
      text: "Follow Benny's van",
      vehicle: 'van',
      place: 'ambushPoint',
      radius: 10,
      maxDistance: 110,
      graceSeconds: 10,
      hideDestination: true,
      // The crew waits on the road ahead (they stream in long before the player sees them).
      start: [
        drive('van', 'ambushPoint', 13),
        ...spawn(...crew),
        say(['benny', 'Stay on my bumper. This thing corners like a fridge.']),
      ],
      checkpoint: {
        player: { place: 'truckFollow', vehicle: 'haul' },
        spawn: [
          van('truckBay'),
          vehicle('haul', 'truckFollow', 'haul', { label: 'the pickup', colour: 0x2f4f6f }),
        ],
      },
    },
    {
      kind: 'kill',
      id: 'ambush',
      text: 'Take out the Tidebreakers',
      targets: ['tide'],
      start: [
        stop('van'),
        attack('tide'),
        say(['benny', 'Company! Tidebreakers!']),
        help('Get out and use cars for cover: {cover} next to one.', 8),
      ],
      checkpoint: {
        player: { place: 'ambushRear' },
        spawn: [
          van('ambushPoint'),
          vehicle('haul', 'ambushRear', 'haul', { label: 'the pickup', colour: 0x2f4f6f, offset: [2.5, 6] }),
          ...crew,
        ],
      },
    },
    {
      kind: 'escort',
      id: 'home',
      text: "Follow Benny to Marla's warehouse",
      vehicle: 'van',
      place: 'warehouse',
      radius: 10,
      maxDistance: 110,
      graceSeconds: 10,
      start: [
        drive('van', 'warehouse', 13),
        say(['benny', "That was the Tidebreakers saying hello. Let's get this crate home."]),
      ],
      checkpoint: {
        player: { place: 'ambushRear', vehicle: 'haul' },
        spawn: [
          van('ambushPoint'),
          vehicle('haul', 'ambushRear', 'haul', { label: 'the pickup', colour: 0x2f4f6f }),
        ],
      },
    },
    {
      kind: 'talk',
      id: 'end',
      start: [
        stop('van'),
        say(
          ['benny', "Crate's in. Marla says your money's waiting. Don't spend it on ferry coffee."],
          ['cass', 'Tell her the pickup needs new paint.'],
        ),
      ],
    },
  ],
};
