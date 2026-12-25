import * as THREE from 'three';
import {
  Animator,
  courseOf,
  emptyAnimatorInput,
  type AimStyle,
  type AnimatorInput,
} from '../../characters/anim/animator';
import { buildClipLibrary } from '../../characters/anim/clip-library';
import {
  motionStyleFor,
  NEUTRAL_STYLE,
  type IdleArms,
  type MotionStyle,
} from '../../characters/anim/motion-style';
import type { Clip } from '../../characters/anim/clip';
import { blendPoses, Pose } from '../../characters/anim/pose';
import { approach, paceOf } from '../../characters/controller/ground-speed';
import {
  PLAYER_APPEARANCE,
  randomAppearance,
  type CharacterAppearance,
} from '../../characters/rig/appearance';
import { buildCharacter } from '../../characters/rig/character-mesh';
import { CharacterView } from '../../characters/rig/character-view';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { STORY_CHARACTERS } from '../../content/missions/characters';
import { wrapAngle } from '../../core/math';
import { Rng } from '../../core/rng';
import { CommandError, numberArg } from '../../debug/command-registry';
import { createCharacterMaterial, linkCharacterMaterial } from '../../rendering/materials/character-material';
import { showControlHint, type Engine } from '../engine';
import { setupEnvironment } from './environment-setup';

const MODES = ['idle', 'walk', 'tread', 'circle', 'compass', 'stops', 'aim'] as const;
type LabMode = (typeof MODES)[number];
type LabCamera = 'lineup' | 'close' | 'face' | 'profile' | 'torso' | 'side' | 'back' | 'feet' | 'free';
const CAMERAS: readonly LabCamera[] = [
  'lineup',
  'close',
  'face',
  'profile',
  'torso',
  'side',
  'back',
  'feet',
  'free',
];

interface Actor {
  readonly appearance: CharacterAppearance;
  readonly view: CharacterView;
  animator: Animator;
  readonly input: AnimatorInput;
  readonly pose: Pose;
  x: number;
  z: number;
  yaw: number;
  /** Lane offset (walk), circle phase (circle), seconds into the round (stops). */
  lane: number;
  readonly velocity: { x: number; z: number };
}

const SPACING = 1.05;
const WALK_SPAN = 24;
/** Compass: eight people face the camera and each moves another way, over this distance (m). */
const COMPASS_SPAN = 3;
/** Stops: stand, turn round on the spot, go, stop (the end of each in s), and back again; turning rate (rad/s). */
const STOPS = { stand: 0.8, turn: 1.6, go: 3, round: 4, turnRate: 6 };

/** One moment of standing, turning round, going and stopping, there and back, as the player's body does it. */
function stopAndGo(a: Actor, speed: number, dt: number): void {
  a.lane = (a.lane + dt) % (STOPS.round * 2);
  const back = a.lane >= STOPS.round;
  const t = a.lane % STOPS.round;
  const way = back ? -1 : 1;
  const tx = t >= STOPS.turn && t < STOPS.go ? way * speed : 0;
  const { velocity } = a;
  approach(velocity, tx, 0, paceOf(velocity.x, velocity.z, tx, 0) * dt);
  a.x += velocity.x * dt;
  if (t < STOPS.stand) return;
  const left = wrapAngle((way * Math.PI) / 2 - a.yaw - 1e-3);
  a.yaw += Math.max(-STOPS.turnRate * dt, Math.min(STOPS.turnRate * dt, left));
}

