import { readCard, rankByLook, startCamera, stopCamera, snap, sameArt, warmUp } from './scan.js';

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const usd = n => n == null ? 'Sin precio' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
// Precio en dolares y, si la persona eligio otra moneda, su conversion al lado
const MONEY = [['USD', 'Dólares', 'en-US', 2], ['MXN', 'Pesos mexicanos', 'es-MX', 2], ['COP', 'Pesos colombianos', 'es-CO', 0], ['ARS', 'Pesos argentinos', 'es-AR', 0], ['CLP', 'Pesos chilenos', 'es-CL', 0]];
let rates = null, cur = MONEY.some(m => m[0] === localStorage.cur) ? localStorage.cur : 'USD';
const inCur = n => { const m = MONEY.find(m => m[0] === cur); return n == null || cur === 'USD' || !rates ? '' : '$' + (n * rates.r[cur]).toLocaleString(m[2], { minimumFractionDigits: m[3], maximumFractionDigits: m[3] }) + ' ' + cur; };
const alt = n => '<small class="alt2" data-usd="' + (n ?? '') + '">' + inCur(n) + '</small>'; // se repinta al cambiar de moneda
const curBar = () => '<div class="seg cur" role="group" aria-label="Moneda">' + MONEY.map(m => '<button data-cur="' + m[0] + '" aria-pressed="' + (m[0] === cur) + '" aria-label="' + m[1] + '">' + m[0] + '</button>').join('') + '</div>';
const curNote = () => cur === 'USD' ? '' : !rates ? 'El tipo de cambio no está disponible por ahora.' : 'Conversión aproximada: 1 USD = ' + inCur(1) + ', tipo de cambio de referencia del ' + new Date(rates.at).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' }) + '. Fuente: <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Exchange Rate API</a>.';
function paintMoney() {
  for (const e of document.querySelectorAll('[data-usd]')) e.textContent = inCur(e.dataset.usd === '' ? null : Number(e.dataset.usd));
  for (const b of document.querySelectorAll('[data-cur]')) b.setAttribute('aria-pressed', b.dataset.cur === cur);
  for (const e of document.querySelectorAll('.curnote')) e.innerHTML = curNote();
}
document.addEventListener('click', e => { const b = e.target.closest('[data-cur]'); if (b) { cur = localStorage.cur = b.dataset.cur; paintMoney(); } });
const day = d => new Date(d + 'T12:00').toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
const https = u => /^https:\/\//.test(u || '') ? u : '';
let me = null, local = false, version = '', toastT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3500); }
async function api(path, data) {
  if (window.motorMovil) return motorMovil(path, data); // Android: el motor va dentro de la app (movil/movil.js)
  const r = await fetch('/api/' + path, data instanceof Blob ? { method: 'POST', headers: { 'Content-Type': data.type }, body: data } : data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {})
    .catch(() => { throw new Error('No hay conexión con el servidor.'); });
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { code: r.status }); return j;
}

const BRANDS = [
  { id: 'pokemon', name: 'Pokémon', def: 'pokemon-en' }, { id: 'onepiece', name: 'One Piece', def: 'onepiece' }, { id: 'magic', name: 'Magic', def: 'magic' }];
const LANGS = [['pokemon-en', 'Inglés'], ['pokemon-ja', 'Japonés']];
// Tercera categoria de Pokemon, junto a los idiomas
const REGION = 'Exclusivas de otra región y promos', CHINA = ['china', 'China'], REGIONS = [['promos', 'Promos y colaboraciones'], ['japon', 'Solo Japón'], CHINA];
const brandOf = g => BRANDS.find(b => g.startsWith(b.id)) ?? BRANDS[0];
const gameOfCat = c => ({ 3: 'pokemon-en', 85: 'pokemon-ja', 68: 'onepiece', 1: 'magic' })[c];
const SECTIONS = [['1', 'Cartas comunes'], ['2', 'Cartas raras'], ['3', 'Cartas exclusivas'], ['region', REGION], ['sets', 'Expansiones'], ['sellado', 'Producto sellado']];
const TIERS = { 1: 'Comunes', 2: 'Raras', 3: 'Exclusivas' };

const link = (label, href, on) => `<a href="${esc(href)}" ${on ? 'aria-current="true"' : ''}>${esc(label)}</a>`;
const cardHtml = (c, g) => {
  const img = https(c.img);
  return `<a href="#/carta/${c.id}/${g}"><div class="pic">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : 'Sin imagen'}</div>
    <b>${esc(c.name)}</b><small class="mute">${esc([c.number, c.rarity, c.kind && 'Sellado'].filter(Boolean).join(' · '))}<br>${esc(c.set_name)}</small><span class="price">${usd(c.price)}${alt(c.price)}</span></a>`;
};
const today = () => new Date().toLocaleDateString('sv');
// Cuenta regresiva hasta la medianoche del dia de lanzamiento, en la hora de cada persona. Al llegar cambia sola a
// "Ya disponible", y asi se queda los primeros dias.
const NEW_DAYS = 3;
const msTo = d => new Date(d + 'T00:00').getTime() - Date.now();
const isNew = d => { const m = msTo(d); return m <= 0 && m > -NEW_DAYS * 864e5; };
const counts = d => !!d && (msTo(d) > 0 || isNew(d));
const partsTo = d => { const t = Math.max(0, Math.ceil(msTo(d) / 1000)); return [Math.floor(t / 86400), Math.floor(t / 3600) % 24, Math.floor(t / 60) % 60, t % 60]; };
const leftText = d => { const [a, h, m] = partsTo(d); return msTo(d) <= 0 ? '¡Ya disponible!' : (a === 1 || !a && (h === 1 || !h && m < 2) ? 'Falta ' : 'Faltan ') + (a ? `${a} ${a === 1 ? 'día' : 'días'} y ${h} h` : h ? `${h} h y ${m} min` : `${Math.max(1, m)} min`); };
const UNITS = ['días', 'horas', 'min', 'seg'], two = n => String(n).padStart(2, '0');
const countHtml = d => `<div class="count" role="timer" data-until="${d}" aria-label="${leftText(d)}">${msTo(d) <= 0 ? '<b class="out">¡Ya disponible!</b>' : partsTo(d).map((n, k) => `<span aria-hidden="true"><i>${two(n)}</i><small>${UNITS[k]}</small></span>`).join('')}</div>`;
const leftHtml = d => `<span class="left" data-until="${d}">${leftText(d)}</span>`;
setInterval(() => {
  for (const e of document.querySelectorAll('[data-until]')) {
    const d = e.dataset.until, done = msTo(d) <= 0, big = e.classList.contains('count'), text = leftText(d);
    if (big) {
      if (e.getAttribute('aria-label') !== text) e.setAttribute('aria-label', text);
      if (!done) { partsTo(d).forEach((n, k) => { const b = e.children[k]?.firstChild; if (b && b.textContent !== two(n)) { b.textContent = two(n); b.classList.remove('tic'); void b.offsetWidth; b.classList.add('tic'); } }); continue; }
      if (!e.querySelector('.out')) e.innerHTML = '<b class="out">¡Ya disponible!</b>';
    } else if (e.textContent !== text) e.textContent = text;
    if (done) for (const x of (e.closest('.slide,.tiles a') ?? e.parentElement).querySelectorAll('[data-was]')) { x.textContent = x.dataset.was; x.removeAttribute('data-was'); }
  }
}, 1000);
// Banner del inicio: la siguiente expansion que sale de cada juego
function nextSlide(el, sets, g) {
  const s = sets.filter(x => counts(x.published) && x.imgs.length && !/Release Event Cards$|^Commander: /.test(x.name)).sort((a, b) => a.published < b.published ? -1 : 1)[0]; if (!s) return;
  const date = new Date(s.published + 'T12:00').toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
  const box = s.imgs[0].endsWith('#sellado'), big = s.imgs.map(https).filter(Boolean).map(u => u.replace('_200w', '_in_1000x1000')), imgs = box ? [big[0], big[0], big[0]] : big.slice(0, 3), // sin cartas: abanico de sobres
    at = [[0, 0], [-13, -78], [13, 78]];
  el.innerHTML = `${box ? `<img class="bg" src="${esc(imgs[0])}" alt="">` : ''}<div class="in"><div class="txt"><p class="soon"><span ${msTo(s.published) > 0 ? 'data-was="Ya disponible">Próximamente' : '>Ya disponible'}</span> en ${brandOf(g).name}</p><h2>${esc(s.name)}</h2><p><span ${msTo(s.published) > 0 ? 'data-was="Salió">Sale' : '>Salió'}</span> el ${date}</p>${countHtml(s.published)}<div><a class="btn inv" href="#/set/${g}/${s.id}">Ver expansión</a></div></div>
    <div class="fan${box ? ' pk' : ''}${/onepiece-cardgame/.test(imgs[0]) ? ' sq' : ''}" aria-hidden="true">${imgs.map((u, i) => `<span style="--r:${at[i][0]}deg;--x:${at[i][1]}px"><img src="${esc(u)}" alt=""></span>`).join('')}</div></div>`;
  el.hidden = false;
}
function carousel(hero) {
  const track = $('.slides', hero), all = [...track.children].filter(x => !x.hidden), ctl = $('.ctl', hero); if (!hero.isConnected || all.length < 2) return;
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches; let at = 0, stop = calm, over = false;
  const ico = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  ctl.innerHTML = `<button data-go="-1" aria-label="Anterior">${ico('m15 5-7 7 7 7')}</button><div class="dots">${all.map((x, i) => `<button data-to="${i}" aria-label="Panel ${i + 1} de ${all.length}"></button>`).join('')}</div><button data-play></button><button data-go="1" aria-label="Siguiente">${ico('m9 5 7 7-7 7')}</button>`; ctl.hidden = false;
  const play = $('[data-play]', ctl), setStop = v => { stop = v; play.innerHTML = ico(v ? 'M8 5v14l11-7z' : 'M9 5v14M15 5v14'); play.setAttribute('aria-label', v ? 'Reanudar el avance automático' : 'Pausar el avance automático'); };
  const paint = () => { all.forEach((x, i) => { x.classList.toggle('on', i === at); x.inert = i !== at; }); ctl.querySelectorAll('[data-to]').forEach((b, i) => b.setAttribute('aria-current', i === at)); };
  const go = i => track.scrollTo({ left: all[(i + all.length) % all.length].offsetLeft - track.offsetLeft, behavior: calm ? 'auto' : 'smooth' });
  track.addEventListener('scroll', () => { const i = Math.round(track.scrollLeft / track.clientWidth); if (i !== at && all[i]) { at = i; paint(); } }, { passive: true });
  ctl.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b === play) return setStop(!stop); setStop(true); go(b.dataset.to ? Number(b.dataset.to) : at + Number(b.dataset.go)); };
  track.addEventListener('touchstart', () => setStop(true), { passive: true });
  hero.onpointerenter = e => { over = e.pointerType === 'mouse'; }; hero.onpointerleave = () => { over = false; };
  setStop(stop); paint();
  const t = setInterval(() => { if (!hero.isConnected) return clearInterval(t); if (!stop && !over && !document.hidden && !track.contains(document.activeElement)) go(at + 1); }, 6000);
}
const fanHtml = imgs => '<span class="cover' + (imgs[0]?.endsWith('#sellado') ? ' prod' : '') + '">' + imgs.map(https).filter(Boolean).slice(0, 3).map(u => '<img src="' + esc(u) + '" alt="" loading="lazy">').join('') + '</span>';
const progress = s => s.own == null || !s.n ? '' : '<span class="prog"><i style="width:' + s.own / s.n * 100 + '%"></i></span>';
// Inicio de cada epoca, de la mas nueva a la mas antigua
const P = ['Mega Evolution', 'Scarlet & Violet', 'Sword & Shield', 'Sun & Moon', 'XY', 'Black & White', 'HeartGold SoulSilver', 'Diamond & Pearl', 'EX Ruby & Sapphire'];
const eras = (names, starts, first) => [...names.map((n, i) => [n, starts[i]]), [first, '0']];
const EN = eras(P, ['2025-09', '2023-03', '2020-02', '2017-02', '2013-11', '2011-03', '2010-02', '2007-05', '2003-06'], 'Wizards of the Coast');
const ERAS = { 'pokemon-en': EN,
  'pokemon-ja': eras(P, ['2025-08', '2023-01', '2019-11', '2016-12', '2013-10', '2010-12', '2009-10', '2006-11', '2003-01'], 'Primeras expansiones'),
  magic: [['Años 2020', '2020'], ['Marco actual', '2014-07'], ['Marco moderno', '2003-07'], ['Marco clásico', '0']] };
