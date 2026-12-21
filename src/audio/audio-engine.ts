/**
 * Dual-mode Web Audio engine: 4-channel Chiptune Tracker synth +
 * external `.opus`/`.ogg` streaming slot + throttled, pitch-jittered SFX.
 *
 * Pure seams (`midiToHz`, pulse coefficients, tracker lookahead windowing,
 * SFX throttle gating) run in Node without browser globals. The
 * AudioContext is created lazily on `unlock()` and every entry point is a
 * safe no-op when Web Audio is absent.
 */

import { SimEventKind, type SimEventQueue } from '../sim/pools';
import { PROTOTYPE_CHIPTUNE_TRACK } from './placeholder-tracks';

export type PulseDuty = 0.125 | 0.25 | 0.5;

export interface AdsrEnvelope {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

export interface TrackerNoteEvent {
  step: number;
  midi: number;
  lengthSteps?: number;
  velocity?: number;
  duty?: PulseDuty;
  arpSemitones?: number[];
  vibrato?: { rateHz: number; depthSemitones: number };
}

export interface TrackerChannelPattern {
  instrument: {
    waveform: 'pulse' | 'triangle' | 'noise';
    duty?: PulseDuty;
    volume: number;
    adsr: AdsrEnvelope;
  };
  notes: TrackerNoteEvent[];
}

export interface TrackerTrack {
  name: string;
  bpm: number;
  stepsPerBeat: number;
  totalSteps: number;
  channels: {
    pulse1: TrackerChannelPattern;
    pulse2: TrackerChannelPattern;
    triangle: TrackerChannelPattern;
    noise: TrackerChannelPattern;
  };
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Fourier coefficients for a pulse wave of the given duty cycle, for
 * `AudioContext.createPeriodicWave`. Index 0 is DC (zero).
 */
export function buildPulseWaveCoefficients(
  duty: PulseDuty,
  harmonics = 32,
): { real: Float32Array; imag: Float32Array } {
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  for (let n = 1; n <= harmonics; n += 1) {
    imag[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty);
  }
  return { real, imag };
}

export interface TrackerScheduleState {
  nextStep: number;
  nextStepTimeSec: number;
  loopCount: number;
}

export interface ScheduledStep {
  step: number;
  timeSec: number;
  loopCount: number;
}

export function createTrackerScheduleState(
  startTimeSec: number,
  startStep = 0,
): TrackerScheduleState {
  return { nextStep: startStep, nextStepTimeSec: startTimeSec, loopCount: 0 };
}

export function trackerStepDurationSec(track: TrackerTrack): number {
  return 60 / track.bpm / track.stepsPerBeat;
}

/**
 * Lookahead step windowing: returns every step scheduled in
 * [cursorTimeSec, windowEndSec), advancing `state` past them. Steps
 * already behind the cursor (e.g. after a suspended tab) are skipped
 * without being emitted, so nothing double-schedules; wrapping across
 * `totalSteps` is seamless (final step -> step 0, loopCount increments).
 */
export function computeTrackerStepsInWindow(
  track: TrackerTrack,
  cursorTimeSec: number,
  windowEndSec: number,
  state: TrackerScheduleState,
): ScheduledStep[] {
  const stepDur = trackerStepDurationSec(track);
  const scheduled: ScheduledStep[] = [];
  while (state.nextStepTimeSec < windowEndSec) {
    if (state.nextStepTimeSec >= cursorTimeSec) {
      scheduled.push({
        step: state.nextStep,
        timeSec: state.nextStepTimeSec,
        loopCount: state.loopCount,
      });
    }
    state.nextStep += 1;
    if (state.nextStep >= track.totalSteps) {
      state.nextStep = 0;
      state.loopCount += 1;
    }
    state.nextStepTimeSec += stepDur;
  }
  return scheduled;
}

// ---------------------------------------------------------------------------
// SFX throttle / polyphony guard
// ---------------------------------------------------------------------------

export type SfxKind =
  | 'fire'
  | 'hit'
  | 'kill'
  | 'pickup'
  | 'level_up'
  | 'player_hurt'
  | 'ui_socket'
  | 'ui_unsocket'
  | 'ui_jeweller'
  | 'ui_error';

const SFX_KINDS: readonly SfxKind[] = [
  'fire',
  'hit',
  'kill',
  'pickup',
  'level_up',
  'player_hurt',
  'ui_socket',
  'ui_unsocket',
  'ui_jeweller',
  'ui_error',
];

export const SFX_MIN_INTERVAL_MS = 35;
export const SFX_MAX_CONCURRENT = 12;

export interface SfxThrottleState {
  lastTriggerMs: Float64Array;
  voiceEndMs: Float64Array;
  activeVoices: number;
}

export function createSfxThrottleState(): SfxThrottleState {
  const lastTriggerMs = new Float64Array(SFX_KINDS.length);
  lastTriggerMs.fill(Number.NEGATIVE_INFINITY);
  return {
    lastTriggerMs,
    voiceEndMs: new Float64Array(64),
    activeVoices: 0,
  };
}

/**
 * Anti-clipping gate: per-kind minimum re-trigger interval plus a global
 * concurrent voice cap. Voices expire after `voiceDurationMs`.
 */
export function tryAcquireSfxSlot(
  state: SfxThrottleState,
  kind: SfxKind,
  nowMs: number,
  minIntervalMs: number = SFX_MIN_INTERVAL_MS,
  maxConcurrent: number = SFX_MAX_CONCURRENT,
  voiceDurationMs = 200,
): boolean {
  // Prune expired voices (compact in place).
  let write = 0;
  for (let i = 0; i < state.activeVoices; i += 1) {
    const end = state.voiceEndMs[i] ?? 0;
    if (end > nowMs) {
      state.voiceEndMs[write] = end;
      write += 1;
    }
  }
  state.activeVoices = write;

  const kindIndex = SFX_KINDS.indexOf(kind);
  if (kindIndex === -1) return false;
  if (nowMs - (state.lastTriggerMs[kindIndex] ?? 0) < minIntervalMs) return false;
  if (state.activeVoices >= maxConcurrent) return false;
  if (state.activeVoices >= state.voiceEndMs.length) return false;

  state.lastTriggerMs[kindIndex] = nowMs;
  state.voiceEndMs[state.activeVoices] = nowMs + voiceDurationMs;
  state.activeVoices += 1;
  return true;
}

/** ±6% pitch jitter factor in [0.94, 1.06]. */
export function pitchJitterFactor(random01: number): number {
  const clamped = Math.min(1, Math.max(0, random01));
  return 0.94 + clamped * 0.12;
}

// ---------------------------------------------------------------------------
// AudioEngine (browser; safe no-op in Node)
// ---------------------------------------------------------------------------

export interface AudioEngine {
  unlock(): void;
  playTrackerTrack(track?: TrackerTrack): void;
  playExternalTrack(url: string): void;
  stopMusic(): void;
  playSfx(kind: SfxKind): boolean;
  consumeSimEvents(events: SimEventQueue): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  setMusicVolume(v: number): void;
  setSfxVolume(v: number): void;
  dispose(): void;
}

const SFX_VOICE_MS: Record<SfxKind, number> = {
  fire: 90,
  hit: 70,
  kill: 180,
  pickup: 120,
  level_up: 450,
  player_hurt: 220,
  ui_socket: 110,
  ui_unsocket: 110,
  ui_jeweller: 260,
  ui_error: 160,
};

export function createAudioEngine(): AudioEngine {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let musicGain: GainNode | null = null;
  let sfxGain: GainNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let muted = false;
  let musicVolume = 0.7;
  let sfxVolume = 0.8;
  const throttle = createSfxThrottleState();
  const pulseWaves = new Map<PulseDuty, PeriodicWave>();

  let trackerTimer: ReturnType<typeof setInterval> | null = null;
  let trackerState: TrackerScheduleState | null = null;
  let trackerTrack: TrackerTrack | null = null;
  let externalAudio: HTMLAudioElement | null = null;
  let externalSource: MediaElementAudioSourceNode | null = null;

  function applyVolumes(): void {
    if (!ctx || !masterGain || !musicGain || !sfxGain) return;
    const now = ctx.currentTime;
    masterGain.gain.setValueAtTime(muted ? 0 : 1, now);
    musicGain.gain.setValueAtTime(musicVolume, now);
    sfxGain.gain.setValueAtTime(sfxVolume, now);
  }

  function unlock(): void {
    if (ctx) {
      void ctx.resume().catch(() => undefined);
      return;
    }
    const Ctor =
      typeof AudioContext !== 'undefined'
        ? AudioContext
        : typeof window !== 'undefined'
          ? (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext
          : undefined;
    if (!Ctor) return;
    ctx = new Ctor();
    masterGain = ctx.createGain();
    musicGain = ctx.createGain();
    sfxGain = ctx.createGain();
    musicGain.connect(masterGain);
    sfxGain.connect(masterGain);
    masterGain.connect(ctx.destination);
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    applyVolumes();
    void ctx.resume().catch(() => undefined);
  }

  function pulseWave(duty: PulseDuty): PeriodicWave | null {
    if (!ctx) return null;
    let wave = pulseWaves.get(duty);
    if (!wave) {
      const { real, imag } = buildPulseWaveCoefficients(duty);
      wave = ctx.createPeriodicWave(real, imag);
      pulseWaves.set(duty, wave);
    }
    return wave;
  }

  function envelope(
    gain: GainNode,
    startSec: number,
    durationSec: number,
    peak: number,
    adsr: AdsrEnvelope,
  ): void {
    const param = gain.gain;
    const sustainLevel = peak * adsr.sustain;
    const endSec = startSec + durationSec;
    // Clamp segment boundaries monotonically inside [startSec, endSec] so
    // short notes never schedule release before attack+decay completes.
    const attackEnd = Math.min(endSec, Math.max(startSec, startSec + adsr.attack));
    const decayEnd = Math.min(
      endSec,
      Math.max(attackEnd, startSec + adsr.attack + adsr.decay),
    );
    const releaseStart = Math.min(
      endSec,
      Math.max(decayEnd, endSec - adsr.release),
    );
    param.setValueAtTime(0, startSec);
    param.linearRampToValueAtTime(peak, attackEnd);
    param.linearRampToValueAtTime(sustainLevel, decayEnd);
    param.setValueAtTime(sustainLevel, releaseStart);
    param.linearRampToValueAtTime(0, endSec);
  }

  function scheduleTrackerNote(
    channel: TrackerChannelPattern,
    note: TrackerNoteEvent,
    startSec: number,
    stepDur: number,
  ): void {
    if (!ctx || !musicGain) return;
    const duration = stepDur * (note.lengthSteps ?? 1);
    const peak = channel.instrument.volume * (note.velocity ?? 1);
    const gain = ctx.createGain();
    gain.connect(musicGain);
    envelope(gain, startSec, duration, peak, channel.instrument.adsr);

    if (channel.instrument.waveform === 'noise') {
      if (!noiseBuffer) return;
      const source = ctx.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      if (note.midi === 36) {
        filter.type = 'lowpass';
        filter.frequency.value = 160;
      } else if (note.midi === 38) {
        filter.type = 'bandpass';
        filter.frequency.value = 1800;
      } else {
        filter.type = 'highpass';
        filter.frequency.value = 6000;
      }
      source.connect(filter);
      filter.connect(gain);
      source.start(startSec);
      source.stop(startSec + duration + 0.05);
      return;
    }

    const osc = ctx.createOscillator();
    if (channel.instrument.waveform === 'pulse') {
      const wave = pulseWave(note.duty ?? channel.instrument.duty ?? 0.25);
      if (wave) osc.setPeriodicWave(wave);
      else osc.type = 'square';
    } else {
      osc.type = 'triangle';
    }
    const baseHz = midiToHz(note.midi);
    osc.frequency.setValueAtTime(baseHz, startSec);
    if (note.arpSemitones && note.arpSemitones.length > 0) {
      const arpStep = 1 / 60;
      const count = Math.floor(duration / arpStep);
      for (let i = 0; i < count; i += 1) {
        const semis = note.arpSemitones[i % note.arpSemitones.length] ?? 0;
        osc.frequency.setValueAtTime(
          baseHz * Math.pow(2, semis / 12),
          startSec + i * arpStep,
        );
      }
    }
    if (note.vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = note.vibrato.rateHz;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = baseHz * (Math.pow(2, note.vibrato.depthSemitones / 12) - 1);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      lfo.start(startSec);
      lfo.stop(startSec + duration + 0.05);
    }
    osc.connect(gain);
    osc.start(startSec);
    osc.stop(startSec + duration + 0.05);
  }

  function stopTracker(): void {
    if (trackerTimer !== null) {
      clearInterval(trackerTimer);
      trackerTimer = null;
    }
    trackerState = null;
    trackerTrack = null;
  }

  function stopExternal(): void {
    if (externalAudio) {
      externalAudio.pause();
      externalAudio.removeAttribute('src');
      externalAudio.load();
    }
  }

  function playTrackerTrack(track: TrackerTrack = PROTOTYPE_CHIPTUNE_TRACK): void {
    unlock();
    if (!ctx) return;
    stopExternal();
    stopTracker();
    trackerTrack = track;
    trackerState = createTrackerScheduleState(ctx.currentTime + 0.06);
    const channels = [
      track.channels.pulse1,
      track.channels.pulse2,
      track.channels.triangle,
      track.channels.noise,
    ];
    const stepDur = trackerStepDurationSec(track);
    const schedule = (): void => {
      if (!ctx || !trackerState || !trackerTrack) return;
      const steps = computeTrackerStepsInWindow(
        trackerTrack,
        ctx.currentTime,
        ctx.currentTime + 0.12,
        trackerState,
      );
      for (const scheduled of steps) {
        for (const channel of channels) {
          for (const note of channel.notes) {
            if (note.step === scheduled.step) {
              scheduleTrackerNote(channel, note, scheduled.timeSec, stepDur);
            }
          }
        }
      }
    };
    schedule();
    trackerTimer = setInterval(schedule, 25);
  }

  function playExternalTrack(url: string): void {
    unlock();
    if (typeof Audio === 'undefined') return;
    stopTracker();
    if (!externalAudio) {
      externalAudio = new Audio();
      externalAudio.loop = true;
      externalAudio.crossOrigin = 'anonymous';
      if (ctx && musicGain && !externalSource) {
        try {
          externalSource = ctx.createMediaElementSource(externalAudio);
          externalSource.connect(musicGain);
        } catch {
          externalSource = null;
        }
      }
    }
    externalAudio.src = url;
    void externalAudio.play().catch(() => undefined);
  }

  function stopMusic(): void {
    stopTracker();
    stopExternal();
  }

  function synthSfx(kind: SfxKind, jitter: number): void {
    if (!ctx || !sfxGain) return;
    const now = ctx.currentTime;
    const duration = SFX_VOICE_MS[kind] / 1000;
    const gain = ctx.createGain();
    gain.connect(sfxGain);
    const adsr: AdsrEnvelope = { attack: 0.002, decay: 0.04, sustain: 0.3, release: 0.05 };
    envelope(gain, now, duration, 0.5, adsr);

    if (kind === 'hit' || kind === 'kill' || kind === 'player_hurt') {
      if (!noiseBuffer) return;
      const source = ctx.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;
      source.playbackRate.value = jitter;
      const filter = ctx.createBiquadFilter();
      filter.type = kind === 'hit' ? 'bandpass' : 'lowpass';
      filter.frequency.value = kind === 'hit' ? 2400 : 500;
      source.connect(filter);
      filter.connect(gain);
      source.start(now);
      source.stop(now + duration + 0.05);
      return;
    }

    const osc = ctx.createOscillator();
    const baseHz =
      kind === 'fire'
        ? 880
        : kind === 'pickup'
          ? 1320
          : kind === 'level_up'
            ? 660
            : kind === 'ui_socket'
              ? 990
              : kind === 'ui_unsocket'
                ? 740
                : kind === 'ui_jeweller'
                  ? 1560
                  : 220;
    osc.type = kind === 'level_up' || kind === 'ui_jeweller' ? 'triangle' : 'square';
    osc.frequency.setValueAtTime(baseHz * jitter, now);
    if (kind === 'fire') {
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.4 * jitter, now + duration);
    } else if (kind === 'level_up' || kind === 'pickup' || kind === 'ui_jeweller') {
      osc.frequency.exponentialRampToValueAtTime(baseHz * 1.5 * jitter, now + duration);
    }
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  function playSfx(kind: SfxKind): boolean {
    if (!ctx) return false;
    const nowMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (
      !tryAcquireSfxSlot(
        throttle,
        kind,
        nowMs,
        SFX_MIN_INTERVAL_MS,
        SFX_MAX_CONCURRENT,
        SFX_VOICE_MS[kind],
      )
    ) {
      return false;
    }
    synthSfx(kind, pitchJitterFactor(Math.random()));
    return true;
  }

  function consumeSimEvents(events: SimEventQueue): void {
    for (let i = 0; i < events.count; i += 1) {
      const kind = events.kind[i];
      if (kind === SimEventKind.FIRE) playSfx('fire');
      else if (kind === SimEventKind.HIT) playSfx('hit');
      else if (kind === SimEventKind.KILL) playSfx('kill');
      else if (kind === SimEventKind.PICKUP) playSfx('pickup');
      else if (kind === SimEventKind.LEVEL_UP) playSfx('level_up');
      else if (kind === SimEventKind.PLAYER_HURT) playSfx('player_hurt');
    }
  }

  return {
    unlock,
    playTrackerTrack,
    playExternalTrack,
    stopMusic,
    playSfx,
    consumeSimEvents,
    setMuted(value: boolean): void {
      muted = value;
      applyVolumes();
    },
    isMuted(): boolean {
      return muted;
    },
    setMusicVolume(v: number): void {
      musicVolume = Math.min(1, Math.max(0, v));
      applyVolumes();
    },
    setSfxVolume(v: number): void {
      sfxVolume = Math.min(1, Math.max(0, v));
      applyVolumes();
    },
    dispose(): void {
      stopMusic();
      if (externalSource) {
        externalSource.disconnect();
        externalSource = null;
      }
      externalAudio = null;
      if (ctx) {
        void ctx.close().catch(() => undefined);
        ctx = null;
      }
      masterGain = null;
      musicGain = null;
      sfxGain = null;
      noiseBuffer = null;
      pulseWaves.clear();
    },
  };
}
