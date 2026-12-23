// Camara y lectura de texto. La foto se queda en el dispositivo: a la PC solo viaja una miniatura para compararla, y no se guarda.
let stream, workerP;

export async function startCamera(video) {
  stopCamera();
  stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
  video.srcObject = stream; await video.play();
  const t = stream.getVideoTracks()[0]; if (t.getCapabilities?.().focusMode?.includes('continuous')) t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
}
export function stopCamera() { stream?.getTracks().forEach(t => t.stop()); stream = null; }

function worker() {
  return workerP ??= import('/vendor/tesseract/tesseract.esm.min.js').then(m => (m.createWorker || m.default.createWorker)('eng', 1, {
    workerPath: '/vendor/tesseract/worker.min.js', corePath: '/vendor/core', langPath: '/vendor/lang', workerBlobURL: false,
  })).catch(e => { workerP = null; throw e; });
}

export const warmUp = () => { worker().catch(() => {}); };

/** Toma la imagen: `full` con detalle para leer el numero y `blob` en miniatura para reconocer el dibujo. */
export function snap(src, guided) {
  let w = src.videoWidth || src.width, h = src.videoHeight || src.height, x = 0, y = 0;
  if (guided) { // recuadro que ve la persona mas 1/6 de margen por lado
    const bw = Math.min(w, h * 3 / 4) * .72, bh = bw * 88 / 63; x = (w - bw) / 2 - bw / 6; y = (h - bh) / 2 - bh / 6; w = bw * 4 / 3; h = bh * 4 / 3;
  }
  const full = document.createElement('canvas'), k = Math.min(1, 1600 / Math.max(w, h)); full.width = Math.round(w * k); full.height = Math.round(h * k);
  full.getContext('2d').drawImage(src, x, y, w, h, 0, 0, full.width, full.height);
  const mini = document.createElement('canvas'); mini.width = guided ? 160 : 240; mini.height = Math.round(mini.width * h / w);
  const g = mini.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(full, 0, 0, mini.width, mini.height);
  const bin = atob(mini.toDataURL('image/jpeg', .85).split(',')[1]);
  return { full, blob: new Blob([Uint8Array.from(bin, c => c.charCodeAt(0))], { type: 'image/jpeg' }) };
}