const eraOf = (s, g) => !s.published ? 'Sin fecha' : ERAS[g]?.find(e => s.published >= e[1])[0] ?? s.published.slice(0, 4);
const setHtml = (s, g) => '<a href="#/set/' + g + '/' + s.id + '">' + fanHtml(s.imgs) + (s.published ? '<time datetime="' + s.published + '">' + (s.published > today() ? '<span data-was="">Sale el </span>' : '') + day(s.published) + '</time>' : '')
  + '<b>' + esc(s.name) + '</b>' + (counts(s.published) ? leftHtml(s.published) : '') + '<small class="mute">' + (s.n ? (s.own != null ? s.own.toLocaleString('es') + ' de ' : '') + s.n.toLocaleString('es') + (s.n === 1 ? ' carta' : ' cartas') + (s.top ? ' · hasta ' + usd(s.top) : '') : 'Cartas por anunciar') + '</small>' + progress(s) + '</a>';
document.addEventListener('error', e => { if (e.target.closest?.('.cover')) return e.target.remove(); if (e.target.closest?.('.pic')) e.target.replaceWith('Sin imagen'); }, true);

const options = g => `<div class="opts">${SECTIONS.filter(([k]) => k !== 'region' || !g.startsWith('pokemon')).map(([k, n]) => link(n, `#/juego/${g}/${k}`)).join('')}</div>`;
const langBar = (g, tab) => g.startsWith('pokemon') ? `<div class="seg" role="group" aria-label="Categoría">${LANGS.map(([k, n]) => link(n, `#/juego/${k}/${tab === 'region' ? 'sets' : tab}`, tab !== 'region' && k === g)).join('')}${link(REGION, '#/juego/pokemon-en/region', tab === 'region')}</div>` : '';
const esNote = g => g === 'onepiece-ja' ? '<p class="note">El precio es el de la versión en inglés. TCGplayer no publica precios de One Piece en japonés, y la japonesa puede valer más o menos.</p>' : '';

// Lista de cartas con orden y "ver mas"
async function cardList(el, g, params) {
  el.innerHTML = `<div class="bar"><span class="mute" data-n>Cargando…</span><label>Ordenar <select id="sort"><option value="price">Mayor precio</option><option value="cheap">Menor precio</option><option value="number">Número</option><option value="name">Nombre</option></select></label></div>
    <div class="cards" style="margin-top:16px"></div><div class="row center" style="margin-top:22px"><button class="btn alt" hidden>Ver más</button></div>`;
  let page = 0;
  const more = $('button', el), sort = $('#sort', el), box = $('.cards', el);
  const load = async () => {
    const q = new URLSearchParams({ game: g, sort: sort.value, page, ...params });
    try {
      const r = await api('cards?' + q);
      if (!page) box.innerHTML = '';
      box.insertAdjacentHTML('beforeend', r.cards.map(c => `<div class="ci">${cardHtml(c, g)}<button class="plus" data-add="${c.id}" aria-label="Agregar ${esc(c.name)} a mi colección">+</button></div>`).join(''));
      $('[data-n]', el).textContent = r.total ? `${r.total.toLocaleString('es')} ${params.kind ? 'productos' : 'cartas'}` : 'No hay nada que coincida.';
      more.hidden = (page + 1) * 60 >= r.total;
    } catch (e) { $('[data-n]', el).textContent = e.message; }
  };
  sort.onchange = () => { page = 0; load(); };
  more.onclick = () => { page++; load(); };
  await load();
}

// ---------- Cartas de China ----------
// La fuente oficial no publica precios: se enlaza a ventas reales y, si es la misma carta, se muestra el de la version en ingles.
const showTabs = () => { for (const a of app.querySelectorAll('.seg [aria-current]')) a.parentElement.scrollLeft = a.offsetLeft - a.parentElement.offsetLeft - 20; };
const CN_PAGES = new Set(['cshc', 'csgc', 'cszc', 'csjc', 'csv2c', 'csv3c', 'csv4c', 'csv5c', 'csv9c']); // paginas de PriceCharting comprobadas; las demas van a su buscador
const cnPrices = code => { const k = code.toLowerCase().replace(/[^a-z0-9]/g, ''); return /^promo/.test(k) ? 'https://www.pricecharting.com/console/pokemon-chinese-promo' : CN_PAGES.has(k) ? 'https://www.pricecharting.com/console/pokemon-chinese-' + k : 'https://www.pricecharting.com/search-products?type=prices&q=' + encodeURIComponent('pokemon chinese ' + code); };
const cnImg = u => /^\/cnimg\/\d+$/.test(u || '') ? u : https(u), CNG = { onepiece: ['One Piece', '#/juego/onepiece/region/china'], pokemon: ['Pokémon', '#/juego/pokemon-en/region/china'] };
const cnHtml = (c, g) => `<a href="#/chinacarta/${g}/${c.id}"><div class="pic">${cnImg(c.img) ? `<img src="${esc(c.img)}" alt="" loading="lazy">` : 'Sin imagen'}</div><b>${esc(c.name)}</b><small class="mute">${c.name_cn && c.name_cn !== c.name ? `<span lang="zh">${esc(c.name_cn)}</span><br>` : ''}${esc([c.number, c.rarity].filter(Boolean).join(' · '))}<br>${esc(c.set_name)}</small>${c.ref == null ? '<small class="mute">Ver ventas</small>' : `<span class="price">${usd(c.ref)}${alt(c.ref)}</span><small class="mute">Precio en inglés</small>`}</a>`;
async function cnList(el, params, g = 'onepiece') {
  el.innerHTML = '<p class="mute" data-n>Cargando…</p><div class="cards" style="margin-top:16px"></div><div class="row center" style="margin-top:22px"><button class="btn alt" hidden>Ver más</button></div>';
  let page = 0; const more = $('button', el);
  const load = async () => {
    try {
      const r = await api('cn?' + new URLSearchParams({ game: g, page, ...params }));
      $('.cards', el).insertAdjacentHTML('beforeend', r.cards.map(c => cnHtml(c, g)).join(''));
      $('[data-n]', el).textContent = r.total ? r.total.toLocaleString('es') + (r.total === 1 ? ' carta' : ' cartas') : 'No hay nada que coincida.'; more.hidden = (page + 1) * 60 >= r.total;
    } catch (e) { $('[data-n]', el).textContent = e.message; }
  };
  more.onclick = () => { page++; load(); }; await load();
}
async function cnHome(el) {
  const s = await api('cn?game=onepiece'), tile = x => `<a href="#/chinaset/onepiece/${x.id}">${fanHtml(x.imgs)}<b>${esc(x.name)}</b><small class="mute">${esc(x.cn)}<br>${x.n.toLocaleString('es')} cartas</small></a>`;
  const part = (t, a) => a.length ? `<h2>${t}</h2><div class="tiles">${a.map(tile).join('')}</div>` : '';
  el.innerHTML = `<p class="note">Cartas de la edición china, de la lista oficial de Bandai en China. TCGplayer no las vende: cuando es la misma carta verás la imagen y el precio de la versión en inglés, y en todas hay enlaces a ventas de la versión china.</p>
    <form class="search" style="margin-top:14px"><input id="cq" type="search" aria-label="Buscar en cartas de China" placeholder="Nombre o número, p. ej. Luffy"><button class="btn">Buscar</button></form><div id="cl" style="margin-top:26px">${part('Promos y productos especiales', s.filter(x => x.special))}${part('Expansiones y mazos', s.filter(x => !x.special))}</div>`;
  const home = $('#cl', el).innerHTML;
  $('form', el).onsubmit = e => { e.preventDefault(); const q = $('#cq', el).value.trim(); if (q) cnList($('#cl', el), { q }); else $('#cl', el).innerHTML = home; };
}

