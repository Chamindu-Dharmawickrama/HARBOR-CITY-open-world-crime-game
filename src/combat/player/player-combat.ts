import * as THREE from 'three';
import type { AimStyle, CarryStyle } from '../../characters/anim/animator';
import type { PlayerCharacter } from '../../characters/player/player-character';
import type { PlayerCameraSystem, PlayerPresentation } from '../../characters/player/player-systems';
import type { EventBus, GameEvents } from '../../core/events';
import type { ButtonAction } from '../../core/input/actions';
import type { InputSystem } from '../../core/input/input-system';
import { wrapAngle } from '../../core/math';
import type { Rng } from '../../core/rng';
import type { FixedContext, RenderContext } from '../../ecs/scheduler';
import { LOCK_ON, lockScore, switchLockTarget, type LockCandidate } from '../aim/lock-on';
import type { CombatWorld } from '../combat-world';
import { emptyShotRequest, type ShotRequest, type ShotSummary } from '../gunfire';
import { emptyShotHit } from '../hitscan';
import { sampleArc } from '../projectiles/ballistics';
import type { CombatTarget } from '../targets';
import type { PlayerTarget } from '../target-adapters';
import { HeldWeapon } from '../weapons/held-weapon';
import { Inventory } from '../weapons/inventory';
import { RecoilState } from '../weapons/recoil';
import { emptySpreadModifiers, spreadAngle } from '../weapons/spread';
import { shotInterval, type HoldStyle, type WeaponDef, type WeaponSlot } from '../weapons/weapon-def';
import { emptyTickResult, THROW_WINDUP, type TriggerInput, type WeaponState } from '../weapons/weapon-state';

/** Where the player's bullets start, above the feet of someone 1.8 m tall (m): with a scope, at the eye. */
export const SHOT_HEIGHT = { chest: 1.42, scope: 1.62 } as const;

const SLOT_ACTIONS: readonly (readonly [ButtonAction, WeaponSlot])[] = [
  ['slot1', 1],
  ['slot2', 2],
  ['slot3', 3],
  ['slot4', 4],
  ['slot5', 5],
  ['slot6', 6],
  ['slot7', 7],
];

const AIM_STYLE: Record<HoldStyle, AimStyle> = {
  unarmed: 'unarmed',
  melee: 'melee',
  pistol: 'pistol',
  rifle: 'rifle',
  throw: 'throw',
};
const CARRY: Record<HoldStyle, CarryStyle> = {
  unarmed: 'none',
  melee: 'melee',
  pistol: 'pistol',
  rifle: 'rifle',
  throw: 'none',
};

/** Player aim options (settings). */
export interface AimOptions {
  /** Gamepad aiming locks onto targets. */
  lockOn: boolean;
  /** Mouse aiming slows down over targets. */
  softAssist: boolean;
}

/** What the HUD shows about the player's weapon (read each frame). */
export interface PlayerCombatView {
  weapon: WeaponDef;
  mag: number;
  reserve: number;
  reloading: number;
  /** Crosshair cone half-angle (rad) and whether to show it. */
  spread: number;
  crosshair: boolean;
  scoped: boolean;
  /** Seconds since the last hit / kill by the player (for hit markers). */
  sinceHit: number;
  sinceKill: number;
  lastHeadshot: boolean;
  /** Locked target's aim point (world) or null. */
  lock: THREE.Vector3 | null;
}

/** Someone this close is punched whichever way the camera looks (m). */
const STRIKE_CLOSE = 1.7;
const camForward = new THREE.Vector3();
const shotDir = new THREE.Vector3();
const origin = new THREE.Vector3();
const point = new THREE.Vector3();
const throwVel = new THREE.Vector3();

/**
 * The player's weapons: switching (number keys, wheel, D-pad), reloads, firing from the crosshair
 * (bullets leave the chest toward the point under the crosshair, so cover between gun and target
 * counts), spread and bloom from stance and movement, camera recoil, melee combos that turn to
 * the nearest target, throws with a trajectory preview, gamepad lock-on and optional mouse assist.
 */
