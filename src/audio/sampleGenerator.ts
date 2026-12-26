/**
 * Synthesizes a realistic noisy podcast voice sample offline (no external assets).
 * Contains natural speech-cadence harmonic phrases + pauses + 50Hz/100Hz hum + broadband room hiss
 * + brief sibilance bursts so users can immediately audition dramatic A/B denoising.
 */

import { encodeWavArrayBuffer } from './wavCodec';

export interface SynthesizedSample {
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  durationSec: number;
  sizeBytes: number;
}

/** Deterministic PRNG (Mulberry32) so sample synthesis is consistent and testable */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateNoisyPodcastSample(
  sampleRate = 24000,
  durationSec = 4.8
): SynthesizedSample {
  const numSamples = Math.floor(sampleRate * durationSec);
  const mono = new Float32Array(numSamples);
  const rand = createRng(20260429);

  // Spoken phrase intervals (seconds): 3 podcast cadence phrases separated by quiet pauses
  const phrases: Array<{ start: number; end: number; basePitch: number; sibilantAt: number }> = [
    { start: 0.55, end: 1.55, basePitch: 152, sibilantAt: 1.05 },
    { start: 2.05, end: 3.15, basePitch: 138, sibilantAt: 2.68 },
    { start: 3.55, end: 4.35, basePitch: 164, sibilantAt: 3.92 },
  ];

  // Pink-ish filter state for natural air-conditioner room noise
  let pink0 = 0;
  let pink1 = 0;
  let pink2 = 0;
  let phaseFundamental = 0;
  let phaseFormant1 = 0;
  let phaseFormant2 = 0;
  let phaseFormant3 = 0;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;

    // 1. Background noise: 50Hz mains hum + 100Hz harmonic + broadband room/AC hiss
    const hum =
      0.068 * Math.sin(2 * Math.PI * 50 * t) +
      0.032 * Math.sin(2 * Math.PI * 100 * t + 0.4) +
      0.015 * Math.sin(2 * Math.PI * 150 * t);

    const white = (rand() * 2 - 1) * 0.5 + (rand() * 2 - 1) * 0.5;
    pink0 = 0.997 * pink0 + white * 0.029;
    pink1 = 0.985 * pink1 + white * 0.032;
    pink2 = 0.95 * pink2 + white * 0.048;
    const hiss = (pink0 + pink1 + pink2 + white * 0.28) * 0.145;

    // 2. Spoken vocal-band harmonics with syllable modulation
    let speech = 0;
    for (let p = 0; p < phrases.length; p++) {
      const ph = phrases[p];
      if (t >= ph.start && t <= ph.end) {
        const local = (t - ph.start) / (ph.end - ph.start);
        const phraseEnv = Math.sin(Math.PI * local);
        // Natural syllable rhythm (~4.2 syllables/sec)
        const syllable = 0.52 + 0.48 * Math.sin(2 * Math.PI * 4.2 * (t - ph.start));
        const env = Math.pow(Math.max(0, phraseEnv), 0.7) * Math.max(0.15, syllable);

        // Natural intonation contour
        const f0 = ph.basePitch * (1 + 0.12 * Math.sin(2 * Math.PI * 1.3 * local));
        const f1 = 560 + 180 * Math.sin(2 * Math.PI * 2.1 * local);
        const f2 = 1480 + 360 * Math.cos(2 * Math.PI * 1.7 * local);
        const f3 = 2650 + 220 * Math.sin(2 * Math.PI * 2.8 * local);

        phaseFundamental += (2 * Math.PI * f0) / sampleRate;
        phaseFormant1 += (2 * Math.PI * f1) / sampleRate;
        phaseFormant2 += (2 * Math.PI * f2) / sampleRate;
        phaseFormant3 += (2 * Math.PI * f3) / sampleRate;

        const voiced =
          0.34 * Math.sin(phaseFundamental) +
          0.24 * Math.sin(2 * phaseFundamental) +
          0.22 * Math.sin(phaseFormant1) +
          0.16 * Math.sin(phaseFormant2) +
          0.08 * Math.sin(phaseFormant3);

        // Occasional high-frequency sibilance burst ("s/sh") around 6.4 kHz
        const sibDist = Math.abs(t - ph.sibilantAt);
        const sibEnv = sibDist < 0.06 ? Math.cos((sibDist / 0.06) * (Math.PI / 2)) : 0;
        const sibilance =
          sibEnv * 0.14 * Math.sin(2 * Math.PI * 6400 * t + rand() * 1.5);

        speech += env * voiced + sibilance;
      }
    }

    mono[i] = Math.max(-0.98, Math.min(0.98, speech * 0.55 + hum + hiss));
  }

  const wavBuffer = encodeWavArrayBuffer([mono], sampleRate);

  return {
    name: '播客示例_含空调底噪与电流声.wav',
    channels: [mono],
    sampleRate,
    durationSec,
    sizeBytes: wavBuffer.byteLength,
  };
}
