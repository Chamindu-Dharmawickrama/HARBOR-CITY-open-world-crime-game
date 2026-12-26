/**
 * Typed gameplay event bus.
 *
 * - Event ids are `domain:verb`; payloads contain only primitives and core types.
 * - `emit` queues; queued events are dispatched by `flush()` at the end of each fixed step,
 *   so handlers never run re-entrantly inside the system that raised the event.
 * - `emitNow` dispatches synchronously (for UI/meta events outside the simulation).
 * - High-frequency data (transforms, contacts) must NOT go through the bus — use ECS components.
 */

/** Registry of every gameplay event and its payload. Extended as milestones land. */
export interface GameEvents {
  'game:ready': { seed: number; preset: string };
  'game:pauseChanged': { paused: boolean };
  'game:timeScaleChanged': { timeScale: number };
  'settings:qualityChanged': { preset: string };
  'debug:sceneReset': { reason: string };
  'player:landed': { impactSpeed: number; damage: number };
  'player:damaged': { amount: number; health: number; armor: number; cause: string };
  'player:died': { cause: string; x: number; y: number; z: number };
  'player:respawned': { x: number; y: number; z: number };
  'player:enteredWater': { x: number; z: number };
  'vehicle:entered': { vehicle: number; model: string; jacked: boolean };
  'vehicle:exited': { vehicle: number; bailed: boolean };
  'vehicle:windowSmashed': { vehicle: number; x: number; y: number; z: number };
  'vehicle:hotwired': { vehicle: number };
  /** A vehicle ran into something, or was run into: once per crash and vehicle, when the two meet. */
  'vehicle:impact': {
    vehicle: number;
    /** What it met: kind (physics/contacts `ThingKind`), id (vehicle, entity of a person, prop, else −1), material. */
    other: string;
    otherId: number;
    material: string;
    /** How fast they came together, and how fast they slide past each other (m/s). */
    speed: number;
    slide: number;
    /** Change of this vehicle's own speed (m/s). */
    dv: number;
    x: number;
    y: number;
    z: number;
    /** The way it is pushed. */
    nx: number;
    ny: number;
    nz: number;
  };
  /** A vehicle starts or stops scraping along something (`speed` m/s; `seconds` so far). */
  'vehicle:scrape': {
    vehicle: number;
    other: string;
    otherId: number;
    material: string;
    on: boolean;
    speed: number;
    seconds: number;
    x: number;
    y: number;
    z: number;
  };
  /** The windows of a vehicle crack or shatter: a crash, a blast, a bullet. */
  'vehicle:glass': { vehicle: number; state: 'cracked' | 'shattered'; x: number; y: number; z: number };
  'vehicle:damaged': { vehicle: number; engineHealth: number; amount: number };
  'vehicle:onFire': { vehicle: number };
  'vehicle:exploded': { vehicle: number; x: number; y: number; z: number };
  'vehicle:horn': { vehicle: number; siren: boolean };
  /** A vehicle hit the water surface (`speed` m/s at the moment of entry). */
  'vehicle:splashed': { vehicle: number; x: number; y: number; z: number; speed: number };
  /** Water reached a vehicle's engine: it stops and never starts again. */
  'vehicle:drowned': { vehicle: number };
  /** An overturned or stranded vehicle stands on its wheels again (`moved`: on the road nearby). */
  'vehicle:righted': { vehicle: number; x: number; y: number; z: number; moved: boolean };
  /**
   * A gunshot (or anything as loud) at a point: people panic, drivers flee, AI hears it within
   * `loudness` metres. `shooter` is the firing character's entity (−1: none / scripted).
   */
  'combat:shot': { x: number; y: number; z: number; weapon: string; shooter: number; loudness: number };
  /** A character was hurt (`target` / `attacker` are entities, attacker −1 = environment). */
  'combat:hit': {
    target: number;
    attacker: number;
    byPlayer: boolean;
    weapon: string;
    damage: number;
    zone: string;
    killed: boolean;
    x: number;
    y: number;
    z: number;
  };
  'combat:killed': {
    victim: number;
    victimIsPlayer: boolean;
    attacker: number;
    byPlayer: boolean;
    weapon: string;
    headshot: boolean;
    x: number;
    y: number;
    z: number;
  };
  /** A grenade (or other blast) went off. */
  'combat:explosion': { x: number; y: number; z: number; radius: number; weapon: string; attacker: number };
  /** A molotov broke and started a fire. */
  'combat:fire': { x: number; y: number; z: number; attacker: number };
  'combat:weaponSwitched': { weapon: string };
  /** A combat AI character gave up (hands raised) or fled the fight. */
  'enemy:surrendered': { enemy: number; x: number; z: number };
  'enemy:retreating': { enemy: number; x: number; z: number };
  /**
   * Somebody on foot was hit by a vehicle: anybody, the player too, once per blow. `cause` is the vehicle that
   * started it: the one that pushed this one, else the same. `speed` (m/s) is how fast it came at them.
   */
  'person:struck': {
    person: number;
    vehicle: number;
    cause: number;
    result: 'nudged' | 'stumbles' | 'thrown';
    speed: number;
    damage: number;
    killed: boolean;
    x: number;
    y: number;
    z: number;
  };
  /**
   * Somebody (not the player) is hurt by a crash of the vehicle they sit in: `share` of their full health. Dazed they can
   * do nothing for a few seconds, out for most of a minute. `cause`: the vehicle that began it.
   */
  'occupant:hurt': {
    person: number;
    vehicle: number;
    cause: number;
    share: number;
    result: 'hurt' | 'dazed' | 'out' | 'killed';
    x: number;
    y: number;
    z: number;
  };
  'ped:panicked': { count: number; x: number; z: number };
  /** The player broke the law (`crime` is a crime id from content/crimes.ts), witnessed or not. */
  'crime:committed': { crime: string; x: number; z: number };
  /** Someone saw it: police and cameras at once, civilians after their phone call. */
  'crime:witnessed': { crime: string; by: string; x: number; z: number };
  /** A civilian witness started calling it in (`delay` seconds until the report). */
  'crime:calling': { crime: string; witness: number; delay: number; x: number; z: number };
  'crime:reported': { crime: string; by: string; x: number; z: number };
  /** A witness was stopped before the call went through. */
  'crime:callStopped': { crime: string; witness: number };
  /** The heat level (badges) changed. */
  'wanted:changed': { level: number; previous: number; reason: string };
  'player:arrested': { level: number; x: number; y: number; z: number };
  /** Money taken from (negative) or given to the player. */
  'player:money': { amount: number; balance: number; reason: string };
  'vehicle:resprayed': { vehicle: number; colour: number; heatCleared: boolean };
  /** A tyre goes flat: a bullet, a crash, spikes (`byPlayer`: shot by the player, or on the car they drive). */
  'vehicle:tyreBurst': { vehicle: number; wheel: number; byPlayer: boolean };
  /**
   * A story mission started (or restarted from its first step). `job`: a side-activity job run by
   * the same runner (no story progress, no autosave).
   */
  'mission:started': { mission: string; title: string; job: boolean };
  /** A new objective is active (`text` is what the HUD shows; '' for none). */
  'mission:objective': { mission: string; step: string; text: string };
  /** A checkpoint was reached: a retry starts from `step`. */
  'mission:checkpoint': { mission: string; step: string; job: boolean };
  'mission:passed': { mission: string; reward: number; job: boolean };
  'mission:failed': { mission: string; reason: string; job: boolean };
  /** The player passed a race checkpoint (not the finish). */
  'stash:found': { index: number; found: number; total: number };
  'race:checkpoint': { passed: number; total: number };
  /** The player retried a failed mission from its last checkpoint. */
  'mission:retried': { mission: string; step: string };
  /** The player walked away from a failed mission. */
  'mission:abandoned': { mission: string };
  /** A subtitle line started (speaker is a character id; the dialogue voice speaks it). */
  'dialogue:line': { speaker: string; text: string; seconds: number; muffled: boolean };
  /** A story sound at a spot (`cue`: missions/mission-def SOUND_CUES). */
  'mission:sound': { cue: string; x: number; y: number; z: number };
  /** A cutscene started or ended. */
  'mission:scene': { on: boolean };
  /** The line on screen was cut short (mission failed, retried or reset): its voice stops. */
  'dialogue:stopped': { speaker: string };
  /** The weather started turning into another kind (`seconds` of transition). */
  'weather:changed': { from: string; to: string; seconds: number };
  /** Lightning struck at (x, z), `distance` m from the listener. */
  'weather:lightning': { x: number; z: number; distance: number };
  /** The thunder of a strike reaches the listener (emitted after distance / 343 s). */
  'weather:thunder': { distance: number };
  'menu:opened': { menu: string };
  'menu:closed': { menu: string };
  /** The player walked over a pickup (`kind`: health/armor/weapon/cash; `item` the weapon id or ''). */
  'pickup:collected': { kind: string; item: string; amount: number; x: number; z: number };
  /** Bought at a shop (`item` is the shop item id). */
  'shop:purchased': { shop: string; item: string; price: number };
  /** The game was written to a save slot (`auto` for the autosave). */
  'game:saved': { slot: string; auto: boolean };
  'game:loaded': { slot: string };
}