export class PlayerCombat {
  readonly inventory: Inventory;
  readonly held: HeldWeapon;
  readonly recoil = new RecoilState();
  readonly options: AimOptions = { lockOn: true, softAssist: false };
  readonly stats = { shots: 0, hits: 0, headshots: 0, kills: 0, strikes: 0, meleeHits: 0, throws: 0 };
  /** Last shot / strike result (tests and probes). */
  lastHit: { target: number; zone: string; damage: number; killed: boolean; weapon: string } | null = null;
  lockTarget: CombatTarget | null = null;
  readonly view: PlayerCombatView;
  private readonly result = emptyTickResult();
  private readonly trigger: TriggerInput = { pressed: false, held: false, reload: false };
  private readonly mods = emptySpreadModifiers();
  private readonly shot: ShotRequest;
  /** Throw trajectory preview (dashed line). */
  readonly arc: THREE.Line;
  private readonly arcPoints = new Float32Array(48 * 3);
  /** Seconds the player keeps facing the crosshair after firing. */
  private firing = 0;
  private pumpIn = -1;
  private lockLostTime = 0;
  private flickArmed = true;
  private readonly lockPoint = new THREE.Vector3();
  private readonly candidates: LockCandidate[] = [];
  private readonly candidateTargets: CombatTarget[] = [];
  private lastChanges = -1;

  constructor(
    private readonly player: PlayerCharacter,
    private readonly presentation: PlayerPresentation,
    private readonly camera: PlayerCameraSystem,
    private readonly input: InputSystem,
    private readonly combat: CombatWorld,
    readonly self: PlayerTarget,
    private readonly sceneCamera: THREE.PerspectiveCamera,
    private readonly bus: EventBus<GameEvents>,
    private readonly rng: Rng,
    fists: WeaponDef,
    scene: THREE.Scene,
    /** True while the vehicle layer owns the player (getting in, driving, getting out). */
    private readonly busy: () => boolean,
  ) {
    this.inventory = new Inventory(fists);
    this.held = new HeldWeapon(combat.weaponMaterial);
    scene.add(this.held.mesh);
    this.shot = emptyShotRequest(fists);
    this.view = {
      weapon: fists,
      mag: 0,
      reserve: 0,
      reloading: 0,
      spread: 0,
      crosshair: false,
      scoped: false,
      sinceHit: 99,
      sinceKill: 99,
      lastHeadshot: false,
      lock: null,
    };
    const arcGeometry = new THREE.BufferGeometry();
    arcGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.arcPoints, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.arc = new THREE.Line(
      arcGeometry,
      new THREE.LineDashedMaterial({
        color: 0xffe0a0,
        dashSize: 0.25,
        gapSize: 0.18,
        transparent: true,
        opacity: 0.85,
      }),
    );
    this.arc.frustumCulled = false;
    this.arc.visible = false;
    scene.add(this.arc);
    camera.lookOffset = (dt, out) => this.recoil.consume(dt, this.inventory.current.def.recoil.recovery, out);
  }

  get weapon(): WeaponState {
    return this.inventory.current;
  }

  /** The weapon is put away (cutscenes: nobody talks to their family with a bat in hand). */
  holstered = false;

  /** Can the player use weapons right now? */
  get armedState(): boolean {
    const p = this.player;
    const mode = p.motor.mode;
    return (
      !this.holstered &&
      p.alive &&
      !p.seated &&
      !p.placing &&
      !p.knockedDown &&
      !this.busy() &&
      (mode === 'ground' || mode === 'air')
    );
  }

  give(def: WeaponDef, rounds: number, equip: boolean): void {
    this.inventory.give(def, rounds);
    if (equip) this.inventory.equip(def.id);
  }

