/**
 * Pre-rendered sounds by name (several variants per name). Buffers are made once at load from
 * Float32Arrays rendered by the pure synth recipes; playing never renders. AudioBuffers do not
 * need a context, so the bank is filled before the player's first click creates one (sources
 * resample buffers whose rate differs from the context's).
 */
export class SoundBank {
  private readonly sounds = new Map<string, AudioBuffer[]>();
  private bytes = 0;

  /** Adds one variant of `name` (rendered at `sampleRate`). */
  add(name: string, data: Float32Array, sampleRate: number): AudioBuffer {
    const buffer = new AudioBuffer({ numberOfChannels: 1, length: data.length, sampleRate });
    buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    let list = this.sounds.get(name);
    if (!list) this.sounds.set(name, (list = []));
    list.push(buffer);
    this.bytes += data.length * 4;
    return buffer;
  }

  has(name: string): boolean {
    return this.sounds.has(name);
  }

  /** Variant `index` (wrapped) of `name`; throws for unknown names (a wiring bug). */
  get(name: string, index = 0): AudioBuffer {
    const list = this.sounds.get(name);
    if (!list || list.length === 0) throw new Error(`SoundBank: no sound "${name}"`);
    return list[((index % list.length) + list.length) % list.length];
  }

  variants(name: string): number {
    return this.sounds.get(name)?.length ?? 0;
  }

  get count(): number {
    let n = 0;
    for (const list of this.sounds.values()) n += list.length;
    return n;
  }

  get megabytes(): number {
    return this.bytes / (1024 * 1024);
  }
}
