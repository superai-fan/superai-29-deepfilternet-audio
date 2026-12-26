/**
 * Offline Audio DSP Engine for SuperAI 播客降噪台.
 * Pipeline:
 * 1. High-pass filter (removes 50/60Hz electrical hum & low-end rumble)
 * 2. STFT Spectral-Gate / Wiener Noise Suppression with Vocal Protection
 * 3. Dynamic Sibilance De-esser (5.2 - 9.5 kHz)
 * 4. Vocal Mid-Range Clarity EQ (240 Hz mud trim + 2.8 kHz presence lift)
 * 5. Loudness Normalization to target LUFS + Soft Peak Limiter (-1.0 dBTP)
 */

import { AcousticMetrics, DspParams, SpectrogramData } from '../types/audio';
import { createHannWindow, fftInPlace } from './fft';
import { encodeWavBlob } from './wavCodec';

const EPS = 1e-10;

export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const len = channels[0].length;
  const mono = new Float32Array(len);
  const scale = 1 / channels.length;
  for (let ch = 0; ch < channels.length; ch++) {
    const src = channels[ch];
    for (let i = 0; i < len; i++) {
      mono[i] += src[i] * scale;
    }
  }
  return mono;
}

interface FrameStats {
  rmsDb: number;
  noiseFloorDb: number;
  speechLevelDb: number;
  snrDb: number;
  peakDb: number;
  loudnessLufs: number;
}

export function measureSignalStats(samples: Float32Array, sampleRate: number): FrameStats {
  const n = samples.length;
  if (n === 0) {
    return {
      rmsDb: -90,
      noiseFloorDb: -90,
      speechLevelDb: -90,
      snrDb: 0,
      peakDb: -90,
      loudnessLufs: -90,
    };
  }

  const frameLen = Math.max(256, Math.round(sampleRate * 0.025));
  const hop = Math.max(128, frameLen >> 1);
  const numFrames = Math.max(1, 1 + Math.floor((n - frameLen) / hop));
  const frameRms = new Float64Array(numFrames);

  let totalSq = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i];
    totalSq += v * v;
    const absV = Math.abs(v);
    if (absV > peak) peak = absV;
  }

  if (n >= frameLen) {
    for (let f = 0; f < numFrames; f++) {
      const start = f * hop;
      let sum = 0;
      for (let j = 0; j < frameLen; j++) {
        const s = samples[start + j];
        sum += s * s;
      }
      frameRms[f] = Math.sqrt(sum / frameLen + EPS);
    }
  } else {
    frameRms[0] = Math.sqrt(totalSq / n + EPS);
  }

  const sorted = Array.from(frameRms).sort((a, b) => a - b);
  const p15 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.15))];
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];

  const overallRms = Math.sqrt(totalSq / n + EPS);
  const rmsDb = 20 * Math.log10(Math.max(overallRms, EPS));
  const noiseFloorDb = 20 * Math.log10(Math.max(p15, EPS));
  const speechLevelDb = 20 * Math.log10(Math.max(p90, EPS));
  const peakDb = 20 * Math.log10(Math.max(peak, EPS));
  const snrDb = Math.max(0, speechLevelDb - noiseFloorDb);
  // Active-weighted loudness approximation matching broadcast/podcast speech metering
  const loudnessLufs = 0.65 * speechLevelDb + 0.35 * rmsDb - 0.691;

  return {
    rmsDb: Number(rmsDb.toFixed(2)),
    noiseFloorDb: Number(noiseFloorDb.toFixed(2)),
    speechLevelDb: Number(speechLevelDb.toFixed(2)),
    snrDb: Number(snrDb.toFixed(2)),
    peakDb: Number(peakDb.toFixed(2)),
    loudnessLufs: Number(loudnessLufs.toFixed(2)),
  };
}

/**
 * Process a single audio channel through the complete offline DSP pipeline.
 */
