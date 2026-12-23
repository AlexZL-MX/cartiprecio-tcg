// Un hilo por catalogo: la busqueda no detiene al servidor.
import { parentPort } from 'node:worker_threads';
import jpeg from 'jpeg-js';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA } from './db.mjs';
import { search, useLooks } from './look.mjs';

useLooks(cat => {
  const file = join(DATA, 'huellas.db'); if (!existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare('SELECT card_id, v FROM look WHERE cat=? AND length(v)>0 ORDER BY card_id').all(cat); } finally { db.close(); }
});

parentPort.on('message', ({ id, jpg, cat, guided }) => {
  try {
    const im = jpeg.decode(Buffer.from(jpg), { useTArray: true, formatAsRGBA: false, maxResolutionInMP: 1 });
    parentPort.postMessage({ id, found: search(im, [cat], guided) });
  } catch { parentPort.postMessage({ id, found: null }); }
});
