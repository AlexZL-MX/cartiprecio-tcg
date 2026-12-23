// Actualiza catalogo, precios e historial. Uso: node sync.mjs
// TCGCSV publica una vez al dia: no hace falta ejecutarlo mas a menudo.
import { fillImages, fillOfficial, fillForeign, fillCovers } from './imagenes.mjs';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb, tx, normNum, tierOf, kindOf, DATA } from './db.mjs';
import { readArchive } from './archive.mjs';

const UA = { 'User-Agent': 'CardScannerDev/0.1', Accept: 'application/json' };
const CATS = [3, 85, 68, 1];
const db = openDb();
const meta = {
  get: k => db.prepare('SELECT v FROM meta WHERE k=?').get(k)?.v,
  set: (k, v) => db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?)').run(k, String(v)),
};
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// Una peticion nueva cada 120 ms como maximo, para respetar a las fuentes.
let slot = 0;
async function get(url, raw) {
  for (let i = 0; ; i++) {
    const at = Math.max(Date.now(), slot); slot = at + 120;
    await new Promise(r => setTimeout(r, at - Date.now()));
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return raw ? Buffer.from(await r.arrayBuffer()) : await r.json();
    } catch (e) {
      if (i >= 2) throw new Error(`${url}: ${e.message}`);
      await new Promise(r => setTimeout(r, 2000 * (i + 1)));
    }
  }
}
async function pool(items, n, fn) {
  const it = items[Symbol.iterator]();
  await Promise.all(Array.from({ length: n }, async () => { for (const x of it) await fn(x); }));
}

const EXCLUSIVE = /promo|secret lair|judge|prize|championship|event|convention|comic con|mcdonald|burger king|anniversary|celebration|collab|exclusive|tournament|league|gift|special (deck|set|box)|unique|world championship|black star|jumbo|media|regional/i;

async function syncProducts() {
  const todo = [];
  // La fuente pone la fecha de su ultima actualizacion a las expansiones sin fecha conocida.
  const stampDay = (await get('https://tcgcsv.com/last-updated.txt', true)).toString().slice(0, 10);
  for (const cat of CATS) {
    const j = await get(`https://tcgcsv.com/tcgplayer/${cat}/groups`);
    const up = db.prepare(`INSERT INTO sets(id,cat,name,abbr,published,modified,exclusive) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,abbr=excluded.abbr,published=excluded.published,modified=excluded.modified,exclusive=excluded.exclusive`);
    tx(db, () => { for (const g of j.results) up.run(g.groupId, cat, g.name, g.abbreviation ?? '', (g.publishedOn || '').slice(0, 10).replace(stampDay, ''), g.modifiedOn, EXCLUSIVE.test(g.name) ? 1 : 0); });
    todo.push(...db.prepare('SELECT id,cat,modified FROM sets WHERE cat=? AND (synced IS NULL OR synced<>modified)').all(cat));
  }
  log('expansiones por descargar:', todo.length);
  let done = 0; const failed = [];
  const ins = db.prepare(`INSERT INTO cards(id,set_id,cat,name,img,url,number,num,rarity,tier,extra,kind) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET set_id=excluded.set_id,name=excluded.name,img=excluded.img,url=excluded.url,number=excluded.number,num=excluded.num,rarity=excluded.rarity,tier=excluded.tier,extra=excluded.extra,kind=excluded.kind`);
  await pool(todo, 5, async g => {
    try {
      const j = await get(`https://tcgcsv.com/tcgplayer/${g.cat}/${g.id}/products`);
      tx(db, () => {
        for (const p of j?.results ?? []) {
          const x = Object.fromEntries((p.extendedData || []).map(e => [e.name, e.value]));
          if (x.Rarity === 'Code Card' || /^code card/i.test(p.name)) continue;
          const kind = !x.Number && !x.Rarity ? kindOf(p.name) : '';
          const { Number: number = '', Rarity: rarity = '', UPC, ...extra } = x;
          ins.run(p.productId, g.id, g.cat, p.name, p.imageUrl, p.url, number, normNum(number), rarity, tierOf(g.cat, rarity, p.name), JSON.stringify(extra), kind);
        }
        db.prepare('UPDATE sets SET synced=? WHERE id=?').run(g.modified, g.id);
      });
    } catch (e) { failed.push(e.message); }
    if (++done % 200 === 0) log(`  ${done}/${todo.length}`);
  });
  if (failed.length) log('fallaron', failed.length, failed.slice(0, 3));
}

