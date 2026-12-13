import type { MissionDef } from '../../missions/mission-def';
import {
  aboard,
  alight,
  all,
  board,
  dead,
  farFrom,
  heat,
  help,
  person,
  remove,
  say,
  spawn,
  vehicle,
} from './dsl';

const teo = person('teo', 'kraneClub', 'teo', { label: 'Teo Krane', marker: 'friend' });
const getaway = (at: string): ReturnType<typeof vehicle> =>
  vehicle('getaway', at, 'brakker', { label: 'the getaway car', marker: 'vehicle', colour: 0x1d1f26 });
const crew = [
  person('jules', 'bankDoor', 'jules', { label: 'Jules', marker: 'friend', offset: [-1.2, 0] }),
  person('pike', 'bankDoor', 'pike', { label: 'Pike', marker: 'friend', offset: [1.2, 0] }),
];
const leftBehind = { kind: 'far', who: 'player', place: 'bankCurb', distance: 70 } as const;

/** Mission 5: drive Krane's crew away from a bank job, lose a heat-3 pursuit, bring the car in. */
export const M05_WHEELMAN: MissionDef = {
  id: 'wheelman',
  title: 'Wheelman',
  order: 5,
  giver: 'teo',
  district: 'meridian',
  start: 'clubStart',
  requires: ['night-shift'],
  reward: 4000,
  tagline: 'Keep the engine warm.',
  fail: [
    { when: dead('jules'), reason: 'Jules is dead.' },
    { when: dead('pike'), reason: 'Pike is dead.' },
    { when: dead('getaway'), reason: 'The getaway car was wrecked.' },
  ],
  steps: [
    {
      kind: 'talk',
      id: 'meet',
      start: [
        ...spawn(teo, getaway('clubCurb')),
        say(
          ['teo', "Marla's courier. You're shorter than the stories."],
          [
            'teo',
            'Two of my people are making a withdrawal at Tidewater Savings. They need a driver who stays calm.',
          ],
          ['teo', 'The car is at the kerb. Bring them out, lose the police, and park it in my garage.'],
        ),
      ],
    },
    {
      kind: 'enter',
      id: 'car',
      text: 'Get in the getaway car',
      vehicle: 'getaway',
      triggers: [{ when: farFrom('player', 'teo', 120), do: [remove('teo')] }],
    },
    {
      kind: 'deliver',
      id: 'bank',
      text: 'Park outside Tidewater Savings',
      vehicle: 'getaway',
      place: 'bankCurb',
      radius: 7,
    },
    {
      kind: 'wait',
      id: 'robbery',
      text: 'Wait for the crew',
      seconds: 18,
      start: [say(['jules', "We're going in. Engine running, eyes on the street."])],
      fail: [{ when: leftBehind, reason: 'You left the crew behind.' }],
      done: [...spawn(...crew), heat(3), say(['pike', 'Alarm! Go, go, go!'])],
    },
    {
      kind: 'until',
      id: 'pickup',
      text: 'Wait for the crew to get in',
      when: all(aboard('jules', 'getaway'), aboard('pike', 'getaway')),
      start: [board('jules', 'getaway'), board('pike', 'getaway')],
      fail: [{ when: leftBehind, reason: 'You left the crew behind.' }],
      checkpoint: {
        player: { place: 'bankCurb', vehicle: 'getaway' },
        spawn: [getaway('bankCurb'), ...crew],
        actions: [heat(3)],
      },
    },
    {
      kind: 'evade',
      id: 'lose',
      text: 'Lose the police',
      place: 'freshCoatMeridian',
      start: [
        say(['jules', "There's a Fresh Coat in Meridian. Lose them first, then get the paint."]),
        help('A Fresh Coat respray clears the heat if no officer sees you drive in.', 8),
      ],
    },
    {
      kind: 'deliver',
      id: 'garage',
      text: "Take the car to Krane's garage",
      vehicle: 'getaway',
      place: 'kraneGarage',
      radius: 8,
      noHeat: true,
      start: [say(['pike', "Garage is out east. Teo hates scratches, so don't add any."])],
    },
    {
      kind: 'talk',
      id: 'end',
      start: [
        alight('jules'),
        alight('pike'),
        say(
          ['jules', 'Clean. Teo will be happy. Teo is never happy, but still.'],
          ['pike', "You can drive for us any time. That's a compliment."],
        ),
      ],
    },
  ],
};
