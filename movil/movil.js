// Arranque de la app de Android: prepara el catalogo dentro del telefono, abre la pagina y la mantiene al dia.
// Carti es el puente con la parte nativa (android/src/.../Puente.java): descargas comprobadas, copias y datos de la app.
const J = window.Carti, info = JSON.parse(J.datos()); // {version, canal, base:{id, full:{datos, vista}}}
const box = document.getElementById('app');
const wait = ms => new Promise(r => setTimeout(r, ms));

function thread(role) {
  const w = new Worker('/motor/motor.js?r=' + role, { type: 'module' }), pend = new Map(); let n = 0;
  w.onmessage = e => {
    if (e.data.aviso) return paint(e.data.aviso);
    const p = pend.get(e.data.id); pend.delete(e.data.id); if (!p) return;
    e.data.error ? p.no(Object.assign(new Error(e.data.error), { code: e.data.code })) : p.ok(e.data.out);
  };
  w.onerror = e => { e.preventDefault?.(); for (const p of pend.values()) p.no(new Error(e.message || 'VIEJO')); pend.clear(); };
  return { w, call: (fn, ...args) => new Promise((ok, no) => { pend.set(++n, { ok, no }); w.postMessage({ id: n, fn, args }); }) };
}
let opening = true;
function paint({ texto, avance }) {
  if (!opening) return;
  if (!document.getElementById('prep')) box.innerHTML = '<div class="wrap prep" id="prep"><h1></h1><progress max="1"></progress><p class="mute">Solo pasa una vez por versión. No cierres la app.</p></div>';
  box.querySelector('h1').textContent = texto; const p = box.querySelector('progress'); p.setAttribute('aria-label', texto); avance == null ? p.removeAttribute('value') : p.value = avance;
}
function fail(e) {
  const old = e.message === 'VIEJO' || /module|import|syntax/i.test(e.message), full = /quota|space|full/i.test(e.message + e.name);
  box.innerHTML = '<div class="wrap prep"><h1></h1><p></p><div><button class="btn" type="button"></button></div></div>';
  box.querySelector('h1').textContent = old ? 'Falta una actualización de Android' : full ? 'No hay espacio suficiente' : 'No se pudo preparar el catálogo';
  box.querySelector('p').textContent = old ? 'Cartiprecio TCG usa “Android System WebView”, un componente gratuito de Google. Actualízalo en Play Store y vuelve a abrir la app.' : full ? 'La app necesita unos 400 MB libres. Borra algo que no uses y vuelve a intentarlo.' : e.message;
  const b = box.querySelector('button'); b.textContent = old ? 'Abrir Play Store' : 'Reintentar'; b.onclick = () => old ? J.abrir('https://play.google.com/store/apps/details?id=com.google.android.webview') : location.reload();
}

const data = thread('datos'), sight = thread('vista'), ch = new MessageChannel();
data.w.postMessage({ port: ch.port1 }, [ch.port1]); sight.w.postMessage({ port: ch.port2 }, [ch.port2]);

// La coleccion tambien se copia fuera de la base, por si el telefono se queda sin espacio y limpia datos web.
const mirror = async () => J.respaldar(JSON.stringify(await data.call('api', 'backup')));
window.motorMovil = async (path, body) => {
  const r = await data.call('api', path, body);
  if (path === 'me') r.version = info.version;
  if (body && /^(collection|restore)$/.test(path)) mirror().catch(console.error);
  return r;
};

/** Descarga con la parte nativa, que comprueba tamano y sha256. use(direccion) la aprovecha y despues se borra. */
async function get(f, use) {
  const id = J.bajar(f.url, f.sha256, f.size);
  try { for (;;) { const s = J.avance(id); if (s < 0) throw new Error('la descarga no se completó'); if (s > 1) break; await wait(400); } return await use('/_listo/' + id); }
  finally { J.borrar(id); }
}
let busy = false;
async function news() {
  if (busy || document.hidden || !info.canal) return; busy = true;
  try {
    const r = await fetch('/_red?u=' + encodeURIComponent(info.canal)); if (!r.ok) return; const s = await r.json(); await data.call('revisado');
    if (s.android?.version && newer(s.android.version, info.version)) offer(s.android); // primero: una version nueva puede traer el arreglo de lo que falle abajo
    let now = await data.call('estado');
    // Catalogo completo nuevo (mas o menos una vez al mes, unos 90 MB): solo con wifi
    if (s.base?.movil && s.base.id > now.base && !J.conDatosMoviles()) {
      const f = k => s.base.movil[k];
      await get(f('vista'), u => sight.call('cambiar', u, s.base.id, f('vista').full)); await get(f('datos'), u => data.call('cambiar', u, s.base.id, f('datos').full)); now = await data.call('estado');
    }
    const n = s.novedades; if (n?.movil && n.base === now.base && n.stamp !== now.novedades) await get(n.movil, u => data.call('novedades', u, n.movil.full));
  } catch (e) { console.error('Novedades:', e.message); } finally { busy = false; }
}
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
function offer(a) {
  if (document.getElementById('nueva') || localStorage.despues === a.version + new Date().toDateString()) return;
  const d = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'nueva' })); d.setAttribute('role', 'status');
  d.innerHTML = '<p><b></b><br>Tu colección se conserva.</p><button class="btn" type="button">Descargar</button><button class="btn alt" type="button">Después</button>';
  d.querySelector('b').textContent = 'Ya está la versión ' + a.version; const [go, no] = d.querySelectorAll('button');
  go.onclick = () => { J.abrir(a.url); d.remove(); }; no.onclick = () => { localStorage.despues = a.version + new Date().toDateString(); d.remove(); };
}

try {
  paint({ texto: 'Abriendo tu catálogo', avance: null });
  const seen = sight.call('abrir', info.base); seen.catch(() => {}); // el escaner se prepara aparte y no detiene la app
  const r = await data.call('abrir', info.base);
  if (!r.cartas) { const saved = J.respaldo(); if (saved) await data.call('api', 'restore', JSON.parse(saved)).catch(console.error); }
  // Al elegir juego en el escaner se cargan sus ilustraciones mientras se abre la camara
  const CATS = { 'pokemon-en': [3], 'pokemon-ja': [85, 3], onepiece: [68], 'onepiece-ja': [68] }, ahead = () => { const c = CATS[/^#\/escanear\/([\w-]+)/.exec(location.hash)?.[1]]; if (c) sight.call('calentar', c).catch(() => {}); };
  addEventListener('hashchange', ahead);
  opening = false; await import('/app.js');
  await seen.catch(e => console.error('Escáner:', e)); navigator.storage?.persist?.().catch(() => {});
  news(); setInterval(news, 15 * 6e4); document.addEventListener('visibilitychange', news);
} catch (e) { console.error(e); opening = false; fail(e); }
