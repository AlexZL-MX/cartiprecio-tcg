// Consultas del catalogo, reconocimiento de cartas y coleccion. Lo usan igual el programa de la PC (server.mjs) y el telefono (movil/motor.js).
import { normNum, tx, KINDS } from './comun.mjs';
import { unpackHist } from './compacto.mjs';

export class Bad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }

/** db: base con prepare().all/get/run y exec. lookIn(cat, imagen, guia): busca por ilustracion. getJson(url): pide un JSON de internet. */
export function openCatalog({ db, LOCAL, lookIn, getJson }) {
// ---------- Catalogo ----------
const GAMES = {
  'pokemon-en': { cat: 3 }, 'pokemon-es': { cat: 3, es: true }, 'pokemon-ja': { cat: 85 },
  onepiece: { cat: 68 }, 'onepiece-ja': { cat: 68 }, magic: { cat: 1 },
};
const game = k => GAMES[k] ?? (() => { throw new Bad('Juego no válido'); })();
const COLS = `c.id, c.name, c.img, c.number, c.rarity, c.tier, c.price, c.cat, c.kind, c.ref, s.id set_id, s.name set_name, s.name_es set_es, e.name name_es, e.img img_es`;
const FROM = `FROM cards c JOIN sets s ON s.id=c.set_id LEFT JOIN es e ON e.card_id=c.id`;

function listSets(q, u) {
  const g = game(q.get('game'));
  const own = u && new Map(db.prepare(`SELECT c.set_id, count(DISTINCT c.id) n FROM collection k JOIN cards c ON c.id=k.card_id ${g.es ? 'JOIN es ON es.card_id=c.id' : ''} WHERE k.user_id=? AND c.kind='' GROUP BY c.set_id`).all(u.id).map(r => [r.set_id, r.n]));
  // One Piece: si solo hay foto oficial del sobre y la caja, esa es la portada; la comparten sus cartas de evento.
  const off = new Map(); if (g.cat === 68) for (const c of db.prepare('SELECT s.name, c.img FROM cards c JOIN sets s ON s.id=c.set_id WHERE c.cat=68 AND c.ref=2 ORDER BY c.price').all()) off.set(c.name, [...off.get(c.name) ?? [], c.img + '#sellado']);
  // Portada: las tres cartas mas valiosas. Los sets anunciados sin cartas publicadas tambien aparecen.
  return db.prepare(`SELECT s.id, s.name, s.name_es, s.abbr, s.published, s.exclusive, s.cover, count(c.id) n, max(c.price) top,
      (SELECT json_group_array(i) FROM (SELECT ${g.es ? 'COALESCE(x.img, k.img)' : 'k.img'} i FROM cards k ${g.es ? 'JOIN es x ON x.card_id=k.id' : ''}
        WHERE k.set_id=s.id AND k.kind='' AND k.img<>'' ORDER BY k.price DESC LIMIT 3)) imgs
    FROM sets s LEFT JOIN cards c ON c.set_id=s.id AND c.kind='' ${g.es ? 'JOIN es ON es.card_id=c.id' : ''}
    WHERE s.cat=? ${q.get('exclusive') ? 'AND s.exclusive=1' : ''} GROUP BY s.id HAVING n>0 OR s.published>date('now')
    ORDER BY s.published DESC, s.id DESC`).all(g.cat).map(r => ({ ...r, imgs: off.get(r.name.replace(/ Release Event Cards$/, '')) ?? JSON.parse(!g.es && r.cover || r.imgs), cover: undefined, ...(own && { own: own.get(r.id) ?? 0 }) }));
}

function listCards(q) {
  const g = game(q.get('game'));
  const where = ['c.cat=?'], args = [g.cat];
  const kind = q.get('kind');
  if (q.get('japan')) where.push("c.name LIKE '%japan%'"); // ediciones que TCGplayer marca como japonesas, sellado incluido
  else if (kind) { where.push("c.kind<>''"); if (KINDS[kind]) { where.push('c.kind=?'); args.push(kind); } }
  else { where.push("c.kind=''"); if (g.es) where.push('e.card_id IS NOT NULL'); }
  if (q.get('set')) { where.push('c.set_id=?'); args.push(Number(q.get('set'))); }
  if (['1', '2', '3'].includes(q.get('tier'))) { where.push('c.tier=?'); args.push(Number(q.get('tier'))); }
  if (q.get('exclusive')) where.push('s.exclusive=1');
  const text = (q.get('q') || '').trim().slice(0, 80);
  if (text) {
    const words = text.match(/[\p{L}\p{N}]+/gu);
    if (!words) return { total: 0, cards: [] };
    where.push('c.id IN (SELECT rowid FROM fts WHERE fts MATCH ?)');
    args.push(words.map(w => `"${w}"*`).join(' '));
  }
  const order = {
    price: 'c.price DESC', cheap: 'c.price IS NULL, c.price ASC', name: 'c.name',
    number: "CAST(c.num AS INT)=0, CAST(c.num AS INT), c.num, c.id",
  }[q.get('sort')] ?? 'c.price DESC';
  const page = Math.max(0, Math.min(5000, Number(q.get('page')) | 0));
  const w = where.join(' AND ');
  return {
    total: db.prepare(`SELECT count(*) n ${FROM} WHERE ${w}`).get(...args).n,
    cards: db.prepare(`SELECT ${COLS} ${FROM} WHERE ${w} ORDER BY ${order}, c.id LIMIT 60 OFFSET ?`).all(...args, page * 60),
  };
}

function cardDetail(id) {
  const c = db.prepare(`SELECT ${COLS}, c.url, c.extra, s.published, s.exclusive, e.dex_id ${FROM} WHERE c.id=?`).get(id);
  if (!c) throw new Bad('No encontramos esa carta', 404);
  c.extra = JSON.parse(c.extra || '{}');
  c.kind_name = KINDS[c.kind] ?? '';
  c.prices = db.prepare('SELECT sub, low, mid, high, market FROM prices WHERE card_id=? ORDER BY sub<>\'Normal\', sub').all(id);
  c.history = LOCAL ? ['hist', 'hist_add'].flatMap(t => db.prepare(`SELECT sub, v FROM ${t} WHERE card_id=?`).all(id).flatMap(r => unpackHist(r.v).map(p => ({ sub: r.sub, ...p })))).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0)
    : db.prepare('SELECT sub, day, market FROM hist WHERE card_id=? ORDER BY day').all(id);
  c.versions = c.kind ? [] : db.prepare(`SELECT ${COLS} ${FROM} WHERE c.cat=? AND c.id<>? AND ${c.cat === 68 ? 'c.num' : 'c.name'}=? ORDER BY c.price DESC LIMIT 12`)
    .all(c.cat, id, c.cat === 68 ? normNum(c.number) : c.name);
  c.price_day = db.prepare("SELECT v FROM meta WHERE k='price_day'").get()?.v;
  return c;
}

