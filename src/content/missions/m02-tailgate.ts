import type { MissionDef } from '../../missions/mission-def';
import { bail, dead, drive, farFrom, help, nearPlace, person, remove, say, spawn, vehicle } from './dsl';

const marla = person('marla', 'marlaSpot', 'marla', { label: 'Marla', marker: 'friend' });
const brakker = vehicle('car', 'yardBay', 'brakker', {
  label: 'the Brakker',
  marker: 'vehicle',
  colour: 0x8c2d2d,
});

/** Mission 2: chase Nico Pell's car and wreck it before he reaches the Meridian precinct. */
export const M02_TAILGATE: MissionDef = {
  id: 'tailgate',
  title: 'Tailgate',
  order: 2,
  giver: 'marla',
  district: 'gantry',
  start: 'yardStart',
  requires: ['fresh-off-the-ferry'],
  reward: 800,
  tagline: 'Someone is taking Marla’s books to the police.',
  fail: [{ when: dead('marla'), reason: 'Marla is dead.' }],
  steps: [
    {
      kind: 'talk',
      id: 'brief',
      start: [
        ...spawn(marla, brakker),
        say(
          ['marla', 'You remember Nico. He eats at the Copperpot diner every night, same booth.'],
          ['cass', 'I drove him here in a trunk. We talked.'],
          ['marla', "Tonight he's taking my books to the precinct in Meridian instead."],
          ['marla', "Stop his car before he gets there. I don't care how, as long as he can still talk."],
          ['cass', "And if he doesn't want to stop?"],
          ['marla', "Then you make the car stop wanting to go. Take Brack's Brakker. He doesn't need it."],
        ),
      ],
    },
    { kind: 'enter', id: 'mount', text: 'Get in the Brakker', vehicle: 'car' },
    {
      kind: 'goTo',
      id: 'diner',
      text: "Find Nico's car outside the Copperpot diner",
      actor: 'nico',
      radius: 45,
      mode: 'vehicle',
      start: [
        ...spawn(
          vehicle('nico', 'dinerCurb', 'meridian', {
            label: "Nico's car",
            marker: 'target',
            driver: 'nico',
            engineOn: true,
            health: 0.7,
            colour: 0xd9d4c7,
          }),
        ),
      ],
      triggers: [{ when: farFrom('player', 'marla', 150), do: [remove('marla')] }],
      checkpoint: { player: { place: 'yardBay', vehicle: 'car' }, spawn: [brakker, marla] },
    },
    {
      kind: 'chase',
      id: 'chase',
      text: "Wreck Nico's car before he reaches the precinct",
      vehicle: 'nico',
      disableAt: 0.3,
      escape: { distance: 150, seconds: 6, text: 'Nico got away.' },
      start: [
        drive('nico', 'precinctLane', 25, 'flee'),
        say(['nico', 'Oh no. Not you. Not another car!']),
        help('Ram his car until the engine gives out. Stay close or he gets away.', 8),
      ],
      fail: [{ when: nearPlace('nico', 'precinctLane', 30), reason: 'Nico reached the precinct.' }],
      done: [
        bail('nico'),
        say(
          ['nico', "Okay! Okay! I'm out! Tell Marla I'm sorry!"],
          ['cass', 'Tell her yourself. And find a new diner.'],
        ),
      ],
    },
    {
      kind: 'evade',
      id: 'lose',
      text: 'Lose the heat',
      start: [say(['marla', "Nico called me crying. Good work. Now don't bring the police to my door."])],
    },
  ],
};