const squash = t => t.toUpperCase().replace(/[^A-Z0-9/]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
let memo = { key: '', id: 0 };
/** Varias cartas comparten dibujo: lee solo el numero para elegir la correcta y deja las demas como alternativas. */
export async function sameArt(cards, shot, game, shown) {
  const top = cards[0], base = n => n.replace(/ \(.*| - .*/g, '').toLowerCase();
  const twins = cards.filter(c => c.look >= top.look - .07 && (base(c.name) === base(top.name) || c.look >= top.look - .03));
  // Mismo dibujo y mismo parecido: primero la version normal, no la sellada o de premio.
  const plain = c => c.look - (/[([]/.test(c.name) ? .02 : 0); twins.sort((a, b) => plain(b) - plain(a));
  if (twins.length > 1 && new Set(twins.map(c => c.number)).size > 1) {
    const key = twins.map(c => c.id).sort().join();
    if (memo.key !== key || !memo.id) {
      const [x, y, w, h] = top.box, W = shot.full.width, H = shot.full.height, card = document.createElement('canvas');
      card.width = Math.round(w * W); card.height = Math.round(h * H); const cg = card.getContext('2d'); cg.translate(card.width / 2, card.height / 2); cg.rotate(-(top.turn || 0)); cg.drawImage(shot.full, -(x + w / 2) * W, -(y + h / 2) * H);
      const wk = await worker(); let text = '';
      for (const p of game.startsWith('onepiece') ? [[.88, .985, 1100, .55, 1]] : [[.915, .99, 1300, 0, .45], [.915, .99, 1300, .55, 1]]) {
        await wk.setParameters({ tessedit_pageseg_mode: '11' }); text += ' ' + squash((await wk.recognize(strip(card, ...p))).data.text);
      }
      const fit = c => { const n = squash(c.number || ''), a = n.split('/')[0].replace(/^0+/, ''); return !n ? 0 : text.includes(n) ? 3 : n.includes('/') && a.length > 1 && text.includes(a + '/') ? 1 : 0; };
      const s = twins.map(fit), m = Math.max(...s); memo = { key, id: m && s.filter(v => v === m).length === 1 ? twins[s.indexOf(m)].id : m ? twins.find((c, i) => s[i] === m).id : 0 };
    }
    const i = twins.findIndex(c => c.id === memo.id); if (i > 0) twins.unshift(...twins.splice(i, 1));
  }
  return twins;
}

// Recorta, amplia, pasa a gris y estira el contraste.
function strip(src, y0, y1, width, x0 = 0, x1 = 1) {
  const c = document.createElement('canvas'), sx = src.width * x0, sw = src.width * (x1 - x0), sy = src.height * y0, sh = src.height * (y1 - y0);
  c.width = width; c.height = Math.round(width * sh / sw);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data, hist = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) { const v = (p[i] * 77 + p[i + 1] * 150 + p[i + 2] * 29) >> 8; p[i] = v; hist[v]++; }
  let lo = 0, hi = 255, n = p.length / 4 * .02;
  for (let s = 0; s < n; lo++) s += hist[lo];
  for (let s = 0; s < n; hi--) s += hist[hi];
  const k = 255 / Math.max(30, hi - lo);
  for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = Math.max(0, Math.min(255, (p[i] - lo) * k));
  g.putImageData(d, 0, 0);
  return c;
}

// Miniatura de 20x28 en color, con brillo y contraste normalizados.
const TW = 20, TH = 28;
function tiny(src, x, y, w, h) {
  const c = document.createElement('canvas'); c.width = TW; c.height = TH;
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, x, y, w, h, 0, 0, TW, TH);
  const d = g.getImageData(0, 0, TW, TH).data, v = new Float32Array(TW * TH * 3);
  for (let k = 0; k < 3; k++) {
    let m = 0, s = 0; const n = TW * TH;
    for (let i = 0; i < n; i++) m += d[i * 4 + k]; m /= n;
    for (let i = 0; i < n; i++) s += (d[i * 4 + k] - m) ** 2; s = Math.sqrt(s) || 1;
    for (let i = 0; i < n; i++) v[i * 3 + k] = (d[i * 4 + k] - m) / s;
  }
  return v;
}
// Ordena las candidatas por parecido con la foto, probando pequenos desajustes de encuadre.
export async function rankByLook(view, cards) {
  let base = view; if (view.width > 240) { base = document.createElement('canvas'); base.width = 240; base.height = Math.round(240 * view.height / view.width); const g = base.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(view, 0, 0, base.width, base.height); }
  const W = base.width, H = base.height, shots = [];
  for (const z of [1, .95, .9, .84]) for (const dx of [-.03, 0, .03]) for (const dy of [-.03, 0, .03]) {
    const w = W * z, h = H * z, x = (W - w) / 2 + dx * W, y = (H - h) / 2 + dy * H;
    if (x >= -1 && y >= -1 && x + w <= W + 1 && y + h <= H + 1) shots.push(tiny(base, x, y, w, h));
  }
  const it = cards[Symbol.iterator]();
  await Promise.all(Array.from({ length: 8 }, async () => { for (const c of it) {
    c.look = 0;
    try {
      const r = await fetch('/thumb/' + c.id); if (!r.ok) continue;
      const b = await createImageBitmap(await r.blob()), t = tiny(b, 0, 0, b.width, b.height);
      for (const s of shots) { let d = 0; for (let i = 0; i < t.length; i++) d += t[i] * s[i]; c.look = Math.max(c.look, d / 3); }
    } catch { /* sin imagen: se queda con la puntuacion del texto */ }
  } }));
  for (const c of cards) c.total = c.score + 5 * c.look;
  cards.sort((a, b) => b.total - a.total);
  const top = cards[0]?.total ?? 0;
  return cards.filter(c => c.total > top - 1.6).slice(0, 12);
}

export async function readCard(src, useGuide, view, say, game = '', quick = false) {
  let w = src.videoWidth || src.width, h = src.videoHeight || src.height, x = 0, y = 0;
  if (!w) throw new Error('sin imagen');
  if (useGuide) { // mismo recuadro que ve la persona: video 3:4 con object-fit: cover
    const bw = Math.min(w, h * 3 / 4), cw = bw * .72, ch = cw * 88 / 63;
    x = (w - cw) / 2; y = (h - ch) / 2; w = cw; h = ch;
  }
  view.width = Math.min(1400, Math.max(900, w)); view.height = Math.round(view.width * h / w);
  view.getContext('2d').drawImage(src, x, y, w, h, 0, 0, view.width, view.height); view.hidden = false;
  say('Preparando el lector…');
  const wk = await worker(), out = [];
  // Los numeros de Pokemon son diminutos y estan en una esquina: esas zonas se amplian mas.
  const low = game.startsWith('pokemon') ? [.92, .985, 1500, 0, .42] : [.86, 1, 1700, 0, .5], right = game.startsWith('pokemon') ? [.92, .985, 1500, .58, 1] : [.86, 1, 1700, .5, 1];
  const parts = [[0, .16, 1400], [.86, 1, 1900], low, right, [0, 1, 1300]];
  if (quick) parts.splice(1, 4, low); // camara en vivo: nombre y numero
  for (const [i, p] of parts.entries()) {
    say(`Leyendo la carta… ${i + 1} de ${parts.length}`);
    await wk.setParameters({ tessedit_pageseg_mode: '11' });
    out.push((await wk.recognize(strip(view, ...p))).data.text);
  }
  return out.join('\n\f\n');
}
