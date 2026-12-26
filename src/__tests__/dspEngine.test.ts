import { describe, expect, it } from 'vitest';
import {
  computeSpectrogram,
  computeWaveformPeaks,
  runOfflineAudioPipeline,
} from '../audio/dspEngine';
import { generateNoisyPodcastSample } from '../audio/sampleGenerator';
import { encodeWavArrayBuffer, parseWavArrayBuffer } from '../audio/wavCodec';
import { BUILTIN_PRESETS } from '../data/presets';

describe('Offline Audio DSP Engine', () => {
  it('encodes and decodes 16-bit PCM WAV accurately without corruption', () => {
    const sr = 16000;
    const len = 1600;
    const ch = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      ch[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }

    const wavBuf = encodeWavArrayBuffer([ch], sr);
    const decoded = parseWavArrayBuffer(wavBuf);

    expect(decoded.sampleRate).toBe(sr);
    expect(decoded.channels.length).toBe(1);
    expect(decoded.channels[0].length).toBe(len);

    let maxErr = 0;
    for (let i = 0; i < len; i++) {
      maxErr = Math.max(maxErr, Math.abs(decoded.channels[0][i] - ch[i]));
    }
    expect(maxErr).toBeLessThan(0.001);
  });

  it('significantly improves SNR and suppresses silent-segment noise on synthesized podcast sample', () => {
    const sample = generateNoisyPodcastSample(16000, 3.0);
    const podcastPreset = BUILTIN_PRESETS[0];

    const result = runOfflineAudioPipeline(sample.channels, sample.sampleRate, {
      denoiseStrength: 85,
      voiceProtection: podcastPreset.voiceProtection,
      deEssStrength: podcastPreset.deEssStrength,
      highpassHz: 95,
      targetLufs: -16,
    });

    // Real SNR must rise meaningfully
    expect(result.metrics.snrImprovementDb).toBeGreaterThan(4.0);
    expect(result.metrics.peakAfterDb).toBeLessThanOrEqual(0);
    expect(result.processedChannels[0].length).toBe(sample.channels[0].length);
    expect(result.wavBlob.size).toBeGreaterThan(44);

    // Verify quiet leading gap (0.05s - 0.45s) energy relative to spoken phrase (0.7s - 1.3s)
    const sr = sample.sampleRate;
    const avgEnergy = (arr: Float32Array, t0: number, t1: number) => {
      const s = Math.floor(t0 * sr);
      const e = Math.floor(t1 * sr);
      let sum = 0;
      for (let i = s; i < e; i++) sum += arr[i] * arr[i];
      return sum / (e - s);
    };

    const inRatio =
      avgEnergy(sample.channels[0], 0.7, 1.3) /
      Math.max(avgEnergy(sample.channels[0], 0.05, 0.45), 1e-12);
    const outRatio =
      avgEnergy(result.processedChannels[0], 0.7, 1.3) /
      Math.max(avgEnergy(result.processedChannels[0], 0.05, 0.45), 1e-12);

    expect(outRatio).toBeGreaterThan(inRatio * 3.5);
  });

  it('computes valid waveform peaks and spectrogram matrices', () => {
    const sample = generateNoisyPodcastSample(16000, 2.0);
    const peaks = computeWaveformPeaks(sample.channels[0], 120);
    const spec = computeSpectrogram(sample.channels[0], sample.sampleRate, 60, 32);

    expect(peaks.length).toBe(120);
    expect(Math.max(...Array.from(peaks))).toBeGreaterThan(0.1);
    expect(spec.cols).toBe(60);
    expect(spec.rows).toBe(32);
    expect(spec.values.length).toBe(60 * 32);
  });
});
