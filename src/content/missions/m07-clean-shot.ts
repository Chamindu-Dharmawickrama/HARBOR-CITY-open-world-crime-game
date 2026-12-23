import type { MissionDef } from '../../missions/mission-def';
import { attack, enemy, farFrom, give, heat, help, person, remove, say, spawn, teleport } from './dsl';

const teo = person('teo', 'kraneClub', 'teo', { label: 'Teo Krane', marker: 'friend' });
/** On the hotel steps (the place faces the street; its right runs along the sidewalk). */
const fenn = person('fenn', 'hotelSteps', 'fenn', { label: 'Arlo Fenn', marker: 'target' });
const detail = [
  enemy('guard1', 'hotelSteps', 'gunman', { offset: [-1.8, 0.6], facing: 0.4, group: 'detail' }),
  enemy('guard2', 'hotelSteps', 'gunman', { offset: [2, 0.8], facing: -0.4, group: 'detail' }),
];

/** Mission 7: a rifle shot from a rooftop across Dock Street, then get away. */
export const M07_CLEAN_SHOT: MissionDef = {
  id: 'clean-shot',
  title: 'Clean Shot',
  order: 7,
  giver: 'teo',
  district: 'meridian',
  start: 'clubStart',
  requires: ['riptide'],
  reward: 5000,
  tagline: 'One shot. Then walk away.',
  steps: [
    {
      kind: 'talk',
      id: 'brief',
      start: [
        ...spawn(teo),
        give('sniper', 20),
        say(
          [
            'teo',
            'Arlo Fenn. Harbor commissioner. He signed for every crate that left Gantry Point, until he stopped.',
          ],
          [
            'teo',
            'He lunches at the Ashgrove hotel. The roof across Dock Street looks straight down at the steps.',
          ],
          ['teo', 'One shot. Then leave like you were never there.'],
        ),
      ],
    },
    {
      kind: 'goTo',
      id: 'stairs',
      text: 'Go to the rooftop on Dock Street',
      place: 'sniperDoor',
      radius: 3,
      mode: 'foot',
      use: 'Take the stairs to the roof',
      triggers: [{ when: farFrom('player', 'teo', 120), do: [remove('teo')] }],
      done: [teleport('sniperRoof', 'sniperDoor')],
    },
    {
      kind: 'kill',
      id: 'shot',
      text: 'Kill Arlo Fenn',
      targets: ['fenn'],
      time: 60,
      timeoutText: 'Fenn went back inside. The chance is gone.',
      start: [
        ...spawn(fenn, ...detail),
        say(['teo', "He's on the steps. Grey coat. The two beside him are his."]),
        help(
          'Select the sniper rifle, step up to the edge of the roof and hold {aim} to look through the scope.',
          8,
        ),
      ],
      done: [heat(2), attack('detail'), say(['cass', "Done. Someone's pointing at the roof."])],
      checkpoint: {
        player: { place: 'sniperRoof' },
        actions: [teleport('sniperRoof', 'sniperDoor'), give('sniper', 10)],
      },
    },
    {
      kind: 'goTo',
      id: 'down',
      text: 'Get off the roof',
      place: 'sniperRoof',
      radius: 8,
      use: 'Take the stairs down',
      done: [teleport('sniperDoor')],
    },
    { kind: 'evade', id: 'lose', text: 'Lose the heat' },
    {
      kind: 'talk',
      id: 'end',
      start: [
        say(
          ['teo', 'The harbor office says Commissioner Fenn is "on leave". Very clean.'],
          ['teo', "Your money is where it always is. I'll call when I need you."],
        ),
      ],
    },
  ],
};
