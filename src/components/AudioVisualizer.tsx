import React, { useEffect, useRef } from 'react';
import {
  Activity,
  BarChart3,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  Waves,
} from 'lucide-react';
import {
  AudioTrackItem,
  ListenMode,
  SpectrogramData,
  VisualMode,
} from '../types/audio';
import { formatDuration, formatFileSize } from '../data/presets';

interface AudioVisualizerProps {
  track: AudioTrackItem;
  listenMode: ListenMode;
  visualMode: VisualMode;
  isPlaying: boolean;
  currentTimeSec: number;
  onChangeListenMode: (mode: ListenMode) => void;
  onChangeVisualMode: (mode: VisualMode) => void;
  onTogglePlay: () => void;
  onSeek: (sec: number) => void;
  onRestart: () => void;
}

function drawWaveformCanvas(
  canvas: HTMLCanvasElement,
  originalPeaks: Float32Array,
  processedPeaks: Float32Array | null,
  listenMode: ListenMode,
  progressRatio: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  // Clean pure white backdrop with subtle horizontal center guide
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const midY = height / 2;
  ctx.strokeStyle = '#F1F5F9';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(width, midY);
  ctx.stroke();

  const barCount = originalPeaks.length;
  if (barCount === 0) return;

  const step = width / barCount;
  const barW = Math.max(1.5, step * 0.68);
  const maxHalfH = height * 0.42;

  for (let i = 0; i < barCount; i++) {
    const x = i * step + (step - barW) * 0.5;
    const origH = Math.max(2, originalPeaks[i] * maxHalfH);
    const procH = processedPeaks ? Math.max(1.5, processedPeaks[i] * maxHalfH) : origH;
    const ratio = i / barCount;
    const played = ratio <= progressRatio;

    if (listenMode === 'original') {
      // Original active in crisp ink / slate
      ctx.fillStyle = played ? '#0F172A' : '#94A3B8';
      ctx.fillRect(x, midY - origH, barW, origH * 2);
    } else {
      // Ghost original noise floor behind in ultra-light slate
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(x, midY - origH, barW, origH * 2);

      // Foreground processed clean speech in Ink Black (played -> Emerald accent)
      ctx.fillStyle = played ? '#16A34A' : '#0F172A';
      ctx.fillRect(x, midY - procH, barW, procH * 2);
    }
  }

  // Playhead line
  const playX = Math.max(1, Math.min(width - 1, progressRatio * width));
  ctx.strokeStyle = listenMode === 'processed' ? '#16A34A' : '#0F172A';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(playX, 0);
  ctx.lineTo(playX, height);
  ctx.stroke();
}

function drawSpectrogramCanvas(
  canvas: HTMLCanvasElement,
  spec: SpectrogramData | null,
  listenMode: ListenMode,
  progressRatio: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  if (!spec) return;

  const { cols, rows, values } = spec;
  const cellW = width / cols;
  const cellH = height / rows;

  for (let c = 0; c < cols; c++) {
    const x = c * cellW;
    for (let r = 0; r < rows; r++) {
      const intensity = values[c * rows + r];
      if (intensity <= 0.02) continue;

      // Light-mode monochrome ink gradient: white (0) -> cool slate -> deep ink #0F172A (1)
      const inv = 1 - Math.pow(intensity, 0.85);
      const red = Math.round(15 + inv * 240);
      const green = Math.round(23 + inv * 232);
      const blue = Math.round(42 + inv * 213);
      ctx.fillStyle = `rgb(${red}, ${green}, ${blue})`;

      const y = height - (r + 1) * cellH;
      ctx.fillRect(x, y, Math.ceil(cellW) + 0.5, Math.ceil(cellH) + 0.5);
    }
  }

  // Subtle horizontal frequency grid lines
  ctx.strokeStyle = 'rgba(229, 231, 235, 0.7)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 3; i++) {
    const gy = (height * i) / 4;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // Playhead line
  const playX = Math.max(1, Math.min(width - 1, progressRatio * width));
  ctx.strokeStyle = listenMode === 'processed' ? '#16A34A' : '#0F172A';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(playX, 0);
  ctx.lineTo(playX, height);
  ctx.stroke();
}

