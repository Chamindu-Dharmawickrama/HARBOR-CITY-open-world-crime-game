import type { NpcCharacter, NpcController } from '../../characters/npc/npc-character';
import type { MotorCommand, MoveSpeed } from '../../characters/controller/character-motor';
import type { CombatWorld } from '../../combat/combat-world';
import { emptyShotRequest, type ShotRequest } from '../../combat/gunfire';
import { solveThrow } from '../../combat/projectiles/ballistics';
import type { CombatTarget } from '../../combat/targets';
import type { NpcTarget } from '../../combat/target-adapters';
import { HeldWeapon } from '../../combat/weapons/held-weapon';
import { emptySpreadModifiers, spreadAngle } from '../../combat/weapons/spread';
import { shotInterval, type WeaponDef } from '../../combat/weapons/weapon-def';
import { emptyTickResult, type TriggerInput, type WeaponState } from '../../combat/weapons/weapon-state';
import { clamp01, DEG2RAD, wrapAngle } from '../../core/math';
import type { Rng } from '../../core/rng';
import { Group, interactionGroups } from '../../physics/collision-groups';
import type { PhysicsWorld } from '../../physics/physics-world';
import type { CoverPoint } from './cover-points';
import { bearingFrom, rankCover, type CoverMode, type CoverSearch } from './cover-scoring';
import type { EnemyDef } from './enemy-def';
import type { LocalPlanner, Waypoint } from './local-planner';
import { Morale } from './morale';
import { Awareness, footstepRange, PERCEPTION } from './perception';
import { chooseTactic, emptyScores, emptyTacticContext, scoreTactics, type Tactic } from './tactics';

export type EnemyState = 'idle' | 'investigate' | 'combat' | 'surrendered' | 'dead';

/** Squad services an enemy uses (shared knowledge, tokens, cover claims). */
export interface SquadLink {
  readonly members: readonly Enemy[];
  flankers: number;
  grenadeCooldown: number;
  /** Tells the rest of the squad where the target is. */
  alert(from: Enemy, x: number, y: number, z: number): void;
  /** True if another member holds a cover point near (x, z). */
  claimed(by: Enemy, x: number, z: number): boolean;
}

/** World services for the combat AI. */
export interface EnemyWorld {
  readonly combat: CombatWorld;
  readonly physics: PhysicsWorld;
  /** Cover points (static and around vehicles) within a radius, appended to `out`. */
  coverNear(x: number, z: number, radius: number, out: CoverPoint[]): void;
  /** 0 (night) .. 1 (day). */
  light(): number;
  /** Grid path planning around obstacles. */
  readonly planner: LocalPlanner;
}

/** Things the tests and the probe count. */
export interface EnemyCounters {
  coverTaken: number;
  flanksStarted: number;
  flanksCompleted: number;
  grenades: number;
  retreats: number;
  rushes: number;
  shots: number;
  stuck: number;
}

const WALK_GROUPS = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);
const DECIDE_EVERY = 0.55;
const ARRIVE = 0.45;
/** How close an arresting officer walks up to the target (m). */
export const ARREST_REACH = 1.15;

/**
 * One hostile fighter: perception of its target, morale, a hierarchical state machine (idle →
 * investigate → combat → surrendered / dead) with utility-chosen tactics in combat (take cover,
 * peek and shoot, flank, grenade a hiding target, rush, search, stand and shoot, retreat,
 * surrender), and the execution of those through the NPC's motor and weapon.
 */
export class Enemy implements NpcController {
  state: EnemyState = 'idle';
  tactic: Tactic | null = null;
  readonly awareness = new Awareness();
  readonly morale: Morale;
  readonly held: HeldWeapon;
  readonly counters: EnemyCounters = {
    coverTaken: 0,
    flanksStarted: 0,
    flanksCompleted: 0,
    grenades: 0,
    retreats: 0,
    rushes: 0,
    shots: 0,
    stuck: 0,
  };
  /** Recent near misses and hits (0..1, decays). */
  suppression = 0;
  /** The cover point held or headed for, and whether it has been reached. */
  cover: CoverPoint | null = null;
  inCover = false;
  /** Exposed (peeking / shooting) or hidden while in cover. */
  exposed = false;
  grenades: number;
  squad: SquadLink | null = null;
  /**
   * Rules of engagement: false = arrest orders (police at low heat) — close in with the weapon
   * raised, never fire. Switching re-decides at once.
   */
  lethal = true;
  /** Spawn guard position (idle state returns here). */
  readonly home = { x: 0, z: 0, yaw: 0 };
  private readonly weapon: WeaponState;
  private readonly def0: WeaponDef;
  private readonly route: Waypoint[] = [];
  private routeIndex = 0;
  private moveSpeed: MoveSpeed = 'run';
  private wantCrouch = false;
  private faceYaw: number | null = null;
  private decideTimer = 0;
  private phaseTimer = 0;
  private stuckTimer = 0;
  private readonly stuckFrom = { x: 0, z: 0 };
  private aimTime = 0;
  private burstLeft = 0;
  private burstPause = 0;
  private losTimer = 0;
  private los = false;
  private steerTimer = 0;
  private steerOffset = 0;
  private flankFrom = 0;
  private grenadeTimer = -1;
  private searchTimer = 0;
  private investigateTimer = 0;
  private sinceHit = 99;
  private readonly trigger: TriggerInput = { pressed: false, held: false, reload: false };
  private readonly result = emptyTickResult();
  private readonly shot: ShotRequest;
  private readonly mods = emptySpreadModifiers();
  private readonly ctx = emptyTacticContext();
  private readonly scores = emptyScores();
  private readonly candidates: CoverPoint[] = [];
  private readonly ranked: number[] = [];
  private readonly scratch: number[] = [];
  private readonly search: CoverSearch = {
    mode: 'hold',
    x: 0,
    z: 0,
    tx: 0,
    tz: 0,
    range: 15,
    avoidBearing: 0,
    maxTravel: 30,
  };
  private readonly throwVel = { x: 0, y: 0, z: 0 };
  private readonly badCover: CoverPoint[] = [];
  private readonly planned: Waypoint[] = [];
  private readonly plannedGoal = { x: 0, z: 0 };
  private readonly plannedFrom = { x: 0, z: 0 };
  private badCoverTimer = 0;

