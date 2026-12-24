import type { MissionDef } from '../../missions/mission-def';
import {
  alerted,
  attack,
  farFrom,
  give,
  heli,
  help,
  person,
  pickup,
  remove,
  say,
  spawn,
  teleport,
  enemy,
} from './dsl';

const teo = person('teo', 'kraneClub', 'teo', { label: 'Teo Krane', marker: 'friend' });
/**
 * On the Corvane roof (the place runs along the roof's long side: forward ±13 m, right ±9 m stay
 * on top). The crew stands at the far end looking out over the city; the lift comes up in the
 * middle.
 */
const crew = [
  enemy('vesna', 'corvaneRoof', 'enforcer', {
    character: 'vesna',
    toughness: 3,
    label: 'Vesna Kroll',
    marker: 'target',
    offset: [0, 11],
    group: 'roofCrew',
  }),
  enemy('crew1', 'corvaneRoof', 'gunman', { offset: [5, 8], facing: 0.5, group: 'roofCrew' }),
  enemy('crew2', 'corvaneRoof', 'gunman', { offset: [-5, 9], facing: -0.5, group: 'roofCrew' }),
  enemy('crew3', 'corvaneRoof', 'rifleman', { offset: [6, -10], facing: Math.PI, group: 'roofCrew' }),
  enemy('crew4', 'corvaneRoof', 'gunman', { offset: [-6, -9], facing: Math.PI, group: 'roofCrew' }),
  enemy('crew5', 'corvaneRoof', 'brawler', { offset: [3, 4], facing: Math.PI / 2, group: 'roofCrew' }),
];
const briefcase = pickup('case', 'corvaneRoof', { label: 'the case', marker: 'target', offset: [0, 9] });
const chopper = heli('chopper', 'corvaneRoof', {
  label: 'the helicopter',
  marker: 'friend',
  offset: [0, -9],
  colour: 0x15171c,
});

/** Mission 8: a rooftop shootout on the Corvane tower; out by helicopter. */
export const M08_HIGH_RISE: MissionDef = {
  id: 'high-rise',
  title: 'High Rise',
  order: 8,
  giver: 'teo',
  district: 'meridian',
  start: 'clubStart',
  requires: ['clean-shot'],
  reward: 6000,
  tagline: 'The only way down is up.',
  steps: [
    {
      kind: 'talk',
      id: 'brief',
      start: [
        ...spawn(teo),
        give('rifle', 150),
        say(
          [
            'teo',
            'Vesna Kroll is buying a new harbor commissioner tonight. On the roof of the Corvane tower.',
          ],
          ['teo', 'She brought a case of money and too few friends. Take the lift up and take the case.'],
          ['teo', "I'll send a helicopter for you. Elevators are for people who lose."],
        ),
      ],
    },
    {
      kind: 'goTo',
      id: 'lobby',
      text: 'Go to the Corvane tower',
      place: 'corvaneDoor',
      radius: 3,
      mode: 'foot',
      use: 'Take the lift to the roof',
      triggers: [{ when: farFrom('player', 'teo', 120), do: [remove('teo')] }],
      done: [teleport('corvaneRoof', 'corvaneDoor')],
    },
    {
      kind: 'kill',
      id: 'roof',
      text: 'Take out Vesna Kroll and her crew',
      targets: ['roofCrew'],
      start: [
        ...spawn(...crew, briefcase),
        help('They have not seen you yet. Shoot first, and keep moving: there is little cover up here.', 7),
      ],
      triggers: [
        {
          when: alerted('roofCrew'),
          do: [attack('roofCrew'), say(['vesna', "Krane's errand runner? Throw them off the roof!"])],
        },
      ],
      checkpoint: {
        player: { place: 'corvaneRoof' },
        actions: [teleport('corvaneRoof', 'corvaneDoor')],
      },
    },
    { kind: 'collect', id: 'case', text: 'Grab the case', pickups: ['case'] },
    {
      kind: 'goTo',
      id: 'heli',
      text: 'Get in the helicopter',
      actor: 'chopper',
      radius: 6,
      start: [...spawn(chopper), say(['teo', 'The helicopter is coming in now. Do not keep it waiting.'])],
      done: [teleport('clubStart')],
    },
    {
      kind: 'talk',
      id: 'end',
      start: [
        say(
          [
            'teo',
            'Vesna Kroll is finished and her money is mine. The Tidebreakers will want someone to blame.',
          ],
          ['teo', "Lie low for a day. I'll find you something quiet."],
        ),
      ],
    },
  ],
};