export type EventHandler<P> = (payload: P) => void;
type AnyHandler = (payload: unknown) => void;
/** What a handler threw (which can be anything, also null). */
interface Failure {
  readonly error: unknown;
}

/**
 * Typed events, queued until the end of the step. A handler that throws keeps the event from nobody: the
 * others still get it, and what follows it in the queue is still sent.
 */
export class EventBus<M extends object = GameEvents> {
  /** Told about a handler that threw. Without it the first error is thrown once everything is delivered. */
  onFault: ((type: keyof M, error: unknown) => void) | null = null;
  private readonly handlers = new Map<keyof M, readonly AnyHandler[]>();
  private readonly queueTypes: (keyof M)[] = [];
  private readonly queuePayloads: unknown[] = [];
  private queueLength = 0;

  /** Subscribes; returns an unsubscribe function. Subscribing allocates, dispatch does not. */
  on<K extends keyof M>(type: K, handler: EventHandler<M[K]>): () => void {
    const list = this.handlers.get(type) ?? [];
    this.handlers.set(type, [...list, handler as AnyHandler]);
    return () => this.off(type, handler);
  }

  off<K extends keyof M>(type: K, handler: EventHandler<M[K]>): void {
    const list = this.handlers.get(type);
    if (!list) return;
    const next = list.filter((h) => h !== (handler as AnyHandler));
    if (next.length === 0) this.handlers.delete(type);
    else this.handlers.set(type, next);
  }