  constructor(
    readonly def: EnemyDef,
    readonly npc: NpcCharacter,
    readonly target: NpcTarget,
    weapon: WeaponState,
    readonly world: EnemyWorld,
    private readonly rng: Rng,
    /** The one this fighter is after (the player), or null. */
    private readonly foe: () => CombatTarget | null,
  ) {
    this.weapon = weapon;
    this.def0 = weapon.def;
    this.morale = new Morale(def.morale);
    this.grenades = def.grenades;
    this.held = new HeldWeapon(world.combat.weaponMaterial);
    this.held.setModel(weapon.def.model);
    this.shot = emptyShotRequest(weapon.def);
    npc.controller = this;
    npc.state = 'combat';
    npc.pinned = true;
    npc.driven = false;
    npc.aim.style = weapon.def.hold === 'unarmed' ? 'unarmed' : weapon.def.hold;
    npc.aim.carry =
      weapon.def.hold === 'pistol'
        ? 'pistol'
        : weapon.def.hold === 'rifle'
          ? 'rifle'
          : weapon.def.hold === 'melee'
            ? 'melee'
            : 'none';
    const p = npc.motor.position;
    this.home.x = p.x;
    this.home.z = p.z;
    this.home.yaw = npc.motor.yaw;
    this.decideTimer = rng.range(0, DECIDE_EVERY);
  }

  get alive(): boolean {
    return this.npc.alive;
  }

  /** Still a threat (not dead, not given up). */
  get fighting(): boolean {
    return this.alive && this.state !== 'surrendered';
  }

  get weaponState(): WeaponState {
    return this.weapon;
  }

  // ---- events ----------------------------------------------------------------------------------

  /** Shot at / hit by the target at (x, y, z). */
  onHurt(fraction: number, x: number, y: number, z: number): void {
    this.morale.damaged(fraction);
    this.suppression = Math.min(1, this.suppression + 0.6);
    this.sinceHit = 0;
    if (this.state === 'surrendered') return;
    this.awareness.alert(x, y, z);
    this.enterCombat();
  }

  /** A bullet passed close by. */
  nearMiss(): void {
    if (!this.fighting) return;
    this.suppression = Math.min(1, this.suppression + 0.3);
    this.morale.nearMiss();
  }

  /** A sound at (x, y, z) with strength 0..1; `spotted` when the shooter was seen doing it. */
  hear(x: number, y: number, z: number, strength: number, spotted: boolean): void {
    if (!this.fighting) return;
    if (spotted) {
      this.awareness.alert(x, y, z);
      this.enterCombat();
      return;
    }
    this.awareness.hear(x, y, z, strength);
    if (this.state === 'idle') {
      this.state = 'investigate';
      this.investigateTimer = 18;
    }
  }

  /** Told by a squad mate where the target is. */
  told(x: number, y: number, z: number): void {
    if (!this.fighting) return;
    this.awareness.alert(x, y, z);
    this.enterCombat();
  }

  /** Changes the rules of engagement (see `lethal`). */
  setLethal(lethal: boolean): void {
    if (this.lethal === lethal) return;
    this.lethal = lethal;
    if (this.state === 'combat') this.decideTimer = 0;
  }

  /**
   * Stands down where it is: forgets the target, stops, lowers the weapon and guards this spot
   * (police when the heat is gone).
   */
  calmDown(): void {
    if (!this.fighting) return;
    if (this.tactic === 'flank' && this.squad) this.squad.flankers = Math.max(0, this.squad.flankers - 1);
    this.state = 'idle';
    this.tactic = null;
    this.awareness.reset();
    this.stop();
    this.cover = null;
    this.inCover = false;
    this.exposed = false;
    this.wantCrouch = false;
    this.patrol.length = 0;
    const p = this.npc.motor.position;
    this.home.x = p.x;
    this.home.z = p.z;
    this.home.yaw = this.npc.motor.yaw;
    this.npc.aim.aiming = false;
  }

  allyDown(distance: number, surrendered: boolean): void {
    if (!this.fighting) return;
    if (surrendered) this.morale.allySurrendered();
    else this.morale.allyKilled(distance);
  }

  // ---- per tick ----------------------------------------------------------------------------------

  step(dt: number): void {
    const npc = this.npc;
    if (!npc.alive) {
      if (this.state !== 'dead') this.die();
      return;
    }
    // Knocked off their feet: they lie a moment, then get up and go on.
    if (npc.state === 'down' && npc.timer <= 0) npc.getUp();
    if (npc.knockedDown) return;
    if (npc.state === 'idle') npc.state = 'combat';
    this.suppression = Math.max(0, this.suppression - dt * 0.35);
    this.sinceHit += dt;
    this.badCoverTimer -= dt;
    if (this.badCoverTimer <= 0) this.badCover.length = 0;
    const foe = this.foe();
    this.perceive(dt, foe);
    this.morale.step(dt, npc.health / npc.maxHealth, this.suppression > 0.25, this.aliveAllies() === 0);
    this.target.threat = this.state === 'combat' ? 1 : 0.3;
    switch (this.state) {
      case 'idle':
        this.stepIdle(dt, foe);
        break;
      case 'investigate':
        this.stepInvestigate(dt, foe);
        break;
      case 'combat':
        this.stepCombat(dt, foe);
        break;
      case 'surrendered':
        this.stop();
        this.faceYaw = foe ? this.yawTo(foe.view.root.position.x, foe.view.root.position.z) : null;
        break;
      case 'dead':
        break;
    }
    this.fireControl(dt, foe);
  }

