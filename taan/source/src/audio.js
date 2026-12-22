export const RATE = 48000;
export async function decode(blob) {
  const C = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  return new C(2, 1, RATE).decodeAudioData(await blob.arrayBuffer());
}
export function peaks(buf, n = 240) {
  const a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a, step = a.length / n, out = [];
  let max = 1e-6;
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0; const end = Math.min(a.length, Math.floor((i + 1) * step));
    for (let j = Math.floor(i * step); j < end; j += 8) { const v = (a[j] + b[j]) / 2; s += v * v; c++; }
    const r = Math.sqrt(s / (c || 1)); out.push(r); if (r > max) max = r;
  }
  return out.map(v => +(v / max).toFixed(3));
}
export const loudness = buf => { const a = buf.getChannelData(0); let s = 0; for (let i = 0; i < a.length; i += 16) s += a[i] * a[i]; return Math.sqrt(s / (a.length / 16)); };

let worker, seq = 0; const waiting = new Map();
export async function encode(blob, kind) {
  const buf = await decode(blob);
  if (!worker) {
    worker = new Worker('encoder.js');
    worker.onmessage = e => { const w = waiting.get(e.data.id); waiting.delete(e.data.id); e.data.error ? w.reject(new Error(e.data.error)) : w.resolve(e.data.blob); };
    worker.onerror = () => { waiting.forEach(w => w.reject(new Error('Encoder failed'))); waiting.clear(); worker = null; };
  }
  const L = buf.getChannelData(0).slice(), R = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice(), id = ++seq;
  return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker.postMessage({ id, kind, L, R, rate: buf.sampleRate }, [L.buffer, R.buffer]); });
}
