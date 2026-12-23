import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { join, extname, normalize, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { networkInterfaces } from 'node:os';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { openDb, openLocal, normNum, ROOT, DATA, LOCAL, VERSION } from './db.mjs';
import { openCatalog, Bad } from './catalogo.mjs';

const db = LOCAL ? openLocal() : openDb();
const PORT = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7) || process.env.PORT || 4300);
const HOST = process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1';
// Solo para pruebas en casa: aun no hay envio real, asi que el codigo se muestra, pero unicamente a quien abre la app en esta PC. Nunca usar en internet.
const DEMO = process.argv.includes('--demo'), phoneCodes = new Map();
const isLocal = req => /^(::ffff:)?127\.0\.0\.1$/.test(req.socket.remoteAddress) && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
const sha = s => createHash('sha256').update(s).digest('hex');

// Lo comun con el telefono vive en catalogo.mjs
const { GAMES, listSets, listCards, cardDetail, matchScan, lookScan, getRates, kinds, collection, keep, backup, restore } = openCatalog({ db, LOCAL, lookIn: (...a) => lookIn(...a),
  getJson: url => fetch(url, { headers: { 'User-Agent': 'CardScannerDev/0.1' }, signal: AbortSignal.timeout(8000) }).then(r => r.json()) });

// ---------- China ----------
// Lista oficial, sin precios. La fuente prohibe republicar sus imagenes: solo se enlazan.
// Precio e imagen de la version en ingles, solo si la carta es claramente la misma: numero sin variante,
// de esa misma expansion, unico en ella y fuera de promos y productos limitados.
const CN = `SELECT k.id, k.set_id, k.set_name, k.set_cn, k.name, k.number, k.img official, k.special, k.name_cn, k.rarity, k.day, k.code, CASE WHEN k.special=0 AND k.number=k.num AND replace(k.set_name,'-','') LIKE '%' || substr(k.num,1,4) || '%' AND (SELECT count(*) FROM cn d WHERE d.game=k.game AND d.set_id=k.set_id AND d.number=k.number)=1
  THEN (SELECT c.id FROM cards c WHERE c.cat=68 AND c.num=k.num AND c.kind='' AND (c.name NOT LIKE '%(%' OR c.name LIKE '%(' || substr(k.num,-3) || ')') ORDER BY c.price IS NULL, c.price LIMIT 1) END same FROM cn k WHERE k.game=?`;
