// Reglas del catalogo que comparten la PC, el telefono y la actualizacion de datos. Sin nada propio de Node.
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// "004/102" -> "4", "TG01/TG30" -> "TG1", "OP01-001" stays as is.
export function normNum(n = '') {
  const s = String(n).toUpperCase().split('/')[0].trim();
  if (/^[A-Z]*\d*-\d+/.test(s) && s.includes('-')) return s;
  return s.replace(/^([A-Z]*)0+(?=\d)/, '$1');
}

export const KINDS = { etb: 'Elite Trainer Box', collector: 'Collector booster', caja: 'Cajas de sobres', sobre: 'Sobres', bundle: 'Bundles', mazo: 'Mazos', lata: 'Latas', coleccion: 'Colecciones y sets', caso: 'Cajas master (case)', otro: 'Otros' };
export function kindOf(name) {
  const n = name.toLowerCase();
  if (/\bcase\b/.test(n)) return 'caso';
  if (/elite trainer/.test(n)) return 'etb';
  if (/collector booster|collector's booster/.test(n)) return 'collector';
  if (/bundle|fat pack/.test(n)) return 'bundle';
  if (/booster (box|display)|booster pack display/.test(n)) return 'caja';
  if (/deck|intro pack|planeswalker|challenger|duels?\b/.test(n) && !/booster/.test(n)) return 'mazo';
  if (/display/.test(n)) return 'caja';
  if (/\btins?\b/.test(n)) return 'lata';
  if (/booster|\bpacks?\b|blister/.test(n)) return 'sobre';
  if (/collection|\bbox\b|\bsets?\b|\bkits?\b|chest|secret lair|toolkit|academy|stadium|classic|binder/.test(n)) return 'coleccion';
  return 'otro';
}

// 1 = comun, 2 = rara, 3 = exclusiva
export function tierOf(cat, rarity = '', name = '') {
  const r = (rarity || '').toLowerCase();
  if (!r || r === 'none') return 0; // la fuente no indica rareza
  if (cat === 68 && /alternate art|manga|\(sp\)|treasure|parallel|wanted|serial|champion|winner|finalist/i.test(name)) return 3;
  if (cat === 1) return { c: 1, u: 1, l: 1, t: 1, r: 2, p: 2, m: 3, s: 3 }[r] ?? 2;
  if (cat === 68) return { c: 1, uc: 1, 'don!!': 1, r: 2, l: 2, sr: 2, pr: 2, p: 2, sec: 3, sp: 3, tr: 3 }[r] ?? 2;
  if (/^(common|uncommon|code card)$/.test(r)) return 1;
  if (/secret|rainbow|hyper|special|illustration|art rare|shiny|crown|ultra|gold|star|legend|prime|black white|mega/.test(r)) return 3;
  return 2;
}

// Aplica un archivo de novedades (adjunto como n) sobre el catalogo.
export const NEWS_SQL = `DELETE FROM sets; INSERT INTO sets SELECT * FROM n.sets;
  DELETE FROM fts WHERE rowid IN (SELECT id FROM n.cards UNION SELECT id FROM n.gone); DELETE FROM cards WHERE id IN (SELECT id FROM n.gone);
  INSERT OR REPLACE INTO cards SELECT * FROM n.cards; INSERT OR REPLACE INTO es SELECT * FROM n.es;
  INSERT INTO fts(rowid, name, name_es, number) SELECT c.id, c.name, COALESCE(e.name,''), COALESCE(c.number,'') FROM n.cards c LEFT JOIN es e ON e.card_id=c.id;
  UPDATE cards SET price=p.price FROM n.cp p WHERE p.id=cards.id AND p.price IS NOT cards.price;
  DELETE FROM prices; INSERT INTO prices SELECT * FROM n.prices; DELETE FROM hist_add; INSERT INTO hist_add SELECT * FROM n.hist_add;
  INSERT OR REPLACE INTO meta SELECT * FROM n.meta`;
