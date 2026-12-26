import { FIXED_STEP_SECONDS } from '../core/loop';
import type { Profiler } from '../core/profiler';

/** Fixed-step phases, run in this order every simulation tick. */
export const FIXED_PHASES = [
  'input',
  'ai',
  'gameplay',
  'prePhysics',
  'physics',
  'postPhysics',
  'late',
] as const;
/** Render-frame phases, run in this order every rendered frame. */
export const RENDER_PHASES = ['interpolate', 'animation', 'camera', 'audio', 'ui', 'render'] as const;

export type FixedPhase = (typeof FIXED_PHASES)[number];
export type RenderPhase = (typeof RENDER_PHASES)[number];

export interface FixedContext {
  /** Fixed step length in seconds. */
  readonly dt: number;
  readonly tick: number;
  /** Simulation time in seconds. */
  readonly time: number;
}

export interface RenderContext {
  /** Interpolation factor between the previous and current simulation state. */
  readonly alpha: number;
  /** Wall-clock duration of this frame in seconds (clamped). */
  readonly frameSeconds: number;
  readonly time: number;
}

/** The moment that a picture shows, in simulated seconds: it lies between the last two steps. */
export function pictureTime(ctx: RenderContext): number {
  return ctx.time - (1 - ctx.alpha) * FIXED_STEP_SECONDS;
}

export interface FixedSystem {
  readonly name: string;
  readonly phase: FixedPhase;
  /** Without it there is no game (physics, the player): a fault in it always ends the loop. */
  readonly critical?: true;
  fixedUpdate(ctx: FixedContext): void;
}

export interface RenderSystem {
  readonly name: string;
  readonly phase: RenderPhase;
  /** Without it there is no game (the picture): a fault in it always ends the loop. */
  readonly critical?: true;
  renderUpdate(ctx: RenderContext): void;
}

/** Told when a system throws. `off`: it has failed too often and does not run any more. */
export type FaultHandler = (system: string, error: unknown, off: boolean) => void;

/** A system that throws in this many runs is switched off… */
const MAX_FAULTS = 5;
/** …unless it has worked for this many runs in between (ten seconds of simulation). */
const FORGIVEN_AFTER = 600;

interface Entry<S> {
  readonly system: S;
  readonly slot: number;
  enabled: boolean;
  faults: number;
  /** Runs without a fault since the last one. */
  clean: number;
}

/**
 * Runs systems by phase in registration order and records each system's time in the profiler.
 * The composition root (game/) decides registration order explicitly.
 *
 * With `onFault` set, a system that throws misses that step and the others go on; one that keeps
 * throwing is switched off. Without it the error is thrown on, which ends the loop.
 */
export class Scheduler {
  private readonly fixed = new Map<FixedPhase, Entry<FixedSystem>[]>(FIXED_PHASES.map((p) => [p, []]));
  private readonly render = new Map<RenderPhase, Entry<RenderSystem>[]>(RENDER_PHASES.map((p) => [p, []]));
  private readonly names = new Set<string>();

  onFault: FaultHandler | null = null;

  constructor(private readonly profiler: Profiler) {}

  addFixed(system: FixedSystem): this {
    this.fixed.get(system.phase)?.push(this.entry(system));
    return this;
  }

  addRender(system: RenderSystem): this {
    this.render.get(system.phase)?.push(this.entry(system));
    return this;
  }

  setEnabled(name: string, enabled: boolean): boolean {
    for (const list of [...this.fixed.values(), ...this.render.values()]) {
      for (const entry of list) {
        if (entry.system.name === name) {
          entry.enabled = enabled;
          return true;
        }
      }
    }
    return false;
  }

  runFixed(ctx: FixedContext): void {
    const now = this.profiler.now;
    for (const phase of FIXED_PHASES) {
      const list = this.fixed.get(phase) as Entry<FixedSystem>[];
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (!entry.enabled) continue;
        const t0 = now();
        try {
          entry.system.fixedUpdate(ctx);
          if (entry.faults > 0 && ++entry.clean >= FORGIVEN_AFTER) entry.faults = 0;
        } catch (error) {
          this.failed(entry, error);
        }
        this.profiler.record(entry.slot, now() - t0);
      }
    }
  }

  runRender(ctx: RenderContext): void {
    const now = this.profiler.now;
    for (const phase of RENDER_PHASES) {
      const list = this.render.get(phase) as Entry<RenderSystem>[];
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (!entry.enabled) continue;
        const t0 = now();
        try {
          entry.system.renderUpdate(ctx);
          if (entry.faults > 0 && ++entry.clean >= FORGIVEN_AFTER) entry.faults = 0;
        } catch (error) {
          this.failed(entry, error);
        }
        this.profiler.record(entry.slot, now() - t0);
      }
    }
  }

  /** System names grouped by phase, in execution order. */
  describe(): { fixed: Record<FixedPhase, string[]>; render: Record<RenderPhase, string[]> } {
    const fixed = {} as Record<FixedPhase, string[]>;
    const render = {} as Record<RenderPhase, string[]>;
    for (const [phase, list] of this.fixed) fixed[phase] = list.map((e) => e.system.name);
    for (const [phase, list] of this.render) render[phase] = list.map((e) => e.system.name);
    return { fixed, render };
  }

  private entry<S extends { readonly name: string }>(system: S): Entry<S> {
    const { name } = system;
    if (this.names.has(name)) throw new Error(`Scheduler: duplicate system name "${name}"`);
    this.names.add(name);
    return { system, slot: this.profiler.slot(name), enabled: true, faults: 0, clean: 0 };
  }

  /** Reports the first fault and the one that switches the system off, not those in between. */
  private failed(entry: Entry<FixedSystem | RenderSystem>, error: unknown): void {
    if (!this.onFault || entry.system.critical) throw error;
    entry.clean = 0;
    entry.faults++;
    if (entry.faults >= MAX_FAULTS) entry.enabled = false;
    if (entry.faults === 1 || !entry.enabled) this.onFault(entry.system.name, error, !entry.enabled);
  }
}
