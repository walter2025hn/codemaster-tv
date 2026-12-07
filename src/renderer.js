const activationView=document.getElementById('activationView');
const catalogView=document.getElementById('catalogView');
const loadingView=document.getElementById('loadingView');
const activationInput=document.getElementById('activationCode');
const message=document.getElementById('activationMessage');
const grid=document.getElementById('catalogGrid');
const video=document.getElementById('videoPlayer');
let entries=[];
let activeSection=localStorage.getItem('cm_last_section')||'Inicio';
let backBusy=false;
let favorites=new Set(JSON.parse(localStorage.getItem('cm_favorites')||'[]'));
let hls=null;
let hlsRetryTimer=null;
let hlsNetworkRetries=0;
let hlsMediaRecoveries=0;
const HLS_MAX_NETWORK_RETRIES=3;
const HLS_MAX_MEDIA_RECOVERIES=2;
const LIVE_TARGET_LATENCY_SECONDS=5;
let apiBase=localStorage.getItem('cm_api_base')||'';
let deviceInfo=null;
let sessionAuthorized=false;
let catalogRevision=localStorage.getItem('cm_catalog_revision')||'';
const CATALOG_CACHE_KEY='cm_assigned_catalog_cache';

const $=id=>document.getElementById(id);
function showActivation(){loadingView.classList.add('hidden');catalogView.classList.add('hidden');activationView.classList.remove('hidden');$('pageName').textContent='Activación';localStorage.setItem('cm_last_section','Activación');}
function showInitialLoading(title='Preparando tu biblioteca',detail='Estamos validando tu dispositivo y preparando el catálogo asignado.'){activationView.classList.add('hidden');catalogView.classList.add('hidden');loadingView.classList.remove('hidden');$('pageName').textContent='Preparando';$('loadingTitle').textContent=title;$('loadingDetail').textContent=detail;$('progressBar').style.width='0%';$('progressTrack').classList.add('is-indeterminate');$('progressPercent').textContent='—';$('progressStatus').textContent='Conectando con CodeMaster TV...';}
function updateInitialProgress(percent,status,detail){if(detail)$('loadingDetail').textContent=detail;$('progressStatus').textContent=status;const bar=$('progressBar'),track=$('progressTrack'),label=$('progressPercent');if(Number.isFinite(percent)){const safe=Math.max(0,Math.min(100,percent));track.classList.remove('is-indeterminate');bar.style.width=safe+'%';label.textContent=Math.round(safe)+'%';}else{track.classList.add('is-indeterminate');label.textContent='';}}
function showCatalog(section='Inicio'){loadingView.classList.add('hidden');activeSection=section;localStorage.setItem('cm_last_section',section);activationView.classList.add('hidden');catalogView.classList.remove('hidden');$('pageName').textContent=section;$('catalogTitle').textContent=section;$('catalogHint').textContent=entries.length?getCatalogSummary():'Esperando una lista asignada desde el administrador.';document.querySelectorAll('.nav-item[data-view]').forEach(x=>x.classList.toggle('active',({'Inicio':'home','Películas':'movies','Series':'series','TV en vivo':'live','Favoritos':'favorites'})[section]===x.dataset.view));renderCatalog();}
function normalizeUrl(url){try{const u=new URL(url);return ['http:','https:'].includes(u.protocol)?u.href:null;}catch{return null;}}
const CATALOG_PAGE_SIZE=50;
let filteredCatalogItems=[];
let renderedCatalogCount=0;
let catalogObserver=null;
let catalogRenderVersion=0;
let catalogSearchTimer=null;

