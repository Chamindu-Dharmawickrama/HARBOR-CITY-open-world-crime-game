import type { EventBus, GameEvents } from '../core/events';
import { Dialogue, type VoiceSeconds } from './dialogue';
import type {
  ActionDef,
  ActorDef,
  ChoiceOptionDef,
  Condition,
  FailRule,
  MissionDef,
  ShotDef,
  StepDef,
} from './mission-def';
import type { ActorStatus, MissionPlayer, MissionWorld } from './mission-world';

export type RunnerState = 'idle' | 'running' | 'failed' | 'passed';

export const RUNNER = {
  /** Vertical tolerance of "near" checks (m). */
  nearHeight: 8,
  /** Coming to a halt: below this speed (m/s). */
  stopSpeed: 2.5,
  /** Default seconds the player may stay too far from an escorted / followed actor. */
  grace: 8,
  /** Warn this far into the allowed distance (fraction of the limit). */
  warnAt: 0.7,
  /** Enemies that ran this far from the player count as gone. */
  fledDistance: 60,
  /** AI racers pass a checkpoint within this many times its radius. */
  racerReach: 1.6,
  /** Seconds a racer may sit out of a vehicle before the race is lost. */
  raceOnFoot: 12,
  /** Giving up a mission up on a roof (within this distance of it) takes the player back down. */
  returnRadius: 60,
  /** A cutscene waits this long at most for its people to appear (s); the screen goes black after `holdBlack`. */
  sceneHold: 6,
  holdBlack: 0.15,
  /** Walking speed of `walk` actions (m/s). */
  walkSpeed: 1.5,
  /** A passenger who climbed out is on their way back within this distance; farther, they were left there (m). */
  waitDistance: 30,
} as const;

/** The cutscene shot on screen. */
export interface CutView {
  /** Null while the scene waits for its people. */
  shot: Pick<ShotDef, 'camera' | 'fade' | 'mask'> | null;
  /** Counts shots started since boot (a new number is a cut). */
  serial: number;
  /** Seconds into the shot and its expected length. */
  time: number;
  length: number;
  /** The screen is black (waiting for the scene to be set up). */
  black: boolean;
}

/** An open choice on the HUD. */
export interface ChoiceView {
  readonly question: string;
  readonly options: readonly [ChoiceOptionDef, ChoiceOptionDef];
}

/** The race shown on the HUD. */
export interface RaceView {
  /** 1-based position, and how many take part (the player included). */
  position: number;
  of: number;
  /** Checkpoints passed and in total (all laps). */
  passed: number;
  total: number;
  lap: number;
  laps: number;
}

/** What the HUD and the markers show for the current objective. */
export interface ObjectiveView {
  text: string;
  /** The waypoint (null: none). */
  target: { x: number; y: number; z: number } | null;
  /** Destination ring in the world (null: none). */
  destination: { x: number; y: number; z: number; radius: number } | null;
  /** A warning line ("Nico is getting away!") and the seconds left before it fails (0: none). */
  warning: string;
  warningTime: number;
  /** Seconds left in a timed or survive step (null: untimed). */
  timer: number | null;
  /** The interact prompt while the player stands where a `use` step wants a key press ('' none). */
  use: string;
  /** The running race (null: no race). */
  race: RaceView | null;
  /** The choice the player has to make (null: none). */
  choice: ChoiceView | null;
}

interface Point {
  x: number;
  y: number;
  z: number;
}

/** A `goTo` that has to be reached in a vehicle (one lying on its roof does not count). */
function byCar(step: Extract<StepDef, { kind: 'goTo' }>): boolean {
  return step.mode === 'vehicle' || step.vehicle !== undefined;
}

function capitalise(text: string): string {
  return text.length > 0 ? text[0].toUpperCase() + text.slice(1) : text;
}

/**
 * Runs one story mission: steps in order, each starting with its actions, completing when its
 * objective is met; mission-wide and per-step fail rules, triggers, time limits, built-in
 * failures (a chased car escapes, an escorted one is wrecked or left behind), dialogue, a
 * checkpoint to retry from and the reward. Pure logic over a `MissionWorld`: the game supplies
 * the real one, tests a scripted one.
 */
export class MissionRunner {
  state: RunnerState = 'idle';
  def: MissionDef | null = null;
  /** Index of the current step (−1 when idle). */
  index = -1;
  /** Seconds in the current step and in the mission (this attempt). */
  stepTime = 0;
  time = 0;
  /** Step index a retry starts from. */
  checkpoint = 0;
  failReason = '';
  /** Retries of the current mission. */
  retries = 0;
  /** Steps completed this attempt (tests / probes). */
  completed = 0;
  /** Finishing position of the last race (0: none yet) and its time (s). */
  raceResult = 0;
  raceTime = 0;
  /** Extra money paid by bonus actions this attempt. */
  bonuses = 0;
  readonly dialogue: Dialogue;
  readonly objective: ObjectiveView = {
    text: '',
    target: null,
    destination: null,
    warning: '',
    warningTime: 0,
    timer: null,
    use: '',
    race: null,
    choice: null,
  };
  /** The cutscene shot (null: the player has the camera). */
  cut: CutView | null = null;
  /** Options taken, by choice step id (kept across retries from a later checkpoint). */
  readonly choices = new Map<string, string>();
  private readonly cutView: CutView = { shot: null, serial: 0, time: 0, length: 0, black: false };
  /** Index of the current shot (−1: the scene waits for its people). */
  private shotIndex = -1;
  /** Actors spawned in this attempt, by id. */
  private readonly spawned = new Map<string, ActorDef>();
  private readonly fired: boolean[] = [];
  private readonly triggerTimers: number[] = [];
  private readonly stepFailTimers: number[] = [];
  private readonly missionFailTimers: number[] = [];
  /** Built-in step timers: escape / too far / too close. */
  private farTimer = 0;
  private closeTimer = 0;
  /** A race: the checkpoint list over all laps, each racer's next index and the finish order. */
  private course: string[] = [];
  private readonly racerNext = new Map<string, number>();
  private playerNext = 0;
  private finishers = 0;
  private readonly raceView: RaceView = { position: 1, of: 1, passed: 0, total: 0, lap: 1, laps: 1 };
  /** Where a `teleport` with `back` took the player, and the way back down. */
  private upPlace: string | null = null;
  private backPlace: string | null = null;
  private readonly target = { x: 0, y: 0, z: 0 };
  private readonly destination = { x: 0, y: 0, z: 0, radius: 0 };
  private player: MissionPlayer | null = null;
  /** A place the mission asked for and the city does not have. */
  private lostPlace: string | null = null;