const sameCard = db.prepare('SELECT id, img, price, cat FROM cards WHERE id=?');
const withRef = c => { if (c.code) return { ...c, official: '', img: '/cnimg/' + c.id, ref: null }; const e = c.same && sameCard.get(c.same); return { ...c, img: e?.img || '', ref: e?.price ?? null }; };
function chinaCards(q) {
  const g = q.get('game');
  if (q.get('id')) { const c = db.prepare(CN + ' AND k.id=?').get(g, Number(q.get('id')) | 0); if (!c) throw new Bad('No encontramos esa carta', 404); return withRef(c); }
  const text = (q.get('q') || '').trim().slice(0, 60), set = q.get('set');
  if (!text && set == null) {
    if (g === 'pokemon') return db.prepare("SELECT set_id id, set_name name, set_cn cn, day, era, main, code, count(*) n FROM cn WHERE game='pokemon' GROUP BY set_id ORDER BY day DESC, set_id DESC").all();
    const cover = db.prepare("SELECT c.img FROM cards c INDEXED BY cards_set WHERE c.set_id=(SELECT id FROM sets WHERE cat=68 AND name=? LIMIT 1) AND c.kind='' AND c.img<>'' AND c.name NOT LIKE '%(%' ORDER BY c.price DESC LIMIT 3");
    return db.prepare('SELECT set_id id, set_name name, set_cn cn, special, count(*) n FROM cn WHERE game=? GROUP BY set_id ORDER BY special DESC, set_id').all(g).map(r => ({ ...r, imgs: cover.all(r.name).map(x => x.img) }));
  }
  const page = Math.max(0, Math.min(500, Number(q.get('page')) | 0)), like = '%' + text.replace(/[%_]/g, ' ') + '%';
  const cond = text ? '(k.name LIKE ? OR k.number LIKE ? OR k.name_cn LIKE ?)' : 'k.set_id=?', args = text ? [like, like, like] : [Number(set) | 0];
  return { total: db.prepare(`SELECT count(*) n FROM cn k WHERE k.game=? AND ${cond}`).get(g, ...args).n, cards: db.prepare(`${CN} AND ${cond} ORDER BY k.day DESC, k.set_id, k.number, k.id LIMIT 60 OFFSET ?`).all(g, ...args, page * 60).map(withRef) };
}
// Pokemon China: TCGdex
const cache = new Map();
async function dex(path) {
  const hit = cache.get(path);
  if (hit && hit.at > Date.now() - 864e5) return hit.v;
  const r = await fetch(`https://api.tcgdex.net/v2/zh-cn/${path}`, { headers: { 'User-Agent': 'CardScannerDev/0.1' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!r?.ok) throw new Bad('El catálogo de China no responde. Inténtalo más tarde.', 502);
  const v = await r.json();
  if (cache.size > 300) cache.clear();
  cache.set(path, { v, at: Date.now() });
  return v;
}

// ---------- Reconocer por la ilustracion ----------
// Llega una miniatura del recuadro, se compara en memoria y se descarta: no se guarda.
const threads = new Map(); let askId = 0;
function lookIn(cat, jpg, guided) {
  let t = threads.get(cat);
  if (!t) {
    t = { w: new Worker(new URL('./look-worker.mjs', import.meta.url)), wait: new Map() }; t.w.unref();
    const fail = () => { threads.delete(cat); for (const f of t.wait.values()) f(null); t.wait.clear(); };
    t.w.on('message', m => { t.wait.get(m.id)?.(m.found); t.wait.delete(m.id); }).on('error', e => { console.error(e); fail(); }).on('exit', fail);
    threads.set(cat, t);
  }
  if (t.wait.size > 6) throw new Bad('El escáner está ocupado. Inténtalo otra vez.', 503);
  return new Promise(ok => { t.wait.set(++askId, ok); t.w.postMessage({ id: askId, jpg, cat, guided }); });
}
// ---------- Cuentas ----------
const hits = new Map();
function limit(key, max, ms) {
  const now = Date.now(), a = (hits.get(key) || []).filter(t => t > now - ms);
  if (a.length >= max) throw new Bad('Demasiados intentos. Espera unos minutos.', 429);
  a.push(now); hits.set(key, a);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.at(-1) < now - 36e5) hits.delete(k);
}
const cookieOf = req => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
const publicUser = u => ({ id: u.id, name: u.display || u.username || u.email || u.phone, display: u.display || '', contact: u.email || u.phone || '',
  avatar: null, banner: null, ...Object.fromEntries(db.prepare('SELECT kind, at FROM images WHERE user_id=?').all(u.id).map(r => [r.kind, r.at])) });
function userOf(req) {
  if (LOCAL) return db.prepare('SELECT * FROM users WHERE id=1').get();
  const t = cookieOf(req);
  return t && db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(sha(t), Date.now());
}
function startSession(res, id) {
  const t = randomBytes(32).toString('hex'), days = 30;
  db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha(t), id, Date.now() + days * 864e5);
  res.setHeader('Set-Cookie', `sid=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${days * 86400}${process.env.HTTPS ? '; Secure' : ''}`);
}
function contact(v) {
  const s = String(v || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length < 200) return { col: 'email', v: s.toLowerCase() };
  const p = s.replace(/[\s().-]/g, '');
  if (/^\+\d{8,15}$/.test(p)) return { col: 'phone', v: p };
  throw new Bad('Escribe un correo válido o un teléfono con su código de país, por ejemplo +52 55 1234 5678.');
}
// Punto de conexion para un proveedor real de correo y SMS. Mientras no exista, el codigo sale en la consola del servidor.
async function sendCode(to, code) { console.log(`[MODO PRUEBA] Código para ${to.v}: ${code}`); }

