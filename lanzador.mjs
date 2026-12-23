// Arranque de la version oficial. Habla con la ventana por la salida estandar, una linea JSON por aviso.
import { mkdirSync } from 'node:fs';
import { DATA } from './db.mjs';
const tell = o => process.stdout.write(JSON.stringify(o) + '\n');
// Si la ventana se cierra, aunque sea de golpe, este proceso tambien termina.
process.stdin.on('end', () => process.exit()).on('error', () => process.exit()).resume();
try {
  mkdirSync(DATA, { recursive: true });
  const { prepare } = await import('./actualizar.mjs'); let last = 0, text = '';
  const r = await prepare((texto, avance) => { const now = Date.now(); if (texto === text && now - last < 100) return; last = now; text = texto; tell({ texto, avance }); });
  if (r.setup) { tell({ instalar: r.setup, version: r.version }); setTimeout(() => process.exit(), 500); }
  else { tell({ texto: 'Abriendo', avance: 1 }); await import('./server.mjs'); }
} catch (e) { console.error(e); tell({ error: /[Pp]rimera vez/.test(e.message) ? e.message : 'No se pudo abrir el catálogo. ' + e.message }); setTimeout(() => process.exit(1), 300); }
