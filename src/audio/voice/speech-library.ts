/**
 * Rendered speech clips (see `npm run voices`): Ogg Opus files stored back to back in a few pack
 * files. A pack is fetched once and kept compressed (a few hundred KB); a clip is decoded only
 * when it is about to play — its byte range is a complete Ogg file of its own — and the decoded
 * clips are kept in a small recently-used cache (about 2.5 minutes of audio, ~30 MB at 48 kHz).
 */
export interface SpeechClip {
  readonly pack: string;
  /** Byte range of the clip's Ogg file inside the pack. */
  readonly offset: number;
  readonly length: number;
  /** Length of the decoded clip (s). */
  readonly seconds: number;
}

export interface SpeechCatalog {
  /** URL of each pack file. */
  readonly packs: ReadonlyMap<string, string>;
  /** Clips by `voiceKey(speaker, text)`. */
  readonly clips: ReadonlyMap<string, SpeechClip>;
}

/** What the library needs from an AudioContext. */
export interface SpeechDecoder {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer>;
}

export type FetchBytes = (url: string) => Promise<ArrayBuffer>;

const fetchBytes: FetchBytes = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.arrayBuffer();
};

const MAX_ERRORS = 8;

export class SpeechLibrary {
  private readonly packBytes = new Map<string, Promise<ArrayBuffer>>();
  /** Decoded clips, least recently used first. */
  private readonly decoded = new Map<string, AudioBuffer>();
  private readonly decoding = new Map<string, Promise<AudioBuffer | null>>();
  private decodedSeconds = 0;
  /** Bytes of the packs fetched so far, clips decoded since boot (probe). */
  fetchedBytes = 0;
  decodes = 0;
  readonly errors: string[] = [];

  constructor(
    private readonly decoder: SpeechDecoder,
    readonly catalog: SpeechCatalog,
    private readonly fetchFile: FetchBytes = fetchBytes,
    private readonly maxSeconds = 150,
  ) {}

  has(key: string): boolean {
    return this.catalog.clips.has(key);
  }

  /** Length of a clip (0: not rendered). */
  seconds(key: string): number {
    return this.catalog.clips.get(key)?.seconds ?? 0;
  }

  /** Packs whose bytes have arrived or are on their way. */
  get packsRequested(): number {
    return this.packBytes.size;
  }

  get cachedClips(): number {
    return this.decoded.size;
  }

  /** Fetches a pack's bytes once (a failed fetch is retried by the next request). */
  fetchPack(pack: string): Promise<ArrayBuffer> {
    let bytes = this.packBytes.get(pack);
    if (bytes) return bytes;
    const url = this.catalog.packs.get(pack);
    if (url === undefined) return Promise.reject(new Error(`unknown speech pack ${pack}`));
    bytes = this.fetchFile(url).then(
      (data) => {
        this.fetchedBytes += data.byteLength;
        return data;
      },
      (error: unknown) => {
        this.packBytes.delete(pack);
        throw new Error(`speech pack ${pack}: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
    this.packBytes.set(pack, bytes);
    return bytes;
  }

  /** The decoded clip if it is ready (and marks it recently used), else null. */
  ready(key: string): AudioBuffer | null {
    const buffer = this.decoded.get(key);
    if (!buffer) return null;
    this.decoded.delete(key);
    this.decoded.set(key, buffer);
    return buffer;
  }

  /** Decodes a clip, fetching its pack first; null for an unknown key or a failure (in `errors`). */
  load(key: string): Promise<AudioBuffer | null> {
    const ready = this.ready(key);
    if (ready) return Promise.resolve(ready);
    const pending = this.decoding.get(key);
    if (pending) return pending;
    const clip = this.catalog.clips.get(key);
    if (!clip) return Promise.resolve(null);
    const job = this.fetchPack(clip.pack)
      .then((bytes) => {
        if (clip.offset + clip.length > bytes.byteLength)
          throw new Error(`clip ${key} is past the end of ${clip.pack}`);
        // decodeAudioData takes ownership of its argument: give it a copy of the range.
        return this.decoder.decodeAudioData(bytes.slice(clip.offset, clip.offset + clip.length));
      })
      .then(
        (buffer) => {
          this.decodes++;
          this.remember(key, buffer);
          return buffer;
        },
        (error: unknown) => {
          if (this.errors.length < MAX_ERRORS)
            this.errors.push(error instanceof Error ? error.message : String(error));
          return null;
        },
      )
      .finally(() => this.decoding.delete(key));
    this.decoding.set(key, job);
    return job;
  }

  private remember(key: string, buffer: AudioBuffer): void {
    this.decoded.set(key, buffer);
    this.decodedSeconds += buffer.duration;
    for (const [old, b] of this.decoded) {
      if (this.decodedSeconds <= this.maxSeconds || this.decoded.size <= 1) break;
      this.decoded.delete(old);
      this.decodedSeconds -= b.duration;
    }
  }
}
