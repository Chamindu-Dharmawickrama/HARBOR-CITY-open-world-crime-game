import type { EventBus, GameEvents } from '../core/events';
import type { Scheduler } from '../ecs/scheduler';
import { CommandError, type CommandRegistry } from './command-registry';

/** What the `fault` command needs of the engine. */
export interface FaultTargets {
  readonly scheduler: Scheduler;
  readonly bus: EventBus<GameEvents>;
  /** Runs `hook` with every frame, outside any system: a fault there ends the game. */
  readonly onFrame: (hook: () => void) => void;
}

/** `fault`: breaks something on purpose, to see that the rest of the game goes on. */
export function registerFaultCommand(commands: CommandRegistry, targets: FaultTargets): void {
  const { scheduler, bus, onFrame } = targets;
  let pending = 0;
  let added = false;
  const breakSystem = (times: number): void => {
    pending = times;
    if (added) return;
    added = true;
    scheduler.addFixed({
      name: 'faultTest',
      phase: 'late',
      fixedUpdate: () => {
        if (pending <= 0) return;
        pending--;
        throw new Error('fault test: system');
      },
    });
  };
  commands.register({
    name: 'fault',
    usage: 'fault <once|always|event|fatal>',
    help: 'Break something on purpose: a system once or for good, an event handler, or the game itself',
    run: (args) => {
      switch (args[0]) {
        case 'once':
          breakSystem(1);
          return 'A system fails in the next step.';
        case 'always':
          breakSystem(Infinity);
          return 'A system fails in every step from now on.';
        case 'event': {
          const off = bus.on('game:timeScaleChanged', () => {
            off();
            throw new Error('fault test: event handler');
          });
          bus.emit('game:timeScaleChanged', { timeScale: 1 });
          return 'An event handler fails at the end of this step.';
        }
        case 'fatal':
          onFrame(() => {
            throw new Error('fault test: fatal');
          });
          return 'The game ends with the next frame.';
        default:
          throw new CommandError('Use: fault <once|always|event|fatal>');
      }
    },
  });
}
