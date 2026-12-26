/**
 * Lossless 16-bit PCM WAV encoder and parser.
 */

export interface DecodedAudioData {
  channels: Float32Array[];
  sampleRate: number;
  durationSec: number;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Encode multi-channel Float32 PCM arrays (-1..1) into a standard 16-bit PCM WAV Blob.
 */
export function encodeWavBlob(channels: Float32Array[], sampleRate: number): Blob {
  const buffer = encodeWavArrayBuffer(channels, sampleRate);
  return new Blob([buffer], { type: 'audio/wav' });
}

export function encodeWavArrayBuffer(
  channels: Float32Array[],
  sampleRate: number
): ArrayBuffer {
  const numChannels = Math.max(1, channels.length);
  const numSamples = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, Math.round(sampleRate) * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] ?? 0));
      const int16 = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
      view.setInt16(offset, Math.max(-32768, Math.min(32767, int16)), true);
      offset += 2;
    }
  }

  return buffer;
}

/**
 * Pure JS WAV parser for PCM WAV files (fallback when Web Audio API is absent or in tests).
 */
export function parseWavArrayBuffer(buffer: ArrayBuffer): DecodedAudioData {
  if (buffer.byteLength < 44) {
    throw new Error('音频文件头不完整，无法读取 WAV 数据');
  }
  const view = new DataView(buffer);
  const riff = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  const wave = String.fromCharCode(
    view.getUint8(8),
    view.getUint8(9),
    view.getUint8(10),
    view.getUint8(11)
  );
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('不是有效的 WAV 格式文件');
  }

  let offset = 12;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let audioFormat = 1;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;

    if (chunkId === 'fmt ') {
      audioFormat = view.getUint16(bodyStart, true);
      numChannels = view.getUint16(bodyStart + 2, true);
      sampleRate = view.getUint32(bodyStart + 4, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, buffer.byteLength - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) {
    throw new Error('WAV 文件中未找到有效音频采样数据');
  }

  const bytesPerSample = bitsPerSample / 8;
  const numSamples = Math.floor(dataSize / (numChannels * bytesPerSample));
  const channels: Float32Array[] = Array.from(
    { length: numChannels },
    () => new Float32Array(numSamples)
  );

  let cursor = dataOffset;
  for (let i = 0; i < numSamples; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = view.getFloat32(cursor, true);
      } else if (bitsPerSample === 16) {
        val = view.getInt16(cursor, true) / 32768;
      } else if (bitsPerSample === 8) {
        val = (view.getUint8(cursor) - 128) / 128;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(cursor);
        const b1 = view.getUint8(cursor + 1);
        const b2 = view.getUint8(cursor + 2);
        let raw = b0 | (b1 << 8) | (b2 << 16);
        if (raw & 0x800000) raw |= ~0xffffff;
        val = raw / 8388608;
      } else if (bitsPerSample === 32) {
        val = view.getInt32(cursor, true) / 2147483648;
      }
      channels[ch][i] = val;
      cursor += bytesPerSample;
    }
  }

  return {
    channels,
    sampleRate,
    durationSec: numSamples / sampleRate,
  };
}

/**
 * Decode an uploaded audio File/ArrayBuffer via Web Audio API with pure-JS WAV fallback.
 */
export async function decodeAudioArrayBuffer(
  arrayBuffer: ArrayBuffer
): Promise<DecodedAudioData> {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (AudioCtx) {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const copied = arrayBuffer.slice(0);
      const audioBuffer = await ctx.decodeAudioData(copied);
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
        channels.push(new Float32Array(audioBuffer.getChannelData(ch)));
      }
      return {
        channels,
        sampleRate: audioBuffer.sampleRate,
        durationSec: audioBuffer.duration,
      };
    } catch {
      // Fallback to native WAV parser below
    } finally {
      if (ctx) {
        void ctx.close().catch(() => undefined);
      }
    }
  }

  return parseWavArrayBuffer(arrayBuffer);
}
