import type { MissionDef } from '../../missions/mission-def';
import {
  alerted,
  attack,
  bonus,
  clock,
  dead,
  enemy,
  farFrom,
  heat,
  help,
  not,
  person,
  pickup,
  remove,
  say,
  spawn,
  vehicle,
} from './dsl';

const marla = person('marla', 'marlaSpot', 'marla', { label: 'Marla', marker: 'friend' });
/**
 * The Tidebreaker lot on Kettle Street. tideWalk faces the street (east); its right is south,
 * toward the approach. tideLedger stands across the street facing west; its right is north.
 */
const guards = [
  enemy('guard1', 'tideWalk', 'gunman', { offset: [7, 1.5], facing: 0, group: 'guards' }),
  enemy('guard2', 'tideWalk', 'brawler', { offset: [-5, 1], facing: Math.PI / 2, group: 'guards' }),
  enemy('guard3', 'tideLedger', 'gunman', { offset: [-4, 1], facing: 0, group: 'guards' }),
  enemy('guard4', 'tideLedger', 'rifleman', { offset: [8, 0.5], facing: -Math.PI / 2, group: 'guards' }),
  enemy('guard5', 'tideVanBay', 'gunman', { offset: [2, -7], facing: Math.PI, group: 'guards' }),
];
const ledger = pickup('ledger', 'tideLedger', { label: 'the ledger', marker: 'target' });
const van = vehicle('tideVan', 'tideVanBay', 'courier', {
  label: 'the Tidebreaker van',
  marker: 'vehicle',
  colour: 0x2e4636,
});
const spotted = [attack('guards'), heat(2)];

/** Mission 4: steal the Tidebreakers' ledger and their van at night; quietly pays better. */
export const M04_NIGHT_SHIFT: MissionDef = {
  id: 'night-shift',
  title: 'Night Shift',
  order: 4,
  giver: 'marla',
  district: 'gantry',
  start: 'yardStart',
  requires: ['precious-cargo'],
  reward: 2500,
  tagline: 'Paper ledgers. Quiet hands.',
  fail: [{ when: dead('tideVan'), reason: 'The van was destroyed.' }],
  steps: [
    {
      kind: 'talk',
      id: 'brief',
      start: [
        clock(23.5),
        ...spawn(marla),
        say(
          [
            'marla',
            "The Tidebreakers keep their books in a lot on Kettle Street. On paper, because paper can't be hacked.",
          ],
          ['marla', 'I want that ledger. And their van, so they spend a week wondering who has it.'],
          ['marla', "Do it quietly and there's an extra thousand in it. Do it loudly and drive well."],
        ),
        help('{crouch} to sneak: guards see less in the dark and do not hear a crouched walk.', 9),
      ],
    },
    {
      kind: 'goTo',
      id: 'approach',
      text: 'Go to the Tidebreaker lot on Kettle Street',
      place: 'tideApproach',
      radius: 14,
      start: [...spawn(...guards, ledger, van)],
      triggers: [{ when: farFrom('player', 'marla', 150), do: [remove('marla')] }],
    },
    {
      kind: 'collect',
      id: 'ledger',
      text: 'Steal the ledger',
      pickups: ['ledger'],
      start: [
        help('Stay out of sight. Hit an unaware guard from behind to put him down without a sound.', 8),
      ],
      triggers: [{ when: alerted('guards'), do: [...spotted, say(['cass', 'So much for quiet.'])] }],
      checkpoint: {
        player: { place: 'tideApproach' },
        spawn: [...guards, ledger, van],
        actions: [clock(23.6)],
      },
    },
    {
      kind: 'enter',
      id: 'van',
      text: 'Take the van',
      vehicle: 'tideVan',
      triggers: [{ when: alerted('guards'), do: spotted }],
      done: [heat(2), say(['cass', 'An alarm. Of course the van has an alarm.'])],
    },
    { kind: 'evade', id: 'lose', text: 'Lose the heat' },
    {
      kind: 'deliver',
      id: 'drop',
      text: "Take the van to Marla's yard",
      vehicle: 'tideVan',
      place: 'marlaYard',
      radius: 8,
      noHeat: true,
    },
    {
      kind: 'talk',
      id: 'end',
      start: [
        ...spawn(marla),
        say(
          ['marla', 'Debts, payoffs, names. The Tidebreakers write everything down.'],
          [
            'marla',
            'One of the names is Teo Krane. He has asked to meet you. My errands made an impression.',
          ],
        ),
      ],
      triggers: [
        {
          when: not(alerted('guards')),
          do: [
            bonus(1000, 'Quiet job: $1000 bonus'),
            say(['marla', 'Not one shot fired. I could get used to you.']),
          ],
        },
      ],
    },
  ],
};
