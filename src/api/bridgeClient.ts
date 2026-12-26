/**
 * Optional local audio service client.
 * Gracefully checks whether a user-configured local service is reachable.
 * The workbench runs 100% offline in the browser even when no local service is configured.
 */

import { ScenePreset } from '../types/audio';

export interface ServiceHealth {
  reachable: boolean;
  engine?: string;
  presetsCount?: number;
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

export async function checkLocalServiceHealth(baseUrl: string): Promise<ServiceHealth> {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) return { reachable: false };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const resp = await fetch(`${clean}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return { reachable: false };
    const data = (await resp.json()) as {
      status?: string;
      engine?: string;
      presets_count?: number;
    };
    return {
      reachable: data.status === 'ok',
      engine: data.engine,
      presetsCount: data.presets_count,
    };
  } catch {
    return { reachable: false };
  }
}

export async function syncCustomPresetToService(
  baseUrl: string,
  preset: ScenePreset
): Promise<boolean> {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) return false;
  try {
    const resp = await fetch(`${clean}/api/presets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: preset.name,
        description: preset.description,
        denoise_strength: preset.denoiseStrength,
        voice_protection: preset.voiceProtection,
        de_ess_strength: preset.deEssStrength,
        highpass_hz: preset.highpassHz,
        target_lufs: preset.targetLufs,
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