export function processChannelDsp(
  input: Float32Array,
  sampleRate: number,
  params: DspParams
): Float32Array {
  const n = input.length;
  if (n === 0) return new Float32Array(0);

  const nFft = sampleRate >= 22050 ? 1024 : 512;
  const hop = nFft >> 2; // 75% overlap
  const halfBins = (nFft >> 1) + 1;
  const win = createHannWindow(nFft);

  // Reflect-pad edges for clean overlap-add reconstruction
  const padLeft = nFft >> 1;
  const padRight = nFft;
  const paddedLen = n + padLeft + padRight;
  const padded = new Float32Array(paddedLen);

  for (let i = 0; i < padLeft; i++) {
    const srcIdx = Math.min(n - 1, padLeft - i);
    padded[i] = input[srcIdx];
  }
  padded.set(input, padLeft);
  for (let i = 0; i < padRight; i++) {
    const srcIdx = Math.max(0, n - 2 - i);
    padded[padLeft + n + i] = input[srcIdx];
  }

  const numFrames = 1 + Math.floor((paddedLen - nFft) / hop);

  // Precompute per-bin frequency response arrays
  const freqs = new Float32Array(halfBins);
  const hpGain = new Float32Array(halfBins);
  const eqGain = new Float32Array(halfBins);
  const alphaVec = new Float32Array(halfBins);

  const strengthNorm = Math.max(0, Math.min(1, params.denoiseStrength / 100));
  const protectNorm = Math.max(0, Math.min(1, params.voiceProtection / 100));
  const deEssNorm = Math.max(0, Math.min(1, params.deEssStrength / 100));
  const hpCutoff = Math.max(20, Math.min(params.highpassHz, sampleRate * 0.4));

  const baseAlpha = 0.8 + 3.4 * strengthNorm;
  const floorGain = Math.max(0.008, 0.22 * (1 - 0.92 * strengthNorm));

  const sibIndices: number[] = [];
  const midIndices: number[] = [];

  for (let b = 0; b < halfBins; b++) {
    const f = (b * sampleRate) / nFft;
    freqs[b] = f;

    // 2nd-order Butterworth high-pass magnitude
    if (b === 0) {
      hpGain[b] = 0;
    } else {
      const ratio = hpCutoff / f;
      const r2 = ratio * ratio;
      hpGain[b] = 1 / Math.sqrt(1 + r2 * r2);
    }

    // Vocal clarity EQ: slight 240Hz mud cut + 2.8kHz presence boost
    const mudDiff = (f - 240) / 85;
    const presDiff = (f - 2800) / 900;
    const mudBell = Math.exp(-0.5 * mudDiff * mudDiff);
    const presBell = Math.exp(-0.5 * presDiff * presDiff);
    eqGain[b] =
      (1 - 0.12 * strengthNorm * mudBell) *
      (1 + (0.14 + 0.14 * protectNorm) * presBell);

    // Band-dependent oversubtraction (gentler inside vocal formants 280-3400Hz)
    const isVocal = f >= 280 && f <= 3400;
    alphaVec[b] = isVocal ? baseAlpha * (1 - 0.28 * protectNorm) : baseAlpha;

    if (f >= 5200 && f <= 9500) sibIndices.push(b);
    if (f >= 300 && f <= 3000) midIndices.push(b);
  }

  // Pass 1: STFT forward transform & store half-spectrum + frame energy
  const reAll = new Float32Array(numFrames * halfBins);
  const imAll = new Float32Array(numFrames * halfBins);
  const powerHpAll = new Float32Array(numFrames * halfBins);
  const frameEnergies = new Float64Array(numFrames);

  const reBuf = new Float32Array(nFft);
  const imBuf = new Float32Array(nFft);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    for (let j = 0; j < nFft; j++) {
      reBuf[j] = padded[start + j] * win[j];
      imBuf[j] = 0;
    }
    fftInPlace(reBuf, imBuf, false);

    const rowOffset = f * halfBins;
    let energySum = 0;
    for (let b = 0; b < halfBins; b++) {
      const r = reBuf[b];
      const im = imBuf[b];
      reAll[rowOffset + b] = r;
      imAll[rowOffset + b] = im;
      const hp = hpGain[b];
      const pHp = (r * r + im * im) * hp * hp;
      powerHpAll[rowOffset + b] = pHp;
      energySum += pHp;
    }
    frameEnergies[f] = energySum / halfBins;
  }

  // Pass 2: Estimate stationary noise PSD from quietest 18% of frames
  const frameOrder = Array.from({ length: numFrames }, (_, idx) => idx);
  frameOrder.sort((a, b) => frameEnergies[a] - frameEnergies[b]);
  const numNoiseFrames = Math.max(3, Math.round(numFrames * 0.18));
  const noisePsd = new Float32Array(halfBins);

  for (let k = 0; k < numNoiseFrames; k++) {
    const rowOffset = frameOrder[k] * halfBins;
    for (let b = 0; b < halfBins; b++) {
      noisePsd[b] += powerHpAll[rowOffset + b];
    }
  }
  for (let b = 0; b < halfBins; b++) {
    noisePsd[b] = noisePsd[b] / numNoiseFrames + 1e-12;
  }

  // Pass 3: Spectral-gate + temporal smoothing + de-esser + EQ + IFFT overlap-add
  const outPadded = new Float32Array(paddedLen);
  const winNorm = new Float32Array(paddedLen);
  const prevGain = new Float32Array(halfBins);
  prevGain.fill(1);

  const attack = 0.35;
  const release = 0.65;

  for (let f = 0; f < numFrames; f++) {
    const rowOffset = f * halfBins;

    // Dynamic de-esser attenuation for this frame
    let sibScale = 1;
    if (deEssNorm > 0.01 && sibIndices.length > 0 && midIndices.length > 0) {
      let sibSum = 0;
      for (let i = 0; i < sibIndices.length; i++) {
        sibSum += powerHpAll[rowOffset + sibIndices[i]];
      }
      let midSum = 0;
      for (let i = 0; i < midIndices.length; i++) {
        midSum += powerHpAll[rowOffset + midIndices[i]];
      }
      const sibMean = sibSum / sibIndices.length;
      const midMean = midSum / midIndices.length + 1e-12;
      const excess = Math.max(0, Math.min(4, sibMean / (midMean * 0.45) - 1));
      sibScale = 1 / (1 + deEssNorm * 0.85 * excess);
    }

    // Apply total gain to positive frequencies & reconstruct Hermitian symmetry
    for (let b = 0; b < halfBins; b++) {
      const pHp = powerHpAll[rowOffset + b];
      const ratio = (alphaVec[b] * noisePsd[b]) / (pHp + 1e-12);
      const rawG = Math.max(floorGain, 1 - ratio);

      const prev = prevGain[b];
      const coeff = rawG > prev ? attack : release;
      const smoothG = f === 0 ? rawG : coeff * prev + (1 - coeff) * rawG;
      prevGain[b] = smoothG;

      let totalG = hpGain[b] * smoothG * eqGain[b];
      const freq = freqs[b];
      if (sibScale < 1 && freq >= 5200 && freq <= 9500) {
        totalG *= sibScale;
      }

      const r = reAll[rowOffset + b] * totalG;
      const im = imAll[rowOffset + b] * totalG;
      reBuf[b] = r;
      imBuf[b] = im;
      if (b > 0 && b < halfBins - 1) {
        reBuf[nFft - b] = r;
        imBuf[nFft - b] = -im;
      }
    }

    fftInPlace(reBuf, imBuf, true);

    const start = f * hop;
    for (let j = 0; j < nFft; j++) {
      const w = win[j];
      outPadded[start + j] += reBuf[j] * w;
      winNorm[start + j] += w * w;
    }
  }

  const enhanced = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = padLeft + i;
    const denom = winNorm[idx];
    enhanced[i] = denom > 1e-6 ? outPadded[idx] / denom : outPadded[idx];
  }

  // Pass 4: Loudness normalization toward targetLufs + soft limiter (-1.0 dBTP)
  const postStats = measureSignalStats(enhanced, sampleRate);
  if (postStats.loudnessLufs > -55) {
    const gainDb = Math.max(-12, Math.min(16, params.targetLufs - postStats.loudnessLufs));
    const gainLin = Math.pow(10, gainDb / 20);
    for (let i = 0; i < n; i++) {
      enhanced[i] *= gainLin;
    }
  }

  // Soft ceiling limiter at -1.0 dBTP (~0.891)
  const ceiling = 0.891;
  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(enhanced[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > ceiling) {
    for (let i = 0; i < n; i++) {
      enhanced[i] = ceiling * Math.tanh(enhanced[i] / ceiling);
    }
  }

  return enhanced;
}