async function cnPokemon(el) {
  const [s, trad] = await Promise.all([api('cn?game=pokemon'), api('china').catch(() => [])]);
  const row = (href, x) => `<a href="${href}"><span><b>${esc(x.code ? x.name : x.id)}</b><small class="mute"><span lang="zh">${esc(x.cn ?? x.name)}</span>${x.day ? '<br>' + day(x.day) : ''}</small></span><small class="mute">${x.n.toLocaleString('es')} ${x.n === 1 ? 'carta' : 'cartas'}</small></a>`;
  const box = (t, a, open) => a.length ? `<details class="cnera"${open ? ' open' : ''}><summary><span>${t}<small class="mute">${a.length} colecciones</small></span></summary><div class="sets flat">${a.join('')}</div></details>` : '';
  const own = x => row('#/chinaset/pokemon/' + x.id, x), eras = [...new Set(s.map(x => x.era))];
  el.innerHTML = `<p class="note">Cartas en chino simplificado, la edición de China. TCGplayer no las vende: en cada carta hay enlaces a ventas reales.</p>
    <form class="search" style="margin-top:14px"><input id="cq" type="search" aria-label="Buscar en cartas de China" placeholder="Nombre en inglés, chino o número"><button class="btn">Buscar</button></form>
    <div id="cl" style="margin-top:26px"><h2>Expansiones</h2><div class="menu">${eras.map((e, i) => box(e, s.filter(x => x.era === e && x.main).map(own), !i)).join('')}</div>
      <h2 style="margin-top:28px">Promos, mazos y cajas especiales</h2><div class="menu">${eras.map(e => box(e, s.filter(x => x.era === e && !x.main).map(own))).join('')}</div>
      ${trad.length ? `<h2 style="margin-top:28px">Chino tradicional (Taiwán y Hong Kong)</h2><p class="note" style="margin-top:12px">Con el precio de la versión japonesa de la misma carta, como referencia.</p><div class="sets flat" style="margin-top:14px">${trad.map(x => row('#/china/' + encodeURIComponent(x.id), x)).join('')}</div>` : ''}</div>`;
  const list = $('#cl', el), home = list.innerHTML;
  $('form', el).onsubmit = e => { e.preventDefault(); const q = $('#cq', el).value.trim(); if (q) cnList(list, { q }, 'pokemon'); else list.innerHTML = home; };
}