function normalizeCategoryText(value){
 return String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[_./-]+/g,' ').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
}
function hasCategoryPhrase(value,phrases){
 const text=' '+normalizeCategoryText(value)+' ';
 return phrases.some(phrase=>text.includes(' '+normalizeCategoryText(phrase)+' '));
}
function classifyMediaItem(item){
 // Solo se aceptan tipos explícitos conocidos; "hls", "mp4" o "m3u8" son formatos, no categorías.
 const explicitValues=[item.media_type,item.mediaType,item.stream_type,item.streamType,item.content_type,item.contentType,item.kind,item.category_type,item.categoryType,item.type];
 for(const raw of explicitValues){
  const value=normalizeCategoryText(raw);
  if(!value)continue;
  if(['series','serie','tv series','show','shows','episodic'].includes(value))return 'series';
  if(['movie','movies','film','films','vod','video on demand','pelicula','peliculas'].includes(value))return 'movie';
  if(['live','live tv','livetv','channel','channels','canal','canales','radio'].includes(value))return 'live';
 }
 // Los metadatos de episodio son una señal fuerte de serie, aunque la URL termine en .mp4.
 if(item.season!==undefined||item.season_number!==undefined||item.episode!==undefined||item.episode_number!==undefined||item.series_id!==undefined)return 'series';
 const name=normalizeCategoryText(item.name||item.title||'');
 if(/\bs\d{1,2}\s*e\d{1,3}\b|\b\d{1,2}\s*x\s*\d{1,3}\b|\btemporada\s*\d+\s*(capitulo|episodio)\s*\d+\b|\b(capitulo|episodio)\s*\d+\b/.test(name))return 'series';
 const groups=[item.group,item.group_title,item.groupTitle,item.category_name,item.categoryName,item.category,item.genre,item.folder].filter(Boolean).join(' ');
 const groupText=normalizeCategoryText(groups);
 if(hasCategoryPhrase(groupText,['series','serie','tv shows','series tv','temporadas','episodios','anime series']))return 'series';
 if(hasCategoryPhrase(groupText,['peliculas','movies','movie','films','film','vod','video on demand','cine']))return 'movie';
 if(hasCategoryPhrase(groupText,['tv en vivo','television en vivo','live tv','livetv','canales','canal','channels','channel','iptv','radio','deportes en vivo','sports live']))return 'live';
 // Algunas listas etiquetan el tipo en la ruta, no en el nombre del grupo.
 let path='';
 try{path=normalizeCategoryText(new URL(item.url).pathname);}catch{}
 if(hasCategoryPhrase(path,['series','serie','tvshows']))return 'series';
 if(hasCategoryPhrase(path,['movies','movie','peliculas','vod']))return 'movie';
 if(hasCategoryPhrase(path,['live','livetv','channels','canales']))return 'live';
 // No adivinamos: los elementos ambiguos se marcan como unknown y quedan fuera de todas las secciones visibles.
 return 'unknown';
}

