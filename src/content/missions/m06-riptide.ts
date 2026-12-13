import type { MissionDef } from '../../missions/mission-def';
import { dead, drive, farFrom, help, nearPlace, person, remove, say, spawn, stop, vehicle } from './dsl';

const marla = person('marla', 'marlaPier', 'marla', { label: 'Marla', marker: 'friend' });
const speedboat = (at: string): ReturnType<typeof vehicle> =>
  vehicle('speedboat', at, 'gullwing', { label: 'the speedboat', marker: 'vehicle', colour: 0x0f4c81 });
const tideBoat = vehicle('tideBoat', 'tideBoatStart', 'gullwing', {
  label: 'the Tidebreaker boat',
  marker: 'target',
  colour: 0x111111,
  driver: 'random',
  engineOn: true,
});
/** Down the channel, under both bridges and out east toward open water. */
const ROUTE = ['rt1', 'rt2', 'rt3', 'rt4', 'rt5'];

/** Mission 6: chase a Tidebreaker speedboat through the harbor and take back Marla's crates. */
export const M06_RIPTIDE: MissionDef = {
  id: 'riptide',
  title: 'Riptide',
  order: 6,
  giver: 'marla',
  district: 'gantry',
  start: 'pierStart',
  requires: ['wheelman'],
  reward: 3500,
  tagline: 'Vesna Kroll took something of mine. Take it back.',
  fail: [{ when: dead('speedboat'), reason: 'Your boat sank.' }],
  steps: [
    {
      kind: 'talk',
      id: 'brief',
      start: [
        ...spawn(marla, speedboat('gantryMooring')),
        say(
          ['marla', "Vesna Kroll's people lifted three of my crates off the dock and loaded them on a boat."],
          ['marla', "They're running for open water. The speedboat at the end of the pier is fast enough."],
          ['marla', 'Stop that boat and bring my crates back to the warehouse dock.'],
        ),
      ],
    },
    {
      kind: 'enter',
      id: 'board',
      text: 'Get in the speedboat',
      vehicle: 'speedboat',
      start: [help('Boats steer like cars: {throttle} to go, {steer} to turn. They do not stop quickly.', 8)],
      triggers: [{ when: farFrom('player', 'marla', 150), do: [remove('marla')] }],
    },
    {
      kind: 'chase',
      id: 'chase',
      text: 'Stop the Tidebreaker boat',
      vehicle: 'tideBoat',
      disableAt: 0.35,
      escape: { distance: 260, seconds: 15, text: 'The Tidebreaker boat got away.' },
      start: [
        ...spawn(tideBoat),
        drive('tideBoat', 'rtEnd', 20, 'flee', ROUTE),
        say(['marla', "There! The black one by the harbor mouth. Don't lose it under the bridges."]),
        help('Ram the boat or shoot it until the engine dies.', 7),
      ],
      fail: [{ when: nearPlace('tideBoat', 'rtEnd', 40), reason: 'The boat reached open water.' }],
      checkpoint: {
        player: { place: 'gantryMooring', vehicle: 'speedboat' },
        spawn: [speedboat('gantryMooring')],
      },
    },
    {
      kind: 'goTo',
      id: 'crates',
      text: 'Pull alongside and take the crates',
      actor: 'tideBoat',
      radius: 9,
      use: 'Take the crates',
      start: [stop('tideBoat'), say(['cass', "Engine's dead. Time to unload."])],
    },
    {
      kind: 'deliver',
      id: 'dock',
      text: 'Bring the crates to the warehouse dock',
      vehicle: 'speedboat',
      place: 'pierDrop',
      radius: 14,
      start: [say(['marla', 'Got them? Good. Bring them down the channel, past the Copperline Bridge.'])],
    },
    {
      kind: 'talk',
      id: 'end',
      start: [
        say(
          ['marla', 'All three crates, and not one of them wet. Vesna will be furious.'],
          ['marla', 'Krane called. He wants you again. Be careful with that man, Cass.'],
        ),
      ],
    },
  ],
};
