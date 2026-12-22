// Every song gets its own block-print cover, carved from its id (ajrak geometry).
const CLOTH = [['#16215B', '#F2F4F9', '#B5322B'], ['#B5322B', '#F2F4F9', '#16215B'], ['#0D1540', '#C9D3F0', '#D9A441'], ['#F2F4F9', '#16215B', '#B5322B'], ['#1E5A57', '#F2F4F9', '#D9A441'], ['#2C3A8C', '#F2F4F9', '#0D1540']];
export function art(seed) {
  let h = 2166136261; for (const c of String(seed)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296; }; for (let i = 0; i < 6; i++) rnd();
  const pick = (a, b) => a + Math.floor(rnd() * (b - a + 1)), [bg, fg, ac] = CLOTH[pick(0, CLOTH.length - 1)];
  const ring = (n, f, off = 0) => Array.from({ length: n }, (_, i) => `<g transform="rotate(${(i + off) * 360 / n} 50 50)">${f(i)}</g>`).join('');
  const petal = (r0, r1, w, fill, st = '') => `<path d="M50 ${50 - r0}C${50 - w} ${50 - (r0 * .6 + r1 * .4)} ${50 - w * .7} ${50 - (r0 * .2 + r1 * .8)} 50 ${50 - r1}C${50 + w * .7} ${50 - (r0 * .2 + r1 * .8)} ${50 + w} ${50 - (r0 * .6 + r1 * .4)} 50 ${50 - r0}Z" fill="${fill}" ${st}/>`;
  const dot = (r, s, fill) => `<circle cx="50" cy="${50 - r}" r="${s}" fill="${fill}"/>`;
  const n = [8, 12, 16][pick(0, 2)], m = [6, 8, 10, 12][pick(0, 3)], R = pick(37, 41);
  let g = `<rect width="100" height="100" fill="${bg}"/>`;
  for (const [x, y] of [[0, 0], [100, 0], [0, 100], [100, 100]]) g += `<g transform="translate(${x - 50} ${y - 50})"><circle cx="50" cy="50" r="17" fill="${ac}"/><circle cx="50" cy="50" r="13" fill="${bg}"/>${ring(8, () => petal(3, 11, 3, fg))}</g>`;
  g += `<circle cx="50" cy="50" r="${R + 4}" fill="none" stroke="${fg}" stroke-width="1.4"/>` + ring(n * 2, () => dot(R + .8, 1.15, fg));
  g += `<circle cx="50" cy="50" r="${R - 2.5}" fill="${ac}"/>` + ring(n, () => petal(12, R - 5, pick(0, 1) ? 260 / n / 3 : 200 / n / 3, bg)) + ring(n, () => petal(17, R - 9, 130 / n / 3, fg));
  g += ring(n, () => dot(R - 6, 1.3, fg), .5) + `<circle cx="50" cy="50" r="13.5" fill="${bg}" stroke="${fg}" stroke-width="1.2"/>` + ring(m, () => petal(2, 11.5, 60 / m, fg)) + `<circle cx="50" cy="50" r="3" fill="${ac}"/>`;
  return `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">${g}</svg>`;
}