  /** `voiceSeconds`: length of a line's rendered voice (subtitles stay up until it is heard out). */
  constructor(
    private readonly world: MissionWorld,
    private readonly bus: EventBus<GameEvents>,
    options: { readonly voiceSeconds?: VoiceSeconds } = {},
  ) {
    this.dialogue = new Dialogue(options.voiceSeconds);
    this.dialogue.onLine = (line, seconds) =>
      bus.emit('dialogue:line', {
        speaker: line.speaker,
        text: line.text,
        seconds,
        muffled: line.tone !== undefined,
      });
    this.dialogue.onStop = (line) => bus.emit('dialogue:stopped', { speaker: line.speaker });
  }

  get step(): StepDef | null {
    return this.def && this.index >= 0 ? (this.def.steps[this.index] ?? null) : null;
  }

  get running(): boolean {
    return this.state === 'running';
  }

  /** Starts a mission from its first step (the player is at the start marker). */
  start(def: MissionDef): void {
    // A mission still on stage (running, or failed and not yet retried) leaves first.
    if (this.state === 'running' || this.state === 'failed') this.world.clear();
    this.def = def;
    this.state = 'running';
    this.failReason = '';
    this.checkpoint = 0;
    this.retries = 0;
    this.completed = 0;
    this.time = 0;
    this.raceResult = 0;
    this.raceTime = 0;
    this.bonuses = 0;
    this.upPlace = null;
    this.backPlace = null;
    this.choices.clear();
    this.spawned.clear();
    this.dialogue.clear();
    this.lostPlace = null;
    this.missionFailTimers.length = 0;
    for (let i = 0; i < (def.fail?.length ?? 0); i++) this.missionFailTimers.push(0);
    this.bus.emit('mission:started', { mission: def.id, title: def.title, job: def.job !== undefined });
    this.enter(0, false);
  }

  /** One fixed step. */
  tick(dt: number): void {
    this.dialogue.step(dt);
    const def = this.def;
    const step = this.step;
    if (this.state !== 'running' || !def || !step || this.isLost()) return;
    this.stepTime += dt;
    this.time += dt;
    const player = this.world.player();
    this.player = player;
    if (this.cut) this.cut.time += dt;
    // Fail rules first: a failure in the same tick as a completion wins. (Nothing fails in a cutscene.)
    if (step.kind !== 'scene' && this.checkRules(def.fail, this.missionFailTimers, dt)) return;
    if (this.checkRules(step.fail, this.stepFailTimers, dt)) return;
    if (step.time !== undefined && this.stepTime > step.time) {
      this.fail(step.timeoutText ?? 'Out of time.');
      return;
    }
    if (this.builtInFailure(step, player, dt)) return;
    const triggers = step.triggers ?? [];
    for (let i = 0; i < triggers.length; i++) {
      if (this.fired[i]) continue;
      const t = triggers[i];
      if (!this.holds(t.when)) {
        this.triggerTimers[i] = 0;
        continue;
      }
      this.triggerTimers[i] += dt;
      if (this.triggerTimers[i] < (t.for ?? 0)) continue;
      if (this.isLost()) return;
      this.fired[i] = true;
      this.run(t.do);
      if (this.state !== 'running') return;
    }
    const done = this.complete(step, player);
    if (this.isLost()) return;
    if (done) {
      this.finishStep(step);
      return;
    }
    this.describe(step, player);
  }

  /** Fails the running mission (the player died or was arrested, a rule broke). */
  fail(reason: string): void {
    if (this.state !== 'running' || !this.def) return;
    this.state = 'failed';
    this.failReason = reason;
    this.endCut();
    this.dialogue.clear();
    this.clearObjective();
    this.world.halt();
    this.bus.emit('mission:failed', { mission: this.def.id, reason, job: this.def.job !== undefined });
  }

  /** Restarts a failed mission from its last checkpoint. */
  retry(): boolean {
    const def = this.def;
    if (this.state !== 'failed' || !def) return false;
    this.world.clear();
    this.world.clearHeat();
    this.spawned.clear();
    this.dialogue.clear();
    this.state = 'running';
    this.failReason = '';
    this.retries++;
    this.lostPlace = null;
    this.missionFailTimers.fill(0);
    const at = this.checkpoint;
    // Choices made before the checkpoint stand; later ones are open again.
    def.steps.forEach((s, i) => {
      if (i >= at) this.choices.delete(s.id);
    });
    const step = def.steps[at];
    const cp = step?.checkpoint;
    if (cp) {
      for (const actor of cp.spawn ?? []) this.spawn(actor);
      this.run(cp.actions ?? []);
      this.world.placePlayer(this.place(cp.player.place), cp.player.vehicle ?? null);
    } else this.world.placePlayer(this.place(def.start), null);
    this.bus.emit('mission:retried', { mission: def.id, step: step?.id ?? '' });
    this.enter(at, true);
    return true;
  }

