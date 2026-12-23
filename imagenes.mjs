// One Piece "Release Event Cards": TCGplayer publica el precio antes que la foto. Mientras no la suba, se usa la
// de la misma carta (mismo numero y nombre) en su expansion normal y se marca con ref=1. sync.mjs lo revisa cada vez
// y pone la foto propia en cuanto exista. Uso suelto: node imagenes.mjs
import { pathToFileURL } from 'node:url';
import { openDb, tx } from './db.mjs';

const END = ' Release Event Cards';
export async function fillImages(db) {
  const sets = db.prepare(`SELECT s.id, s.name, b.id base FROM sets s JOIN sets b ON b.cat=68 AND b.name=substr(s.name, 1, length(s.name)-${END.length})
    WHERE s.cat=68 AND s.name LIKE '%${END}' AND (s.published>date('now','-1 year') OR EXISTS(SELECT 1 FROM cards c WHERE c.set_id=s.id AND c.ref=1))`).all();
  const base = db.prepare("SELECT img FROM cards WHERE set_id=? AND num=? AND name=? AND kind='' AND ref=0 LIMIT 1"), card = db.prepare("SELECT num, name FROM cards WHERE id=? AND kind=''");
  const put = db.prepare('UPDATE cards SET img=?, ref=? WHERE id=?');
  await Promise.all(sets.map(async s => {
    try {
      const r = await fetch(`https://tcgcsv.com/tcgplayer/68/${s.id}/products`, { headers: { 'User-Agent': 'CardScannerDev/0.1' }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const list = (await r.json()).results; let own = 0, ref = 0, none = 0;
      tx(db, () => {
        for (const p of list) {
          const c = card.get(p.productId); if (!c) continue;
          const img = p.imageCount === 0 ? base.get(s.base, c.num, c.name)?.img : null;
          if (img) { put.run(img, 1, p.productId); ref++; } else { put.run(p.imageUrl, 0, p.productId); p.imageCount === 0 ? none++ : own++; }
        }
      });
      console.log(`${s.name}: ${own} con foto propia, ${ref} con la de la edición normal, ${none} sin foto`);
    } catch (e) { console.log('imagenes', s.name, e.message); }
  }));
}
// Sobres y cajas de las proximas expansiones de One Piece: mientras TCGplayer no tenga foto, se enlaza la de la pagina
// oficial de Bandai y se marca con ref=2. En cuanto TCGplayer publique la suya, vuelve a ser esa (ref=0).
const SITE = 'https://en.onepiece-cardgame.com';
export async function fillOfficial(db) {
  const sets = db.prepare(`SELECT id, name, abbr FROM sets s WHERE cat=68 AND name NOT LIKE '%${END}' AND abbr GLOB '[A-Z]*[0-9]'
    AND (published>date('now','-2 months') OR EXISTS(SELECT 1 FROM cards c WHERE c.set_id=s.id AND c.ref=2))`).all().filter(s => /^(OP|EB|PRB)\d+$/.test(s.abbr));
  const put = db.prepare("UPDATE cards SET img=?, ref=? WHERE id=? AND kind<>''"), get = u => fetch(u, { headers: { 'User-Agent': 'CardScannerDev/0.1' }, signal: AbortSignal.timeout(30000) });
  await Promise.all(sets.map(async s => {
    try {
      const r = await get(`https://tcgcsv.com/tcgplayer/68/${s.id}/products`); if (!r.ok) throw new Error('HTTP ' + r.status);
      const list = (await r.json()).results, wants = list.filter(p => p.imageCount === 0 && /\b(Pack|Box)$/.test(p.name) && !/double pack/i.test(p.name));
      const found = {};
      if (wants.length) {
        const h = await get(`${SITE}/products/${s.abbr.toLowerCase()}.html`); if (!h.ok && h.status !== 404) throw new Error('Bandai HTTP ' + h.status);
        const code = '[' + s.abbr.replace(/(\d+)$/, '-$1') + ']';
        for (const [tag] of h.ok ? (await h.text()).matchAll(/<img[^>]*>/g) : []) {
          if (!tag.includes('alt="Product image of') || !tag.includes(code)) continue;
          const m = /(\/onepiececg\/bccard\/en\/[\w\/-]+\/img_item0([12])\.(?:webp|png|jpg))"/.exec(tag); if (m) found[m[2] === '1' ? 'Pack' : 'Box'] ??= SITE + m[1];
        }
      }
      let n = 0;
      tx(db, () => { for (const p of list) { const u = wants.includes(p) && found[/\w+$/.exec(p.name)[0]]; if (u) { put.run(u, 2, p.productId); n++; } else put.run(p.imageUrl, 0, p.productId); } });
      if (wants.length) console.log(`${s.name}: ${n} de ${wants.length} sobres y cajas con foto oficial de Bandai`);
    } catch (e) { console.log('foto oficial', s.name, e.message); }
  }));
}
const SOON = new Set(['"c128d4ebad212c06d5a7e36a0be8ba31"', '"1f5124202d832b67e381518ad8b86be9"']); // cartel "Image Coming Soon" de TCGplayer
async function exists(u) {
  for (let i = 0; i < 2; i++) try { const r = await fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(15000) }); return r.ok && !SOON.has(r.headers.get('etag')); } catch {}
  return null; // sin respuesta: no se sabe
}
const pool = async (list, n, f) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await f(list[i++]); })); };