  fixedUpdate(ctx: FixedContext): void {
    const dt = ctx.dt;
    const player = this.player;
    const input = this.input;
    const inv = this.inventory;
    this.recoil.step(dt);
    this.view.sinceHit += dt;
    this.view.sinceKill += dt;
    this.firing = Math.max(0, this.firing - dt);
    const usable = this.armedState && player.controlsEnabled;
    if (usable) {
      // Weapon selection.
      if (input.pressed('nextWeapon')) inv.cycle(1);
      else if (input.pressed('prevWeapon')) inv.cycle(-1);
      for (const [action, slot] of SLOT_ACTIONS) if (input.pressed(action)) inv.selectSlot(slot);
    }
    if (inv.changes !== this.lastChanges) this.onSwitched();
    const w = inv.current;
    const def = w.def;
    const t = this.trigger;
    t.pressed = usable && input.pressed('fire');
    t.held = usable && input.down('fire');
    t.reload = usable && input.pressed('reload');
    const r = w.update(dt, t, inv.reserve(def.ammo), this.result);
    if (r.loaded > 0) inv.take(def.ammo, r.loaded);
    const anim = this.presentation.animator;
    if (r.reloadStarted) anim.playAction(def.hold === 'pistol' ? 'reloadPistol' : 'reloadRifle', def.reload);
    if (r.shots > 0) {
      for (let i = 0; i < r.shots; i++) this.fireShot(w);
      this.firing = 0.9;
      if (def.fireMode === 'pump' || def.fireMode === 'bolt') this.pumpIn = 0.16;
    }
    if (this.pumpIn >= 0) {
      this.pumpIn -= dt;
      if (this.pumpIn < 0 && w.mag > 0) anim.playAction('pump', Math.min(0.55, shotInterval(def) * 0.6));
    }
    if (r.strikeStarted) {
      this.stats.strikes++;
      this.faceStrikeTarget(r.strikeStarted.reach);
      anim.playAction(
        r.strikeStarted.clip as 'jab',
        r.strikeStarted.windup + r.strikeStarted.active + r.strikeStarted.recover,
      );
      this.firing = 0.5;
    }
    if (r.strike) {
      const m = player.motor;
      const p = m.position;
      const hit = this.combat.melee.swing({
        attacker: this.self,
        faction: 'player',
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: m.yaw,
        height: this.self.height,
        strike: r.strike,
        weapon: def.id,
      });
      if (hit) {
        this.stats.meleeHits++;
        this.markHit(hit, 'torso', r.strike.damage, !hit.alive, def.id, false);
      }
    }
    if (r.throwStarted) {
      // The clip releases at ≈ 0.6 of its length.
      anim.playAction('throw', THROW_WINDUP / 0.6);
      this.firing = 0.8;
    }
    if (r.thrown) this.throwProjectile(def);
    player.faceCamera = usable && this.firing > 0 && def.kind !== 'melee';
    // Presentation: pose styles, raised weapon while firing.
    const pres = this.presentation;
    pres.aimStyle = AIM_STYLE[def.hold];
    pres.carry = this.holstered ? 'none' : CARRY[def.hold];
    pres.raiseWeapon = usable && this.firing > 0 && def.kind !== 'melee';
    this.updateView(w, usable);
  }

  /** Render (after the player's pose): weapon placement, IK, lock-on, assist, throw arc. */
  renderUpdate(ctx: RenderContext): void {
    const player = this.player;
    const pres = this.presentation;
    const def = this.inventory.current.def;
    const visible = this.armedState && pres.view.root.visible && player.motor.mode !== 'swim';
    this.held.setVisible(visible);
    const scale = this.self.height / 1.8;
    if (visible) {
      const anim = pres.animator;
      const acting = anim.actionName;
      const aim = anim.aimBlend;
      const twoHanded = def.hold === 'rifle' || def.hold === 'pistol';
      const support =
        acting === null || acting === 'recoil'
          ? def.hold === 'rifle'
            ? Math.max(aim, 0.85)
            : def.hold === 'pistol'
              ? aim
              : 0
          : 0;
      this.held.update(pres.view, scale, aim, pres.yaw, this.camera.pitch, twoHanded ? support : 0);
    }
    this.updateLockOn(ctx.frameSeconds);
    this.updateAssist();
    this.updateArc(def);
    const orbit = this.camera.orbit;
    const scoped = def.aimFov !== null && player.aiming && this.armedState;
    orbit.aimFovOverride = def.aimFov;
    this.view.scoped = scoped;
    // Looking through the scope: the body and the rifle would fill the narrow view.
    if (scoped && pres.animator.aimBlend > 0.6) {
      pres.view.setVisible(false);
      this.held.setVisible(false);
    }
  }