  /** Gives up on a failed mission: its actors stay in the world as ordinary things. */
  abandon(): void {
    if (this.state !== 'failed' || !this.def) return;
    const id = this.def.id;
    this.takeDown();
    this.world.release();
    this.reset();
    this.bus.emit('mission:abandoned', { mission: id });
  }

  /** Debug: completes the current step as if its objective were met. */
  skip(): boolean {
    const step = this.step;
    if (this.state !== 'running' || !step) return false;
    if (step.kind === 'scene') this.runRemainingShots(step);
    if (step.kind === 'choice' && !this.choices.has(step.id)) this.choose(step, 0);
    if (this.state === 'running') this.finishStep(step);
    return true;
  }

  /** A cutscene is on screen and past its set-up: the player may skip it. */
  get canSkipScene(): boolean {
    return this.state === 'running' && this.step?.kind === 'scene' && this.shotIndex >= 0;
  }

  /** The player skips the cutscene: its remaining actions run at once and the story goes on. */
  skipScene(): boolean {
    const step = this.step;
    if (!this.canSkipScene || step?.kind !== 'scene') return false;
    this.runRemainingShots(step);
    return true;
  }

  /** What happens now is part of the story: nobody calls the police about it. */
  get quiet(): boolean {
    const step = this.step;
    return (
      this.state === 'running' &&
      step !== null &&
      (step.quiet === true || step.kind === 'scene' || step.kind === 'choice')
    );
  }

  /** Debug: passes the running mission now. */
  forcePass(): boolean {
    if (this.state !== 'running') return false;
    this.pass();
    return true;
  }

  /** After a pass (or to drop everything): back to idle. */
  reset(): void {
    this.endCut();
    this.state = 'idle';
    this.def = null;
    this.index = -1;
    this.stepTime = 0;
    this.failReason = '';
    this.spawned.clear();
    this.dialogue.clear();
    this.clearObjective();
  }

  /**
   * The player is still up where a `teleport` with `back` took them (a roof): put them at the way
   * down. Nothing happens when they are elsewhere (respawned at a hospital, already down).
   */
  takeDown(): void {
    const up = this.upPlace ? this.world.place(this.upPlace) : undefined;
    const back = this.backPlace ? this.world.place(this.backPlace) : undefined;
    this.upPlace = null;
    this.backPlace = null;
    if (!up || !back) return;
    const p = this.world.player();
    if (!p.alive || Math.hypot(p.x - up.x, p.z - up.z) > RUNNER.returnRadius || p.y < up.y - 6) return;
    this.world.teleport(back);
  }

  /** Actor ids spawned in this attempt. */
  actorIds(): string[] {
    return [...this.spawned.keys()];
  }

  actorDef(id: string): ActorDef | undefined {
    return this.spawned.get(id);
  }

  // ---- steps -------------------------------------------------------------------------------------

  private enter(index: number, retried: boolean): void {
    const def = this.def;
    if (!def) return;
    this.index = index;
    this.stepTime = 0;
    this.farTimer = 0;
    this.closeTimer = 0;
    const step = def.steps[index];
    const cinematic = step.kind === 'scene' || step.kind === 'choice';
    if (step.kind === 'scene') this.dialogue.clear();
    if (cinematic) this.beginCut(step);
    else this.endCut();
    const triggers = step.triggers?.length ?? 0;
    this.fired.length = triggers;
    this.fired.fill(false);
    this.triggerTimers.length = triggers;
    this.triggerTimers.fill(0);
    this.stepFailTimers.length = step.fail?.length ?? 0;
    this.stepFailTimers.fill(0);
    if (step.checkpoint && !retried) {
      this.checkpoint = index;
      this.bus.emit('mission:checkpoint', { mission: def.id, step: step.id, job: def.job !== undefined });
    }
    this.run(step.start ?? []);
    if (step.kind === 'race' && this.state === 'running') this.startRace(step);
    this.bus.emit('mission:objective', { mission: def.id, step: step.id, text: step.text ?? '' });
    this.clearObjective();
    if (this.state === 'running') this.describe(step, this.world.player());
  }

  private finishStep(step: StepDef): void {
    this.run(step.done ?? []);
    if (this.state !== 'running' || !this.def) return;
    this.completed++;
    if (this.index + 1 >= this.def.steps.length) this.pass();
    else this.enter(this.index + 1, false);
  }

  private pass(): void {
    const def = this.def;
    if (!def) return;
    this.state = 'passed';
    this.endCut();
    this.clearObjective();
    this.world.pay(def.reward);
    this.world.release();
    this.bus.emit('mission:passed', { mission: def.id, reward: def.reward, job: def.job !== undefined });
  }