  /** NpcController: the motor command for this step (follows the route, faces the aim). */
  command(npc: NpcCharacter, dt: number, cmd: MotorCommand): void {
    const motor = npc.motor;
    if (motor.crouched !== this.wantCrouch) motor.setCrouch(this.wantCrouch);
    cmd.faceYaw = this.faceYaw;
    cmd.speed = this.moveSpeed;
    if (this.routeIndex >= this.route.length) return;
    const p = motor.position;
    let wp = this.route[this.routeIndex];
    let dx = wp.x - p.x;
    let dz = wp.z - p.z;
    let d = Math.hypot(dx, dz);
    while (d < ARRIVE && this.routeIndex < this.route.length) {
      this.routeIndex++;
      if (this.routeIndex >= this.route.length) return;
      wp = this.route[this.routeIndex];
      dx = wp.x - p.x;
      dz = wp.z - p.z;
      d = Math.hypot(dx, dz);
    }
    let yaw = Math.atan2(dx, dz);
    // Whiskers: steer around small obstacles in the way (re-checked a few times a second).
    this.steerTimer -= dt;
    if (this.steerTimer <= 0) {
      this.steerTimer = 0.2;
      this.steerOffset = 0;
      const ahead = Math.min(1.6, d);
      if (!this.clearAhead(p.x, p.y, p.z, yaw, ahead)) {
        for (const off of [0.6, -0.6, 1.2, -1.2, 1.9, -1.9]) {
          if (this.clearAhead(p.x, p.y, p.z, yaw + off, ahead)) {
            this.steerOffset = off;
            break;
          }
        }
      }
    }
    yaw += this.steerOffset;
    // Keep a little apart from squad mates.
    let sx = Math.sin(yaw);
    let sz = Math.cos(yaw);
    for (const m of this.squad?.members ?? []) {
      if (m === this || !m.alive) continue;
      const q = m.npc.motor.position;
      const ox = p.x - q.x;
      const oz = p.z - q.z;
      const o2 = ox * ox + oz * oz;
      if (o2 < 1.4 && o2 > 1e-4) {
        const k = (1.2 - Math.sqrt(o2)) * 0.8;
        sx += (ox / Math.sqrt(o2)) * k;
        sz += (oz / Math.sqrt(o2)) * k;
      }
    }
    const len = Math.hypot(sx, sz) || 1;
    const slow = d < 1.2 ? Math.max(0.35, d / 1.2) : 1;
    cmd.moveX = (sx / len) * slow;
    cmd.moveZ = (sz / len) * slow;
  }

  // ---- perception ---------------------------------------------------------------------------------

  private perceive(dt: number, foe: CombatTarget | null): void {
    const a = this.awareness;
    if (!foe || !foe.alive || this.state === 'surrendered') {
      a.visible = false;
      return;
    }
    const p = this.npc.motor.position;
    const q = foe.view.root.position;
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const d = Math.hypot(dx, dz);
    // Line of sight every few ticks (eye to chest).
    this.losTimer -= dt;
    if (this.losTimer <= 0) {
      this.losTimer = 0.1 + this.rng.next() * 0.05;
      const eyeY = p.y + this.npc.motor.height * 0.92;
      const chestY = q.y + (foe.crouched ? 0.75 : 1.25) * (foe.height / 1.8);
      this.los =
        d < PERCEPTION.range + 5 &&
        this.world.combat.hitscan.clear(p.x, eyeY, p.z, q.x, chestY, q.z, this.npc.motor.body);
    }
    const facing = this.npc.motor.yaw;
    const angle = Math.abs(wrapAngle(Math.atan2(dx, dz) - facing));
    a.see(
      dt,
      {
        lineOfSight: this.los,
        distance: d,
        angle,
        crouched: foe.crouched,
        speed: foe.speed,
        light: this.world.light(),
      },
      q.x,
      q.y,
      q.z,
    );
    // Footsteps.
    if (!a.spotted && d < footstepRange(foe.speed, foe.crouched)) a.hear(q.x, q.y, q.z, 0.4);
    if (a.spotted && this.state !== 'combat') this.enterCombat();
    if (a.visible) this.squad?.alert(this, q.x, q.y, q.z);
  }

  private enterCombat(): void {
    if (this.state === 'combat' || !this.fighting) return;
    this.state = 'combat';
    this.tactic = null;
    this.decideTimer = this.rng.range(0.05, 0.3);
    const a = this.awareness;
    if (a.known) this.squad?.alert(this, a.last.x, a.last.y, a.last.z);
  }

  // ---- states ------------------------------------------------------------------------------------

