// Prepara los datos que descarga la version oficial. No sube nada: deja los archivos en publicar/.
//   node publicar.mjs base        catalogo completo (con cada version nueva del programa, mas o menos una vez al mes)
//   node publicar.mjs novedades   cambios desde la ultima base (a diario)
// No incluye cuentas, colecciones ni las listas de China.
import { DatabaseSync } from 'node:sqlite';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { createGzip, createZstdCompress, createZstdDecompress, constants } from 'node:zlib';
import { join } from 'node:path';
import { DATA, ROOT } from './db.mjs';
import { packHist, packLook } from './compacto.mjs';

const what = process.argv[2], OUT = join(ROOT, 'publicar'), WORK = join(OUT, 'trabajo'); mkdirSync(WORK, { recursive: true });
const SRC = join(DATA, 'cartas.db'), LOOK = join(DATA, 'huellas.db'), state = join(OUT, 'datos.json');
const TABLES = {
  meta: 'k TEXT PRIMARY KEY, v TEXT',
  sets: 'id INTEGER PRIMARY KEY, cat INT, name TEXT, abbr TEXT, published TEXT, exclusive INT, name_es TEXT, cover TEXT',
  cards: 'id INTEGER PRIMARY KEY, set_id INT, cat INT, name TEXT, img TEXT, url TEXT, number TEXT, num TEXT, rarity TEXT, tier INT, extra TEXT, price REAL, kind TEXT, ref INT',
  prices: 'card_id INT, sub TEXT, low REAL, mid REAL, high REAL, market REAL, PRIMARY KEY(card_id, sub)',
  es: 'card_id INTEGER PRIMARY KEY, dex_id TEXT, name TEXT, img TEXT',
};
const cols = t => TABLES[t].replace(/, PRIMARY KEY\(.*/, '').split(', ').map(c => c.split(' ')[0]).join(', ');
const table = (db, t, name = t) => db.exec(`CREATE TABLE ${name}(${TABLES[t]})${t === 'prices' ? ' WITHOUT ROWID' : ''}`);
const HIST = 'card_id INT, sub TEXT, v BLOB, PRIMARY KEY(card_id, sub)';
const META = "SELECT k, v FROM s.meta WHERE k IN ('price_day','synced_at')";

function fresh(file) {
  for (const x of ['', '-wal', '-shm', '-journal']) rmSync(file + x, { force: true });
  const db = new DatabaseSync(file); db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-200000');
  db.prepare('ATTACH ? AS s').run(SRC); db.exec('BEGIN'); return db; // una sola lectura coherente aunque el servidor siga escribiendo
}
function copyHist(db, to, since) {
  const put = db.prepare(`INSERT INTO ${to} VALUES(?,?,?)`); let key, id, sub, a = [], n = 0;
  const flush = () => { if (a.length) { put.run(id, sub, packHist(a)); n += a.length; } };
  for (const r of db.prepare(`SELECT card_id, sub, day, market FROM s.hist WHERE market IS NOT NULL ${since ? 'AND day>?' : ''} ORDER BY card_id, sub, day`).iterate(...since ? [since] : [])) {
    const k = r.card_id + '|' + r.sub; if (k !== key) { flush(); key = k; id = r.card_id; sub = r.sub; a = []; } a.push(r);
  }
  flush(); return n;
}
async function digest(dest) { const h = createHash('sha256'); for await (const c of createReadStream(dest)) h.update(c); return { size: statSync(dest).size, sha256: h.digest('hex') }; }
// Android no trae zstd: para el telefono se publica lo mismo en gzip.
async function phone(file, name, rol) { const dest = join(OUT, name); await pipeline(createReadStream(file), createGzip({ level: 9 }), createWriteStream(dest)); return { rol, name, full: statSync(file).size, ...await digest(dest) }; }
async function squeeze(file, name, rol) {
  const dest = join(OUT, name), size = statSync(file).size, movil = phone(file, name.replace(/zst$/, 'gz'), rol);
  await pipeline(createReadStream(file), createZstdCompress({ pledgedSrcSize: size, params: { [constants.ZSTD_c_compressionLevel]: 17, [constants.ZSTD_c_nbWorkers]: rol === 'novedades' || process.env.GITHUB_ACTIONS ? 0 : 8, [constants.ZSTD_c_enableLongDistanceMatching]: 1, [constants.ZSTD_c_windowLog]: 25 } }), createWriteStream(dest));
  let back = 0; await pipeline(createReadStream(dest), createZstdDecompress({ params: { [constants.ZSTD_d_windowLogMax]: 27 } }), async s => { for await (const c of s) back += c.length; });
  if (back !== size) throw new Error('El archivo comprimido quedó incompleto: ' + name);
  return { name, full: size, ...await digest(dest), movil: await movil };
}
const mb = n => (n / 1e6).toFixed(1) + ' MB';

if (what === 'base') {
  const file = join(WORK, 'catalogo.db'), db = fresh(file);
  for (const t of Object.keys(TABLES)) { table(db, t); db.exec(`INSERT INTO ${t} ${t === 'meta' ? META : `SELECT ${cols(t)} FROM s.${t}`}`); }
  db.exec(`CREATE TABLE hist(${HIST}) WITHOUT ROWID; CREATE TABLE hist_add(${HIST}) WITHOUT ROWID`);
  const points = copyHist(db, 'hist');
  db.exec(`CREATE VIRTUAL TABLE fts USING fts5(name, name_es, number, tokenize='unicode61 remove_diacritics 2'); INSERT INTO fts(rowid, name, name_es, number) SELECT rowid, name, name_es, number FROM s.fts;
    CREATE INDEX cards_set ON cards(set_id, kind, price); CREATE INDEX cards_num ON cards(cat, num); CREATE INDEX cards_tier ON cards(cat, tier, price);
    CREATE INDEX cards_name ON cards(cat, name); CREATE INDEX cards_kind ON cards(cat, kind); CREATE INDEX cards_sealed ON cards(cat, price DESC, id) WHERE kind<>''; CREATE INDEX cards_price ON cards(cat, price DESC, id) WHERE kind=''; ANALYZE`);
  const day = db.prepare('SELECT max(day) d FROM s.hist').get().d, id = day.replaceAll('-', '') + '-' + Date.now().toString(36);
  db.prepare("INSERT INTO meta VALUES('base',?),('novedades','')").run(id); db.exec('COMMIT; DETACH s; VACUUM'); db.close();

  const lf = join(WORK, 'huellas.db'); rmSync(lf, { force: true });
  const l = new DatabaseSync(lf); l.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; CREATE TABLE look(card_id INTEGER PRIMARY KEY, cat INT, v BLOB)');
  const src = new DatabaseSync(LOOK, { readOnly: true }), put = l.prepare('INSERT INTO look VALUES(?,?,?)'); let n = 0;
  l.exec('BEGIN'); for (const r of src.prepare('SELECT card_id, cat, v FROM look WHERE length(v)>0 ORDER BY cat, card_id').iterate()) { put.run(r.card_id, r.cat, packLook(r.v)); n++; } l.exec('COMMIT'); l.close(); src.close();
  const files = await Promise.all([squeeze(file, `catalogo-${id}.zst`, 'datos'), squeeze(lf, `huellas-${id}.zst`, 'vista')]);
  files[0].as = 'catalogo.db'; files[1].as = 'huellas.db';
  writeFileSync(state, JSON.stringify({ base: { id, day, files }, novedades: null }, null, 1));
  console.log(`Base ${id}: ${points} precios de historial, ${n} ilustraciones. ${files.map(f => f.as + ' ' + mb(f.full) + ' -> ' + mb(f.size)).join(', ')}`);
} else if (what === 'novedades') {
  if (!existsSync(state)) throw new Error('Primero hay que crear la base.');
  const st = JSON.parse(readFileSync(state, 'utf8')), stamp = Date.now().toString(36), file = join(WORK, 'novedades.db'), db = fresh(file);
  db.exec('COMMIT'); db.prepare('ATTACH ? AS b').run(join(WORK, 'catalogo.db')); db.prepare('ATTACH ? AS l').run(LOOK); db.prepare('ATTACH ? AS lb').run(join(WORK, 'huellas.db')); db.exec('BEGIN');
  if (db.prepare("SELECT v FROM b.meta WHERE k='base'").get()?.v !== st.base.id) throw new Error('El catalogo de trabajo no corresponde a la base publicada.');
  for (const t of Object.keys(TABLES)) table(db, t);
  // Precios y expansiones van completos; de las cartas, solo las nuevas o corregidas.
  const c = cols('cards').replace(', price', '');
  db.exec(`INSERT INTO meta ${META}; INSERT INTO sets SELECT ${cols('sets')} FROM s.sets; INSERT INTO prices SELECT ${cols('prices')} FROM s.prices;
    INSERT INTO cards SELECT ${cols('cards')} FROM s.cards WHERE id IN (SELECT id FROM (SELECT ${c} FROM s.cards EXCEPT SELECT ${c} FROM b.cards));
    INSERT INTO es SELECT ${cols('es')} FROM (SELECT ${cols('es')} FROM s.es EXCEPT SELECT ${cols('es')} FROM b.es);
    CREATE TABLE gone(id INTEGER PRIMARY KEY); INSERT INTO gone SELECT id FROM b.cards WHERE id NOT IN (SELECT id FROM s.cards);
    CREATE TABLE cp(id INTEGER PRIMARY KEY, price REAL); INSERT INTO cp SELECT id, price FROM s.cards;
    CREATE TABLE hist_add(${HIST}) WITHOUT ROWID; CREATE TABLE look(card_id INTEGER PRIMARY KEY, cat INT, v BLOB)`);
  db.prepare("INSERT INTO meta VALUES('base',?),('novedades',?)").run(st.base.id, stamp);
  const points = copyHist(db, 'hist_add', st.base.day), put = db.prepare('INSERT INTO look VALUES(?,?,?)'); let n = 0;
  for (const r of db.prepare('SELECT card_id, cat, v FROM l.look WHERE length(v)>0 AND card_id NOT IN (SELECT card_id FROM lb.look)').all()) { put.run(r.card_id, r.cat, packLook(r.v)); n++; }
  for (const f of readdirSync(OUT)) if (/^novedades-.*\.(zst|gz)$/.test(f)) rmSync(join(OUT, f));
  const cards = db.prepare('SELECT count(*) n FROM cards').get().n; db.exec('COMMIT'); for (const x of ['s', 'b', 'l', 'lb']) db.exec('DETACH ' + x); db.exec('VACUUM'); db.close();
  st.novedades = { base: st.base.id, stamp, ...await squeeze(file, `novedades-${st.base.id}-${stamp}.zst`, 'novedades') }; writeFileSync(state, JSON.stringify(st, null, 1));
  console.log(`Novedades: ${cards} cartas nuevas o corregidas, ${points} precios de historial, ${n} ilustraciones. ${mb(st.novedades.full)} -> ${mb(st.novedades.size)}`);
} else if (what === 'estado') { // node publicar.mjs estado <direccion donde quedaran los archivos> : lo que consulta el programa al abrir
  const at = process.argv[3], st = JSON.parse(readFileSync(state, 'utf8')), tag = t => /^https:\/\/github\.com\//.test(at) ? at + '/' + t : at, f = ({ name, size, sha256 }, t = 'datos') => ({ url: tag(t) + '/' + name, size, sha256 }), app = join(OUT, 'programa.json'), apk = join(OUT, 'android.json'), m = x => ({ ...f(x), full: x.full });
  if (!/^https?:\/\//.test(at || '')) throw new Error('Falta la dirección.');
  const p = existsSync(app) ? JSON.parse(readFileSync(app, 'utf8')) : null;
  const d = existsSync(apk) ? JSON.parse(readFileSync(apk, 'utf8')) : null;
  writeFileSync(join(OUT, 'estado.json'), JSON.stringify({ android: d && { version: d.version, ...f(d, 'v' + d.version) }, app: p && { version: p.version, ...f(p, 'v' + p.version) }, base: { id: st.base.id, files: st.base.files.map(x => ({ as: x.as, ...f(x) })), movil: Object.fromEntries(st.base.files.map(x => [x.movil.rol, m(x.movil)])) }, novedades: st.novedades && { base: st.novedades.base, stamp: st.novedades.stamp, ...f(st.novedades), movil: m(st.novedades.movil) } }, null, 1));
  console.log('Listo: publicar/estado.json');
} else console.log('Uso: node publicar.mjs base | novedades | estado <direccion>');