const IMAGE_MAX = { avatar: 5e6, banner: 10e6 };
function imageType(b) {
  if (b.length < 16) return null;
  const s = b.toString('latin1', 0, 12);
  return s.startsWith('\xff\xd8\xff') ? 'image/jpeg' : /^GIF8[79]a/.test(s) ? 'image/gif' : /^RIFF[^]{4}WEBP$/.test(s) ? 'image/webp' : null;
}
async function rawBody(req, max) {
  const big = () => new Bad('La imagen pesa demasiado. El máximo es ' + max / 1e6 + ' MB.', 413);
  if (Number(req.headers['content-length']) > max) throw big();
  const a = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw big(); a.push(c); } return Buffer.concat(a);
}

const api = {
  'GET /api/status': () => ({
    synced: db.prepare("SELECT v FROM meta WHERE k='synced_at'").get()?.v ?? null,
    price_day: db.prepare("SELECT v FROM meta WHERE k='price_day'").get()?.v ?? null,
    counts: Object.fromEntries(Object.entries(GAMES).map(([k, g]) => [k, db.prepare(g.es ? 'SELECT count(*) n FROM es WHERE ?=3' : "SELECT count(*) n FROM cards WHERE cat=? AND kind=''").get(g.cat).n])),
  }),
  'GET /api/version': () => ({ v: db.prepare("SELECT v FROM meta WHERE k='synced_at'").get()?.v ?? '', checked }),
  'GET /api/kinds': (q) => kinds(q),
  'GET /api/sets': (q, b, req) => listSets(q, userOf(req)),
  'GET /api/cards': (q) => listCards(q),
  'GET /api/card': (q) => cardDetail(Number(q.get('id')) | 0),
  'GET /api/china': async (q) => {
    const id = q.get('set');
    // Aqui solo la edicion tradicional (SV8a...), que sigue la numeracion japonesa. La simplificada esta en la tabla cn.
    if (!id) return (await dex('sets')).filter(s => /^SV/.test(s.id)).map(s => ({ id: s.id, name: s.name, n: s.cardCount?.total ?? 0 })).reverse();
    if (!/^[\w.-]{1,30}$/.test(id)) throw new Bad('Expansión no válida');
    const ja = db.prepare("SELECT c.id, c.name, c.img, c.price FROM cards c JOIN sets s ON s.id=c.set_id WHERE c.cat=85 AND c.kind='' AND (s.abbr=? OR s.name LIKE ?) AND c.num=? ORDER BY c.price IS NULL, c.price LIMIT 1");
    const d = await dex(`sets/${encodeURIComponent(id)}`);
    return { name: d.name, cards: (d.cards || []).map(c => { const e = ja.get(id, id + ':%', normNum(c.localId)); return { cn: c.name, name: e?.name ?? c.name, number: c.localId, id: e?.id ?? null, img: e?.img ?? null, price: e?.price ?? null }; }) };
  },
  'GET /api/cn': (q) => chinaCards(q),
  'POST /api/scan': (q, b) => matchScan(b.game, b.text || ''),
  'POST /api/look': async (q, b, req) => {
    const img = await rawBody(req, 4e5); if (imageType(img) !== 'image/jpeg') throw new Bad('Imagen no válida');
    return lookScan(q.get('game'), img, q.get('guided') === '1');
  },
  'GET /api/rates': () => getRates(),
  'GET /api/me': (q, b, req) => { const u = userOf(req); return { user: u ? publicUser(u) : null, ...(LOCAL && { local: true, version: VERSION }) }; },
  'POST /api/code/send': async (q, b, req) => {
    const to = contact(b.to); limit(`code:${req.socket.remoteAddress}`, 10, 36e5); limit(`code:${to.v}`, 5, 36e5);
    const code = String(randomInt(0, 1e6)).padStart(6, '0');
    db.prepare('INSERT OR REPLACE INTO codes VALUES(?,?,?,0,?)').run(to.v, sha(`${to.v}:${code}`), Date.now() + 6e5, Date.now());
    await sendCode(to, code);
    if (DEMO && !isLocal(req)) { if (phoneCodes.size > 20) phoneCodes.clear(); phoneCodes.set(to.v, { code, until: Date.now() + 6e5 }); }
    return { ok: true, test: true, ...(DEMO && (isLocal(req) ? { demo: code } : { onPc: true })) };
  },
  // Codigos pedidos desde el telefono: solo los ve la pantalla de esta PC.
  'GET /api/phone-codes': (q, b, req) => {
    if (!DEMO || !isLocal(req)) throw new Bad('No encontrado', 404);
    return [...phoneCodes].filter(([, c]) => c.until > Date.now()).map(([to, c]) => ({ to, code: c.code }));
  },
  'POST /api/code/verify': (q, b, req, res) => {
    const to = contact(b.to), row = db.prepare('SELECT * FROM codes WHERE target=?').get(to.v);
    if (!row || row.expires < Date.now() || row.tries >= 5) throw new Bad('El código caducó. Pide uno nuevo.', 401);
    db.prepare('UPDATE codes SET tries=tries+1 WHERE target=?').run(to.v);
    if (row.hash !== sha(`${to.v}:${String(b.code || '').trim()}`)) throw new Bad('El código no coincide.', 401);
    db.prepare('DELETE FROM codes WHERE target=?').run(to.v); phoneCodes.delete(to.v);
    let u = db.prepare(`SELECT * FROM users WHERE ${to.col}=?`).get(to.v);
    if (!u) { db.prepare(`INSERT INTO users(${to.col}) VALUES(?)`).run(to.v); u = db.prepare(`SELECT * FROM users WHERE ${to.col}=?`).get(to.v); }
    startSession(res, u.id); return { user: publicUser(u) };
  },
  'POST /api/logout': (q, b, req, res) => {
    const t = cookieOf(req); if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(sha(t));
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); return { ok: true };
  },
  'POST /api/profile': (q, b, req) => {
    const u = userOf(req); if (!u) throw new Bad('Inicia sesión para editar tu perfil.', 401);
    const name = String(b.name ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40);
    db.prepare('UPDATE users SET display=? WHERE id=?').run(name || null, u.id);
    return { user: publicUser({ ...u, display: name }) };
  },
  // Las fotos llegan ya recortadas en JPEG (sin ubicacion). Los GIF y WebP animados llegan tal cual para conservar el movimiento.
  'POST /api/image': async (q, b, req) => {
    const u = userOf(req), kind = q.get('kind'); if (!u) throw new Bad('Inicia sesión para cambiar tu imagen.', 401);
    if (!IMAGE_MAX[kind]) throw new Bad('Imagen no válida');
    limit('image:' + u.id, 40, 36e5);
    const img = await rawBody(req, IMAGE_MAX[kind]), mime = imageType(img);
    if (!mime) throw new Bad('Esa imagen no es válida. Prueba con JPG, PNG, WebP o GIF.');
    db.prepare('INSERT OR REPLACE INTO images VALUES(?,?,?,?,?)').run(u.id, kind, Date.now(), mime, img);
    return { user: publicUser(u) };
  },
  'POST /api/image/remove': (q, b, req) => {
    const u = userOf(req); if (!u) throw new Bad('Inicia sesión para cambiar tu imagen.', 401);
    db.prepare('DELETE FROM images WHERE user_id=? AND kind=?').run(u.id, String(b.kind)); return { user: publicUser(u) };
  },
  'GET /api/collection': (q, b, req) => { const u = userOf(req); if (!u) throw new Bad('Inicia sesión para ver tu colección.', 401); return collection(u); },
  'POST /api/collection': (q, b, req) => { const u = userOf(req); if (!u) throw new Bad('Inicia sesión para guardar cartas.', 401); return keep(u, b); },
};