/**
 * Downsample audio samples into visual amplitude envelope peaks (0..1).
 */
export function computeWaveformPeaks(samples: Float32Array, numBars = 240): Float32Array {
  const peaks = new Float32Array(numBars);
  if (samples.length === 0) return peaks;
  const blockSize = Math.max(1, Math.floor(samples.length / numBars));

  for (let i = 0; i < numBars; i++) {
    const start = i * blockSize;
    const end = Math.min(samples.length, start + blockSize);
    let maxVal = 0;
    for (let j = start; j < end; j++) {
      const v = Math.abs(samples[j]);
      if (v > maxVal) maxVal = v;
    }
    peaks[i] = Math.min(1, maxVal);
  }
  return peaks;
}

/**
 * Compute real STFT log-magnitude spectrogram up to 8 kHz for Canvas visualization.
 */
export function computeSpectrogram(
  samples: Float32Array,
  sampleRate: number,
  targetCols = 140,
  targetRows = 64
): SpectrogramData {
  const nFft = 512;
  const halfBins = (nFft >> 1) + 1;
  const maxFreqHz = Math.min(8000, sampleRate / 2);
  const maxBin = Math.min(halfBins - 1, Math.max(4, Math.floor((maxFreqHz / sampleRate) * nFft)));
  const cols = Math.max(16, targetCols);
  const rows = Math.max(16, targetRows);
  const values = new Float32Array(cols * rows);

  if (samples.length < nFft) {
    return { cols, rows, maxFreqHz, values };
  }

  const win = createHannWindow(nFft);
  const re = new Float32Array(nFft);
  const im = new Float32Array(nFft);
  const step = Math.max(1, Math.floor((samples.length - nFft) / cols));

  for (let c = 0; c < cols; c++) {
    const start = Math.min(samples.length - nFft, c * step);
    for (let j = 0; j < nFft; j++) {
      re[j] = samples[start + j] * win[j];
      im[j] = 0;
    }
    fftInPlace(re, im, false);

    for (let r = 0; r < rows; r++) {
      const binStart = Math.floor((r / rows) * maxBin);
      const binEnd = Math.max(binStart + 1, Math.floor(((r + 1) / rows) * maxBin));
      let magSum = 0;
      for (let b = binStart; b < binEnd && b <= maxBin; b++) {
        magSum += Math.sqrt(re[b] * re[b] + im[b] * im[b]);
      }
      const magMean = magSum / Math.max(1, binEnd - binStart) / (nFft * 0.25);
      const db = 20 * Math.log10(Math.max(magMean, 1e-6));
      // Map [-75 dB, -10 dB] -> [0, 1]
      const norm = Math.max(0, Math.min(1, (db + 75) / 65));
      values[c * rows + r] = norm;
    }
  }

  return { cols, rows, maxFreqHz, values };
}

