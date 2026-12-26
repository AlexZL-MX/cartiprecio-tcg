// Motor de la app de Android. Corre dentro del telefono, en dos hilos:
//   ?r=datos  catalogo, precios y coleccion     ?r=vista  reconocer cartas por su ilustracion
// La base es SQLite guardada en el almacenamiento privado de la app. Las consultas son las mismas de la PC (catalogo.mjs).
import init from './sqlite/index.mjs';
import { openCatalog, Bad } from './catalogo.mjs';
import { NEWS_SQL } from './comun.mjs';
import { search, useLooks, warm } from './look.mjs';

const ROLE = new URL(location).searchParams.get('r');
let S, pool, other, ask = 0; const waiting = new Map();
const say = aviso => postMessage({ aviso });

// ---------- Mensajes ----------
async function answer(port, { id, fn, args }) {
  try { port.postMessage({ id, out: await calls[fn](...args) }); }
  catch (e) { if (!(e instanceof Bad)) console.error(fn, e); port.postMessage({ id, error: e instanceof Bad ? e.message : 'Algo falló en la app. ' + (e?.message || ''), code: e?.code }); }
}
const toOther = (fn, ...args) => new Promise((ok, no) => { waiting.set(++ask, { ok, no }); other.postMessage({ id: ask, fn, args }); });
onmessage = e => {
  if (e.data.port) { // conexion directa entre los dos hilos
    other = e.data.port;
    other.onmessage = m => { const w = waiting.get(m.data.id); if (!m.data.fn && w) { waiting.delete(m.data.id); m.data.error ? w.no(new Bad(m.data.error, m.data.code)) : w.ok(m.data.out); } else answer(other, m.data); };
    return;
  }
  answer(self, e.data);
};

// ---------- SQLite ----------
async function start() {
  if (!globalThis.FileSystemFileHandle?.prototype.createSyncAccessHandle) throw new Bad('VIEJO');
  S ??= await init({ print() {}, printErr() {} });
  for (let i = 0; !pool; i++) try { pool = await S.installOpfsSAHPoolVfs({ name: 'carti-' + ROLE, directory: '/carti-' + ROLE, initialCapacity: 10, preserveOnInitFailure: true, forceReinitIfPreviouslyFailed: true }); }
  catch (e) { if (i > 180) throw e; await new Promise(r => setTimeout(r, 250)); } // al reabrir, el hilo anterior tarda en soltar los archivos. Sin preserveOnInitFailure, SQLite borraria todo, tambien la coleccion
}
/** Misma forma que node:sqlite: prepare().all/get/run y exec. */
class Db {
  constructor(file) { this.raw = new pool.OpfsSAHPoolDb(file); this.st = new Map(); }
  exec(sql) { this.raw.exec(sql); }
  prepare(sql) {
    const use = f => (...a) => {
      let st = this.st.get(sql); if (st) this.st.delete(sql); else st = this.raw.prepare(sql);
      try { if (a.length) st.bind(a.map(x => x === undefined ? null : x)); return f(st); }
      finally { st.reset(true); this.st.set(sql, st); if (this.st.size > 60) { const [k, old] = this.st.entries().next().value; this.st.delete(k); old.finalize(); } }
    };
    return { all: use(st => { const out = []; while (st.step()) out.push(st.get({})); return out; }), get: use(st => st.step() ? st.get({}) : undefined), run: use(st => { st.step(); }) };
  }
  close() { for (const s of this.st.values()) s.finalize(); this.st.clear(); this.raw.close(); }
}
/** Guarda en el telefono una base que llega por partes. Hasta que esta completa no existe con ese nombre. */
async function bring(from, name, full, texto) {
  const r = await fetch(from); if (!r.ok) throw new Error('no se pudo leer ' + from);
  const rd = r.body.getReader(); let n = 0, last = 0;
  await pool.importDb(name, async () => { const { done, value } = await rd.read(); if (done) return undefined; n += value.length; if (texto && Date.now() - last > 120) { last = Date.now(); say({ texto, avance: Math.min(1, n / full) }); } return value; });
}
const fileOf = id => '/' + ROLE + '-' + id + '.db';
const clean = keep => { for (const f of pool.getFileNames()) if (f !== keep && !f.startsWith('/usuario.db')) pool.unlink(f); }; // solo despues de abrir y leer keep: asi SQLite ya uso su -journal para deshacer un cambio a medias