  /** Has the objective of `step` been met? */
  private complete(step: StepDef, p: MissionPlayer): boolean {
    switch (step.kind) {
      case 'talk':
        return this.dialogue.idle;
      case 'wait':
        return this.stepTime >= step.seconds;
      case 'scene':
        return this.stepScene(step);
      case 'choice': {
        if (p.chose !== 0 && p.chose !== 1) return false;
        this.choose(step, p.chose);
        return this.state === 'running';
      }
      case 'goTo': {
        const at = step.place !== undefined ? this.place(step.place) : this.actorPoint(step.actor ?? '');
        if (!at || !this.within(p, at, step.radius)) return false;
        const mode = step.mode ?? 'any';
        if ((mode === 'foot' && p.inVehicle) || (mode === 'vehicle' && !p.inVehicle)) return false;
        if (step.vehicle !== undefined && p.vehicle !== step.vehicle) return false;
        if (step.stop && p.speed > RUNNER.stopSpeed) return false;
        if (step.noHeat && this.world.heat() > 0) return false;
        if (p.inVehicle && !this.roadworthy(p, byCar(step))) return false;
        return step.use === undefined || p.used;
      }
      case 'enter':
        return p.inVehicle && (step.any === true || p.vehicle === step.vehicle);
      case 'steal':
        return p.inVehicle;
      case 'exit':
        return !p.inVehicle;
      case 'deliver': {
        if (p.vehicle !== step.vehicle) return false;
        if (!this.within(p, this.place(step.place), step.radius) || p.speed > RUNNER.stopSpeed) return false;
        if (!this.roadworthy(p, true)) return false;
        return !step.noHeat || this.world.heat() === 0;
      }
      case 'kill':
        return step.count !== undefined
          ? this.neutralisedCount(step.targets) >= step.count
          : this.cleared(step.targets);
      case 'chase': {
        const s = this.world.actor(step.vehicle);
        if (!s || (!s.present && !s.gone)) return false;
        return !s.alive || s.health <= step.disableAt || s.driver !== 'npc' || !s.driverAlive;
      }
      case 'escort': {
        const s = this.world.actor(step.vehicle);
        return s !== null && s.present && this.within(s, this.place(step.place), step.radius);
      }
      case 'follow': {
        const s = this.world.actor(step.target);
        return s !== null && s.present && this.within(s, this.place(step.place), step.radius);
      }
      case 'survive':
        return this.stepTime >= step.seconds;
      case 'collect':
        return step.pickups.every((id) => this.world.actor(id)?.collected === true);
      case 'evade':
        return this.world.heat() === 0;
      case 'until':
        return this.holds(step.when);
      case 'race':
        return this.stepRace(step, p);
    }
  }

  /**
   * The drive can be over: everybody who climbed out of the vehicle when it overturned is back in, and
   * (if the car matters: `byCar`) it stands on its wheels.
   */
  private roadworthy(p: MissionPlayer, needed: boolean): boolean {
    return !(needed && p.overturned) && this.world.leftBehind() === '';
  }

  /**
   * An overturned car, or a passenger still outside: what to do about it replaces the objective.
   * `vehicle` is the mission vehicle of the step, if it names one; `needed`: the step wants a car.
   * True if there was something.
   */
  private describeRollover(vehicle: string | undefined, needed: boolean, p: MissionPlayer): boolean {
    const o = this.objective;
    const s = vehicle !== undefined ? this.world.actor(vehicle) : null;
    // In some other car, theirs is what matters: how it lies, not how the player's does.
    const aboard = p.inVehicle && (vehicle === undefined || p.vehicle === vehicle);
    const over = aboard ? p.overturned : s !== null && s.present && s.alive && s.overturned;
    if (needed && over) {
      o.text = `Get ${vehicle !== undefined ? this.label(vehicle) : 'the vehicle'} back onto its wheels`;
      if (s && !aboard) this.setTarget(s);
      return true;
    }
    const id = aboard ? this.world.leftBehind() : '';
    if (id === '') return false;
    const who = this.world.actor(id);
    const near = who !== null && this.distance(p, who) < RUNNER.waitDistance;
    o.text = near ? `Wait for ${this.label(id)} to get back in` : `Go back for ${this.label(id)}`;
    this.setTarget(this.actorPoint(id));
    return true;
  }

  /** A vehicle people were to get into (`aboard`) that is lost, named in `c` ('' none). */
  private lostRide(c: Condition): string {
    if (c.kind === 'all') {
      for (const x of c.of) {
        const id = this.lostRide(x);
        if (id !== '') return id;
      }
      return '';
    }
    if (c.kind !== 'aboard' || c.vehicle === undefined) return '';
    const s = this.world.actor(c.vehicle);
    return s !== null && (s.present || s.gone) && !s.alive ? c.vehicle : '';
  }

  /** Failures that come with an objective kind. True if the mission failed. */
  private builtInFailure(step: StepDef, p: MissionPlayer, dt: number): boolean {
    switch (step.kind) {
      case 'until': {
        // Nobody will ever get into a burnt-out or sunken car.
        const lost = this.lostRide(step.when);
        if (lost === '') return false;
        this.fail(`${capitalise(this.label(lost))} was wrecked.`);
        return true;
      }
      case 'goTo':
      case 'enter':
      case 'deliver': {
        if (step.vehicle === undefined || (step.kind === 'enter' && step.any === true)) return false;
        const s = this.world.actor(step.vehicle);
        if (s && !s.alive) {
          this.fail(`${capitalise(this.label(step.vehicle))} was wrecked.`);
          return true;
        }
        return false;
      }
      case 'chase': {
        const s = this.world.actor(step.vehicle);
        if (!s || !s.present) return false;
        if (this.distance(p, s) > step.escape.distance) this.farTimer += dt;
        else this.farTimer = Math.max(0, this.farTimer - dt);
        if (this.farTimer >= step.escape.seconds) {
          this.fail(step.escape.text);
          return true;
        }
        return false;
      }
      case 'escort': {
        const s = this.world.actor(step.vehicle);
        if (!s || (!s.present && !s.gone)) return false;
        const label = capitalise(this.label(step.vehicle));
        if (!s.alive || s.gone) {
          this.fail(`${label} was destroyed.`);
          return true;
        }
        if (s.driver !== 'npc' || !s.driverAlive) {
          this.fail(`${label} lost its driver.`);
          return true;
        }
        if (this.distance(p, s) > step.maxDistance) this.farTimer += dt;
        else this.farTimer = 0;
        if (this.farTimer >= (step.graceSeconds ?? RUNNER.grace)) {
          this.fail(`You left ${this.label(step.vehicle)} behind.`);
          return true;
        }
        return false;
      }
      case 'follow': {
        const s = this.world.actor(step.target);
        if (!s || !s.present) return false;
        const label = this.label(step.target);
        if (!s.alive) {
          this.fail(`${capitalise(label)} is down.`);
          return true;
        }
        const d = this.distance(p, s);
        const grace = step.graceSeconds ?? RUNNER.grace;
        this.farTimer = d > step.maxDistance ? this.farTimer + dt : 0;
        this.closeTimer = d < step.minDistance ? this.closeTimer + dt : 0;
        if (this.farTimer >= grace) {
          this.fail(`You lost ${label}.`);
          return true;
        }
        if (this.closeTimer >= grace) {
          this.fail(`${capitalise(label)} spotted you.`);
          return true;
        }
        return false;
      }
      case 'race': {
        this.farTimer = p.inVehicle ? 0 : this.farTimer + dt;
        if (this.farTimer >= RUNNER.raceOnFoot) {
          this.fail('You left the race.');
          return true;
        }
        return false;
      }
      case 'talk':
      case 'scene':
      case 'choice':
      case 'wait':
      case 'steal':
      case 'exit':
      case 'kill':
      case 'survive':
      case 'collect':
      case 'evade':
        return false;
    }
  }

