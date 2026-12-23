// Reconoce una carta por su ilustracion comparando huellas pequenas de color.
import { LOOK_SIZE, unpackLook } from './compacto.mjs';

export const FW = 24, FH = 34;      // huella guardada
const CW = 8, CH = 11, CD = CW * CH * 3;    // comparacion rapida
const DW = 16, DH = 22, DD = DW * DH * 3;   // comparacion fina

// Promedia por zonas un recorte de una imagen RGB (admite recortes que se salen: repite el borde).
export function shrink(im, x, y, w, h, tw, th) {
  const out = new Uint8Array(tw * th * 3), { data, width: W, height: H } = im;
  for (let j = 0; j < th; j++) {
    const y0 = y + h * j / th, y1 = y + h * (j + 1) / th, sy = Math.max(1, Math.min(4, Math.round(y1 - y0)));
    for (let i = 0; i < tw; i++) {
      const x0 = x + w * i / tw, x1 = x + w * (i + 1) / tw, sx = Math.max(1, Math.min(4, Math.round(x1 - x0)));
      let r = 0, g = 0, b = 0;
      for (let a = 0; a < sy; a++) for (let c = 0; c < sx; c++) {
        const py = Math.max(0, Math.min(H - 1, Math.floor(y0 + (y1 - y0) * (a + .5) / sy))), px = Math.max(0, Math.min(W - 1, Math.floor(x0 + (x1 - x0) * (c + .5) / sx)));
        const k = (py * W + px) * 3; r += data[k]; g += data[k + 1]; b += data[k + 2];
      }
      const n = sx * sy, o = (j * tw + i) * 3; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
  }
  return out;
}

// Quita brillo y tinte de la luz (media y contraste por canal). Recorta extremos para que un reflejo pese poco.
function norm(v, out, at) {
  const n = v.length / 3; let sum = 0;
  for (let c = 0; c < 3; c++) {
    let m = 0, s = 0;
    for (let i = c; i < v.length; i += 3) m += v[i]; m /= n;
    for (let i = c; i < v.length; i += 3) s += (v[i] - m) ** 2; s = Math.sqrt(s / n) || 1;
    for (let i = c; i < v.length; i += 3) { const z = Math.max(-2.2, Math.min(2.2, (v[i] - m) / s)); out[at + i] = Math.round(z * 50); sum += z * z * 2500; }
  }
  return 1 / Math.sqrt(sum || 1);
}

// Trazos del dibujo: luminosidad menos su promedio alrededor. Distingue cartas con el mismo marco y resiste sombras y reflejos.
const LD = FW * FH;
function lines(v, out, at) {
  const L = new Float32Array(LD); for (let i = 0; i < LD; i++) L[i] = v[i * 3] * .3 + v[i * 3 + 1] * .59 + v[i * 3 + 2] * .11;
  const T = new Float32Array(LD); let s = 0;
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    let a = 0, n = 0; for (let j = Math.max(0, y - 2); j <= Math.min(FH - 1, y + 2); j++) for (let i = Math.max(0, x - 2); i <= Math.min(FW - 1, x + 2); i++) { a += L[j * FW + i]; n++; }
    const t = L[y * FW + x] - a / n; T[y * FW + x] = t; s += t * t;
  }
  const k = Math.sqrt(s / LD) || 1; let sum = 0;
  for (let i = 0; i < LD; i++) { const z = Math.round(Math.max(-2.5, Math.min(2.5, T[i] / k)) * 50); out[at + i] = z; sum += z * z; }
  return 1 / Math.sqrt(sum || 1);
}

let source = () => null;
/** f(cat) devuelve [{card_id, v}] o null si aun no hay huellas. */
export const useLooks = f => { source = f; packs.clear(); };
const packs = new Map();
let opened = 0;
function pack(cat) {
  if (Date.now() - opened > 36e5) { packs.clear(); opened = Date.now(); } // toma las cartas nuevas del dia
  if (packs.has(cat)) return packs.get(cat);
  const rows = source(cat); if (!rows) return null;
  const n = rows.length, p = { n, ids: new Int32Array(n), c: new Int8Array(n * CD), cs: new Float32Array(n), d: new Int8Array(n * DD), ds: new Float32Array(n), l: new Int8Array(n * LD), ls: new Float32Array(n) };
  rows.forEach((r, i) => {
    if (r.v.length === LOOK_SIZE) r.v = unpackLook(r.v);
    const im = { data: r.v, width: FW, height: FH };
    p.ids[i] = r.card_id; p.cs[i] = norm(shrink(im, 0, 0, FW, FH, CW, CH), p.c, i * CD); p.ds[i] = norm(shrink(im, 0, 0, FW, FH, DW, DH), p.d, i * DD); p.ls[i] = lines(r.v, p.l, i * LD);
  });
  packs.set(cat, p); return p;
}

/** Deja listas las ilustraciones para que la primera busqueda no espere. */
export const warm = cats => { for (const c of cats) pack(c); };

