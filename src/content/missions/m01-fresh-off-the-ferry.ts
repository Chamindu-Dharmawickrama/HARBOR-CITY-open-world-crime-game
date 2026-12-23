import type { ActionDef, ActorDef, MissionDef } from '../../missions/mission-def';
import {
  aboard,
  after,
  alight,
  all,
  board,
  bonus,
  chose,
  cleared,
  clock,
  closeUp,
  enemy,
  face,
  frame,
  give,
  heatAtLeast,
  help,
  mark,
  nearPlace,
  overShoulder,
  person,
  pursue,
  remove,
  say,
  scenery,
  shot,
  sound,
  spawn,
  stop,
  twoShot,
  vehicle,
  walk,
} from './dsl';

/**
 * Mission 1. Cass steps off the ferry to a friend whose letters were not entirely true: one
 * coffee nobody gets to drink, a loan shark with a lot of cousins, and a trunk that knocks. It teaches
 * walking, driving, fists, taking a car, a chase, losing the heat and a choice, one at a time.
 *
 * Every scene plays on a `point` place (yaw 0: right = west, forward = the sea to the south) or in
 * the frame of Brack's car, wherever the player stopped it.
 */

// ---- the cast ----------------------------------------------------------------------------------------

/** Dez on the quay, at the cart and on the waterfront: the story needs them, so nothing can kill them. */
const dezAt = (at: string, offset?: readonly [number, number]): ActorDef =>
  person('dez', at, 'dez', {
    label: 'Dez',
    marker: 'friend',
    safe: true,
    ...(offset ? { offset } : {}),
  });

const dezCar = vehicle('brisa', 'quayCar', 'brisa', {
  label: "Dez's car",
  marker: 'vehicle',
  colour: 0x6f7f5a,
  facing: -Math.PI / 2,
});

const brackCar = (at: string, engineOn = false): ActorDef =>
  vehicle('ride', at, 'brakker', {
    label: "Brack's car",
    marker: 'vehicle',
    colour: 0x8c2d2d,
    // A lender's car: built to be driven into.
    frailty: 0.35,
    facing: at === 'brackKerb' ? -Math.PI / 2 : 0,
    engineOn,
  });

const cart = scenery('cart', 'coffeeCart', 'coffeeCart', { offset: [0, 1.6], facing: Math.PI });
const vendor = person('vendor', 'coffeeCart', 'vendor', {
  offset: [0, 2.8],
  facing: Math.PI,
  safe: true,
});

const LYLE = [3.6, -1.7] as const;
const NED = [2.9, 0.2] as const;
/** They give up before they are badly hurt: nobody dies over a coffee. */
const cousins = [
  enemy('lyleFoe', 'coffeeCart', 'cousin', {
    character: 'lyle',
    offset: LYLE,
    group: 'cousins',
    toughness: 1.3,
    yieldAt: 0.35,
  }),
  enemy('nedFoe', 'coffeeCart', 'cousin', {
    character: 'ned',
    offset: NED,
    group: 'cousins',
    yieldAt: 0.35,
  }),
];

const brack = person('brack', 'coffeeCart', 'brack', {
  offset: [7.5, -1.2],
  facing: Math.PI / 2,
  safe: true,
});
/** Out of the fight: he watches from beside his car's bonnet. */
const brackAside = person('brack', 'coffeeCart', 'brack', {
  offset: [5.4, 1.6],
  facing: Math.PI / 2,
  safe: true,
});

const tail = (id: string, ahead: number, colour: number): ActorDef =>
  vehicle(id, 'cousinRoad', 'meridian', {
    label: 'the cousins',
    marker: 'target',
    group: 'tail',
    driver: 'random',
    engineOn: true,
    offset: [0, ahead],
    frailty: 0.5,
    colour,
  });
const tails = [tail('tail1', 0, 0x8a8f96), tail('tail2', -14, 0x6d727a)];

const nico = (at: string, offset: readonly [number, number]): ActorDef =>
  person('nico', at, 'nico', { label: 'Nico', marker: 'friend', offset, safe: true });

