import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tx } from './comun.mjs';
export * from './comun.mjs';

export const ROOT = import.meta.dirname;
// Version oficial (CARTI_LOCAL=1): una persona, sin cuentas ni listas de China, con los datos en la carpeta del usuario.
export const LOCAL = !!process.env.CARTI_LOCAL, VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
export const DATA = process.env.CARTI_DATOS || join(ROOT, 'data');
mkdirSync(LOCAL ? DATA : join(DATA, 'archive'), { recursive: true });

export function openDb(file = process.env.CARTAS_DB || join(DATA, 'cartas.db')) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL; PRAGMA busy_timeout=30000; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS sets(id INTEGER PRIMARY KEY, cat INT, name TEXT, abbr TEXT, published TEXT,
      modified TEXT, synced TEXT, exclusive INT DEFAULT 0, name_es TEXT);
    CREATE TABLE IF NOT EXISTS cards(id INTEGER PRIMARY KEY, set_id INT, cat INT, name TEXT, img TEXT, url TEXT,
      number TEXT, num TEXT, rarity TEXT, tier INT, extra TEXT, price REAL);
    CREATE INDEX IF NOT EXISTS cards_set ON cards(set_id);
    CREATE INDEX IF NOT EXISTS cards_num ON cards(cat, num);
    CREATE INDEX IF NOT EXISTS cards_tier ON cards(cat, tier, price);
    CREATE TABLE IF NOT EXISTS prices(card_id INT, sub TEXT, low REAL, mid REAL, high REAL, market REAL, PRIMARY KEY(card_id, sub)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS hist(card_id INT, sub TEXT, day TEXT, market REAL, PRIMARY KEY(card_id, sub, day)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS es(card_id INTEGER PRIMARY KEY, dex_id TEXT, name TEXT, img TEXT);
    CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(name, name_es, number, tokenize='unicode61 remove_diacritics 2');
    CREATE TABLE IF NOT EXISTS graded(k TEXT PRIMARY KEY, v TEXT, at INT);
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, pass TEXT,
      email TEXT UNIQUE COLLATE NOCASE, phone TEXT UNIQUE, created TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INT REFERENCES users(id) ON DELETE CASCADE, expires INT);
    CREATE TABLE IF NOT EXISTS codes(target TEXT PRIMARY KEY, hash TEXT, expires INT, tries INT DEFAULT 0, sent INT);
    CREATE TABLE IF NOT EXISTS collection(user_id INT REFERENCES users(id) ON DELETE CASCADE, card_id INT, sub TEXT, qty INT, PRIMARY KEY(user_id, card_id, sub)) WITHOUT ROWID;
  `);
  db.exec('CREATE TABLE IF NOT EXISTS images(user_id INT REFERENCES users(id) ON DELETE CASCADE, kind TEXT, at INT, mime TEXT, img BLOB, PRIMARY KEY(user_id, kind))');
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='avatars'").get()) tx(db, () => db.exec("INSERT OR IGNORE INTO images SELECT user_id, 'avatar', at, 'image/jpeg', img FROM avatars; DROP TABLE avatars"));
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'display')) db.exec('ALTER TABLE users ADD COLUMN display TEXT');
  // kind: '' = carta; en otro caso, tipo de producto sellado
  if (!db.prepare('PRAGMA table_info(cards)').all().some(c => c.name === 'kind')) db.exec("ALTER TABLE cards ADD COLUMN kind TEXT DEFAULT ''; UPDATE sets SET synced=NULL");
  // ref=1: la foto es de la misma carta en otra expansion (ver imagenes.mjs)
  // cover: portada elegida por imagenes.mjs; NULL = las tres cartas mas valiosas
  if (!db.prepare('PRAGMA table_info(sets)').all().some(c => c.name === 'cover')) db.exec('ALTER TABLE sets ADD COLUMN cover TEXT');
  if (!db.prepare('PRAGMA table_info(cards)').all().some(c => c.name === 'ref')) db.exec('ALTER TABLE cards ADD COLUMN ref INT DEFAULT 0');
  // Cartas de China: catalogo aparte, porque la fuente no da precios
  db.exec('CREATE TABLE IF NOT EXISTS cn(game TEXT, id INT, set_id INT, set_name TEXT, set_cn TEXT, name TEXT, number TEXT, num TEXT, img TEXT, special INT DEFAULT 0, PRIMARY KEY(game, id)); CREATE INDEX IF NOT EXISTS cn_set ON cn(game, set_id)');
  if (!db.prepare('PRAGMA table_info(cn)').all().some(c => c.name === 'code')) db.exec("ALTER TABLE cn ADD COLUMN name_cn TEXT DEFAULT ''; ALTER TABLE cn ADD COLUMN day TEXT DEFAULT ''; ALTER TABLE cn ADD COLUMN era TEXT DEFAULT ''; ALTER TABLE cn ADD COLUMN rarity TEXT DEFAULT ''; ALTER TABLE cn ADD COLUMN main INT DEFAULT 0; ALTER TABLE cn ADD COLUMN code TEXT DEFAULT ''");
  return db;
}

// El catalogo se reemplaza con cada actualizacion; lo de la persona vive aparte, en usuario.db.
export function openLocal() {
  const db = new DatabaseSync(join(DATA, 'catalogo.db'));
  db.prepare('ATTACH ? AS u').run(join(DATA, 'usuario.db'));
  db.exec(`PRAGMA main.journal_mode=WAL; PRAGMA u.journal_mode=WAL; PRAGMA busy_timeout=30000; PRAGMA main.synchronous=NORMAL; PRAGMA u.synchronous=FULL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS u.users(id INTEGER PRIMARY KEY, username TEXT, email TEXT, phone TEXT, display TEXT);
    CREATE TABLE IF NOT EXISTS u.collection(user_id INT, card_id INT, sub TEXT, qty INT, PRIMARY KEY(user_id, card_id, sub)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS u.images(user_id INT, kind TEXT, at INT, mime TEXT, img BLOB, PRIMARY KEY(user_id, kind));
    CREATE TABLE IF NOT EXISTS u.sessions(token TEXT PRIMARY KEY, user_id INT, expires INT);
    INSERT OR IGNORE INTO u.users(id, username) VALUES(1, 'Mi perfil')`);
  return db;
}
