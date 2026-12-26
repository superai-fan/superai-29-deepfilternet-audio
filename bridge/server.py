"""SuperAI 播客降噪台 — Local FastAPI Audio DSP Bridge.

Provides real offline audio denoising using NumPy STFT spectral subtraction,
high-pass hum filtering, de-essing, vocal clarity EQ, and RMS loudness
normalization, alongside preset, job, and batch management endpoints.
"""

from __future__ import annotations

import io
import math
import time
import uuid
import wave
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

APP_VERSION = "1.0.0"

app = FastAPI(
    title="SuperAI 播客降噪台本地音频精修服务",
    version=APP_VERSION,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class PresetCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    description: str = Field(default="", max_length=200)
    denoise_strength: float = Field(default=75.0, ge=0.0, le=100.0)
    voice_protection: float = Field(default=75.0, ge=0.0, le=100.0)
    de_ess_strength: float = Field(default=40.0, ge=0.0, le=100.0)
    highpass_hz: float = Field(default=85.0, ge=20.0, le=300.0)
    target_lufs: float = Field(default=-16.0, ge=-28.0, le=-10.0)


class PresetRecord(PresetCreate):
    id: str
    builtin: bool = False
    created_at: str


class JobCreateRequest(BaseModel):
    input_name: str = Field(..., min_length=1, max_length=255)
    preset_id: Optional[str] = None
    denoise_strength: float = Field(default=75.0, ge=0.0, le=100.0)
    voice_protection: float = Field(default=75.0, ge=0.0, le=100.0)
    de_ess_strength: float = Field(default=40.0, ge=0.0, le=100.0)
    highpass_hz: float = Field(default=85.0, ge=20.0, le=300.0)
    target_lufs: float = Field(default=-16.0, ge=-28.0, le=-10.0)
    audio_hex: Optional[str] = None


class BatchRequest(BaseModel):
    items: List[JobCreateRequest] = Field(..., min_length=1, max_length=50)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _initial_presets() -> Dict[str, PresetRecord]:
    now = _now_iso()
    defaults = [
        PresetRecord(
            id="podcast",
            name="播客人声",
            description="均衡消除空调与电流底噪，保留主播胸腔质感与齿音细节，标准 -16 LUFS 输出",
            denoise_strength=74.0,
            voice_protection=78.0,
            de_ess_strength=45.0,
            highpass_hz=85.0,
            target_lufs=-16.0,
            builtin=True,
            created_at=now,
        ),
        PresetRecord(
            id="course",
            name="网课录制",
            description="针对室内键盘声与风扇底噪优化，提升中频吐字清晰度",
            denoise_strength=80.0,
            voice_protection=72.0,
            de_ess_strength=35.0,
            highpass_hz=95.0,
            target_lufs=-16.0,
            builtin=True,
            created_at=now,
        ),
        PresetRecord(
            id="meeting",
            name="会议纪要",
            description="强力抑制多人会议室混响底噪与桌面敲击低频，语音平稳易听清",
            denoise_strength=86.0,
            voice_protection=66.0,
            de_ess_strength=25.0,
            highpass_hz=110.0,
            target_lufs=-18.0,
            builtin=True,
            created_at=now,
        ),
        PresetRecord(
            id="outdoor",
            name="户外采访",
            description="高强度衰减风噪与街区环境噪声，适配短视频 -14 LUFS 响度",
            denoise_strength=92.0,
            voice_protection=60.0,
            de_ess_strength=40.0,
            highpass_hz=130.0,
            target_lufs=-14.0,
            builtin=True,
            created_at=now,
        ),
    ]
    return {p.id: p for p in defaults}


PRESETS_DB: Dict[str, PresetRecord] = _initial_presets()
JOBS_DB: Dict[str, Dict[str, Any]] = {}
JOB_AUDIO_STORE: Dict[str, bytes] = {}


def decode_wav_bytes(raw_bytes: bytes) -> Tuple[np.ndarray, int, int]:
    """Decode PCM WAV bytes into float32 array shaped (channels, samples)."""
    if not raw_bytes or len(raw_bytes) < 44:
        raise ValueError("音频文件为空或 WAV 文件头不完整")
    try:
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            n_channels = wf.getnchannels()
            sample_width = wf.getsampwidth()
            sample_rate = wf.getframerate()
            n_frames = wf.getnframes()
            frames = wf.readframes(n_frames)
    except wave.Error as exc:
        raise ValueError(f"无法解析 WAV 文件: {exc}") from exc

    if n_frames == 0 or sample_rate <= 0:
        raise ValueError("音频文件不包含有效采样数据")

    if sample_width == 2:
        pcm = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    elif sample_width == 1:
        pcm = (np.frombuffer(frames, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sample_width == 4:
        pcm = np.frombuffer(frames, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"暂不支持 {sample_width * 8}-bit PCM 采样位深，请使用 16-bit WAV")

    if n_channels > 1:
        pcm = pcm.reshape(-1, n_channels).T
    else:
        pcm = pcm.reshape(1, -1)

    return pcm, sample_rate, n_channels


def encode_wav_bytes(audio: np.ndarray, sample_rate: int) -> bytes:
    """Encode float32 array shaped (channels, samples) to 16-bit PCM WAV bytes."""
    clipped = np.clip(audio, -1.0, 1.0)
    n_channels = clipped.shape[0]
    interleaved = (clipped.T * 32767.0).astype(np.int16).tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(n_channels)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(interleaved)
    return buf.getvalue()


def _frame_rms_stats(signal: np.ndarray, sample_rate: int) -> Dict[str, float]:
    """Compute real acoustic metrics (RMS, noise floor, speech level, SNR, peak)."""
    eps = 1e-10
    frame_len = max(256, int(sample_rate * 0.025))
    hop = max(128, frame_len // 2)
    n = len(signal)

    if n < frame_len:
        rms = float(np.sqrt(np.mean(signal ** 2) + eps))
        rms_db = 20.0 * math.log10(max(rms, eps))
        peak_db = 20.0 * math.log10(max(float(np.max(np.abs(signal))), eps))
        return {
            "rms_db": round(rms_db, 2),
            "noise_floor_db": round(rms_db, 2),
            "speech_level_db": round(rms_db, 2),
            "snr_db": 0.0,
            "peak_db": round(peak_db, 2),
            "noise_rms": rms,
        }

    num_frames = 1 + (n - frame_len) // hop
    energies = np.empty(num_frames, dtype=np.float64)
    for i in range(num_frames):
        seg = signal[i * hop : i * hop + frame_len]
        energies[i] = float(np.mean(seg.astype(np.float64) ** 2))

    rms_frames = np.sqrt(np.maximum(energies, eps))
    noise_rms = float(np.percentile(rms_frames, 15))
    speech_rms = float(np.percentile(rms_frames, 90))
    overall_rms = float(np.sqrt(np.mean(signal.astype(np.float64) ** 2) + eps))
    peak = float(np.max(np.abs(signal)))

    noise_db = 20.0 * math.log10(max(noise_rms, eps))
    speech_db = 20.0 * math.log10(max(speech_rms, eps))
    overall_db = 20.0 * math.log10(max(overall_rms, eps))
    peak_db = 20.0 * math.log10(max(peak, eps))
    snr_db = max(0.0, speech_db - noise_db)

    return {
        "rms_db": round(overall_db, 2),
        "noise_floor_db": round(noise_db, 2),
        "speech_level_db": round(speech_db, 2),
        "snr_db": round(snr_db, 2),
        "peak_db": round(peak_db, 2),
        "noise_rms": noise_rms,
    }


def _denoise_channel(
    signal: np.ndarray,
    sample_rate: int,
    denoise_strength: float,
    voice_protection: float,
    de_ess_strength: float,
    highpass_hz: float,
    target_lufs: float,
) -> np.ndarray:
    """Real NumPy STFT spectral subtraction + high-pass + de-ess + EQ + RMS loudness."""
    n_samples = len(signal)
    if n_samples == 0:
        return signal.copy()

    n_fft = 1024 if sample_rate >= 22050 else 512
    hop = n_fft // 4
    window = np.hanning(n_fft).astype(np.float32)

    # Pad signal so every sample is covered cleanly by overlap-add
    pad_left = n_fft // 2
    pad_right = n_fft
    padded = np.pad(signal.astype(np.float32), (pad_left, pad_right), mode="reflect")
    n_padded = len(padded)
    n_frames = 1 + (n_padded - n_fft) // hop

    # Build STFT matrix
    frames = np.lib.stride_tricks.as_strided(
        padded,
        shape=(n_frames, n_fft),
        strides=(padded.strides[0] * hop, padded.strides[0]),
    ).copy()
    windowed = frames * window[None, :]
    spec = np.fft.rfft(windowed, axis=1)
    mag = np.abs(spec)
    phase = np.angle(spec)
    power = mag ** 2

    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sample_rate)

    # 1. High-pass filter response (2nd-order Butterworth magnitude curve)
    hp_cutoff = max(20.0, min(float(highpass_hz), sample_rate * 0.4))
    safe_freqs = np.maximum(freqs, 1.0)
    hp_gain = 1.0 / np.sqrt(1.0 + (hp_cutoff / safe_freqs) ** 4)
    hp_gain[0] = 0.0

    # Apply high-pass before estimating broadband noise floor
    power_hp = power * (hp_gain[None, :] ** 2)

    # 2. Estimate noise PSD from quietest 18% of frames
    frame_energy = np.mean(power_hp, axis=1)
    n_noise_frames = max(3, int(round(n_frames * 0.18)))
    quiet_indices = np.argsort(frame_energy)[:n_noise_frames]
    noise_psd = np.mean(power_hp[quiet_indices], axis=0) + 1e-12

    # 3. Spectral subtraction / Wiener gain with voice protection
    strength_norm = np.clip(denoise_strength / 100.0, 0.0, 1.0)
    protect_norm = np.clip(voice_protection / 100.0, 0.0, 1.0)

    # Oversubtraction factor and spectral floor
    alpha = 0.8 + 3.4 * strength_norm
    base_floor = max(0.008, 0.22 * (1.0 - 0.92 * strength_norm))

    # Band-dependent voice protection mask (300 Hz - 3400 Hz)
    vocal_band = (freqs >= 280.0) & (freqs <= 3400.0)
    alpha_vec = np.full_like(freqs, alpha, dtype=np.float32)
    alpha_vec[vocal_band] = alpha * (1.0 - 0.28 * protect_norm)

    # Spectral subtraction ratio
    ratio = (alpha_vec[None, :] * noise_psd[None, :]) / (power_hp + 1e-12)
    raw_gain = np.maximum(1.0 - ratio, base_floor)

    # Temporal smoothing across frames to suppress musical noise
    smooth_gain = np.empty_like(raw_gain)
    smooth_gain[0] = raw_gain[0]
    attack = 0.35
    release = 0.65
    for i in range(1, n_frames):
        prev = smooth_gain[i - 1]
        curr = raw_gain[i]
        coeff = np.where(curr > prev, attack, release)
        smooth_gain[i] = coeff * prev + (1.0 - coeff) * curr

    # 4. Vocal clarity EQ (subtle mud trim @ 240Hz + presence boost @ 2.8kHz)
    eq_gain = np.ones_like(freqs, dtype=np.float32)
    mud_bell = np.exp(-0.5 * ((freqs - 240.0) / 85.0) ** 2)
    presence_bell = np.exp(-0.5 * ((freqs - 2800.0) / 900.0) ** 2)
    eq_gain *= 1.0 - 0.12 * strength_norm * mud_bell
    eq_gain *= 1.0 + (0.14 + 0.14 * protect_norm) * presence_bell

    # 5. Dynamic De-esser in 5.2 kHz - 9.5 kHz band
    de_ess_norm = np.clip(de_ess_strength / 100.0, 0.0, 1.0)
    de_ess_gain = np.ones_like(smooth_gain)
    if de_ess_norm > 0.01:
        sib_mask = (freqs >= 5200.0) & (freqs <= 9500.0)
        mid_mask = (freqs >= 300.0) & (freqs <= 3000.0)
        if np.any(sib_mask) and np.any(mid_mask):
            sib_energy = np.mean(power_hp[:, sib_mask], axis=1)
            mid_energy = np.mean(power_hp[:, mid_mask], axis=1) + 1e-12
            excess = np.clip(sib_energy / (mid_energy * 0.45) - 1.0, 0.0, 4.0)
            attenuation = 1.0 / (1.0 + de_ess_norm * 0.85 * excess)
            de_ess_gain[:, sib_mask] = attenuation[:, None]

    total_gain = hp_gain[None, :] * smooth_gain * eq_gain[None, :] * de_ess_gain
    enhanced_spec = (mag * total_gain) * np.exp(1j * phase)

    # Inverse STFT with COLA overlap-add
    recon_frames = np.fft.irfft(enhanced_spec, n=n_fft, axis=1).astype(np.float32)
    out_padded = np.zeros(n_padded, dtype=np.float32)
    win_norm = np.zeros(n_padded, dtype=np.float32)
    win_sq = window * window
    for i in range(n_frames):
        start = i * hop
        out_padded[start : start + n_fft] += recon_frames[i] * window
        win_norm[start : start + n_fft] += win_sq

    valid = win_norm > 1e-6
    out_padded[valid] /= win_norm[valid]
    enhanced = out_padded[pad_left : pad_left + n_samples]

    # 6. RMS Loudness Normalization toward target_lufs + soft limiter (-1.0 dBTP)
    stats = _frame_rms_stats(enhanced, sample_rate)
    # Approximate integrated speech loudness using active level blend
    current_loudness = 0.65 * stats["speech_level_db"] + 0.35 * stats["rms_db"]
    if current_loudness > -55.0:
        gain_db = float(np.clip(target_lufs - current_loudness, -12.0, 16.0))
        enhanced = enhanced * (10.0 ** (gain_db / 20.0))

    # Soft peak ceiling at -1.0 dBTP (~0.891)
    ceiling = 0.891
    peak = float(np.max(np.abs(enhanced)))
    if peak > ceiling:
        enhanced = ceiling * np.tanh(enhanced / ceiling)

    return enhanced.astype(np.float32)


def process_wav_pipeline(
    raw_wav: bytes,
    denoise_strength: float = 75.0,
    voice_protection: float = 75.0,
    de_ess_strength: float = 40.0,
    highpass_hz: float = 85.0,
    target_lufs: float = -16.0,
) -> Tuple[bytes, Dict[str, Any]]:
    """Run full WAV decode -> DSP denoise -> WAV encode -> acoustic metrics."""
    t0 = time.perf_counter()
    pcm, sample_rate, n_channels = decode_wav_bytes(raw_wav)

    mono_before = np.mean(pcm, axis=0)
    before_stats = _frame_rms_stats(mono_before, sample_rate)

    processed_channels = [
        _denoise_channel(
            pcm[ch],
            sample_rate=sample_rate,
            denoise_strength=denoise_strength,
            voice_protection=voice_protection,
            de_ess_strength=de_ess_strength,
            highpass_hz=highpass_hz,
            target_lufs=target_lufs,
        )
        for ch in range(n_channels)
    ]
    processed_pcm = np.vstack(processed_channels)
    mono_after = np.mean(processed_pcm, axis=0)
    after_stats = _frame_rms_stats(mono_after, sample_rate)

    out_wav = encode_wav_bytes(processed_pcm, sample_rate)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    duration_sec = round(pcm.shape[1] / float(sample_rate), 3)

    noise_reduction_db = round(
        before_stats["noise_floor_db"] - after_stats["noise_floor_db"], 2
    )
    snr_improvement_db = round(after_stats["snr_db"] - before_stats["snr_db"], 2)

    metrics = {
        "sample_rate": sample_rate,
        "channels": n_channels,
        "duration_sec": duration_sec,
        "processing_ms": elapsed_ms,
        "snr_before_db": before_stats["snr_db"],
        "snr_after_db": after_stats["snr_db"],
        "snr_improvement_db": snr_improvement_db,
        "noise_floor_before_db": before_stats["noise_floor_db"],
        "noise_floor_after_db": after_stats["noise_floor_db"],
        "noise_reduction_db": noise_reduction_db,
        "rms_before_db": before_stats["rms_db"],
        "rms_after_db": after_stats["rms_db"],
        "peak_before_db": before_stats["peak_db"],
        "peak_after_db": after_stats["peak_db"],
        "target_lufs": target_lufs,
    }
    return out_wav, metrics


@app.get("/api/health")
def health_check() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "superai-29-deepfilternet-audio",
        "version": APP_VERSION,
        "engine": "numpy-stft-spectral-dsp",
        "presets_count": len(PRESETS_DB),
        "jobs_count": len(JOBS_DB),
        "timestamp": _now_iso(),
    }


@app.get("/api/presets")
def list_presets() -> Dict[str, Any]:
    return {"presets": [p.model_dump() for p in PRESETS_DB.values()]}


@app.post("/api/presets", status_code=201)
def create_preset(payload: PresetCreate) -> Dict[str, Any]:
    preset_id = f"custom-{uuid.uuid4().hex[:8]}"
    record = PresetRecord(
        id=preset_id,
        builtin=False,
        created_at=_now_iso(),
        **payload.model_dump(),
    )
    PRESETS_DB[preset_id] = record
    return {"preset": record.model_dump()}


@app.delete("/api/presets/{preset_id}")
def delete_preset(preset_id: str) -> Dict[str, Any]:
    record = PRESETS_DB.get(preset_id)
    if record is None:
        raise HTTPException(status_code=404, detail="未找到指定预设")
    if record.builtin:
        raise HTTPException(status_code=400, detail="内置场景预设不可删除")
    del PRESETS_DB[preset_id]
    return {"deleted": preset_id}


def _parse_float(value: Any, default: float, lo: float, hi: float) -> float:
    if value is None or value == "":
        return default
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, parsed))


