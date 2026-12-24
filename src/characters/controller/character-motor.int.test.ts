import { beforeAll, describe, expect, it } from 'vitest';
import { PhysicsWorld } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { fallDamage } from '../stats/vitals';
import { CharacterMotor, emptyCommand, MOTOR, type MotorCommand } from './character-motor';

const DT = 1 / 60;
const WATER = -2.5;
let rapier: Rapier;

beforeAll(async () => {
  rapier = await loadRapier();
});

/** Ground top at y=0 for x ∈ [-30, 60]; open water (level -2.5) west of x = -30. */
function course(): { physics: PhysicsWorld; motor: (x: number, y: number, z: number) => CharacterMotor } {
  const physics = new PhysicsWorld(rapier);
  const box = (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): void => {
    physics.createFixedBox({
      halfExtents: [(maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2],
      position: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    });
  };
  box(-30, -6, -60, 60, 0, 60); // ground slab / quay
  box(-5, 0, 10, 5, 1.2, 11); // 1.2 m wall
  box(15, 0, 10, 25, 2.6, 11); // 2.6 m wall
  box(-5, 0, -10, 5, 0.3, -6); // 0.3 m step
  box(37, 0, -3, 43, 10, 3); // 10 m platform
  box(-15, 1.3, -25, -5, 2, -15); // low ceiling (1.3 m clearance)
  box(-28, 0, -10, -22, 0.4, -6); // 0.4 m step
  box(-20, 0, 20, -10, 0.9, 30); // 0.9 m ledge: within reach of a jump
  physics.world.step();
  const env = { waterLevel: WATER, isWater: (x: number) => x < -30 };
  return { physics, motor: (x, y, z) => new CharacterMotor(physics, env, x, y, z) };
}

function run(
  physics: PhysicsWorld,
  motor: CharacterMotor,
  seconds: number,
  cmd: Partial<MotorCommand> = {},
  firstOnly: Partial<MotorCommand> = {},
): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    motor.step({ ...emptyCommand(), ...cmd, ...(i === 0 ? firstOnly : {}) }, DT);
    physics.step();
  }
}

