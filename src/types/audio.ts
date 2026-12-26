export type TargetLufs = -16 | -14 | -18 | -23;

export interface DspParams {
  denoiseStrength: number; // 0..100
  voiceProtection: number; // 0..100
  deEssStrength: number; // 0..100
  highpassHz: number; // 60..160
  targetLufs: TargetLufs;
}

export interface ScenePreset extends DspParams {
  id: string;
  name: string;
  description: string;
  builtin?: boolean;
}

export interface AcousticMetrics {
  sampleRate: number;
  channels: number;
  durationSec: number;
  processingMs: number;
  snrBeforeDb: number;
  snrAfterDb: number;
  snrImprovementDb: number;
  noiseFloorBeforeDb: number;
  noiseFloorAfterDb: number;
  noiseReductionDb: number;
  loudnessBeforeLufs: number;
  loudnessAfterLufs: number;
  peakBeforeDb: number;
  peakAfterDb: number;
  targetLufs: TargetLufs;
}

export interface SpectrogramData {
  cols: number;
  rows: number;
  maxFreqHz: number;
  /** Row-major [col * rows + row], normalized 0..1 */
  values: Float32Array;
}

export interface AudioTrackItem {
  id: string;
  name: string;
  sizeBytes: number;
  sampleRate: number;
  channels: number;
  durationSec: number;
  sourceKind: 'upload' | 'sample';
  status: 'ready' | 'processing' | 'done' | 'error';
  stageText: string;
  progress: number;
  originalChannels: Float32Array[];
  processedChannels: Float32Array[] | null;
  originalPeaks: Float32Array;
  processedPeaks: Float32Array | null;
  originalSpectrogram: SpectrogramData | null;
  processedSpectrogram: SpectrogramData | null;
  metrics: AcousticMetrics | null;
  processedWavBlob: Blob | null;
  appliedParams: DspParams | null;
  appliedPresetName: string | null;
  errorMessage?: string;
}

export type ListenMode = 'processed' | 'original';
export type VisualMode = 'waveform' | 'spectrogram';

export interface StudioSettings {
  localServiceUrl: string;
  serviceAccessToken: string;
  speechApiKey: string;
  modelApiKey: string;
  autoProcessOnImport: boolean;
}

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  localServiceUrl: '',
  serviceAccessToken: '',
  speechApiKey: '',
  modelApiKey: '',
  autoProcessOnImport: true,
};