  /** Fills the objective view: text overrides, waypoint, destination, warnings, timers. */
  private describe(step: StepDef, p: MissionPlayer): void {
    const o = this.objective;
    o.text = step.text ?? '';
    o.target = null;
    o.destination = null;
    o.warning = '';
    o.warningTime = 0;
    o.use = '';
    o.race = null;
    o.choice = null;
    o.timer = step.time !== undefined ? Math.max(0, step.time - this.stepTime) : null;
    switch (step.kind) {
      case 'goTo': {
        if (step.mode !== 'foot' && this.describeRollover(step.vehicle, byCar(step), p)) break;
        if (step.vehicle !== undefined && p.vehicle !== step.vehicle) {
          o.text = `Get back in ${this.label(step.vehicle)}`;
          this.setTarget(this.actorPoint(step.vehicle));
          break;
        }
        if (step.place !== undefined) {
          this.setDestination(this.place(step.place), step.radius);
          this.setTarget(this.place(step.place));
        } else this.setTarget(this.actorPoint(step.actor ?? ''));
        if (step.noHeat && this.world.heat() > 0 && this.near(p, o.target, step.radius * 6))
          o.warning = step.heatText ?? 'Lose the heat first.';
        if (step.use !== undefined && this.usable(step, p)) o.use = step.use;
        break;
      }
      case 'enter':
        this.setTarget(this.actorPoint(step.vehicle));
        if (step.any !== true && !p.inVehicle) this.describeRollover(step.vehicle, true, p);
        break;
      case 'deliver': {
        if (this.describeRollover(step.vehicle, true, p)) break;
        if (p.vehicle !== step.vehicle) {
          o.text = `Get back in ${this.label(step.vehicle)}`;
          this.setTarget(this.actorPoint(step.vehicle));
        } else {
          this.setDestination(this.place(step.place), step.radius);
          this.setTarget(this.place(step.place));
          if (step.noHeat && this.world.heat() > 0) o.warning = step.heatText ?? 'Lose the heat first.';
        }
        break;
      }
      case 'kill': {
        let best: ActorStatus | null = null;
        let bestD = Infinity;
        for (const id of this.members(step.targets)) {
          const s = this.world.actor(id);
          if (!s || !s.present || this.neutralised(s)) continue;
          const d = this.distance(p, s);
          if (d < bestD) {
            bestD = d;
            best = s;
          }
        }
        this.setTarget(best);
        break;
      }
      case 'chase': {
        const s = this.world.actor(step.vehicle);
        this.setTarget(s ?? this.actorPoint(step.vehicle));
        if (this.farTimer > 0) {
          o.warning = `${capitalise(this.label(step.vehicle))} is getting away!`;
          o.warningTime = Math.max(0, step.escape.seconds - this.farTimer);
        }
        break;
      }
      case 'escort': {
        const s = this.world.actor(step.vehicle);
        this.setTarget(s ?? this.actorPoint(step.vehicle));
        if (!step.hideDestination) this.setDestination(this.place(step.place), step.radius);
        if (s && s.present && this.distance(p, s) > step.maxDistance * RUNNER.warnAt) {
          o.warning = `Stay close to ${this.label(step.vehicle)}`;
          if (this.farTimer > 0)
            o.warningTime = Math.max(0, (step.graceSeconds ?? RUNNER.grace) - this.farTimer);
        }
        break;
      }
      case 'follow': {
        const s = this.world.actor(step.target);
        this.setTarget(s ?? this.actorPoint(step.target));
        const grace = step.graceSeconds ?? RUNNER.grace;
        if (this.closeTimer > 0) {
          o.warning = `Too close to ${this.label(step.target)}`;
          o.warningTime = Math.max(0, grace - this.closeTimer);
        } else if (this.farTimer > 0) {
          o.warning = `You are losing ${this.label(step.target)}`;
          o.warningTime = Math.max(0, grace - this.farTimer);
        }
        break;
      }
      case 'survive':
        o.timer = Math.max(0, step.seconds - this.stepTime);
        break;
      case 'collect': {
        let best: ActorStatus | null = null;
        let bestD = Infinity;
        for (const id of step.pickups) {
          const s = this.world.actor(id);
          if (!s || s.collected) continue;
          const d = this.distance(p, s);
          if (d < bestD) {
            bestD = d;
            best = s;
          }
        }
        this.setTarget(best);
        break;
      }
      case 'evade':
        if (step.place !== undefined) this.setTarget(this.place(step.place));
        break;
      case 'race': {
        const next = this.course[this.playerNext];
        if (next !== undefined) {
          const at = this.place(next);
          this.setTarget(at);
          this.setDestination(at, step.radius);
        }
        o.race = this.describeRace(step, p);
        break;
      }
      case 'choice':
        o.choice = step;
        break;
      case 'talk':
      case 'scene':
      case 'wait':
      case 'steal':
      case 'exit':
      case 'until':
        break;
    }
  }

