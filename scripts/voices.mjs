#!/usr/bin/env node
/**
 * Renders the game's spoken lines (missions, radio DJs, idents, ads) to audio with Kokoro-82M
 * and packs them for the game: src/assets/voice/<pack>.ogg (Ogg Opus clips back to back) and
 * src/assets/voice/manifest.json (key → pack, byte range, seconds, fingerprint).
 *
 *   npm run voices                      render what is new or stale, rewrite packs + manifest
 *   npm run voices -- --check           also transcribe every clip with Whisper and list the
 *                                       lines that do not read back as their text
 *   npm run voices -- --say="Teo Krane" [--speaker=marla]   phonemes + a test clip for a phrase
 *   npm run voices -- --force           render everything again
 *   npm run voices -- --dry             list what would be rendered
 *
 * The renderer lives in tools/voice-render with its own dependencies (installed on first use,
 * ~400 MB, plus a one-time ~330 MB model download); the game build never needs them. Rendered
 * clips are cached in tools/voice-render/.cache by what they were made from, so only lines whose
 * text, voice or lexicon entry changed are rendered again. A listening page for every line is
 * written to tools/voice-render/review/index.html.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(ROOT, 'tools', 'voice-render');
const CACHE = path.join(TOOL, '.cache');
const REVIEW = path.join(TOOL, 'review');
const OUT = path.join(ROOT, 'src', 'assets', 'voice');

/** Bump when the processing below changes (forces every clip to render again). */
const RENDER_VERSION = 1;
const AUDIO = { targetLufs: -20, ceilingDb: -1.5, pad: 0.05, bitrate: 32 };
/** Lines whose transcript differs from the text by more than this share of letters are listed. */
const CHECK_LIMIT = 0.12;

function parseArgs(argv) {
  const o = { check: false, force: false, dry: false, say: null, speaker: 'marla' };
  for (const arg of argv) {
    if (arg === '--check') o.check = true;
    else if (arg === '--force') o.force = true;
    else if (arg === '--dry') o.dry = true;
    else if (arg.startsWith('--say=')) o.say = arg.slice(6);
    else if (arg.startsWith('--speaker=')) o.speaker = arg.slice(10);
    else throw new Error(`Unknown option ${arg} (see the header of scripts/voices.mjs).`);
  }
  return o;
}

function ensureTools() {
  if (existsSync(path.join(TOOL, 'node_modules', 'kokoro-js', 'package.json'))) return;
  console.log('Installing the voice renderer (tools/voice-render, once)…');
  const r = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], {
    cwd: TOOL,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) throw new Error('npm ci in tools/voice-render failed.');
}

