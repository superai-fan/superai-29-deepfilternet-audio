import React from 'react';
import { CheckCircle2, Settings, Sparkles } from 'lucide-react';
import { ScenePreset } from '../types/audio';

interface HeaderBarProps {
  presets: ScenePreset[];
  activePresetId: string;
  onSelectPreset: (preset: ScenePreset) => void;
  onOpenSettings: () => void;
  localServiceOnline: boolean;
  onLoadSample: () => void;
  hasTracks: boolean;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  presets,
  activePresetId,
  onSelectPreset,
  onOpenSettings,
  localServiceOnline,
  onLoadSample,
  hasTracks,
}) => {
  const quickPresets = presets.slice(0, 4);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-5">
      {/* Brand Area */}
      <div className="flex items-center gap-3">
        <img
          src="./superai-icon.svg"
          alt="SuperAI 播客降噪台"
          className="h-8 w-8 rounded-lg border border-[#E5E7EB] object-contain"
        />
        <div className="flex flex-col">
          <div className="flex items-center gap-2">
            <h1 className="text-[15px] font-semibold tracking-tight text-[#0F172A]">
              SuperAI 播客降噪台
            </h1>
            <span className="rounded border border-[#E5E7EB] bg-[#F9FAFB] px-1.5 py-0.5 text-[11px] font-medium text-[#475569]">
              离线精修版
            </span>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            人声降噪 · 齿音柔化 · 响度规范化工作台
          </p>
        </div>
      </div>

      {/* Center Quick Scene Switcher */}
      <nav
        aria-label="场景预设快捷切换"
        className="hidden items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-1 md:flex"
      >
        {quickPresets.map((preset) => {
          const active = preset.id === activePresetId;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset)}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                active
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
              }`}
            >
              {preset.name}
            </button>
          );
        })}
      </nav>

      {/* Right Actions */}
      <div className="flex items-center gap-2.5">
        <div
          className="hidden items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 text-xs text-[#475569] sm:flex"
          title="所有降噪与声学分析均在本地完成，保护音频隐私"
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
          <span>{localServiceOnline ? '本地加速服务已连' : '本地离线引擎就绪'}</span>
        </div>

        {hasTracks && (
          <button
            type="button"
            onClick={onLoadSample}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F9FAFB]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>载入示例音频</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="打开偏好设置"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#475569] transition-colors hover:border-[#0F172A] hover:text-[#0F172A]"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
};