  /** The player stands where a `use` goTo step wants the key (everything but the press holds). */
  private usable(step: Extract<StepDef, { kind: 'goTo' }>, p: MissionPlayer): boolean {
    const at = step.place !== undefined ? this.place(step.place) : this.actorPoint(step.actor ?? '');
    if (!at || !this.within(p, at, step.radius)) return false;
    const mode = step.mode ?? 'any';
    if ((mode === 'foot' && p.inVehicle) || (mode === 'vehicle' && !p.inVehicle)) return false;
    if (step.stop && p.speed > RUNNER.stopSpeed) return false;
    if (p.inVehicle && !this.roadworthy(p, byCar(step))) return false;
    return !step.noHeat || this.world.heat() === 0;
  }

  /** True while the current step waits for the interact key and the player stands right there. */
  get wantsUse(): boolean {
    const step = this.step;
    const p = this.player;
    return (
      this.state === 'running' &&
      step?.kind === 'goTo' &&
      step.use !== undefined &&
      p !== null &&
      this.usable(step, p)
    );
  }

  // ---- cutscenes and choices -----------------------------------------------------------------------

  private beginCut(step: Extract<StepDef, { kind: 'scene' | 'choice' }>): void {
    const was = this.cut !== null;
    const v = this.cutView;
    this.shotIndex = -1;
    this.cut = v;
    v.time = 0;
    v.length = 0;
    if (step.kind === 'choice') {
      v.shot = { camera: step.camera };
      v.black = false;
      v.serial++;
    } else {
      // Keep the picture of a scene that ran straight into this one.
      if (!was) v.shot = null;
      v.black = step.shots[0]?.fade === 'in' || step.shots[0]?.fade === 'black';
    }
    if (!was) this.bus.emit('mission:scene', { on: true });
  }

  private endCut(): void {
    if (!this.cut) return;
    this.cut = null;
    this.cutView.shot = null;
    this.bus.emit('mission:scene', { on: false });
  }

  /** Runs a cutscene; true once its last shot is over. */
  private stepScene(step: Extract<StepDef, { kind: 'scene' }>): boolean {
    if (this.shotIndex >= step.shots.length) return true;
    const v = this.cutView;
    if (this.shotIndex < 0) {
      if (!this.world.settled() && v.time < RUNNER.sceneHold) {
        if (v.time > RUNNER.holdBlack) v.black = true;
        return false;
      }
      return this.nextShot(step);
    }
    const shot = step.shots[this.shotIndex];
    if (!this.dialogue.idle || v.time < (shot.seconds ?? 0)) return false;
    return this.nextShot(step);
  }

  /** Starts the next shot whose condition holds; true when there is none. */
  private nextShot(step: Extract<StepDef, { kind: 'scene' }>): boolean {
    for (;;) {
      this.shotIndex++;
      const shot = step.shots[this.shotIndex];
      if (!shot) return true;
      if (shot.when && !this.holds(shot.when)) continue;
      const v = this.cutView;
      v.shot = shot;
      v.serial++;
      v.time = 0;
      v.black = shot.fade === 'out' || shot.fade === 'black';
      this.run(shot.do ?? []);
      if (shot.lines) this.dialogue.say(shot.lines);
      v.length = Math.max(shot.seconds ?? 0, this.dialogue.left, 0.1);
      return false;
    }
  }

  private runRemainingShots(step: Extract<StepDef, { kind: 'scene' }>): void {
    this.dialogue.clear();
    while (this.shotIndex < step.shots.length && this.state === 'running') {
      this.shotIndex++;
      const shot = step.shots[this.shotIndex];
      if (!shot || (shot.when && !this.holds(shot.when))) continue;
      this.run(shot.do ?? []);
    }
    this.dialogue.clear();
  }

  private choose(step: Extract<StepDef, { kind: 'choice' }>, index: 0 | 1): void {
    const option = step.options[index];
    this.choices.set(step.id, option.id);
    this.run(option.do ?? []);
  }

  // ---- races -------------------------------------------------------------------------------------

  private startRace(step: Extract<StepDef, { kind: 'race' }>): void {
    const laps = Math.max(1, step.laps ?? 1);
    this.course = [];
    for (let l = 0; l < laps; l++) this.course.push(...step.checkpoints);
    this.playerNext = 0;
    this.finishers = 0;
    this.racerNext.clear();
    for (const id of this.members(step.racers)) {
      this.racerNext.set(id, 0);
      this.orderRacer(id, step, 0);
    }
  }

  private orderRacer(id: string, step: Extract<StepDef, { kind: 'race' }>, next: number): void {
    const to = this.course[next];
    if (to === undefined) {
      this.world.stop(id);
      return;
    }
    this.world.drive(id, { to: this.place(to), speed: step.speed, style: 'calm', via: [] });
  }