  private stepIdle(dt: number, foe: CombatTarget | null): void {
    void foe;
    this.wantCrouch = false;
    this.moveSpeed = 'walk';
    const a = this.awareness;
    this.npc.aim.aiming = a.level > 0.45;
    this.npc.aim.pitch = 0;
    // Suspicious: stop and turn toward what was glimpsed.
    if (a.level > 0.3 && a.known) {
      this.stop();
      this.faceYaw = this.yawTo(a.last.x, a.last.z);
      return;
    }
    // Patrol: walk the beat, pausing at each end.
    const beat = this.patrol;
    if (beat.length === 0) {
      this.faceYaw = this.home.yaw;
      return;
    }
    if (!this.arrived()) {
      this.faceYaw = null;
      return;
    }
    this.patrolWait -= dt;
    const here = beat[this.patrolIndex];
    if (here) this.faceYaw = this.home.yaw + Math.sin(this.patrolWait * 0.9) * 0.6;
    if (this.patrolWait > 0) return;
    this.patrolIndex = (this.patrolIndex + 1) % beat.length;
    this.patrolWait = this.rng.range(2, 4.5);
    const next = beat[this.patrolIndex];
    if (next && !this.goTo(next.x, next.z, 'walk')) beat.splice(this.patrolIndex, 1);
  }

  /** Patrol points walked while nothing is going on (empty: stand guard). */
  readonly patrol: Waypoint[] = [];
  private patrolIndex = 0;
  private patrolWait = 0;

  private stepInvestigate(dt: number, foe: CombatTarget | null): void {
    void foe;
    const a = this.awareness;
    this.investigateTimer -= dt;
    this.npc.aim.aiming = true;
    if (this.investigateTimer <= 0) {
      this.state = 'idle';
      a.reset();
      this.goTo(this.home.x, this.home.z, 'walk');
      return;
    }
    if (a.heard && a.known) {
      a.heard = false;
      this.goTo(a.last.x, a.last.z, 'walk');
    }
    if (this.arrived()) this.faceYaw = this.home.yaw + Math.sin(this.investigateTimer * 0.8) * 1.4;
    else this.faceYaw = null;
  }