// ---------- Escaner ----------
const fold = s => (s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 3 || b.length < 3) return 0;
  const m = new Map(); for (let i = 0; i < a.length - 1; i++) { const k = a.slice(i, i + 2); m.set(k, (m.get(k) || 0) + 1); }
  let n = 0; for (let i = 0; i < b.length - 1; i++) { const k = b.slice(i, i + 2), v = m.get(k); if (v) { n++; m.set(k, v - 1); } }
  return 2 * n / (a.length + b.length - 2);
}
function nameScore(name, words) {
  const w = fold(name).replace(/\(.*?\)|\[.*?\]| - .*/g, ' ').match(/[a-z0-9]+/g)?.filter(x => x.length > 2 && !/^\d+$/.test(x)) ?? [];
  if (!w.length) return 0;
  return w.reduce((s, x) => { const best = Math.max(0, ...words.map(y => dice(x, y))); return s + (best >= .6 ? best : 0); }, 0) / w.length;
}
const cleanTokens = n => fold(n).replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/ - .*/, ' ').match(/[a-z0-9]+/g)?.filter(x => x.length > 2) ?? [];
let index = { day: null };
// Nombres de cada juego ya divididos en palabras, para encontrar los que aparecen completos en la foto.
function names(cat) {
  const day = db.prepare("SELECT v FROM meta WHERE k='synced_at'").get()?.v ?? '';
  if (index.day !== day) index = { day };
  if (index[cat]) return index[cat];
  const m = new Map();
  for (const r of db.prepare('SELECT c.id, c.name, e.name es FROM cards c LEFT JOIN es e ON e.card_id=c.id WHERE c.cat=? AND c.kind=\'\'').all(cat))
    for (const n of new Set([r.name, r.es].filter(Boolean))) {
      const t = cleanTokens(n); if (!t.length || t.join('').length < 4) continue;
      const k = t.join(' '), e = m.get(k); if (e) e.ids.push(r.id); else m.set(k, { t, ids: [r.id] });
    }
  return index[cat] = [...m.values()];
}
const near = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++d > 1) return false; return d === 1; };
function matchScan(gameKey, text) {
  const g = game(gameKey), op = g.cat === 68;
  const raw = String(text).slice(0, 8000), T = raw.toUpperCase(), parts = raw.split('\f');
  const wordsOf = t => [...new Set(fold(t).match(/[a-z0-9]{3,}/g) ?? [])].slice(0, 400);
  const words = wordsOf(raw), set = new Set(words);
  const title = wordsOf(op ? parts.slice(1, 4).join(' ') : parts[0]); // One Piece lleva el nombre abajo
  const codes = new Set(), totals = new Map();
  if (op) {
    const digits = x => x.replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
    for (const m of T.matchAll(/([O0Q]P|[S5]T|E[B8]|PRB)\s?([0-9OQDILSB|]{2})\s?[-–—_.~]\s?([0-9OQDILSB|]{3})/g))
      codes.add(m[1].replace(/^[0Q]P/, 'OP').replace(/^5T/, 'ST').replace('E8', 'EB') + digits(m[2]) + '-' + digits(m[3]));
    for (const m of T.matchAll(/\bP\s?[-–—]\s?(\d{3})/g)) codes.add('P-' + m[1]);
  } else {
    for (const m of T.matchAll(/([A-Z]{0,3}\d{1,3})\s?[/|]\s?([A-Z]{1,4}-P\b|[A-Z0-9]{0,4}\d{2,3})/g)) { const k = normNum(m[1]); codes.add(k); totals.set(k, normNum(m[2])); }
    if (g.cat === 3) for (const m of T.matchAll(/\b(SWSH|SM|XY|BW|HGSS|DP)\s?([0-9O]{2,3})\b/g)) codes.add(normNum(m[1] + m[2].replace(/O/g, '0')));
    if (g.cat === 1) for (const m of T.matchAll(/\b[CURMLT]?\s?(\d{3,4})\b/g)) if (!/^(19|20)\d\d$/.test(m[1])) codes.add(normNum(m[1]));
  }
  const digitsOf = x => (x || '').replace(/\D/g, ''), codeDigits = new Set([...totals.keys()].map(digitsOf).filter(Boolean));
  const es = g.es ? 'AND e.card_id IS NOT NULL' : '', SEL = 'SELECT ' + COLS + ', c.num, s.abbr, s.published ' + FROM;
  const pool = new Map(), add = rows => { for (const r of rows) pool.set(r.id, r); };
  const byNum = db.prepare(SEL + ' WHERE c.cat=? AND c.num=? AND c.kind=\'\' ' + es);
  for (const c of [...codes].slice(0, 12)) add(byNum.all(g.cat, c));
  const found = names(g.cat).filter(n => n.t.every(x => set.has(x))).sort((a, b) => b.t.join('').length - a.t.join('').length).slice(0, 25);
  if (found.length < 3) { // nombres leidos con alguna letra mal
    const tw = title.filter(w => w.length > 3).slice(0, 40), glued = tw.concat(tw.slice(0, -1).map((w, i) => w + tw[i + 1]));
    found.push(...names(g.cat).map(n => ({ n, s: n.t.reduce((s, x) => s + Math.max(0, ...glued.map(w => dice(x, w))), 0) / n.t.length }))
      .filter(x => x.s >= .62 && !found.includes(x.n)).sort((a, b) => b.s - a.s).slice(0, 12).map(x => x.n));
  }
  const ids = found.flatMap(n => n.ids).slice(0, 1500);
  if (ids.length) add(db.prepare(SEL + ' WHERE c.id IN (SELECT value FROM json_each(?)) ' + es).all(JSON.stringify(ids)));
  const best = (r, w) => Math.max(nameScore(r.name, w), nameScore(r.name_es, w));
  const out = [...pool.values()].map(r => {
    const byCode = codes.has(r.num), name = best(r, words), head = name > .5 ? best(r, title) : 0;
    const total = byCode && totals.has(r.num) && normNum((r.number || '').split('/')[1] || '') === totals.get(r.num);
    const abbr = !op && r.abbr?.length > 1 && set.has(r.abbr.toLowerCase());
    const close = !byCode && (op ? [...codes].some(c => near(c, r.num)) : codeDigits.has(digitsOf(r.num)));
    const len = name > .8 ? Math.min(20, r.name.length) / 50 : 0;
    const score = (op ? 3 : 1.2) * byCode + (op ? 1 : 1.6) * name + .8 * head + (total ? 1.2 : 0) + (abbr ? 1 : 0) + (close ? 1 : 0) + len;
    return { ...r, score };
  }).filter(r => r.score >= .9).sort((a, b) => b.score - a.score || (a.price ?? 1e9) - (b.price ?? 1e9));
  const top = out[0]?.score ?? 0;
  return { codes: [...codes].slice(0, 5), cards: out.filter(r => r.score > top - 2.2).slice(0, 140) };
}