  /** Moves racers and the player along the course; true once the player crosses the finish. */
  private stepRace(step: Extract<StepDef, { kind: 'race' }>, p: MissionPlayer): boolean {
    for (const [id, next] of this.racerNext) {
      if (next >= this.course.length) continue;
      const s = this.world.actor(id);
      if (!s || !s.present || !s.alive) continue;
      if (!this.within(s, this.place(this.course[next]), step.radius * RUNNER.racerReach)) continue;
      this.racerNext.set(id, next + 1);
      if (next + 1 >= this.course.length) this.finishers++;
      this.orderRacer(id, step, next + 1);
    }
    const next = this.course[this.playerNext];
    if (next !== undefined && p.inVehicle && this.within(p, this.place(next), step.radius)) {
      this.playerNext++;
      if (this.playerNext < this.course.length)
        this.bus.emit('race:checkpoint', { passed: this.playerNext, total: this.course.length });
    }
    if (this.playerNext < this.course.length) return false;
    this.raceResult = this.finishers + 1;
    this.raceTime = this.stepTime;
    return true;
  }

  private describeRace(step: Extract<StepDef, { kind: 'race' }>, p: MissionPlayer): RaceView {
    const v = this.raceView;
    const total = this.course.length;
    const next = this.course[this.playerNext];
    const at = next !== undefined ? this.place(next) : null;
    const mine = at ? this.distance(p, at) : 0;
    let ahead = 0;
    for (const [id, n] of this.racerNext) {
      if (n > this.playerNext) ahead++;
      else if (n === this.playerNext && at) {
        const s = this.world.actor(id);
        if (s && s.present && this.distance(s, at) < mine) ahead++;
      }
    }
    const laps = Math.max(1, step.laps ?? 1);
    v.position = ahead + 1;
    v.of = this.racerNext.size + 1;
    v.passed = this.playerNext;
    v.total = total;
    v.laps = laps;
    v.lap = Math.min(laps, Math.floor(this.playerNext / Math.max(1, step.checkpoints.length)) + 1);
    return v;
  }

  // ---- actions -----------------------------------------------------------------------------------

  private run(actions: readonly ActionDef[]): void {
    const w = this.world;
    for (const a of actions) {
      switch (a.kind) {
        case 'spawn':
          this.spawn(a.actor);
          break;
        case 'remove':
          w.remove(a.actor);
          this.spawned.delete(a.actor);
          break;
        case 'say':
          this.dialogue.say(a.lines);
          break;
        case 'drive':
          w.drive(a.vehicle, {
            to: this.place(a.to),
            speed: a.speed,
            style: a.style ?? 'calm',
            via: (a.via ?? []).map((id) => this.place(id)),
          });
          break;
        case 'stop':
          w.stop(a.vehicle);
          break;
        case 'pursue':
          for (const id of this.members(a.targets)) w.pursue(id, a.speed);
          break;
        case 'mark':
        case 'walk': {
          const to = this.spotOf(a.kind === 'walk' ? a.to : a.at);
          if (!to) break;
          const [right, forward] = a.offset ?? [0, 0];
          const s = Math.sin(to.yaw);
          const c = Math.cos(to.yaw);
          const order = {
            x: to.x + forward * s - right * c,
            z: to.z + forward * c + right * s,
            yaw: to.yaw,
            speed: (a.kind === 'walk' ? a.speed : undefined) ?? RUNNER.walkSpeed,
            toward: a.toward ?? '',
          };
          if (a.kind === 'walk') w.walk(a.actor, order);
          else w.mark(a.actor, order);
          break;
        }
        case 'face':
          w.face(a.actor, a.toward);
          break;
        case 'sound':
          w.sound(a.sound, a.at);
          break;
        case 'bail':
          w.bail(a.vehicle);
          break;
        case 'attack':
          w.attack(this.members(a.targets));
          break;
        case 'give':
          w.give(a.weapon, a.ammo);
          break;
        case 'help':
          w.help(a.text, a.seconds ?? 6);
          break;
        case 'heat':
          w.raiseHeat(a.level);
          break;
        case 'teleport':
          w.teleport(this.place(a.place));
          if (a.back !== undefined) {
            this.upPlace = a.place;
            this.backPlace = a.back;
          } else {
            this.upPlace = null;
            this.backPlace = null;
          }
          break;
        case 'board':
          w.board(a.actor, a.vehicle ?? null);
          break;
        case 'alight':
          w.alight(a.actor);
          break;
        case 'clock':
          w.setClock(a.hours);
          break;
        case 'bonus':
          this.bonuses += a.amount;
          w.pay(a.amount);
          w.notify(a.text);
          break;
      }
    }
  }

  private spawn(actor: ActorDef): void {
    this.spawned.set(actor.id, actor);
    this.world.spawn(actor, this.place(actor.at));
  }

  // ---- conditions --------------------------------------------------------------------------------

