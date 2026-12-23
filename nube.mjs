// Actualizacion diaria en GitHub Actions (.github/workflows/precios.yml). No depende de ninguna computadora.
//   node nube.mjs sembrar   una sola vez, desde la PC: deja en publicar/ los datos de partida (sin cuentas ni colecciones)
//   node nube.mjs diario    baja los datos de partida, agrega los precios nuevos y publica las novedades
// Los datos viven en la publicacion "datos" del repositorio. Para probar sin GitHub: CARTI_ALMACEN=<carpeta>.
import { DatabaseSync } from 'node:sqlite';
import { createReadStream, createWriteStream, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createZstdCompress, createZstdDecompress, constants as Z } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { DATA, ROOT } from './db.mjs';

const OUT = join(ROOT, 'publicar'), WORK = join(OUT, 'trabajo'), STORE = process.env.CARTI_ALMACEN, REPO = process.env.GITHUB_REPOSITORY;
mkdirSync(WORK, { recursive: true }); mkdirSync(join(DATA, 'archive'), { recursive: true });
const run = (...a) => execFileSync(process.execPath, a, { stdio: 'inherit', cwd: ROOT });
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'inherit'] });
const store = STORE ? {
  get: names => { for (const n of names) if (existsSync(join(STORE, n))) copyFileSync(join(STORE, n), join(OUT, n)); }, put: names => { for (const n of names) copyFileSync(join(OUT, n), join(STORE, n)); },
  list: () => readdirSync(STORE), drop: n => rmSync(join(STORE, n)), url: 'http://127.0.0.1:4555',
} : {
  get: names => gh('release', 'download', 'datos', '-R', REPO, '-D', OUT, '--clobber', ...names.flatMap(n => ['-p', n])), put: names => gh('release', 'upload', 'datos', '-R', REPO, '--clobber', ...names.map(n => join(OUT, n))),
  list: () => JSON.parse(gh('release', 'view', 'datos', '-R', REPO, '--json', 'assets')).assets.map(a => a.name), drop: n => gh('release', 'delete-asset', 'datos', n, '-R', REPO, '-y'), url: `https://github.com/${REPO}/releases/download`,
};
// Un solo hilo: con varios (nbWorkers), Node 26 a veces corta el archivo
const pack = (from, to) => pipeline(createReadStream(from), createZstdCompress({ pledgedSrcSize: statSync(from).size, params: { [Z.ZSTD_c_compressionLevel]: 6, [Z.ZSTD_c_enableLongDistanceMatching]: 1, [Z.ZSTD_c_windowLog]: 25 } }), createWriteStream(to));
const unpack = (from, to) => pipeline(createReadStream(from), createZstdDecompress({ params: { [Z.ZSTD_d_windowLogMax]: 27 } }), createWriteStream(to));
const json = f => JSON.parse(readFileSync(join(OUT, f), 'utf8'));
const meta = k => { const db = new DatabaseSync(join(DATA, 'cartas.db')); try { return db.prepare('SELECT v FROM meta WHERE k=?').get(k)?.v; } finally { db.close(); } };

// Copia de trabajo sin nada personal: se borran las tablas de cuentas y las listas de China, y se reescribe el archivo entero.
async function source() {
  const file = join(WORK, 'fuente.db'); rmSync(file, { force: true });
  const a = new DatabaseSync(join(DATA, 'cartas.db')); a.prepare('VACUUM INTO ?').run(file); a.close();
  const b = new DatabaseSync(file); b.exec('PRAGMA journal_mode=OFF; PRAGMA foreign_keys=OFF');
  const priv = ['images', 'collection', 'sessions', 'codes', 'users', 'cn', 'graded'];
  if (priv.some(t => b.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get())) { for (const t of priv) b.exec(`DROP TABLE ${t}`); b.exec('VACUUM'); } else for (const t of priv) b.exec(`DROP TABLE ${t}`);
  b.close(); await pack(file, join(OUT, 'fuente-cartas.zst')); rmSync(file);
}
const looks = () => { const db = new DatabaseSync(join(DATA, 'huellas.db')); try { return db.prepare("SELECT count(*) || '/' || coalesce(sum(length(v)),0) v FROM look").get().v; } finally { db.close(); } };
async function saveLooks() { const db = new DatabaseSync(join(DATA, 'huellas.db')); db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); await pack(join(DATA, 'huellas.db'), join(OUT, 'fuente-huellas.zst')); }
const baseFiles = d => d.base.files.flatMap(f => [f.name, f.movil.name]);
const mark = () => { const d = json('datos.json'); d.stamp = meta('source_stamp'); writeFileSync(join(OUT, 'datos.json'), JSON.stringify(d, null, 1)); return d; };

if (process.argv[2] === 'sembrar') {
  await Promise.all([source(), saveLooks()]); mark(); console.log('Listo: publicar/fuente-cartas.zst y fuente-huellas.zst');
} else if (process.argv[2] === 'diario') {
  store.get(['datos.json', 'programa.json', 'android.json']); let d = json('datos.json');
  const now = (await (await fetch('https://tcgcsv.com/last-updated.txt', { headers: { 'User-Agent': 'CartiprecioTCG' }, signal: AbortSignal.timeout(30000) })).text()).trim();
  if (!/^\d{4}-/.test(now)) throw new Error('La fuente no respondió como se esperaba.');
  if (now === d.stamp && !process.argv.includes('--forzar')) { console.log('Sin precios nuevos desde', d.stamp); process.exit(); }
  store.get(['fuente-cartas.zst', 'fuente-huellas.zst', ...d.base.files.map(f => f.name)]);
  await Promise.all([unpack(join(OUT, 'fuente-cartas.zst'), join(DATA, 'cartas.db')), unpack(join(OUT, 'fuente-huellas.zst'), join(DATA, 'huellas.db')), ...d.base.files.map(f => unpack(join(OUT, f.name), join(WORK, f.as)))]);
  const before = looks(), old = d.novedades?.name;
  run('sync.mjs'); run('huellas.mjs');
  if (meta('price_day') < now.slice(0, 10)) { console.log('El archivo de hoy aún no está publicado; se reintenta más tarde.'); process.exit(); }
  // Con el tiempo las novedades crecen: cada 45 dias se rehace el catalogo completo.
  const fresh = Date.now() - Date.parse(d.base.day) > 45 * 864e5, was = baseFiles(d);
  if (fresh) run('publicar.mjs', 'base');
  run('publicar.mjs', 'novedades'); d = mark();
  if (fresh) store.put(baseFiles(d));
  const changed = looks() !== before; await Promise.all([source(), changed && saveLooks()]);
  store.put([d.novedades.name, d.novedades.movil.name]);
  run('publicar.mjs', 'estado', store.url); store.put(['estado.json']); // al final: solo apunta a archivos que ya existen
  store.put(['fuente-cartas.zst', ...changed ? ['fuente-huellas.zst'] : [], 'datos.json']);
  const keep = new Set([d.novedades.name, d.novedades.movil.name, old, old?.replace(/zst$/, 'gz'), ...baseFiles(d), ...was]);
  for (const n of store.list()) if (/^(novedades|catalogo|huellas)-/.test(n) && !keep.has(n)) store.drop(n);
  console.log('Publicado: precios del', meta('price_day'));
} else console.log('Uso: node nube.mjs sembrar | diario');