async function archiveOf(day) {
  const file = join(DATA, 'archive', `${day}.7z`);
  if (!existsSync(file)) {
    const b = await get(`https://tcgcsv.com/archive/tcgplayer/prices-${day}.ppmd.7z`, true);
    if (!b) return null;
    writeFileSync(file, b);
  }
  return readArchive(file, day, CATS).catch(e => { log(e.message); return { rows: [], sets: new Set() }; });
}
async function livePrices(day, have) {
  const h = db.prepare('INSERT OR REPLACE INTO hist VALUES(?,?,?,?)'), p = db.prepare('INSERT OR REPLACE INTO prices VALUES(?,?,?,?,?,?)');
  const sets = db.prepare('SELECT id,cat FROM sets').all().filter(s => !have.has(s.id));
  log('precios directos de', sets.length, 'expansiones');
  await pool(sets, 5, async s => {
    const j = await get(`https://tcgcsv.com/tcgplayer/${s.cat}/${s.id}/prices`).catch(() => null);
    tx(db, () => { for (const r of j?.results ?? []) {
      if (r.marketPrice != null) h.run(r.productId, r.subTypeName, day, r.marketPrice);
      p.run(r.productId, r.subTypeName, r.lowPrice, r.midPrice, r.highPrice, r.marketPrice);
    } });
  });
}
function load(rows, day, current) {
  const h = db.prepare('INSERT OR REPLACE INTO hist VALUES(?,?,?,?)'), p = db.prepare('INSERT OR REPLACE INTO prices VALUES(?,?,?,?,?,?)');
  let n = 0;
  tx(db, () => {
    if (current && rows.length) db.exec('DELETE FROM prices');
    for (const r of rows) {
      if (r[5] != null) { h.run(r[0], r[1], day, r[5]); n++; }
      if (current) p.run(...r);
    }
    if (current) {
      db.exec(`UPDATE cards SET price=(SELECT COALESCE(market,mid,low) FROM prices WHERE card_id=cards.id
        ORDER BY (COALESCE(market,mid,low) IS NULL), (sub<>'Normal'), COALESCE(market,mid,low) LIMIT 1)`);
      meta.set('price_day', day);
    }
    meta.set(`hist:${day}`, n);
  });
  log('precios', day, n);
}

async function syncPrices() {
  const days = readdirSync(join(DATA, 'archive')).filter(f => f.endsWith('.7z')).map(f => f.slice(0, 10));
  const stamp = (await get('https://tcgcsv.com/last-updated.txt', true)).toString().trim();
  days.push(stamp.slice(0, 10));
  // Dias que faltaron (la actualizacion no corrio): se piden sus archivos para que la grafica no quede con huecos
  const last = Date.parse(meta.get('price_day') || stamp.slice(0, 10)), end = Date.parse(stamp.slice(0, 10));
  for (let t = Math.max(last, end - 60 * 864e5) + 864e5; t < end; t += 864e5) days.push(new Date(t).toISOString().slice(0, 10));
  const pending = [...new Set(days)].sort().filter(d => !meta.get(`hist:${d}`));
  const newest = pending.at(-1);
  await pool(pending, 3, async d => {
    const x = await archiveOf(d);
    if (!x) return log('aun no hay archivo de', d);
    const current = d === newest && d > (meta.get('price_day') || '');
    load(x.rows, d, current);
    if (current && !x.sets.size) await livePrices(d, x.sets); // archivo ilegible: se piden los precios uno a uno
  });
  // Un precio por dia del ultimo mes; antes, uno por semana (domingos y dias 21) hasta 13 meses.
  db.prepare("DELETE FROM hist WHERE (day < date('now','-31 days') AND strftime('%w',day)<>'0' AND day NOT LIKE '%-21') OR day < date('now','-400 days')").run();
  // Si el archivo de hoy aun no esta publicado, no se da por visto: se reintenta en la siguiente revision.
  if (meta.get(`hist:${stamp.slice(0, 10)}`)) meta.set('source_stamp', stamp);
}

