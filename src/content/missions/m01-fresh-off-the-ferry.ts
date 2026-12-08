import type { MissionDef } from '../../missions/mission-def';
import { dead, farFrom, help, person, remove, say, spawn, vehicle } from './dsl';

const dez = person('dez', 'm1Meet', 'dez', { label: 'Dez', marker: 'friend' });
const marla = person('marla', 'marlaSpot', 'marla', { label: 'Marla', marker: 'friend' });

/** Mission 1: meet Dez off the ferry, take a car, deliver it to Marla's yard across the bridge. */
export const M01_FRESH_OFF_THE_FERRY: MissionDef = {
  id: 'fresh-off-the-ferry',
  title: 'Fresh Off the Ferry',
  order: 1,
  giver: 'marla',
  district: 'meridian',
  start: 'ferryLanding',
  requires: [],
  reward: 500,
  tagline: 'An old friend, a fast car and a woman who needs a driver.',
  fail: [
    { when: dead('dez'), reason: 'Dez is dead.' },
    { when: dead('marla'), reason: 'Marla is dead.' },
  ],
  steps: [
    {
      kind: 'goTo',
      id: 'meet',
      text: 'Find Dez on the corner',
      place: 'm1Meet',
      radius: 3,
      mode: 'foot',
      start: [...spawn(dez), help('Follow the marker. Hold {sprint} to run.')],
    },
    {
      kind: 'talk',
      id: 'hello',
      start: [
        say(
          ['dez', "Cass! Three years and you still walk like you're dodging a landlord."],
          ['cass', 'Good to see you too. The ferry coffee tastes like diesel.'],
          ['dez', 'Listen. Marla Voss wants to meet you. She runs a salvage yard in Gantry Point.'],
          [
            'dez',
            'She needs a driver who keeps quiet. I said you talk too much, but you drive like a dream.',
          ],
          ['dez', 'See the Brakker at the kerb? Take it to her yard. She likes a gift.'],
        ),
      ],
    },
    {
      kind: 'enter',
      id: 'take',
      text: 'Take the Brakker',
      vehicle: 'ride',
      start: [
        ...spawn(
          vehicle('ride', 'm1Car', 'brakker', {
            label: 'the Brakker',
            marker: 'target',
            driver: 'random',
            engineOn: true,
            colour: 0x8c2d2d,
          }),
        ),
        help("Walk up to the driver's door and press {interact} to pull the driver out."),
      ],
      checkpoint: { player: { place: 'm1Meet' }, spawn: [dez] },
    },
    {
      kind: 'deliver',
      id: 'drive',
      text: "Drive the Brakker to Marla's yard in Gantry Point",
      vehicle: 'ride',
      place: 'marlaYard',
      radius: 5,
      noHeat: true,
      heatText: "Lose the heat before you bring it into Marla's yard",
      start: [
        ...spawn(marla),
        help('Head west over the Copperline Bridge. Stop inside the marker.', 8),
        say(['dez', "I'll tell her you're coming. Don't scratch it."]),
      ],
      triggers: [{ when: farFrom('player', 'dez', 120), do: [remove('dez')] }],
      checkpoint: {
        player: { place: 'm1Car', vehicle: 'ride' },
        spawn: [
          vehicle('ride', 'm1Car', 'brakker', { label: 'the Brakker', marker: 'vehicle', colour: 0x8c2d2d }),
          dez,
        ],
      },
    },
    { kind: 'exit', id: 'park', text: 'Get out of the car' },
    {
      kind: 'goTo',
      id: 'walk',
      text: 'Talk to Marla',
      actor: 'marla',
      radius: 4,
      mode: 'foot',
    },
    {
      kind: 'talk',
      id: 'marla',
      start: [
        say(
          ['marla', "So you're Dez's friend. You kept the paint on. That's a start."],
          ['cass', 'Dez said you need a driver.'],
          ['marla', 'I need someone who gets a car from there to here without half the city behind them.'],
          ['marla', "Here's for the Brakker. Keep your phone on. I'll have work soon."],
        ),
      ],
    },
  ],
};