async function lookScan(gameKey, jpg, guided) {
  const g = game(gameKey), cats = gameKey === 'pokemon-ja' ? [85, 3] : [g.cat];
  if (g.cat === 1) return { cards: [] };
  const all = await Promise.all(cats.map(c => lookIn(c, jpg, guided)));
  if (all.some(x => !x)) throw new Bad('No se pudo leer la imagen.');
  // "Otro idioma": primero el catalogo japones; el ingles sirve para cartas en frances, coreano, etc.
  const hits = all.flat().map(h => ({ ...h, look: h.look - (gameKey === 'pokemon-ja' && h.cat === 3 ? .03 : 0) })).sort((a, b) => b.look - a.look);
  const get = db.prepare(`SELECT ${COLS} ${FROM} WHERE c.id=? ${g.es ? 'AND e.card_id IS NOT NULL' : ''}`);
  const cards = []; for (const h of hits) { if (cards.length >= 12) break; const c = get.get(h.id); if (c) cards.push({ ...c, look: Math.round(h.look * 1000) / 1000, box: h.box, turn: h.turn ?? 0 }); }
  return { cards };
}

// ---------- Tipo de cambio ----------
let rates;
async function getRates() {
  rates ??= JSON.parse(db.prepare("SELECT v FROM meta WHERE k='rates'").get()?.v ?? 'null');
  if (!rates || rates.next < Date.now()) {
    const r = await getJson('https://open.er-api.com/v6/latest/USD').catch(() => null);
    const ok = r?.result === 'success' && ['MXN', 'COP', 'ARS', 'CLP'].every(k => r.rates?.[k] > 0);
    if (ok) {
      rates = { at: r.time_last_update_unix * 1000, next: Math.max(Date.now() + 36e5, r.time_next_update_unix * 1000), r: Object.fromEntries(['MXN', 'COP', 'ARS', 'CLP'].map(k => [k, r.rates[k]])) };
      db.prepare("INSERT OR REPLACE INTO meta VALUES('rates',?)").run(JSON.stringify(rates));
    } else if (rates) rates.next = Date.now() + 36e5; // sin conexion: se usa el ultimo y se reintenta en una hora
    else throw new Bad('No hay tipo de cambio por ahora.', 502);
  }
  return { at: rates.at, r: rates.r };
}