// Une cada carta en espanol (TCGdex) con su producto de TCGplayer por expansion + numero.
async function syncSpanish() {
  if (Date.now() - Number(meta.get('es_at') || 0) < 7 * 864e5) return;
  const list = await get('https://api.tcgdex.net/v2/es/sets');
  const key = (num, name) => normNum(num) + '|' + name.normalize('NFD').replace(/ - .*|\(.*?\)/g, '').replace(/[^\w]/g, '').toLowerCase();
  const byKey = new Map();
  for (const r of db.prepare("SELECT DISTINCT set_id, number, name FROM cards WHERE cat=3 AND kind=''").all()) { const k = key(r.number, r.name); (byKey.get(k) ?? byKey.set(k, new Set()).get(k)).add(r.set_id); }
  let cards = 0, sets = 0; const misses = [];
  await pool(list, 5, async s => {
    const d = await get(`https://api.tcgdex.net/v2/es/sets/${encodeURIComponent(s.id)}`).catch(() => null);
    if (!d?.cards?.length) return;
    const c = d.cards, picks = [...new Set([0, .25, .5, .75, .99].map(f => c[Math.floor(f * c.length)]))];
    const groups = new Set();
    for (const p of picks) {
      const k = await get(`https://api.tcgdex.net/v2/es/cards/${encodeURIComponent(p.id)}`).catch(() => null);
      for (const v of k?.variants_detailed ?? []) {
        const g = v.thirdParty?.tcgplayer && db.prepare('SELECT set_id FROM cards WHERE id=? AND cat=3 AND num=?').get(v.thirdParty.tcgplayer, normNum(p.localId));
        if (g) groups.add(g.set_id);
      }
    }
    if (!groups.size) { // sin enlace directo: la expansion cuyos numeros y nombres en ingles coinciden
      const en = await get(`https://api.tcgdex.net/v2/en/sets/${encodeURIComponent(s.id)}`).catch(() => null), votes = new Map();
      for (const x of en?.cards ?? []) for (const id of byKey.get(key(x.localId, x.name)) ?? []) votes.set(id, (votes.get(id) || 0) + 1);
      const [id, n] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [];
      if (n >= 5 && n >= en.cards.length * .6) groups.add(id);
    }
    if (!groups.size) { misses.push(d.name); return; }
    sets++;
    const ins = db.prepare('INSERT OR REPLACE INTO es VALUES(?,?,?,?)');
    tx(db, () => {
      for (const g of groups) {
        const find = db.prepare('SELECT id FROM cards WHERE set_id=? AND num=?');
        let hit = 0;
        for (const x of c) for (const r of find.all(g, normNum(x.localId))) { ins.run(r.id, x.id, x.name, x.image ? `${x.image}/low.webp` : null); hit++; }
        if (hit) db.prepare('UPDATE sets SET name_es=? WHERE id=?').run(d.name, g);
        cards += hit;
      }
    });
  });
  meta.set('es_at', Date.now());
  log('espanol:', cards, 'cartas,', sets, 'expansiones; sin enlazar:', misses.length, misses.slice(0, 8).join(' | '));
}

const t0 = Date.now();
await syncProducts();
await fillImages(db);
await fillOfficial(db);
db.function('tier_of', { deterministic: true }, (c, r, n) => tierOf(c, r, n));
db.exec('UPDATE cards SET tier=tier_of(cat,rarity,name)');
db.function('kind_of', { deterministic: true }, n => kindOf(n));
db.exec("UPDATE cards SET kind=kind_of(name) WHERE kind<>''");
// En japones, lo que no parece un producto es una carta a la que la fuente no puso numero.
db.exec("UPDATE cards SET kind='' WHERE cat=85 AND kind='otro'");
await Promise.all([syncSpanish(), syncPrices()]);
// El precio principal se recalcula al final, con el catalogo y los precios completos.
db.exec(`UPDATE cards SET price=(SELECT COALESCE(market,mid,low) FROM prices WHERE card_id=cards.id
  ORDER BY (COALESCE(market,mid,low) IS NULL), (sub<>'Normal'), COALESCE(market,mid,low) LIMIT 1)`);
await fillForeign(db);
await fillCovers(db);
tx(db, () => {
  db.exec("DELETE FROM fts; INSERT INTO fts(rowid,name,name_es,number) SELECT c.id,c.name,COALESCE(e.name,''),c.number FROM cards c LEFT JOIN es e ON e.card_id=c.id");
});
meta.set('synced_at', new Date().toISOString());
log('listo en', Math.round((Date.now() - t0) / 1000), 's; cartas:', db.prepare('SELECT count(*) n FROM cards').get().n);
