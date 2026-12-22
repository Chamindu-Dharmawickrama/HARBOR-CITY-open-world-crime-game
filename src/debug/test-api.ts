import type { VirtualInputDevice } from '../core/input/virtual-device';
import type { ColorProbe } from '../rendering/game-renderer';
import type { CommandRegistry, CommandResult } from './command-registry';
import type { ProbeRegistry } from './probe-registry';

/**
 * Automation surface exposed as `window.__HARBOR__` in dev builds and with `?test=1`.
 * Input goes through the virtual device → binding layer, exactly like a player's input.
 */
export interface HarborTestApi {
  readonly version: string;
  ready: boolean;
  bench: { done: boolean; result: unknown };
  /** The benchmark has passed its warm-up and is recording (the bench script profiles from here). */
  benchRecording: boolean;
  tick(): number;
  run(command: string): CommandResult;
  probe(name: string): unknown;
  probes(): string[];
  canvasProbe(): ColorProbe;
  /** Frames drawn so far: on a software renderer the tests draw only some frames. */
  framesDrawn(): number;
  /** Draws the next frame without waiting for its turn. */
  requestDraw(): void;
  /**
   * On a software renderer: draws only requested frames until released. A frame can block the page
   * for seconds there, longer than a spoken line, which plays in real time.
   */
  holdDraws(on: boolean): void;
  readonly input: {
    keyDown(code: string): void;
    keyUp(code: string): void;
    mouseMove(dx: number, dy: number): void;
    mouseButton(button: number, down: boolean): void;
    padAxis(index: number, value: number): void;
    padButton(index: number, value: number): void;
    releaseAll(): void;
  };
}

declare global {
  interface Window {
    __HARBOR__?: HarborTestApi;
  }
}

export interface TestApiDeps {
  version: string;
  tick: () => number;
  commands: CommandRegistry;
  probes: ProbeRegistry;
  virtualInput: VirtualInputDevice;
  canvasProbe: () => ColorProbe;
  framesDrawn: () => number;
  requestDraw: () => void;
  holdDraws: (on: boolean) => void;
}

export function installTestApi(deps: TestApiDeps): HarborTestApi {
  const v = deps.virtualInput;
  const api: HarborTestApi = {
    version: deps.version,
    ready: false,
    bench: { done: false, result: null },
    benchRecording: false,
    tick: deps.tick,
    run: (command) => deps.commands.execute(command),
    probe: (name) => deps.probes.read(name),
    probes: () => deps.probes.names(),
    canvasProbe: deps.canvasProbe,
    framesDrawn: deps.framesDrawn,
    requestDraw: deps.requestDraw,
    holdDraws: deps.holdDraws,
    input: {
      keyDown: (code) => v.keyDown(code),
      keyUp: (code) => v.keyUp(code),
      mouseMove: (dx, dy) => v.mouseMove(dx, dy),
      mouseButton: (button, down) => v.mouseButton(button, down),
      padAxis: (index, value) => v.padAxis(index, value),
      padButton: (index, value) => v.padButton(index, value),
      releaseAll: () => v.releaseAll(),
    },
  };
  window.__HARBOR__ = api;
  return api;
}
