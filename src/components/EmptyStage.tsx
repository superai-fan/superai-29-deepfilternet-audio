import React, { useRef, useState } from 'react';
import { AudioLines, Sparkles, Upload, ShieldCheck, SlidersHorizontal, Download } from 'lucide-react';

interface EmptyStageProps {
  onImportFiles: (files: FileList | File[]) => void;
  onLoadSample: () => void;
  isBusy: boolean;
}

export const EmptyStage: React.FC<EmptyStageProps> = ({
  onImportFiles,
  onLoadSample,
  isBusy,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportFiles(e.dataTransfer.files);
    }
  };

  return (
    <div className="flex h-full flex-col items-center justify-center bg-white px-6 py-10">
      <div className="w-full max-w-2xl">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center rounded-2xl border-2 border-dashed px-8 py-12 text-center transition-colors ${
            isDragging
              ? 'border-[#0F172A] bg-[#F9FAFB]'
              : 'border-[#E5E7EB] bg-[#F9FAFB]/60 hover:border-[#94A3B8]'
          }`}
        >
          <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E5E7EB] bg-white text-[#0F172A]">
            <AudioLines className="h-7 w-7" />
          </div>

          <h2 className="text-xl font-semibold tracking-tight text-[#0F172A]">
            拖入播客或人声录音，一键纯净降噪
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-[#475569]">
            支持 WAV、MP3、M4A 常见音频格式。自动消除空调底噪、50Hz 电流嗡声与刺耳齿音，并对齐至播客标准响度。
          </p>

          <input
            ref={inputRef}
            type="file"
            accept=".wav,.mp3,.m4a,audio/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onImportFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Upload className="h-4 w-4" />
              <span>选择本地音频文件</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={onLoadSample}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-medium text-[#0F172A] transition-colors hover:border-[#0F172A] hover:bg-[#F9FAFB] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              <span>{isBusy ? '正在合成示例音频...' : '载入示例音频'}</span>
            </button>
          </div>

          <p className="mt-4 text-xs text-[#94A3B8]">
            示例音频将在本地实时合成含电流嗡声与空调底噪的人声模拟素材，可直接试听原声与降噪后对比
          </p>
        </div>

        {/* Three clean capability highlights */}
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
              <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
              <span>全链路本地处理</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
              音频数据不离开本机，离线完成高通滤波、频谱降噪与响度归一化。
            </p>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
              <SlidersHorizontal className="h-4 w-4 text-[#0F172A]" />
              <span>原声 / 精修瞬时对比</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
              播放过程中无缝切换 A/B 声道，波形与频谱热力图直观呈现降噪效果。
            </p>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
              <Download className="h-4 w-4 text-[#0F172A]" />
              <span>无损 WAV 与精修报告</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
              一键导出 16-bit 无损 WAV 成品及含信噪比、底噪与响度指标的精修报告。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