  /** Evaluates fail rules with their hold timers; true if the mission failed. */
  private checkRules(rules: readonly FailRule[] | undefined, timers: number[], dt: number): boolean {
    if (!rules) return false;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (!this.holds(r.when)) {
        timers[i] = 0;
        continue;
      }
      timers[i] = (timers[i] ?? 0) + dt;
      if (timers[i] >= (r.for ?? 0)) {
        this.fail(r.reason);
        return true;
      }
    }
    return false;
  }

  private holds(c: Condition): boolean {
    switch (c.kind) {
      case 'near':
      case 'far': {
        const a = this.who(c.who);
        const b =
          c.place !== undefined
            ? this.place(c.place)
            : c.actor !== undefined
              ? this.presentActor(c.actor)
              : null;
        if (!a || !b) return false;
        if (c.kind === 'near') return this.within(a, b, c.radius);
        return this.distance(a, b) > c.distance;
      }
      case 'after':
        return this.stepTime >= c.seconds;
      case 'dead': {
        const s = this.world.actor(c.actor);
        return s !== null && (s.present || s.gone) && !s.alive;
      }
      case 'health': {
        const s = this.world.actor(c.actor);
        return s !== null && s.present && s.health <= c.below;
      }
      case 'cleared':
        return this.cleared(c.targets);
      case 'inVehicle': {
        const p = this.player ?? this.world.player();
        return p.inVehicle && (c.vehicle === undefined || p.vehicle === c.vehicle);
      }
      case 'heat': {
        const h = this.world.heat();
        return h >= (c.min ?? 0) && h <= (c.max ?? Infinity);
      }
      case 'dialogueDone':
        return this.dialogue.idle;
      case 'chose':
        return this.choices.get(c.step) === c.option;
      case 'alerted':
        return this.members(c.targets).some((id) => this.world.actor(id)?.alerted === true);
      case 'aboard': {
        const s = this.world.actor(c.actor);
        if (s === null || !s.present || s.aboard === '') return false;
        // A mission vehicle the player drives is both 'player' and its own id: a world may report either.
        const mine = this.world.player().vehicle;
        if (c.vehicle === undefined) return s.aboard === 'player' || (mine !== null && s.aboard === mine);
        return s.aboard === c.vehicle || (s.aboard === 'player' && mine === c.vehicle);
      }
      case 'all':
        return c.of.every((x) => this.holds(x));
      case 'any':
        return c.of.some((x) => this.holds(x));
      case 'not':
        return !this.holds(c.of);
    }
  }

  /** Actor ids named directly or through their group (spawned ones only). */
  private members(targets: readonly string[]): string[] {
    const out: string[] = [];
    for (const [id, def] of this.spawned) {
      if (targets.includes(id) || (def.group !== undefined && targets.includes(def.group))) out.push(id);
    }
    return out;
  }

  private cleared(targets: readonly string[]): boolean {
    const ids = this.members(targets);
    if (ids.length === 0) return false;
    for (const id of ids) {
      const s = this.world.actor(id);
      if (!s) return false;
      if (s.gone) continue;
      if (!s.present || !this.neutralised(s)) return false;
    }
    return true;
  }

  /** How many of the targets are dead, wrecked, surrendered or gone. */
  private neutralisedCount(targets: readonly string[]): number {
    let n = 0;
    for (const id of this.members(targets)) {
      const s = this.world.actor(id);
      if (s && (s.gone || (s.present && this.neutralised(s)))) n++;
    }
    return n;
  }

  private neutralised(s: ActorStatus): boolean {
    if (!s.alive || s.surrendered || s.collected) return true;
    const p = this.player;
    return s.fled && p !== null && this.distance(p, s) > RUNNER.fledDistance;
  }

  // ---- geometry and lookups ----------------------------------------------------------------------

  private who(id: string): Point | null {
    if (id === 'player') return this.player ?? this.world.player();
    return this.presentActor(id);
  }

  private presentActor(id: string): Point | null {
    const s = this.world.actor(id);
    return s && s.present ? s : null;
  }

  /** An actor's position, or the place it waits for while it is not in the world yet. */
  private actorPoint(id: string): Point | null {
    const s = this.world.actor(id);
    if (s && (s.present || !s.gone)) return s;
    const def = this.spawned.get(id);
    return def ? (this.world.place(def.at) ?? null) : null;
  }

  private place(id: string): NonNullable<ReturnType<MissionWorld['place']>> {
    const p = this.world.place(id);
    if (p) return p;
    this.lostPlace ??= id;
    const { x, y, z } = this.world.player();
    return { id, name: id, x, y, z, yaw: 0 };
  }

  /** A place that this city does not have fails the mission (the validator finds these in the tests). */
  private isLost(): boolean {
    if (this.lostPlace === null) return false;
    console.error(`MissionRunner: unknown place "${this.lostPlace}" in ${this.def?.id ?? '?'}`);
    this.lostPlace = null;
    this.fail('This job leads nowhere.');
    return true;
  }

  /** The frame of a mark: a place, or where an actor stands and faces. */
  private spotOf(id: string): (Point & { yaw: number }) | null {
    const p = this.world.place(id);
    if (p) return p;
    const a = this.actorPoint(id);
    return a ? { x: a.x, y: a.y, z: a.z, yaw: this.world.actor(id)?.yaw ?? 0 } : null;
  }

  private label(id: string): string {
    return this.spawned.get(id)?.label ?? id;
  }

  private distance(a: Point, b: Point): number {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  private within(a: Point, b: Point, radius: number): boolean {
    return Math.abs(a.y - b.y) < RUNNER.nearHeight && this.distance(a, b) <= radius;
  }

  private near(a: Point, b: Point | null, radius: number): boolean {
    return b !== null && this.distance(a, b) <= radius;
  }

  private setTarget(p: Point | null): void {
    if (!p) return;
    this.target.x = p.x;
    this.target.y = p.y;
    this.target.z = p.z;
    this.objective.target = this.target;
  }

  private setDestination(p: Point, radius: number): void {
    this.destination.x = p.x;
    this.destination.y = p.y;
    this.destination.z = p.z;
    this.destination.radius = radius;
    this.objective.destination = this.destination;
  }

  private clearObjective(): void {
    const o = this.objective;
    o.text = '';
    o.target = null;
    o.destination = null;
    o.warning = '';
    o.warningTime = 0;
    o.timer = null;
    o.use = '';
    o.race = null;
    o.choice = null;
  }
}