const views = {
  async chinaset(g, id) {
    if (!CNG[g]) g = 'onepiece';
    const s = (await api('cn?game=' + g)).find(x => x.id === Number(id)); if (!s) throw new Error('No encontramos esa colección.');
    app.innerHTML = `<div class="wrap"><div><a href="${CNG[g][1]}">${CNG[g][0]} China</a></div><h1>${esc(s.name)}</h1><p class="mute"><span lang="zh">${esc(s.cn)}</span>${s.day ? ' · ' + day(s.day) : ''}</p>${s.code ? `<div class="row"><a class="btn alt" href="${cnPrices(s.code)}" target="_blank" rel="noopener">Precios en PriceCharting</a></div>` : ''}<div id="body"></div></div>`;
    await cnList($('#body'), { set: id }, g);
  },
  async chinacarta(g, id) {
    if (!CNG[g]) g = 'onepiece'; const pk = g === 'pokemon';
    const c = await api('cn?game=' + g + '&id=' + id), q = encodeURIComponent(pk ? 'pokemon chinese ' + (/[^\x00-\xff♀♂◇]/.test(c.name) ? c.code : c.name) + ' ' + c.number : 'one piece chinese ' + c.number.replace(/_\d+$/, ''));
    app.innerHTML = `<div class="wrap detail"><div class="big">${cnImg(c.img) ? `<img src="${esc(c.img.replace('_200w', '_in_1000x1000'))}" alt="${esc(c.name)}">` : '<div class="pic">Imagen solo en la página oficial</div>'}</div><div class="info"><div><a href="#/chinaset/${g}/${c.set_id}">${esc(c.set_name)}</a><h1>${esc(c.name)}</h1></div>
      <section>${c.same ? '<p class="mute">Imagen de la versión en inglés de esta misma carta.</p>' : ''}${c.ref == null ? '<p>No tenemos un precio confiable para esta versión china. Revisa a cuánto se ha vendido:</p>' : `<div class="vals"><div class="now">${usd(c.ref)}</div><div class="now2">${alt(c.ref)}</div></div>${curBar()}<p class="mute curnote">${curNote()}</p><p class="note">Es el precio de la versión en inglés en TCGplayer. La china puede valer más o menos.</p>`}
        <div class="row"><a class="btn" href="https://www.ebay.com/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1" target="_blank" rel="noopener">Ver ventas en eBay</a><a class="btn alt" href="${pk ? cnPrices(c.code) : 'https://www.pricecharting.com/search-products?type=prices&q=' + q}" target="_blank" rel="noopener">${pk ? 'Precios en PriceCharting' : 'Buscar en PriceCharting'}</a>${https(c.official) ? `<a class="btn alt" href="${esc(c.official)}" target="_blank" rel="noopener noreferrer">Ver imagen oficial china</a>` : ''}</div></section>
      <section><h2>Información</h2><dl><dt>Edición</dt><dd>China (chino simplificado)</dd><dt>Colección</dt><dd>${esc(c.set_name)}</dd><dt>Colección en chino</dt><dd lang="zh">${esc(c.set_cn)}</dd>${c.name_cn ? `<dt>Nombre en chino</dt><dd lang="zh">${esc(c.name_cn)}</dd>` : ''}${c.number ? `<dt>Número</dt><dd>${esc(c.number)}</dd>` : ''}${c.rarity ? `<dt>Rareza</dt><dd>${esc(c.rarity)}</dd>` : ''}${c.day ? `<dt>Lanzamiento</dt><dd>${day(c.day)}</dd>` : ''}</dl></section></div></div>`;
  },
  async inicio() {
    const top = await Promise.all(BRANDS.map(b => api(`cards?game=${b.def}&tier=3`).catch(() => ({ cards: [] }))));
    const pick = top.map(t => t.cards.find(c => c.img));
    const fan = [[-13, -78], [0, 0], [13, 78]];
    app.innerHTML = `<section class="hero" aria-roledescription="carrusel" aria-label="Destacados"><div class="slides"><div class="slide on"><div class="in"><div class="txt"><h1>Escanea tu carta y mira cuánto vale</h1><p>Pokémon, One Piece y Magic, con precios de TCGplayer.</p>
      <form class="search"><input id="hq" type="search" aria-label="Buscar carta" placeholder="Nombre o número, p. ej. Charizard"><button class="btn inv">Buscar</button></form>
      <div><a class="btn inv" href="#/escanear">Escanear carta</a></div></div>
      <div class="fan">${pick.map((c, i) => c ? `<a href="#/carta/${c.id}/${BRANDS[i].def}" style="--r:${fan[i][0]}deg;--x:${fan[i][1]}px"><img src="${esc(c.img.replace('_200w', '_in_1000x1000'))}" alt="${esc(c.name)}"></a>` : '').join('')}</div></div></div>${BRANDS.map(b => `<div class="slide s-${b.id}" data-next="${b.def}" hidden></div>`).join('')}</div><div class="ctl" hidden></div></section>
      <div class="wrap"><h2>Todas las expansiones</h2><div class="games">${BRANDS.map((b, i) => `<a href="#/juego/${b.def}/sets">${fanHtml(top[i].cards.slice(0, 3).map(c => c.img))}<span>${b.name}<small class="mute" data-c="${b.def}">Ver expansiones</small></span></a>`).join('')}</div>
      <h2>Comunes, raras, exclusivas y sellado</h2><div class="menu">${BRANDS.map((b, i) => `<details name="juego"><summary>${top[i].cards[1] ? `<img src="${esc(https(top[i].cards[1].img))}" alt="">` : ''}<span>${b.name}<small class="mute">${i ? 'Inglés' : 'Inglés, japonés y exclusivas'}</small></span></summary>${b.id === 'pokemon' ? LANGS.map(([k, n]) => `<details name="idioma"><summary>${n}</summary>${options(k)}</details>`).join('') + `<details name="idioma"><summary>${REGION}</summary><div class="opts">${REGIONS.map(([k, n]) => link(n, '#/juego/pokemon-en/region/' + k)).join('')}</div></details>` : options(b.def)}</details>`).join('')}</div>
      ${BRANDS.map(b => `<h2>Lo último de ${b.name}</h2><div class="tiles" data-g="${b.def}"></div>`).join('')}</div>`;
    $('.search').onsubmit = async e => { // abre el juego con mas resultados
      e.preventDefault(); const q = encodeURIComponent($('#hq').value.trim());
      const n = await Promise.all(BRANDS.map(b => api(`cards?game=${b.def}&q=${q}`).then(r => r.total).catch(() => 0)));
      location.hash = `#/buscar/${BRANDS[n.indexOf(Math.max(...n))].def}/${q}`;
    };
    const hero = $('.hero');
    Promise.all([...app.querySelectorAll('.tiles')].map(el => api('sets?game=' + el.dataset.g).then(s => { nextSlide($(`[data-next="${el.dataset.g}"]`, hero), s, el.dataset.g); const n = $(`[data-c="${el.dataset.g}"]`); if (n) n.textContent = `${s.length} expansiones`; el.innerHTML = s.filter(x => x.published && x.published <= today() && x.n > 20).slice(0, 4).map(x => setHtml(x, el.dataset.g)).join(''); }).catch(() => {}))).then(() => carousel(hero));
  },

  async juego(g = 'pokemon-en', tab = 'sets', sub = '') {
    const b = brandOf(g), tabs = [['sets', 'Expansiones'], ['1', 'Comunes'], ['2', 'Raras'], ['3', 'Exclusivas'], ['region', 'Otra región y promos'], ['sellado', 'Producto sellado']];
    app.innerHTML = `<div class="wrap"><h1>${b.name}</h1>${langBar(g, tab)}
      ${b.id === 'pokemon' && tab === 'region' ? '' : `<div class="seg" role="group" aria-label="Sección">${tabs.filter(([k]) => k !== 'region' || b.id !== 'pokemon').map(([k, n]) => link(n, `#/juego/${g}/${k}`, k === tab)).join('')}</div>`}${esNote(g)}<div id="body">Cargando…</div></div>`;
    const el = $('#body'); showTabs();
    if (TIERS[tab]) return cardList(el, g, { tier: tab });
    if (tab === 'sellado') return sealed(el, g, {});
    if (tab === 'region' && b.id !== 'magic') {
      sub ||= 'promos';
      el.innerHTML = `<div class="seg" role="group" aria-label="Región">${REGIONS.map(([k, n]) => link(n, `#/juego/${g}/region/${k}`, k === sub)).join('')}</div><div id="reg" style="margin-top:14px">Cargando…</div>`; showTabs();
      if (sub === 'china' && b.id === 'onepiece') return cnHome($('#reg'));
      if (sub === 'china') return cnPokemon($('#reg'));
      if (b.id === 'onepiece') {
        if (sub !== 'japon') return setList($('#reg'), g, '&exclusive=1');
        $('#reg').innerHTML = '<p class="note">Cartas y sets de aniversario de la edición japonesa que TCGplayer vende con precio propio.</p><div id="jl" style="margin-top:14px"></div>';
        return cardList($('#jl'), g, { japan: 1 });
      }
      return setList($('#reg'), sub === 'japon' ? 'pokemon-ja' : 'pokemon-en', '&exclusive=1');
    }
    return setList(el, g, tab === 'region' ? '&exclusive=1' : '');
  },

  async set(g, id) {
    const s = (await api('sets?game=' + g)).find(x => x.id === Number(id));
    if (!s) throw new Error('No encontramos esa expansión.');
    let tier = s.n ? '' : 'sellado'; // anunciada, sin cartas todavia
    app.innerHTML = `<div class="wrap"><div><a href="#/juego/${g}">${brandOf(g).name}</a></div><h1>${esc(s.name)}</h1><p class="mute">${s.published ? day(s.published) + ' · ' : ''}${s.n ? s.n.toLocaleString('es') + ' cartas' : 'Cartas por anunciar'}${s.own != null && s.n ? ` · Tienes ${s.own.toLocaleString('es')}` : ''}</p>${counts(s.published) ? countHtml(s.published) : ''}${progress(s)}
      <div class="seg" id="tiers"><button data-t="" aria-pressed="${!!s.n}">Todas</button>${Object.entries(TIERS).map(([k, n]) => `<button data-t="${k}" aria-pressed="false">${n}</button>`).join('')}<button data-t="sellado" aria-pressed="${!s.n}">Producto sellado</button></div>${esNote(g)}<div id="body"></div></div>`;
    const show = () => cardList($('#body'), g, { set: id, ...(tier === 'sellado' ? { kind: 'all' } : tier && { tier }) });
    $('#tiers').onclick = e => { const b = e.target.closest('button'); if (!b) return; tier = b.dataset.t; for (const x of $('#tiers').children) x.setAttribute('aria-pressed', x === b); show(); };
    await show();
  },

  async china(id) {
    const s = await api('china?set=' + encodeURIComponent(id));
    app.innerHTML = `<div class="wrap"><div><a href="#/juego/pokemon-en/region/china">Pokémon China</a></div><h1>${esc(s.name)}</h1><p class="note">El precio y la imagen son de la versión japonesa de la misma carta. La versión en chino puede valer más o menos.</p>${curBar()}
      <div class="cards">${s.cards.map(c => `<${c.id ? `a href="#/carta/${c.id}/pokemon-ja"` : 'div class="it"'}><div class="pic">${https(c.img) ? `<img src="${esc(c.img)}" alt="" loading="lazy">` : 'Sin imagen'}</div><b>${esc(c.name)}</b><small class="mute"><span lang="zh">${esc(c.cn)}</span> · ${esc(c.number)}</small>${c.id ? `<span class="price">${usd(c.price)}${alt(c.price)}</span></a>` : '</div>'}`).join('')}</div></div>`;
  },

  async buscar(g = 'pokemon-en', q = '', what = 'cartas') {
    app.innerHTML = `<div class="wrap"><h1>Buscar</h1><form class="search"><input id="q" type="search" aria-label="Nombre o número de carta" placeholder="Nombre o número, p. ej. OP01-001" value="${esc(q)}"><button class="btn">Buscar</button></form>
      <div class="seg" role="group" aria-label="Juego">${[...LANGS.map(([k, n]) => [k, 'Pokémon ' + n.toLowerCase()]), ['onepiece', 'One Piece'], ['magic', 'Magic']].map(([k, n]) => link(n, `#/buscar/${k}/${encodeURIComponent(q)}${what === 'sellado' ? '/sellado' : ''}`, k === g)).join('')}</div>
      <div class="seg" role="group" aria-label="Qué buscar">${link('Cartas', `#/buscar/${g}/${encodeURIComponent(q)}`, what !== 'sellado')}${link('Producto sellado', `#/buscar/${g}/${encodeURIComponent(q)}/sellado`, what === 'sellado')}</div>${esNote(g)}<div id="body"></div></div>`;
    $('.search').onsubmit = e => { e.preventDefault(); location.hash = `#/buscar/${g}/${encodeURIComponent($('#q').value.trim())}${what === 'sellado' ? '/sellado' : ''}`; };
    if (what === 'sellado') return sealed($('#body'), g, q ? { q } : {});
    if (q) return cardList($('#body'), g, { q });
    $('#body').innerHTML = '<h2 style="margin-bottom:8px">O elige una expansión</h2><div id="sets">Cargando…</div>';
    await setList($('#sets'), g, '');
  },

  async carta(id, g) {
    let seen = 0, [c, ver] = await Promise.all([api('card?id=' + id), api('version').then(r => (seen = r.checked, r.v)).catch(() => null)]); g ||= gameOfCat(c.cat);
    const name = c.name, img = https((c.img || '').replace('_200w', '_in_1000x1000'));
    let sub = (c.prices.find(p => p.market != null && p.market === c.price) || c.prices.find(p => p.market != null) || c.prices[0])?.sub || 'Normal';
    const x = c.extra, facts = [['Producto', c.kind_name], ['Expansión', c.set_name], ['Número', c.number], ['Rareza', c.rarity], ['Lanzamiento', c.published && day(c.published)],
      ...[['Card Type', 'Tipo'], ['CardType', 'Tipo'], ['SubType', 'Tipo'], ['HP', 'HP'], ['Stage', 'Fase'], ['Color', 'Color'], ['Cost', 'Coste'], ['Power', 'Poder'], ['Life', 'Vida'], ['Counterplus', 'Counter'], ['Attribute', 'Atributo'], ['Subtypes', 'Tripulación'], ['P', 'Fuerza'], ['T', 'Resistencia']].map(([k, n]) => [n, x[k]])].filter(f => f[1]);
    app.innerHTML = `<div class="wrap detail"><div class="big">${img ? `<img src="${esc(img)}" alt="${esc(name)}">` : ''}</div><div class="info">
      <div><a href="#/set/${g}/${c.set_id}">${esc(c.set_name)}</a><h1>${esc(name)}</h1>${c.ref === 2 ? '<p class="mute">Foto de la página oficial de Bandai. El producto final puede variar.</p>' : c.ref === 4 ? '<p class="mute">Foto de esta misma carta en Expedition (124/165). La de muestra lleva la palabra "Sample" y tiene otro número.</p>' : c.ref === 3 ? '<p class="mute">Foto de la edición en inglés, con la misma ilustración. Esta versión está en otro idioma y su borde puede ser distinto.</p>' : c.ref ? '<p class="mute">Foto de esta misma carta en su edición normal. La del evento puede verse distinta; TCGplayer aún no publica su foto. El precio sí es el de la versión del evento.</p>' : ''}</div>
      <section>${c.prices.length > 1 ? `<div class="seg" id="subs">${c.prices.map(p => `<button data-s="${esc(p.sub)}">${esc(p.sub)}</button>`).join('')}</div>` : ''}<div class="vals"><div class="now"></div><div class="now2" id="n2"></div></div>${curBar()}<p class="mute curnote">${curNote()}</p><p><span class="mute"><span id="pk"></span> de TCGplayer<span id="pd"></span></span></p>${esNote(g)}
        <div class="row"><button class="btn" id="add">Guardar en mi colección</button>${https(c.url) ? `<a class="btn alt" href="${esc(c.url)}" target="_blank" rel="noopener">Ver en TCGplayer</a>` : ''}</div></section>
      <section><h2>Cómo va el precio</h2><div class="seg" id="rg" role="group" aria-label="Periodo"></div><p id="tr" aria-live="polite"></p><div class="chart"></div><dl id="st"></dl><p class="mute" id="lv"></p><p class="mute">Precio de mercado de TCGplayer, en dólares.</p></section>
      <section><h2>Dónde venderla</h2><p id="ask"></p><div class="sell"></div>
        <details class="promo"><summary><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z"/><path d="M8.500 12l2.500 2.500 4.500-5"/></svg><span><b>¿Vas a comprar o vender?</b>Esto te puede interesar: 5 tips para evitar estafas</span></summary><ul class="tips"><li><b>Pide fotos antes de verse.</b> Frente, reverso, esquinas y bordes, desde varios ángulos y con buena luz.</li><li><b>Queden donde haya gente.</b> Una plaza comercial, una tienda de cartas o un evento, de preferencia de día.</li><li><b>Si vale mucho, ve con alguien.</b> Para cartas o productos de valor alto, pide a otra persona que te acompañe.</li><li><b>Revisa el perfil o la página.</b> Mira su antigüedad, opiniones y ventas anteriores. Desconfía si te presionan o el precio es demasiado bueno.</li><li><b>Cuidado con las transferencias.</b> Si compras, no transfieras sin verificar a quién le pagas. Si vendes, entrega solo cuando veas el dinero en tu cuenta: una captura no basta.</li></ul></details></section>
      <section><h2>Información</h2><dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>
      ${c.versions.length ? `<section><h2>Otras versiones</h2><div class="cards">${c.versions.map(v => cardHtml(v, g)).join('')}</div></section>` : ''}</div></div>`;
    let months = 12;
    const live = () => { const m = Math.floor((Date.now() - seen) / 6e4); $('#lv').innerHTML = '<span class="dot"></span><b>Precio de TCGplayer' + (c.price_day ? ' del ' + day(c.price_day) : '') + '.</b> Se publica uno nuevo cada día y aparece aquí solo, sin recargar.' + (seen ? ' Última revisión: ' + (m < 1 ? 'ahora mismo' : m < 60 ? 'hace ' + m + ' min' : 'hace ' + Math.floor(m / 60) + ' h') + '.' : '') + (https(c.url) ? ' <a href="' + esc(c.url) + '" target="_blank" rel="noopener">Ver el precio de este momento en TCGplayer</a>' : ''); };
    // Solo periodos con precios que cubran mas de la mitad; el cambio compara el primero con el ultimo.
    const trend = h => {
      const last = h.at(-1), from = m => {
        const d = new Date(last.day + 'T12:00'); m ? d.setMonth(d.getMonth() - m) : d.setDate(d.getDate() - 7);
        // El historial omite los dias intermedios sin cambios: si el precio venia igual, se completa el inicio del periodo.
        const start = d.toLocaleDateString('sv'), i = h.findIndex(x => x.day >= start), prev = h[i - 1];
        return [...(prev && h[i].day > start && prev.market === h[i].market ? [{ ...prev, day: start }] : []), ...h.slice(i)];
      };
      const ok = last ? [[1, '1 mes'], [3, '3 meses'], [6, '6 meses'], [12, '1 año']].filter(([m]) => Date.parse(last.day) - Date.parse(from(m)[0].day) > m * 18 * 864e5) : [];
      ok.unshift([0, 'Actual']);
      if (!ok.some(x => x[0] === months)) months = ok.at(-1)[0];
      const part = last ? from(months) : [], a = months ? part[0] : part.at(-2), z = part.at(-1), el = $('#tr');
      $('#rg').innerHTML = ok.map(([m, n]) => '<button data-m="' + m + '" aria-pressed="' + (m === months) + '">' + n + '</button>').join('');
      $('#rg').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { months = Number(b.dataset.m); trend(h); $('#rg [data-m="' + months + '"]').focus(); } };
      if (a && z && a.day !== z.day && a.market) {
        const df = z.market - a.market, pc = Math.abs(df / a.market * 100), up = df >= .005, dn = df <= -.005;
        el.innerHTML = '<span class="delta ' + (up ? 'up' : dn ? 'down' : '') + '">' + (up ? '▲ Subió ' : dn ? '▼ Bajó ' : 'Sin cambios') + (up || dn ? usd(Math.abs(df)) + ' (' + pc.toFixed(pc < 10 ? 1 : 0) + ' %)' : '') + '</span> <span class="mute">del ' + day(a.day) + ' al ' + day(z.day) + '</span>';
        const v = part.map(x => x.market); $('#st').innerHTML = [[months ? 'Al inicio' : 'Antes', a.market], ['Ahora', z.market], ['Más bajo', Math.min(...v)], ['Más alto', Math.max(...v)]].map(([k, n]) => '<div><dt>' + k + '</dt><dd>' + usd(n) + '</dd></div>').join('');
      } else { el.textContent = ''; $('#st').innerHTML = ''; }
      $('#lv').hidden = !!months; live();
      $('.chart').style.setProperty('--trend', a && z && z.market - a.market <= -.005 ? 'var(--hot)' : 'var(--up)');
      chart($('.chart'), part);
    };
    const show = () => {
      const p = c.prices.find(p => p.sub === sub), v = p?.market ?? p?.mid ?? p?.low; $('#pd').textContent = c.price_day ? ', ' + day(c.price_day) : ''; const h = c.history.filter(h => h.sub === sub);
      $('.now').textContent = usd(v); $('#n2').innerHTML = alt(v); $('#pk').textContent = p?.market != null ? 'Precio de mercado' : p?.mid != null ? 'Sin ventas recientes: precio medio pedido' : 'Precio más bajo pedido';
      for (const b of app.querySelectorAll('#subs button')) b.setAttribute('aria-pressed', b.dataset.s === sub);
      trend(h);
      $('#ask').textContent = v ? `Orientativo: ${usd(v)} es ${p?.market != null ? 'el precio de mercado' : 'lo que piden los vendedores, no una venta real'}. Para venderla rápido, prueba cerca de ${usd(v * .85)}. Cuenta también comisiones, envío y ${c.kind ? 'que siga sellado' : 'estado de la carta'}.` : 'Sin precio de mercado: revisa ventas terminadas antes de publicarla.';
      const tcg = brandOf(g).name, S = { tcg: ['TCGplayer', c.url, 'Compradores de EE. UU.'], ebay: ['eBay', 'https://www.ebay.com/sl/sell', 'Alcance internacional, subasta o precio fijo'], cm: ['Cardmarket', 'https://www.cardmarket.com', 'Para vender desde Europa'], ml: ['Mercado Libre', 'https://www.mercadolibre.com', 'Latinoamérica'], fb: ['Facebook Marketplace', 'https://www.facebook.com/marketplace', 'Venta local, en persona'], gr: ['Grupos y comunidades de Facebook', 'https://www.facebook.com/search/groups/?q=' + encodeURIComponent('cartas ' + tcg), 'Coleccionistas de ' + tcg + ' que compran, venden y cambian'], baz: ['Bazares y eventos', 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('tienda de cartas ' + tcg), 'Bazares, torneos y tiendas de cartas cerca de ti'], fan: ['Fanatics Collect', 'https://www.fanaticscollect.com', 'Subastas de cartas de alto valor'] };
      const pick = v >= 200 ? ['ebay', 'fan', 'tcg', 'cm', 'ml', 'fb', 'gr', 'baz'] : v >= 10 ? ['tcg', 'ebay', 'ml', 'cm', 'fb', 'gr', 'baz'] : ['fb', 'gr', 'baz', 'ml', 'tcg', 'cm'];
      $('.sell').innerHTML = pick.map(k => S[k]).filter(s => https(s[1])).map(s => `<a href="${esc(s[1])}" target="_blank" rel="noopener"><b>${s[0]}</b><span class="mute">${s[2]}</span></a>`).join('');
    };
    $('#subs')?.addEventListener('click', e => { if (e.target.dataset.s) { sub = e.target.dataset.s; show(); } });
    $('#add').onclick = async () => { try { const r = await api('collection', { card: c.id, sub, delta: 1 }); toast(`Guardada. Tienes ${r.qty}.`); } catch (e) { toast(e.message); if (e.code === 401) location.hash = '#/cuenta'; } };
    show();
    // Mientras la ficha este abierta pregunta cada minuto si hay precios nuevos y, si los hay, repinta sin recargar.
    const mine = nav, check = async () => {
      if (mine !== nav) { clearInterval(timer); document.removeEventListener('visibilitychange', check); return; }
      if (document.hidden) return;
      try {
        const { v, checked } = await api('version'); if (mine !== nav) return; seen = checked;
        if (v === ver) return live();
        const old = c.prices.find(p => p.sub === sub)?.market, n = await api('card?id=' + id); if (mine !== nav) return;
        c = n; ver = v; show();
        const now = c.prices.find(p => p.sub === sub)?.market;
        if (old != null && now != null && old !== now) toast((now > old ? '▲ Subió' : '▼ Bajó') + ' de ' + usd(old) + ' a ' + usd(now) + '.');
      } catch { /* sin conexion: se reintenta en un minuto */ }
    };
    const timer = setInterval(check, 6e4); document.addEventListener('visibilitychange', check);
  },

  async escanear(g, brand) {
    // Primero el juego, luego el idioma y despues la camara
    const LG = { pokemon: [['pokemon-en', 'Inglés'], ['pokemon-ja', 'Otro idioma', 'Japonés, coreano, francés y más']], onepiece: [['onepiece', 'Inglés'], ['onepiece-ja', 'Japonés']], magic: [['magic', 'Inglés']] };
    const all = Object.values(LG).flat(), mode = all.find(x => x[0] === g);
    if (!mode) {
      const b = BRANDS.find(x => x.id === brand);
      const row = (href, name, sub) => `<a href="${href}"><span>${name}${sub ? `<small class="mute">${sub}</small>` : ''}</span></a>`;
      app.innerHTML = b ? `<div class="wrap"><div><a href="#/escanear">Cambiar de juego</a></div><h1>${b.name}: ¿en qué idioma está tu carta?</h1><div class="pick">${LG[b.id].map(([k, n, s]) => row('#/escanear/' + k, n, s)).join('')}</div></div>`
        : `<div class="wrap"><h1>¿Qué vas a escanear?</h1><div class="pick">${BRANDS.map(b => row(LG[b.id].length > 1 ? '#/escanear/elegir/' + b.id : '#/escanear/' + LG[b.id][0][0], b.name, LG[b.id].map(x => x[1]).join(', '))).join('')}</div></div>`;
      return;
    }
    const b = brandOf(g), mine = nav, cam = !!navigator.mediaDevices, magic = g === 'magic', HINT = 'Pon la carta dentro del recuadro';
    app.innerHTML = `<div class="wrap scan"><div class="scanhead"><h1>${b.name} <span class="mute">${mode[1].toLowerCase()}</span></h1><a href="${LG[b.id].length > 1 ? '#/escanear/elegir/' + b.id : '#/escanear'}">Cambiar</a></div>
      <div class="scanbox"><video playsinline muted></video><canvas hidden></canvas><div class="guide"></div><p>${cam ? 'Abriendo la cámara…' : 'Toma una foto de la carta, de frente y con buena luz'}</p></div>
      <div id="hit" aria-live="polite" hidden></div>
      <div class="row center"><button class="btn" id="cam" hidden>Activar cámara</button><label class="btn alt">Tomar foto<input data-photo type="file" accept="image/*" capture="environment" class="vh"></label><label class="btn alt">Elegir de galería<input data-photo type="file" accept="image/*" class="vh"></label></div>
      <div id="res" aria-live="polite"></div></div>`;
    const video = $('video'), msg = $('.scanbox p'), res = $('#res'), hit = $('#hit'), cv = $('.scanbox canvas'), here = () => mine === nav;
    let run = 0, shown = '';
    // Carta reconocida, abajo de la camara, con su valor
    const paint = cards => {
      const c = cards[0], more = cards.slice(1, 7), img = https(c.img), ref = g === 'onepiece-ja' || g === 'pokemon-ja' && c.cat === 3;
      hit.hidden = false;
      hit.innerHTML = `<div class="hitcard"><a href="#/carta/${c.id}/${c.cat === 3 && g === 'pokemon-ja' ? 'pokemon-en' : g}">${img ? `<img src="${esc(img)}" alt="">` : ''}<span><b>${esc(c.name)}</b><small class="mute">${esc([c.number, c.rarity].filter(Boolean).join(' · '))}<br>${esc(c.set_name)}</small><strong class="price">${usd(c.price)}${alt(c.price)}</strong>${ref ? '<small class="mute">Precio de la versión en inglés</small>' : ''}</span></a><button class="plus" data-add="${c.id}" aria-label="Agregar ${esc(c.name)} a mi colección">+</button></div>
        ${more.length ? `<p class="mute">¿No es esa? También puede ser:</p><div class="alts">${more.map(x => `<button data-alt="${x.id}">${https(x.img) ? `<img src="${esc(x.img)}" alt="">` : ''}<small>${esc(x.number || x.name)}</small><small>${usd(x.price)}</small></button>`).join('')}</div>` : ''}${curBar()}`;
      hit.onclick = e => { const x = e.target.closest('[data-alt]'); if (x) paint([cards.find(c => c.id === Number(x.dataset.alt)), ...cards.filter(c => c.id !== Number(x.dataset.alt))]); };
    };
    // Mira la camara sin parar. Muestra una carta solo cuando coincide con claridad o en varias miradas seguidas.
    const live = async () => {
      const me = ++run; let last = '', times = 0, fails = 0;
      while (here() && me === run) {
        if (document.hidden || !video.videoWidth) { await new Promise(r => setTimeout(r, 300)); continue; }
        try {
          let cards, sure;
          if (magic) {
            const hold = document.createElement('canvas'), r = await api('scan', { game: g, text: await readCard(video, true, hold, () => {}, g, true) });
            cards = r.cards.length > 1 ? await rankByLook(hold, r.cards) : r.cards; hold.hidden = true;
            sure = cards[0]?.score >= 2.2; if (!sure && !(cards[0]?.score >= 1.5)) cards = [];
          } else {
            const s = snap(video, true); cards = (await api('look?guided=1&game=' + g, s.blob)).cards;
            const top = cards[0], rival = cards.find(c => c.name !== top.name);
            sure = top?.look >= .78 && top.look - (rival?.look ?? 0) >= .05;
            if (!(top?.look >= .64)) cards = []; else if (top.look < .7) times -= .5;
            if (cards.length) cards = await sameArt(cards, s, g, shown);
          }
          if (!here() || me !== run) return;
          fails = 0;
          if (!cards.length) { last = ''; times = 0; if (msg.textContent !== HINT) msg.textContent = HINT; }
          else {
            const k = cards[0].name; times = k === last ? times + 1 : Math.min(times, 0) + 1; last = k;
            if (sure || times >= 2) { msg.textContent = 'Reconocida. Puedes poner otra carta'; const key = cards.map(c => c.id).join(); if (cards[0].id !== Number(shown.split(',')[0])) { shown = key; paint(cards); navigator.vibrate?.(40); } }
            else msg.textContent = 'No la muevas…';
          }
        } catch (e) { if (!here()) return; if (++fails > 2) msg.textContent = e.code ? e.message : 'Se perdió la conexión. Reintentando…'; await new Promise(r => setTimeout(r, 1000)); }
        await new Promise(r => setTimeout(r, 120));
      }
    };
    const open = async () => {
      try { await startCamera(video); if (!here()) return stopCamera(); cv.hidden = true; $('.guide').hidden = false; $('#cam').hidden = true; res.innerHTML = ''; shown = ''; msg.textContent = HINT; warmUp(); live(); }
      catch { if (!here()) return; $('#cam').hidden = false; msg.textContent = 'No se pudo abrir la cámara. Revisa el permiso o usa «Tomar foto».'; }
    };
    $('#cam').onclick = open;
    // Foto suelta: busca la carta en toda la imagen; si el dibujo no basta, lee el texto.
    const photo = async src => {
      run++; stopCamera(); hit.hidden = true; res.innerHTML = ''; $('.guide').hidden = true; msg.textContent = 'Buscando tu carta…';
      try {
        const s = snap(src, false); cv.width = s.full.width; cv.height = s.full.height; cv.getContext('2d').drawImage(s.full, 0, 0); cv.hidden = false;
        let cards = magic ? [] : (await api('look?game=' + g, s.blob)).cards;
        if (cards[0]?.look >= .62) cards = await sameArt(cards, s, g, '');
        else {
          const r = await api('scan', { game: g, text: await readCard(src, false, cv, m => { if (here()) msg.textContent = m; }, g) });
          cards = r.cards.length > 1 ? await rankByLook(cv, r.cards) : r.cards;
        }
        if (!here()) return;
        $('#cam').hidden = !cam; $('#cam').textContent = 'Volver a la cámara'; msg.textContent = cards.length ? 'Listo' : 'No reconocimos la carta';
        if (cards.length) { paint(cards); hit.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        else res.innerHTML = `<p class="note">Acércate más, evita los reflejos y comprueba el juego y el idioma. También puedes <a href="#/buscar/${g}">buscarla por nombre o número</a>.</p>`;
      } catch (e) { console.error(e); if (here()) { msg.textContent = 'No se pudo leer la imagen. Prueba con otra foto.'; $('#cam').hidden = !cam; } }
    };
    for (const i of app.querySelectorAll('[data-photo]')) i.onchange = async () => {
      const f = i.files[0]; i.value = ''; if (!f) return;
      const b = await createImageBitmap(f).catch(() => null);
      if (b) photo(b); else msg.textContent = 'No se pudo abrir esa imagen. Prueba con otra foto.';
    };
    if (cam) open();
  },

  async coleccion(id) {
    if (!me) { app.innerHTML = '<div class="wrap"><h1>Tus colecciones</h1><p>Inicia sesión para guardar cartas y ver cuánto valen en total.</p><div><a class="btn" href="#/cuenta">Iniciar sesión</a></div></div>'; return; }
    const r = await api('collection'), b = BRANDS.find(x => x.id === id);
    if (!b) {
      app.innerHTML = '<div class="wrap"><h1>Tus colecciones</h1><div><div class="now">' + usd(r.total) + '</div>' + alt(r.total) + '<p class="mute">Valor total según TCGplayer</p></div>' + curBar() + '<div class="games">' + BRANDS.map(x => { const p = partOf(r.cards, x); return '<a href="#/coleccion/' + x.id + '">' + fanHtml(p.cards.map(c => c.img)) + '<span>Colección ' + x.name + '<small class="mute">' + countText(p.n) + '</small></span><strong class="price">' + usd(p.total) + alt(p.total) + '</strong></a>'; }).join('') + '</div>' + (local ? '<h2>Copia de seguridad</h2><p>Tu colección se guarda solo en ' + (window.Carti ? 'este teléfono' : 'esta PC') + '. Guarda una copia de vez en cuando para no perderla o para llevarla a otro equipo.</p><div class="row"><button class="btn alt" id="bk">Guardar copia</button><label class="btn alt">Restaurar copia<input id="rs" type="file" accept=".json,application/json" class="vh"></label></div>' : '') + '</div>';
      if (local) backup();
      return;
    }
    const { cards, total, n } = partOf(r.cards, b);
    app.innerHTML = `<div class="wrap"><div class="seg" role="group" aria-label="Colecciones">${link('Todas', '#/coleccion')}${BRANDS.map(x => link(x.name, '#/coleccion/' + x.id, x === b)).join('')}</div><h1>Colección ${b.name}</h1><div><div class="now">${usd(total)}</div>${alt(total)}<p class="mute">${countText(n)} · valor según TCGplayer</p></div>${curBar()}
      <div class="row"><a class="btn" href="#/buscar/${b.def}">Agregar cartas</a><a class="btn alt" href="#/escanear/elegir/${b.id}">Escanear para agregar</a></div>
      ${cards.length ? '<div class="cards">' + cards.map((c, i) => '<div>' + cardHtml({ ...c, price: c.value }, gameOfCat(c.cat)) + '<small class="mute">' + esc(c.sub) + '</small><div class="qty"><button data-i="' + i + '" data-d="-1" aria-label="Quitar una">−</button><b>' + c.qty + '</b><button data-i="' + i + '" data-d="1" aria-label="Añadir una">+</button></div></div>').join('') + '</div>' : '<p>Aún no has agregado cartas de ' + b.name + '.</p>'}</div>`;
    app.onclick = async e => { const x = e.target.closest('[data-d]'); if (!x) return; const c = cards[x.dataset.i]; try { await api('collection', { card: c.id, sub: c.sub, delta: Number(x.dataset.d) }); await views.coleccion(id); } catch (y) { toast(y.message); } };
  },

  proyecto() {
    app.innerHTML = `<div class="wrap about"><h1>Sobre el proyecto</h1>
      <p class="lead">Cartiprecio TCG es un proyecto sin fines de lucro, hecho por una sola persona y pensado para Latinoamérica.</p>
      <h2>Cómo nace</h2>
      <p>Al buscar páginas para saber cuánto vale una carta, vi que muchas están enfocadas en el mercado estadounidense. Hacía falta una opción en español, pensada para quienes vivimos este pasatiempo en Latinoamérica.</p>
      <p>Así surgió Cartiprecio TCG: para ampliar las opciones de quienes quieren conocer el valor de sus cartas de Pokémon, One Piece y Magic.</p>
      <h2>Para quién es</h2>
      <ul><li><b>Coleccionistas</b> que quieren llevar el control de sus cartas y ver cómo cambia su valor.</li><li><b>Jugadores</b> que buscan una carta o quieren saber cuánto cuesta antes de comprarla o cambiarla.</li><li><b>Cualquier persona</b> que encontró una carta y se pregunta si vale algo.</li></ul>
      <h2>Quién está detrás</h2>
      <p>Hola, me llamo <b>Alex Zambrano</b> y, como a muchos de ustedes, me gusta el coleccionismo de cartas.</p>
      <p>Quise hacer esta aplicación, para celulares Android y para computadora, sin fines de lucro y enfocada en Latinoamérica. Ya existen otras, pero quiero que la gente de estos lados tenga más opciones, y esta la hago con mucha pasión y entusiasmo.</p>
      <p>Está totalmente en español, y una de sus grandes diferencias es que aquí puedes ver el precio en dólares y, de forma automática, su equivalente en pesos mexicanos, colombianos, argentinos y chilenos. Por el momento son estas monedas; en futuras actualizaciones iré incluyendo otras, ya que voy puliendo y mejorando la app en mis ratos libres.</p>
      <p>No soy un programador experto. Con ayuda de Claude y algunas ideas que ya tenía en mente, pude hacer realidad este proyecto, en el que llevo cierto tiempo trabajando.</p>
      <p>Gracias por usar Cartiprecio TCG y ser parte de sus inicios.</p>
      <h2>Síguenos en nuestras redes oficiales</h2>
      <p>Ahí encontrarás contenido de TCG y las novedades de la app.</p>
      <div class="redes"><a href="https://www.instagram.com/cartipreciotcg" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17" cy="7" r=".6"/></svg><span><b>Instagram</b><small>@cartipreciotcg</small></span></a><a href="https://www.youtube.com/@CartiprecioTCG" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/></svg><span><b>YouTube</b><small>@CartiprecioTCG</small></span></a></div>
      <div class="row"><a class="btn" href="#/escanear">Escanear una carta</a><a class="btn alt" href="#/buscar">Buscar cartas</a></div>
      ${local ? '<h2>Tu privacidad</h2><p><b>Tu información se queda en tu dispositivo.</b> Tu colección se guarda solo en tu computadora o en tu celular, y no se comparte con nadie. No necesitas crear una cuenta y no hay rastreadores.</p><p><b>Tus fotos tampoco se envían.</b> Cuando escaneas una carta, la foto se compara dentro de tu propio dispositivo, tanto en la computadora como en Android.</p><p><b>Para qué usa internet.</b> Solo para buscar actualizaciones, cargar las imágenes de las cartas y consultar el tipo de cambio.</p><p><b>Sin anuncios ni pagos.</b> Uno de mis objetivos es que la aplicación no tenga anuncios, suscripciones ni ningún tipo de cobro. Está hecha para la comunidad del TCG: coleccionistas, vendedores y jugadores.</p>' : ''}
      <p class="mute" style="font-size:14px">Proyecto independiente, sin relación oficial con TCGplayer ni con las marcas Pokémon, One Piece o Magic: The Gathering. Los precios son una referencia.</p><p class="mute" lang="en" style="font-size:14px">This product uses TCGplayer data but is not endorsed or certified by TCGplayer.</p>${local ? `<p class="mute" style="font-size:14px">Versión ${esc(version)}</p>` : ''}</div>`;
  },

  async cuenta() {
    if (me) {
      const r = await api('collection');
      app.innerHTML = `<div class="wrap"><h1>Tu perfil</h1><div class="banner">${me.banner ? `<img src="/banner?${me.banner}" alt="Tu portada">` : ''}</div><div class="me">${avatarHtml()}<div><h2>${esc(me.name)}</h2><p class="mute">${esc(me.contact)}</p>
        </div></div>
        <div class="pics">${[['avatar', 'Foto de perfil'], ['banner', 'Portada']].map(([k, n]) => `<div><b>${n}</b><div class="row"><label class="btn alt">${me[k] ? 'Cambiar' : 'Subir'}<input type="file" data-up="${k}" aria-label="${me[k] ? 'Cambiar' : 'Subir'} ${n.toLowerCase()}" accept="image/*" class="vh"></label>${me[k] ? `<button class="btn alt" data-rm="${k}" aria-label="Quitar ${n.toLowerCase()}">Quitar</button>` : ''}</div></div>`).join('')}</div>
        <p class="mute">Puedes usar una imagen fija o un GIF con movimiento. Máximo para GIF: 5 MB en la foto y 10 MB en la portada.</p>
        <form class="form"><label>Nombre que se muestra<input id="nm" type="text" maxlength="40" autocomplete="nickname" value="${esc(me.display)}" placeholder="Tu nombre o apodo"></label><button class="btn">Guardar nombre</button></form>
        <h2>Tus colecciones</h2><div class="sell">${BRANDS.map(b => { const p = partOf(r.cards, b); return '<a href="#/coleccion/' + b.id + '"><b>Colección ' + b.name + '</b><span>' + usd(p.total) + '<small class="mute"> · ' + countText(p.n) + '</small></span></a>'; }).join('')}</div>
        <div><button class="btn alt" id="out">Cerrar sesión</button></div></div>`;
      const save = async (path, data, ok) => { try { me = (await api(path, data)).user; paintMe(); toast(ok); await views.cuenta(); } catch (e) { toast(e.message); } };
      $('.form').onsubmit = e => { e.preventDefault(); save('profile', { name: $('#nm').value }, 'Nombre guardado.'); };
      for (const i of app.querySelectorAll('[data-up]')) i.onchange = async () => {
        const f = i.files[0], k = i.dataset.up; i.value = ''; if (!f) return; let img;
        try { img = await prepare(f, k); } catch { return toast('No se pudo abrir esa imagen. Prueba con JPG, PNG, WebP o GIF.'); }
        const max = k === 'avatar' ? 5 : 10; if (img.size > max * 1e6) return toast('Ese archivo pesa ' + (img.size / 1e6).toFixed(1) + ' MB. El máximo es ' + max + ' MB.');
        toast('Subiendo…'); save('image?kind=' + k, img, 'Imagen guardada.');
      };
      for (const b of app.querySelectorAll('[data-rm]')) b.onclick = () => save('image/remove', { kind: b.dataset.rm }, 'Imagen quitada.');
      $('#out').onclick = async () => { await api('logout', {}); me = null; paintMe(); views.cuenta(); }; return;
    }
    app.innerHTML = `<div class="wrap"><h1>Iniciar sesión</h1><p>Escribe tu correo o teléfono y te damos un código para entrar. Si es tu primera vez, la cuenta se crea sola.</p>
      <form class="form"><label>Correo o teléfono<input id="to" type="text" autocomplete="email" placeholder="nombre@gmail.com o +52…" required></label><label id="cl" hidden>Código de 6 dígitos<input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label><p class="note" id="test" hidden></p>
        <p class="err" role="alert"></p><button class="btn">Continuar</button></form></div>`;
    let sent = false;
    $('.form').onsubmit = async e => {
      e.preventDefault(); const b = $('.form .btn'); b.disabled = true; $('.err').textContent = '';
      try {
        if (!sent) { const r = await api('code/send', { to: $('#to').value }); sent = true; $('#to').readOnly = true; $('#cl').hidden = false; $('#test').hidden = !r.test; $('#test').textContent = r.demo ? `Modo de prueba: todavía no se envían correos ni SMS. Tu código es ${r.demo}.` : r.onPc ? 'Modo de prueba: el código aparece en la pantalla de tu PC.' : 'Modo de prueba: todavía no se envían correos ni SMS. El código aparece en la ventana donde corre el servidor.'; b.textContent = 'Entrar'; $('#code').focus(); }
        else { const r = await api('code/verify', { to: $('#to').value, code: $('#code').value }); me = r.user; paintMe(); location.hash = '#/coleccion'; }
      } catch (x) { $('.err').textContent = x.message; }
      b.disabled = false;
    };
  },
};