describe('CharacterMotor (Rapier character controller)', () => {
  it('settles on the ground and runs at run speed', () => {
    const { physics, motor } = course();
    const m = motor(30, 0.5, -40);
    run(physics, m, 0.5);
    expect(m.grounded).toBe(true);
    expect(m.position.y).toBeCloseTo(0, 1);
    const z0 = m.position.z;
    run(physics, m, 2, { moveZ: 1 });
    expect(m.position.z - z0).toBeGreaterThan(8);
    expect(m.speed).toBeCloseTo(MOTOR.runSpeed, 0);
    expect(Math.abs(m.yaw)).toBeLessThan(0.05);
  });

  it('sprints faster than it runs and walks slower', () => {
    const { physics, motor } = course();
    const m = motor(30, 0, -40);
    run(physics, m, 1.5, { moveX: 1, speed: 'sprint' });
    expect(m.speed).toBeCloseTo(MOTOR.sprintSpeed, 0);
    run(physics, m, 1.5, { moveX: 1, speed: 'walk' });
    expect(m.speed).toBeCloseTo(MOTOR.walkSpeed, 0);
  });

  it('steps up a 0.3 m kerb without jumping', () => {
    const { physics, motor } = course();
    const m = motor(0, 0, -13);
    run(physics, m, 3.5, { moveZ: 1, speed: 'walk' });
    expect(m.position.z).toBeGreaterThan(-9.5);
    expect(m.position.y).toBeCloseTo(0.3, 1);
  });

  it('jumps about a metre and lands without damage', () => {
    const { physics, motor } = course();
    const m = motor(30, 0, 0);
    run(physics, m, 0.3);
    let peak = 0;
    m.step({ ...emptyCommand(), jump: true }, DT);
    physics.step();
    for (let i = 0; i < 120; i++) {
      m.step(emptyCommand(), DT);
      physics.step();
      peak = Math.max(peak, m.position.y);
    }
    expect(peak).toBeGreaterThan(0.9);
    expect(peak).toBeLessThan(1.2);
    expect(m.grounded).toBe(true);
    expect(m.landings).toBe(1);
    expect(fallDamage(m.lastImpactSpeed, MOTOR.gravity)).toBe(0);
  });

  it('climbs a 1.2 m wall when jumping at it', () => {
    const { physics, motor } = course();
    const m = motor(0, 0, 8.8);
    run(physics, m, 0.3, { moveZ: 0.2 });
    m.step({ ...emptyCommand(), moveZ: 1, jump: true }, DT);
    physics.step();
    expect(m.mode).toBe('climb');
    run(physics, m, 1.6);
    expect(m.mode).toBe('ground');
    expect(m.position.y).toBeCloseTo(1.2, 1);
    expect(m.position.z).toBeGreaterThan(10);
  });

  it('cannot climb a 2.6 m wall (it just jumps)', () => {
    const { physics, motor } = course();
    const m = motor(20, 0, 8.8);
    run(physics, m, 0.3, { moveZ: 0.2 });
    m.step({ ...emptyCommand(), moveZ: 1, jump: true }, DT);
    physics.step();
    expect(m.mode).toBe('air');
    run(physics, m, 1.5, { moveZ: 1 });
    expect(m.position.y).toBeCloseTo(0, 1);
    expect(m.position.z).toBeLessThan(10);
  });

  it('a 10 m fall hurts and a 30 m fall kills', () => {
    const { physics, motor } = course();
    const m = motor(40, 10, 0);
    run(physics, m, 0.3);
    expect(m.position.y).toBeCloseTo(10, 1);
    run(physics, m, 4, { moveX: 1, speed: 'walk' });
    expect(m.landings).toBeGreaterThanOrEqual(1);
    const damage10 = fallDamage(m.lastImpactSpeed, MOTOR.gravity);
    expect(damage10).toBeGreaterThan(20);
    expect(damage10).toBeLessThan(60);

    m.teleport(50, 30, 30);
    run(physics, m, 3);
    expect(fallDamage(m.lastImpactSpeed, MOTOR.gravity)).toBeGreaterThan(100);
  });

  it('swims in open water and climbs out onto the quay', () => {
    const { physics, motor } = course();
    const m = motor(-36, 0, 0);
    run(physics, m, 2);
    expect(m.mode).toBe('swim');
    expect(m.waterEntries).toBe(1);
    expect(m.position.y).toBeCloseTo(WATER - MOTOR.floatDepth, 0);
    run(physics, m, 4.5, { moveX: 1 });
    expect(m.position.x).toBeGreaterThan(-31);
    m.step({ ...emptyCommand(), moveX: 1, jump: true }, DT);
    physics.step();
    expect(m.mode).toBe('climb');
    run(physics, m, 3);
    expect(m.mode).toBe('ground');
    expect(m.position.y).toBeCloseTo(0, 1);
    expect(m.position.x).toBeGreaterThan(-30);
  });

  it('crouches, moves slowly, and cannot stand up under a low ceiling', () => {
    const { physics, motor } = course();
    const m = motor(-10, 0, -30);
    run(physics, m, 0.3);
    m.step({ ...emptyCommand(), crouchToggle: true }, DT);
    physics.step();
    expect(m.crouched).toBe(true);
    run(physics, m, 3, { moveZ: 1 });
    expect(m.speed).toBeCloseTo(MOTOR.crouchSpeed, 0);
    expect(m.position.z).toBeGreaterThan(-25);
    m.step({ ...emptyCommand(), crouchToggle: true }, DT);
    physics.step();
    expect(m.crouched).toBe(true);
    run(physics, m, 7, { moveZ: 1 });
    expect(m.position.z).toBeGreaterThan(-15);
    m.step({ ...emptyCommand(), crouchToggle: true }, DT);
    physics.step();
    expect(m.crouched).toBe(false);
  });

  it('stands without bobbing and runs without bouncing or stalling', () => {
    // The body follows the capsule: a capsule popping up and down by centimetres shook people.
    const { physics, motor } = course();
    const m = motor(30, 0.5, -40);
    run(physics, m, 1);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 120; i++) {
      run(physics, m, DT);
      lo = Math.min(lo, m.position.y);
      hi = Math.max(hi, m.position.y);
    }
    expect(hi - lo).toBeLessThan(0.001);
    run(physics, m, 0.5, { moveX: 0.3, moveZ: 1, speed: 'sprint' });
    lo = Infinity;
    hi = -Infinity;
    let stalls = 0;
    for (let i = 0; i < 120; i++) {
      const z = m.position.z;
      run(physics, m, DT, { moveX: 0.3, moveZ: 1, speed: 'sprint' });
      expect(m.grounded).toBe(true);
      if (m.position.z - z < 0.5 * MOTOR.sprintSpeed * DT) stalls++;
      lo = Math.min(lo, m.position.y);
      hi = Math.max(hi, m.position.y);
    }
    // Rare single-step pops stay under a centimetre (the old controller bounced 5 cm every other step).
    expect(hi - lo).toBeLessThan(0.015);
    expect(stalls).toBe(0);
  });

  it('stays put on a walkable slope and slides off one too steep to stand on', () => {
    const slope = (deg: number): { z: number; y: number } => {
      const physics = new PhysicsWorld(rapier);
      const a = (deg * Math.PI) / 180;
      // A plane through the origin falling toward +Z.
      const body = physics.world.createRigidBody(
        rapier.RigidBodyDesc.fixed().setRotation({ x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) }),
      );
      physics.world.createCollider(rapier.ColliderDesc.cuboid(20, 1, 40).setTranslation(0, -1, 0), body);
      physics.world.step();
      const m = new CharacterMotor(physics, { waterLevel: -100, isWater: () => false }, 0, 0.3, 0);
      run(physics, m, 0.5);
      const z0 = m.position.z;
      const y0 = m.position.y;
      run(physics, m, 2);
      return { z: m.position.z - z0, y: m.position.y - y0 };
    };
    for (const deg of [15, 30]) {
      const moved = slope(deg);
      expect(Math.abs(moved.z), `${deg}°`).toBeLessThan(0.01);
      expect(Math.abs(moved.y), `${deg}°`).toBeLessThan(0.01);
    }
    expect(slope(60).z).toBeGreaterThan(3);
  });

  it('stands up from a crouch on a triangle-mesh floor without leaving the ground', () => {
    // City ground is a trimesh. The resized capsule used to stay at its crouched centre until the next
    // physics step, sunk into the floor; the controller pushed it out 0.34 m (cover: aiming over a wall).
    const physics = new PhysicsWorld(rapier);
    const s = 20;
    const vertices = new Float32Array([-s, 0, -s, s, 0, -s, s, 0, s, -s, 0, s]);
    physics.world.createCollider(rapier.ColliderDesc.trimesh(vertices, new Uint32Array([0, 2, 1, 0, 3, 2])));
    physics.world.step();
    const m = new CharacterMotor(physics, { waterLevel: -100, isWater: () => false }, 0, 0.2, 0);
    run(physics, m, 0.5);
    const rest = m.position.y;
    const standUp = (viaStep: boolean): void => {
      expect(m.setCrouch(true)).toBe(true);
      run(physics, m, 0.3);
      // The cover system stands the player up between steps; a crouch toggle does it inside one.
      if (viaStep) run(physics, m, DT, {}, { crouchToggle: true });
      else expect(m.setCrouch(false)).toBe(true);
      expect(m.crouched).toBe(false);
      for (let i = 0; i < 20; i++) {
        run(physics, m, DT);
        expect(m.grounded).toBe(true);
        expect(Math.abs(m.position.y - rest)).toBeLessThan(0.005);
      }
    };
    standUp(false);
    standUp(true);
  });

  describe('REG-C09: a wall takes away the speed into it', () => {
    it('running straight into a wall leaves no speed', () => {
      const { physics, motor } = course();
      const m = motor(20, 0, 5);
      run(physics, m, 1.6, { moveZ: 1 });
      expect(m.position.z).toBeGreaterThan(9.5);
      expect(m.velocity.z).toBeLessThan(0.3);
      // Turning away, nothing is left that would hold the runner back or push along the wall.
      run(physics, m, 0.05, { moveZ: -1 });
      expect(m.velocity.z).toBeLessThan(-0.4);
    });

    it('running along a wall keeps the speed along it, and its end gives no push', () => {
      const { physics, motor } = course();
      const m = motor(17, 0, 8);
      const diagonal = { moveX: Math.SQRT1_2, moveZ: Math.SQRT1_2 };
      run(physics, m, 1.4, diagonal);
      expect(m.position.z).toBeLessThan(9.75);
      expect(m.velocity.z).toBeLessThan(0.3);
      expect(m.velocity.x).toBeGreaterThan(MOTOR.runSpeed * Math.SQRT1_2 * 0.95);
      let last = m.velocity.z;
      let push = 0;
      for (let i = 0; i < 180 && m.position.z < 12; i++) {
        run(physics, m, DT, diagonal);
        push = Math.max(push, m.velocity.z - last);
        last = m.velocity.z;
      }
      expect(m.position.z).toBeGreaterThan(11);
      expect(push).toBeLessThan(MOTOR.groundAccel * DT * 1.05);
    });

    it('a kerb climbed at a run costs no speed', () => {
      for (const [x, height] of [
        [0, 0.3],
        [-25, 0.4],
      ] as const) {
        const { physics, motor } = course();
        const m = motor(x, 0, -14);
        let slowest = Infinity;
        run(physics, m, 0.6, { moveZ: 1 });
        for (let i = 0; i < 180 && m.position.z < -8; i++) {
          run(physics, m, DT, { moveZ: 1 });
          slowest = Math.min(slowest, m.velocity.z);
        }
        expect(m.position.y, `${height} m`).toBeCloseTo(height, 1);
        expect(slowest, `${height} m`).toBeGreaterThan(MOTOR.runSpeed * 0.8);
      }
    });

    it('a jump still reaches a ledge, with a run-up and from right beside it', () => {
      for (const [from, before] of [
        [17, 18.2],
        [19.55, 19.6],
      ] as const) {
        const { physics, motor } = course();
        const m = motor(-15, 0, from);
        run(physics, m, 0.2);
        for (let i = 0; i < 120 && m.position.z < before; i++) run(physics, m, DT, { moveZ: 1 });
        // Looking away, so that the hands do not catch the ledge: this is about the jump.
        m.yaw = Math.PI;
        run(physics, m, 1.2, { moveZ: 1, faceYaw: Math.PI }, { jump: true });
        expect(m.position.y, `from ${from}`).toBeCloseTo(0.9, 1);
        expect(m.position.z, `from ${from}`).toBeGreaterThan(20);
      }
    });
  });
});