const renderId = (line, fingerprint) =>
  createHash('sha1')
    .update(`${RENDER_VERSION}\n${line.speaker}\n${line.text}\n${fingerprint}`)
    .digest('hex')
    .slice(0, 16);

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function writeIfChanged(file, data) {
  const bytes = typeof data === 'string' ? Buffer.from(data) : data;
  if (existsSync(file) && readFileSync(file).equals(bytes)) return false;
  writeFileSync(file, bytes);
  return true;
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function writeReview(entries) {
  mkdirSync(REVIEW, { recursive: true });
  let pack = '';
  const rows = [];
  for (const e of entries) {
    if (e.line.pack !== pack) {
      pack = e.line.pack;
      rows.push(`<tr><th colspan="6">${escapeHtml(pack)}</th></tr>`);
    }
    const m = e.meta;
    const flag = m.cer !== undefined && m.cer > CHECK_LIMIT ? ' class="flag"' : '';
    rows.push(
      `<tr${flag}><td>${escapeHtml(e.line.speaker)}</td><td>${escapeHtml(e.line.text)}<div class="ph">${escapeHtml(m.phonemes)}</div></td>` +
        `<td><audio controls preload="none" src="../.cache/${e.id}.ogg"></audio></td>` +
        `<td>${m.seconds.toFixed(2)} s<br>${m.lufs} LUFS</td><td>${m.cer === undefined ? '' : (m.cer * 100).toFixed(0) + ' %'}</td>` +
        `<td>${escapeHtml(m.transcript ?? '')}</td></tr>`,
    );
  }
  const html = `<!DOCTYPE html><meta charset="utf-8"><title>Harbor City voices</title>
<style>body{font:14px system-ui;margin:20px;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #333;padding:6px;vertical-align:top;text-align:left}th{background:#222;padding-top:18px}
.ph{color:#888;font-size:12px;margin-top:3px}.flag td{background:#3a1d1d}audio{height:32px}</style>
<h1>Harbor City voice lines</h1><p>${entries.length} clips · letter error = Whisper transcript vs. script (after <code>npm run voices -- --check</code>); red rows exceed ${CHECK_LIMIT * 100} %.</p>
<table><tr><th>Speaker</th><th>Line · phonemes</th><th>Clip</th><th>Length</th><th>Error</th><th>Heard as</th></tr>${rows.join('\n')}</table>`;
  writeFileSync(path.join(REVIEW, 'index.html'), html);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  ensureTools();
  const { module: content } = await runnerImport(path.join(ROOT, 'src/game/voice/voice-content.ts'), {
    root: ROOT,
    configFile: false,
    logLevel: 'error',
  });
  const { phonemizeLine, spokenText } = await import('../tools/voice-render/phonemize.mjs');
  const { createRenderer, languageOf, SAMPLE_RATE, MODEL_ID } =
    await import('../tools/voice-render/render.mjs');
  const { processClip } = await import('../tools/voice-render/audio-dsp.mjs');
  const { encodeOpus } = await import('../tools/voice-render/encode.mjs');
  const cast = content.VOICE_CAST;
  const lexicon = content.SPEECH_LEXICON;
  mkdirSync(CACHE, { recursive: true });

  let renderer = null;
  const getRenderer = async () => {
    if (!renderer) {
      console.log(`Loading ${MODEL_ID} (first run downloads ~330 MB)…`);
      renderer = await createRenderer();
    }
    return renderer;
  };
  /** Renders one line into the cache; returns its metadata. */
  const render = async (line, id) => {
    const entry = cast[line.speaker];
    if (!entry) throw new Error(`No voice cast for speaker "${line.speaker}" (src/content/voice-cast.ts).`);
    const segments = content.lexiconSegments(line.text, lexicon);
    const phonemes = await phonemizeLine(segments, languageOf(entry.voice));
    const r = await getRenderer();
    const unknown = r.unknownPhonemes(phonemes);
    if (unknown.length > 0)
      console.warn(`  ! "${line.text}": phonemes the model does not know: ${unknown.join(' ')}`);
    const raw = await r.synth(phonemes, { ...entry, speed: entry.speed * (line.pace ?? 1) });
    const clip = processClip(raw, SAMPLE_RATE, AUDIO);
    if (clip.speechSeconds < 0.15) throw new Error(`"${line.text}" (${line.speaker}) rendered as silence.`);
    // Ogg stream serial: from the clip id (unique per clip, stable across runs).
    const serial = parseInt(createHash('sha1').update(id).digest('hex').slice(0, 7), 16);
    writeFileSync(
      path.join(CACHE, `${id}.ogg`),
      encodeOpus(clip.samples, SAMPLE_RATE, { bitrate: AUDIO.bitrate, serial }),
    );
    const meta = {
      speaker: line.speaker,
      text: line.text,
      spoken: spokenText(segments),
      phonemes,
      seconds: clip.seconds,
      speechSeconds: clip.speechSeconds,
      lufs: clip.lufs,
      peakDb: clip.peakDb,
      peakLimited: clip.peakLimited,
    };
    writeFileSync(path.join(CACHE, `${id}.json`), JSON.stringify(meta, null, 1));
    return meta;
  };

  // ---- a test phrase ------------------------------------------------------------------------------------------
  if (options.say !== null) {
    const line = { speaker: options.speaker, text: options.say, pack: 'say' };
    const segments = content.lexiconSegments(line.text, lexicon);
    console.log('segments:', JSON.stringify(segments));
    const meta = await render(line, 'say');
    console.log(
      `phonemes: ${meta.phonemes}\n${meta.seconds.toFixed(2)} s, ${meta.lufs} LUFS → ${path.join(CACHE, 'say.ogg')}`,
    );
    if (options.check) {
      const { createChecker, letterErrorRate } = await import('../tools/voice-render/check.mjs');
      const heard = await (await createChecker()).transcribe(path.join(CACHE, 'say.ogg'));
      console.log(
        `heard: "${heard}" (letter error ${(letterErrorRate(heard, [line.text, meta.spoken]) * 100).toFixed(0)} %)`,
      );
    }
    return;
  }

  // ---- render what is missing -----------------------------------------------------------------------------------
  const script = content.fullVoiceScript();
  const entries = script.map((line) => {
    const fingerprint = content.lineFingerprint(line, cast, lexicon);
    return { line, fingerprint, id: renderId(line, fingerprint), meta: null };
  });
  const todo = entries.filter((e) => options.force || !existsSync(path.join(CACHE, `${e.id}.ogg`)));
  console.log(`${script.length} lines, ${todo.length} to render.`);
  if (options.dry) {
    for (const e of todo) console.log(`  ${e.line.pack}  ${e.line.speaker}: ${e.line.text}`);
    return;
  }
  const t0 = Date.now();
  let audioSeconds = 0;
  for (let i = 0; i < todo.length; i++) {
    const e = todo[i];
    e.meta = await render(e.line, e.id);
    audioSeconds += e.meta.seconds;
    if ((i + 1) % 20 === 0 || i === todo.length - 1) {
      const elapsed = (Date.now() - t0) / 1000;
      const eta = (elapsed / (i + 1)) * (todo.length - i - 1);
      console.log(
        `  ${i + 1}/${todo.length}  ${audioSeconds.toFixed(0)} s of speech in ${elapsed.toFixed(0)} s, ~${eta.toFixed(0)} s left`,
      );
    }
  }
  for (const e of entries) e.meta ??= readJson(path.join(CACHE, `${e.id}.json`));

  // ---- Whisper check ----------------------------------------------------------------------------------------------
  if (options.check) {
    const { ASR_MODEL, createChecker, letterErrorRate } = await import('../tools/voice-render/check.mjs');
    const pending = entries.filter((e) => e.meta.asr !== ASR_MODEL);
    console.log(`Whisper check: ${pending.length} clips to transcribe (${ASR_MODEL}).`);
    const checker = pending.length > 0 ? await createChecker() : null;
    for (let i = 0; i < pending.length; i++) {
      const e = pending[i];
      e.meta.transcript = await checker.transcribe(path.join(CACHE, `${e.id}.ogg`));
      e.meta.asr = ASR_MODEL;
      writeFileSync(path.join(CACHE, `${e.id}.json`), JSON.stringify(e.meta, null, 1));
      if ((i + 1) % 50 === 0) console.log(`  ${i + 1}/${pending.length}`);
    }
    for (const e of entries)
      e.meta.cer = letterErrorRate(e.meta.transcript ?? '', [e.line.text, e.meta.spoken]);
    // Isolated names (song titles and "by <artist>", the stations' name packs) are judged apart: with no
    // sentence around them Whisper guesses, and accent homophones (Tidal/Title, Ferry/Fairy,
    // non-rhotic Harbor) count as errors. Listen to those on the review page.
    const isName = (e) => e.line.pack.endsWith('-names');
    const report = (label, group) => {
      if (group.length === 0) return;
      const bad = group.filter((e) => e.meta.cer > CHECK_LIMIT).sort((a, b) => b.meta.cer - a.meta.cer);
      const mean = group.reduce((s, e) => s + e.meta.cer, 0) / group.length;
      console.log(
        `${label}: ${group.length} clips, mean letter error ${(mean * 100).toFixed(1)} %, ${bad.length} above ${CHECK_LIMIT * 100} %${bad.length > 0 ? ':' : '.'}`,
      );
      for (const e of bad)
        console.log(
          `  ${(e.meta.cer * 100).toFixed(0).padStart(3)} %  ${e.line.speaker}: "${e.line.text}" → "${e.meta.transcript}"`,
        );
    };
    report(
      'Sentences',
      entries.filter((e) => !isName(e)),
    );
    report('Isolated names (Whisper has no context here: listen to these)', entries.filter(isName));
  }

  // ---- packs and manifest ---------------------------------------------------------------------------------------
  mkdirSync(OUT, { recursive: true });
  const packs = [...new Set(script.map((l) => l.pack))];
  const lines = {};
  let bytes = 0;
  let seconds = 0;
  let written = 0;
  for (const [index, pack] of packs.entries()) {
    const parts = [];
    let offset = 0;
    for (const e of entries) {
      if (e.line.pack !== pack) continue;
      const clip = readFileSync(path.join(CACHE, `${e.id}.ogg`));
      lines[e.line.key] = [index, offset, clip.length, Number(e.meta.seconds.toFixed(3)), e.fingerprint];
      parts.push(clip);
      offset += clip.length;
      seconds += e.meta.seconds;
    }
    const data = Buffer.concat(parts);
    bytes += data.length;
    if (writeIfChanged(path.join(OUT, `${pack}.ogg`), data)) written++;
  }
  for (const file of readdirSync(OUT))
    if (file.endsWith('.ogg') && !packs.includes(file.slice(0, -4))) {
      rmSync(path.join(OUT, file));
      console.log(`  removed ${file}`);
    }
  const manifest = {
    version: 1,
    note: 'Generated by npm run voices. lines: key → [pack index, byte offset, byte length, seconds, fingerprint].',
    model: `${MODEL_ID} fp32`,
    render: RENDER_VERSION,
    sampleRate: SAMPLE_RATE,
    bitrate: AUDIO.bitrate,
    loudness: AUDIO.targetLufs,
    packs,
    lines,
  };
  writeIfChanged(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`);
  writeReview(entries);
  console.log(
    `${packs.length} packs (${written} changed), ${(bytes / 1048576).toFixed(2)} MB, ${(seconds / 60).toFixed(1)} min of speech → src/assets/voice/`,
  );
  console.log(`Listening page: ${path.join(REVIEW, 'index.html')}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