// ---------- Perfil y colecciones ----------
const countText = n => n ? n.toLocaleString('es') + (n === 1 ? ' artículo' : ' artículos') : 'Vacía';
const partOf = (all, b) => { const cards = all.filter(c => brandOf(gameOfCat(c.cat)) === b); return { cards, n: cards.reduce((s, c) => s + c.qty, 0), total: cards.reduce((s, c) => s + (c.value || 0) * c.qty, 0) }; };
const avatarHtml = () => me.avatar ? '<img class="av" src="/avatar?' + me.avatar + '" alt="Tu imagen de perfil">' : '<span class="av" aria-hidden="true">' + esc([...me.name][0].toUpperCase()) + '</span>';
// Version oficial: la coleccion se guarda y se recupera con un archivo, sin cuentas.
function backup() {
  $('#bk').onclick = async () => { try { const name = 'Cartiprecio coleccion ' + today() + '.json', text = JSON.stringify(await api('backup'), null, 1); if (window.Carti) return Carti.guardar(name, text); const u = URL.createObjectURL(new Blob([text], { type: 'application/json' })); Object.assign(document.createElement('a'), { href: u, download: name }).click(); setTimeout(() => URL.revokeObjectURL(u), 6e4); } catch (e) { toast(e.message); } };
  $('#rs').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; let d;
    try { d = JSON.parse(await f.text()); } catch { return toast('Ese archivo no es una copia de Cartiprecio TCG.'); }
    try { const r = await api('restore', d); toast(r.n === 1 ? 'Se restauró 1 carta.' : 'Se restauraron ' + r.n.toLocaleString('es') + ' cartas.'); await views.coleccion(); } catch (x) { toast(x.message); }
  };
}
function paintMe() {
  if (local) return;
  const a = $('#nav [data-r=cuenta]'); $('.av', a)?.remove(); $('svg', a).toggleAttribute('hidden', !!me);
  if (me) { a.insertAdjacentHTML('afterbegin', avatarHtml()); $('.av', a).alt = ''; }
}
// Una imagen fija se recorta al centro y se reduce. Una animada se deja igual, porque al recortarla perderia el movimiento.
async function prepare(file, kind) {
  const b = await createImageBitmap(file), h = new Uint8Array(await file.slice(0, 64).arrayBuffer()), s = String.fromCharCode(...h);
  if (s.startsWith('GIF8')) return new Blob([file], { type: 'image/gif' });
  if (s.startsWith('RIFF') && s.slice(8, 16) === 'WEBPVP8X' && h[20] & 2) return new Blob([file], { type: 'image/webp' });
  const [W, H] = kind === 'avatar' ? [320, 320] : [1500, 500], c = document.createElement('canvas'), k = Math.max(W / b.width, H / b.height); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.imageSmoothingQuality = 'high';
  x.drawImage(b, (W - b.width * k) / 2, (H - b.height * k) / 2, b.width * k, b.height * k);
  return new Promise((ok, no) => c.toBlob(r => r ? ok(r) : no(), 'image/jpeg', .88));
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-add]'); if (!b) return; b.disabled = true;
  try { const r = await api('collection', { card: Number(b.dataset.add), delta: 1 }); b.textContent = '✓'; b.classList.add('on'); toast('Agregada a tu colección. Tienes ' + r.qty + '.'); setTimeout(() => { b.textContent = '+'; b.classList.remove('on'); }, 1600); }
  catch (x) { toast(x.message); if (x.code === 401) location.hash = '#/cuenta'; }
  b.disabled = false;
});