  // ---- firing -------------------------------------------------------------------------------

  private fireShot(w: WeaponState): void {
    const def = w.def;
    const player = this.player;
    const motor = player.motor;
    const cam = this.sceneCamera;
    camForward.set(0, 0, -1).applyQuaternion(cam.quaternion);
    // What is under the crosshair?
    const combat = this.combat;
    const scan = combat.hitscan;
    const probe = this.probeHit;
    scan.cast(
      cam.position.x,
      cam.position.y,
      cam.position.z,
      camForward.x,
      camForward.y,
      camForward.z,
      def.range,
      this.self,
      probe,
    );
    point.set(probe.x, probe.y, probe.z);
    // Bullets leave inside the body: nothing between eye and gun is skipped.
    const p = motor.position;
    const s = this.self.height / 1.8;
    const yaw = motor.yaw;
    const from = def.aimFov !== null && player.aiming ? SHOT_HEIGHT.scope : SHOT_HEIGHT.chest;
    origin.set(p.x - Math.cos(yaw) * 0.14 * s, p.y + from * s, p.z + Math.sin(yaw) * 0.14 * s);
    shotDir.subVectors(point, origin);
    const len = shotDir.length();
    if (len < 1.2 || shotDir.dot(camForward) < 0) shotDir.copy(camForward);
    else shotDir.divideScalar(len);
    const mods = this.mods;
    mods.aiming = player.aiming;
    mods.speed = motor.speed;
    mods.crouched = motor.crouched;
    mods.airborne = motor.mode === 'air';
    const req = this.shot;
    req.weapon = def;
    req.shooter = this.self;
    req.faction = 'player';
    req.ox = origin.x;
    req.oy = origin.y;
    req.oz = origin.z;
    req.dx = shotDir.x;
    req.dy = shotDir.y;
    req.dz = shotDir.z;
    req.spread = spreadAngle(def.spread, w.bloom, mods);
    const muzzle = this.held.mesh.visible ? this.held.muzzle : origin;
    req.mx = muzzle.x;
    req.my = muzzle.y;
    req.mz = muzzle.z;
    req.damageScale = 1;
    req.tracer = def.fireMode !== 'auto' || this.stats.shots % 2 === 0;
    const summary = combat.gunfire.fire(req);
    this.stats.shots++;
    this.recoil.fire(def.recoil, this.rng, player.aiming ? 0.65 : 1);
    this.presentation.animator.recoil(def.recoil.kick);
    if (this.held.mesh.visible && combat.fx) {
      const e = this.held.ejector;
      combat.fx.casing(e.x, e.y, e.z, -Math.cos(yaw), Math.sin(yaw), p.y);
    }
    this.afterShot(summary, def);
  }

  private readonly probeHit = emptyShotHit();

  private afterShot(s: ShotSummary, def: WeaponDef): void {
    if (s.hits === 0 || !s.target) return;
    this.stats.hits += s.hits;
    this.stats.headshots += s.headshots;
    this.markHit(s.target, s.zone, s.damage, s.kills > 0, def.id, s.headshots > 0);
  }

  private markHit(
    target: CombatTarget,
    zone: string,
    damage: number,
    killed: boolean,
    weapon: string,
    headshot: boolean,
  ): void {
    this.view.sinceHit = 0;
    this.view.lastHeadshot = headshot;
    if (killed) {
      this.view.sinceKill = 0;
      this.stats.kills++;
    }
    this.lastHit = { target: target.id, zone, damage, killed, weapon };
  }

  private throwProjectile(def: WeaponDef): void {
    const spec = def.thrown;
    if (!spec) return;
    this.throwVelocity(spec.speed, throwVel);
    const hand = this.held.mesh.visible ? this.held.mesh.position : this.player.motor.position;
    const m = this.player.motor;
    const y = this.held.mesh.visible ? hand.y : m.position.y + 1.6;
    this.combat.projectiles.throw(
      def,
      hand.x,
      y,
      hand.z,
      throwVel.x,
      throwVel.y,
      throwVel.z,
      this.self.id,
      'player',
    );
    this.stats.throws++;
  }