// ---------- Hilo de datos ----------
let db, cat, checked = 0;
const live = { prepare: s => db.prepare(s), exec: s => db.exec(s) }; // el catalogo puede cambiar por uno mas nuevo con la app abierta
const setting = (k, v) => v === undefined ? db.prepare('SELECT v FROM u.ajustes WHERE k=?').get(k)?.v : db.prepare('INSERT OR REPLACE INTO u.ajustes VALUES(?,?)').run(k, v);
function openData(id) {
  db = new Db(fileOf(id));
  db.exec(`ATTACH '/usuario.db' AS u; PRAGMA main.synchronous=NORMAL; PRAGMA u.synchronous=FULL; PRAGMA temp_store=MEMORY; PRAGMA main.cache_size=-32000;
    CREATE TABLE IF NOT EXISTS u.ajustes(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS u.collection(user_id INT, card_id INT, sub TEXT, qty INT, PRIMARY KEY(user_id, card_id, sub)) WITHOUT ROWID`);
  if (!db.prepare('SELECT id FROM cards LIMIT 1').get() || !metaOf('base')) throw new Error('catalogo incompleto');
}
// Solo catalogos completos: si la app se cerro a media escritura tambien queda un .db-journal, que no es un catalogo.
const newest = () => pool.getFileNames().map(f => /^\/(datos|vista)-([\w-]+)\.db$/.exec(f)).filter(x => x?.[1] === ROLE).map(x => x[2]).sort().at(-1);
/** Abre lo que hay con open(id). Si falta, es viejo o esta danado, pone el catalogo que trae la app. La coleccion no se toca. */
async function ready(base, open, shut, texto) {
  await start(); let id = newest();
  if (id && base.id <= id) try { open(id); clean(fileOf(id)); return id; } catch (e) { console.error('Catálogo dañado, se repone:', e); shut(); clean(); id = null; }
  await bring('/_base/' + ROLE, fileOf(base.id), base.full[ROLE], texto && (id ? 'Actualizando el catálogo' : 'Preparando tu catálogo por primera vez'));
  open(base.id); clean(fileOf(base.id)); return base.id;
}
const me = { id: 1 }, q = p => new URL('http://x/' + p).searchParams;
const metaOf = k => db.prepare('SELECT v FROM meta WHERE k=?').get(k)?.v;
const routes = {
  me: () => ({ user: { id: 1, name: 'Mi colección', display: '', contact: '', avatar: null, banner: null }, local: true }),
  version: () => ({ v: metaOf('synced_at') ?? '', checked }),
  rates: () => cat.getRates(), kinds: p => cat.kinds(p), sets: p => cat.listSets(p, me), cards: p => cat.listCards(p), card: p => cat.cardDetail(Number(p.get('id')) | 0),
  scan: (p, b) => cat.matchScan(b.game, b.text || ''), look: (p, b) => cat.lookScan(p.get('game'), b, p.get('guided') === '1'),
  collection: (p, b) => b ? cat.keep(me, b) : cat.collection(me), backup: () => cat.backup(), restore: (p, b) => cat.restore(b),
};

const data = {
  /** base: {id, full:{datos, vista}} que trae la app. Instala el catalogo la primera vez o cuando la app trae uno mas nuevo. */
  async abrir(base) {
    const id = await ready(base, openData, () => { try { db?.close(); } catch { /* ya estaba cerrada */ } }, true);
    cat = openCatalog({ db: live, LOCAL: true, lookIn: (c, img, guided) => toOther('buscar', c, img, guided),
      getJson: async url => { const r = await fetch('/_red?u=' + encodeURIComponent(url)); if (!r.ok) throw new Error('sin conexión'); return r.json(); } });
    return { id, cartas: db.prepare('SELECT count(*) n FROM collection').get().n };
  },
  api(path, body) { const fn = Object.hasOwn(routes, path.split('?')[0]) && routes[path.split('?')[0]]; if (!fn) throw new Bad('No encontrado', 404); return fn(q(path), body); },
  estado: () => ({ base: metaOf('base'), novedades: metaOf('novedades') }),
  revisado: () => { checked = Date.now(); },
  async cambiar(from, id, full) { await bring(from, fileOf(id), full); const old = db; openData(id); old.close(); clean(fileOf(id)); },
  /** Precios y cartas del dia. Es una sola transaccion: si se interrumpe, queda como estaba. */
  async novedades(from, full) {
    await bring(from, '/n.db', full);
    try {
      db.exec("ATTACH '/n.db' AS n");
      try {
        if (db.prepare("SELECT v FROM n.meta WHERE k='base'").get()?.v !== metaOf('base')) throw new Error('las novedades son de otra base');
        const look = db.prepare('SELECT card_id, cat, v FROM n.look').all(); if (look.length) await toOther('sumar', look);
        db.exec('BEGIN IMMEDIATE'); try { db.exec(NEWS_SQL); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      } finally { for (const s of db.st.values()) s.finalize(); db.st.clear(); db.exec('DETACH n'); }
    } finally { pool.unlink('/n.db'); }
    return metaOf('price_day');
  },
};

// ---------- Hilo de la camara ----------
let looks;
const sight = {
  async abrir(base) {
    const id = await ready(base, i => { looks = new Db(fileOf(i)); if (!looks.prepare('SELECT card_id FROM look LIMIT 1').get()) throw new Error('huellas incompletas'); }, () => { try { looks?.close(); } catch { /* ya estaba cerrada */ } });
    useLooks(c => looks.prepare('SELECT card_id, v FROM look WHERE cat=? AND length(v)>0 ORDER BY card_id').all(c));
    return { id };
  },
  async cambiar(from, id, full) { await bring(from, fileOf(id), full); looks.close(); looks = new Db(fileOf(id)); clean(fileOf(id)); useLooks(c => looks.prepare('SELECT card_id, v FROM look WHERE cat=? AND length(v)>0 ORDER BY card_id').all(c)); },
  sumar(rows) { const p = looks.prepare('INSERT OR REPLACE INTO look VALUES(?,?,?)'); looks.exec('BEGIN'); for (const r of rows) p.run(r.card_id, r.cat, r.v); looks.exec('COMMIT'); },
  calentar: cats => { if (looks) warm(cats); },
  async buscar(c, img, guided) {
    if (!looks) throw new Bad('El escáner se está preparando. Inténtalo en un momento.', 503);
    const b = await createImageBitmap(img).catch(() => null); if (!b) return null;
    const k = Math.min(1, Math.sqrt(1e6 / (b.width * b.height))), w = Math.round(b.width * k), h = Math.round(b.height * k), g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    g.drawImage(b, 0, 0, w, h); b.close(); const a = g.getImageData(0, 0, w, h).data, rgb = new Uint8Array(w * h * 3);
    for (let i = 0, o = 0; i < a.length; i += 4) { rgb[o++] = a[i]; rgb[o++] = a[i + 1]; rgb[o++] = a[i + 2]; }
    return search({ data: rgb, width: w, height: h }, [c], guided);
  },
};
const calls = ROLE === 'vista' ? sight : data;
