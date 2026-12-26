import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileAudio,
  FileText,
  Layers,
  Loader2,
  Trash2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { AudioTrackItem } from '../types/audio';
import {
  buildProcessingReportText,
  formatDuration,
  formatFileSize,
} from '../data/presets';

interface QueueDrawerProps {
  tracks: AudioTrackItem[];
  activeTrackId: string | null;
  onSelectTrack: (id: string) => void;
  onRemoveTrack: (id: string) => void;
  onBatchReprocessAll: () => void;
  onDownloadWav: (track: AudioTrackItem) => void;
  onDownloadReport: (track: AudioTrackItem) => void;
  isBusy: boolean;
}

export const QueueDrawer: React.FC<QueueDrawerProps> = ({
  tracks,
  activeTrackId,
  onSelectTrack,
  onRemoveTrack,
  onBatchReprocessAll,
  onDownloadWav,
  onDownloadReport,
  isBusy,
}) => {
  const [showReportPreview, setShowReportPreview] = useState(false);
  const activeTrack = tracks.find((t) => t.id === activeTrackId) ?? null;

  const reportText =
    activeTrack && activeTrack.metrics && activeTrack.appliedParams
      ? buildProcessingReportText(
          activeTrack.name,
          activeTrack.appliedPresetName ?? '自定义参数',
          activeTrack.appliedParams,
          activeTrack.metrics
        )
      : null;

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-[#E5E7EB] bg-[#F9FAFB]">
      {/* Queue Header */}
      <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#0F172A]" />
          <h2 className="text-xs font-semibold text-[#0F172A]">音频精修队列</h2>
          <span className="rounded-full bg-[#F9FAFB] px-2 py-0.5 font-mono text-[11px] text-[#475569] border border-[#E5E7EB]">
            {tracks.length}
          </span>
        </div>

        {tracks.length > 1 && (
          <button
            type="button"
            disabled={isBusy}
            onClick={onBatchReprocessAll}
            className="rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0F172A] hover:border-[#0F172A] disabled:opacity-40"
          >
            批量精修全部
          </button>
        )}
      </div>

      {/* Track List */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {tracks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white px-4 py-8 text-center">
            <FileAudio className="mx-auto h-6 w-6 text-[#94A3B8]" />
            <p className="mt-2 text-xs font-medium text-[#475569]">暂无待处理音频</p>
            <p className="mt-1 text-[11px] text-[#94A3B8]">
              导入本地录音或载入示例音频后，将在此显示处理进度与导出入口
            </p>
          </div>
        ) : (
          tracks.map((track) => {
            const selected = track.id === activeTrackId;
            return (
              <div
                key={track.id}
                onClick={() => onSelectTrack(track.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectTrack(track.id);
                  }
                }}
                className={`group cursor-pointer rounded-xl border p-3 transition-colors ${
                  selected
                    ? 'border-[#0F172A] bg-white shadow-sm'
                    : 'border-[#E5E7EB] bg-white/80 hover:border-[#94A3B8]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {track.status === 'done' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
                      ) : track.status === 'processing' ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0F172A]" />
                      ) : (
                        <FileAudio className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                      )}
                      <span className="truncate text-xs font-medium text-[#0F172A]">
                        {track.name}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-[#94A3B8]">
                      <span>{formatDuration(track.durationSec)}</span>
                      <span>·</span>
                      <span>{formatFileSize(track.sizeBytes)}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label={`移除 ${track.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveTrack(track.id);
                    }}
                    className="rounded p-1 text-[#94A3B8] opacity-70 transition-colors hover:bg-[#F9FAFB] hover:text-[#0F172A] group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Status / SNR Badge */}
                <div className="mt-2.5 flex items-center justify-between text-[11px]">
                  <span className="text-[#475569]">{track.stageText}</span>
                  {track.metrics && (
                    <span className="rounded bg-[#16A34A]/10 px-1.5 py-0.5 font-mono font-medium text-[#16A34A]">
                      SNR +{track.metrics.snrImprovementDb.toFixed(1)} dB
                    </span>
                  )}
                </div>

                {/* Progress Bar */}
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
                  <div
                    className={`h-full transition-all duration-300 ${
                      track.status === 'done' ? 'bg-[#16A34A]' : 'bg-[#0F172A]'
                    }`}
                    style={{ width: `${track.progress}%` }}
                  />
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Export & Report Panel */}
      <div className="border-t border-[#E5E7EB] bg-white p-4">
        <h3 className="text-xs font-semibold text-[#0F172A]">成品导出与报告</h3>
        <p className="mt-1 text-[11px] text-[#94A3B8]">
          {activeTrack?.status === 'done'
            ? `已准备无损 WAV 成品（${activeTrack.sampleRate} Hz · 16-bit）`
            : '精修完成后可导出无损 WAV 文件与声学报告'}
        </p>

        <div className="mt-3 space-y-2">
          <button
            type="button"
            disabled={!activeTrack || !activeTrack.processedWavBlob}
            onClick={() => activeTrack && onDownloadWav(activeTrack)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            <span>导出精修音频 (.wav)</span>
          </button>

          <button
            type="button"
            disabled={!reportText}
            onClick={() => activeTrack && onDownloadReport(activeTrack)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] transition-colors hover:border-[#0F172A] hover:bg-[#F9FAFB] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>导出声学精修报告 (.txt)</span>
          </button>
        </div>

        {reportText && (
          <div className="mt-3 border-t border-[#E5E7EB] pt-2.5">
            <button
              type="button"
              onClick={() => setShowReportPreview((v) => !v)}
              className="flex w-full items-center justify-between text-[11px] font-medium text-[#475569] hover:text-[#0F172A]"
            >
              <span>查看处理报告摘要</span>
              {showReportPreview ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {showReportPreview && (
              <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5 font-mono text-[10px] leading-relaxed text-[#475569] whitespace-pre-wrap">
                {reportText}
              </pre>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