if (LOCAL) {
  for (const k of ['GET /api/china', 'GET /api/cn', 'POST /api/code/send', 'POST /api/code/verify', 'GET /api/phone-codes', 'POST /api/logout', 'POST /api/profile', 'POST /api/image', 'POST /api/image/remove']) delete api[k];
  // Copia de seguridad: un archivo que la persona guarda y puede abrir en otra PC.
  api['GET /api/backup'] = () => backup(); api['POST /api/restore'] = (q, b) => restore(b);
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm', '.gz': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png' };
const VENDOR = [['/vendor/tesseract/', 'node_modules/tesseract.js/dist'], ['/vendor/core/', 'node_modules/tesseract.js-core'], ['/vendor/lang/', 'node_modules/@tesseract.js-data/eng/4.0.0_best_int']];
// Miniaturas del catalogo servidas desde aqui para poder compararlas con la foto. Solo acepta ids del catalogo.
const IMG = join(DATA, 'img'); mkdirSync(IMG, { recursive: true });
async function serveThumb(id, res) {
  const file = join(IMG, id + '.jpg');
  let b = await readFile(file).catch(() => null);
  if (!b) {
    const c = db.prepare('SELECT img, ref FROM cards WHERE id=?').get(Number(id)), url = c?.img;
    const r = url && await fetch(url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!r?.ok) throw new Bad('Sin imagen', 404);
    b = Buffer.from(await r.arrayBuffer()); if (!c.ref) await writeFile(file, b); // la prestada no se guarda
  }
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=604800' }); res.end(b);
}
// Cartas de Pokemon China: se piden una vez a la fuente y se guardan aqui.
const CNIMG = join(DATA, 'cnimg');
async function serveCn(id, res) {
  const file = join(CNIMG, Number(id) + '.png'); let b = await readFile(file).catch(() => null);
  if (!b) {
    const path = db.prepare("SELECT img FROM cn WHERE game='pokemon' AND id=?").get(Number(id))?.img;
    const r = path && await fetch('https://raw.githubusercontent.com/duanxr/PTCG-CHS-Datasets/main/' + path, { headers: { 'User-Agent': 'CardScannerDev/0.1' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!r?.ok) throw new Bad('Sin imagen', 404);
    b = Buffer.from(await r.arrayBuffer()); if (b.toString('latin1', 1, 4) !== 'PNG') throw new Bad('Sin imagen', 404);
    mkdirSync(CNIMG, { recursive: true }); await writeFile(file, b);
  }
  res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=604800' }); res.end(b);
}
async function serveFile(path, res) {
  let base = join(ROOT, 'public'), rel = path === '/' ? 'index.html' : path.slice(1);
  for (const [p, d] of VENDOR) if (path.startsWith(p)) { base = join(ROOT, d); rel = path.slice(p.length); }
  const file = normalize(join(base, rel));
  if (!file.startsWith(base + sep)) throw new Bad('No encontrado', 404);
  const body = await readFile(file).catch(() => { throw new Bad('No encontrado', 404); });
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': path.startsWith('/vendor/') ? 'max-age=604800' : 'no-cache' });
  res.end(body);
}
async function body(req, max = 50000) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new Bad('Formato no válido', 415);
  let s = ''; for await (const c of req) { s += c; if (s.length > max) throw new Bad('Demasiados datos', 413); }
  try { return JSON.parse(s) || {}; } catch { throw new Bad('Formato no válido'); }
}
const server = http.createServer(async (req, res) => {
  if (LOCAL && !isLocal(req)) { res.writeHead(403); return res.end(); } // solo la ventana de esta PC
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https: data: blob:; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; connect-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'");
  try {
    const u = new URL(req.url, 'http://x'), fn = api[`${req.method} ${u.pathname}`];
    if (fn) {
      const out = await fn(u.searchParams, req.method === 'POST' ? u.pathname === '/api/image' || u.pathname === '/api/look' ? (() => { if (!/^image\/(jpeg|gif|webp)$/.test(req.headers['content-type'] || '')) throw new Bad('Formato no válido', 415); })() : await body(req, LOCAL && u.pathname === '/api/restore' ? 2e7 : undefined) : null, req, res);
      res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
      return res.end(JSON.stringify(out));
    }
    if (req.method !== 'GET' || u.pathname.startsWith('/api/')) throw new Bad('No encontrado', 404);
    const thumb = /^\/thumb\/(\d{1,9})$/.exec(u.pathname);
    if (thumb) return await serveThumb(thumb[1], res);
    const cn = /^\/cnimg\/(\d{1,7})$/.exec(u.pathname);
    if (cn) return await serveCn(cn[1], res);
    const own = /^\/(avatar|banner)$/.exec(u.pathname);
    if (own) { // solo las propias
      const me = userOf(req), a = me && db.prepare('SELECT mime, img FROM images WHERE user_id=? AND kind=?').get(me.id, own[1]);
      if (!a) throw new Bad('Sin imagen', 404);
      res.writeHead(200, { 'Content-Type': a.mime, 'Cache-Control': 'private, max-age=86400', Vary: 'Cookie' }); return res.end(a.img);
    }
    await serveFile(decodeURIComponent(u.pathname), res);
  } catch (e) {
    if (!(e instanceof Bad)) console.error(e);
    if (res.headersSent) return res.end();
    res.writeHead(e instanceof Bad ? e.code : 500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: e instanceof Bad ? e.message : 'Algo falló en el servidor.' }));
  }
});
// El puerto fijo conserva los ajustes de la ventana; si esta ocupado se usa otro.
if (LOCAL) server.on('error', e => { if (e.code === 'EADDRINUSE') server.listen(0, '127.0.0.1'); else throw e; }).on('listening', () => console.log(JSON.stringify({ puerto: server.address().port }))).listen(PORT === 4300 ? 43117 : PORT, '127.0.0.1');
else server.listen(PORT, HOST, () => {
  console.log(`Cartiprecio TCG en http://localhost:${PORT}`);
  if (HOST === '0.0.0.0') for (const a of Object.values(networkInterfaces()).flat()) if (a.family === 'IPv4' && !a.internal) console.log(`Desde el celular (misma red wifi): http://${a.address}:${PORT}`);
});

