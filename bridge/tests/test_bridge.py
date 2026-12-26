"""Integration & DSP verification tests for SuperAI 播客降噪台 FastAPI Bridge."""

from __future__ import annotations

import io
import math
import sys
import wave
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

BRIDGE_DIR = Path(__file__).resolve().parent.parent
if str(BRIDGE_DIR) not in sys.path:
    sys.path.insert(0, str(BRIDGE_DIR))

from server import app, decode_wav_bytes  # noqa: E402

client = TestClient(app)


def synthesize_noisy_speech_wav(
    sample_rate: int = 16000, duration_sec: float = 3.0
) -> bytes:
    """Create a realistic synthetic WAV with speech-band bursts + hum & hiss noise."""
    rng = np.random.default_rng(42)
    n_samples = int(sample_rate * duration_sec)
    t = np.linspace(0.0, duration_sec, n_samples, endpoint=False, dtype=np.float32)

    # Speech-like harmonic bursts between 0.6s-1.2s and 1.8s-2.4s
    envelope = np.zeros_like(t)
    for start, end in [(0.6, 1.2), (1.8, 2.4)]:
        mask = (t >= start) & (t <= end)
        local_t = (t[mask] - start) / (end - start)
        envelope[mask] = np.maximum(0.0, np.sin(math.pi * local_t)) ** 1.5

    speech = envelope * (
        0.38 * np.sin(2.0 * math.pi * 220.0 * t)
        + 0.25 * np.sin(2.0 * math.pi * 540.0 * t)
        + 0.16 * np.sin(2.0 * math.pi * 1280.0 * t)
        + 0.08 * np.sin(2.0 * math.pi * 2450.0 * t)
    )

    # Audible background noise: 50Hz electrical hum + broadband floor hiss
    hum = 0.07 * np.sin(2.0 * math.pi * 50.0 * t) + 0.03 * np.sin(2.0 * math.pi * 100.0 * t)
    hiss = rng.normal(0.0, 0.045, size=n_samples).astype(np.float32)
    noisy = np.clip(speech + hum + hiss, -0.98, 0.98)

    pcm16 = (noisy * 32767.0).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())
    return buf.getvalue()


def test_health_endpoint() -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["engine"] == "numpy-stft-spectral-dsp"
    assert data["presets_count"] >= 4


def test_presets_crud_lifecycle() -> None:
    # List built-ins
    list_resp = client.get("/api/presets")
    assert list_resp.status_code == 200
    presets = list_resp.json()["presets"]
    assert any(p["id"] == "podcast" for p in presets)

    # Create custom preset
    create_resp = client.post(
        "/api/presets",
        json={
            "name": "深夜电台定制",
            "description": "轻度降噪保留温暖声底",
            "denoise_strength": 68,
            "voice_protection": 84,
            "de_ess_strength": 50,
            "highpass_hz": 80,
            "target_lufs": -16,
        },
    )
    assert create_resp.status_code == 201
    created_id = create_resp.json()["preset"]["id"]

    # Built-in cannot be deleted
    builtin_del = client.delete("/api/presets/podcast")
    assert builtin_del.status_code == 400

    # Delete custom preset
    del_resp = client.delete(f"/api/presets/{created_id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] == created_id

    # Deleting again returns 404
    missing_resp = client.delete(f"/api/presets/{created_id}")
    assert missing_resp.status_code == 404


def test_audio_denoise_significantly_reduces_noise() -> None:
    noisy_wav = synthesize_noisy_speech_wav(sample_rate=16000, duration_sec=3.0)
    pcm_in, sr_in, _ = decode_wav_bytes(noisy_wav)

    resp = client.post(
        "/api/audio/denoise",
        files={"file": ("podcast_sample.wav", noisy_wav, "audio/wav")},
        data={
            "denoise_strength": "85",
            "voice_protection": "72",
            "de_ess_strength": "40",
            "highpass_hz": "95",
            "target_lufs": "-16",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "completed"
    metrics = body["metrics"]
    assert metrics["sample_rate"] == sr_in
    assert metrics["snr_improvement_db"] > 4.0

    # Download returned WAV and directly verify silent-region noise energy dropped sharply
    dl_resp = client.get(body["download_url"])
    assert dl_resp.status_code == 200
    assert dl_resp.headers["content-type"].startswith("audio/wav")
    assert dl_resp.content[:4] == b"RIFF"

    pcm_out, sr_out, _ = decode_wav_bytes(dl_resp.content)
    assert sr_out == sr_in
    assert pcm_out.shape == pcm_in.shape

    # Compare quiet region (0.05s - 0.45s) relative to speech region (0.75s - 1.05s)
    q_slice = slice(int(0.05 * sr_in), int(0.45 * sr_in))
    s_slice = slice(int(0.75 * sr_in), int(1.05 * sr_in))

    in_noise_energy = float(np.mean(pcm_in[0, q_slice] ** 2))
    in_speech_energy = float(np.mean(pcm_in[0, s_slice] ** 2))
    out_noise_energy = float(np.mean(pcm_out[0, q_slice] ** 2))
    out_speech_energy = float(np.mean(pcm_out[0, s_slice] ** 2))

    in_ratio = in_speech_energy / max(in_noise_energy, 1e-12)
    out_ratio = out_speech_energy / max(out_noise_energy, 1e-12)
    assert out_ratio > in_ratio * 4.0, (
        f"Expected significant SNR ratio gain, got before={in_ratio:.2f}, after={out_ratio:.2f}"
    )

    # Also verify direct WAV binary response mode
    direct_resp = client.post(
        "/api/audio/denoise?response_format=wav",
        files={"file": ("podcast_direct.wav", noisy_wav, "audio/wav")},
    )
    assert direct_resp.status_code == 200
    assert direct_resp.headers["content-type"].startswith("audio/wav")
    assert direct_resp.content[:4] == b"RIFF"


def test_audio_denoise_rejects_invalid_wav() -> None:
    resp = client.post(
        "/api/audio/denoise",
        files={"file": ("broken.wav", b"not-a-valid-wav", "audio/wav")},
    )
    assert resp.status_code == 400


def test_jobs_and_batch_endpoints() -> None:
    noisy_wav = synthesize_noisy_speech_wav(sample_rate=16000, duration_sec=1.5)
    audio_hex = noisy_wav.hex()

    # Create single job
    job_resp = client.post(
        "/api/jobs",
        json={"input_name": "episode_01.wav", "preset_id": "podcast"},
    )
    assert job_resp.status_code == 201
    job_id = job_resp.json()["job"]["id"]

    # Fetch job
    get_resp = client.get(f"/api/jobs/{job_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["job"]["input_name"] == "episode_01.wav"

    # Cancel job
    cancel_resp = client.post(f"/api/jobs/{job_id}/cancel")
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["job"]["status"] == "cancelled"

    # Batch endpoint with real audio
    batch_resp = client.post(
        "/api/batch",
        json={
            "items": [
                {"input_name": "clip_a.wav", "preset_id": "course", "audio_hex": audio_hex},
                {"input_name": "clip_b.wav", "preset_id": "meeting"},
            ]
        },
    )
    assert batch_resp.status_code == 201
    batch_data = batch_resp.json()
    assert batch_data["count"] == 2
    assert batch_data["jobs"][0]["status"] == "completed"
    assert batch_data["jobs"][0]["metrics"]["snr_improvement_db"] > 2.0
    assert batch_data["jobs"][1]["status"] == "queued"

    # List jobs contains all created jobs
    all_jobs = client.get("/api/jobs")
    assert all_jobs.status_code == 200
    assert len(all_jobs.json()["jobs"]) >= 3