async function sealed(el, g, params) {
  const kinds = await api('kinds?game=' + g);
  el.innerHTML = `<div class="seg" id="kinds" role="group" aria-label="Tipo de producto"><button data-k="all" aria-pressed="true">Todo</button>${kinds.map(k => `<button data-k="${k.id}" aria-pressed="false">${esc(k.name)}</button>`).join('')}</div><div id="sl" style="margin-top:14px"></div>`;
  $('#kinds', el).onclick = e => { const b = e.target.closest('button'); if (!b) return; for (const x of $('#kinds', el).children) x.setAttribute('aria-pressed', x === b); cardList($('#sl', el), g, { ...params, kind: b.dataset.k }); };
  await cardList($('#sl', el), g, { ...params, kind: 'all' });
}

async function setList(el, g, extra) {
  const s = await api(`sets?game=${g}${extra}`);
  el.innerHTML = '<div class="setbar"><input id="fs" type="search" aria-label="Buscar expansión" placeholder="Buscar entre ' + s.length + ' expansiones"><select id="so" aria-label="Orden"><option value="">Más nuevas primero</option><option value="1">Más antiguas primero</option></select></div><section id="new"><h2>Últimas expansiones</h2><div class="tiles"></div></section><nav class="rail" aria-label="Épocas"></nav><div id="ls"></div>';
  const rail = $('.rail', el), box = $('#ls', el), fresh = s.filter(x => x.published && x.published <= today() && x.n).slice(0, 6);
  $('#new .tiles', el).innerHTML = fresh.map(x => setHtml(x, g)).join('');
  const draw = () => {
    const f = $('#fs', el).value.trim().toLowerCase(), by = new Map(), dated = s.filter(x => x.published);
    for (const x of $('#so', el).value ? [...dated.reverse(), ...s.filter(x => !x.published)] : s) if ((x.name + ' ' + (x.name_es || '') + ' ' + x.abbr).toLowerCase().includes(f)) { const e = eraOf(x, g); by.has(e) ? by.get(e).push(x) : by.set(e, [x]); }
    const span = a => { const y = a.map(x => x.published.slice(0, 4)).filter(Boolean).sort(); return !y.length || y[0] === y.at(-1) ? y[0] ?? '' : y[0] + '–' + y.at(-1); };
    $('#new', el).hidden = !!f || !!$('#so', el).value || fresh.length < 6 || s.length < 20;
    rail.hidden = by.size < 2;
    rail.innerHTML = [...by].map(([e, a], i) => '<button data-e="' + i + '"><b>' + esc(e) + '</b>' + (span(a) === e ? a.length + ' sets' : span(a) || a.length + ' sets') + '</button>').join('');
    box.innerHTML = [...by].map(([e, a]) => '<section class="era"><h2>' + esc(e) + '</h2><p class="mute">' + [span(a) === e ? '' : span(a), a.length + (a.length === 1 ? ' expansión' : ' expansiones')].filter(Boolean).join(' · ') + '</p><div class="tiles">' + a.map(x => setHtml(x, g)).join('') + '</div></section>').join('') || '<p style="margin-top:16px">Ninguna expansión coincide.</p>';
    mark();
  };
  let at = -1;
  const mark = () => {
    if (!rail.isConnected) return removeEventListener('scroll', mark);
    const line = rail.offsetHeight + 40, secs = [...box.querySelectorAll('.era')]; let i = Math.max(0, secs.findLastIndex(x => x.getBoundingClientRect().top <= line));
    if (secs.length && scrollY + innerHeight >= document.documentElement.scrollHeight - 2 && scrollY > 0) i = secs.length - 1;
    [...rail.children].forEach((b, k) => k === i ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
    const b = rail.children[i]; if (b && i !== at) rail.scrollTo({ left: b.offsetLeft - (rail.clientWidth - b.offsetWidth) / 2 }); at = i;
  };
  rail.onclick = e => { const b = e.target.closest('[data-e]'); if (b) scrollTo({ top: box.children[b.dataset.e].getBoundingClientRect().top + scrollY - rail.offsetHeight - 14 }); mark(); };
  addEventListener('scroll', mark, { passive: true });
  $('#fs', el).oninput = $('#so', el).onchange = draw; draw();
}
function chart(el, h) {
  el.ro?.disconnect();
  if (h.length < 2) { el.innerHTML = '<p class="mute">Aún no hay suficiente historial para esta versión.</p>'; return; }
  el.innerHTML = '<svg role="img"></svg><div class="tip" hidden></div>';
  const svg = $('svg', el), tip = $('.tip', el), H = 220, t = h.map(p => Date.parse(p.day + 'T12:00')), v = h.map(p => p.market);
  svg.setAttribute('aria-label', `De ${usd(v[0])} el ${day(h[0].day)} a ${usd(v.at(-1))} el ${day(h.at(-1).day)}`);
  const lo = Math.min(...v), hi = Math.max(...v), pad = (hi - lo || hi || 1) * .12, a = Math.max(0, lo - pad), b = hi + pad;
  const draw = () => {
    const W = el.clientWidth, L = 4, R = W - 74, X = i => L + (t[i] - t[0]) / (t.at(-1) - t[0]) * (R - L), Y = n => 12 + (b - n) / (b - a) * (H - 46);
    const pts = v.map((n, i) => `${X(i).toFixed(1)},${Y(n).toFixed(1)}`).join(' '), mon = i => new Date(t[i]).toLocaleDateString('es', t.at(-1) - t[0] < 1e10 ? { day: 'numeric', month: 'short' } : { month: 'short', year: '2-digit' });
    const ticks = hi === lo ? [hi] : [hi, (hi + lo) / 2, lo];
    svg.innerHTML = `${ticks.map(n => `<line x1="${L}" x2="${R}" y1="${Y(n)}" y2="${Y(n)}" stroke="var(--line)"/><text x="${R + 8}" y="${Y(n) + 4}">${usd(n)}</text>`).join('')}
      <polyline points="${pts}" fill="none" stroke="var(--trend,var(--link))" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${v.length < 10 ? v.map((n, i) => `<circle cx="${X(i)}" cy="${Y(n)}" r="3" fill="var(--trend,var(--link))"/>`).join('') : ''}<circle cx="${X(v.length - 1)}" cy="${Y(v.at(-1))}" r="4.5" fill="var(--trend,var(--link))"/>
      <text x="${L}" y="${H - 6}">${mon(0)}</text><text x="${R}" y="${H - 6}" text-anchor="end">${mon(t.length - 1)}</text><g class="hv"></g>`;
    svg.onpointermove = e => {
      const x = e.clientX - svg.getBoundingClientRect().left; let i = 0; t.forEach((_, k) => { if (Math.abs(X(k) - x) < Math.abs(X(i) - x)) i = k; });
      $('.hv', svg).innerHTML = `<line x1="${X(i)}" x2="${X(i)}" y1="8" y2="${H - 30}" stroke="var(--mute)"/><circle cx="${X(i)}" cy="${Y(v[i])}" r="5" fill="var(--trend,var(--link))" stroke="var(--bg)" stroke-width="2"/>`;
      tip.hidden = false; tip.textContent = `${usd(v[i])} · ${day(h[i].day)}`; tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, X(i) - tip.offsetWidth / 2)) + 'px';
    };
    svg.onpointerleave = () => { tip.hidden = true; $('.hv', svg).innerHTML = ''; };
  };
  draw(); el.ro = new ResizeObserver(draw); el.ro.observe(el);
}