  private stepCombat(dt: number, foe: CombatTarget | null): void {
    const a = this.awareness;
    this.decideTimer -= dt;
    if (this.decideTimer <= 0) {
      this.decideTimer = DECIDE_EVERY + this.rng.range(-0.15, 0.2);
      this.decide();
    }
    // Stuck while moving: give the destination up.
    if (!this.arrived()) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.4) {
        const p = this.npc.motor.position;
        const moved = Math.hypot(p.x - this.stuckFrom.x, p.z - this.stuckFrom.z);
        this.stuckTimer = 0;
        this.stuckFrom.x = p.x;
        this.stuckFrom.z = p.z;
        if (moved < 0.35) {
          this.counters.stuck++;
          if (this.cover) this.markBad(this.cover);
          this.cover = null;
          this.inCover = false;
          this.stop();
          this.decideTimer = 0;
        }
      }
    } else this.stuckTimer = 0;
    switch (this.tactic) {
      case 'cover':
      case 'flank':
      case 'retreat':
        this.stepMoveToCover(dt);
        break;
      case 'peek':
        this.stepPeek(dt, foe);
        break;
      case 'grenade':
        this.stepGrenade(dt, foe);
        break;
      case 'rush':
        this.stepRush(foe);
        break;
      case 'search':
        this.stepSearch(dt);
        break;
      case 'arrest':
        this.stepArrest();
        break;
      case 'shoot':
        this.stop();
        this.wantCrouch = this.def.melee ? false : this.sinceHit > 2;
        break;
      case 'surrender':
      case null:
        break;
    }
    // Face the target when it can be seen (or its last known spot while not running).
    if (a.known && (a.visible || this.arrived() || this.tactic === 'peek'))
      this.faceYaw = this.yawTo(a.last.x, a.last.z);
    else if (!this.arrived()) this.faceYaw = a.visible ? this.yawTo(a.last.x, a.last.z) : null;
  }

  /** Utility decision inside the combat state. */
  private decide(): void {
    // Committed while running to a chosen spot (unless just hit, or nerve breaking mid-advance).
    const t = this.tactic;
    if ((t === 'cover' || t === 'flank' || t === 'retreat') && !this.arrived() && this.sinceHit > 0.4) {
      if (t === 'retreat' || !this.morale.breaking) return;
    }
    const npc = this.npc;
    const a = this.awareness;
    const p = npc.motor.position;
    const c = this.ctx;
    const foe = this.foe();
    c.health = clamp01(npc.health / npc.maxHealth);
    c.morale = this.morale.value;
    // AI fighters carry plenty of ammunition.
    c.ammo = 1;
    c.distance = a.known ? Math.hypot(a.last.x - p.x, a.last.z - p.z) : 99;
    c.range = this.def.range;
    c.targetVisible = a.visible;
    c.sinceSeen = a.sinceSeen;
    c.targetHidden = a.spotted && !a.visible ? a.sinceSeen : 0;
    c.inCover = this.inCover && this.coverStillGood();
    c.suppressed = this.suppression;
    c.grenades = this.grenades;
    c.grenadeCooldown = this.squad?.grenadeCooldown ?? 0;
    c.allies = this.aliveAllies();
    c.flankers = (this.squad?.flankers ?? 0) - (this.tactic === 'flank' ? 1 : 0);
    c.aggressive = this.def.aggressive;
    c.melee = this.def.melee;
    c.surrenders = this.def.surrenders;
    c.arrest = !this.lethal;
    c.allyNearTarget = false;
    if (a.known)
      for (const m of this.squad?.members ?? []) {
        if (m === this || !m.alive) continue;
        const q = m.npc.motor.position;
        if (Math.hypot(q.x - a.last.x, q.z - a.last.z) < 7) c.allyNearTarget = true;
      }
    // Options that need cover lookups (only evaluated when they could matter).
    c.coverAvailable = !c.inCover && a.known && this.findCover('hold', false) !== null;
    c.flankAvailable = c.targetHidden > 3 && a.known && this.findCover('flank', false) !== null;
    scoreTactics(c, this.scores);
    const next = chooseTactic(this.scores, this.tactic);
    if (next !== this.tactic) this.begin(next, foe);
  }

  private begin(t: Tactic | null, foe: CombatTarget | null): void {
    const prev = this.tactic;
    if (prev === 'flank' && this.squad) this.squad.flankers = Math.max(0, this.squad.flankers - 1);
    this.tactic = t;
    this.phaseTimer = 0;
    const a = this.awareness;
    switch (t) {
      case 'cover': {
        const p = this.findCover('hold', true);
        if (!p) {
          this.tactic = 'shoot';
          return;
        }
        this.takeCover(p, 'run');
        return;
      }
      case 'flank': {
        const p = this.findCover('flank', true);
        if (!p) {
          this.tactic = this.inCover ? 'peek' : 'shoot';
          return;
        }
        if (this.squad) this.squad.flankers++;
        const q = this.npc.motor.position;
        this.flankFrom = bearingFrom(a.last.x, a.last.z, q.x, q.z);
        this.counters.flanksStarted++;
        this.takeCover(p, 'sprint');
        return;
      }
      case 'retreat': {
        this.counters.retreats++;
        const p = this.findCover('retreat', true);
        if (p) this.takeCover(p, 'sprint');
        else {
          // Nowhere to hide: run away from the target (the first reachable direction and distance).
          const q = this.npc.motor.position;
          const away = this.yawTo(a.last.x, a.last.z) + Math.PI;
          this.cover = null;
          this.inCover = false;
          search: for (const d of [25, 15, 8])
            for (const off of [0, 0.6, -0.6, 1.2, -1.2])
              if (this.goTo(q.x + Math.sin(away + off) * d, q.z + Math.cos(away + off) * d, 'sprint'))
                break search;
        }
        return;
      }
      case 'peek':
        this.exposed = false;
        this.phaseTimer = this.rng.range(0.4, 1.2);
        return;
      case 'grenade':
        this.stop();
        this.grenadeTimer = 0;
        this.npc.animator.playAction('throw', 0.5);
        return;
      case 'rush':
        this.counters.rushes++;
        this.cover = null;
        this.inCover = false;
        return;
      case 'search':
        this.cover = null;
        this.inCover = false;
        this.searchTimer = 0;
        if (a.known) this.goTo(a.last.x, a.last.z, 'run');
        return;
      case 'arrest':
        this.cover = null;
        this.inCover = false;
        this.exposed = false;
        this.wantCrouch = false;
        return;
      case 'surrender':
        this.surrender();
        return;
      case 'shoot':
      case null:
        this.stop();
        return;
    }
    void foe;
  }

  private takeCover(p: CoverPoint, speed: MoveSpeed): void {
    this.cover = p;
    this.inCover = false;
    this.exposed = false;
    this.wantCrouch = false;
    if (!this.goTo(p.x, p.z, speed)) {
      if (!this.world.planner.busy) this.markBad(p);
      this.cover = null;
    }
  }

  private stepMoveToCover(dt: number): void {
    void dt;
    const p = this.cover;
    if (!p) {
      // Retreating with no cover: just run (and stop when there).
      if (this.arrived() && this.tactic === 'retreat') this.tactic = 'shoot';
      return;
    }
    if (!this.arrived()) {
      this.wantCrouch = false;
      return;
    }
    this.inCover = true;
    this.counters.coverTaken++;
    if (this.tactic === 'flank') {
      const a = this.awareness;
      const q = this.npc.motor.position;
      const turn = Math.abs(wrapAngle(bearingFrom(a.last.x, a.last.z, q.x, q.z) - this.flankFrom));
      if (turn > 0.5) this.counters.flanksCompleted++;
      if (this.squad) this.squad.flankers = Math.max(0, this.squad.flankers - 1);
    }
    this.tactic = 'peek';
    this.exposed = false;
    this.phaseTimer = this.rng.range(0.3, 0.9);
  }

  /** In cover: hide (crouched / behind the wall), then expose and shoot, and again. */
  private stepPeek(dt: number, foe: CombatTarget | null): void {
    const p = this.cover;
    if (!p) {
      this.tactic = null;
      this.decideTimer = 0;
      return;
    }
    this.phaseTimer -= dt;
    const w = this.weapon;
    if (this.phaseTimer <= 0) {
      if (this.exposed) {
        this.exposed = false;
        this.phaseTimer = this.rng.range(0.8, 1.8) + this.suppression * 1.6;
        if (!this.coverStillGood()) {
          this.markBad(p);
          this.cover = null;
          this.inCover = false;
          this.tactic = null;
          this.decideTimer = 0;
          return;
        }
      } else if (w.reloading > 0 || (w.mag === 0 && w.def.kind === 'firearm')) {
        this.phaseTimer = 0.4;
      } else {
        this.exposed = true;
        this.phaseTimer = this.rng.range(1.2, 2.6) * (1 - this.suppression * 0.5);
      }
    }
    if (this.exposed) {
      this.wantCrouch = false;
      if (p.low) this.goTo(p.x, p.z, 'walk');
      else this.goTo(p.x + p.px, p.z + p.pz, 'walk');
    } else {
      this.wantCrouch = p.low;
      this.goTo(p.x, p.z, 'walk');
    }
    void foe;
  }

  private stepGrenade(dt: number, foe: CombatTarget | null): void {
    void foe;
    this.grenadeTimer += dt;
    if (this.grenadeTimer < 0.3 || this.grenadeTimer > 1) {
      if (this.grenadeTimer > 0.9) {
        this.tactic = null;
        this.decideTimer = 0;
      }
      return;
    }
    this.grenadeTimer = 1;
    const a = this.awareness;
    const p = this.npc.motor.position;
    // Released above the right shoulder, a little in front.
    const yaw = this.npc.motor.yaw;
    const hx = p.x + Math.sin(yaw) * 0.4 - Math.cos(yaw) * 0.2;
    const hz = p.z + Math.cos(yaw) * 0.4 + Math.sin(yaw) * 0.2;
    const hy = p.y + 1.7;
    const errX = this.rng.range(-1.5, 1.5);
    const errZ = this.rng.range(-1.5, 1.5);
    solveThrow(hx, hy, hz, a.last.x + errX, a.last.y + 0.1, a.last.z + errZ, 15, this.throwVel);
    const def = this.grenadeDef;
    if (def) {
      this.world.combat.projectiles.throw(
        def,
        hx,
        hy,
        hz,
        this.throwVel.x,
        this.throwVel.y,
        this.throwVel.z,
        this.target.id,
        this.target.faction,
      );
      this.grenades--;
      this.counters.grenades++;
      if (this.squad) this.squad.grenadeCooldown = 9;
    }
  }

  /** The grenade definition to throw (set by the manager). */
  grenadeDef: WeaponDef | null = null;

  private stepRush(foe: CombatTarget | null): void {
    const a = this.awareness;
    if (!a.known) return;
    const p = this.npc.motor.position;
    const d = Math.hypot(a.last.x - p.x, a.last.z - p.z);
    const keep = this.def.melee ? this.def.range * 0.7 : Math.max(3, this.def.range * 0.5);
    this.wantCrouch = false;
    if (d > keep) {
      const step = Math.min(d - keep + 0.5, 12);
      const yaw = this.yawTo(a.last.x, a.last.z);
      this.goTo(p.x + Math.sin(yaw) * step, p.z + Math.cos(yaw) * step, d > 8 ? 'sprint' : 'run');
    } else this.stop();
    void foe;
  }

  /** Arrest orders: walk up to arm's length of the target, weapon raised, and hold there. */
  private stepArrest(): void {
    const a = this.awareness;
    this.wantCrouch = false;
    if (!a.known) return;
    const p = this.npc.motor.position;
    const d = Math.hypot(a.last.x - p.x, a.last.z - p.z);
    const keep = ARREST_REACH;
    if (d > keep + 0.35) {
      const yaw = this.yawTo(a.last.x, a.last.z);
      const step = Math.min(d - keep, 14);
      const speed: MoveSpeed = d > 12 ? 'sprint' : d > 4 ? 'run' : 'walk';
      if (!this.goTo(p.x + Math.sin(yaw) * step, p.z + Math.cos(yaw) * step, speed))
        this.goTo(a.last.x, a.last.z, speed);
    } else this.stop();
  }

  private stepSearch(dt: number): void {
    const a = this.awareness;
    this.searchTimer += dt;
    this.wantCrouch = false;
    if (this.arrived() && this.searchTimer > 1) {
      const p = this.npc.motor.position;
      if (this.searchTimer > 16) {
        // Gave up: back to guarding.
        this.state = 'investigate';
        this.investigateTimer = 10;
        this.tactic = null;
        return;
      }
      const angle = this.rng.range(0, Math.PI * 2);
      this.goTo(a.last.x + Math.sin(angle) * 6, a.last.z + Math.cos(angle) * 6, 'walk');
      void p;
    }
  }

  /** Gives up the fight: hands up, no longer a threat (the squad sees it). */
  surrender(): void {
    if (!this.alive || this.state === 'surrendered') return;
    this.state = 'surrendered';
    this.tactic = null;
    this.stop();
    this.wantCrouch = false;
    this.npc.aim.handsUp = true;
    this.npc.aim.aiming = false;
    this.held.setModel(null);
    const p = this.npc.motor.position;
    for (const m of this.squad?.members ?? []) {
      if (m === this) continue;
      const q = m.npc.motor.position;
      m.allyDown(Math.hypot(q.x - p.x, q.z - p.z), true);
    }
  }

  private die(): void {
    if (this.tactic === 'flank' && this.squad) this.squad.flankers = Math.max(0, this.squad.flankers - 1);
    this.state = 'dead';
    this.tactic = null;
    this.held.setModel(null);
    this.npc.controller = null;
    const p = this.npc.motor.position;
    for (const m of this.squad?.members ?? []) {
      if (m === this) continue;
      const q = m.npc.motor.position;
      m.allyDown(Math.hypot(q.x - p.x, q.z - p.z), false);
    }
  }

  // ---- shooting ----------------------------------------------------------------------------------

  /** Trigger discipline: bursts at a visible target once the aim has settled. */
  private fireControl(dt: number, foe: CombatTarget | null): void {
    const npc = this.npc;
    const w = this.weapon;
    const def = w.def;
    const a = this.awareness;
    const t = this.trigger;
    t.pressed = false;
    t.held = false;
    t.reload = false;
    const combat = this.state === 'combat' && foe !== null && foe.alive;
    const exposedEnough = this.tactic !== 'peek' || this.exposed;
    const canShoot =
      combat &&
      a.visible &&
      exposedEnough &&
      this.lethal &&
      this.tactic !== 'grenade' &&
      this.tactic !== 'surrender' &&
      this.tactic !== 'arrest' &&
      (this.tactic !== 'retreat' || this.rng.chance(0.3));
    npc.aim.aiming =
      this.state === 'investigate' ||
      (combat &&
        (canShoot ||
          this.tactic === 'peek' ||
          this.tactic === 'shoot' ||
          (this.tactic === 'arrest' && a.known && a.sinceSeen < 3)));
    npc.aim.handsUp = this.state === 'surrendered';
    if (foe) {
      const p = npc.motor.position;
      const q = foe.view.root.position;
      const dy = q.y + foe.height * 0.6 - (p.y + 1.45);
      npc.aim.pitch = Math.atan2(dy, Math.hypot(q.x - p.x, q.z - p.z) || 1);
    }
    if (canShoot) this.aimTime += dt;
    else this.aimTime = 0;
    if (canShoot && foe) {
      const p = npc.motor.position;
      const q = foe.view.root.position;
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (def.kind === 'melee') {
        this.burstPause -= dt;
        t.pressed =
          this.burstPause <= 0 &&
          d < this.def.range + 0.4 &&
          Math.abs(wrapAngle(this.yawTo(q.x, q.z) - npc.motor.yaw)) < 0.6;
      } else if (this.aimTime > this.def.reaction && d < def.range) {
        if (def.fireMode === 'auto') {
          if (this.burstPause > 0) this.burstPause -= dt;
          else {
            if (this.burstLeft <= 0) this.burstLeft = this.rng.int(3, 7);
            t.held = true;
          }
        } else {
          this.burstPause -= dt;
          if (this.burstPause <= 0) {
            t.pressed = true;
            this.burstPause = shotInterval(def) * this.rng.range(1.3, 2.2);
          }
        }
      }
    }
    if (w.mag === 0 && w.reloading === 0 && def.kind === 'firearm') t.reload = true;
    const r = w.update(dt, t, 9999, this.result);
    if (r.reloadStarted)
      npc.animator.playAction(def.hold === 'pistol' ? 'reloadPistol' : 'reloadRifle', def.reload);
    if (r.shots > 0 && foe) {
      for (let i = 0; i < r.shots; i++) this.fireShot(foe);
      if (def.fireMode === 'auto') {
        this.burstLeft -= r.shots;
        if (this.burstLeft <= 0) this.burstPause = this.rng.range(0.35, 0.9);
      }
    }
    if (r.strikeStarted) {
      npc.animator.playAction(
        r.strikeStarted.clip as 'jab',
        r.strikeStarted.windup + r.strikeStarted.active + r.strikeStarted.recover,
      );
      const gap = this.def.strikeGap;
      if (gap) this.burstPause = this.rng.range(gap[0], gap[1]);
    }
    if (r.strike) {
      const p = npc.motor.position;
      this.world.combat.melee.swing({
        attacker: this.target,
        faction: this.target.faction,
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: npc.motor.yaw,
        height: this.target.height,
        strike: r.strike,
        weapon: def.id,
        damageScale: this.def.damageScale,
        knockdown: this.def.knocksDown,
      });
    }
  }

  private fireShot(foe: CombatTarget): void {
    const npc = this.npc;
    const def = this.weapon.def;
    const p = npc.motor.position;
    const q = foe.view.root.position;
    const s = this.target.height / 1.8;
    const ox = p.x;
    const oy = p.y + (npc.motor.crouched ? 0.95 : 1.42) * s;
    const oz = p.z;
    const ty = q.y + (foe.down ? 0.3 : foe.crouched ? 0.75 : 1.2) * (foe.height / 1.8);
    let dx = q.x - ox;
    let dy = ty - oy;
    let dz = q.z - oz;
    const d = Math.hypot(dx, dy, dz) || 1;
    dx /= d;
    dy /= d;
    dz /= d;
    // Aim error: accuracy, distance, both sides moving, aim still settling, under fire.
    const settle = 1 + 1.5 * Math.max(0, 1 - this.aimTime / (this.def.reaction + 0.7));
    let err = this.def.accuracy * (1 + d / 35) * settle * (1 + this.suppression);
    if (foe.speed > 2) err *= 1.5;
    if (npc.motor.speed > 1) err *= 1.8;
    const mods = this.mods;
    mods.aiming = true;
    mods.speed = npc.motor.speed;
    mods.crouched = npc.motor.crouched;
    mods.airborne = false;
    const weaponSpread = spreadAngle(def.spread, this.weapon.bloom, mods);
    const req = this.shot;
    req.weapon = def;
    req.shooter = this.target;
    req.faction = this.target.faction;
    req.ox = ox;
    req.oy = oy;
    req.oz = oz;
    req.dx = dx;
    req.dy = dy;
    req.dz = dz;
    req.spread = Math.hypot(weaponSpread, err * DEG2RAD);
    const m = this.held.mesh.visible ? this.held.muzzle : null;
    req.mx = m ? m.x : ox + dx * 0.6;
    req.my = m ? m.y : oy + dy * 0.6;
    req.mz = m ? m.z : oz + dz * 0.6;
    req.damageScale = this.def.damageScale;
    req.tracer = true;
    const summary = this.world.combat.gunfire.fire(req);
    this.counters.shots++;
    npc.animator.recoil(def.recoil.kick * 0.8);
    if (summary.hits > 0) this.morale.hitTarget();
  }

  // ---- cover and movement --------------------------------------------------------------------------

  /** Best valid cover point for a purpose (validated by rays), or null. */
  findCover(mode: CoverMode, validate: boolean): CoverPoint | null {
    const a = this.awareness;
    if (!a.known) return null;
    const p = this.npc.motor.position;
    const s = this.search;
    s.mode = mode;
    s.x = p.x;
    s.z = p.z;
    s.tx = a.last.x;
    s.tz = a.last.z;
    s.range = this.def.range;
    s.maxTravel = mode === 'hold' ? 22 : 34;
    s.avoidBearing = this.squadBearing(a.last.x, a.last.z);
    const list = this.candidates;
    list.length = 0;
    this.world.coverNear(p.x, p.z, s.maxTravel + 2, list);
    rankCover(list, s, validate ? 6 : 3, this.ranked, this.scratch);
    for (const i of this.ranked) {
      const c = list[i];
      if (this.badCover.includes(c) || this.squad?.claimed(this, c.x, c.z)) continue;
      if (Math.abs(c.y - p.y) > 2) continue;
      if (!validate) return c;
      if (!this.validCover(c, mode)) continue;
      if (this.planRoute(p.x, p.y, p.z, c.x, c.z) > 0) return c;
      // Out of planning budget this tick: try again at the next decision.
      if (this.world.planner.busy) return null;
      this.markBad(c);
    }
    return null;
  }

  /** Rays: protected from the target, can see it when peeking, and can be reached. */
  private validCover(c: CoverPoint, mode: CoverMode): boolean {
    const a = this.awareness;
    const scan = this.world.combat.hitscan;
    const tx = a.last.x;
    const ty = a.last.y + 1.55;
    const tz = a.last.z;
    const hideY = c.y + (c.low ? 0.8 : 1.3);
    if (scan.clear(tx, ty, tz, c.x, hideY, c.z)) return false;
    if (mode !== 'retreat') {
      const peekX = c.x + c.px;
      const peekZ = c.z + c.pz;
      if (!scan.clear(tx, a.last.y + 1.2, tz, peekX, c.y + 1.45, peekZ)) return false;
    }
    return true;
  }

  /** Is the held cover point still protecting from where the target is now? */
  private coverStillGood(): boolean {
    const c = this.cover;
    const a = this.awareness;
    if (!c || !a.known) return false;
    return !this.world.combat.hitscan.clear(
      a.last.x,
      a.last.y + 1.55,
      a.last.z,
      c.x,
      c.y + (c.low ? 0.8 : 1.3),
      c.z,
    );
  }

  private markBad(c: CoverPoint): void {
    this.badCover.push(c);
    this.badCoverTimer = 10;
  }

  /** Bearing (from the target) of the squad's other fighters — flanking goes elsewhere. */
  private squadBearing(tx: number, tz: number): number {
    let sx = 0;
    let sz = 0;
    let n = 0;
    for (const m of this.squad?.members ?? [this]) {
      if (!m.fighting) continue;
      const q = m.npc.motor.position;
      sx += q.x;
      sz += q.z;
      n++;
    }
    if (n === 0) return 0;
    return bearingFrom(tx, tz, sx / n, sz / n);
  }

  /** Sets a route to (x, z); returns false when it cannot be reached. */
  private goTo(x: number, z: number, speed: MoveSpeed): boolean {
    this.moveSpeed = speed;
    const last = this.route[this.route.length - 1];
    if (last && this.routeIndex < this.route.length && Math.hypot(last.x - x, last.z - z) < 0.2) return true;
    const p = this.npc.motor.position;
    if (Math.hypot(p.x - x, p.z - z) < ARRIVE) {
      this.stop();
      return true;
    }
    return this.planRoute(p.x, p.y, p.z, x, z, true) > 0;
  }

  /**
   * Plans a route (grid A* around obstacles, straightened). Returns the number of legs (0 =
   * unreachable). With `apply` the route is followed.
   */
  private planRoute(fx: number, fy: number, fz: number, x: number, z: number, apply = false): number {
    // A route to this spot was just planned from (about) here: use it.
    const fresh =
      this.planned.length > 0 &&
      Math.hypot(this.plannedGoal.x - x, this.plannedGoal.z - z) < 0.05 &&
      Math.hypot(this.plannedFrom.x - fx, this.plannedFrom.z - fz) < 0.5;
    if (!fresh) {
      if (!this.world.planner.plan(fx, fy, fz, x, z, this.planned)) return 0;
      this.plannedGoal.x = x;
      this.plannedGoal.z = z;
      this.plannedFrom.x = fx;
      this.plannedFrom.z = fz;
    }
    if (apply) {
      this.route.length = 0;
      for (const w of this.planned) this.route.push({ x: w.x, z: w.z });
      this.routeIndex = 0;
      const p = this.npc.motor.position;
      this.stuckFrom.x = p.x;
      this.stuckFrom.z = p.z;
      this.stuckTimer = 0;
    }
    return this.planned.length;
  }

  private stop(): void {
    this.route.length = 0;
    this.routeIndex = 0;
  }

  private arrived(): boolean {
    return this.routeIndex >= this.route.length;
  }

  /** A body-sized sweep at waist height finds the way clear. */
  private clearAhead(x: number, y: number, z: number, yaw: number, distance: number): boolean {
    const free = this.world.physics.castSphere(
      x,
      y + 0.9,
      z,
      Math.sin(yaw),
      0,
      Math.cos(yaw),
      0.3,
      distance,
      WALK_GROUPS,
      this.npc.motor.body,
    );
    return free >= distance - 0.05;
  }

  private yawTo(x: number, z: number): number {
    const p = this.npc.motor.position;
    return Math.atan2(x - p.x, z - p.z);
  }

  private aliveAllies(): number {
    let n = 0;
    for (const m of this.squad?.members ?? []) if (m !== this && m.fighting) n++;
    return n;
  }

  /** The original weapon (for respawn / probes). */
  get weaponDef(): WeaponDef {
    return this.def0;
  }
}
