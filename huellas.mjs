// Crea la huella visual (24x34 puntos de color) de cada carta para que el escaner la reconozca por su ilustracion.
// Uso: node huellas.mjs [parte/total]. Solo mira las cartas que aun no tienen huella; la miniatura no se guarda.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { openDb, DATA } from './db.mjs';
import { shrink, FW, FH } from './look.mjs';

const [part, total] = (process.argv[2] || '0/1').split('/').map(Number);
const CATS = [3, 68, 85]; // Magic se reconoce por su texto
const out = new DatabaseSync(join(DATA, 'huellas.db'));
out.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=30000; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS look(card_id INTEGER PRIMARY KEY, cat INT, v BLOB)');
if (!out.prepare('PRAGMA table_info(look)').all().some(c => c.name === 'at')) out.exec('ALTER TABLE look ADD COLUMN at INT DEFAULT 0');
const have = new Set(out.prepare('SELECT card_id FROM look WHERE length(v)>0 OR at>?').all(Date.now() - 30 * 864e5).map(r => r.card_id));
const db = openDb();
const todo = db.prepare(`SELECT id, cat, img FROM cards WHERE kind='' AND ref=0 AND img<>'' AND cat IN (${CATS}) AND id%?=? ORDER BY id`).all(total, part).filter(c => !have.has(c.id));
db.close();
const put = out.prepare('INSERT OR REPLACE INTO look VALUES(?,?,?,?)');
let rows = [], ok = 0, bad = 0, bytes = 0, down = 0, stop = '';
const flush = () => { if (!rows.length) return; out.exec('BEGIN IMMEDIATE'); for (const r of rows) put.run(...r); out.exec('COMMIT'); rows = []; };
const it = todo[Symbol.iterator]();
await Promise.all(Array.from({ length: 8 }, async () => {
  for (const c of it) {
    if (stop) return;
    try {
      const r = await fetch(c.img, { headers: { 'User-Agent': 'CardScannerDev/0.1' }, signal: AbortSignal.timeout(20000) });
      if (r.status === 429) { stop = 'la pagina de imagenes pidio parar (429)'; return; }
      if (!r.ok) { bad++; rows.push([c.id, c.cat, new Uint8Array(0), Date.now()]); // sin imagen: se reintenta en un mes
        if (r.status >= 500 && ++down > 30) stop = `demasiados rechazos (${r.status})`; continue; }
      const b = Buffer.from(await r.arrayBuffer()); bytes += b.length;
      const im = jpeg.decode(b, { useTArray: true, formatAsRGBA: false });
      rows.push([c.id, c.cat, shrink(im, 0, 0, im.width, im.height, FW, FH), Date.now()]); ok++;
      if (rows.length >= 200) flush();
    } catch { bad++; }
  }
}));
flush(); out.close();
console.log(`Huellas ${part}/${total}: ${ok} nuevas, ${bad} sin imagen, ${(bytes / 1e6).toFixed(0)} MB${stop ? '. Detenido: ' + stop : ''}`);