// ---- shared bits -------------------------------------------------------------------------------------

const RED_CAR = 'ride';
/** Marks behind the open trunk of Brack's car, in the car's frame. */
const CASS_TRUNK = [0.55, -3.6] as const;
const DEZ_TRUNK = [-0.6, -3.75] as const;
const NICO_OUT = [1.75, -2.9] as const;

const loseHeat: ActionDef = help(
  'The badges are your heat: the police want you. Stay out of sight until they stop looking.',
  9,
);

/** Fresh Off the Ferry. */
export const M01_FRESH_OFF_THE_FERRY: MissionDef = {
  id: 'fresh-off-the-ferry',
  title: 'Fresh Off the Ferry',
  order: 1,
  giver: 'dez',
  district: 'meridian',
  start: 'ferryLanding',
  requires: [],
  reward: 500,
  tagline: 'An old friend is waiting. He says he owns a restaurant.',
  steps: [
    // ---- 1. the quay -------------------------------------------------------------------------------
    {
      kind: 'scene',
      id: 'arrival',
      start: [
        clock(6.75),
        ...spawn(
          scenery('ferry', 'ferryBerth', 'ferry', { facing: 2.35, speed: 3.2 }),
          dezAt('quayDez'),
          dezCar,
        ),
        mark('player', 'quay', [0, 0], 'ferry'),
      ],
      shots: [
        shot(
          frame('quay', [9, 1.7, -3.2], [-14, 2.6, 9], { fov: 46, push: 2.2 }),
          [
            [
              'cass',
              'Twelve hours on that ferry. One window, two chickens, and coffee that tastes like diesel.',
            ],
          ],
          { fade: 'in', seconds: 6, do: [sound('foghorn', 'ferry')] },
        ),
        shot(closeUp('player', 'ferry', { side: -1, distance: 1.5 }), [
          ['dez', "You're here! Look down the quay. Green jacket. Best-looking man in Harbor City."],
          ['cass', "So I'm looking for a green jacket."],
        ]),
        shot(
          frame('quay', [2.2, 1.9, -1.2], [-30, 1, -2], { fov: 34 }),
          [['dez', "Three years, and that's what I get. Come here!"]],
          { do: [face('player', 'dez')] },
        ),
      ],
    },
    {
      kind: 'goTo',
      id: 'meet',
      text: 'Walk along the quay to Dez',
      place: 'quayDez',
      radius: 3.2,
      mode: 'foot',
      start: [help('Walk with {move} and look around with the mouse. Hold {sprint} to run.', 9)],
      checkpoint: { player: { place: 'quay' }, spawn: [dezAt('quayDez'), dezCar] },
    },
    {
      kind: 'scene',
      id: 'reunion',
      // Dez looks east here: the sunrise is on his face, and on the ferry behind them.
      start: [mark('player', 'quayDez', [-1.35, 0.1], 'dez'), face('dez', 'player')],
      shots: [
        shot(twoShot('player', 'dez', { distance: 3, push: 0.5 }), [
          ['dez', "There! Three years, and you still walk like you're dodging a landlord."],
          ['cass', 'I am dodging a landlord. You wrote me that you own a restaurant.'],
        ]),
        shot(overShoulder('dez', 'player'), [
          ['dez', "I wrote that I'm in restaurants. I'm in them all the time."],
        ]),
        shot(overShoulder('player', 'dez', { side: -1 }), [['cass', 'And the apartment with the sea view?']]),
        shot(closeUp('dez', 'player'), [['dez', 'If you stand on the sink.']]),
        shot(closeUp('player', 'dez'), [['cass', 'What kind of trouble are you in, Dez?']]),
        shot(overShoulder('dez', 'player', { push: 0.25 }), [
          ['dez', 'Coffee first. Then the truth. You drive.'],
          ['cass', 'Why do I drive?'],
          ['dez', "Because I'll be busy not telling you."],
        ]),
      ],
    },
    // ---- 2. the drive ------------------------------------------------------------------------------
    {
      kind: 'enter',
      id: 'getIn',
      text: "Get in Dez's car",
      vehicle: 'brisa',
      start: [help('Walk up to a car and press {interact} to get in.', 9)],
      done: [board('dez')],
      checkpoint: {
        player: { place: 'quayDez' },
        spawn: [dezAt('quayDez', [-1.6, 0.4]), dezCar],
      },
    },
    { kind: 'until', id: 'dezIn', text: 'Wait for Dez to get in', when: aboard('dez') },
    {
      kind: 'deliver',
      id: 'coffeeRun',
      text: 'Drive along the sea to the coffee cart',
      vehicle: 'brisa',
      place: 'coffeeKerb',
      radius: 7,
      noHeat: true,
      heatText: 'Lose the heat before you stop for coffee',
      start: [
        ...spawn(cart, vendor, brackCar('brackKerb')),
        help(
          '{throttle} is the gas, {brake} brakes and reverses. Follow the line on the map, and stop inside the marker.',
          10,
        ),
        say(
          ['dez', 'Easy on the clutch. And the brakes. And the left door.'],
          ['cass', "What's left?"],
          ['dez', 'The horn. The horn is perfect.'],
          ['cass', 'So what do you do here? Really.'],
          ['dez', "I drive people. I carry things. I owe a little. It's a very open market."],
          ['cass', 'How little is a little?'],
          ['dez', 'Look! The sea. Beautiful, this time of day.'],
        ),
      ],
      triggers: [
        { when: heatAtLeast(1), do: [loseHeat] },
        {
          when: nearPlace('player', 'coffeeCart', 75),
          do: [
            say(['dez', 'There she is. Best coffee on the coast. Park anywhere. Not next to the red one.']),
          ],
        },
      ],
    },
    // ---- 3. Mr. Brack ------------------------------------------------------------------------------
    {
      kind: 'scene',
      id: 'brack',
      start: [
        ...spawn(
          brack,
          person('lyle', 'coffeeCart', 'lyle', { offset: [8.3, -2.2], facing: Math.PI / 2, safe: true }),
          person('ned', 'coffeeCart', 'ned', { offset: [8.4, -0.3], facing: Math.PI / 2, safe: true }),
        ),
        alight('dez'),
        mark('player', 'coffeeCart', [-0.55, -0.1], 'vendor'),
        mark('dez', 'coffeeCart', [0.5, -0.25], 'vendor'),
        face('vendor', 'player'),
      ],
      shots: [
        shot(frame('coffeeCart', [-3.6, 1.6, -3.4], [0.4, 1.25, 1.2], { fov: 42, push: 0.6 }), [
          ['vendor', 'Morning. Two?'],
          ['cass', "Please. I've been drinking diesel."],
        ]),
        shot(frame('coffeeCart', [-1.7, 1.45, -1.3], [5, 1.35, -1.2], { fov: 34 }), [['brack', 'Desmond.']], {
          seconds: 2.6,
          do: [
            walk('brack', 'coffeeCart', { offset: [2.05, -0.75], speed: 1.9, toward: 'dez' }),
            walk('lyle', 'coffeeCart', { offset: LYLE, speed: 1.9, toward: 'player' }),
            walk('ned', 'coffeeCart', { offset: NED, speed: 1.9, toward: 'player' }),
            face('dez', 'brack'),
            face('player', 'brack'),
          ],
        }),
        shot(closeUp('dez', 'brack', { side: -1 }), [['dez', 'Oh no.']], { seconds: 1.6 }),
        shot(overShoulder('brack', 'dez'), [['brack', 'You said Tuesday.']]),
        shot(overShoulder('dez', 'brack', { side: -1 }), [['dez', 'It is Tuesday!']]),
        shot(closeUp('brack', 'dez', { push: 0.2 }), [['brack', 'You said it four Tuesdays ago.']]),
        shot(
          twoShot('player', 'dez', { side: -1, distance: 2.4 }),
          [
            ['cass', "Who's this?"],
            ['dez', "That's Mister Brack. He lends money. He's very polite about it."],
          ],
          { do: [face('player', 'dez'), face('dez', 'player')] },
        ),
        shot(
          closeUp('brack', 'dez', { side: -1, push: 0.3 }),
          [
            [
              'brack',
              "Eleven thousand dollars, Desmond. I've been patient. I've been charming. Today I brought my cousins.",
            ],
          ],
          { do: [face('player', 'brack'), face('dez', 'brack')] },
        ),
        shot(twoShot('lyle', 'ned', { side: 1, distance: 2.3, rise: -0.5 }), [
          ['ned', "He's been really charming."],
        ]),
        shot(closeUp('player', 'dez', { side: -1 }), [['cass', 'You said coffee first, then the truth.']], {
          do: [face('player', 'dez'), face('dez', 'player')],
        }),
        shot(closeUp('dez', 'player'), [['dez', 'This is the truth. We missed the coffee.']]),
        shot(
          frame('coffeeCart', [-2.4, 1.1, -3.1], [2.6, 1.4, -0.6], { fov: 44 }),
          [['brack', 'Lyle. Ned. Not the face. He needs it to apologise.']],
          { do: [face('player', 'lyle'), face('dez', 'brack')] },
        ),
      ],
      done: [
        remove('lyle'),
        remove('ned'),
        remove('brack'),
        mark('dez', 'coffeeCart', [-2.6, 1.2], 'player'),
      ],
    },
    {
      kind: 'kill',
      id: 'cousins',
      text: "Fight off Brack's cousins",
      targets: ['cousins'],
      quiet: true,
      start: [
        ...spawn(brackAside, ...cousins),
        help('Click to punch, and keep clicking to chain blows. Step back with {move} when they swing.', 10),
        say(
          ['dez', "I'd help! But I've got a thing with my hands. I'm fond of them."],
          ['dez', 'The big one is slow! The small one is angry!'],
        ),
      ],
      triggers: [
        {
          when: { kind: 'any', of: [cleared('lyleFoe'), cleared('nedFoe')] },
          do: [say(['dez', 'Who taught you that?'], ['cass', 'Landlords.'])],
        },
      ],
      checkpoint: {
        player: { place: 'coffeeCart' },
        spawn: [cart, vendor, brackCar('brackKerb'), dezAt('coffeeCart', [-2.6, 1.2])],
      },
    },
    // ---- 4. his car --------------------------------------------------------------------------------
    {
      kind: 'enter',
      id: 'takeCar',
      text: "Take Brack's car",
      vehicle: RED_CAR,
      quiet: true,
      start: [
        say(
          ['vendor', 'So... no coffee?'],
          ['dez', 'More cousins! Up the road! Take his car!'],
          ['cass', 'His car?'],
          ['dez', 'Do you want to take mine?'],
        ),
      ],
      done: [board('dez', RED_CAR), say(['brack', 'That is my car. That is my car!'])],
      checkpoint: {
        player: { place: 'coffeeCart' },
        spawn: [cart, vendor, brackCar('brackKerb'), brackAside, dezAt('coffeeCart', [1.5, -1.2])],
      },
    },
    {
      kind: 'goTo',
      id: 'bridge',
      text: 'Get across the Copperline Bridge',
      place: 'gantryEnd',
      radius: 24,
      mode: 'vehicle',
      vehicle: RED_CAR,
      // The police stay out of a first chase and the breather after it; the drive to Marla is by the rules.
      quiet: true,
      start: [
        ...spawn(...tails),
        pursue(27, 'tail'),
        help(
          'Outrun them, or ram them off the road. {handbrake} is the handbrake: tap it for sharp corners.',
          9,
        ),
        say(
          ['dez', 'Two of them! Grey cars! They are also cousins!'],
          ['cass', 'How many cousins does he have?'],
          ['dez', "It's a very close family."],
        ),
      ],
      triggers: [
        {
          when: all(after(17), { kind: 'dialogueDone' }),
          do: [sound('trunkThump'), say(['cass', 'What was that?'], ['dez', 'Suspension.'])],
        },
        {
          when: all(after(27), { kind: 'dialogueDone' }),
          do: [
            say(
              ['brack', 'Good morning. You are driving my car.'],
              ['cass', "It's a nice car."],
              ['brack', "Thank you. Keep it. Just don't open the trunk."],
              ['cass', 'Why would I open the trunk?'],
              ['brack', 'Exactly.'],
            ),
          ],
        },
        { when: cleared('tail'), do: [bonus(200, 'Family reunion cancelled: +$200')] },
      ],
      done: [stop('tail1'), stop('tail2')],
      checkpoint: {
        player: { place: 'brackKerb', vehicle: RED_CAR },
        spawn: [cart, brackCar('brackKerb', true), dezAt('brackKerb', [-1.9, 1])],
        actions: [board('dez', RED_CAR)],
      },
    },
    // ---- 5. the trunk ------------------------------------------------------------------------------
    {
      kind: 'deliver',
      id: 'pullOver',
      text: 'Pull over somewhere quiet by the water',
      vehicle: RED_CAR,
      place: 'quietQuay',
      radius: 8,
      quiet: true,
      noHeat: true,
      heatText: 'Lose the heat first. That trunk is not a police matter',
      start: [
        say(
          ['dez', 'They stopped! They always stop at the bridge. Nobody works this side without asking.'],
          ['cass', 'Asking who?'],
          ['dez', "The lady we're going to see."],
          ['nico', 'Hello? Could somebody mind the corners?', 'stranger'],
          ['cass', 'Who said that?'],
          ['dez', 'Radio.'],
          ['cass', 'The radio is off.'],
          ['cass', "I'm pulling over."],
        ),
      ],
      triggers: [
        { when: heatAtLeast(1), do: [loseHeat] },
        { when: after(8), do: [sound('trunkThump')] },
      ],
      checkpoint: {
        player: { place: 'gantryEnd', vehicle: RED_CAR },
        spawn: [brackCar('gantryEnd', true), dezAt('gantryEnd', [1.9, 0.6])],
        actions: [board('dez', RED_CAR)],
      },
    },
    {
      kind: 'goTo',
      id: 'openTrunk',
      text: 'Get out and open the trunk',
      actor: RED_CAR,
      radius: 3.6,
      mode: 'foot',
      use: 'Open the trunk',
      quiet: true,
      start: [
        help(
          'Press {interact} to get out of the car, then press it again beside the car to open the trunk.',
          10,
        ),
        sound('trunkThump'),
        say(['nico', 'I can hear you thinking out there.', 'stranger']),
      ],
      done: [sound('trunkOpen', RED_CAR)],
    },
    {
      kind: 'scene',
      id: 'trunk',
      start: [
        alight('dez'),
        // However the player parked: the car stands along the water, with room behind it.
        mark(RED_CAR, 'quietQuay', [0, 0]),
        mark('player', RED_CAR, CASS_TRUNK, RED_CAR),
        mark('dez', RED_CAR, DEZ_TRUNK, RED_CAR),
      ],
      shots: [
        shot(
          frame(RED_CAR, [0, 0.35, -2.75], [-0.02, 1.5, -3.7], { fov: 74 }),
          [
            ['cass', "There's a man in here."],
            ['nico', 'Oh, thank goodness. Are you the police?'],
            ['cass', 'No.'],
            ['nico', 'Oh, thank goodness.'],
          ],
          { mask: 'trunk' },
        ),
        shot(
          overShoulder('nico', 'player', { side: -1 }),
          [
            ['nico', "Nico Pell. I'm a bookkeeper. I've been in there since Sunday."],
            ['cass', 'What did you do?'],
            ['nico', "I saw Mister Brack's books. Then I corrected them."],
          ],
          {
            do: [
              ...spawn(nico('quietQuay', [0, 0])),
              mark('nico', RED_CAR, NICO_OUT, 'player'),
              face('player', 'nico'),
              face('dez', 'nico'),
            ],
          },
        ),
        shot(
          overShoulder('dez', 'player'),
          [
            ['cass', 'Dez. You knew he was in there.'],
            ['dez', 'He works for Marla Voss. She wants him back. I bring her the car, and my debt is gone.'],
          ],
          { do: [face('player', 'dez'), face('dez', 'player')] },
        ),
        shot(closeUp('player', 'dez', { side: -1, push: 0.25 }), [
          ['cass', 'So you needed somebody who could drive.'],
        ]),
        shot(closeUp('dez', 'player', { side: -1 }), [['dez', 'I needed my best friend! ...Who can drive.']]),
        shot(overShoulder('player', 'dez', { side: -1 }), [['cass', 'You said there was coffee.']]),
        shot(closeUp('dez', 'player'), [['dez', 'There was coffee! I really was going to buy the coffee.']]),
        shot(closeUp('nico', 'player'), [['nico', 'There was coffee?']], { do: [face('nico', 'dez')] }),
        shot(
          frame(RED_CAR, [3.4, 1.65, -2], [-3, 1.1, -10], { fov: 46 }),
          [
            ['brack', 'Desmond!'],
            ['cass', 'You took a cab?'],
            ['brack', 'You took my car!'],
          ],
          {
            do: [
              ...spawn(person('boss', 'quietQuay', 'brack', { safe: true })),
              mark('boss', RED_CAR, [-0.8, -9.5], 'player'),
              walk('boss', RED_CAR, { offset: [-0.2, -6.4], toward: 'player' }),
              sound('carDoor', 'boss'),
              face('player', 'boss'),
              face('dez', 'boss'),
              face('nico', 'boss'),
            ],
          },
        ),
        shot(closeUp('boss', 'player', { push: 0.3 }), [
          ['brack', 'Eleven thousand dollars I could forgive. But that man can add up.'],
          ['brack', 'So I came alone. That should tell you how upset I am.'],
        ]),
        shot(
          twoShot('player', 'nico', { side: -1, distance: 2.2 }),
          [['nico', 'Excuse me. I was lying on this the whole way.']],
          { do: [face('player', 'nico'), face('nico', 'player')] },
        ),
      ],
      done: [
        remove('boss'),
        mark('dez', RED_CAR, [2.6, 0.8], 'player'),
        mark('nico', RED_CAR, [2.7, -0.6], 'player'),
      ],
    },
    {
      kind: 'kill',
      id: 'boss',
      text: 'Take down Mr. Brack',
      targets: ['brackFoe'],
      quiet: true,
      start: [
        ...spawn(
          enemy('brackFoe', 'quietQuay', 'lender', {
            character: 'brack',
            offset: [0, -8.5],
            yieldAt: 0.15,
          }),
        ),
        give('bat', 0),
        help(
          'Nico hands you a bat. Click to swing it: slow, but it hurts. {slot1} switches back to fists.',
          9,
        ),
      ],
      triggers: [
        {
          when: { kind: 'health', actor: 'brackFoe', below: 0.7 },
          do: [say(['brack', 'This is a very good suit!'])],
        },
        {
          when: { kind: 'health', actor: 'brackFoe', below: 0.4 },
          do: [say(['brack', 'We can talk about the interest!'])],
        },
      ],
      checkpoint: {
        player: { place: 'quietSide' },
        spawn: [brackCar('quietQuay'), dezAt('quietQuay', [2.6, 0.8]), nico('quietQuay', [2.7, -0.6])],
      },
    },
    // ---- 6. what to do with him ----------------------------------------------------------------------
    {
      kind: 'choice',
      id: 'verdict',
      question: 'Brack is beaten. What happens to him?',
      camera: closeUp('brackFoe', 'player', { distance: 2.3, rise: 0.2, push: 0.3 }),
      start: [say(['brack', 'All right. All right! Everyone has a price. Name yours.'])],
      options: [
        {
          id: 'walk',
          label: 'Let him walk',
          detail: 'He pays for his freedom: $300 now, and Dez owes him nothing.',
        },
        {
          id: 'trunk',
          label: 'Put him in the trunk',
          detail: 'Marla would pay $500 to have a word with him.',
        },
      ],
      checkpoint: {
        player: { place: 'quietSide' },
        spawn: [
          brackCar('quietQuay'),
          dezAt('quietQuay', [2.6, 0.8]),
          nico('quietQuay', [2.7, -0.6]),
          enemy('brackFoe', 'quietQuay', 'lender', { character: 'brack', offset: [0, -7], yieldAt: 0.99 }),
        ],
      },
    },
    {
      kind: 'scene',
      id: 'aftermath',
      // The fighter gives way to the man: he gets up where he went down.
      start: [
        ...spawn(person('beaten', 'quietQuay', 'brack', { offset: [0, -7], safe: true })),
        mark('beaten', 'brackFoe', [0, 0], 'player'),
        remove('brackFoe'),
        mark('player', 'beaten', [0, 1.7], 'beaten'),
        face('dez', 'beaten'),
        face('nico', 'beaten'),
      ],
      shots: [
        shot(
          overShoulder('beaten', 'player', { side: -1 }),
          [['cass', "Walk. And Dez's eleven thousand is paid. All of it."]],
          { when: chose('verdict', 'walk') },
        ),
        shot(
          closeUp('beaten', 'player', { side: -1 }),
          [['brack', 'Paid. Fine. Keep the car. It smells of accountant.']],
          { when: chose('verdict', 'walk'), do: [bonus(300, 'Brack buys his freedom: +$300')] },
        ),
        shot(twoShot('beaten', 'player', { distance: 4.2 }), [['nico', 'I heard that.']], {
          when: chose('verdict', 'walk'),
          do: [walk('beaten', 'quietQuay', { offset: [0, -40], speed: 1.7 })],
        }),
        shot(
          overShoulder('beaten', 'player', { side: -1 }),
          [['cass', 'You can ride with us. There is a space free.']],
          {
            when: chose('verdict', 'trunk'),
          },
        ),
        shot(closeUp('nico', 'beaten'), [['nico', "Mind the jack. It's on the left."]], {
          when: chose('verdict', 'trunk'),
        }),
        shot(
          closeUp('nico', 'beaten'),
          [
            ['brack', 'There is no room in here!', 'muffled'],
            ['nico', 'There is if you lie on your side.'],
          ],
          { when: chose('verdict', 'trunk'), fade: 'black', do: [sound('trunkShut', RED_CAR)] },
        ),
      ],
      done: [remove('beaten')],
    },
    // ---- 7. Marla ------------------------------------------------------------------------------------
    {
      kind: 'enter',
      id: 'backIn',
      text: "Get back in Brack's car",
      vehicle: RED_CAR,
      done: [board('dez', RED_CAR), board('nico', RED_CAR)],
      checkpoint: {
        player: { place: 'quietSide' },
        spawn: [brackCar('quietQuay'), dezAt('quietQuay', [2.4, 0.8]), nico('quietQuay', [2.4, -0.8])],
      },
    },
    {
      kind: 'until',
      id: 'allIn',
      text: 'Wait for Dez and Nico',
      when: all(aboard('dez'), aboard('nico')),
    },
    {
      kind: 'deliver',
      id: 'toMarla',
      text: "Drive to Marla's yard",
      vehicle: RED_CAR,
      place: 'marlaYard',
      radius: 8,
      noHeat: true,
      heatText: "Lose the heat before you go near Marla's yard",
      start: [
        ...spawn(person('marla', 'marlaSpot', 'marla', { label: 'Marla', marker: 'friend', safe: true })),
        say(
          ['nico', 'A window. I had forgotten about windows.'],
          ['cass', 'Why did you write to me, Dez? Really.'],
          ['dez', "I'll tell you at the yard. I'm working up to it."],
        ),
      ],
      triggers: [
        { when: heatAtLeast(1), do: [loseHeat] },
        {
          when: all(chose('verdict', 'trunk'), after(12), { kind: 'dialogueDone' }),
          do: [
            sound('trunkThump'),
            say(
              ['brack', 'Desmond! I want you to know that I am very disappointed!', 'muffled'],
              ['dez', 'See? Polite.'],
            ),
          ],
        },
        {
          when: all(chose('verdict', 'walk'), after(12), { kind: 'dialogueDone' }),
          do: [
            say(
              ['nico', 'You let him go. People will hear about that.'],
              ['cass', 'Is that good or bad?'],
              ['nico', 'I only do numbers.'],
            ),
          ],
        },
      ],
    },
    {
      kind: 'scene',
      id: 'marla',
      start: [
        alight('dez'),
        alight('nico'),
        mark(RED_CAR, 'marlaYard', [0, 0]),
        mark('player', 'marlaSpot', [0, 1.75], 'marla'),
        mark('dez', 'marlaSpot', [1.25, 1.6], 'marla'),
        mark('nico', 'marlaSpot', [-1.2, 1.2], 'marla'),
        face('marla', 'player'),
      ],
      shots: [
        shot(frame('marlaSpot', [2.6, 1.75, 3.9], [-0.3, 1.35, 0.6], { fov: 42, push: 0.5 }), [
          ['marla', "One car. One bookkeeper. And one person I don't know."],
        ]),
        shot(closeUp('nico', 'marla'), [['nico', "I've been luggage, Miss Voss."]]),
        shot(
          overShoulder('marla', 'player'),
          [
            ['marla', 'And why is the trunk still knocking?'],
            ['cass', "That's Brack. He wanted to talk to you."],
            ['marla', "Did he? Then that's five hundred extra, for delivery."],
          ],
          {
            when: chose('verdict', 'trunk'),
            do: [sound('trunkThump', RED_CAR), bonus(500, 'Special delivery: +$500')],
          },
        ),
        shot(
          overShoulder('marla', 'player'),
          [
            ['marla', 'And Brack?'],
            ['cass', 'He walked. He paid for it.'],
            ['marla', 'Good. A frightened man talks. Let him tell people.'],
          ],
          { when: chose('verdict', 'walk') },
        ),
        shot(closeUp('marla', 'dez', { side: -1 }), [['marla', "Desmond. We're even."]], {
          do: [face('marla', 'dez')],
        }),
        shot(overShoulder('dez', 'player'), [['dez', "So. There's a ferry at noon. I've got a ticket."]], {
          do: [face('dez', 'player'), face('player', 'dez'), face('marla', 'player')],
        }),
        shot(closeUp('player', 'dez', { push: 0.25 }), [['cass', 'You brought me here so you could leave.']]),
        shot(
          closeUp('dez', 'player', { side: -1, push: 0.25 }),
          [['dez', "I brought you here because you're the only one who'd come."]],
          { seconds: 4.4 },
        ),
        shot(overShoulder('dez', 'player', { side: -1 }), [
          ['dez', "The apartment's yours. Rent's paid until Thursday. Don't stand on the sink."],
        ]),
        shot(
          frame('marlaSpot', [-1.4, 1.6, -1.2], [1.2, 1.2, 4], { fov: 44 }),
          [['marla', 'He is right about one thing. You can drive. I have work for someone who can drive.']],
          {
            seconds: 4,
            do: [
              walk('dez', 'marlaSpot', { offset: [12, 2.2], speed: 1.5 }),
              face('marla', 'player'),
              face('nico', 'marla'),
            ],
          },
        ),
        shot(overShoulder('player', 'marla', { side: -1 }), [['cass', 'Is there coffee?']], {
          do: [face('player', 'marla')],
        }),
        shot(twoShot('marla', 'player', { side: 1, distance: 2.6 }), [
          ['marla', "There's coffee."],
          ['cass', 'This is terrible.'],
        ]),
        shot(closeUp('marla', 'player', { push: 0.3 }), [['marla', 'We get it from the ferry.']], {
          seconds: 3.2,
        }),
      ],
      done: [
        help(
          'Dez left you his apartment in Meridian: the house on the map. Save your game and park your cars there.',
          12,
        ),
      ],
    },
  ],
};
