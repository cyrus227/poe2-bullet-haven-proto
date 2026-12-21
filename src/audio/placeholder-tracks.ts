/**
 * Default in-memory chiptune BGM: energetic 128-step looping combat track
 * using all 4 tracker channels. Zero external audio downloads; swap in a
 * FamiStudio/Furnace/DAW export later via `playExternalTrack`.
 */

import type { TrackerChannelPattern, TrackerNoteEvent, TrackerTrack } from './audio-engine';

const TOTAL_STEPS = 128;
const STEPS_PER_BAR = 16;
// Am - F - C - G, two bars each. Roots as MIDI notes.
const BAR_ROOTS = [45, 45, 41, 41, 48, 48, 43, 43];
const CHORD_TONES: readonly (readonly number[])[] = [
  [0, 3, 7, 12],
  [0, 3, 7, 12],
  [0, 4, 7, 12],
  [0, 4, 7, 12],
  [0, 4, 7, 12],
  [0, 4, 7, 12],
  [0, 4, 7, 12],
  [0, 4, 7, 12],
];

function pulseLead(): TrackerChannelPattern {
  const notes: TrackerNoteEvent[] = [];
  for (let bar = 0; bar < 8; bar += 1) {
    const root = (BAR_ROOTS[bar] ?? 45) + 24;
    const tones = CHORD_TONES[bar] ?? [0, 3, 7, 12];
    for (let step = 0; step < STEPS_PER_BAR; step += 2) {
      const tone = tones[(step / 2 + bar) % tones.length] ?? 0;
      notes.push({
        step: bar * STEPS_PER_BAR + step,
        midi: root + tone,
        lengthSteps: 2,
        velocity: step % 8 === 0 ? 0.9 : 0.65,
        duty: step % 8 < 4 ? 0.25 : 0.125,
        arpSemitones: step % 16 === 14 ? [0, 12] : undefined,
      });
    }
  }
  return {
    instrument: {
      waveform: 'pulse',
      duty: 0.25,
      volume: 0.32,
      adsr: { attack: 0.004, decay: 0.06, sustain: 0.55, release: 0.05 },
    },
    notes,
  };
}

function pulseHarmony(): TrackerChannelPattern {
  const notes: TrackerNoteEvent[] = [];
  for (let bar = 0; bar < 8; bar += 1) {
    const root = (BAR_ROOTS[bar] ?? 45) + 12;
    const tones = CHORD_TONES[bar] ?? [0, 3, 7, 12];
    for (let step = 0; step < STEPS_PER_BAR; step += 4) {
      notes.push({
        step: bar * STEPS_PER_BAR + step,
        midi: root + (tones[1] ?? 3),
        lengthSteps: 4,
        velocity: 0.5,
        duty: 0.5,
        vibrato: { rateHz: 5.5, depthSemitones: 0.35 },
      });
    }
  }
  return {
    instrument: {
      waveform: 'pulse',
      duty: 0.5,
      volume: 0.2,
      adsr: { attack: 0.01, decay: 0.1, sustain: 0.6, release: 0.08 },
    },
    notes,
  };
}

function triangleBass(): TrackerChannelPattern {
  const notes: TrackerNoteEvent[] = [];
  for (let bar = 0; bar < 8; bar += 1) {
    const root = BAR_ROOTS[bar] ?? 45;
    for (let step = 0; step < STEPS_PER_BAR; step += 2) {
      notes.push({
        step: bar * STEPS_PER_BAR + step,
        midi: step % 8 === 6 ? root + 12 : root,
        lengthSteps: 2,
        velocity: 0.95,
      });
    }
  }
  return {
    instrument: {
      waveform: 'triangle',
      volume: 0.5,
      adsr: { attack: 0.003, decay: 0.05, sustain: 0.8, release: 0.04 },
    },
    notes,
  };
}

function noisePercussion(): TrackerChannelPattern {
  // MIDI encodes the drum voice: 36 kick, 38 snare, 42 closed hat.
  const notes: TrackerNoteEvent[] = [];
  for (let step = 0; step < TOTAL_STEPS; step += 1) {
    const inBar = step % STEPS_PER_BAR;
    if (inBar % 4 === 0) notes.push({ step, midi: 36, lengthSteps: 1, velocity: 1 });
    if (inBar === 4 || inBar === 12) {
      notes.push({ step, midi: 38, lengthSteps: 1, velocity: 0.8 });
    }
    if (inBar % 2 === 1) notes.push({ step, midi: 42, lengthSteps: 1, velocity: 0.4 });
  }
  return {
    instrument: {
      waveform: 'noise',
      volume: 0.4,
      adsr: { attack: 0.001, decay: 0.04, sustain: 0.1, release: 0.03 },
    },
    notes,
  };
}

export const PROTOTYPE_CHIPTUNE_TRACK: TrackerTrack = {
  name: 'PROTOTYPE_CHIPTUNE_TRACK',
  bpm: 150,
  stepsPerBeat: 4,
  totalSteps: TOTAL_STEPS,
  channels: {
    pulse1: pulseLead(),
    pulse2: pulseHarmony(),
    triangle: triangleBass(),
    noise: noisePercussion(),
  },
};