function getCatalogSummary(){
 const counts={movie:0,series:0,live:0,unknown:0};
 entries.forEach(item=>{counts[classifyMediaItem(item)]++;});
 const parts=[counts.movie+' películas',counts.series+' series',counts.live+' canales'];
 return parts.join(' · ');
}
function createMediaCard(item){
 const card=document.createElement('div');card.className='media-card';
 const art=document.createElement('div');art.className='media-art';
 if(item.logo&&normalizeUrl(item.logo)){
  const img=document.createElement('img');img.src=item.logo;img.alt='';img.loading='lazy';img.decoding='async';img.onerror=()=>img.remove();art.appendChild(img);
 }
 const tag=document.createElement('span');tag.textContent=(item.group||item.group_title||item.category_name||'Contenido').slice(0,25);art.appendChild(tag);
 const title=document.createElement('b');title.textContent=item.name;
 const fav=document.createElement('button');fav.className='favorite-toggle';fav.type='button';fav.textContent=favorites.has(item.url)?'★':'☆';fav.title='Añadir o quitar de favoritos';
 fav.addEventListener('click',event=>{event.stopPropagation();if(favorites.has(item.url))favorites.delete(item.url);else favorites.add(item.url);localStorage.setItem('cm_favorites',JSON.stringify([...favorites]));fav.textContent=favorites.has(item.url)?'★':'☆';});
 const sub=document.createElement('small');sub.textContent=item.group||item.group_title||item.category_name||'Contenido';
 card.append(art,fav,title,sub);card.addEventListener('click',()=>playItem(item));return card;
}
function appendNextCatalogPage(version=catalogRenderVersion){
 if(version!==catalogRenderVersion)return;
 if(catalogObserver){catalogObserver.disconnect();catalogObserver=null;}
 grid.querySelector('.catalog-load-sentinel')?.remove();
 const fragment=document.createDocumentFragment();
 const nextItems=filteredCatalogItems.slice(renderedCatalogCount,renderedCatalogCount+CATALOG_PAGE_SIZE);
 for(const item of nextItems)fragment.appendChild(createMediaCard(item));
 grid.appendChild(fragment);renderedCatalogCount+=nextItems.length;
 if(renderedCatalogCount<filteredCatalogItems.length){
  const sentinel=document.createElement('div');sentinel.className='catalog-load-sentinel';sentinel.setAttribute('aria-hidden','true');grid.appendChild(sentinel);
  if('IntersectionObserver' in window){
   catalogObserver=new IntersectionObserver((observations)=>{
    if(observations.some(observation=>observation.isIntersecting))appendNextCatalogPage(version);
   },{root:null,rootMargin:'450px 0px',threshold:0});
   catalogObserver.observe(sentinel);
  }else{
   // Electron moderno incluye IntersectionObserver; este respaldo evita dejar contenido inaccesible.
   appendNextCatalogPage(version);
  }
 }
}
function renderCatalog(){
 catalogRenderVersion++;
 if(catalogObserver){catalogObserver.disconnect();catalogObserver=null;}
 renderedCatalogCount=0;
 const q=normalizeCategoryText($('catalogSearch')?.value||'');
 const sectionCategory={'Películas':'movie','Series':'series','TV en vivo':'live'}[activeSection];
 // Solo el contenido reconocido puede entrar al catálogo visible.
 // Los elementos desconocidos se conservan en la caché original, pero se ignoran en Inicio, búsqueda y Favoritos.
 let source=entries.filter(item=>classifyMediaItem(item)!=='unknown');
 if(sectionCategory)source=source.filter(item=>classifyMediaItem(item)===sectionCategory);
 else if(activeSection==='Favoritos')source=source.filter(item=>favorites.has(item.url));
 filteredCatalogItems=source.filter(item=>normalizeCategoryText((item.name||item.title||'')+' '+(item.group||item.group_title||item.category_name||'')).includes(q));
 grid.innerHTML='';
 if(!filteredCatalogItems.length){
  const counts={movie:0,series:0,live:0,unknown:0};
  entries.forEach(item=>counts[classifyMediaItem(item)]++);
  const emptyTitle=entries.length?'No encontramos contenido en esta sección':'Tu catálogo está esperando';
  const emptyMessage=entries.length
   ?(sectionCategory?'No hay elementos identificados como '+(activeSection==='Películas'?'películas':activeSection==='Series'?'series':'TV en vivo')+'. Revisa que la lista incluya categorías o metadatos claros.':'Prueba con otro término de búsqueda.')
   :'Activa tu dispositivo para recibir la lista asignada por el administrador.';
  grid.innerHTML='<div class="empty-state"><div class="empty-icon">▧</div><h3>'+emptyTitle+'</h3><p>'+emptyMessage+'</p></div>';
  return;
 }
 appendNextCatalogPage(catalogRenderVersion);
}
function setPlayerStatus(text,state='info'){const el=$('playerStatus');if(!el)return;el.textContent=text;el.dataset.state=state;}
function stopPlayback(){if(hlsRetryTimer){clearTimeout(hlsRetryTimer);hlsRetryTimer=null;}if(hls){hls.destroy();hls=null;}hlsNetworkRetries=0;hlsMediaRecoveries=0;video.pause();video.removeAttribute('src');video.load();setPlayerStatus('Reproductor listo','info');}
function playItem(item){
 if(!sessionAuthorized){$('catalogHint').textContent='Verifica la conexión con el servidor antes de reproducir.';return;}
 $('playerTitle').textContent=item.name;$('playerError').textContent='';$('playerModal').classList.remove('hidden');stopPlayback();
 const url=normalizeUrl(item.url);if(!url){$('playerError').textContent='La dirección del contenido no es válida.';return;}
 const isHls=/\.m3u8($|\?)/i.test(url)||item.type==='hls';
 const isLive=classifyMediaItem(item)==='live';
 if(window.Hls&&Hls.isSupported()&&isHls){
  // Buffer moderado para equipos modestos. En canales en directo se intenta mantener
  // el cabezal unos 5 segundos detrás del borde más reciente de la emisión.
  const config={
   enableWorker:true,
   lowLatencyMode:false,
   maxBufferLength:25,
   maxMaxBufferLength:40,
   maxBufferSize:30*1000*1000,
   backBufferLength:10,
   capLevelToPlayerSize:true
  };
  if(isLive){
   config.liveSyncDuration=LIVE_TARGET_LATENCY_SECONDS;
   config.liveMaxLatencyDuration=15;
   config.maxLiveSyncPlaybackRate=1.05;
  }
  hls=new Hls(config);
  hls.loadSource(url);hls.attachMedia(video);
  hls.on(Hls.Events.MANIFEST_PARSED,()=>{
   setPlayerStatus(isLive?'Directo · objetivo de retraso 5 s':'Reproduciendo','good');
   video.play().catch(()=>setPlayerStatus('Pulsa reproducir para iniciar','info'));
  });
  hls.on(Hls.Events.FRAG_BUFFERED,()=>{hlsNetworkRetries=0;hlsMediaRecoveries=0;if(hlsRetryTimer){clearTimeout(hlsRetryTimer);hlsRetryTimer=null;}setPlayerStatus('Reproduciendo · buffer activo','good');});
  hls.on(Hls.Events.ERROR,(_,data)=>{
   if(!data.fatal){
    if(data.details===Hls.ErrorDetails.BUFFER_STALLED_ERROR)setPlayerStatus('Recuperando buffer…','warning');
    return;
   }
   if(data.type===Hls.ErrorTypes.NETWORK_ERROR){
    if(hlsNetworkRetries>=HLS_MAX_NETWORK_RETRIES){
     setPlayerStatus('Fuente sin respuesta','error');
     $('playerError').textContent='La fuente no está entregando datos después de varios intentos. Comprueba la conexión o contacta al administrador.';
     return;
    }
    const delay=Math.min(4000,1000*Math.pow(2,hlsNetworkRetries));
    hlsNetworkRetries++;
    setPlayerStatus('Reconectando ('+hlsNetworkRetries+'/'+HLS_MAX_NETWORK_RETRIES+')…','warning');
    if(hlsRetryTimer)clearTimeout(hlsRetryTimer);
    hlsRetryTimer=setTimeout(()=>{if(hls){hls.startLoad();hlsRetryTimer=null;}},delay);
   }else if(data.type===Hls.ErrorTypes.MEDIA_ERROR){
    if(hlsMediaRecoveries>=HLS_MAX_MEDIA_RECOVERIES){
     setPlayerStatus('Error de decodificación','error');
     $('playerError').textContent='El equipo o el formato de la fuente no pudo recuperar la reproducción.';
     return;
    }
    hlsMediaRecoveries++;
    setPlayerStatus('Recuperando reproductor…','warning');
    hls.recoverMediaError();
   }else{
    setPlayerStatus('No se puede reproducir esta fuente','error');
    $('playerError').textContent='La fuente o el formato no son compatibles. Contacta al administrador si el problema continúa.';
   }
  });
 }else if(video.canPlayType('application/vnd.apple.mpegurl')){video.src=url;setPlayerStatus(isLive?'Directo · reproducción nativa':'Reproduciendo','good');video.play().catch(()=>setPlayerStatus('Pulsa reproducir para iniciar','info'));}
 else{video.src=url;setPlayerStatus('Reproducción estándar','info');video.play().catch(()=>{$('playerError').textContent='Pulsa reproducir. Si no inicia, este formato puede no ser compatible con el reproductor.';});}
}
$('closePlayer').addEventListener('click',()=>{$('playerModal').classList.add('hidden');stopPlayback();});
$('playerModal').addEventListener('click',e=>{if(e.target===$('playerModal')){$('playerModal').classList.add('hidden');stopPlayback();}});
$('catalogSearch').addEventListener('input',()=>{clearTimeout(catalogSearchTimer);catalogSearchTimer=setTimeout(renderCatalog,180);});
document.querySelectorAll('.nav-item[data-view]').forEach(button=>button.addEventListener('click',()=>{document.querySelectorAll('.nav-item[data-view]').forEach(x=>x.classList.remove('active'));button.classList.add('active');const view=button.dataset.view;showCatalog(view==='live'?'TV en vivo':view==='movies'?'Películas':view==='series'?'Series':view==='favorites'?'Favoritos':'Inicio');}));
async function apiRequest(path,options={}){if(!apiBase)throw new Error('Falta configurar la dirección del servidor.');const response=await fetch(apiBase.replace(/\/$/,'')+path,{...options,headers:{'Content-Type':'application/json',...(options.headers||{})}});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Error de conexión con el servidor');return data;}
let deviceCodeExpiryMs=0;
let deviceCodeRefreshBusy=false;
let deviceCodeTicker=null;
async function refreshDeviceCode(){
 const value=$('deviceCodeValue'),state=$('deviceCodeState'),help=$('deviceCodeHelp'),timer=$('deviceCodeTimer');
 if(!apiBase){value.textContent='NO DISPONIBLE';state.textContent='Servidor pendiente';timer.textContent='--:--';help.textContent='Configura la dirección HTTPS de la API en Configuración para solicitar un código temporal.';return;}
 if(!deviceInfo||deviceCodeRefreshBusy)return;
 deviceCodeRefreshBusy=true;state.textContent='Generando…';help.textContent='Solicitando un código único al servidor de CodeMaster TV.';
 try{
  const result=await apiRequest('/api/app/device-code',{method:'POST',body:JSON.stringify({device:deviceInfo})});
  if(!result.code||!result.expiresAt)throw new Error('El servidor no devolvió un código y vencimiento válidos.');
  const expiry=typeof result.expiresAt==='number'?(result.expiresAt<1000000000000?result.expiresAt*1000:result.expiresAt):Date.parse(result.expiresAt);
  if(!Number.isFinite(expiry)||expiry<=Date.now())throw new Error('El servidor devolvió un vencimiento inválido.');
  value.textContent=String(result.code).toUpperCase();deviceCodeExpiryMs=expiry;state.textContent='Código disponible';state.style.color='#75e7bd';help.textContent='Compártelo solo desde esta pantalla. Es de un solo uso y vence automáticamente.';
 }catch(error){value.textContent='—— —— ——';state.textContent='Sin conexión';state.style.color='#ff9aaa';timer.textContent='--:--';help.textContent=error.message;}
 finally{deviceCodeRefreshBusy=false;}
}
function startDeviceCodeTicker(){
 if(deviceCodeTicker)clearInterval(deviceCodeTicker);
 deviceCodeTicker=setInterval(()=>{
  if(!deviceCodeExpiryMs)return;
  const left=Math.max(0,deviceCodeExpiryMs-Date.now());
  const mins=String(Math.floor(left/60000)).padStart(2,'0'),secs=String(Math.floor((left%60000)/1000)).padStart(2,'0');
  $('deviceCodeTimer').textContent=mins+':'+secs;
  if(left===0){deviceCodeExpiryMs=0;refreshDeviceCode();}
 },1000);
}
async function apiRequestWithProgress(path,options={},onProgress=()=>{}){
 const response=await fetch(apiBase.replace(/\/$/,'')+path,{...options,headers:{'Content-Type':'application/json',...(options.headers||{})}});
 const total=Number(response.headers.get('Content-Length'))||0;
 if(!response.ok){const errorData=await response.json().catch(()=>({}));throw new Error(errorData.error||'Error de conexión con el servidor');}
 if(!response.body?.getReader){const data=await response.json();onProgress(95,'Catálogo recibido','Procesando y guardando tu biblioteca...');return data;}
 const reader=response.body.getReader(),decoder=new TextDecoder();let text='';let loaded=0;
 while(true){const part=await reader.read();if(part.done)break;loaded+=part.value.byteLength;text+=decoder.decode(part.value,{stream:true});if(total>0)onProgress(Math.min(95,Math.round(loaded/total*95)),'Descargando catálogo','Descargando los datos de tu lista autorizada...');else onProgress(null,'Descargando catálogo','El servidor no informó el tamaño total; la descarga continúa sin mostrar un porcentaje estimado.');}
 text+=decoder.decode();onProgress(96,'Procesando catálogo','Descarga completa. Estamos organizando y guardando el contenido...');
 try{return JSON.parse(text);}catch{throw new Error('El servidor devolvió una respuesta de catálogo no válida.');}
}
async function requestActivation(){
 const code=activationInput.value.trim().toUpperCase();if(!code){message.textContent='Escribe el código de activación para continuar.';activationInput.focus();return;}
 if(!apiBase){message.textContent='La API de licencias aún no está configurada. No se activará el equipo sin validación del servidor.';return;}
 try{showInitialLoading('Validando tu dispositivo','Comprobando el código y preparando la descarga inicial del catálogo.');updateInitialProgress(null,'Validando código','Conectando de forma segura con el servidor...');const result=await apiRequest('/api/app/activate',{method:'POST',body:JSON.stringify({code,device:deviceInfo})});if(!result.token)throw new Error('El servidor no devolvió una autorización válida.');localStorage.setItem('cm_device_token',result.token);$('loadingTitle').textContent='Descargando tu biblioteca';await syncFromServer({initialLoad:true});updateInitialProgress(100,'Biblioteca lista','Catálogo descargado, organizado y guardado en este dispositivo.');showCatalog('Inicio');}
 catch(error){showActivation();message.textContent=error.message;}
}
async function syncFromServer({initialLoad=false}={}){
 const token=localStorage.getItem('cm_device_token');if(!token)throw new Error('Este dispositivo todavía no está activado.');
 const headers={Authorization:'Bearer '+token};if(catalogRevision)headers['X-Cached-Revision']=catalogRevision;
 const result=initialLoad?await apiRequestWithProgress('/api/app/sync',{headers},(percent,status,detail)=>updateInitialProgress(percent,status,detail)):await apiRequest('/api/app/sync',{headers});
 if(result.status!=='active'){
  sessionAuthorized=false;localStorage.removeItem('cm_device_token');localStorage.removeItem(CATALOG_CACHE_KEY);localStorage.removeItem('cm_catalog_revision');entries=[];
  throw new Error('La licencia no está activa. Contacta al administrador.');
 }
 if(result.unchanged!==true){
  if(!Array.isArray(result.items))throw new Error('El servidor no devolvió un catálogo válido.');
  entries=result.items.map((x,i)=>({...x,id:i,url:normalizeUrl(x.url)})).filter(x=>x.url);
  catalogRevision=String(result.revision||result.version||'');
  localStorage.setItem(CATALOG_CACHE_KEY,JSON.stringify({items:entries,revision:catalogRevision,savedAt:Date.now()}));
  if(initialLoad)updateInitialProgress(99,'Guardando biblioteca','Catálogo organizado y guardándose en el almacenamiento local...');
  if(catalogRevision)localStorage.setItem('cm_catalog_revision',catalogRevision);
 }
 sessionAuthorized=true;
 if(initialLoad)updateInitialProgress(100,'Biblioteca lista','Catálogo descargado, organizado y guardado en este dispositivo.');
 $('catalogHint').textContent=getCatalogSummary()+' · autorización verificada';
 renderCatalog();return result;
}
$('activateButton').addEventListener('click',requestActivation);
activationInput.addEventListener('keydown',e=>{if(e.key==='Enter')requestActivation();});
$('activateTop').addEventListener('click',showActivation);$('openActivation').addEventListener('click',showActivation);
$('syncButton').addEventListener('click',async()=>{try{await syncFromServer();$('catalogHint').textContent='Lista sincronizada correctamente';}catch(e){$('catalogHint').textContent=e.message;}});
$('settingsButton').addEventListener('click',()=>{const value=prompt('Dirección HTTPS de la API de CodeMaster TV:',apiBase);if(value!==null){const clean=value.trim().replace(/\/$/,'');if(clean&&!/^https:\/\//i.test(clean)){message.textContent='Por seguridad, la API debe usar HTTPS.';return;}apiBase=clean;localStorage.setItem('cm_api_base',apiBase);message.textContent='Dirección del servidor guardada.';showActivation();refreshDeviceCode();}});
async function initialize(){
 try{deviceInfo=await window.codeMaster.getDeviceInfo();}catch{deviceInfo={platform:window.codeMaster?.platform||'unknown'};}
 startDeviceCodeTicker();refreshDeviceCode();
 const token=localStorage.getItem('cm_device_token');
 if(token){
  try{
   const cached=JSON.parse(localStorage.getItem(CATALOG_CACHE_KEY)||'null');
   if(cached&&Array.isArray(cached.items)){
    entries=cached.items;catalogRevision=String(cached.revision||catalogRevision);
    const last=localStorage.getItem('cm_last_section');
    showCatalog(['Inicio','Películas','Series','TV en vivo','Favoritos'].includes(last)?last:'Inicio');
    $('catalogHint').textContent='Catálogo guardado · comprobando autorización…';
   }else{showInitialLoading('Preparando tu biblioteca','No hay un catálogo guardado. Descargando la lista asignada por el administrador.');}
   await syncFromServer({initialLoad:!cached});
   if(catalogView.classList.contains('hidden'))showCatalog('Inicio');
  }catch(error){
   if(localStorage.getItem('cm_device_token')){
    if(entries.length){$('catalogHint').textContent='Catálogo guardado · sin conexión al servidor. Conéctate para verificar la licencia.';sessionAuthorized=false;}
    else{showActivation();message.textContent='No se pudo verificar la activación: '+error.message;}
   }else{showActivation();message.textContent=error.message;}
  }
 }else{showActivation();}
}
initialize();

function closePlayer(){if(!$('playerModal').classList.contains('hidden')){$('playerModal').classList.add('hidden');stopPlayback();return true;}return false;}
async function handleBack(){if(backBusy)return; if(closePlayer())return;
 if(!catalogView.classList.contains('hidden')&&activeSection!=='Inicio'){showCatalog('Inicio');return;}
 if(!activationView.classList.contains('hidden')){await window.codeMaster.requestClose();return;}
 await window.codeMaster.requestClose();
}
window.addEventListener('keydown',event=>{
 const key=event.key;
 const backKeys=['Escape','BrowserBack','GoBack','Backspace'];
 if(event.altKey&&key==='ArrowLeft'){event.preventDefault();handleBack();return;}
 if(backKeys.includes(key)){
  if(key==='Backspace'&&['INPUT','TEXTAREA'].includes(document.activeElement?.tagName))return;
  event.preventDefault();handleBack();
 }
});