  /** Throw velocity along the view, lofted a little, plus some of the player's own motion. */
  private throwVelocity(speed: number, out: THREE.Vector3): void {
    camForward.set(0, 0, -1).applyQuaternion(this.sceneCamera.quaternion);
    const pitch = Math.asin(Math.max(-1, Math.min(1, camForward.y))) + 0.16;
    const yaw = Math.atan2(camForward.x, camForward.z);
    const c = Math.cos(pitch);
    const v = this.player.motor.velocity;
    out.set(
      Math.sin(yaw) * c * speed + v.x * 0.5,
      Math.sin(pitch) * speed,
      Math.cos(yaw) * c * speed + v.z * 0.5,
    );
  }

  /** Melee: turn to the nearest target in front (within reach), else to the view direction. */
  private faceStrikeTarget(reach: number): void {
    const m = this.player.motor;
    const p = m.position;
    camForward.set(0, 0, -1).applyQuaternion(this.sceneCamera.quaternion);
    const viewYaw = Math.atan2(camForward.x, camForward.z);
    let best: CombatTarget | null = null;
    let bestScore = Infinity;
    for (const t of this.combat.targets.list) {
      if (t === this.self || !t.alive || t.down || t.vehicleId >= 0) continue;
      const q = t.feet;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > reach + 1.3 || Math.abs(q.y - p.y) > 1.5) continue;
      const off = Math.abs(wrapAngle(Math.atan2(dx, dz) - viewYaw));
      // Someone within arm's reach is meant wherever the camera points.
      if (off > 1.1 && d > STRIKE_CLOSE) continue;
      const score = d + off * 1.5;
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (best) {
      const q = best.feet;
      m.yaw = Math.atan2(q.x - p.x, q.z - p.z);
    } else m.yaw = viewYaw;
  }

  private onSwitched(): void {
    this.lastChanges = this.inventory.changes;
    const def = this.inventory.current.def;
    this.held.setModel(def.model);
    this.presentation.animator.stopAction();
    this.recoil.reset();
    this.pumpIn = -1;
    this.bus.emit('combat:weaponSwitched', { weapon: def.id });
  }

  private updateView(w: WeaponState, usable: boolean): void {
    const v = this.view;
    const def = w.def;
    v.weapon = def;
    v.mag = w.mag;
    v.reserve = this.inventory.reserve(def.ammo);
    v.reloading = w.reloading > 0 ? w.reloadProgress : 0;
    v.spread = def.kind === 'firearm' ? spreadAngle(def.spread, w.bloom, this.mods) : 0;
    this.mods.aiming = this.player.aiming;
    this.mods.speed = this.player.motor.speed;
    this.mods.crouched = this.player.motor.crouched;
    this.mods.airborne = this.player.motor.mode === 'air';
    v.crosshair = usable && (this.player.aiming || this.firing > 0) && def.kind !== 'melee';
  }

  // ---- aiming help ----------------------------------------------------------------------------

