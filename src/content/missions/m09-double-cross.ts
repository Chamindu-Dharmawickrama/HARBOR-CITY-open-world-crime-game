import type { MissionDef } from '../../missions/mission-def';
import {
  aboard,
  attack,
  board,
  drive,
  enemy,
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
const ruth = person('ruth', 'lindenMeetWalk', 'ruth', { label: 'Ruth Halloran', marker: 'friend' });
const ruthCar = vehicle('ruthCar', 'lindenMeet', 'meridian', {
  label: "Halloran's car",
  colour: 0x2a2d33,
  driver: 'random',
  engineOn: true,
});
/**
 * Tidebreakers along Larkspur Close. lindenMeetWalk faces the street; its right runs west along
 * the sidewalk (forward 0..2 m is pavement, 5..9 m the road).
 */
const ambush = [
  enemy('amb1', 'lindenMeetWalk', 'gunman', { offset: [14, 1], facing: Math.PI / 2, group: 'ambush' }),
  enemy('amb2', 'lindenMeetWalk', 'gunman', { offset: [-15, 1.5], facing: -Math.PI / 2, group: 'ambush' }),
  enemy('amb3', 'lindenMeetWalk', 'rifleman', { offset: [12, 7], facing: Math.PI / 2, group: 'ambush' }),
  enemy('amb4', 'lindenMeetWalk', 'brawler', { offset: [-10, 7], facing: -Math.PI / 2, group: 'ambush' }),
  enemy('amb5', 'lindenMeetWalk', 'gunman', { offset: [-13, 0.5], facing: -Math.PI / 2, group: 'ambush' }),
];
const escapeCar = vehicle('escapeCar', 'lindenMeet', 'brakker', { label: 'a car', colour: 0x5a1f1f });

/** Mission 9: Krane sells Cass out; survive the ambush, run the roadblocks over the Halvard Bridge. */
export const M09_DOUBLE_CROSS: MissionDef = {
  id: 'double-cross',
  title: 'Double Cross',
  order: 9,
  giver: 'teo',
  district: 'meridian',
  start: 'clubStart',
  requires: ['high-rise'],
  reward: 5000,
  tagline: 'Collect a debt in Linden Heights. Go alone.',
  steps: [
    {
      kind: 'talk',
      id: 'brief',
      start: [
        ...spawn(teo),
        say(
          ['teo', 'Ruth Halloran. A captain at HCPD, and she owes me for the Fenn business.'],
          ['teo', 'She pays tonight on Larkspur Close, in Linden Heights. Go alone. She scares easily.'],
        ),
      ],
    },
    {
      kind: 'goTo',
      id: 'meet',
      text: 'Meet Ruth Halloran on Larkspur Close',
      place: 'lindenMeet',
      radius: 16,
      start: [...spawn(ruth, ruthCar)],
      triggers: [{ when: farFrom('player', 'teo', 120), do: [remove('teo')] }],
    },
    {
      kind: 'talk',
      id: 'setup',
      start: [
        say(
          ['ruth', "Krane's courier. On time, and alone. He said you would be."],
          ['ruth', 'There is no money, Cass. Krane traded you for the harbor.'],
          ['ruth', 'The Tidebreakers want whoever killed Vesna Kroll, and I want a quiet city. Goodbye.'],
        ),
      ],
    },
    {
      kind: 'kill',
      id: 'ambush',
      text: 'Survive the ambush',
      targets: ['ambush'],
      start: [
        ...spawn(...ambush),
        attack('ambush'),
        board('ruth', 'ruthCar'),
        help('Get behind a car: {cover} next to it.', 6),
      ],
      triggers: [{ when: aboard('ruth', 'ruthCar'), do: [drive('ruthCar', 'precinctLane', 16, 'flee')] }],
      checkpoint: { player: { place: 'lindenMeet' }, spawn: [ruth, ruthCar] },
    },
    {
      kind: 'goTo',
      id: 'bridge',
      text: 'Escape over the Halvard Bridge',
      place: 'halvardNorth',
      radius: 18,
      mode: 'vehicle',
      start: [
        heat(4),
        say(['ruth', 'All units: shots fired on Larkspur Close. The suspect is armed. Shut the bridges.']),
        help('Roadblocks ahead. Find the gap between the cruisers, or hit them where they meet.', 8),
      ],
      checkpoint: {
        player: { place: 'lindenMeet', vehicle: 'escapeCar' },
        spawn: [escapeCar],
        actions: [heat(4)],
      },
    },
    { kind: 'evade', id: 'lose', text: 'Lose the police' },
    {
      kind: 'talk',
      id: 'end',
      start: [
        say(
          ['marla', 'Cass. I heard it on the scanner. Krane sold you to Halloran.'],
          ['marla', 'Come to the yard when you are ready. We finish this together.'],
        ),
      ],
    },
  ],
};
