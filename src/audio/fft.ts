/**
 * Pure TypeScript Radix-2 Cooley-Tukey FFT & IFFT implementation.
 * Zero external dependencies, deterministic and fast for STFT audio frames.
 */

const bitReverseCache = new Map<number, Uint32Array>();
const twiddleCache = new Map<number, { cos: Float32Array; sin: Float32Array }>();

function getBitReverseTable(n: number): Uint32Array {
  let table = bitReverseCache.get(n);
  if (table) return table;

  const bits = Math.round(Math.log2(n));
  table = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let rev = 0;
    for (let b = 0; b < bits; b++) {
      rev = (rev << 1) | (x & 1);
      x >>= 1;
    }
    table[i] = rev;
  }
  bitReverseCache.set(n, table);
  return table;
}

function getTwiddles(n: number): { cos: Float32Array; sin: Float32Array } {
  let cached = twiddleCache.get(n);
  if (cached) return cached;

  const half = n >> 1;
  const cos = new Float32Array(half);
  const sin = new Float32Array(half);
  for (let i = 0; i < half; i++) {
    const angle = (-2 * Math.PI * i) / n;
    cos[i] = Math.cos(angle);
    sin[i] = Math.sin(angle);
  }
  cached = { cos, sin };
  twiddleCache.set(n, cached);
  return cached;
}

/**
 * In-place Radix-2 FFT. Length of `re` and `im` must be a power of 2.
 */
export function fftInPlace(re: Float32Array, im: Float32Array, inverse = false): void {
  const n = re.length;
  const rev = getBitReverseTable(n);

  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;

      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  const { cos, sin } = getTwiddles(n);
  const sign = inverse ? -1 : 1;

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;

    for (let i = 0; i < n; i += size) {
      for (let j = 0; j < half; j++) {
        const k = j * step;
        const wr = cos[k];
        const wi = sign * sin[k];

        const idx1 = i + j;
        const idx2 = idx1 + half;

        const tr = wr * re[idx2] - wi * im[idx2];
        const ti = wr * im[idx2] + wi * re[idx2];

        re[idx2] = re[idx1] - tr;
        im[idx2] = im[idx1] - ti;
        re[idx1] += tr;
        im[idx1] += ti;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

export function createHannWindow(size: number): Float32Array {
  const win = new Float32Array(size);
  const denom = size - 1;
  for (let i = 0; i < size; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
  }
  return win;
}
