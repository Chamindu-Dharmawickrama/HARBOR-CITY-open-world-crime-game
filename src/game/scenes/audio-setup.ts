import * as THREE from 'three';
import { AudioEngine } from '../../audio/audio-engine';
import { ambienceMix, createAmbienceMix } from '../../audio/ambience/ambience-mix';
import { AUDIO_BUSES, isAudioBus } from '../../audio/buses';
import { distanceWet } from '../../audio/spatial/attenuation';
import { babbleLine, voiceProfile, type VoiceProfile } from '../../audio/voice/babble';
import { voiceKey } from '../../audio/voice/voice-key';
import { LoopVoice } from '../../audio/voices/loop-voice';
import { playRequest } from '../../audio/voices/voice-pool';
import { AUDIO_TUNING, CHARACTER_VOICES, ENGINE_SOUNDS, GUNSHOTS, HORNS } from '../../content/audio';
import { STORY_CHARACTERS } from '../../content/missions/catalog';
import { DENSITY } from '../../content/population';
import { RADIO_STATIONS } from '../../content/radio';
import { VEHICLES } from '../../content/vehicles';
import { densityAt } from '../../ai/density';
import { CommandError, numberArg } from '../../debug/command-registry';
import type { RenderSystem } from '../../ecs/scheduler';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleInstance, VehicleManager } from '../../vehicles/vehicle-manager';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import { AUDIO_CHANNELS, type AudioChannel, type AudioSettings } from '../../save/settings-store';
import { RadioHud } from '../../ui/hud/radio-hud';
import type { AudioPanelModel } from '../../ui/menus/audio-panel';
import { SurfaceIndex } from '../../world/mesh/surface-index';
import type { CityModel } from '../../world/gen/city-layout';
import { AudioRays } from '../audio/audio-rays';
import { audioStepSink, Footsteps } from '../audio/footsteps';
import { ListenerSpace } from '../audio/listener-space';
import { speedWind, VehicleSounds } from '../audio/vehicle-sounds';
import type { Engine } from '../engine';
import { buildStations } from '../radio-stations';
import { createRadioSpeech } from '../voice/radio-speech';
import { clipSeconds, voiceCatalog } from '../voice/voice-assets';
import { fullVoiceScript } from '../voice/voice-content';
import { missionPack } from '../voice/voice-script';
import type { CombatHandle } from './combat-setup';
import type { EnvironmentHandle } from './environment-setup';
import type { PlayerHandle } from './player-setup';
import type { VehicleWorld } from './vehicle-setup';

const CHANNEL_LABELS: Readonly<Record<AudioChannel, string>> = {
  master: 'Master',
  music: 'Music',
  sfx: 'Effects',
  vehicles: 'Vehicles',
  voice: 'Dialogue',
  radio: 'Radio talk',
  ambience: 'Ambience',
  ui: 'Interface',
};

/** Renders the sound library (during loading); the context starts on the first click. */
export function createAudioEngine(engine: Engine): AudioEngine {
  const speech = voiceCatalog();
  return new AudioEngine({
    seed: engine.params.seed,
    voices: AUDIO_TUNING.voices,
    engineVoices: AUDIO_TUNING.engineVoices,
    sirenVoices: AUDIO_TUNING.sirenVoices,
    hrtfDistance: AUDIO_TUNING.hrtfDistance,
    gunshots: GUNSHOTS,
    stations: buildStations(RADIO_STATIONS, (speaker, text) => clipSeconds(speech, speaker, text)),
    speech,
    radioSpeech: (library) => createRadioSpeech(RADIO_STATIONS, library),
  });
}

/** The pause menu's Audio page: volumes and mutes in the settings, previews on the UI bus. */
export function audioPanelModel(engine: Engine, audio: AudioEngine): AudioPanelModel {
  const settings = engine.settings;
  const preview: Readonly<Record<AudioChannel, string>> = {
    master: 'ui:select',
    music: 'ui:music',
    sfx: 'door',
    vehicles: 'horn:car',
    voice: 'ui:objective',
    radio: 'loop:static',
    ambience: 'bird',
    ui: 'ui:select',
  };
  return {
    channels: AUDIO_CHANNELS.map((id) => ({ id, label: CHANNEL_LABELS[id] })),
    get: (channel) => {
      const a = settings.current.audio;
      const c = channel as AudioChannel;
      return { volume: a.volumes[c], muted: a.muted[c] };
    },
    set: (channel, volume, muted) => {
      const c = channel as AudioChannel;
      settings.update((s) => ({
        ...s,
        audio: { volumes: { ...s.audio.volumes, [c]: volume }, muted: { ...s.audio.muted, [c]: muted } },
      }));
    },
    reset: () => settings.resetAudio(),
    preview: (channel) => {
      // World buses are faded while paused, so the preview plays on the UI bus at the level set.
      const c = channel as AudioChannel;
      const a = settings.current.audio;
      const level = (a.muted[c] ? 0 : a.volumes[c]) / Math.max(0.05, a.muted.ui ? 1 : a.volumes.ui);
      const req = playRequest(audio.bank.get(preview[c]), 'ui');
      req.spatial = false;
      req.gain = Math.min(2, level * 0.7);
      req.priority = 95;
      req.wet = 0;
      audio.play(req);
    },
  };
}

/** Change of speed at which a crash is heard at all, and what it takes from there to the loudest (m/s). */
const CRASH_SOUND = { from: 0.37, range: 2 } as const;

export interface AudioSceneDeps {
  readonly model: CityModel;
  readonly environment: EnvironmentHandle;
  readonly vehicleWorld: VehicleWorld;
  readonly player: PlayerHandle | null;
  readonly driving: PlayerVehicleController | null;
  readonly combat: CombatHandle | null;
  readonly isWater: (x: number, z: number) => boolean;
  /** Distance (m) from the player to a story character in the scene (Infinity: not there). */
  readonly speakerDistance: ((speaker: string) => number) | null;
}

