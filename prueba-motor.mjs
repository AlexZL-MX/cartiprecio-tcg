// Prueba del motor oficial con un servidor de descargas simulado.
import http from 'node:http'; import { spawn } from 'node:child_process'; import { createReadStream, existsSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'; import { DatabaseSync } from 'node:sqlite'; import { join } from 'node:path';
const D=process.argv[2]; rmSync(D,{recursive:true,force:true});
let broken=false; const gets=[]; const web=http.createServer((q,s)=>{ const f='publicar'+q.url; gets.push(q.url); if(!existsSync(f)){s.writeHead(404);return s.end()} if(broken&&q.url.endsWith('.zst')){ const b=readFileSync(f); b[1000]^=255; return s.end(b);} createReadStream(f).pipe(s); }).listen(4555,'127.0.0.1');
const run=(canal,port=4777)=>new Promise(ok=>{ const t=Date.now(), p=spawn(process.execPath,['lanzador.mjs','--port='+port],{env:{...process.env,CARTI_LOCAL:'1',CARTI_DATOS:D,CARTI_CANAL:canal},stdio:['pipe','pipe','pipe']}); const said=[]; p.stderr.on('data',d=>{const x=String(d); if(!/Experimental|trace-warn/.test(x)) console.log('  stderr',x.trim())});
 p.stdout.on('data',d=>{ for(const l of String(d).split('\n').filter(Boolean)){ const j=JSON.parse(l); if(j.texto){ if(said.at(-1)!==j.texto) said.push(j.texto);} else ok({p,ms:Date.now()-t,said,...j}); } }); });
const quit=p=>new Promise(ok=>{ const t=Date.now(); p.on('exit',()=>ok(Date.now()-t)); p.stdin.end(); });
const U='http://127.0.0.1:4777', get=async(p,o)=>{const r=await fetch(U+p,o);return r.json()}, post=(p,b)=>get(p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});
const C='http://127.0.0.1:4555/estado.json';
let r=await run(''); console.log('1 sin internet, sin datos:',r.error);
broken=true; r=await run(C); console.log('2 descarga dañada:',r.error, '| restos:',readdirSync(D).join()); broken=false;
r=await run(C); console.log('3 primera vez:',r.puerto,r.ms+'ms',r.said.join(' > '));
console.log('  me',JSON.stringify(await get('/api/me')),'| china',(await fetch(U+'/api/cn?game=pokemon')).status,'| host ajeno',await new Promise(k=>http.get({host:'127.0.0.1',port:4777,path:'/api/me',headers:{Host:'malo.com'}},x=>k(x.statusCode))));
const a=await get('/api/cards?game=onepiece&q=luffy'), b=await (await fetch('http://localhost:4300/api/cards?game=onepiece&q=luffy')).json(); console.log('  busqueda igual:',JSON.stringify(a)===JSON.stringify(b),a.total);
const id=a.cards[0].id, x=await get('/api/card?id='+id), y=await (await fetch('http://localhost:4300/api/card?id='+id)).json(); const s=h=>JSON.stringify(h.map(p=>[p.sub,p.day,p.market]).sort()); console.log('  ficha igual:',s(x.history)===s(y.history),x.history.length,JSON.stringify(x.prices)===JSON.stringify(y.prices));
await post('/api/collection',{card:id,delta:2}); const bk=await get('/api/backup'); console.log('  copia',JSON.stringify(bk.cartas)); await post('/api/collection',{card:id,delta:-2}); console.log('  restaurar',JSON.stringify(await post('/api/restore',bk)),'y mala:',JSON.stringify(await post('/api/restore',{app:'x'})),'valor',(await get('/api/collection')).total);
// escaner: mismas fotos contra la version de prueba (huellas completas)
let same=0,okA=0,okB=0,n=0; const dbs=new DatabaseSync('data/cartas.db',{readOnly:true}); const imgs=readdirSync('data/img').sort(()=>Math.random()-.5);
for(const f of imgs){ if(n>=24) break; const c=dbs.prepare("SELECT cat,name FROM cards WHERE id=? AND kind=''").get(parseInt(f)); const g={3:'pokemon-en',85:'pokemon-ja',68:'onepiece'}[c?.cat]; if(!g) continue; const img=readFileSync('data/img/'+f); if(img.length>4e5||img[0]!==255) continue; n++; const o={method:'POST',headers:{'content-type':'image/jpeg'},body:img}; const [p,q]=await Promise.all([get('/api/look?game='+g,o),fetch('http://localhost:4300/api/look?game='+g,o).then(r=>r.json())]); okA+=p.cards?.[0]?.name===c.name; okB+=q.cards?.[0]?.name===c.name; same+=p.cards?.[0]?.id===q.cards?.[0]?.id; }
console.log('  escaner',n,'cartas: compacto acierta',okA,'completo',okB,'misma respuesta',same);
console.log('4 cierre en',await quit(r.p)+'ms'); r=await run(C); console.log('5 segunda vez:',r.ms+'ms',r.said.join(' > '),'coleccion',(await get('/api/collection')).cards.length); await quit(r.p);
r=await run('http://127.0.0.1:1/x'); console.log('6 sin internet, con datos:',r.puerto,r.ms+'ms'); await quit(r.p);
web.close(); console.log('restos',readdirSync(D).join()); process.exit();