let nav = 0;
async function route() {
  const n = ++nav; stopCamera(); app.onclick = null;
  const [v = 'inicio', ...args] = location.hash.replace(/^#\/?/, '').split('/').filter((x, i) => x || i).map(decodeURIComponent).map(x => x === 'pokemon-es' ? 'pokemon-en' : x); // enlaces guardados de la antigua seccion en español
  const name = views[v || 'inicio'] ? v || 'inicio' : 'inicio';
  for (const a of document.querySelectorAll('#nav a')) if (a.dataset.r === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  if ($('#back')) $('#back').disabled = name === 'inicio';
  scrollTo(0, 0);
  try { await views[name](...args.map(a => a || undefined)); }
  catch (e) { console.error(e); if (n === nav) app.innerHTML = `<div class="wrap"><h1>No se pudo cargar</h1><p>${esc(e.message)}</p><div><a class="btn" href="#/">Ir al inicio</a></div></div>`; }
}
addEventListener('hashchange', route);
api('rates').then(r => { rates = r; paintMoney(); }).catch(() => {});
{ const r = await api('me').catch(() => ({})); me = r.user ?? null; local = !!r.local; version = r.version || ''; }
if (local) { // version oficial: sin cuentas ni perfil, sin listas de China, y con boton para volver porque la ventana no tiene barra de navegador
  REGIONS.splice(REGIONS.indexOf(CHINA), 1); for (const v of ['chinaset', 'chinacarta', 'china', 'cuenta']) delete views[v];
  $('#nav [data-r=cuenta]').remove();
  const b = Object.assign(document.createElement('button'), { id: 'back', type: 'button', title: 'Volver', innerHTML: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>' }); b.setAttribute('aria-label', 'Volver'); b.onclick = () => history.back(); $('.top').prepend(b);
}
paintMe();
route();

// En la PC: muestra los codigos de prueba que se piden desde el telefono.
if (!local && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  const box = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'pcode', hidden: true })); box.setAttribute('role', 'status');
  const look = async () => {
    const l = await api('phone-codes').catch(() => null); if (!l) return clearInterval(timer);
    const t = l.map(c => 'Código para ' + c.to + ': ' + c.code).join('\n'); box.hidden = !t; if (box.textContent !== t) box.textContent = t;
  };
  const timer = setInterval(look, 3000);
}
