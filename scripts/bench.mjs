#!/usr/bin/env node
/**
 * Headed GPU benchmark. Builds the game, serves dist/, opens Chromium with GPU access for each
 * quality preset, runs the in-game benchmark scenario (?bench=<scenario>) and writes the results
 * to bench-results/. Frame pacing is uncapped (vsync off) so results show real headroom.
 *
 *   npm run bench -- --presets=low,medium,high --scenario=playground --gpu=low-power
 *
 * Options: --scenario=<name> (default playground) · --presets=<list> (default medium)
 *          --gpu=default|low-power|high-performance · --width/--height (default 1920x1080)
 *          --no-build · --headless (software fallback; numbers are not representative)
 *          --vsync (normal presentation at the display rate; checks real-world hitching)
 *          --time=HH:MM (start time of day) · --weather=clear|overcast|rain|storm|fog (pinned;
 *          benchmarks default to clear skies)
 *          --dist=<dir> (serve an already built copy, e.g. an older build to compare; no build)
 *          --profile[=seconds] (unminified build; samples the main thread with the DevTools CPU
 *          profiler for that long (default 20) once recording starts, prints the costliest
 *          functions and saves a .cpuprofile beside the results; frame numbers are not
 *          representative while profiling)
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 4174;
/** Systems that make up the audio's main-thread cost. */
const AUDIO_SYSTEMS = ['audio', 'radioInput', 'audioPassby'];
const BASE_URL = `http://localhost:${PORT}`;

function parseArgs(argv) {
  const options = {
    scenario: 'playground',
    presets: ['medium'],
    gpu: 'default',
    width: 1920,
    height: 1080,
    build: true,
    headless: false,
    vsync: false,
    time: null,
    weather: null,
    profile: 0,
    dist: null,
  };
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key === 'scenario' && value) options.scenario = value;
    else if (key === 'presets' && value) options.presets = value.split(',').filter(Boolean);
    else if (key === 'gpu' && value) options.gpu = value;
    else if (key === 'width' && value) options.width = Number(value);
    else if (key === 'height' && value) options.height = Number(value);
    else if (key === 'no-build') options.build = false;
    else if (key === 'headless') options.headless = true;
    else if (key === 'vsync') options.vsync = true;
    else if (key === 'time' && value) options.time = value;
    else if (key === 'weather' && value) options.weather = value;
    else if (key === 'profile') options.profile = value ? Number(value) : 20;
    else if (key === 'dist' && value) {
      options.dist = value;
      options.build = false;
    } else throw new Error(`Unknown option ${arg}`);
  }
  return options;
}

