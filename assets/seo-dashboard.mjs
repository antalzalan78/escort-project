import {GOOGLE_CLIENT_ID} from './seo-config.mjs';
import {readLatestReport} from './seo-data.mjs';
import {embedSnapshot, validateManifest} from './seo-embed.mjs';

const SUPABASE_URL='https://evernyxfvzhpkmbjlpoi.supabase.co';
const SUPABASE_KEY='sb_publishable_eDp6rlAORmqM9BgnnjZRgg_WDiaD2jq';
const TOKEN_KEY='milan_admin_token';
const CACHE_KEY='milan_seo_last_report_v1';
const el=id=>document.getElementById(id);
let token=sessionStorage.getItem(TOKEN_KEY)||'';
let template='', snapshot=null, googleToken='', googleExpires=0, client, busy=false, generation=0, controller;
let refreshingSession, refreshToken='', bundleId='';
function clearCachedReport() {sessionStorage.removeItem(CACHE_KEY);}
function rememberReport(data) {
  try {
    sessionStorage.setItem(CACHE_KEY,JSON.stringify({bundleId,data}));
    return true;
  } catch {
    clearCachedReport();
    return false;
  }
}
function restoreReport(saved) {
  try {
    const cached=JSON.parse(sessionStorage.getItem(CACHE_KEY));
    if(cached?.bundleId===bundleId && cached.data?.id===saved.id &&
        Date.parse(cached.data.generatedAt)>Date.parse(saved.generatedAt) &&
        cached.data.queries.seo_overview.rows[0].periodEnd>=saved.queries.seo_overview.rows[0].periodEnd) return cached.data;
  } catch { /* An incomplete tab cache is disposable. */ }
  clearCachedReport();
  return null;
}
const status=(message,error=false)=>{
  for (const id of ['status','viewerStatus']) {el(id).textContent=message;el(id).className='status'+(error?' error':'');}
};
function setBusy(value) {busy=value;el('reload').disabled=value;el('loadSaved').disabled=value;el('submitButton').disabled=value;el('reload').textContent=value ? 'Frissítés…' : 'Google-adatok frissítése';}
function clearSession() {
  generation++; controller?.abort();
  token='';googleToken='';googleExpires=0;template='';snapshot=null;
  sessionStorage.removeItem(TOKEN_KEY);clearCachedReport();refreshToken='';bundleId='';
  el('dashboardFrame').removeAttribute('srcdoc');document.body.classList.remove('ready');
  setBusy(false);el('password').value='';
}
function saveSession(data) {
  token=data.access_token;sessionStorage.setItem(TOKEN_KEY,token);
  refreshToken=data.refresh_token||'';
}
async function renewSession() {
  if(refreshingSession)return refreshingSession;
  const started=generation;
  if(!refreshToken)throw Error('AUTH_REQUIRED');
  refreshingSession=(async()=>{
    const response=await fetch(SUPABASE_URL+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{apikey:SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:refreshToken})});
    const data=await response.json();
    if(started!==generation)throw Error('CANCELLED');
    if(!response.ok||!data.access_token)throw Error('AUTH_REQUIRED');
    saveSession(data);
  })();
  try {await refreshingSession;} finally {refreshingSession=undefined;}
}
async function download(path, signal, retried=false) {
  const response=await fetch(SUPABASE_URL+'/storage/v1/object/authenticated/seo-dashboard/'+encodeURIComponent(path),{headers:{apikey:SUPABASE_KEY,Authorization:'Bearer '+token},cache:'no-store',signal});
  if(response.status===401&&!retried){await renewSession();return download(path,signal,true);}
  if(response.status===401||response.status===403)throw Error('AUTH_REQUIRED');
  if(!response.ok)throw Error('A mentett dashboard nem tölthető be. Próbáld újra később.');
  return response.arrayBuffer();
}
const decode=buffer=>new TextDecoder().decode(buffer);
const hash=async buffer=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');
function showSnapshot(data,origin) {
  el('dashboardFrame').srcdoc=embedSnapshot(template,data);snapshot=data;
  document.body.classList.add('ready');
  const row=data.queries.seo_overview.rows[0];
  const when=new Intl.DateTimeFormat('hu-HU',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Amsterdam'}).format(new Date(data.generatedAt));
  status(`${origin} · Lekérés: ${when} (Amszterdam) · Adatok: ${row.periodStart} – ${row.periodEnd}.`);
}
function handleError(error) {
  if(error.message==='CANCELLED'||error.name==='AbortError')return;
  if(error.message==='AUTH_REQUIRED'){clearSession();status('A belépés lejárt, vagy nincs jogosultságod. Jelentkezz be újra.',true);}
  else status(error.message||'A frissítés nem sikerült. A korábbi adatok megmaradtak.',true);
}
async function loadSaved({restore=false}={}) {
  if(busy)return;
  const started=generation;controller=new AbortController();setBusy(true);status('Mentett dashboard betöltése…');
  try {
    const manifest=validateManifest(JSON.parse(decode(await download('data-app-build.json',controller.signal))));
    const files=await Promise.all([download(manifest.html.path,controller.signal),download(manifest.snapshot.path,controller.signal)]);
    const hashes=await Promise.all(files.map(hash));
    if(hashes[0]!==manifest.html.sha256||hashes[1]!==manifest.snapshot.sha256)throw Error('A dashboard fájljai nem egyeznek. A frissítés félbeszakadt; próbáld újra később.');
    const data=JSON.parse(decode(files[1]));
    if(!data.id||!data.queries?.seo_overview?.rows?.[0]||!Number.isFinite(Date.parse(data.generatedAt)))throw Error('Érvénytelen adatcsomag.');
    if(started!==generation)return;
    template=decode(files[0]);
    // Restore only after authenticated access to this exact private bundle succeeds.
    bundleId=hashes.join(':')+':'+await hash(new TextEncoder().encode(token));
    if(started!==generation)return;
    const cached=restore && restoreReport(data);
    if(cached)showSnapshot(cached,'Legutóbbi Google-frissítés ezen a lapon');
    else showSnapshot(data,'Mentett pillanatkép');
  }catch(error){if(started===generation)handleError(error);}finally{if(started===generation)setBusy(false);}
}
function requestGoogleToken() {
  if(googleToken&&Date.now()<googleExpires)return Promise.resolve(googleToken);
  if(!GOOGLE_CLIENT_ID)return Promise.reject(Error('A közvetlen Google-kapcsolat beállítása még nincs befejezve. A mentett adatok továbbra is elérhetők.'));
  if(!window.google?.accounts?.oauth2)return Promise.reject(Error('A Google bejelentkezési ablaka nem tölthető be. Ellenőrizd az internetkapcsolatot, majd próbáld újra.'));
  return new Promise((resolve,reject)=>{
    const started=generation;
    client=google.accounts.oauth2.initTokenClient({client_id:GOOGLE_CLIENT_ID,
      scope:'https://www.googleapis.com/auth/webmasters.readonly',include_granted_scopes:false,
      callback:response=>{
        if(started!==generation)return reject(Error('CANCELLED'));
        if(response.error||!response.access_token||!google.accounts.oauth2.hasGrantedAllScopes(response,'https://www.googleapis.com/auth/webmasters.readonly'))return reject(Error('A frissítéshez engedélyezni kell a Search Console-adatok olvasását.'));
        googleToken=response.access_token;googleExpires=Date.now()+Math.max(0,Number(response.expires_in)-60)*1000;resolve(googleToken);
      },error_callback:()=>reject(Error('A Google-belépés megszakadt. Engedélyezd a felugró ablakot, majd kattints újra a frissítésre.'))});
    client.requestAccessToken({prompt:''});
  });
}
async function refreshGoogle() {
  if(busy||!snapshot)return;
  const started=generation;const requestController=new AbortController();controller=requestController;setBusy(true);status('Friss Search Console-adatok lekérése…');
  let timeout;
  try {
    const accessToken=await requestGoogleToken();
    if(started!==generation)return;
    timeout=setTimeout(()=>requestController.abort(),60000);
    const updated=await readLatestReport(accessToken,snapshot,{signal:requestController.signal});
    if(started!==generation)return;
    showSnapshot(updated,'Közvetlenül a Google-től frissítve');
    if(!rememberReport(updated))status('A Google-adatok frissültek, de a böngésző nem tudja megőrizni őket az oldal újratöltéséig.',true);
  }catch(error){
    if(error.status===401){googleToken='';googleExpires=0;}
    if(started===generation){
      if(error.name==='AbortError')status('A lekérés túl sokáig tartott. A korábbi adatok láthatók; próbáld újra.',true);
      else handleError(error);
    }
  }finally{clearTimeout(timeout);if(started===generation)setBusy(false);}
}
el('loginForm').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;setBusy(true);status('Bejelentkezés…');const started=generation;
  try {
    const response=await fetch(SUPABASE_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({email:el('email').value,password:el('password').value})});
    const data=await response.json();
    if(started!==generation)return;
    if(!response.ok||!data.access_token)throw Error('Nem sikerült bejelentkezni. Ellenőrizd az emailcímet és a jelszót.');
    clearCachedReport();saveSession(data);el('password').value='';setBusy(false);await loadSaved();
  }catch(error){if(started===generation)handleError(error);}finally{if(started===generation)setBusy(false);}
});
if(GOOGLE_CLIENT_ID) {
  const identity=document.createElement('script');
  identity.src='https://accounts.google.com/gsi/client';
  identity.async=true;
  document.head.append(identity);
  el('reload').hidden=false;
  el('reload').addEventListener('click',refreshGoogle);
}
el('loadSaved').addEventListener('click',()=>loadSaved());
el('logout').addEventListener('click',()=>{clearSession();status('Kijelentkeztél.');});
if(token)loadSaved({restore:true});
else clearCachedReport();
