import type { MissionDef } from '../../missions/mission-def';
import {
  after,
  attack,
  clock,
  enemy,
  farFrom,
  give,
  heat,
  help,
  person,
  remove,
  say,
  spawn,
  teleport,
} from './dsl';

const marla = person('marla', 'marlaSpot', 'marla', { label: 'Marla', marker: 'friend' });
const benny = person('benny', 'marlaSpot', 'benny', { label: 'Benny', marker: 'friend', offset: [2, 0.5] });
/** At the tower door (it faces the street, south; its right runs west along the pavement). */
const gate = [
  enemy('gate1', 'kraneDoor', 'gunman', { offset: [-6, 1], group: 'gate' }),
  enemy('gate2', 'kraneDoor', 'gunman', { offset: [5, 1.5], group: 'gate' }),
  enemy('gate3', 'kraneDoor', 'brawler', { offset: [0, 3], group: 'gate' }),
  enemy('gate4', 'kraneDoor', 'rifleman', { offset: [9, 1], group: 'gate' }),
  enemy('gate5', 'kraneDoor', 'enforcer', { offset: [-9, 2], group: 'gate' }),
  enemy('gate6', 'kraneDoor', 'gunman', { offset: [2, 7], group: 'gate' }),
];
/** On the Krane Tower roof: a long, narrow top (forward ±14 m, right ±3 m stay on it). */
const roofGuards = [
  enemy('roof1', 'kraneRoof', 'gunman', { offset: [2, 8], facing: Math.PI, group: 'roofGuard' }),
  enemy('roof2', 'kraneRoof', 'rifleman', { offset: [-2, 11], facing: Math.PI, group: 'roofGuard' }),
  enemy('roof3', 'kraneRoof', 'gunman', { offset: [1.5, -9], facing: 0, group: 'roofGuard' }),
  enemy('roof4', 'kraneRoof', 'enforcer', { offset: [-1.5, -12], facing: 0, group: 'roofGuard' }),
];
const krane = [
  enemy('krane', 'kraneRoof', 'enforcer', {
    character: 'teo',
    toughness: 5,
    label: 'Teo Krane',
    marker: 'target',
    offset: [0, 13],
    facing: Math.PI,
  }),
  enemy('kraneGuard1', 'kraneRoof', 'gunman', { offset: [2.2, 11], facing: Math.PI, group: 'kraneGuard' }),
  enemy('kraneGuard2', 'kraneRoof', 'gunman', { offset: [-2.2, 11], facing: Math.PI, group: 'kraneGuard' }),
];

/** Mission 10: the assault on Krane Tower: the gate, the roof, Krane himself, then the way out. */
export const M10_HARBOR_LIGHTS: MissionDef = {
  id: 'harbor-lights',
  title: 'Harbor Lights',
  order: 10,
  giver: 'marla',
  district: 'gantry',
  start: 'yardStart',
  requires: ['double-cross'],
  reward: 15000,
  tagline: 'Krane keeps his office at the top. Go up.',
  steps: [
    {
      kind: 'talk',
      id: 'brief',
      start: [
        clock(21),
        ...spawn(marla, benny),
        give('rifle', 180),
        give('shotgun', 40),
        give('grenade', 6),
        say(
          ['marla', 'Krane sold you to Halloran, and Halloran sold him the harbor. Tonight we take it back.'],
          ['benny', 'My lads will block the side streets round the tower. Nobody gets in to help him.'],
          [
            'marla',
            'The front door is yours. Krane sits on the roof like a gull on a post. Go up and knock.',
          ],
        ),
        help('Grenades are on slot 7: hold {aim} to see the arc, {fire} to throw.', 8),
      ],
    },
    {
      kind: 'goTo',
      id: 'approach',
      text: 'Go to Krane Tower',
      place: 'kraneApproach',
      radius: 16,
      start: [...spawn(...gate)],
      triggers: [{ when: farFrom('player', 'marla', 150), do: [remove('marla'), remove('benny')] }],
    },
    {
      kind: 'kill',
      id: 'gate',
      text: 'Break through the guards at the tower',
      targets: ['gate'],
      start: [attack('gate'), say(['cass', 'Front door. Six of them. Fine.'])],
      checkpoint: { player: { place: 'kraneApproach' }, spawn: gate, actions: [clock(21.2)] },
    },
    {
      kind: 'goTo',
      id: 'lift',
      text: 'Take the service lift',
      place: 'kraneDoor',
      radius: 3,
      mode: 'foot',
      use: 'Ride the lift to the roof',
      done: [teleport('kraneRoof', 'kraneDoor')],
    },
    {
      kind: 'kill',
      id: 'roof',
      text: 'Clear the roof',
      targets: ['roofGuard'],
      start: [...spawn(...roofGuards)],
      triggers: [{ when: after(4), do: [attack('roofGuard')] }],
      checkpoint: {
        player: { place: 'kraneRoof' },
        actions: [clock(21.4), teleport('kraneRoof', 'kraneDoor')],
      },
    },
    {
      kind: 'kill',
      id: 'krane',
      text: 'Kill Teo Krane',
      targets: ['krane'],
      start: [
        ...spawn(...krane),
        attack('krane', 'kraneGuard'),
        say(
          ['teo', 'Cass. You should have stayed on the ferry.'],
          ['cass', 'I nearly did. The coffee was terrible.'],
        ),
      ],
      checkpoint: {
        player: { place: 'kraneRoof' },
        actions: [clock(21.6), teleport('kraneRoof', 'kraneDoor')],
      },
    },
    {
      kind: 'goTo',
      id: 'down',
      text: 'Get back to the lift',
      place: 'kraneRoof',
      radius: 8,
      use: 'Ride the lift down',
      start: [say(['marla', 'Krane is down? Then get out of there. Every cruiser in the city is coming.'])],
      done: [teleport('kraneDoor'), heat(5)],
    },
    { kind: 'evade', id: 'lose', text: 'Lose the police' },
    {
      kind: 'goTo',
      id: 'home',
      text: "Go back to Marla's yard",
      place: 'marlaSpot',
      radius: 6,
      noHeat: true,
      start: [...spawn(marla)],
    },
    {
      kind: 'talk',
      id: 'end',
      start: [
        say(
          ['marla', 'Krane is gone. Halloran took a morning flight with one suitcase. The harbor is quiet.'],
          ['marla', 'You came off that ferry with nothing, Cass. Look at you now.'],
          ['cass', 'Still no decent coffee.'],
        ),
      ],
    },
  ],
};