@app.post("/api/audio/denoise")
async def denoise_audio(request: Request) -> Any:
    """Process an uploaded WAV file and return SNR/RMS metrics + processed WAV link or bytes."""
    content_type = (request.headers.get("content-type") or "").lower()
    raw_wav: Optional[bytes] = None
    filename = "audio.wav"
    denoise_strength = 75.0
    voice_protection = 75.0
    de_ess_strength = 40.0
    highpass_hz = 85.0
    target_lufs = -16.0
    response_format = (request.query_params.get("response_format") or "json").lower()

    if "multipart/form-data" in content_type:
        form = await request.form()
        uploaded = form.get("file")
        if uploaded is None or not hasattr(uploaded, "read"):
            raise HTTPException(status_code=400, detail="请上传有效的 WAV 音频文件")
        raw_wav = await uploaded.read()
        filename = getattr(uploaded, "filename", None) or filename
        denoise_strength = _parse_float(form.get("denoise_strength"), 75.0, 0.0, 100.0)
        voice_protection = _parse_float(form.get("voice_protection"), 75.0, 0.0, 100.0)
        de_ess_strength = _parse_float(form.get("de_ess_strength"), 40.0, 0.0, 100.0)
        highpass_hz = _parse_float(form.get("highpass_hz"), 85.0, 20.0, 300.0)
        target_lufs = _parse_float(form.get("target_lufs"), -16.0, -28.0, -10.0)
        if form.get("response_format"):
            response_format = str(form.get("response_format")).lower()
    elif "application/json" in content_type:
        body = await request.json()
        audio_hex = body.get("audio_hex")
        if not audio_hex:
            raise HTTPException(status_code=400, detail="缺少 audio_hex 音频内容")
        try:
            raw_wav = bytes.fromhex(str(audio_hex))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="音频十六进制编码无效") from exc
        filename = str(body.get("filename") or filename)
        denoise_strength = _parse_float(body.get("denoise_strength"), 75.0, 0.0, 100.0)
        voice_protection = _parse_float(body.get("voice_protection"), 75.0, 0.0, 100.0)
        de_ess_strength = _parse_float(body.get("de_ess_strength"), 40.0, 0.0, 100.0)
        highpass_hz = _parse_float(body.get("highpass_hz"), 85.0, 20.0, 300.0)
        target_lufs = _parse_float(body.get("target_lufs"), -16.0, -28.0, -10.0)
    else:
        raw_wav = await request.body()
        qp = request.query_params
        filename = qp.get("filename", filename)
        denoise_strength = _parse_float(qp.get("denoise_strength"), 75.0, 0.0, 100.0)
        voice_protection = _parse_float(qp.get("voice_protection"), 75.0, 0.0, 100.0)
        de_ess_strength = _parse_float(qp.get("de_ess_strength"), 40.0, 0.0, 100.0)
        highpass_hz = _parse_float(qp.get("highpass_hz"), 85.0, 20.0, 300.0)
        target_lufs = _parse_float(qp.get("target_lufs"), -16.0, -28.0, -10.0)

    try:
        processed_wav, metrics = process_wav_pipeline(
            raw_wav=raw_wav or b"",
            denoise_strength=denoise_strength,
            voice_protection=voice_protection,
            de_ess_strength=de_ess_strength,
            highpass_hz=highpass_hz,
            target_lufs=target_lufs,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    job_id = f"job-{uuid.uuid4().hex[:10]}"
    JOB_AUDIO_STORE[job_id] = processed_wav
    job_record = {
        "id": job_id,
        "input_name": filename,
        "status": "completed",
        "progress": 100,
        "params": {
            "denoise_strength": denoise_strength,
            "voice_protection": voice_protection,
            "de_ess_strength": de_ess_strength,
            "highpass_hz": highpass_hz,
            "target_lufs": target_lufs,
        },
        "metrics": metrics,
        "download_url": f"/api/jobs/{job_id}/download",
        "created_at": _now_iso(),
    }
    JOBS_DB[job_id] = job_record

    if response_format == "wav":
        return Response(
            content=processed_wav,
            media_type="audio/wav",
            headers={
                "X-Job-Id": job_id,
                "X-SNR-Improvement-Db": str(metrics["snr_improvement_db"]),
                "Content-Disposition": f'attachment; filename="{job_id}_clean.wav"',
            },
        )

    return {
        "job_id": job_id,
        "input_name": filename,
        "status": "completed",
        "metrics": metrics,
        "download_url": f"/api/jobs/{job_id}/download",
        "output_bytes": len(processed_wav),
    }


def _create_single_job(payload: JobCreateRequest) -> Dict[str, Any]:
    job_id = f"job-{uuid.uuid4().hex[:10]}"
    params = {
        "denoise_strength": payload.denoise_strength,
        "voice_protection": payload.voice_protection,
        "de_ess_strength": payload.de_ess_strength,
        "highpass_hz": payload.highpass_hz,
        "target_lufs": payload.target_lufs,
    }
    if payload.preset_id and payload.preset_id in PRESETS_DB:
        preset = PRESETS_DB[payload.preset_id]
        params = {
            "denoise_strength": preset.denoise_strength,
            "voice_protection": preset.voice_protection,
            "de_ess_strength": preset.de_ess_strength,
            "highpass_hz": preset.highpass_hz,
            "target_lufs": preset.target_lufs,
        }

    metrics: Optional[Dict[str, Any]] = None
    status = "queued"
    progress = 0

    if payload.audio_hex:
        try:
            raw_wav = bytes.fromhex(payload.audio_hex)
            processed_wav, metrics = process_wav_pipeline(raw_wav=raw_wav, **params)
            JOB_AUDIO_STORE[job_id] = processed_wav
            status = "completed"
            progress = 100
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"音频任务处理失败: {exc}") from exc

    record = {
        "id": job_id,
        "input_name": payload.input_name,
        "preset_id": payload.preset_id,
        "status": status,
        "progress": progress,
        "params": params,
        "metrics": metrics,
        "download_url": f"/api/jobs/{job_id}/download" if job_id in JOB_AUDIO_STORE else None,
        "created_at": _now_iso(),
    }
    JOBS_DB[job_id] = record
    return record


