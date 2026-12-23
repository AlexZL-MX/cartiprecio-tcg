// Actualizaciones de la version oficial: programa, catalogo base y novedades diarias.
// Todo sale de un unico archivo publico, estado.json, y cada descarga se comprueba con su sha256 antes de usarla.
import { DatabaseSync } from 'node:sqlite';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress, constants } from 'node:zlib';
import { join } from 'node:path';
import { DATA, NEWS_SQL, ROOT, VERSION } from './db.mjs';

const CAT = join(DATA, 'catalogo.db'), LOOK = join(DATA, 'huellas.db'), DOWN = join(DATA, 'descargas');
const UA = { 'User-Agent': 'CartiprecioTCG/' + VERSION };
export const channel = () => process.env.CARTI_CANAL || JSON.parse(readFileSync(join(ROOT, 'canal.json'), 'utf8')).url || '';
const okUrl = u => /^https:\/\//.test(u) || /^http:\/\/127\.0\.0\.1:/.test(u) && /^http:\/\/127\.0\.0\.1:/.test(channel()); // lo local es solo para pruebas
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const drop = f => { for (const x of ['', '-wal', '-shm']) rmSync(f + x, { force: true }); };
const metaOf = () => { if (!existsSync(CAT) || !existsSync(LOOK)) return {}; try { const db = new DatabaseSync(CAT, { readOnly: true }); const r = Object.fromEntries(db.prepare('SELECT k, v FROM meta').all().map(x => [x.k, x.v])); db.close(); return r; } catch { return {}; } };

export async function fetchState(ms = 6000) {
  const url = channel(); if (!url) return null;
  try {
    if (!okUrl(url)) return null;
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms), cache: 'no-store' }); if (!r.ok) return null;
    const s = await r.json(), good = f => f && okUrl(f.url) && /^[a-f0-9]{64}$/.test(f.sha256) && f.size > 0;
    return { app: good(s.app) && /^\d+\.\d+\.\d+$/.test(s.app.version) ? s.app : null,
      base: /^[\w-]{5,40}$/.test(s.base?.id) && s.base.files?.map(f => f.as).sort().join() === 'catalogo.db,huellas.db' && s.base.files.every(good) ? s.base : null,
      novedades: good(s.novedades) ? s.novedades : null };
  } catch { return null; }
}
async function download(f, dest, tick = () => {}) {
  mkdirSync(DOWN, { recursive: true });
  const h = createHash('sha256'), stop = new AbortController(); let n = 0, idle;
  const alive = () => { clearTimeout(idle); idle = setTimeout(() => stop.abort(new Error('sin respuesta')), 30000); }; alive();
  try {
    const r = await fetch(f.url, { headers: UA, signal: stop.signal }); if (!r.ok) throw new Error('descarga ' + r.status);
    await pipeline(r.body, new Transform({ transform(c, e, ok) { alive(); n += c.length; if (n > f.size) return ok(new Error('tamaño inesperado')); h.update(c); tick(n); ok(null, c); } }), createWriteStream(dest));
    if (n !== f.size || h.digest('hex') !== f.sha256) throw new Error('la descarga no coincide');
  } catch (e) { rmSync(dest, { force: true }); throw e; } finally { clearTimeout(idle); }
}
const inflate = (from, to) => pipeline(createReadStream(from), createZstdDecompress({ params: { [constants.ZSTD_d_windowLogMax]: 27 } }), createWriteStream(to));

// Cambia las dos partes del catalogo a la vez. Solo se llama antes de abrir la base.
async function install(parts) {
  const t = { 'catalogo.db': CAT, 'huellas.db': LOOK };
  for (const [as] of parts) rmSync(t[as] + '.nuevo', { force: true });
  await Promise.all(parts.map(([as, from]) => inflate(from, t[as] + '.nuevo')));
  for (const as of Object.keys(t)) { const db = new DatabaseSync(t[as] + '.nuevo', { readOnly: true }); db.prepare('SELECT count(*) FROM sqlite_master').get(); db.close(); }
  for (const as of Object.keys(t)) { drop(t[as]); renameSync(t[as] + '.nuevo', t[as]); }
}