  /** Queues an event for the next flush. */
  emit<K extends keyof M>(type: K, payload: M[K]): void {
    this.queueTypes[this.queueLength] = type;
    this.queuePayloads[this.queueLength] = payload;
    this.queueLength++;
  }

  /** Dispatches immediately. */
  emitNow<K extends keyof M>(type: K, payload: M[K]): void {
    const failure = this.dispatch(type, payload);
    if (failure) throw failure.error;
  }

  /**
   * Dispatches queued events in order, including events queued by handlers during the flush.
   * Throws if more than `maxEvents` are processed (a feedback loop between handlers).
   */
  flush(maxEvents = 10_000): number {
    let processed = 0;
    let failure: Failure | null = null;
    for (let i = 0; i < this.queueLength; i++) {
      if (++processed > maxEvents) {
        const error = new Error(`EventBus.flush: more than ${maxEvents} events — handler feedback loop?`);
        this.clear();
        if (!this.onFault) throw error;
        this.onFault(this.queueTypes[i], error);
        return processed;
      }
      const type = this.queueTypes[i];
      const payload = this.queuePayloads[i];
      this.queuePayloads[i] = undefined;
      const failed = this.dispatch(type, payload);
      failure ??= failed;
    }
    this.queueLength = 0;
    if (failure) throw failure.error;
    return processed;
  }

  /** Hands an event to all its handlers. Returns the first error unless `onFault` took it. */
  private dispatch(type: keyof M, payload: unknown): Failure | null {
    const list = this.handlers.get(type);
    if (!list) return null;
    let failure: Failure | null = null;
    for (const handler of list) {
      try {
        handler(payload);
      } catch (error) {
        if (this.onFault) this.onFault(type, error);
        else failure ??= { error };
      }
    }
    return failure;
  }

  get pending(): number {
    return this.queueLength;
  }

  listenerCount(type: keyof M): number {
    return this.handlers.get(type)?.length ?? 0;
  }

  clear(): void {
    for (let i = 0; i < this.queueLength; i++) this.queuePayloads[i] = undefined;
    this.queueLength = 0;
  }
}