export interface DspPipelineResult {
  processedChannels: Float32Array[];
  processedPeaks: Float32Array;
  originalSpectrogram: SpectrogramData;
  processedSpectrogram: SpectrogramData;
  metrics: AcousticMetrics;
  wavBlob: Blob;
}

/**
 * Full offline audio mastering pipeline producing processed PCM, WAV Blob,
 * waveform/spectrogram visual data, and real acoustic metrics.
 */
export function runOfflineAudioPipeline(
  originalChannels: Float32Array[],
  sampleRate: number,
  params: DspParams
): DspPipelineResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const monoBefore = mixToMono(originalChannels);
  const beforeStats = measureSignalStats(monoBefore, sampleRate);

  const processedChannels = originalChannels.map((ch) =>
    processChannelDsp(ch, sampleRate, params)
  );
  const monoAfter = mixToMono(processedChannels);
  const afterStats = measureSignalStats(monoAfter, sampleRate);

  const elapsedMs = Number(
    ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(1)
  );
  const durationSec = Number((monoBefore.length / sampleRate).toFixed(2));

  const metrics: AcousticMetrics = {
    sampleRate,
    channels: originalChannels.length,
    durationSec,
    processingMs: elapsedMs,
    snrBeforeDb: beforeStats.snrDb,
    snrAfterDb: afterStats.snrDb,
    snrImprovementDb: Number((afterStats.snrDb - beforeStats.snrDb).toFixed(2)),
    noiseFloorBeforeDb: beforeStats.noiseFloorDb,
    noiseFloorAfterDb: afterStats.noiseFloorDb,
    noiseReductionDb: Number(
      (beforeStats.noiseFloorDb - afterStats.noiseFloorDb).toFixed(2)
    ),
    loudnessBeforeLufs: beforeStats.loudnessLufs,
    loudnessAfterLufs: afterStats.loudnessLufs,
    peakBeforeDb: beforeStats.peakDb,
    peakAfterDb: afterStats.peakDb,
    targetLufs: params.targetLufs,
  };

  return {
    processedChannels,
    processedPeaks: computeWaveformPeaks(monoAfter, 240),
    originalSpectrogram: computeSpectrogram(monoBefore, sampleRate, 140, 64),
    processedSpectrogram: computeSpectrogram(monoAfter, sampleRate, 140, 64),
    metrics,
    wavBlob: encodeWavBlob(processedChannels, sampleRate),
  };
}