// ---------- Actualizacion diaria ----------
let syncing = false, checked = 0; // checked: ultima vez que la fuente respondio
const CHECK = 15 * 6e4;
async function refresh() {
  if (syncing || process.env.NO_SYNC || process.argv.includes('--no-sync')) return;
  const last = db.prepare("SELECT v FROM meta WHERE k='source_stamp'").get()?.v;
  const r = await fetch('https://tcgcsv.com/last-updated.txt', { headers: { 'User-Agent': 'CardScannerDev/0.1' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!r?.ok) return; checked = Date.now();
  if ((await r.text()).trim() === last) return;
  syncing = true;
  spawn(process.execPath, [join(ROOT, 'sync.mjs')], { stdio: 'inherit' }).on('exit', () => {
    syncing = false; spawn(process.execPath, [join(ROOT, 'huellas.mjs')], { stdio: 'inherit' }); // huella de las cartas nuevas
    spawn(process.execPath, [join(ROOT, 'china.mjs')], { stdio: 'inherit' }); // lista oficial de China, una vez por semana
  });
}
if (LOCAL) { const { fetchState, getNews } = await import('./actualizar.mjs'); const news = () => fetchState().then(s => { if (s) checked = Date.now(); return getNews(s); }).catch(e => console.error('Novedades:', e.message)); setInterval(news, CHECK); setTimeout(news, 5000); }
else { setInterval(refresh, CHECK); setTimeout(refresh, 5000); }