// Fotos prestadas de la misma carta en otra edicion.
// Magic: las ediciones extranjeras de Revised y Fourth no tienen foto. Se usa la de la misma carta en ingles, con ref=3.
const FOREIGN = [['Fourth Edition (Foreign Black Border)', 'Fourth Edition'], ['Fourth Edition (Foreign White Border)', 'Fourth Edition'], ['Revised Edition (Foreign Black Border)', 'Revised Edition'], ['Revised Edition (Foreign White Border)', 'Revised Edition']];
export async function fillForeign(db) {
  const set = db.prepare('SELECT id FROM sets WHERE cat=1 AND name=?'), base = db.prepare("SELECT img FROM cards WHERE set_id=? AND name=? AND kind='' AND ref=0"), put = db.prepare('UPDATE cards SET img=?, ref=3 WHERE id=?');
  // El Pikachu de muestra del e-Reader es la misma carta que Expedition 124/165 (ref=4).
  db.exec("UPDATE cards SET ref=4, img=(SELECT img FROM cards WHERE id=88076) WHERE id=662103 AND EXISTS(SELECT 1 FROM cards WHERE id=88076 AND img<>'')");
  for (const [name, from] of FOREIGN) {
    const s = set.get(name), b = set.get(from); if (!s || !b) continue;
    const list = []; await pool(db.prepare("SELECT id, name, img FROM cards WHERE set_id=? AND kind='' AND ref=0").all(s.id), 24, async c => {
      const m = base.all(b.id, c.name); if (m.length === 1 && await exists(c.img) === false && await exists(m[0].img)) list.push([m[0].img, c.id]);
    });
    if (list.length) { tx(db, () => { for (const x of list) put.run(...x); }); console.log(`${name}: ${list.length} con la foto de la edicion en ingles`); }
  }
}

// Portadas: si alguna de las tres cartas mas valiosas no tiene foto, se eligen otras que si; y si ninguna tiene, el
// producto sellado (marcado con #sellado). Solo se revisan expansiones nuevas, cambiadas, recientes o aun incompletas.
export async function fillCovers(db) {
  const has = db.prepare('PRAGMA table_info(sets)').all().map(c => c.name);
  if (!has.includes('cover_rev')) db.exec('ALTER TABLE sets ADD COLUMN cover_rev TEXT');
  const sets = db.prepare("SELECT id, name, modified FROM sets WHERE cover_rev IS NULL OR cover_rev IS NOT modified OR cover IS NOT NULL OR published>date('now','-3 months')").all();
  const list = db.prepare("SELECT img, kind FROM cards WHERE set_id=? AND (kind<>'')=? AND img<>'' ORDER BY CASE kind WHEN 'sobre' THEN 0 WHEN 'caja' THEN 1 WHEN 'etb' THEN 2 ELSE 3 END, CASE WHEN kind<>'' THEN length(name) END, price DESC LIMIT 400");
  const save = db.prepare('UPDATE sets SET cover=?, cover_rev=? WHERE id=?'); let changed = 0; const none = [];
  await pool(sets, 24, async s => {
    const pick = async (urls, max) => { const ok = []; for (let i = 0; i < urls.length && ok.length < max; i += 6) { const t = urls.slice(i, i + 6), h = await Promise.all(t.map(exists)); if (h.includes(null)) throw new Error('sin respuesta'); t.forEach((u, k) => { if (h[k] && ok.length < max) ok.push(u); }); } return ok; };
    try {
      const cards = list.all(s.id, 0).map(c => c.img), top = cards.slice(0, 3);
      let c = await pick(cards, 3), cover = null;
      if (!c.length) { c = (await Promise.all(Object.values(Object.groupBy(list.all(s.id, 1), x => x.kind)).map(x => pick(x.map(y => y.img), 1)))).flat().slice(0, 2).map(u => u + '#sellado'); if (!c.length) none.push(s.name); }
      if (c.length && c.join() !== top.join()) { cover = JSON.stringify(c); changed++; }
      save.run(cover, c.length ? s.modified : null, s.id); // sin ninguna foto: se vuelve a mirar cada vez
    } catch {} // se intenta en la siguiente actualizacion
  });
  console.log(`Portadas: ${sets.length} revisadas, ${changed} con otra foto, ${none.length} sin ninguna`, none.join(' | '));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) { const db = openDb(); await fillImages(db); await fillOfficial(db); await fillForeign(db); await fillCovers(db); db.close(); }