const RATIO = 88 / 63, LW = .4;
// Recuadros donde puede estar la carta. Con guia: cerca del centro. Foto libre: por toda la imagen.
function windows(W, H, guided) {
  const out = [];
  if (guided) { // la imagen trae el recuadro de la guia con 1/6 de margen por lado
    for (const s of [.62, .68, .74, .8, .87]) for (const dx of [-.05, 0, .05]) for (const dy of [-.05, 0, .05]) {
      const w = W * s, h = w * RATIO; out.push([(W - w) / 2 + dx * W, (H - h) / 2 + dy * H, w, h]);
    }
    return out;
  }
  const full = Math.min(W, H / RATIO); // el ajuste fino corrige el resto
  for (const s of [1, .9, .8, .7, .6, .5, .42]) {
    const w = full * s, h = w * RATIO, st = w * .13, nx = Math.max(0, Math.ceil((W - w) / st)), ny = Math.max(0, Math.ceil((H - h) / st));
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) out.push([nx ? (W - w) * i / nx : 0, ny ? (H - h) * j / ny : 0, w, h]);
  }
  return out;
}

// Busca la carta sobre la mesa: lo que no se parece al color de las orillas. Devuelve centro, medidas y giro.
function findCard(im) {
  const { data: d, width: W, height: H } = im, S = 2, w = W / S | 0, h = H / S | 0, at = (x, y) => (y * S * W + x * S) * 3, refs = [], ring = [];
  const m = Math.max(2, w * .03 | 0);
  for (let k = 0; k < 8; k++) for (const [x0, x1, y0, y1] of [[w * k / 8, w * (k + 1) / 8, 0, m], [w * k / 8, w * (k + 1) / 8, h - m, h], [0, m, h * k / 8, h * (k + 1) / 8], [w - m, w, h * k / 8, h * (k + 1) / 8]]) {
    const c = [0, 0, 0]; let n = 0;
    for (let y = y0 | 0; y < (y1 | 0); y++) for (let x = x0 | 0; x < (x1 | 0); x++) { const o = at(x, y); c[0] += d[o]; c[1] += d[o + 1]; c[2] += d[o + 2]; n++; ring.push(o); }
    if (n) refs.push(c.map(v => v / n));
  }
  const far = o => { let b = 1e9; for (const r of refs) { const t = (d[o] - r[0]) ** 2 + (d[o + 1] - r[1]) ** 2 + (d[o + 2] - r[2]) ** 2; if (t < b) b = t; } return Math.sqrt(b); };
  const rd = ring.map(far).sort((a, b) => a - b), cut = Math.max(22, rd[rd.length * .95 | 0] * 1.5), mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = far(at(x, y)) > cut ? 1 : 0;
  let best = []; const st = [];
  for (let i = 0; i < mask.length; i++) if (mask[i] === 1) {
    const part = []; st.push(i); mask[i] = 2;
    while (st.length) { const q = st.pop(), x = q % w; part.push(q); for (const v of [x && q - 1, x < w - 1 && q + 1, q - w, q + w]) if (v && v > 0 && v < mask.length && mask[v] === 1) { mask[v] = 2; st.push(v); } }
    if (part.length > best.length) best = part;
  }
  if (best.length < w * h * .06) return null;
  let out = null; const few = best.filter((_, i) => i % Math.ceil(best.length / 3000) === 0);
  for (let g = -24; g <= 24; g++) {
    const c = Math.cos(g * Math.PI / 180), s = Math.sin(g * Math.PI / 180), X = [], Y = [];
    for (const q of few) { const x = q % w, y = q / w | 0; X.push(x * c + y * s); Y.push(y * c - x * s); }
    X.sort((a, b) => a - b); Y.sort((a, b) => a - b); const lo = few.length * .006 | 0, hi = few.length - 1 - lo, a = X[hi] - X[lo], b = Y[hi] - Y[lo];
    if (!out || a * b < out.area) { const u = (X[hi] + X[lo]) / 2, v = (Y[hi] + Y[lo]) / 2; out = { area: a * b, w: a * S, h: b * S, cx: (u * c - v * s) * S, cy: (u * s + v * c) * S, c, s }; }
  }
  const r = out.w / out.h; return r > .58 && r < .88 ? out : null;
}
function upright(im, f) { // recorte derecho con 1/6 de margen, igual que la guia de la camara
  const W = 160, H = 224, k = f.w * 4 / 3 / W, q = f.h * 4 / 3 / H, data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = (x + .5 - W / 2) * k, b = (y + .5 - H / 2) * q, X = Math.max(0, Math.min(im.width - 1, Math.round(f.cx + a * f.c - b * f.s))), Y = Math.max(0, Math.min(im.height - 1, Math.round(f.cy + a * f.s + b * f.c)));
    const o = (y * W + x) * 3, i = (Y * im.width + X) * 3; data[o] = im.data[i]; data[o + 1] = im.data[i + 1]; data[o + 2] = im.data[i + 2];
  }
  return { data, width: W, height: H };
}
export function search(im, cats, guided, keep = 24) {
  if (guided) return scan(im, cats, true, keep);
  const f = findCard(im); let near = [];
  if (f) {
    near = scan(upright(im, f), cats, true, keep).map(r => { // recuadro y giro en la foto original
      const [x, y, w, h] = r.box, a = (x + w / 2 - .5) * f.w * 4 / 3, b = (y + h / 2 - .5) * f.h * 4 / 3, w2 = w * f.w * 4 / 3, h2 = h * f.h * 4 / 3;
      return { ...r, turn: Math.atan2(f.s, f.c), box: [(f.cx + a * f.c - b * f.s - w2 / 2) / im.width, (f.cy + a * f.s + b * f.c - h2 / 2) / im.height, w2 / im.width, h2 / im.height] };
    });
    if (near[0]?.look >= .7) return near;
  }
  const wide = scan(im, cats, false, keep); return (wide[0]?.look ?? 0) > (near[0]?.look ?? 0) ? wide : near;
}

