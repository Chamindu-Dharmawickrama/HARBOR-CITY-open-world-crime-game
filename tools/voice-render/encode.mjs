/**
 * Ogg Opus through ffmpeg (the ffmpeg-static binary pinned in this tool, else ffmpeg on PATH).
 * Bit-exact flags and a fixed stream serial per clip keep the files reproducible.
 */
import { spawnSync } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';

const FFMPEG = ffmpegStatic ?? 'ffmpeg';

function run(args, input) {
  const r = spawnSync(FFMPEG, args, {
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.error) throw new Error(`ffmpeg failed to start (${FFMPEG}): ${r.error.message}`);
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}: ${r.stderr.toString().slice(-600)}`);
  return r.stdout;
}

/** Mono float samples → an Ogg Opus file (Buffer). */
export function encodeOpus(samples, sampleRate, { bitrate, serial }) {
  const pcm = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  return run(
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'f32le',
      '-ar',
      String(sampleRate),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-c:a',
      'libopus',
      '-b:a',
      `${bitrate}k`,
      '-vbr',
      'on',
      '-compression_level',
      '10',
      '-application',
      'audio',
      '-map_metadata',
      '-1',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      '-serial_offset',
      String(serial),
      '-f',
      'ogg',
      'pipe:1',
    ],
    pcm,
  );
}

/** An encoded clip decoded back to mono float samples at `sampleRate` (the Whisper check). */
export function decodeToFloat(file, sampleRate) {
  const out = run(
    [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-i',
      file,
      '-f',
      'f32le',
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      'pipe:1',
    ],
    undefined,
  );
  return new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
}