export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  track,
  listenMode,
  visualMode,
  isPlaying,
  currentTimeSec,
  onChangeListenMode,
  onChangeVisualMode,
  onTogglePlay,
  onSeek,
  onRestart,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressRatio =
    track.durationSec > 0 ? Math.max(0, Math.min(1, currentTimeSec / track.durationSec)) : 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (visualMode === 'waveform') {
      drawWaveformCanvas(
        canvas,
        track.originalPeaks,
        track.processedPeaks,
        listenMode,
        progressRatio
      );
    } else {
      const spec =
        listenMode === 'processed' && track.processedSpectrogram
          ? track.processedSpectrogram
          : track.originalSpectrogram;
      drawSpectrogramCanvas(canvas, spec, listenMode, progressRatio);
    }
  }, [
    track.originalPeaks,
    track.processedPeaks,
    track.originalSpectrogram,
    track.processedSpectrogram,
    listenMode,
    visualMode,
    progressRatio,
  ]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * track.durationSec);
  };

  const metrics = track.metrics;
  const maxFreqKhz = ((track.originalSpectrogram?.maxFreqHz ?? 8000) / 1000).toFixed(0);

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-white p-6">
      {/* Top Track Header & A/B Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E7EB] pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-base font-semibold text-[#0F172A]">{track.name}</h2>
            {track.status === 'done' && (
              <span className="shrink-0 rounded-full bg-[#16A34A]/10 px-2 py-0.5 text-[11px] font-medium text-[#16A34A]">
                精修完成
              </span>
            )}
            {track.status === 'processing' && (
              <span className="shrink-0 rounded-full bg-[#0F172A]/10 px-2 py-0.5 text-[11px] font-medium text-[#0F172A]">
                {track.stageText}
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-xs text-[#94A3B8]">
            {track.sampleRate} Hz · {track.channels === 1 ? '单声道' : '立体声'} ·{' '}
            {formatDuration(track.durationSec)} · {formatFileSize(track.sizeBytes)}
            {track.appliedPresetName ? ` · 场景：${track.appliedPresetName}` : ''}
          </p>
        </div>

        {/* Instant A/B Listen Toggle */}
        <div
          role="group"
          aria-label="原声与降噪后对比切换"
          className="inline-flex items-center rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-1"
        >
          <button
            type="button"
            onClick={() => onChangeListenMode('original')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
              listenMode === 'original'
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>原声对比 (A)</span>
          </button>
          <button
            type="button"
            disabled={!track.processedChannels}
            onClick={() => onChangeListenMode('processed')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
              listenMode === 'processed'
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-[#16A34A]" />
            <span>降噪精修 (B)</span>
          </button>
        </div>
      </div>

      {/* Visualization Mode Switcher & Legend */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-0.5">
          <button
            type="button"
            onClick={() => onChangeVisualMode('waveform')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              visualMode === 'waveform'
                ? 'bg-white text-[#0F172A] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Waves className="h-3.5 w-3.5" />
            <span>时域波形图</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeVisualMode('spectrogram')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              visualMode === 'spectrogram'
                ? 'bg-white text-[#0F172A] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            <span>频谱热力图</span>
          </button>
        </div>

        <div className="flex items-center gap-4 text-[11px] text-[#475569]">
          {visualMode === 'waveform' ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#E2E8F0]" />
                <span>原始含噪轮廓</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#0F172A]" />
                <span>精修后纯净波形</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#16A34A]" />
                <span>当前播放进度</span>
              </span>
            </>
          ) : (
            <span className="text-[#475569]">
              当前视图：{listenMode === 'processed' ? '精修后频谱（底噪已抑制）' : '原声频谱（含低频嗡声与底噪）'} · 0–{maxFreqKhz} kHz
            </span>
          )}
        </div>
      </div>

      {/* Main Canvas Deck */}
      <div className="relative mt-3 overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white p-3">
        <div className="relative flex items-stretch gap-2">
          {visualMode === 'spectrogram' && (
            <div className="flex flex-col justify-between py-1 text-right font-mono text-[10px] text-[#94A3B8]">
              <span>{maxFreqKhz}k</span>
              <span>{(Number(maxFreqKhz) * 0.5).toFixed(0)}k</span>
              <span>0Hz</span>
            </div>
          )}
          <canvas
            ref={canvasRef}
            width={880}
            height={230}
            onClick={handleCanvasClick}
            aria-label={visualMode === 'waveform' ? '音频时域波形对比画布' : '音频频谱热力图画布'}
            className="h-56 w-full cursor-pointer rounded-xl"
          />
        </div>

        {/* Playback Transport Bar */}
        <div className="mt-3 flex items-center gap-3 border-t border-[#E5E7EB] pt-3">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? '暂停播放' : '开始播放'}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-white transition-opacity hover:opacity-90"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onRestart}
            aria-label="回到开头"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#475569] hover:border-[#0F172A] hover:text-[#0F172A]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <span className="w-14 shrink-0 font-mono text-xs text-[#0F172A]">
            {formatDuration(currentTimeSec)}
          </span>

          <input
            type="range"
            aria-label="音频播放进度"
            min={0}
            max={Math.max(0.1, track.durationSec)}
            step={0.05}
            value={Math.min(currentTimeSec, track.durationSec)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="studio-slider flex-1"
          />

          <span className="w-14 shrink-0 text-right font-mono text-xs text-[#94A3B8]">
            {formatDuration(track.durationSec)}
          </span>

          <span className="hidden rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-2 py-1 text-[11px] font-medium text-[#475569] lg:inline-block">
            当前听感：{listenMode === 'processed' ? '精修人声' : '原始音频'}
          </span>
        </div>
      </div>

      {/* Real Acoustic Metrics Readout */}
      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-4">
          <div className="flex items-center justify-between text-xs text-[#475569]">
            <span>信噪比提升</span>
            <Activity className="h-3.5 w-3.5 text-[#16A34A]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-[#16A34A]">
            {metrics
              ? `${metrics.snrImprovementDb >= 0 ? '+' : ''}${metrics.snrImprovementDb.toFixed(1)} dB`
              : '--'}
          </div>
          <p className="mt-1 font-mono text-[11px] text-[#94A3B8]">
            {metrics
              ? `${metrics.snrBeforeDb.toFixed(1)} → ${metrics.snrAfterDb.toFixed(1)} dB`
              : '等待精修分析'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-4">
          <div className="text-xs text-[#475569]">静音底噪降低</div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-[#0F172A]">
            {metrics ? `-${Math.max(0, metrics.noiseReductionDb).toFixed(1)} dB` : '--'}
          </div>
          <p className="mt-1 font-mono text-[11px] text-[#94A3B8]">
            {metrics
              ? `${metrics.noiseFloorBeforeDb.toFixed(1)} → ${metrics.noiseFloorAfterDb.toFixed(1)} dBFS`
              : '自动测量静音段'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-4">
          <div className="text-xs text-[#475569]">规范化响度</div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-[#0F172A]">
            {metrics ? `${metrics.loudnessAfterLufs.toFixed(1)} LUFS` : '--'}
          </div>
          <p className="mt-1 font-mono text-[11px] text-[#94A3B8]">
            {metrics
              ? `目标 ${metrics.targetLufs} LUFS（原 ${metrics.loudnessBeforeLufs.toFixed(1)}）`
              : '播客响度标准'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-4">
          <div className="text-xs text-[#475569]">防削波峰值</div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-[#0F172A]">
            {metrics ? `${metrics.peakAfterDb.toFixed(1)} dBTP` : '--'}
          </div>
          <p className="mt-1 font-mono text-[11px] text-[#94A3B8]">
            {metrics ? `耗时 ${metrics.processingMs} ms · 安全无爆音` : '真峰值限制保护'}
          </p>
        </div>
      </div>

      {/* Processing Steps Strip */}
      <div className="mt-5 rounded-xl border border-[#E5E7EB] bg-white p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-xs font-semibold text-[#0F172A]">离线音频精修链路</span>
          <span className="text-[11px] text-[#16A34A]">
            {track.status === 'done' ? '全部 4 个声学环节已完成' : track.stageText}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { title: '1. 低频嗡声滤除', desc: `${track.appliedParams?.highpassHz ?? 85} Hz 高通滤波` },
            { title: '2. 频谱门限降噪', desc: `降噪强度 ${track.appliedParams?.denoiseStrength ?? 74}%` },
            { title: '3. 人声清晰均衡', desc: `保护 ${track.appliedParams?.voiceProtection ?? 78}% · 去齿音 ${track.appliedParams?.deEssStrength ?? 45}%` },
            { title: '4. 响度规范输出', desc: `目标 ${track.appliedParams?.targetLufs ?? -16} LUFS` },
          ].map((step) => (
            <div
              key={step.title}
              className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2"
            >
              <div className="text-xs font-medium text-[#0F172A]">{step.title}</div>
              <div className="mt-0.5 text-[11px] text-[#475569]">{step.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
};
