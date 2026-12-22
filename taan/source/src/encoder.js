import { Mp3Encoder } from '@breezystack/lamejs';
const pcm = f => { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); o[i] = s < 0 ? s * 32768 : s * 32767; } return o; };
onmessage = ({ data: { id, kind, L, R, rate } }) => {
  try {
    const l = pcm(L), r = pcm(R);
    if (kind === 'wav') {
      const d = new Int16Array(l.length * 2); for (let i = 0; i < l.length; i++) { d[2 * i] = l[i]; d[2 * i + 1] = r[i]; }
      const h = new DataView(new ArrayBuffer(44)), s = (o, t) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
      s(0, 'RIFF'); h.setUint32(4, 36 + d.byteLength, true); s(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 2, true);
      h.setUint32(24, rate, true); h.setUint32(28, rate * 4, true); h.setUint16(32, 4, true); h.setUint16(34, 16, true); s(36, 'data'); h.setUint32(40, d.byteLength, true);
      postMessage({ id, blob: new Blob([h, d], { type: 'audio/wav' }) });
    } else {
      const e = new Mp3Encoder(2, rate, 192), out = [], N = 1152;
      for (let i = 0; i < l.length; i += N) { const b = e.encodeBuffer(l.subarray(i, i + N), r.subarray(i, i + N)); if (b.length) out.push(new Uint8Array(b)); }
      const b = e.flush(); if (b.length) out.push(new Uint8Array(b));
      postMessage({ id, blob: new Blob(out, { type: 'audio/mpeg' }) });
    }
  } catch (x) { postMessage({ id, error: x.message }); }
};
