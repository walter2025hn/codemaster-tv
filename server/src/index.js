import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import argon2 from 'argon2';
import crypto from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;
const app = express();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes('render.com') || process.env.NODE_ENV === 'production'
    ? { rejectUnauthorized: false } : undefined
});
const PORT = Number(process.env.PORT || 10000);
const SESSION_DAYS = 30;
const CODE_TTL_MS = 10 * 60 * 1000;

app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || origin === 'null' || /^https:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
        /^https:\/\/walter2025hn\.github\.io$/.test(origin)) return cb(null, true);
    return cb(new Error('Origen no permitido'));
  },
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Cached-Revision'],
  methods: ['GET','POST','PUT','DELETE','OPTIONS']
}));
app.use(express.json({ limit: '2mb' }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }));
app.use('/api/app', rateLimit({ windowMs: 60 * 1000, limit: 90, standardHeaders: true, legacyHeaders: false }));

const q = (text, values=[]) => pool.query(text, values);
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const randomToken = () => crypto.randomBytes(32).toString('base64url');
function decryptSecret(value){
  if(!String(value).startsWith('enc:')) throw new Error('La lista guardada no tiene el formato cifrado esperado.');
  const secret=process.env.PLAYLIST_ENCRYPTION_KEY||'';
  if(secret.length<32) throw new Error('PLAYLIST_ENCRYPTION_KEY no está configurada correctamente.');
  const key=crypto.createHash('sha256').update(secret).digest();
  const data=Buffer.from(value.slice(4),'base64');
  const iv=data.subarray(0,12), tag=data.subarray(12,28), body=data.subarray(28);
  const decipher=crypto.createDecipheriv('aes-256-gcm',key,iv);decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body),decipher.final()]).toString('utf8');
}
async function fetchPlaylistText(rawUrl){
  const url=new URL(rawUrl);
  if(!['http:','https:'].includes(url.protocol)) throw new Error('La dirección de la lista debe usar HTTP o HTTPS.');
  if(url.username||url.password) throw new Error('No incluyas credenciales dentro de la URL.');
  const host=url.hostname.toLowerCase();
  if(host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||
     /^(127\\.|10\\.|192\\.168\\.|169\\.254\\.|0\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.)/.test(host)||host==='::1')
    throw new Error('La dirección del servidor de listas no está permitida.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
    const response=await fetch(url,{signal:controller.signal,headers:{'User-Agent':'CodeMasterTV/1.0','Accept':'application/x-mpegURL,text/plain,*/*'}});
    if(!response.ok)throw new Error('El servidor de la lista respondió HTTP '+response.status+'.');
    const type=response.headers.get('content-type')||'';
    if(type.includes('text/html'))throw new Error('La dirección devolvió una página web, no una lista.');
    const reader=response.body.getReader();let size=0,chunks=[];
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>25*1024*1024){controller.abort();throw new Error('La lista supera el límite de 25 MB.');}chunks.push(value);}
    return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
  }finally{clearTimeout(timer);}
}
function parseM3U(text){
  const lines=text.replace(/^\\uFEFF/,'').split(/\\r?\\n/),items=[];let meta='';
  for(const lineRaw of lines){
    const line=lineRaw.trim();if(!line)continue;
    if(line.startsWith('#EXTINF')){meta=line;continue;}
    if(line.startsWith('#'))continue;
    if(!/^https?:\\/\\//i.test(line)){meta='';continue;}
    const attr=(name)=>{const m=meta.match(new RegExp(name+'="([^"]*)"','i'));return m?m[1]:'';};
    const comma=meta.indexOf(','),name=(comma>=0?meta.slice(comma+1).trim():'')||line;
    const group=attr('group-title')||'';
    const item={name,url:line,group,group_title:group,logo:attr('tvg-logo'),media_type:'',type:''};
    const g=group.toLowerCase();
    if(/series|serie|temporada|episodio/.test(g))item.media_type='series';
    else if(/movie|pelicula|cine|vod|film/.test(g))item.media_type='movie';
    else if(/live|canal|tv|deporte|radio/.test(g))item.media_type='live';
    items.push(item);meta='';
  }
  return items;
}
async function loadAssignedCatalog(device){
  if(!device.source)throw new Error('El dispositivo no tiene una lista asignada.');
  const source=decryptSecret(device.source);
  if(device.format==='m3u'){
    const text=await fetchPlaylistText(source);
    if(!/^\\s*#EXTM3U/i.test(text))throw new Error('El contenido recibido no parece una lista M3U válida.');
    return parseM3U(text);
  }
  if(device.format==='xtream'){
    let cfg;try{cfg=JSON.parse(source);}catch{throw new Error('Los datos Xtream guardados no son válidos.');}
    const base=new URL(cfg.server);
    if(!['http:','https:'].includes(base.protocol)||!cfg.username||!cfg.password)throw new Error('Faltan los datos de conexión Xtream.');
    const api=new URL('/player_api.php',base);
    api.searchParams.set('username',cfg.username);api.searchParams.set('password',cfg.password);
    const get=async(action)=>{
      const u=new URL(api);if(action)u.searchParams.set('action',action);
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
      try{const r=await fetch(u,{signal:controller.signal,headers:{'User-Agent':'CodeMasterTV/1.0'}});if(!r.ok)throw new Error('Error al consultar el servidor Xtream.');return await r.json();}finally{clearTimeout(timer);}
    };
    const [liveCats,vodCats,seriesCats]=await Promise.all([get('get_live_categories'),get('get_vod_categories'),get('get_series_categories')]);
    const [live,vod,series]=await Promise.all([get('get_live_streams'),get('get_vod_streams'),get('get_series')]);
    const catName=(cats,id)=>String((Array.isArray(cats)?cats:[]).find(c=>String(c.category_id)===String(id))?.category_name||'');
    const streamUrl=(id,kind,extension='')=>{const suffix=extension?'.'+String(extension).replace(/[^a-z0-9]/gi,''):kind==='live'?'.ts':kind==='movie'?'.mp4':'';const u=new URL('/'+kind+'/'+encodeURIComponent(cfg.username)+'/'+encodeURIComponent(cfg.password)+'/'+encodeURIComponent(id)+suffix,base);return u.href;};
    const output=[];
    for(const x of (Array.isArray(live)?live:[]))output.push({name:x.name||'Canal',url:streamUrl(x.stream_id,'live',x.container_extension||'ts'),group:catName(liveCats,x.category_id),group_title:catName(liveCats,x.category_id),logo:x.stream_icon||'',media_type:'live',type:'live'});
    for(const x of (Array.isArray(vod)?vod:[]))output.push({name:x.name||'Película',url:streamUrl(x.stream_id,'movie',x.container_extension||'mp4'),group:catName(vodCats,x.category_id),group_title:catName(vodCats,x.category_id),logo:x.stream_icon||'',media_type:'movie',type:'movie'});
    for(const x of (Array.isArray(series)?series:[]))output.push({name:x.name||'Serie',url:'',group:catName(seriesCats,x.category_id),group_title:catName(seriesCats,x.category_id),logo:x.cover||'',media_type:'series',type:'series',series_id:x.series_id});
    return output.filter(x=>x.url);
  }
  throw new Error('Formato de lista no compatible.');
}
function encryptSecret(value){
  const secret=process.env.PLAYLIST_ENCRYPTION_KEY||'';
  if(secret.length<32) throw new Error('PLAYLIST_ENCRYPTION_KEY no está configurada correctamente.');
  const key=crypto.createHash('sha256').update(secret).digest();
  const iv=crypto.randomBytes(12), cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const encrypted=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return 'enc:'+Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64');
}

const clean = value => String(value ?? '').trim();
const fail = (res, status, error) => res.status(status).json({ error });
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

async function customerAuth(req,res,next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i,'');
    if (!token) return fail(res,401,'Inicia sesión para continuar.');
    const result = await q('SELECT c.id,c.name,c.email FROM customer_sessions s JOIN customers c ON c.id=s.customer_id WHERE s.token_hash=$1 AND s.expires_at>NOW()', [sha(token)]);
    if (!result.rowCount) return fail(res,401,'La sesión venció. Inicia sesión nuevamente.');
    req.customer = result.rows[0];
    next();
  } catch (e) { next(e); }
}
async function deviceAuth(req,res,next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i,'');
    if (!token) return fail(res,401,'Dispositivo no autorizado.');
    const result = await q('SELECT d.*,p.source,p.format,p.name AS playlist_name FROM devices d LEFT JOIN playlists p ON p.id=d.playlist_id WHERE d.token_hash=$1 AND d.active=TRUE', [sha(token)]);
    if (!result.rowCount) return fail(res,401,'La licencia no está activa.');
    req.device = result.rows[0];
    next();
  } catch (e) { next(e); }
}
async function ensureSchema() {
  const fs = await import('node:fs/promises');
  await q(await fs.readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
}
app.get('/api/health', async (_req,res) => {
  await q('SELECT 1');
  res.json({ status:'ok', service:'CodeMaster TV API' });
});

app.post('/api/auth/register', async (req,res) => {
  const name=clean(req.body?.name), email=clean(req.body?.email).toLowerCase(), password=String(req.body?.password ?? '');
  if(name.length<2 || name.length>80) return fail(res,400,'Escribe un nombre válido.');
  if(!validEmail(email) || email.length>254) return fail(res,400,'Correo electrónico no válido.');
  if(password.length<10 || password.length>200) return fail(res,400,'La contraseña debe tener al menos 10 caracteres.');
  try {
    const hash=await argon2.hash(password);
    const result=await q('INSERT INTO customers(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email',[name,email,hash]);
    const token=randomToken();
    await q('INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES($1,$2,NOW()+($3 * INTERVAL \'1 day\'))',[sha(token),result.rows[0].id,SESSION_DAYS]);
    res.status(201).json({token,user:result.rows[0]});
  } catch(e) { if(e.code==='23505') return fail(res,409,'Ese correo ya está registrado.'); throw e; }
});
app.post('/api/auth/login', async (req,res) => {
  const email=clean(req.body?.email).toLowerCase(), password=String(req.body?.password ?? '');
  const result=await q('SELECT id,name,email,password_hash FROM customers WHERE email=$1',[email]);
  if(!result.rowCount || !(await argon2.verify(result.rows[0].password_hash,password))) return fail(res,401,'Correo o contraseña incorrectos.');
  const user={id:result.rows[0].id,name:result.rows[0].name,email:result.rows[0].email};
  const token=randomToken();
  await q('INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES($1,$2,NOW()+($3 * INTERVAL \'1 day\'))',[sha(token),user.id,SESSION_DAYS]);
  res.json({token,user});
});
app.post('/api/auth/logout',customerAuth,async(req,res)=>{
  const token=req.headers.authorization.replace(/^Bearer\s+/i,'');
  await q('DELETE FROM customer_sessions WHERE token_hash=$1',[sha(token)]);
  res.json({ok:true});
});
app.get('/api/me',customerAuth,(req,res)=>res.json({user:req.customer}));

app.get('/api/customer/lists',customerAuth,async(req,res)=>{
  const r=await q('SELECT id,name,format,created_at,updated_at FROM playlists WHERE customer_id=$1 ORDER BY created_at DESC',[req.customer.id]);
  res.json({items:r.rows});
});
app.post('/api/customer/lists',customerAuth,async(req,res)=>{
  const name=clean(req.body?.name),format=clean(req.body?.format).toLowerCase(),source=clean(req.body?.source);
  if(name.length<2||name.length>80) return fail(res,400,'El nombre de la lista debe tener entre 2 y 80 caracteres.');
  if(!['m3u','xtream'].includes(format)) return fail(res,400,'Formato de lista no válido.');
  if(!source||source.length>12000) return fail(res,400,'Faltan los datos de la lista o son demasiado largos.');
  const r=await q('INSERT INTO playlists(customer_id,name,format,source) VALUES($1,$2,$3,$4) RETURNING id,name,format,created_at',[req.customer.id,name,format,encryptSecret(source)]);
  res.status(201).json({item:r.rows[0]});
});
app.put('/api/customer/lists/:id',customerAuth,async(req,res)=>{
  const name=clean(req.body?.name),format=clean(req.body?.format).toLowerCase(),source=clean(req.body?.source);
  if(name.length<2||name.length>80||!['m3u','xtream'].includes(format)||!source||source.length>12000) return fail(res,400,'Revisa los datos de la lista.');
  const r=await q('UPDATE playlists SET name=$1,format=$2,source=$3,updated_at=NOW() WHERE id=$4 AND customer_id=$5 RETURNING id,name,format,created_at,updated_at',[name,format,encryptSecret(source),req.params.id,req.customer.id]);
  if(!r.rowCount)return fail(res,404,'Lista no encontrada.');
  await q('UPDATE devices SET revision=revision+1 WHERE playlist_id=$1',[req.params.id]);
  res.json({item:r.rows[0]});
});
app.delete('/api/customer/lists/:id',customerAuth,async(req,res)=>{
  const r=await q('DELETE FROM playlists WHERE id=$1 AND customer_id=$2 RETURNING id',[req.params.id,req.customer.id]);
  if(!r.rowCount)return fail(res,404,'Lista no encontrada.');
  await q('UPDATE devices SET playlist_id=NULL,active=FALSE,token_hash=NULL,revision=revision+1 WHERE playlist_id=$1',[req.params.id]);
  res.json({ok:true});
});
app.get('/api/customer/devices',customerAuth,async(req,res)=>{
  const r=await q(`SELECT d.device_key AS id,d.name,d.platform,d.activated_at,d.last_seen_at,d.active,
    p.id AS playlist_id,p.name AS playlist_name
    FROM devices d LEFT JOIN playlists p ON p.id=d.playlist_id
    WHERE d.customer_id=$1 ORDER BY d.activated_at DESC NULLS LAST`,[req.customer.id]);
  res.json({items:r.rows});
});
app.post('/api/customer/devices/claim',customerAuth,async(req,res)=>{
  const code=clean(req.body?.code).toUpperCase(), playlistId=Number(req.body?.playlistId);
  if(!/^[A-Z0-9]{8}$/.test(code)||!Number.isSafeInteger(playlistId))return fail(res,400,'Código o lista no válidos.');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const codeRow=await client.query('SELECT c.*,d.customer_id AS current_owner FROM device_codes c JOIN devices d ON d.device_key=c.device_key WHERE c.code=$1 AND c.consumed_at IS NULL AND c.expires_at>NOW() FOR UPDATE OF c,d',[code]);
    if(!codeRow.rowCount){await client.query('ROLLBACK');return fail(res,404,'El código venció o ya fue utilizado.');}
    if(codeRow.rows[0].current_owner && String(codeRow.rows[0].current_owner)!==String(req.customer.id)){await client.query('ROLLBACK');return fail(res,409,'Este dispositivo ya pertenece a otra cuenta.');}
    const list=await client.query('SELECT id FROM playlists WHERE id=$1 AND customer_id=$2',[playlistId,req.customer.id]);
    if(!list.rowCount){await client.query('ROLLBACK');return fail(res,404,'La lista seleccionada no existe en tu cuenta.');}
    await client.query('UPDATE devices SET customer_id=$1,playlist_id=$2,active=TRUE,revision=revision+1 WHERE device_key=$3',[req.customer.id,playlistId,codeRow.rows[0].device_key]);
    await client.query('UPDATE device_codes SET consumed_at=NOW() WHERE id=$1',[codeRow.rows[0].id]);
    await client.query('COMMIT');
    res.json({ok:true,message:'Dispositivo vinculado. Ahora abre CodeMaster TV para completar la activación.'});
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
});
app.put('/api/customer/devices/:id/playlist',customerAuth,async(req,res)=>{
  const playlistId=Number(req.body?.playlistId);
  if(!Number.isSafeInteger(playlistId))return fail(res,400,'Selecciona una lista válida.');
  const list=await q('SELECT id FROM playlists WHERE id=$1 AND customer_id=$2',[playlistId,req.customer.id]);
  if(!list.rowCount)return fail(res,404,'La lista no existe en tu cuenta.');
  const r=await q('UPDATE devices SET playlist_id=$1,revision=revision+1 WHERE device_key=$2 AND customer_id=$3 AND active=TRUE RETURNING device_key',[playlistId,req.params.id,req.customer.id]);
  if(!r.rowCount)return fail(res,404,'Dispositivo activo no encontrado.');
  res.json({ok:true});
});
app.post('/api/customer/devices/:id/deactivate',customerAuth,async(req,res)=>{
  const r=await q('UPDATE devices SET active=FALSE,token_hash=NULL,revision=revision+1 WHERE device_key=$1 AND customer_id=$2 RETURNING device_key',[req.params.id,req.customer.id]);
  if(!r.rowCount)return fail(res,404,'Dispositivo no encontrado.');
  res.json({ok:true});
});

app.post('/api/app/device-code',async(req,res)=>{
  const device=req.body?.device||{};
  const deviceKey=clean(device.deviceId||device.id||device.fingerprint);
  if(deviceKey.length<8||deviceKey.length>200)return fail(res,400,'No se pudo identificar este dispositivo.');
  const name=clean(device.name||device.deviceName||device.hostname||'Windows PC').slice(0,100);
  const platform=clean(device.platform||'Windows').slice(0,80);
  await q(`INSERT INTO devices(device_key,name,platform) VALUES($1,$2,$3)
    ON CONFLICT(device_key) DO UPDATE SET name=EXCLUDED.name,platform=EXCLUDED.platform`,[deviceKey,name,platform]);
  let code, created=false;
  for(let attempt=0;attempt<12&&!created;attempt++){
    code=crypto.randomBytes(5).toString('hex').slice(0,8).toUpperCase();
    try{await q('INSERT INTO device_codes(code,device_key,expires_at) VALUES($1,$2,$3)',[code,deviceKey,new Date(Date.now()+CODE_TTL_MS)]);created=true;}
    catch(e){if(e.code!=='23505')throw e;}
  }
  if(!created)return fail(res,503,'No se pudo reservar un código único. Inténtalo de nuevo.');
  const expiresAt=new Date(Date.now()+CODE_TTL_MS);
  res.json({code,expiresAt:expiresAt.toISOString()});
});
app.post('/api/app/activate',async(req,res)=>{
  const code=clean(req.body?.code).toUpperCase();
  const device=req.body?.device||{};
  const deviceKey=clean(device.deviceId||device.id||device.fingerprint);
  if(!/^[A-Z0-9]{8}$/.test(code)||!deviceKey)return fail(res,400,'Código o dispositivo no válidos.');
  const token=randomToken();
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const r=await client.query(`SELECT c.id,d.device_key,d.active,d.playlist_id
      FROM device_codes c JOIN devices d ON d.device_key=c.device_key
      WHERE c.code=$1 AND c.device_key=$2 AND c.consumed_at IS NOT NULL AND c.expires_at>NOW() AND d.active=TRUE AND d.playlist_id IS NOT NULL AND d.token_hash IS NULL
      ORDER BY c.created_at DESC LIMIT 1 FOR UPDATE`,[code,deviceKey]);
    if(!r.rowCount){await client.query('ROLLBACK');return fail(res,403,'Primero vincula este código desde el Panel de cliente y vuelve a intentarlo.');}
    await client.query('UPDATE devices SET token_hash=$1,activated_at=COALESCE(activated_at,NOW()),last_seen_at=NOW() WHERE device_key=$2',[sha(token),deviceKey]);
    await client.query('COMMIT');
    res.json({token});
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
});
app.get('/api/app/sync',deviceAuth,async(req,res)=>{
  await q('UPDATE devices SET last_seen_at=NOW() WHERE device_key=$1',[req.device.device_key]);
  const revision=String(req.device.revision);
  if(req.headers['x-cached-revision']===revision)return res.json({status:'active',unchanged:true});
  try{
    const items=await loadAssignedCatalog(req.device);
    res.json({status:'active',items,revision});
  }catch(error){
    console.error('Playlist sync failed:',error.message);
    fail(res,502,'No se pudo importar la lista asignada: '+error.message);
  }
});

app.use((err,_req,res,_next)=>{
  console.error('API error:',err.message);
  if(res.headersSent)return;
  res.status(500).json({error:'Error interno del servidor. Inténtalo más tarde.'});
});
await ensureSchema();
app.listen(PORT,'0.0.0.0',()=>console.log(`CodeMaster TV API listening on ${PORT}`));