// Aplica las novedades sobre la base. Se puede hacer con el programa abierto: es una sola transaccion.
export function applyNews(file) {
  const db = new DatabaseSync(CAT); db.exec('PRAGMA busy_timeout=20000; PRAGMA synchronous=NORMAL');
  const lk = new DatabaseSync(LOOK); lk.exec('PRAGMA busy_timeout=20000');
  try {
    db.prepare('ATTACH ? AS n').run(file);
    const v = k => db.prepare('SELECT v FROM meta WHERE k=?').get(k)?.v, nv = k => db.prepare('SELECT v FROM n.meta WHERE k=?').get(k)?.v;
    if (nv('base') !== v('base')) throw new Error('las novedades son de otra base');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(NEWS_SQL);
      const put = lk.prepare('INSERT OR REPLACE INTO look VALUES(?,?,?)'); lk.exec('BEGIN');
      for (const r of db.prepare('SELECT * FROM n.look').all()) put.run(r.card_id, r.cat, r.v);
      lk.exec('COMMIT'); db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } finally { db.close(); lk.close(); }
}
let busy = false;
export async function getNews(state) {
  const n = state?.novedades, m = metaOf(); if (busy || !n || n.base !== m.base || n.stamp === m.novedades) return false;
  busy = true; const z = join(DOWN, 'novedades.zst'), f = join(DOWN, 'novedades.db');
  try { await download(n, z); await inflate(z, f); applyNews(f); return true; }
  finally { busy = false; rmSync(z, { force: true }); rmSync(f, { force: true }); }
}

/** Antes de abrir: devuelve { setup } si hay que instalar una version nueva del programa. say(texto, avance 0-1 o null) */
export async function prepare(say) {
  const have = existsSync(DOWN) ? readdirSync(DOWN) : []; for (const f of have) if (!/\.txt$/.test(f)) rmSync(join(DOWN, f), { force: true });
  // Primera vez: el instalador puede traer el catalogo incluido
  const seed = join(ROOT, 'datos'), packed = existsSync(join(seed, 'datos.json')) ? JSON.parse(readFileSync(join(seed, 'datos.json'), 'utf8')) : null;
  if (packed && !metaOf().base) { say('Preparando tu catálogo por primera vez', null); await install(packed.base.files.map(f => [f.as, join(seed, f.name)])); }
  if (packed) try { rmSync(seed, { recursive: true, force: true }); } catch { /* se borrara la proxima vez */ }

  say('Buscando novedades', null);
  const s = await fetchState();
  if (s?.app && newer(s.app.version, VERSION)) {
    // Si una actualizacion no llego a instalarse, no se repite en cada apertura: se reintenta al dia siguiente.
    const mark = join(DOWN, 'intento.txt'), last = existsSync(mark) ? readFileSync(mark, 'utf8') : '';
    if (last !== s.app.version || Date.now() - statSync(mark).mtimeMs > 864e5) try {
      const file = join(DOWN, 'Cartiprecio-TCG-' + s.app.version + '.exe');
      await download(s.app, file, n => say('Descargando la versión ' + s.app.version, n / s.app.size));
      writeFileSync(mark, s.app.version); return { setup: file, version: s.app.version };
    } catch (e) { console.error('Programa:', e.message); }
  }
  const m = metaOf();
  if (s?.base && s.base.id !== m.base) try {
    const total = s.base.files.reduce((a, f) => a + f.size, 0), got = [0, 0], first = !m.base;
    await Promise.all(s.base.files.map((f, i) => download(f, join(DOWN, i + '.zst'), n => { got[i] = n; say(first ? 'Descargando el catálogo de cartas' : 'Actualizando el catálogo de cartas', (got[0] + got[1]) / total); })));
    say('Guardando el catálogo', null); await install(s.base.files.map((f, i) => [f.as, join(DOWN, i + '.zst')]));
    for (const i of [0, 1]) rmSync(join(DOWN, i + '.zst'), { force: true });
  } catch (e) { console.error('Catálogo:', e.message); }
  if (s) { say('Poniendo los precios al día', null); await getNews(s).catch(e => console.error('Novedades:', e.message)); }
  if (!metaOf().base) throw new Error('Para la primera vez hace falta internet: hay que descargar el catálogo de cartas. Revisa tu conexión y vuelve a abrir el programa.');
  return {};
}