// ---------- Coleccion ----------
function kinds(q) { const n = Object.fromEntries(db.prepare("SELECT kind, count(*) n FROM cards WHERE cat=? AND kind<>'' GROUP BY kind").all(game(q.get('game')).cat).map(r => [r.kind, r.n])); return Object.entries(KINDS).filter(([k]) => n[k]).map(([id, name]) => ({ id, name, n: n[id] })); }
function collection(u) {
    const cards = db.prepare(`SELECT ${COLS}, k.sub, k.qty, COALESCE(p.market,p.mid,p.low) value FROM collection k JOIN cards c ON c.id=k.card_id JOIN sets s ON s.id=c.set_id
      LEFT JOIN es e ON e.card_id=c.id LEFT JOIN prices p ON p.card_id=k.card_id AND p.sub=k.sub WHERE k.user_id=? ORDER BY value*k.qty DESC`).all(u.id);
    return { cards, total: cards.reduce((s, c) => s + (c.value || 0) * c.qty, 0) };
}
function keep(u, b) {
    const id = Number(b.card) | 0, d = Math.max(-99, Math.min(99, Number(b.delta) | 0));
    if (!db.prepare('SELECT 1 FROM cards WHERE id=?').get(id)) throw new Bad('No encontramos esa carta', 404);
    // Sin version indicada se guarda la misma cuyo precio se muestra en las listas.
    const sub = String(b.sub || db.prepare('SELECT p.sub FROM prices p JOIN cards c ON c.id=p.card_id WHERE c.id=? ORDER BY p.market IS NOT c.price, p.market IS NULL, p.sub LIMIT 1').get(id)?.sub || 'Normal').slice(0, 60);
    db.prepare(`INSERT INTO collection VALUES(?,?,?,MAX(0,?)) ON CONFLICT DO UPDATE SET qty=MAX(0,MIN(999,qty+?))`).run(u.id, id, sub, d, d);
    db.prepare('DELETE FROM collection WHERE user_id=? AND qty<=0').run(u.id);
    return { qty: db.prepare('SELECT qty FROM collection WHERE user_id=? AND card_id=? AND sub=?').get(u.id, id, sub)?.qty ?? 0 };
}
// Copia de seguridad: un archivo que la persona guarda y puede abrir en otro equipo.
const backup = () => ({ app: 'Cartiprecio TCG', formato: 1, fecha: new Date().toISOString(),
    cartas: db.prepare('SELECT k.card_id id, k.sub, k.qty, c.name, c.number FROM collection k LEFT JOIN cards c ON c.id=k.card_id WHERE k.user_id=1 ORDER BY k.card_id, k.sub').all() });
function restore(b) {
    const a = b.cartas; if (b.app !== 'Cartiprecio TCG' || !Array.isArray(a) || a.length > 100000) throw new Bad('Ese archivo no es una copia de Cartiprecio TCG.');
    const ok = a.filter(x => Number.isInteger(x?.id) && x.id > 0 && typeof x.sub === 'string' && Number.isInteger(x.qty) && x.qty > 0 && x.qty < 1000);
    if (a.length && !ok.length) throw new Bad('Ese archivo no tiene cartas válidas.');
    const put = db.prepare('INSERT INTO collection VALUES(1,?,?,?) ON CONFLICT DO UPDATE SET qty=MAX(qty, excluded.qty)');
    tx(db, () => { for (const x of ok) put.run(x.id, x.sub.slice(0, 60), x.qty); }); return { n: ok.length };
}
return { GAMES, game, COLS, FROM, listSets, listCards, cardDetail, matchScan, lookScan, getRates, kinds, collection, keep, backup, restore };
}
