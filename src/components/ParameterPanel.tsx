import React, { useRef, useState } from 'react';
import { Plus, RefreshCw, Trash2, Upload, Wand2 } from 'lucide-react';
import { DspParams, ScenePreset, TargetLufs } from '../types/audio';
import { LUFS_OPTIONS } from '../data/presets';

interface ParameterPanelProps {
  presets: ScenePreset[];
  activePresetId: string;
  params: DspParams;
  hasActiveTrack: boolean;
  isProcessing: boolean;
  paramsDirty: boolean;
  onSelectPreset: (preset: ScenePreset) => void;
  onChangeParams: (next: Partial<DspParams>) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  onImportFiles: (files: FileList | File[]) => void;
  onReprocess: () => void;
}

export const ParameterPanel: React.FC<ParameterPanelProps> = ({
  presets,
  activePresetId,
  params,
  hasActiveTrack,
  isProcessing,
  paramsDirty,
  onSelectPreset,
  onChangeParams,
  onSavePreset,
  onDeletePreset,
  onImportFiles,
  onReprocess,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showNewPreset, setShowNewPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onSavePreset(trimmed);
    setNewPresetName('');
    setShowNewPreset(false);
  };

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-[#E5E7EB] bg-[#F9FAFB]">
      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Compact Import Button */}
        <div>
          <input
            ref={fileInputRef}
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
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#CBD5E1] bg-white px-3 py-2.5 text-xs font-medium text-[#0F172A] transition-colors hover:border-[#0F172A]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>导入 WAV / MP3 / M4A 音频</span>
          </button>
        </div>

        {/* Scene Presets */}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[#0F172A]">场景预设</h2>
            <button
              type="button"
              onClick={() => setShowNewPreset((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A]"
            >
              <Plus className="h-3 w-3" />
              <span>存为预设</span>
            </button>
          </div>

          {showNewPreset && (
            <form onSubmit={handleSave} className="mb-2.5 flex gap-1.5">
              <input
                type="text"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder="输入自定义预设名称"
                maxLength={24}
                className="min-w-0 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90"
              >
                保存
              </button>
            </form>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            {presets.map((preset) => {
              const active = preset.id === activePresetId;
              return (
                <div
                  key={preset.id}
                  className={`group relative flex items-center justify-between rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E5E7EB] bg-white text-[#0F172A] hover:border-[#94A3B8]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectPreset(preset)}
                    className="flex-1 truncate text-left text-xs font-medium"
                    title={preset.description}
                  >
                    {preset.name}
                  </button>
                  {!preset.builtin && (
                    <button
                      type="button"
                      aria-label={`删除预设 ${preset.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeletePreset(preset.id);
                      }}
                      className={`ml-1 rounded p-0.5 transition-opacity ${
                        active
                          ? 'text-white/70 hover:text-white'
                          : 'text-[#94A3B8] hover:text-[#0F172A]'
                      }`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {presets.find((p) => p.id === activePresetId)?.description && (
            <p className="mt-2 text-[11px] leading-relaxed text-[#475569]">
              {presets.find((p) => p.id === activePresetId)?.description}
            </p>
          )}
        </section>

        {/* Fine-tuning Sliders */}
        <section className="space-y-4 border-t border-[#E5E7EB] pt-4">
          <h2 className="text-xs font-semibold text-[#0F172A]">精修参数调节</h2>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <label htmlFor="slider-denoise" className="font-medium text-[#0F172A]">
                降噪强度
              </label>
              <span className="font-mono text-[#475569]">{params.denoiseStrength}%</span>
            </div>
            <input
              id="slider-denoise"
              type="range"
              min={0}
              max={100}
              step={1}
              value={params.denoiseStrength}
              onChange={(e) => onChangeParams({ denoiseStrength: Number(e.target.value) })}
              className="studio-slider"
            />
            <p className="mt-1 text-[11px] text-[#94A3B8]">
              抑制环境底噪、风扇与背景白噪声
            </p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <label htmlFor="slider-voice" className="font-medium text-[#0F172A]">
                人声保护
              </label>
              <span className="font-mono text-[#475569]">{params.voiceProtection}%</span>
            </div>
            <input
              id="slider-voice"
              type="range"
              min={0}
              max={100}
              step={1}
              value={params.voiceProtection}
              onChange={(e) => onChangeParams({ voiceProtection: Number(e.target.value) })}
              className="studio-slider"
            />
            <p className="mt-1 text-[11px] text-[#94A3B8]">
              保护人声中频泛音与温暖度，避免发闷失真
            </p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <label htmlFor="slider-deess" className="font-medium text-[#0F172A]">
                去齿音
              </label>
              <span className="font-mono text-[#475569]">{params.deEssStrength}%</span>
            </div>
            <input
              id="slider-deess"
              type="range"
              min={0}
              max={100}
              step={1}
              value={params.deEssStrength}
              onChange={(e) => onChangeParams({ deEssStrength: Number(e.target.value) })}
              className="studio-slider"
            />
            <p className="mt-1 text-[11px] text-[#94A3B8]">
              动态柔化高频唇齿气声与刺耳嘶声
            </p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <label htmlFor="slider-hp" className="font-medium text-[#0F172A]">
                低频嗡声滤除
              </label>
              <span className="font-mono text-[#475569]">{params.highpassHz} Hz</span>
            </div>
            <input
              id="slider-hp"
              type="range"
              min={60}
              max={160}
              step={5}
              value={params.highpassHz}
              onChange={(e) => onChangeParams({ highpassHz: Number(e.target.value) })}
              className="studio-slider"
            />
            <p className="mt-1 text-[11px] text-[#94A3B8]">
              滤除 50Hz 电流声、喷麦与桌面震动低频
            </p>
          </div>
        </section>

        {/* Loudness Target */}
        <section className="border-t border-[#E5E7EB] pt-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[#0F172A]">响度目标</h2>
            <span className="font-mono text-[11px] text-[#475569]">{params.targetLufs} LUFS</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {LUFS_OPTIONS.map((opt) => {
              const active = params.targetLufs === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeParams({ targetLufs: opt.value as TargetLufs })}
                  className={`flex flex-col rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E5E7EB] bg-white text-[#0F172A] hover:border-[#94A3B8]'
                  }`}
                >
                  <span className="font-mono text-xs font-semibold">{opt.label}</span>
                  <span
                    className={`mt-0.5 text-[10px] ${
                      active ? 'text-white/75' : 'text-[#94A3B8]'
                    }`}
                  >
                    {opt.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Bottom Apply Button */}
      <div className="border-t border-[#E5E7EB] bg-white p-3.5">
        <button
          type="button"
          disabled={!hasActiveTrack || isProcessing}
          onClick={onReprocess}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isProcessing ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              <span>正在离线精修中...</span>
            </>
          ) : (
            <>
              <Wand2 className="h-3.5 w-3.5" />
              <span>{paramsDirty ? '应用新参数并重新精修' : '重新精修当前音频'}</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
};