interface PassBy {
  vehicle: VehicleInstance;
  x: number;
  z: number;
  y: number;
  dx: number;
  dz: number;
  speed: number;
  travelled: number;
  length: number;
  approachMax: number;
  recedeMin: number;
  samples: number;
}

function vehicleById(manager: VehicleManager, id: number): VehicleInstance | null {
  for (const v of manager.vehicles) if (v.id === id) return v;
  return null;
}

const cameraRight = new THREE.Vector3();
const cameraUp = new THREE.Vector3();
const cameraForward = new THREE.Vector3();

/**
 * Wires the audio engine into the city: listener on the camera, engines and sirens from the
 * vehicles, ambience from the listener's surroundings, the car radio, every gameplay event that
 * makes a sound, the story cast's rendered voices (phone, cabin, ducking), pause and settings, dev
 * commands and probe.
 */
export function setupAudio(engine: Engine, audio: AudioEngine, deps: AudioSceneDeps): void {
  const { gfx, bus, scheduler, commands, probes, params, physics, input, clock, timeOfDay } = engine;
  const camera = gfx.camera;
  const { model, environment, vehicleWorld, player, driving, combat } = deps;
  const vehicles = vehicleWorld.manager;
  const rays = new AudioRays(physics);
  const surfaces = new SurfaceIndex(model.layout, model.graph);
  const space = new ListenerSpace({
    rays,
    weather: environment.weather,
    districtAt: (x, z) => model.terrain.districtAt(x, z),
    groundAt: (x, z) => model.terrain.heightAt(x, z),
    isWater: deps.isWater,
    hours: () => timeOfDay.hours,
    traffic: (district) => densityAt(DENSITY, 'cars', district, timeOfDay.hours),
  });
  const vehicleSounds = new VehicleSounds(
    audio,
    vehicles,
    rays,
    ENGINE_SOUNDS,
    () => (driving?.driving ? driving.vehicle : null),
    AUDIO_TUNING.bedRange,
  );
  const footsteps = new Footsteps(
    audioStepSink(audio),
    (x, z) => {
      const district = model.terrain.districtAt(x, z);
      return district ? surfaces.sample(x, z, district).surface : -1;
    },
    () => environment.weather.wetness > 0.55,
    AUDIO_TUNING,
  );
  vehicleWorld.npcs.listeners.removed.push((npc) => footsteps.forget(npc));
  const mix = createAmbienceMix();
  const radioHud = new RadioHud(engine.root);
  const voices = new Map<string, VoiceProfile>();
  const playerEntity = player?.entity ?? -2;

  // Listener (updated every frame; event handlers read it).
  const listener = { x: 0, y: 0, z: 0 };
  let paused = false;
  let wind = 0;
  let ambienceTimer = 0;
  let ambienceDt = 0;
  let fire: LoopVoice | null = null;
  let configured = false;
  // Benchmarks keep the radio playing so its cost is measured.
  let radioForced = params.bench !== null;
  let radioStation = 0;
  let stationChosen = false;
  let passby: PassBy | null = null;
  let lastPassby: Omit<PassBy, 'vehicle'> | null = null;
  let updateMs = 0;
  const lastCrash = new Map<number, number>();

  // ---- settings and start-up ---------------------------------------------------------------------
  const applyMix = (a: AudioSettings): void => {
    const mixer = audio.parts?.mixer;
    if (!mixer) return;
    for (const b of AUDIO_BUSES) mixer.setBus(b, a.volumes[b], a.muted[b]);
    mixer.setMaster(a.volumes.master, a.muted.master);
  };
  engine.settings.onChange((s) => applyMix(s.audio));

  const configure = (): void => {
    const parts = audio.parts;
    if (!parts || configured) return;
    configured = true;
    applyMix(engine.settings.current.audio);
    parts.mixer.setPaused(paused);
    fire = new LoopVoice(parts.ctx, parts.mixer, audio.bank.get('loop:fire'), 'sfx', {
      positional: true,
      wet: 0.2,
    });
    fire.start();
    parts.radio.onSubtitle = (line) => {
      if (engine.settings.current.gameplay.subtitles)
        radioHud.showLine(line.speaker, line.text, line.seconds);
    };
    parts.radio.onNowPlaying = (station, title, artist) =>
      radioHud.showStation(station, `"${title}" by ${artist}`);
    // The story's voice packs (~2 MB, compressed) come down one after another in the background, so a
    // mission's first line plays without waiting for the network. Benchmarks have no missions.
    const library = parts.library;
    if (library && !params.bench)
      void (async () => {
        for (const pack of library.catalog.packs.keys())
          if (pack.startsWith('mission-')) await library.fetchPack(pack).catch(() => undefined);
      })();
  };
  audio.onStarted = configure;
  const unlock = (): void => {
    audio.unlock();
    configure();
    if (audio.running) {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  // Benchmarks run with autoplay allowed and audio on from the start.
  if (params.bench) {
    audio.unlock();
    configure();
  }
  document.addEventListener('visibilitychange', () => audio.setSuspended(document.hidden));
  bus.on('game:pauseChanged', ({ paused: p }) => {
    paused = p;
    audio.parts?.mixer.setPaused(p);
    if (p) audio.parts?.speech.pause();
    else audio.parts?.speech.resume();
  });

  // ---- one-shot helpers ------------------------------------------------------------------------------
  const distanceTo = (x: number, y: number, z: number): number => {
    const dx = x - listener.x;
    const dy = y - listener.y;
    const dz = z - listener.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };
  const shot = (
    name: string,
    x: number,
    y: number,
    z: number,
    gain: number,
    priority: number,
    range: number,
  ): void => {
    if (!audio.running) return;
    const d = distanceTo(x, y, z);
    if (d >= range) return;
    const req = playRequest(audio.bank.get(name, audio.variant(name)), 'sfx');
    req.x = x;
    req.y = y;
    req.z = z;
    req.gain = gain;
    req.priority = priority;
    req.maxDistance = range;
    req.propagate = true;
    req.wet = distanceWet(d, 260) * (1 + 0.4 * space.tunnel);
    req.occlusion = d > 15 && d < 350 ? rays.blocked(listener.x, listener.y, listener.z, x, y, z) : 0;
    audio.play(req);
  };
  const near = (
    name: string,
    x: number,
    y: number,
    z: number,
    gain: number,
    priority: number,
    range = 60,
    rate = 1,
  ): void => {
    if (!audio.running) return;
    const req = playRequest(audio.bank.get(name, audio.variant(name)), 'sfx');
    req.x = x;
    req.y = y;
    req.z = z;
    req.gain = gain;
    req.rate = rate;
    req.priority = priority;
    req.maxDistance = range;
    req.wet = 0.2 + 0.3 * space.tunnel;
    audio.play(req);
  };
  const flat = (name: string, gain: number, priority: number, bus: 'sfx' | 'ui' = 'sfx'): void => {
    if (!audio.running) return;
    const req = playRequest(audio.bank.get(name, audio.variant(name)), bus);
    req.spatial = false;
    req.gain = gain;
    req.priority = priority;
    req.wet = 0;
    audio.play(req);
  };
  const ui = (cue: Parameters<AudioEngine['ui']>[0]): void => {
    if (audio.running) audio.ui(cue);
  };
  const vehiclePosition = (id: number): THREE.Vector3 | null =>
    vehicleById(vehicles, id)?.view.root.position ?? null;

  // ---- combat ------------------------------------------------------------------------------------------
  bus.on('combat:shot', (e) => {
    if (!(e.weapon in GUNSHOTS)) return;
    shot(
      `gunshot:${e.weapon}`,
      e.x,
      e.y,
      e.z,
      1,
      e.shooter === playerEntity ? 100 : 75,
      AUDIO_TUNING.gunshotRange,
    );
  });
  bus.on('combat:explosion', (e) => {
    shot(
      e.radius >= 4 ? 'explosion' : 'explosion:small',
      e.x,
      e.y,
      e.z,
      1.3,
      95,
      AUDIO_TUNING.explosionRange,
    );
  });
  bus.on('combat:fire', (e) => {
    near('glass', e.x, e.y, e.z, 0.7, 50);
    near('explosion:small', e.x, e.y, e.z, 0.35, 50, 200);
  });
  bus.on('combat:hit', (e) => {
    if (e.weapon === 'fists') near('punch', e.x, e.y, e.z, 0.8, 55);
    else if (e.weapon === 'bat') near('punch:heavy', e.x, e.y, e.z, 0.9, 55);
    else if (e.weapon in GUNSHOTS) near('flesh', e.x, e.y, e.z, 0.6, 45, 40);
  });
  if (combat) {
    combat.world.fx?.impactListeners.push((kind, x, y, z) => {
      if (!audio.running || kind === 'character' || kind === 'none') return;
      if (distanceTo(x, y, z) > AUDIO_TUNING.impactRange) return;
      switch (kind) {
        case 'world':
          near(
            (audio.variant('ricochet') + clock.tick) % 4 === 0 ? 'ricochet' : 'concrete',
            x,
            y,
            z,
            0.55,
            30,
            AUDIO_TUNING.impactRange,
          );
          break;
        case 'vehicle':
          near('ping', x, y, z, 0.6, 32, AUDIO_TUNING.impactRange);
          break;
        case 'prop':
          near('metal:small', x, y, z, 0.45, 28, AUDIO_TUNING.impactRange);
          break;
        case 'water':
          near('splash', x, y, z, 0.3, 25, AUDIO_TUNING.impactRange);
          break;
      }
    });
    combat.world.gunfire.lineListeners.push((ax, ay, az, bx, by, bz, _faction, shooter) => {
      if (!audio.running || shooter === playerEntity) return;
      // Closest point of the bullet path to the listener.
      const vx = bx - ax;
      const vy = by - ay;
      const vz = bz - az;
      const len2 = vx * vx + vy * vy + vz * vz;
      if (len2 < 1) return;
      const t = ((listener.x - ax) * vx + (listener.y - ay) * vy + (listener.z - az) * vz) / len2;
      if (t <= 0.05 || t >= 0.98) return;
      const px = ax + vx * t;
      const py = ay + vy * t;
      const pz = az + vz * t;
      if (distanceTo(px, py, pz) > AUDIO_TUNING.whizzRange) return;
      near('whizz', px, py, pz, 0.8, 60, 10);
    });
  }

  // ---- vehicles -----------------------------------------------------------------------------------------
  bus.on('vehicle:impact', (e) => {
    const v = vehicleById(vehicles, e.vehicle);
    if (!v) return;
    const body = e.other === 'person';
    if (!body && e.dv < CRASH_SOUND.from) return;
    const intensity = Math.min(1, (e.dv - CRASH_SOUND.from) / CRASH_SOUND.range);
    const last = lastCrash.get(v.id) ?? -1;
    if (clock.time - last < 0.25) return;
    lastCrash.set(v.id, clock.time);
    if (body) {
      near('punch:heavy', e.x, e.y, e.z, Math.min(1.2, 0.3 + e.speed / 15), 60, 60, 0.8);
      return;
    }
    const size =
      intensity < 0.25
        ? 'metal:small'
        : v.def.mass > 2500 || intensity > 0.7
          ? 'metal:large'
          : 'metal:medium';
    near(size, e.x, e.y, e.z, 0.5 + 0.7 * intensity, 70, 120);
    if (intensity > 0.5) near('concrete', e.x, e.y, e.z, 0.5, 50, 80);
  });
  bus.on('vehicle:windowSmashed', (e) => near('glass', e.x, e.y, e.z, 0.9, 70, 80));
  bus.on('vehicle:glass', (e) => near('glass', e.x, e.y, e.z, e.state === 'shattered' ? 0.8 : 0.35, 60, 80));
  bus.on('vehicle:exploded', (e) => shot('explosion', e.x, e.y, e.z, 1.4, 95, AUDIO_TUNING.explosionRange));
  bus.on('vehicle:tyreBurst', (e) => {
    const p = vehiclePosition(e.vehicle);
    if (p) near('tyreBurst', p.x, p.y, p.z, 1, 70, 150);
  });
  bus.on('vehicle:horn', (e) => {
    const v = vehicleById(vehicles, e.vehicle);
    if (!v || v.def.lightBar) return;
    const p = v.view.root.position;
    near(`horn:${HORNS[v.def.class]}`, p.x, p.y + 1, p.z, 0.9, 65, 180);
  });
  const door = (id: number): void => {
    const v = vehicleById(vehicles, id);
    if (!v || v.def.kind !== 'car') return;
    const p = v.view.root.position;
    near('door', p.x, p.y + 0.8, p.z, 0.7, 40, 40);
  };
  bus.on('vehicle:entered', (e) => door(e.vehicle));
  bus.on('vehicle:exited', (e) => door(e.vehicle));
  bus.on('vehicle:hotwired', (e) => {
    const p = vehiclePosition(e.vehicle);
    if (p) near('starter', p.x, p.y + 0.6, p.z, 0.8, 50, 50);
  });
  // Back onto its wheels: the suspension takes the drop.
  bus.on('vehicle:righted', (e) => {
    if (e.moved) return;
    const v = vehicleById(vehicles, e.vehicle);
    if (!v || v.def.kind === 'boat') return;
    near(v.def.kind === 'bike' ? 'metal:small' : 'metal:medium', e.x, e.y + 0.4, e.z, 0.5, 60, 60);
    near('landing', e.x, e.y, e.z, 0.9, 55, 50);
  });

  // ---- player, world, interface ----------------------------------------------------------------------
  if (player) {
    bus.on('player:landed', (e) => {
      if (e.impactSpeed < 5) return;
      const p = player.player.motor.position;
      near('landing', p.x, p.y - 0.9, p.z, Math.min(1.2, e.impactSpeed / 10), 50, 30);
    });
    bus.on('player:enteredWater', () => {
      const p = player.player.motor.position;
      near('splash', p.x, p.y, p.z, 0.9, 50, 40);
    });
  }
  // A vehicle hitting the water: a heavier, lower splash, louder the faster it came in.
  bus.on('vehicle:splashed', (e) => {
    const k = Math.min(1, e.speed / 20);
    near('splash', e.x, e.y, e.z, 0.9 + 0.5 * k, 60, 70 + 50 * k, 0.62 - 0.12 * k);
    if (e.speed > 9) near('splash', e.x + 1.2, e.y, e.z - 0.8, 0.7 * k, 40, 60, 0.5);
  });
  bus.on('player:arrested', () => flat('cuffs', 0.9, 90));
  bus.on('player:died', () => ui('flatline'));
  bus.on('weather:thunder', (e) => {
    flat(
      e.distance < 900 ? 'thunder:near' : 'thunder:far',
      Math.min(1.2, Math.max(0.35, 1.4 - e.distance / 2500)),
      85,
    );
  });
  bus.on('wanted:changed', (e) => ui(e.level > e.previous ? 'heatUp' : 'heatDown'));
  bus.on('mission:started', () => ui('missionStart'));
  bus.on('mission:passed', () => ui('passed'));
  bus.on('mission:failed', () => ui('failed'));
  bus.on('mission:objective', (e) => {
    if (e.text) ui('objective');
  });
  bus.on('mission:checkpoint', () => ui('checkpoint'));
  bus.on('race:checkpoint', () => ui('checkpoint'));
  bus.on('player:money', (e) => {
    if (e.amount > 0) ui('cash');
  });
  bus.on('menu:opened', () => ui('select'));
  bus.on('menu:closed', () => ui('back'));

  // ---- dialogue: the story cast's rendered voices ----------------------------------------------------
  // A line plays its clip (decoded on demand from its mission's pack): over the phone when the
  // speaker is not near the player, with cabin reflections when the player sits in a vehicle, with a
  // touch of street reverb outdoors. A line without a clip falls back to the babble voice (counted
  // as unvoiced: `npm run voices` renders it).
  const TALK = AUDIO_TUNING.dialogue;
  const playerSpeakers = new Set(STORY_CHARACTERS.filter((c) => c.look === null).map((c) => c.id));
  const talk = {
    serial: 0,
    voiced: 0,
    babble: 0,
    unvoiced: 0,
    source: '' as 'file' | 'babble' | '',
    lastSpeaker: '',
    delayMs: 0,
  };
  const warnedUnvoiced = new Set<string>();
  const voiceOf = (speaker: string): VoiceProfile => {
    let v = voices.get(speaker);
    if (!v) {
      v = voiceProfile(speaker, CHARACTER_VOICES[speaker] ?? {});
      voices.set(speaker, v);
    }
    return v;
  };
  const babbleFallback = (speaker: string, text: string, seconds: number): void => {
    const parts = audio.parts;
    if (!parts) return;
    talk.babble++;
    talk.source = 'babble';
    parts.dialogue.speak(
      babbleLine(text, voiceOf(speaker), Math.max(0.6, seconds - 0.3)),
      speaker,
      parts.ctx.currentTime + 0.05,
      0.9,
    );
  };
  /** Speaks a line; `phone` null: over the phone when the speaker is not near the player. */
  const playLine = (
    speaker: string,
    text: string,
    seconds: number,
    phone: boolean | null,
    muffled = false,
  ): void => {
    const parts = audio.parts;
    if (!parts || !audio.running) return;
    const serial = ++talk.serial;
    talk.lastSpeaker = speaker;
    parts.speech.stop();
    parts.dialogue.stop();
    const key = voiceKey(speaker, text);
    const library = parts.library;
    if (!library?.has(key)) {
      talk.unvoiced++;
      if (!warnedUnvoiced.has(key)) {
        warnedUnvoiced.add(key);
        console.warn(`[voice] no rendered clip for ${speaker}: "${text}" (npm run voices)`);
      }
      babbleFallback(speaker, text, seconds);
      return;
    }
    const requested = parts.ctx.currentTime;
    const speak = (buffer: AudioBuffer): void => {
      if (serial !== talk.serial) return;
      const remote =
        phone ??
        (!muffled &&
          !playerSpeakers.has(speaker) &&
          (deps.speakerDistance?.(speaker) ?? 0) > TALK.phoneDistance);
      const inside = driving?.driving === true;
      talk.delayMs = Math.round((parts.ctx.currentTime - requested) * 1000);
      talk.voiced++;
      talk.source = 'file';
      parts.speech.speak(buffer, speaker, {
        at: parts.ctx.currentTime + 0.03,
        gain: TALK.gain,
        phone: remote,
        muffled,
        cabin: inside ? (remote ? 0.5 : 1) : 0,
        reverb: inside || remote ? 0 : 0.08,
      });
      if (paused) parts.speech.pause();
    };
    const ready = library.ready(key);
    if (ready) speak(ready);
    else
      void library.load(key).then((buffer) => {
        if (buffer) speak(buffer);
        else if (serial === talk.serial) babbleFallback(speaker, text, seconds);
      });
  };
  bus.on('dialogue:line', (e) => playLine(e.speaker, e.text, e.seconds, null, e.muffled));
  // Story sounds: a knock from the trunk, the lid, a ferry's horn across the water.
  bus.on('mission:sound', ({ cue, x, y, z }) => {
    if (cue === 'foghorn') shot('foghorn', x, y + 10, z, 1.1, 60, 900);
    else if (cue === 'carDoor') near('door', x, y + 0.8, z, 0.9, 60, 60);
    else near(cue, x, y + 0.6, z, cue === 'trunkThump' ? 1.3 : 1.1, 90, 60);
  });
  bus.on('dialogue:stopped', () => {
    talk.serial++;
    audio.parts?.speech.stop();
    audio.parts?.dialogue.stop();
  });
  // A mission's lines are decoded when it starts (its pack is usually fetched already).
  bus.on('mission:started', ({ mission, job }) => {
    const library = audio.parts?.library;
    if (!library || job) return;
    const pack = missionPack(mission);
    for (const [key, clip] of library.catalog.clips) if (clip.pack === pack) void library.load(key);
  });

  // ---- radio ---------------------------------------------------------------------------------------
  const tune = (station: number, toast: boolean): void => {
    const radio = audio.parts?.radio;
    radioStation = station;
    if (!radio) return;
    radio.tune(station, clock.time);
    if (toast) radioHud.showStation(station < 0 ? 'RADIO OFF' : radio.stationName, '');
    if (station < 0) radioHud.hideLine();
  };
  scheduler.addFixed({
    name: 'radioInput',
    phase: 'input',
    fixedUpdate: () => {
      if (!driving?.driving || !player?.player.controlsEnabled) return;
      const radio = audio.parts?.radio;
      if (!radio) return;
      if (input.pressed('radioNext')) {
        stationChosen = true;
        tune(radio.nextStation(1), true);
      } else if (input.pressed('radioPrev')) {
        stationChosen = true;
        tune(radio.nextStation(-1), true);
      }
    },
  });
  bus.on('vehicle:entered', (e) => {
    if (!stationChosen) radioStation = e.vehicle % RADIO_STATIONS.length;
  });

  // ---- per frame -----------------------------------------------------------------------------------
  const system: RenderSystem = {
    name: 'audio',
    phase: 'audio',
    renderUpdate: (ctx): void => {
      const parts = audio.parts;
      if (!parts || parts.ctx.state !== 'running') return;
      const t0 = performance.now();
      const dt = Math.min(0.1, ctx.frameSeconds);
      camera.updateMatrixWorld();
      const e = camera.matrixWorld.elements;
      cameraRight.set(e[0], e[1], e[2]).normalize();
      cameraUp.set(e[4], e[5], e[6]).normalize();
      cameraForward.set(-e[8], -e[9], -e[10]).normalize();
      const p = camera.position;
      listener.x = p.x;
      listener.y = p.y;
      listener.z = p.z;
      audio.setListener(
        p.x,
        p.y,
        p.z,
        cameraForward.x,
        cameraForward.y,
        cameraForward.z,
        cameraUp.x,
        cameraUp.y,
        cameraUp.z,
      );

      // Vehicles, sirens, footsteps.
      vehicleSounds.update(dt, p.x, p.y, p.z);
      footsteps.update(
        player?.player ?? null,
        player?.presentation ?? null,
        vehicleWorld.npcs.npcs,
        p.x,
        p.z,
      );
      // Fire: the nearest burning vehicle.
      if (fire) {
        let best: VehicleInstance | null = null;
        let bestD = 60;
        for (const v of vehicles.vehicles) {
          if (!v.onFire) continue;
          const d = distanceTo(v.view.root.position.x, v.view.root.position.y, v.view.root.position.z);
          if (d < bestD) {
            bestD = d;
            best = v;
          }
        }
        if (best) {
          const fp = best.view.root.position;
          fire.setPosition(fp.x, fp.y + 0.8, fp.z);
          fire.setLevel(0.6 * (1 - bestD / 60), 0.3);
        } else fire.setLevel(0, 0.5);
      }

      // Ambience and reverb (4 Hz; the loops glide between updates).
      space.update(dt, p.x, p.y, p.z, cameraRight.x, cameraRight.z);
      wind = speedWind(wind, vehicleSounds.listenerSpeed(), dt);
      ambienceTimer -= dt;
      ambienceDt += dt;
      if (ambienceTimer <= 0) {
        ambienceTimer = 0.25;
        ambienceMix(space.ambience, mix);
        parts.ambience.update(mix, wind, ambienceDt, p.x, p.y, p.z);
        parts.mixer.setReverb(space.reverb);
        ambienceDt = 0;
      }

      // Under water (the eye, not the player): everything muffled.
      parts.mixer.setUnderwater(environment.underwater);

      // Radio: on in a vehicle (or when forced by the console / benchmarks); a flooded car's is dead.
      const inVehicle = driving?.driving === true && driving.vehicle?.sim.water.drowned !== true;
      const want = inVehicle || radioForced;
      if (want !== parts.radio.on) {
        if (want && parts.radio.station !== radioStation) parts.radio.tune(radioStation, clock.time);
        parts.radio.setOn(want, clock.time);
        if (want && radioStation >= 0) radioHud.showStation(parts.radio.stationName, '');
        if (!want) radioHud.hideAll();
      }
      const talking = parts.speech.speaking || parts.dialogue.speaking;
      parts.radio.duck(talking ? TALK.radioMusic : 1, talking ? TALK.radioTalk : 1);
      parts.mixer.setDialogueDuck(talking);
      audio.update(dt);
      radioHud.update(dt);

      // Pass-by test: track the Doppler of the test car's siren.
      if (passby) samplePassby(passby);
      updateMs += (performance.now() - t0 - updateMs) * 0.05;
    },
  };
  scheduler.addRender(system);

  // ---- pass-by test (real police car, kinematic, siren on) ------------------------------------------------
  const samplePassby = (pb: PassBy): void => {
    const bank = audio.parts?.sirens;
    if (!bank) return;
    const slot = bank.slotOf(pb.vehicle.id);
    if (slot < 0) return;
    const doppler = bank.dopplerOf(slot);
    const q = pb.vehicle.view.root.position;
    // Approaching while the car is still short of the closest point to the listener.
    const along = (listener.x - q.x) * pb.dx + (listener.z - q.z) * pb.dz;
    if (along > 8) pb.approachMax = Math.max(pb.approachMax, doppler);
    else if (along < -8) pb.recedeMin = Math.min(pb.recedeMin, doppler);
    pb.samples++;
  };
  scheduler.addFixed({
    name: 'audioPassby',
    phase: 'gameplay',
    fixedUpdate: (ctx) => {
      const pb = passby;
      if (!pb) return;
      const sim = pb.vehicle.sim;
      pb.travelled += pb.speed * ctx.dt;
      // Something else may have removed the car (its body is gone then): end the run.
      const alive = vehicles.vehicles.includes(pb.vehicle);
      if (!alive || pb.travelled >= pb.length || !(sim instanceof RaycastVehicle)) {
        const { vehicle: _v, ...rest } = pb;
        lastPassby = rest;
        if (alive) vehicles.remove(pb.vehicle);
        passby = null;
        return;
      }
      const x = pb.x + pb.dx * pb.travelled;
      const z = pb.z + pb.dz * pb.travelled;
      sim.driveKinematic(x, pb.y, z, Math.atan2(pb.dx, pb.dz), 0, pb.speed, 0, ctx.dt);
    },
  });

  // ---- commands --------------------------------------------------------------------------------------
  const setChannel = (channel: AudioChannel, volume: number | null, muted: boolean | null): void => {
    engine.settings.update((s) => ({
      ...s,
      audio: {
        volumes: { ...s.audio.volumes, [channel]: volume ?? s.audio.volumes[channel] },
        muted: { ...s.audio.muted, [channel]: muted ?? s.audio.muted[channel] },
      },
    }));
  };
  commands.register({
    name: 'audio',
    usage: 'audio [status|start|mute|unmute|volume <channel> <0..1>|test <sound>|burst [n]|meter|reset]',
    help: 'Audio engine: status, start, master mute, channel volumes, play a test sound, bus meters',
    run: (args) => {
      const sub = args[0] ?? 'status';
      switch (sub) {
        case 'status':
          return JSON.stringify(probeState());
        case 'start':
          audio.unlock();
          configure();
          return `Audio ${audio.state}.`;
        case 'mute':
        case 'unmute':
          setChannel('master', null, sub === 'mute');
          return sub === 'mute' ? 'Muted.' : 'Unmuted.';
        case 'volume': {
          const channel = args[1] ?? '';
          if (!(AUDIO_CHANNELS as readonly string[]).includes(channel))
            throw new CommandError(`Channels: ${AUDIO_CHANNELS.join(', ')}`);
          const value = Math.min(1, Math.max(0, numberArg(args, 2, 'volume', 1)));
          setChannel(channel as AudioChannel, value, false);
          return `${channel} ${value.toFixed(2)}`;
        }
        case 'test': {
          const name = args[1] ?? 'gunshot:pistol';
          if (!audio.bank.has(name)) throw new CommandError(`No sound "${name}".`);
          if (!audio.running) throw new CommandError(`Audio is ${audio.state} (click the game first).`);
          near(
            name,
            listener.x + cameraForward.x * 12,
            listener.y + cameraForward.y * 12,
            listener.z + cameraForward.z * 12,
            1,
            90,
            200,
          );
          return `Played ${name}.`;
        }
        case 'burst': {
          // Limiter stress: n gunshots at once around the listener.
          if (!audio.running) throw new CommandError(`Audio is ${audio.state} (click the game first).`);
          const n = Math.round(Math.min(128, Math.max(1, numberArg(args, 1, 'count', 48))));
          for (let i = 0; i < n; i++) {
            const angle = (i / n) * Math.PI * 2;
            const r = 20 + (i % 7) * 9;
            shot(
              i % 3 === 0 ? 'gunshot:rifle' : 'gunshot:smg',
              listener.x + Math.cos(angle) * r,
              listener.y,
              listener.z + Math.sin(angle) * r,
              1,
              60 + (i % 5) * 5,
              AUDIO_TUNING.gunshotRange,
            );
          }
          return `Burst of ${n}.`;
        }
        case 'meter': {
          const mixer = audio.parts?.mixer;
          if (!mixer) throw new CommandError(`Audio is ${audio.state} (click the game first).`);
          mixer.startMeters();
          return 'Bus meters on (audio probe: levels).';
        }
        case 'reset':
          engine.settings.resetAudio();
          return 'Audio mix reset.';
        default:
          if (isAudioBus(sub)) return JSON.stringify(engine.settings.current.audio.volumes[sub]);
          throw new CommandError(
            'Usage: audio [status|start|mute|unmute|volume <channel> <0..1>|test <sound>|burst [n]|meter|reset]',
          );
      }
    },
  });
  commands.register({
    name: 'radio',
    usage: `radio [${RADIO_STATIONS.map((s) => s.id).join('|')}|next|prev|off|on|auto]`,
    help: 'Car radio: tune a station, switch, or force it on outside a vehicle',
    run: (args) => {
      const radio = audio.parts?.radio;
      const sub = args[0] ?? '';
      if (!radio) throw new CommandError(`Audio is ${audio.state} (click the game first).`);
      if (sub === 'on') radioForced = true;
      else if (sub === 'auto') radioForced = false;
      else if (sub === 'off') {
        stationChosen = true;
        tune(-1, true);
      } else if (sub === 'next' || sub === 'prev') {
        stationChosen = true;
        tune(radio.nextStation(sub === 'next' ? 1 : -1), true);
      } else if (sub !== '') {
        const index = RADIO_STATIONS.findIndex(
          (s) => s.id === sub || s.name.toLowerCase().startsWith(sub.toLowerCase()),
        );
        if (index < 0) throw new CommandError(`Stations: ${RADIO_STATIONS.map((s) => s.id).join(', ')}`);
        stationChosen = true;
        radioForced = radioForced || !driving?.driving;
        tune(index, true);
      }
      return JSON.stringify(probeState().radio);
    },
  });
  commands.register({
    name: 'voice',
    usage: 'voice [<speaker> [n] [phone]]',
    help: "Rendered dialogue: status, or play a speaker's nth line (story ids, dj:<station>, announcer:<station>)",
    run: (args) => {
      const speaker = args[0];
      if (speaker === undefined) return JSON.stringify(probeState().dialogue);
      const script = fullVoiceScript();
      const lines = script.filter((l) => l.speaker === speaker);
      if (lines.length === 0)
        throw new CommandError(
          `No lines for "${speaker}". Speakers: ${[...new Set(script.map((l) => l.speaker))].join(', ')}`,
        );
      if (!audio.running) throw new CommandError(`Audio is ${audio.state} (click the game first).`);
      const n = Math.round(numberArg(args, 1, 'n', 0));
      const line = lines[((n % lines.length) + lines.length) % lines.length];
      playLine(line.speaker, line.text, 6, args[2] === 'phone');
      return `${line.speaker} ${n % lines.length}/${lines.length}: ${line.text}`;
    },
  });
  commands.register({
    name: 'passby',
    usage: 'passby [speed m/s]',
    help: 'A police car with its siren on drives past 10 m in front of the camera (Doppler test)',
    run: (args) => {
      if (passby) throw new CommandError('A pass-by is already running.');
      const speed = Math.min(60, Math.max(5, numberArg(args, 0, 'speed', 30)));
      const def = VEHICLES.find((d) => d.class === 'police');
      if (!def) throw new CommandError('No police vehicle defined.');
      const fx = cameraForward.x;
      const fz = cameraForward.z;
      const fl = Math.hypot(fx, fz) || 1;
      const rx = cameraRight.x;
      const rz = cameraRight.z;
      const rl = Math.hypot(rx, rz) || 1;
      const half = 160;
      const cx = listener.x + (fx / fl) * 10;
      const cz = listener.z + (fz / fl) * 10;
      const y = player ? player.player.motor.position.y - 0.4 : listener.y - 1.5;
      const x0 = cx - (rx / rl) * half;
      const z0 = cz - (rz / rl) * half;
      const vehicle = vehicles.spawn(def, x0, y, z0, Math.atan2(rx / rl, rz / rl), {
        engineOn: true,
        owner: 'free',
      });
      vehicle.siren = true;
      vehicle.aiDriven = true;
      // Starts beyond the parked-car despawn radius on Low: keep it alive until the run ends.
      vehicle.persistent = true;
      if (vehicle.sim instanceof RaycastVehicle) vehicle.sim.setKinematic(true);
      passby = {
        vehicle,
        x: x0,
        z: z0,
        y,
        dx: rx / rl,
        dz: rz / rl,
        speed,
        travelled: 0,
        length: half * 2,
        approachMax: 1,
        recedeMin: 1,
        samples: 0,
      };
      lastPassby = null;
      return `Pass-by at ${speed} m/s.`;
    },
  });

  // ---- probe and overlay -----------------------------------------------------------------------------
  const probeState = () => {
    const parts = audio.parts;
    const limiter = parts?.pool.limiter;
    const perBus: Record<string, number> = {};
    if (limiter) AUDIO_BUSES.forEach((b, i) => (perBus[b] = limiter.activeOnBus(i)));
    const buses: Record<string, number> = {};
    const levels: Record<string, number> = {};
    if (parts)
      for (const b of AUDIO_BUSES) {
        buses[b] = Number(parts.mixer.busGain(b).toFixed(3));
        const level = parts.mixer.busLevel(b);
        if (level >= 0) levels[b] = Number(level.toFixed(5));
      }
    const sirens: { vehicle: number; doppler: number; mode: string }[] = [];
    if (parts)
      for (let s = 0; s < parts.sirens.size; s++)
        if (parts.sirens.keyOf(s) >= 0)
          sirens.push({
            vehicle: parts.sirens.keyOf(s),
            doppler: Number(parts.sirens.dopplerOf(s).toFixed(4)),
            mode: parts.sirens.modeOf(s),
          });
    const pb = passby ?? lastPassby;
    return {
      state: audio.state,
      worklet: audio.workletState,
      sampleRate: parts?.ctx.sampleRate ?? 0,
      renderMs: Math.round(audio.renderMs),
      sounds: audio.bank.count,
      soundMB: Number(audio.bank.megabytes.toFixed(1)),
      updateMs: Number(updateMs.toFixed(3)),
      voices: {
        active: limiter?.active ?? 0,
        cap: limiter?.capacity ?? AUDIO_TUNING.voices,
        peak: limiter?.peak ?? 0,
        steals: limiter?.steals ?? 0,
        dropped: limiter?.dropped ?? 0,
        played: parts?.pool.played ?? 0,
        perBus,
      },
      engines: {
        active: audio.engines?.activeCount() ?? 0,
        size: audio.engines?.size ?? 0,
        bed: Number((audio.engines?.bedLevel ?? 0).toFixed(3)),
        bedVehicles: vehicleSounds.bedVehicles,
      },
      sirens,
      passby: pb
        ? {
            running: passby !== null,
            approachMax: Number(pb.approachMax.toFixed(4)),
            recedeMin: Number(pb.recedeMin.toFixed(4)),
            samples: pb.samples,
          }
        : null,
      radio: {
        on: parts?.radio.on ?? false,
        station: parts ? parts.radio.stationName : 'OFF',
        segment: parts?.radio.segmentKind ?? 'off',
        song: parts?.radio.songInfo() ?? null,
        lines: parts?.radio.linesSpoken ?? 0,
        voiced: parts?.radio.voicedLines ?? 0,
        babble: parts?.radio.babbleLines ?? 0,
        notes: parts?.radio.scheduledNotes() ?? 0,
        hud: radioHud.lastStation,
        lastLine: radioHud.lastLine,
      },
      dialogue: {
        lines: talk.voiced + talk.babble,
        voiced: talk.voiced,
        unvoiced: talk.unvoiced,
        source: talk.source,
        speaking: parts ? parts.speech.speaking || parts.dialogue.speaking : false,
        speaker: talk.lastSpeaker,
        phone: parts?.speech.phone ?? false,
        speechSeconds: Number((parts?.speech.seconds ?? 0).toFixed(2)),
        syllables: parts?.dialogue.syllables ?? 0,
        delayMs: talk.delayMs,
        ducked: parts?.mixer.dialogueDucked ?? false,
        clips: parts?.library?.catalog.clips.size ?? 0,
        packs: parts?.library?.packsRequested ?? 0,
        fetchedKB: Math.round((parts?.library?.fetchedBytes ?? 0) / 1024),
        decodes: parts?.library?.decodes ?? 0,
        cached: parts?.library?.cachedClips ?? 0,
        errors: parts?.library?.errors ?? [],
      },
      ambience: {
        traffic: Number(mix.traffic.toFixed(3)),
        water: Number(mix.water.toFixed(3)),
        rain: Number(mix.rain.toFixed(3)),
        wind: Number(mix.wind.toFixed(3)),
        crickets: Number(mix.crickets.toFixed(3)),
        nightlife: Number(mix.nightlife.toFixed(3)),
        oneShots: parts?.ambience.oneShots ?? 0,
        district: space.district,
        enclosed: Number(space.input.enclosed.toFixed(2)),
        tunnel: Number(space.tunnel.toFixed(2)),
      },
      reverb: parts ? { ...parts.mixer.reverb } : null,
      buses,
      levels,
      footsteps: footsteps.steps,
      stepCycles: Number(footsteps.playerCycles.toFixed(3)),
      lastStep:
        footsteps.steps > 0
          ? `${footsteps.last.surface}:${footsteps.last.gait}:${footsteps.last.foot === 0 ? 'L' : 'R'}`
          : null,
      rays: rays.casts,
      errors: audio.errors,
    };
  };
  probes.register('audio', probeState);
  engine.overlayLines.push(() => {
    const parts = audio.parts;
    if (!parts) return `audio ${audio.state} (click to start)`;
    const l = parts.pool.limiter;
    return `audio ${audio.state}  voices ${l.active}/${l.capacity} peak ${l.peak} steals ${l.steals}  engines ${audio.engines?.activeCount() ?? 0}/${audio.engines?.size ?? 0}  radio ${parts.radio.on ? parts.radio.stationName : 'off'}  ${updateMs.toFixed(2)} ms`;
  });
}
