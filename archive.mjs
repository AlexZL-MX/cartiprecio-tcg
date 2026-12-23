// Lee los precios de un archivo diario de TCGCSV (7z con PPMd) sin escribir en disco.
import SevenZip from '7z-wasm';
import { readFileSync } from 'node:fs';

export async function readArchive(file, day, cats) {
  const err = [], z = await SevenZip({ print() {}, printErr: m => err.push(m) });
  z.FS.writeFile('/a.7z', readFileSync(file)); z.FS.mkdir('/o');
  z.callMain(['x', '/a.7z', '-o/o', '-y', ...cats.map(c => `${day}/${c}/*`)]);
  const rows = [], sets = new Set();
  const list = p => { try { return z.FS.readdir(p).filter(x => x[0] !== '.'); } catch { return []; } };
  for (const c of cats) for (const g of list(`/o/${day}/${c}`)) {
    let j; try { j = JSON.parse(z.FS.readFile(`/o/${day}/${c}/${g}/prices`, { encoding: 'utf8' })); } catch { continue; }
    sets.add(Number(g));
    for (const r of j.results ?? []) rows.push([r.productId, r.subTypeName, r.lowPrice, r.midPrice, r.highPrice, r.marketPrice]);
  }
  if (!sets.size) throw new Error(`No se pudo leer ${file}: ${err.join(' ').slice(0, 200)}`);
  return { rows, sets };
}