@app.get("/api/jobs")
def list_jobs() -> Dict[str, Any]:
    return {"jobs": list(JOBS_DB.values())}


@app.post("/api/jobs", status_code=201)
def create_job(payload: JobCreateRequest) -> Dict[str, Any]:
    record = _create_single_job(payload)
    return {"job": record}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> Dict[str, Any]:
    record = JOBS_DB.get(job_id)
    if record is None:
        raise HTTPException(status_code=404, detail="未找到指定音频任务")
    return {"job": record}


@app.get("/api/jobs/{job_id}/download")
def download_job_audio(job_id: str) -> Response:
    audio_bytes = JOB_AUDIO_STORE.get(job_id)
    if audio_bytes is None:
        raise HTTPException(status_code=404, detail="该任务暂无可下载的精修音频")
    return Response(
        content=audio_bytes,
        media_type="audio/wav",
        headers={"Content-Disposition": f'attachment; filename="{job_id}_clean.wav"'},
    )


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> Dict[str, Any]:
    record = JOBS_DB.get(job_id)
    if record is None:
        raise HTTPException(status_code=404, detail="未找到指定音频任务")
    record["status"] = "cancelled"
    return {"job": record}


@app.post("/api/batch", status_code=201)
def create_batch(payload: BatchRequest) -> Dict[str, Any]:
    batch_id = f"batch-{uuid.uuid4().hex[:8]}"
    created = [_create_single_job(item) for item in payload.items]
    return {
        "batch_id": batch_id,
        "count": len(created),
        "jobs": created,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8787)
