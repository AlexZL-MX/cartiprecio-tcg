// Formatos compactos para la version que se distribuye (historial y huellas de las ilustraciones).
const D0 = Date.UTC(2020, 0, 1), DAY = 864e5;
const toDay = s => Math.round((Date.parse(s + 'T00:00Z') - D0) / DAY), fromDay = n => new Date(D0 + n * DAY).toISOString().slice(0, 10);

// Historial de una version: diferencias de dia y de centavos, en enteros de longitud variable.
export function packHist(points) {
  const out = []; let d = 0, c = 0;
  const put = n => { while (n > 127) { out.push(n % 128 + 128); n = Math.floor(n / 128); } out.push(n); };
  for (const p of points) {
    const day = toDay(p.day), cents = Math.round(p.market * 100), k = cents - c;
    put(day - d); put(k < 0 ? -k * 2 - 1 : k * 2); d = day; c = cents;
  }
  return Uint8Array.from(out);
}
export function unpackHist(b) {
  const out = []; let i = 0, d = 0, c = 0;
  const get = () => { let n = 0, m = 1; for (;;) { const x = b[i++]; n += (x & 127) * m; if (x < 128) return n; m *= 128; } };
  while (i < b.length) { d += get(); const k = get(); c += k % 2 ? -(k + 1) / 2 : k / 2; out.push({ day: fromDay(d), market: c / 100 }); }
  return out;
}

// Huella RGB de 24x34: luz completa a 6 bits y color a la mitad de resolucion. Ocupa la mitad y pesa mucho menos comprimida.
const W = 24, H = 34, N = W * H, Q = N / 4;
export const LOOK_SIZE = N + 2 * Q;
export function packLook(v) {
  const o = new Uint8Array(LOOK_SIZE), cb = new Float32Array(Q), cr = new Float32Array(Q);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, r = v[i * 3], g = v[i * 3 + 1], b = v[i * 3 + 2], k = (y >> 1) * (W / 2) + (x >> 1), l = .299 * r + .587 * g + .114 * b;
    o[i] = Math.min(63, Math.round(l / 4)); cb[k] += (b - l) * .564 / 4; cr[k] += (r - l) * .713 / 4;
  }
  for (let k = 0; k < Q; k++) { o[N + k] = Math.min(63, Math.round((cb[k] + 128) / 4)); o[N + Q + k] = Math.min(63, Math.round((cr[k] + 128) / 4)); }
  return o;
}
export function unpackLook(o) {
  const v = new Uint8Array(N * 3), cut = n => n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, k = (y >> 1) * (W / 2) + (x >> 1), l = o[i] * 4, cb = o[N + k] * 4 - 128, cr = o[N + Q + k] * 4 - 128;
    v[i * 3] = cut(l + 1.403 * cr); v[i * 3 + 1] = cut(l - .344 * cb - .714 * cr); v[i * 3 + 2] = cut(l + 1.773 * cb);
  }
  return v;
}