/** A 1 m tile texture so foot sliding is easy to see. */
function tileTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const edge = x < 1 || y < 1;
      const v = edge ? 92 : 150 + ((x * 7 + y * 13) % 9);
      const o = (y * n + x) * 4;
      data[o] = v;
      data[o + 1] = v - 2;
      data[o + 2] = v - 6;
      data[o + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Character lab (`?scene=lab`): a lineup of procedural people under the real sky, sun and post
 * look, for judging bodies, faces, clothes and motion. Console: `lab mode …`, `lab cast …`,
 * `lab cam …`, `lab detail …`.
 */
export function setupCharacterLab(engine: Engine): void {
  const { gfx, scheduler, commands, probes } = engine;
  const environment = setupEnvironment(engine, [], { minX: -64, minZ: -64, maxX: 64, maxZ: 64 }, 'clear');
  if (engine.params.time === null) engine.timeOfDay.set(15.5);
  engine.timeOfDay.rate = 0;
  const material = createCharacterMaterial();
  linkCharacterMaterial(material, environment.shared);
  const tiles = tileTexture();
  tiles.repeat.set(160, 160);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(160, 160).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ name: 'labGround', map: tiles, roughness: 0.92 }),
  );
  ground.receiveShadow = true;
  gfx.scene.add(ground);
  const clips = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);

  const state = {
    mode: 'idle' as LabMode,
    speed: 1.4,
    cam: 'lineup' as LabCamera,
    focus: 0,
    detail: 'near' as 'near' | 'far',
    aim: 'pistol' as AimStyle,
    /** Everybody in a crouch. */
    low: false,
    camDistance: 0,
    /** Time scale (0 = paused) and seconds still to advance while paused. */
    rate: 1,
    pending: 0,
    /** Personal motion styles (off = everyone neutral) and a forced idle arm habit. */
    styled: true,
    arms: null as IdleArms | null,
    limp: 0,
    gesture: null as string | null,
    /** A clip shown on everybody, turned by so much (deg). */
    clip: null as Clip | null,
    turned: 0,
    clipTime: 0,
  };
  const actors: Actor[] = [];
  const clipPose = new Pose();

  const styleOf = (appearance: CharacterAppearance): MotionStyle => {
    const style = state.styled ? motionStyleFor(appearance) : NEUTRAL_STYLE;
    return state.arms ? { ...style, idleArms: state.arms } : style;
  };
  const restyle = (): void => {
    for (const a of actors)
      a.animator = new Animator(clips, { scale: a.view.scale, style: styleOf(a.appearance) });
  };

  const cast = (looks: readonly CharacterAppearance[]): void => {
    for (const a of actors) {
      a.view.root.removeFromParent();
      a.view.rig.mesh.geometry.dispose();
      a.view.rig.far.geometry.dispose();
    }
    actors.length = 0;
    looks.forEach((appearance, i) => {
      const view = new CharacterView(buildCharacter(appearance, material), appearance.body);
      gfx.scene.add(view.root);
      actors.push({
        appearance,
        view,
        animator: new Animator(clips, { scale: view.scale, style: styleOf(appearance) }),
        input: emptyAnimatorInput(),
        pose: new Pose(),
        x: (i - (looks.length - 1) / 2) * SPACING,
        z: 0,
        yaw: 0,
        lane: i,
        velocity: { x: 0, z: 0 },
      });
    });
    placeForMode();
    applyDetail();
  };

  const randomCast = (seed: number, n: number): CharacterAppearance[] => {
    const rng = new Rng(`lab:${seed}`);
    return Array.from({ length: n }, () => randomAppearance(rng));
  };

  const applyDetail = (): void => {
    for (const a of actors) a.view.setDetail(state.detail === 'near');
  };

  const placeForMode = (): void => {
    const n = actors.length;
    actors.forEach((a, i) => {
      a.lane = i;
      switch (state.mode) {
        case 'walk':
          a.x = -WALK_SPAN / 2 + (((i * WALK_SPAN) / n) % WALK_SPAN);
          a.z = 0;
          a.yaw = Math.PI / 2;
          break;
        case 'circle':
          a.lane = (i / n) * Math.PI * 2;
          break;
        case 'compass':
          a.lane = 0;
          a.yaw = 0;
          break;
        case 'stops':
          a.lane = 0;
          a.velocity.x = a.velocity.z = 0;
          a.x = -2;
          a.z = -i * SPACING;
          a.yaw = -Math.PI / 2;
          break;
        case 'idle':
        case 'aim':
        case 'tread':
          a.x = (i - (n - 1) / 2) * SPACING;
          a.z = 0;
          a.yaw = state.mode === 'tread' ? Math.PI / 4 : 0;
      }
    });
  };

  scheduler.addRender({
    name: 'characterLab',
    phase: 'animation',
    renderUpdate: (ctx) => {
      let dt = Math.min(ctx.frameSeconds, 0.1) * state.rate;
      if (state.rate === 0 && state.pending > 0) {
        dt = state.pending;
        state.pending = 0;
      }
      state.clipTime += dt;
      for (const a of actors) {
        const input = a.input;
        input.mode = 'ground';
        input.speed = state.mode === 'idle' || state.mode === 'aim' ? 0 : state.speed;
        input.aiming = state.mode === 'aim' || state.mode === 'compass';
        input.crouched = state.low;
        input.course = 0;
        input.aimStyle = state.aim;
        input.carry = 'none';
        input.aimPitch = 0;
        if (state.mode === 'walk') {
          a.x += state.speed * dt;
          if (a.x > WALK_SPAN / 2) a.x -= WALK_SPAN;
        } else if (state.mode === 'circle') {
          const radius = 3.2;
          a.lane += (state.speed / radius) * dt;
          a.x = Math.cos(a.lane) * radius;
          a.z = Math.sin(a.lane) * radius;
          a.yaw = Math.atan2(-Math.sin(a.lane), Math.cos(a.lane));
        } else if (state.mode === 'compass') {
          const i = actors.indexOf(a);
          const way = (i / 8) * Math.PI * 2;
          a.lane = (a.lane + state.speed * dt) % COMPASS_SPAN;
          a.x = (i - (actors.length - 1) / 2) * SPACING * 2 + Math.sin(way) * (a.lane - COMPASS_SPAN / 2);
          a.z = Math.cos(way) * (a.lane - COMPASS_SPAN / 2);
          input.course = wrapAngle(way);
        } else if (state.mode === 'stops') {
          stopAndGo(a, state.speed, dt);
          input.speed = Math.hypot(a.velocity.x, a.velocity.z);
          input.course = courseOf(a.velocity.x, a.velocity.z, a.yaw);
        }
        // Walking on the spot, the ground is thought to move.
        input.x = state.mode === 'tread' ? Number.NaN : a.x;
        input.z = state.mode === 'tread' ? Number.NaN : a.z;
        input.heading = a.yaw;
        input.limp = state.limp;
        input.gesture = state.gesture;
        a.animator.update(input, dt, a.pose);
        if (state.clip) {
          state.clip.sample(state.clipTime, clipPose);
          for (let k = 0; k < 3; k++) clipPose.hips[k] *= a.view.scale;
          blendPoses(a.pose, clipPose, 1, a.pose, state.clip.bones);
        }
        a.view.setTransform(a.x, 0, a.z, a.yaw + (state.turned * Math.PI) / 180);
        a.view.applyPose(a.pose);
      }
    },
  });

  const target = new THREE.Vector3();
  scheduler.addRender({
    name: 'labCamera',
    phase: 'camera',
    renderUpdate: () => {
      engine.flyCamera.enabled = state.cam === 'free';
      if (state.cam === 'free' || actors.length === 0) return;
      const focus = actors[Math.min(state.focus, actors.length - 1)];
      const h = focus.appearance.body.height;
      const cam = gfx.camera;
      const extra = state.camDistance;
      switch (state.cam) {
        case 'lineup': {
          const width = actors.length * SPACING;
          const d = Math.max(4.2, width * 1.05) + extra;
          cam.position.set(0, 1.45, d);
          target.set(0, 0.95, 0);
          if (state.mode === 'walk' || state.mode === 'circle') {
            cam.position.set(0, 2.2, 9 + extra);
            target.set(0, 0.8, 0);
          }
          break;
        }
        case 'side':
          cam.position.set(focus.x, 1.0, focus.z + 4.2 + extra);
          target.set(focus.x, 0.9, focus.z);
          break;
        case 'back':
          cam.position.set(
            focus.x - Math.sin(focus.yaw) * (3.5 + extra),
            1.6,
            focus.z - Math.cos(focus.yaw) * (3.5 + extra),
          );
          target.set(focus.x, 1.0, focus.z);
          break;
        case 'close': {
          const fx = Math.sin(focus.yaw);
          const fz = Math.cos(focus.yaw);
          cam.position.set(
            focus.x + fx * (1.9 + extra) + fz * 0.5,
            h * 0.82,
            focus.z + fz * (1.9 + extra) - fx * 0.5,
          );
          target.set(focus.x, h * 0.7, focus.z);
          break;
        }
        case 'face': {
          const fx = Math.sin(focus.yaw);
          const fz = Math.cos(focus.yaw);
          cam.position.set(
            focus.x + fx * (0.62 + extra) + fz * 0.22,
            h - 0.1,
            focus.z + fz * (0.62 + extra) - fx * 0.22,
          );
          target.set(focus.x, h - 0.12, focus.z);
          break;
        }
        case 'profile': {
          // From the character's left, level with the eyes.
          const rx = Math.cos(focus.yaw);
          const rz = -Math.sin(focus.yaw);
          cam.position.set(focus.x + rx * (0.62 + extra), h - 0.1, focus.z + rz * (0.62 + extra));
          target.set(focus.x, h - 0.11, focus.z);
          break;
        }
        case 'torso': {
          const fx = Math.sin(focus.yaw);
          const fz = Math.cos(focus.yaw);
          cam.position.set(focus.x + fx * (1.35 + extra), h * 0.74, focus.z + fz * (1.35 + extra));
          target.set(focus.x, h * 0.66, focus.z);
          break;
        }
        case 'feet':
          cam.position.set(focus.x + 0.8, 0.35, focus.z + 1.4 + extra);
          target.set(focus.x, 0.2, focus.z);
          break;
      }
      cam.lookAt(target);
    },
  });

  const story = STORY_CHARACTERS.flatMap((c) => (c.look ? [c.look] : []));
  cast([PLAYER_APPEARANCE, ...randomCast(1, 5)]);

  commands.register({
    name: 'lab',
    usage:
      'lab mode <idle|walk|tread|circle|compass|stops|aim> [speed] [low] | lab cast <random [seed] [n]|story|player> | lab cam <lineup|close|face|profile|torso|side|back|feet|free> [index] [extra distance] | lab detail <near|far> | lab aim <pistol|rifle|unarmed|melee|throw> | lab rate <k> (0 = pause) | lab step <s> | lab style <on|off> | lab arms <auto|hang|pockets|behind|folded> | lab limp <left|right|off> | lab clip <name|off> [degrees turned] | lab gesture <name|off>',
    help: 'Character lab: animation mode, cast, camera, mesh detail',
    run: (args) => {
      switch (args[0]) {
        case 'mode': {
          const mode = args[1] as LabMode;
          if (!MODES.includes(mode)) throw new CommandError('unknown mode');
          state.mode = mode;
          if (args[2] !== undefined) state.speed = numberArg(args, 2, 'speed');
          state.low = args[3] === 'low';
          placeForMode();
          return `mode ${state.mode} at ${state.speed} m/s`;
        }
        case 'cast': {
          if (args[1] === 'story') cast(story);
          else if (args[1] === 'player') cast([PLAYER_APPEARANCE]);
          else {
            const seed = args[2] === undefined ? 1 : numberArg(args, 2, 'seed');
            const n = args[3] === undefined ? 6 : numberArg(args, 3, 'n');
            cast(randomCast(seed, Math.max(1, Math.min(24, n))));
          }
          return `${actors.length} people`;
        }
        case 'cam': {
          const cam = args[1] as LabCamera;
          if (!CAMERAS.includes(cam)) throw new CommandError('unknown camera');
          state.cam = cam;
          state.focus = args[2] === undefined ? 0 : numberArg(args, 2, 'index');
          state.camDistance = args[3] === undefined ? 0 : numberArg(args, 3, 'distance');
          return `camera ${cam} on ${state.focus}`;
        }
        case 'detail':
          state.detail = args[1] === 'far' ? 'far' : 'near';
          applyDetail();
          return `detail ${state.detail}`;
        case 'aim':
          state.aim = (args[1] ?? 'pistol') as AimStyle;
          return `aim ${state.aim}`;
        case 'rate':
          state.rate = Math.max(0, numberArg(args, 1, 'rate'));
          return `rate ${state.rate}`;
        case 'step':
          state.pending += Math.max(0, numberArg(args, 1, 'seconds'));
          return `step ${state.pending}`;
        case 'style':
          state.styled = args[1] !== 'off';
          restyle();
          return `styles ${state.styled ? 'personal' : 'neutral'}`;
        case 'clip':
          state.clip = clips[args[1] ?? ''] ?? null;
          if (!state.clip && args[1] !== 'off')
            throw new CommandError(`clips: ${Object.keys(clips).sort().join(' ')}`);
          state.turned = Number(args[2] ?? 0);
          state.clipTime = 0;
          return `clip ${args[1]}`;
        case 'gesture':
          state.gesture = args[1] && args[1] !== 'off' ? args[1] : null;
          return `gesture ${state.gesture ?? 'off'}`;
        case 'limp':
          state.limp = args[1] === 'left' ? 1 : args[1] === 'right' ? -1 : 0;
          return `limp ${args[1] ?? 'off'}`;
        case 'arms': {
          const arms = args[1];
          if (arms === 'auto') state.arms = null;
          else if (arms === 'hang' || arms === 'pockets' || arms === 'behind' || arms === 'folded')
            state.arms = arms;
          else throw new CommandError('usage: lab arms <auto|hang|pockets|behind|folded>');
          restyle();
          return `arms ${state.arms ?? 'auto'}`;
        }
        default:
          throw new CommandError('usage: lab mode|cast|cam|detail|aim …');
      }
    },
  });
  probes.register('lab', () => ({
    phase: actors.map((a) => Number(a.animator.phase.toFixed(3))),
    mode: state.mode,
    speed: state.speed,
    cam: state.cam,
    detail: state.detail,
    people: actors.length,
    vertices: actors.map((a) => a.view.rig.mesh.geometry.getAttribute('position').count),
    farVertices: actors.map((a) => a.view.rig.far.geometry.getAttribute('position').count),
    styles: actors.map((a) => {
      const st = styleOf(a.appearance);
      return `${st.idleArms} swing ${st.armSwing.toFixed(2)} stoop ${st.stoop.toFixed(1)}`;
    }),
  }));
  showControlHint(
    engine.root,
    'Character lab · ` console: lab mode walk 1.4 · lab cam face 2 · lab cast random 3',
  );
  gfx.warmUpShaders();
}
