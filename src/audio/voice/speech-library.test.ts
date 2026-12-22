import { describe, expect, it } from 'vitest';
import { SpeechLibrary, type SpeechCatalog, type SpeechDecoder } from './speech-library';
import { voiceKey } from './voice-key';

/** A decoder that records the bytes it gets and returns a buffer as long as the clip says. */
function fakeDecoder(seconds: (bytes: Uint8Array) => number): SpeechDecoder & { calls: Uint8Array[] } {
  const calls: Uint8Array[] = [];
  return {
    calls,
    decodeAudioData: (data) => {
      const bytes = new Uint8Array(data);
      calls.push(bytes);
      return Promise.resolve({ duration: seconds(bytes) } as AudioBuffer);
    },
  };
}

/** Pack "p" holds clips a (bytes 0..3), b (4..9), c (10..11); byte value = clip index. */
function catalog(): SpeechCatalog {
  return {
    // Pack q is listed by a clip but did not ship.
    packs: new Map([['p', 'p.ogg']]),
    clips: new Map([
      ['a', { pack: 'p', offset: 0, length: 4, seconds: 1 }],
      ['b', { pack: 'p', offset: 4, length: 6, seconds: 2 }],
      ['c', { pack: 'p', offset: 10, length: 2, seconds: 3 }],
      ['broken', { pack: 'p', offset: 10, length: 9, seconds: 1 }],
      ['gone', { pack: 'q', offset: 0, length: 1, seconds: 1 }],
    ]),
  };
}

const PACK = new Uint8Array([0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2]);

describe('voiceKey', () => {
  it('is stable, 8 hex digits, and changes with the speaker or any character of the text', () => {
    const k = voiceKey('marla', 'Take the Brakker.');
    expect(k).toMatch(/^[0-9a-f]{8}$/);
    expect(voiceKey('marla', 'Take the Brakker.')).toBe(k);
    expect(voiceKey('dez', 'Take the Brakker.')).not.toBe(k);
    expect(voiceKey('marla', 'Take the Brakker!')).not.toBe(k);
  });
});

describe('SpeechLibrary', () => {
  it('fetches a pack once and decodes each clip from its own byte range', async () => {
    let fetches = 0;
    const decoder = fakeDecoder((bytes) => bytes.length);
    const lib = new SpeechLibrary(decoder, catalog(), (url) => {
      fetches++;
      expect(url).toBe('p.ogg');
      return Promise.resolve(PACK.slice().buffer);
    });
    expect(lib.has('a')).toBe(true);
    expect(lib.seconds('b')).toBe(2);
    expect(lib.seconds('nope')).toBe(0);
    const [a, b] = await Promise.all([lib.load('a'), lib.load('b')]);
    expect(fetches).toBe(1);
    expect(a?.duration).toBe(4);
    expect(b?.duration).toBe(6);
    expect([...decoder.calls[0]]).toEqual([0, 0, 0, 0]);
    expect([...decoder.calls[1]]).toEqual([1, 1, 1, 1, 1, 1]);
    // Decoded clips are cached; the pack bytes stay intact for the next clip.
    expect(lib.ready('a')).toBe(a);
    expect(await lib.load('a')).toBe(a);
    expect(decoder.calls).toHaveLength(2);
    expect([...((await lib.load('c')) ? decoder.calls[2] : [])]).toEqual([2, 2]);
    expect(lib.fetchedBytes).toBe(PACK.length);
    expect(lib.decodes).toBe(3);
  });

  it('shares one decode between callers and returns null for unknown or broken clips', async () => {
    const decoder = fakeDecoder(() => 1);
    const lib = new SpeechLibrary(decoder, catalog(), () => Promise.resolve(PACK.slice().buffer));
    const [x, y] = await Promise.all([lib.load('b'), lib.load('b')]);
    expect(x).toBe(y);
    expect(decoder.calls).toHaveLength(1);
    expect(await lib.load('nope')).toBeNull();
    expect(await lib.load('broken')).toBeNull();
    expect(lib.errors[0]).toMatch(/past the end/);
  });

  it('a failed pack fetch is reported and retried by the next request', async () => {
    let attempt = 0;
    const lib = new SpeechLibrary(
      fakeDecoder(() => 1),
      catalog(),
      () => (++attempt === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(PACK.slice().buffer)),
    );
    expect(await lib.load('a')).toBeNull();
    expect(lib.errors[0]).toMatch(/speech pack p: offline/);
    expect(await lib.load('a')).not.toBeNull();
    expect(attempt).toBe(2);
    expect(await lib.load('gone')).toBeNull();
    expect(lib.errors[1]).toMatch(/unknown speech pack q/);
  });

  it('keeps about maxSeconds of decoded audio, dropping the least recently used', async () => {
    const lib = new SpeechLibrary(
      fakeDecoder((bytes) => bytes.length),
      catalog(),
      () => Promise.resolve(PACK.slice().buffer),
      10,
    );
    await lib.load('a'); // 4 s
    await lib.load('b'); // 6 s → 10 s
    lib.ready('a'); // a is now the most recent
    await lib.load('c'); // 2 s → over the cap: b goes
    expect(lib.ready('b')).toBeNull();
    expect(lib.ready('a')).not.toBeNull();
    expect(lib.ready('c')).not.toBeNull();
    expect(lib.cachedClips).toBe(2);
  });
});