/** im: {data RGB, width, height}. Devuelve [{id, look}] de mayor a menor parecido (1 = identica). */
function scan(im, cats, guided, keep) {
  const wins = windows(im.width, im.height, guided), q = new Int8Array(CD), found = [];
  const qs = wins.map(w => { const v = new Int8Array(CD); return { v, s: norm(shrink(im, ...w, CW, CH), v, 0), w }; });
  for (const cat of cats) {
    const p = pack(cat); if (!p?.n) continue;
    // 1) todas las cartas contra todos los recuadros, con huella minima
    const best = new Float32Array(p.n).fill(-1), where = new Uint16Array(p.n), C = p.c;
    for (let k = 0; k < qs.length; k++) {
      const { v, s } = qs[k];
      for (let i = 0, o = 0; i < p.n; i++, o += CD) {
        let t = 0; for (let a = 0; a < CD; a += 4) t += v[a] * C[o + a] + v[a + 1] * C[o + a + 1] + v[a + 2] * C[o + a + 2] + v[a + 3] * C[o + a + 3];
        t *= s * p.cs[i]; if (t > best[i]) { best[i] = t; where[i] = k; }
      }
    }
    // 2) las mejores, con mas detalle y ajustando el recuadro
    const top = Array.from({ length: p.n }, (_, i) => i).sort((a, b) => best[b] - best[a]).slice(0, 300), memo = new Map();
    const fine = (x, y, w, h) => {
      const key = [x, y, w, h].map(n => n.toFixed(1)).join(); let f = memo.get(key);
      if (!f) { const v = new Int8Array(DD); f = { v, s: norm(shrink(im, x, y, w, h, DW, DH), v, 0) }; memo.set(key, f); } return f;
    };
    const dot = (f, i) => { let t = 0; const o = i * DD, D = p.d, v = f.v; for (let a = 0; a < DD; a++) t += v[a] * D[o + a]; return t * f.s * p.ds[i]; };
    for (const i of top) {
      let [x, y, w, h] = qs[where[i]].w, b = dot(fine(x, y, w, h), i);
      for (const st of [.04, .02]) for (let turn = 0, moved = true; moved && turn < 4; turn++) {
        moved = false;
        for (const [dx, dy, dw, dh] of [[st, 0, 0, 0], [-st, 0, 0, 0], [0, st, 0, 0], [0, -st, 0, 0], [-st / 2, -st / 2, st, st], [st / 2, st / 2, -st, -st], [0, -st / 2, 0, st], [0, st / 2, 0, -st]]) {
          const X = x + dx * w, Y = y + dy * h, W = w * (1 + dw), H = h * (1 + dh), t = dot(fine(X, Y, W, H), i);
          if (t > b) { b = t; x = X; y = Y; w = W; h = H; moved = true; }
        }
      }
      // 3) trazos del dibujo, con pequenos ajustes del recuadro
      let ln = -1;
      for (const dx of [-.015, 0, .015]) for (const dy of [-.012, 0, .012]) {
        const X = x + dx * w, Y = y + dy * h, key = 'l' + [X, Y, w, h].map(n => n.toFixed(1)).join(); let f = memo.get(key);
        if (!f) { const v = new Int8Array(LD); f = { v, s: lines(shrink(im, X, Y, w, h, FW, FH), v, 0) }; memo.set(key, f); }
        let t = 0; const o = i * LD; for (let a = 0; a < LD; a++) t += f.v[a] * p.l[o + a]; ln = Math.max(ln, t * f.s * p.ls[i]);
      }
      found.push({ id: p.ids[i], cat, look: b * (1 - LW) + ln * LW, color: b, ln, box: [x / im.width, y / im.height, w / im.width, h / im.height] });
    }
  }
  return found.sort((a, b) => b.look - a.look).slice(0, keep);
}
