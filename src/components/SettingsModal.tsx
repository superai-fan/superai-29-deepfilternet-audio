import React, { useEffect, useState } from 'react';
import { CheckCircle2, Shield, X } from 'lucide-react';
import { StudioSettings } from '../types/audio';
import { checkLocalServiceHealth } from '../api/bridgeClient';

interface SettingsModalProps {
  open: boolean;
  settings: StudioSettings;
  onClose: () => void;
  onSave: (next: StudioSettings) => void;
  onServiceHealthUpdate: (online: boolean) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onClose,
  onSave,
  onServiceHealthUpdate,
}) => {
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [testStatus, setTestStatus] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setTestStatus(null);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleTestService = async () => {
    if (!draft.localServiceUrl.trim()) {
      setTestStatus('未填写本地服务地址，当前使用内置离线精修引擎');
      onServiceHealthUpdate(false);
      return;
    }
    setTesting(true);
    const res = await checkLocalServiceHealth(draft.localServiceUrl);
    setTesting(false);
    onServiceHealthUpdate(res.reachable);
    setTestStatus(
      res.reachable
        ? '本地音频加速服务连接正常'
        : '无法连接该本地服务，将自动使用内置离线精修引擎'
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[#E5E7EB] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#0F172A]" />
            <h2 id="settings-modal-title" className="text-sm font-semibold text-[#0F172A]">
              工作台偏好与凭据设置
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置弹窗"
            className="rounded-lg p-1 text-[#94A3B8] hover:bg-[#F9FAFB] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-xs text-[#475569]">
            所有凭据字段默认留空且仅在本地浏览器内存中按需使用，不预置任何外部密钥。按 <kbd className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#0F172A]">Esc</kbd> 可随时关闭窗口。
          </div>

          <div>
            <label htmlFor="setting-local-url" className="block text-xs font-medium text-[#0F172A]">
              本地音频加速服务地址（可选）
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="setting-local-url"
                type="password"
                autoComplete="off"
                value={draft.localServiceUrl}
                onChange={(e) => setDraft({ ...draft, localServiceUrl: e.target.value })}
                placeholder="默认留空，例如 http://127.0.0.1:8787"
                className="flex-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
              <button
                type="button"
                disabled={testing}
                onClick={handleTestService}
                className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:border-[#0F172A] disabled:opacity-50"
              >
                {testing ? '检测中...' : '连通检测'}
              </button>
            </div>
            {testStatus && (
              <p className="mt-1.5 flex items-center gap-1 text-[11px] text-[#475569]">
                <CheckCircle2 className="h-3 w-3 text-[#16A34A]" />
                <span>{testStatus}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="setting-token" className="block text-xs font-medium text-[#0F172A]">
              本地服务访问令牌（可选）
            </label>
            <input
              id="setting-token"
              type="password"
              autoComplete="off"
              value={draft.serviceAccessToken}
              onChange={(e) => setDraft({ ...draft, serviceAccessToken: e.target.value })}
              placeholder="默认留空"
              className="mt-1.5 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="setting-speech-key" className="block text-xs font-medium text-[#0F172A]">
                语音扩展凭据（可选）
              </label>
              <input
                id="setting-speech-key"
                type="password"
                autoComplete="off"
                value={draft.speechApiKey}
                onChange={(e) => setDraft({ ...draft, speechApiKey: e.target.value })}
                placeholder="默认留空"
                className="mt-1.5 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="setting-model-key" className="block text-xs font-medium text-[#0F172A]">
                扩展模型密钥（可选）
              </label>
              <input
                id="setting-model-key"
                type="password"
                autoComplete="off"
                value={draft.modelApiKey}
                onChange={(e) => setDraft({ ...draft, modelApiKey: e.target.value })}
                placeholder="默认留空"
                className="mt-1.5 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 pt-1 text-xs text-[#0F172A]">
            <input
              type="checkbox"
              checked={draft.autoProcessOnImport}
              onChange={(e) =>
                setDraft({ ...draft, autoProcessOnImport: e.target.checked })
              }
              className="h-4 w-4 rounded border-[#E5E7EB] accent-[#0F172A]"
            />
            <span>导入音频文件后立即自动执行降噪精修</span>
          </label>

          {/* Open-Source Attribution */}
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[11px] leading-relaxed text-[#475569]">
            <div className="font-medium text-[#0F172A]">开源许可致谢</div>
            <p className="mt-1">
              声学降噪架构参考 DeepFilterNet（MIT / Apache-2.0 双重开源许可，Copyright (c) 2021 Hendrik Schröter）。桌面工作台由 SuperAI Studio 构建。
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-medium text-[#475569] hover:border-[#0F172A] hover:text-[#0F172A]"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:opacity-90"
            >
              保存设置
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