  private updateLockOn(dt: number): void {
    const input = this.input;
    const player = this.player;
    const want =
      this.options.lockOn &&
      this.armedState &&
      player.aiming &&
      input.downOnPad('aim') &&
      this.inventory.current.def.kind === 'firearm';
    if (!want) {
      this.lockTarget = null;
      this.camera.lookTarget = null;
      this.view.lock = null;
      return;
    }
    const cam = this.sceneCamera;
    camForward.set(0, 0, -1).applyQuaternion(cam.quaternion);
    this.gatherCandidates(cam.position);
    const list = this.candidates;
    let current = this.lockTarget ? this.candidateTargets.indexOf(this.lockTarget) : -1;
    if (current < 0) {
      this.lockTarget = null;
      let best = -1;
      let bestScore = -1;
      for (let i = 0; i < list.length; i++) {
        const s = lockScore(
          cam.position.x,
          cam.position.y,
          cam.position.z,
          camForward.x,
          camForward.y,
          camForward.z,
          list[i],
        );
        if (s > bestScore) {
          bestScore = s;
          best = i;
        }
      }
      current = best;
      this.lockTarget = best >= 0 ? (this.candidateTargets[best] ?? null) : null;
      this.lockLostTime = 0;
    }
    // Flick the right stick to switch.
    const stick = input.axis('lookX');
    if (Math.abs(stick) < LOCK_ON.rearm) this.flickArmed = true;
    if (this.flickArmed && Math.abs(stick) > LOCK_ON.flick && current >= 0) {
      this.flickArmed = false;
      const next = switchLockTarget(
        cam.position.x,
        cam.position.y,
        cam.position.z,
        camForward.x,
        camForward.y,
        camForward.z,
        list,
        current,
        stick > 0 ? 1 : -1,
      );
      if (next >= 0) {
        current = next;
        this.lockTarget = this.candidateTargets[next] ?? null;
      }
    }
    const t = this.lockTarget;
    if (!t) {
      this.camera.lookTarget = null;
      this.view.lock = null;
      return;
    }
    const c = list[current];
    const visible = c !== undefined;
    this.lockLostTime = visible ? 0 : this.lockLostTime + dt;
    if (!t.alive || this.lockLostTime > 0.6) {
      this.lockTarget = null;
      this.camera.lookTarget = null;
      this.view.lock = null;
      return;
    }
    if (c) this.lockPoint.set(c.x, c.y, c.z);
    this.camera.lookTarget = this.lockPoint;
    this.view.lock = this.lockPoint;
  }

  /** Visible characters (not the player) with their chest aim points. */
  private gatherCandidates(cam: THREE.Vector3): void {
    this.candidates.length = 0;
    this.candidateTargets.length = 0;
    const scan = this.combat.hitscan;
    for (const t of this.combat.targets.list) {
      if (t === this.self || !t.alive || !t.hittable) continue;
      const p = t.view.root.position;
      const y = p.y + (t.down ? 0.3 : t.height * 0.72);
      const d2 = (p.x - cam.x) ** 2 + (p.z - cam.z) ** 2;
      if (d2 > LOCK_ON.maxDistance * LOCK_ON.maxDistance) continue;
      if (!scan.clear(cam.x, cam.y, cam.z, p.x, y, p.z)) continue;
      this.candidates.push({
        x: p.x,
        y,
        z: p.z,
        threat: Math.min(1, t.threat),
        hostile: t.faction === 'enemy',
      });
      this.candidateTargets.push(t);
    }
  }

  /** Mouse aim friction over a target (optional). */
  private updateAssist(): void {
    const player = this.player;
    let scale = 1;
    const def = this.inventory.current.def;
    if (def.aimFov !== null && player.aiming) scale = def.aimFov / 48;
    if (this.options.softAssist && player.aiming && !this.input.downOnPad('aim') && def.kind === 'firearm') {
      const cam = this.sceneCamera;
      camForward.set(0, 0, -1).applyQuaternion(cam.quaternion);
      for (const t of this.combat.targets.list) {
        if (t === this.self || !t.alive) continue;
        const p = t.view.root.position;
        const dx = p.x - cam.position.x;
        const dy = p.y + t.height * 0.6 - cam.position.y;
        const dz = p.z - cam.position.z;
        const d = Math.hypot(dx, dy, dz);
        if (d > 60 || d < 1) continue;
        const along = (dx * camForward.x + dy * camForward.y + dz * camForward.z) / d;
        // Within ≈ half a body width of the crosshair.
        if (along > 0 && Math.acos(Math.min(1, along)) < Math.atan2(0.45, d)) {
          scale *= 0.55;
          break;
        }
      }
    }
    this.camera.lookScale = scale;
  }

  private updateArc(def: WeaponDef): void {
    const spec = def.thrown;
    const show = spec !== null && this.player.aiming && this.armedState && this.held.mesh.visible;
    this.arc.visible = show;
    if (!show) return;
    this.throwVelocity(spec.speed, throwVel);
    const h = this.held.mesh.position;
    const n = sampleArc(
      h.x,
      h.y,
      h.z,
      throwVel.x,
      throwVel.y,
      throwVel.z,
      0.06,
      48,
      this.player.motor.position.y - 4,
      this.arcPoints,
    );
    const geometry = this.arc.geometry;
    geometry.setDrawRange(0, n);
    (geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.arc.computeLineDistances();
  }
}