async function waitForServer(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Server not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Preview server did not start at ${url}`);
}

function stopServer(child) {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else child.kill('SIGTERM');
}

function formatRow(r) {
  const f = (n, d = 1) => (n === null || n === undefined ? 'n/a' : Number(n).toFixed(d));
  return [
    r.preset.padEnd(7),
    f(r.fps).padStart(6),
    f(r.frameMs.mean, 2).padStart(7),
    f(r.frameMs.p95, 2).padStart(7),
    f(r.frameMs.p99, 2).padStart(7),
    f(r.cpuMs.mean, 2).padStart(7),
    f(r.drawCalls.mean, 0).padStart(6),
    f(r.triangles.mean / 1000, 0).padStart(7),
    f(r.heapGrowthMBps, 2).padStart(8),
    String(r.framesOver50ms ?? 'n/a').padStart(5),
    `${r.width}x${r.height}`,
  ].join('  ');
}

/** Waits for the bench to start recording, then samples the main thread for `seconds`. */
/** Resident memory of a process in MB (Windows: tasklist working set; elsewhere ps rss). */
function residentMB(pid) {
  if (process.platform === 'win32') {
    const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    const field = r.stdout?.trim().split('","').pop() ?? '';
    const kb = Number(field.replace(/[^0-9]/g, ''));
    return kb > 0 ? kb / 1024 : null;
  }
  const r = spawnSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' });
  const kb = Number(r.stdout?.trim());
  return kb > 0 ? kb / 1024 : null;
}

/** Memory of the tab: its renderer process and the GPU process (MB), or null if unavailable. */
async function tabMemory(browser) {
  try {
    const cdp = await browser.newBrowserCDPSession();
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    await cdp.detach();
    let renderer = 0;
    let gpu = 0;
    for (const p of processInfo) {
      const mb = p.type === 'renderer' || p.type === 'GPU' ? residentMB(p.id) : null;
      if (mb === null) continue;
      if (p.type === 'renderer') renderer = Math.max(renderer, mb);
      else gpu += mb;
    }
    return { rendererMB: Math.round(renderer), gpuMB: Math.round(gpu) };
  } catch {
    return null;
  }
}

async function recordProfile(page, seconds) {
  await page.waitForFunction(() => window.__HARBOR__?.benchRecording === true, undefined, {
    timeout: 180_000,
  });
  const client = await page.context().newCDPSession(page);
  await client.send('Profiler.enable');
  await client.send('Profiler.setSamplingInterval', { interval: 250 });
  await client.send('Profiler.start');
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  const { profile } = await client.send('Profiler.stop');
  await client.detach();
  return { raw: profile, summary: summariseProfile(profile, seconds) };
}

/** Self and inclusive time per function (ms per second of wall time), costliest first. */
function summariseProfile(profile, seconds) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const label = (n) => {
    const f = n.callFrame;
    const file = f.url ? f.url.split('/').pop() : '';
    return `${f.functionName || '(anonymous)'}${file ? ` ${file}:${f.lineNumber + 1}` : ''}`;
  };
  const self = new Map();
  const total = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    const dt = (profile.timeDeltas[i + 1] ?? profile.timeDeltas[i] ?? 0) / 1000;
    const node = byId.get(profile.samples[i]);
    if (!node) continue;
    const name = label(node);
    self.set(name, (self.get(name) ?? 0) + dt);
    const seen = new Set();
    for (let id = node.id; id !== undefined; id = parent.get(id)) {
      const n = byId.get(id);
      const key = label(n);
      if (seen.has(key)) continue;
      seen.add(key);
      total.set(key, (total.get(key) ?? 0) + dt);
    }
  }
  const sorted = (map) =>
    [...map.entries()]
      .map(([name, ms]) => ({ name, ms: ms / seconds }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 80);
  return { self: sorted(self), total: sorted(total) };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.build) {
    // Profiles need readable function names: no minification then.
    const build = spawnSync(`npx vite build${options.profile ? ' --minify false' : ''}`, {
      stdio: 'inherit',
      shell: true,
    });
    if (build.status !== 0) throw new Error('vite build failed');
  }
  const outDir = options.dist ? ` --outDir "${options.dist}"` : '';
  const server = spawn(`npx vite preview --port ${PORT} --strictPort${outDir}`, {
    stdio: 'ignore',
    shell: true,
  });
  const results = [];
  const profiles = [];
  try {
    await waitForServer(BASE_URL, 30_000);
    for (const preset of options.presets) {
      const browser = await chromium.launch({
        headless: options.headless,
        args: [
          '--ignore-gpu-blocklist',
          ...(options.gpu === 'high-performance' ? ['--force_high_performance_gpu'] : []),
          ...(options.gpu === 'low-power' ? ['--force_low_power_gpu'] : []),
          '--enable-gpu-rasterization',
          // Audio runs during benchmarks (the game starts it without a click in bench mode).
          '--autoplay-policy=no-user-gesture-required',
          ...(options.vsync ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit']),
          `--window-size=${options.width},${options.height}`,
        ],
      });
      try {
        const page = await browser.newPage({
          viewport: { width: options.width, height: options.height },
          deviceScaleFactor: 1,
        });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('console', (message) => {
          if (message.type() === 'error') errors.push(message.text());
        });
        const query =
          `bench=${options.scenario}&preset=${preset}&gpu=${options.gpu}` +
          (options.time ? `&time=${encodeURIComponent(options.time)}` : '') +
          (options.weather ? `&weather=${options.weather}` : '');
        await page.goto(`${BASE_URL}/?${query}`);
        let profile = null;
        if (options.profile > 0) profile = await recordProfile(page, options.profile);
        await page.waitForFunction(() => window.__HARBOR__?.bench.done === true, undefined, {
          timeout: 180_000,
        });
        const result = await page.evaluate(() => window.__HARBOR__.bench.result);
        const memory = await tabMemory(browser);
        // Population at the end of the run (scenes without traffic have no such probes).
        const population = await page.evaluate(() => {
          const api = window.__HARBOR__;
          const names = api.probes();
          return {
            cars: names.includes('traffic') ? api.probe('traffic').count : null,
            physicsCars: names.includes('traffic') ? api.probe('traffic').physics : null,
            peds: names.includes('peds') ? api.probe('peds').count : null,
          };
        });
        const audio = await page.evaluate(() => {
          const api = window.__HARBOR__;
          if (!api.probes().includes('audio')) return null;
          const a = api.probe('audio');
          return {
            state: a.state,
            worklet: a.worklet,
            peak: a.voices.peak,
            cap: a.voices.cap,
            steals: a.voices.steals,
            played: a.voices.played,
            engines: a.engines.active,
            radio: a.radio.on ? a.radio.station : 'off',
            errors: a.errors,
          };
        });
        results.push({ ...result, population, audio, memory, errors, profile: profile?.summary ?? null });
        if (profile) profiles.push({ preset, ...profile });
        console.log(`  ${preset}: ${result.fps.toFixed(1)} fps on ${result.gpu}`);
      } finally {
        await browser.close();
      }
    }
  } finally {
    stopServer(server);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join('bench-results');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${stamp}-${options.scenario}.json`);
  const machine = {
    platform: `${os.platform()} ${os.release()}`,
    cpu: os.cpus()[0]?.model ?? 'unknown',
    cores: os.cpus().length,
    memoryGB: Math.round(os.totalmem() / 1024 ** 3),
  };
  writeFileSync(file, JSON.stringify({ options, machine, results }, null, 2));
  for (const p of profiles) {
    const raw = file.replace(/\.json$/, `-${p.preset}.cpuprofile`);
    writeFileSync(raw, JSON.stringify(p.raw));
    console.log(`\nCPU profile ${p.preset} (${options.profile} s, ms per second of wall time):`);
    console.log('  self:');
    for (const f of p.summary.self.slice(0, 30)) console.log(`    ${f.ms.toFixed(2).padStart(7)}  ${f.name}`);
    console.log('  inclusive:');
    for (const f of p.summary.total.slice(0, 40))
      console.log(`    ${f.ms.toFixed(2).padStart(7)}  ${f.name}`);
    console.log(`  saved ${raw}`);
  }

  const pacing = options.vsync
    ? 'vsync'
    : 'uncapped (vsync off; D3D present-queue stalls can appear as >50 ms frames)';
  const sky = [options.time, options.weather].filter(Boolean).join(' ');
  console.log(`\nScenario ${options.scenario}${sky ? ` (${sky})` : ''} · ${pacing} · ${machine.cpu}`);
  console.log(`GPU: ${results[0]?.gpu ?? 'n/a'}`);
  console.log('preset     fps  avg ms  p95 ms  p99 ms  cpu ms  draws  ktris  heapMB/s  >50ms  resolution');
  for (const r of results) console.log(formatRow(r));
  for (const r of results) {
    if (r.population?.cars !== null && r.population?.cars !== undefined)
      console.log(
        `  ${r.preset} population: ${r.population.cars} cars (${r.population.physicsCars} physics), ${r.population.peds} pedestrians`,
      );
    if (r.systems)
      console.log(
        `  ${r.preset} systems (avg ms/frame): ${r.systems
          .slice(0, 12)
          .map((x) => `${x.name} ${x.avgMs.toFixed(2)}`)
          .join(', ')}`,
      );
    if (r.systems) {
      const audio = r.systems.filter((x) => AUDIO_SYSTEMS.includes(x.name));
      const total = audio.reduce((sum, x) => sum + x.avgMs, 0);
      console.log(
        `  ${r.preset} audio (avg ms/frame): ${total.toFixed(3)} = ${audio.map((x) => `${x.name} ${x.avgMs.toFixed(3)}`).join(', ')}` +
          (r.audio
            ? `  · context ${r.audio.state}, voices peak ${r.audio.peak}/${r.audio.cap}, steals ${r.audio.steals}, engines ${r.audio.engines}, radio ${r.audio.radio}`
            : ''),
      );
    }
    if (r.longTasks)
      console.log(
        `  ${r.preset} long tasks: ${r.longTasks.count} (max ${r.longTasks.maxMs.toFixed(0)} ms, total ${r.longTasks.totalMs.toFixed(0)} ms)`,
      );
    if (r.memory || r.awakeBodiesMax !== undefined)
      console.log(
        `  ${r.preset} memory: tab ${r.memory?.rendererMB ?? 'n/a'} MB + GPU process ${r.memory?.gpuMB ?? 'n/a'} MB, JS heap ${r.heapEndMB?.toFixed(0) ?? 'n/a'} MB · awake bodies max ${r.awakeBodiesMax ?? 'n/a'}`,
      );
    if (r.lateShaders?.length)
      console.log(
        `  ${r.preset} shaders compiled while recording: ${r.lateShaders.map((x) => `t=${x.atSeconds.toFixed(1)}s ${x.label}`).join(' | ')}`,
      );
    for (const h of (r.hitches ?? []).slice(0, 5)) {
      console.log(
        `  hitch ${r.preset} t=${h.atSeconds.toFixed(1)}s frame ${h.frameMs.toFixed(1)} ms cpu ${h.cpuMs.toFixed(1)} ms: ${h.systems.map((x) => `${x.name} ${x.ms.toFixed(1)}`).join(', ')}`,
      );
    }
  }
  const failures = results.filter((r) => r.errors.length > 0);
  for (const r of failures) console.log(`\n${r.preset} console errors:\n  ${r.errors.join('\n  ')}`);
  console.log(`\nSaved ${file}`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
