import type { AudioEngine } from '../../audio/audio-engine';
import type { FootstepSurface } from '../../audio/synth/foley-sounds';
import { playRequest } from '../../audio/voices/voice-pool';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import type { PlayerCharacter } from '../../characters/player/player-character';
import { GroundSurface } from '../../world/gen/types';

/** Stride length (m) by speed: walking, jogging, sprinting. */
function stride(speed: number): number {
  return speed > 5 ? 1.45 : speed > 2.6 ? 1.05 : 0.72;
}

/** Footstep sound for a ground surface code (GroundSurface). */
export function footstepSurface(surface: number, wet: boolean): FootstepSurface {
  switch (surface) {
    case GroundSurface.grass:
      return 'grass';
    case GroundSurface.gravel:
      return 'gravel';
    case GroundSurface.steel:
      return 'metal';
    default:
      return wet ? 'water' : 'hard';
  }
}

interface Walker {
  x: number;
  z: number;
  travelled: number;
  seen: boolean;
}

/**
 * Footsteps by distance walked (a step every stride, stride from the speed), for the player and
 * the nearest few NPCs, on the surface under them.
 */
export class Footsteps {
  /** Steps played since boot (probe). */
  steps = 0;
  private readonly player: Walker = { x: 0, z: 0, travelled: 0, seen: false };
  private readonly walkers = new Map<number, Walker>();

  constructor(
    private readonly audio: AudioEngine,
    private readonly surfaceAt: (x: number, z: number) => number,
    private readonly wet: () => boolean,
    private readonly range: number,
    private readonly maxNpcs: number,
  ) {}

  forget(npc: NpcCharacter): void {
    this.walkers.delete(npc.entity);
  }

  update(
    dt: number,
    player: PlayerCharacter | null,
    npcs: readonly NpcCharacter[],
    lx: number,
    lz: number,
  ): void {
    if (player) {
      const m = player.motor;
      const p = m.position;
      const walking = !player.seated && !player.dead && (m.mode === 'ground' || m.mode === 'swim');
      this.walk(dt, this.player, walking, p.x, p.y - 0.9, p.z, m.mode === 'swim' ? 'water' : null, 1, 25);
    }
    let heard = 0;
    for (const npc of npcs) {
      if (heard >= this.maxNpcs) break;
      const p = npc.interpolated;
      const dx = p.x - lx;
      const dz = p.z - lz;
      if (dx * dx + dz * dz > this.range * this.range) continue;
      let w = this.walkers.get(npc.entity);
      if (!w) {
        w = { x: p.x, z: p.z, travelled: 0, seen: false };
        this.walkers.set(npc.entity, w);
      }
      heard++;
      const walking = npc.alive && npc.seat === null && npc.ragdoll === null && !npc.knockedDown;
      this.walk(dt, w, walking, p.x, p.y, p.z, null, 0.55, 18);
    }
  }

  private walk(
    dt: number,
    w: Walker,
    walking: boolean,
    x: number,
    y: number,
    z: number,
    forced: FootstepSurface | null,
    gain: number,
    priority: number,
  ): void {
    const dx = x - w.x;
    const dz = z - w.z;
    const moved = Math.sqrt(dx * dx + dz * dz);
    w.x = x;
    w.z = z;
    // Teleports and the first sighting do not count as walking.
    if (!walking || !w.seen || moved > 3) {
      w.seen = true;
      w.travelled = 0;
      return;
    }
    w.travelled += moved;
    const speed = moved / Math.max(dt, 1e-3);
    const length = stride(Math.min(speed, 8));
    if (w.travelled < length) return;
    w.travelled -= length;
    const surface = forced ?? footstepSurface(this.surfaceAt(x, z), this.wet());
    const name = `step:${surface}`;
    const req = playRequest(this.audio.bank.get(name, this.audio.variant(name)), 'sfx');
    req.x = x;
    req.y = y;
    req.z = z;
    req.gain = gain * (speed > 5 ? 0.9 : 0.6);
    req.rate = 0.94 + (0.12 * ((this.steps * 7) % 10)) / 10;
    req.priority = priority;
    req.maxDistance = 30;
    req.wet = 0.15;
    if (this.audio.play(req) >= 0) this.steps++;
  }
}
