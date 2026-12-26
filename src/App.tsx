import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioTrackItem,
  DEFAULT_STUDIO_SETTINGS,
  DspParams,
  ListenMode,
  ScenePreset,
  StudioSettings,
  VisualMode,
} from './types/audio';
import { BUILTIN_PRESETS, buildProcessingReportText } from './data/presets';
import {
  computeWaveformPeaks,
  mixToMono,
  runOfflineAudioPipeline,
} from './audio/dspEngine';
import { decodeAudioArrayBuffer } from './audio/wavCodec';
import { generateNoisyPodcastSample } from './audio/sampleGenerator';
import { ABWebAudioPlayer } from './audio/abPlayer';
import { syncCustomPresetToService } from './api/bridgeClient';
import { HeaderBar } from './components/HeaderBar';
import { ParameterPanel } from './components/ParameterPanel';
import { EmptyStage } from './components/EmptyStage';
import { AudioVisualizer } from './components/AudioVisualizer';
import { QueueDrawer } from './components/QueueDrawer';
import { SettingsModal } from './components/SettingsModal';

function makeTrackId(): string {
  return `trk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function stripExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, '') || 'audio';
}

export function App(): React.ReactElement {
  const [presets, setPresets] = useState<ScenePreset[]>(BUILTIN_PRESETS);
  const [activePresetId, setActivePresetId] = useState<string>(BUILTIN_PRESETS[0].id);
  const [params, setParams] = useState<DspParams>({
    denoiseStrength: BUILTIN_PRESETS[0].denoiseStrength,
    voiceProtection: BUILTIN_PRESETS[0].voiceProtection,
    deEssStrength: BUILTIN_PRESETS[0].deEssStrength,
    highpassHz: BUILTIN_PRESETS[0].highpassHz,
    targetLufs: BUILTIN_PRESETS[0].targetLufs,
  });

  // Starts strictly empty — no pre-populated fake tracks
  const [tracks, setTracks] = useState<AudioTrackItem[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [listenMode, setListenMode] = useState<ListenMode>('processed');
  const [visualMode, setVisualMode] = useState<VisualMode>('waveform');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [isBusy, setIsBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_STUDIO_SETTINGS);
  const [localServiceOnline, setLocalServiceOnline] = useState(false);

  const playerRef = useRef<ABWebAudioPlayer | null>(null);

  const activeTrack = useMemo(
    () => tracks.find((t) => t.id === activeTrackId) ?? null,
    [tracks, activeTrackId]
  );

  const activePresetName = useMemo(() => {
    const found = presets.find((p) => p.id === activePresetId);
    return found ? found.name : '自定义参数';
  }, [presets, activePresetId]);

  const paramsDirty = useMemo(() => {
    if (!activeTrack?.appliedParams) return false;
    const ap = activeTrack.appliedParams;
    return (
      ap.denoiseStrength !== params.denoiseStrength ||
      ap.voiceProtection !== params.voiceProtection ||
      ap.deEssStrength !== params.deEssStrength ||
      ap.highpassHz !== params.highpassHz ||
      ap.targetLufs !== params.targetLufs
    );
  }, [activeTrack, params]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const timer = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMsg]);

  // Initialize A/B Web Audio player once
  useEffect(() => {
    const player = new ABWebAudioPlayer();
    player.setProgressListener((sec, playing) => {
      setCurrentTimeSec(sec);
      setIsPlaying(playing);
    });
    playerRef.current = player;
    return () => {
      player.dispose();
      playerRef.current = null;
    };
  }, []);

  // Load selected track buffers into the A/B player
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    if (!activeTrack) {
      player.stop();
      setCurrentTimeSec(0);
      setIsPlaying(false);
      return;
    }
    player.loadTrack(
      activeTrack.originalChannels,
      activeTrack.processedChannels,
      activeTrack.sampleRate,
      activeTrack.durationSec
    );
    player.setMode(listenMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrack?.id]);

  // Update processed channel buffer in player after reprocess
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !activeTrack?.processedChannels) return;
    player.updateProcessed(activeTrack.processedChannels, activeTrack.sampleRate);
    player.setMode(listenMode);
  }, [activeTrack?.processedChannels, activeTrack?.sampleRate, listenMode]);

  // Sync A/B listen mode smoothly without restarting playback
  const handleChangeListenMode = useCallback((mode: ListenMode) => {
    setListenMode(mode);
    playerRef.current?.setMode(mode);
  }, []);

  const processSingleTrack = useCallback(
    (track: AudioTrackItem, targetParams: DspParams, presetLabel: string): AudioTrackItem => {
      const result = runOfflineAudioPipeline(
        track.originalChannels,
        track.sampleRate,
        targetParams
      );
      return {
        ...track,
        status: 'done',
        stageText: '精修完成',
        progress: 100,
        processedChannels: result.processedChannels,
        processedPeaks: result.processedPeaks,
        originalSpectrogram: result.originalSpectrogram,
        processedSpectrogram: result.processedSpectrogram,
        metrics: result.metrics,
        processedWavBlob: result.wavBlob,
        appliedParams: { ...targetParams },
        appliedPresetName: presetLabel,
      };
    },
    []
  );

  const handleLoadSample = useCallback(() => {
    setIsBusy(true);
    try {
      const sample = generateNoisyPodcastSample(24000, 4.8);
      const mono = mixToMono(sample.channels);
      const initialTrack: AudioTrackItem = {
        id: makeTrackId(),
        name: sample.name,
        sizeBytes: sample.sizeBytes,
        sampleRate: sample.sampleRate,
        channels: sample.channels.length,
        durationSec: sample.durationSec,
        sourceKind: 'sample',
        status: 'processing',
        stageText: '正在离线精修...',
        progress: 45,
        originalChannels: sample.channels,
        processedChannels: null,
        originalPeaks: computeWaveformPeaks(mono, 240),
        processedPeaks: null,
        originalSpectrogram: null,
        processedSpectrogram: null,
        metrics: null,
        processedWavBlob: null,
        appliedParams: null,
        appliedPresetName: null,
      };

      const doneTrack = processSingleTrack(initialTrack, params, activePresetName);
      setTracks((prev) => [doneTrack, ...prev]);
      setActiveTrackId(doneTrack.id);
      setListenMode('processed');
      showToast('已载入示例音频并完成降噪精修，点击播放即可切换原声/精修对比');
    } finally {
      setIsBusy(false);
    }
  }, [activePresetName, params, processSingleTrack, showToast]);

  const handleImportFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      setIsBusy(true);
      let firstCreatedId: string | null = null;
      let successCount = 0;

      for (const file of files) {
        try {
          const buffer = await file.arrayBuffer();
          const decoded = await decodeAudioArrayBuffer(buffer);
          const mono = mixToMono(decoded.channels);

          let track: AudioTrackItem = {
            id: makeTrackId(),
            name: file.name,
            sizeBytes: file.size,
            sampleRate: decoded.sampleRate,
            channels: decoded.channels.length,
            durationSec: decoded.durationSec,
            sourceKind: 'upload',
            status: 'ready',
            stageText: '已导入，等待精修',
            progress: 20,
            originalChannels: decoded.channels,
            processedChannels: null,
            originalPeaks: computeWaveformPeaks(mono, 240),
            processedPeaks: null,
            originalSpectrogram: null,
            processedSpectrogram: null,
            metrics: null,
            processedWavBlob: null,
            appliedParams: null,
            appliedPresetName: null,
          };

          if (settings.autoProcessOnImport) {
            track = processSingleTrack(track, params, activePresetName);
          }

          if (!firstCreatedId) firstCreatedId = track.id;
          successCount += 1;
          setTracks((prev) => [track, ...prev]);
        } catch (err) {
          const reason = err instanceof Error ? err.message : '音频格式解码失败';
          showToast(`无法读取「${file.name}」：${reason}`);
        }
      }

      if (firstCreatedId) {
        setActiveTrackId(firstCreatedId);
        setListenMode(settings.autoProcessOnImport ? 'processed' : 'original');
        showToast(`已成功导入并处理 ${successCount} 条音频`);
      }
      setIsBusy(false);
    },
    [activePresetName, params, processSingleTrack, settings.autoProcessOnImport, showToast]
  );

  const handleSelectPreset = useCallback((preset: ScenePreset) => {
    setActivePresetId(preset.id);
    setParams({
      denoiseStrength: preset.denoiseStrength,
      voiceProtection: preset.voiceProtection,
      deEssStrength: preset.deEssStrength,
      highpassHz: preset.highpassHz,
      targetLufs: preset.targetLufs,
    });
  }, []);

  const handleChangeParams = useCallback((patch: Partial<DspParams>) => {
    setParams((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSavePreset = useCallback(
    (name: string) => {
      const custom: ScenePreset = {
        id: `custom-${Date.now().toString(36)}`,
        name,
        description: `降噪 ${params.denoiseStrength}% · 人声保护 ${params.voiceProtection}% · 目标 ${params.targetLufs} LUFS`,
        ...params,
        builtin: false,
      };
      setPresets((prev) => [...prev, custom]);
      setActivePresetId(custom.id);
      if (settings.localServiceUrl.trim()) {
        void syncCustomPresetToService(settings.localServiceUrl, custom);
      }
      showToast(`已保存自定义预设「${name}」`);
    },
    [params, settings.localServiceUrl, showToast]
  );

  const handleDeletePreset = useCallback(
    (id: string) => {
      setPresets((prev) => prev.filter((p) => p.id !== id));
      if (activePresetId === id) {
        handleSelectPreset(BUILTIN_PRESETS[0]);
      }
      showToast('已删除自定义预设');
    },
    [activePresetId, handleSelectPreset, showToast]
  );

  const handleReprocessActive = useCallback(() => {
    if (!activeTrack) return;
    setIsBusy(true);
    try {
      const updated = processSingleTrack(activeTrack, params, activePresetName);
      setTracks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setListenMode('processed');
      showToast(
        `精修完成 · 信噪比提升 +${updated.metrics?.snrImprovementDb.toFixed(1) ?? '0.0'} dB`
      );
    } finally {
      setIsBusy(false);
    }
  }, [activePresetName, activeTrack, params, processSingleTrack, showToast]);

  const handleBatchReprocessAll = useCallback(() => {
    if (tracks.length === 0) return;
    setIsBusy(true);
    try {
      setTracks((prev) =>
        prev.map((item) => processSingleTrack(item, params, activePresetName))
      );
      showToast(`已完成队列中全部 ${tracks.length} 条音频的批量精修`);
    } finally {
      setIsBusy(false);
    }
  }, [activePresetName, params, processSingleTrack, showToast, tracks.length]);

  const handleRemoveTrack = useCallback(
    (id: string) => {
      setTracks((prev) => {
        const next = prev.filter((t) => t.id !== id);
        if (activeTrackId === id) {
          setActiveTrackId(next[0]?.id ?? null);
        }
        return next;
      });
    },
    [activeTrackId]
  );

  const handleTogglePlay = useCallback(() => {
    const player = playerRef.current;
    if (!player || !activeTrack) return;
    if (isPlaying) {
      player.pause();
    } else {
      player.play();
    }
  }, [activeTrack, isPlaying]);

  const handleSeek = useCallback((sec: number) => {
    playerRef.current?.seek(sec);
    setCurrentTimeSec(sec);
  }, []);

  const handleRestart = useCallback(() => {
    playerRef.current?.seek(0);
    setCurrentTimeSec(0);
  }, []);

  const handleDownloadWav = useCallback(
    (track: AudioTrackItem) => {
      if (!track.processedWavBlob) return;
      const outName = `${stripExtension(track.name)}_精修.wav`;
      triggerBlobDownload(track.processedWavBlob, outName);
      showToast(`已开始导出无损音频：${outName}`);
    },
    [showToast]
  );

  const handleDownloadReport = useCallback(
    (track: AudioTrackItem) => {
      if (!track.metrics || !track.appliedParams) return;
      const text = buildProcessingReportText(
        track.name,
        track.appliedPresetName ?? activePresetName,
        track.appliedParams,
        track.metrics
      );
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const outName = `${stripExtension(track.name)}_精修报告.txt`;
      triggerBlobDownload(blob, outName);
      showToast(`已导出处理报告：${outName}`);
    },
    [activePresetName, showToast]
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white text-[#0F172A]">
      <HeaderBar
        presets={presets}
        activePresetId={activePresetId}
        onSelectPreset={handleSelectPreset}
        onOpenSettings={() => setSettingsOpen(true)}
        localServiceOnline={localServiceOnline}
        onLoadSample={handleLoadSample}
        hasTracks={tracks.length > 0}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ParameterPanel
          presets={presets}
          activePresetId={activePresetId}
          params={params}
          hasActiveTrack={activeTrack !== null}
          isProcessing={isBusy}
          paramsDirty={paramsDirty}
          onSelectPreset={handleSelectPreset}
          onChangeParams={handleChangeParams}
          onSavePreset={handleSavePreset}
          onDeletePreset={handleDeletePreset}
          onImportFiles={handleImportFiles}
          onReprocess={handleReprocessActive}
        />

        {activeTrack ? (
          <AudioVisualizer
            track={activeTrack}
            listenMode={listenMode}
            visualMode={visualMode}
            isPlaying={isPlaying}
            currentTimeSec={currentTimeSec}
            onChangeListenMode={handleChangeListenMode}
            onChangeVisualMode={setVisualMode}
            onTogglePlay={handleTogglePlay}
            onSeek={handleSeek}
            onRestart={handleRestart}
          />
        ) : (
          <div className="min-w-0 flex-1 overflow-y-auto">
            <EmptyStage
              onImportFiles={handleImportFiles}
              onLoadSample={handleLoadSample}
              isBusy={isBusy}
            />
          </div>
        )}

        <QueueDrawer
          tracks={tracks}
          activeTrackId={activeTrackId}
          onSelectTrack={(id) => setActiveTrackId(id)}
          onRemoveTrack={handleRemoveTrack}
          onBatchReprocessAll={handleBatchReprocessAll}
          onDownloadWav={handleDownloadWav}
          onDownloadReport={handleDownloadReport}
          isBusy={isBusy}
        />
      </div>

      {/* Subtle Bottom-Center Toast Notification */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2 rounded-full border border-[#0F172A] bg-[#0F172A] px-4 py-2 text-xs font-medium text-white shadow-lg"
        >
          {toastMsg}
        </div>
      )}

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          setSettings(next);
          showToast('工作台设置已保存');
        }}
        onServiceHealthUpdate={setLocalServiceOnline}
      />
    </div>
  );
}

export default App;
