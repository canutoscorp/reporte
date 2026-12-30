// Private workspace: standard Supabase Auth REST endpoints, no persisted tokens.
// One atomic versioned snapshot. No intervals polling the database.
const CW_URL="https://ohovbjhdawuipamrgjxe.supabase.co";
const CW_KEY="sb_publishable_M2ZsMxTm5nf0Mcb6F3ji2w_baYcLayQ";
const CW_MAX=4*1024*1024-4096;
const CW_IDLE=20*60*1000;
let cwSession=null,cwRevision=0,cwLoginMode="login",cwBusy=false,cwLastCheck=0,cwDraft=null,cwBlocked=false,cwIdleTimer=null,cwRefreshed=false,cwSaveQueue=Promise.resolve(),cwPending=0,cwRemoteUpdated=null;
const cwAuthMessage=(t)=>$("cwLoginMessage").textContent=t;
const cwStatus=(t)=>{updateStorageStatus(t);$("cwSyncStatus").textContent=t;};
function cwClone(x){return JSON.parse(JSON.stringify(x));}
function cwCanonical(v){if(v===null||typeof v!=="object")return JSON.stringify(v);if(Array.isArray(v))return "["+v.map(cwCanonical).join(",")+"]";return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+cwCanonical(v[k])).join(",")+"}";}
function cwSnapshot(){return cwClone({config:state.config,pending:state.pending,delivered:state.delivered,activeCutDate:getActiveCutDate(),activeCutNumber:state.activeCutNumber,nextTicketNumber:state.nextTicketNumber,cutHistory:state.cutHistory,savedAt:new Date().toISOString()});}
function cwValidPayload(p){return p&&typeof p==="object"&&p.config&&typeof p.config==="object"&&p.config.prices&&typeof p.config.prices==="object"&&Array.isArray(p.config.customProducts)&&Array.isArray(p.config.supplies)&&Array.isArray(p.pending)&&Array.isArray(p.delivered)&&Array.isArray(p.cutHistory)&&Number.isSafeInteger(Number(p.activeCutNumber))&&Number.isSafeInteger(Number(p.nextTicketNumber));}
function cwApply(p){
 if(p&&!cwValidPayload(p))throw new Error("Datos no válidos");
 state.config=p?cwClone(p.config):cwClone(defaults.config); state.pending=p?cwClone(p.pending):[];state.delivered=p?cwClone(p.delivered):[];state.cutHistory=p?cwClone(p.cutHistory):[];
 state.activeCutNumber=p?Number(p.activeCutNumber):1;state.nextTicketNumber=p?Number(p.nextTicketNumber):1;state.activeCutDate=p?.activeCutDate||todayISO();
 ensureCutFields();syncQuickPricesFromConfig();$("filterDate").value=state.activeCutDate;$("statsDate").value=state.activeCutDate;renderAll();
}
async function cwRaw(path,{method="GET",body,token,headers={}}={}){
 const h={apikey:CW_KEY,...headers};if(token)h.Authorization="Bearer "+token;if(body!==undefined)h["Content-Type"]="application/json";
 const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),14000);
 try{
  const res=await fetch(CW_URL+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),signal:ctrl.signal,cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer"});
  let data=null;try{data=await res.json();}catch{}
  if(!res.ok){const err=new Error("Solicitud no completada");err.status=res.status;throw err;}
  return data;
 }finally{clearTimeout(timeout);}
}
function cwSetSession(s){
 if(!s?.access_token||!s.refresh_token||!s.user?.id)throw new Error("Sesión inválida");
 cwSession={access_token:s.access_token,refresh_token:s.refresh_token,user:{id:s.user.id},expires_at:Number(s.expires_at||Date.now()/1000+Number(s.expires_in||3600))};
}
async function cwToken(){
 if(!cwSession)throw new Error("Sesión cerrada");
 if(cwSession.expires_at-Date.now()/1000<60){
  const s=await cwRaw("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:{refresh_token:cwSession.refresh_token}});cwSetSession(s);
 }
 return cwSession.access_token;
}
async function cwApi(path,opts={}){const token=await cwToken();return cwRaw(path,{...opts,token});}
const cwRowPath=(columns)=>"/rest/v1/cw_workspace?owner_id=eq."+encodeURIComponent(cwSession.user.id)+"&select="+encodeURIComponent(columns);
async function cwFetchWorkspace(){
 const rows=await cwApi(cwRowPath("revision,payload,updated_at"));
 if(!Array.isArray(rows)||rows.length>1)throw new Error("Respuesta no válida");
 return rows[0]||null;
}
function cwMarkRow(row){cwRevision=row?Number(row.revision):0;cwRemoteUpdated=row?.updated_at||null;cwLastCheck=Date.now();}
function cwTouch(){if(!cwSession)return;clearTimeout(cwIdleTimer);cwIdleTimer=setTimeout(()=>{if(cwPending||cwDraft){cwTouch();return;}cwSignOut();},CW_IDLE);}
async function cwSignOut(){
 if(cwPending||cwBlocked){if(cwDraft){$("cwRecoverStatus").textContent="Descarga tus cambios antes de cerrar sesión.";}return;}
 clearTimeout(cwIdleTimer);const token=cwSession?.access_token;cwSession=null;$("cwApp").hidden=true;$("cwApp").inert=true;document.body.classList.add("cw-locked");
 try{if(token)await cwRaw("/auth/v1/logout?scope=local",{method:"POST",token});}catch{}
 location.replace(location.pathname);
}
async function cwCheckAccess(){
 const rows=await cwApi("/rest/v1/cw_owner_access?select=owner_id");
 if(!Array.isArray(rows)||rows.length!==1||rows[0].owner_id!==cwSession.user.id){cwSession=null;throw new Error("Cuenta no autorizada");}
}
async function cwCheckOldLocal(){
 // Legacy local data from the pre-login version. Never upload automatically.
 try{await openDB();const old=await idbGet("appData");if(!old||!cwValidPayload(old))return null;
 const f=old.config.finance,p=old.config.personalFinance;
 const meaningful=old.pending.length||old.delivered.length||old.cutHistory.length||
 (f&&(f.payments?.length||f.expenses?.length||Object.keys(f.inventory||{}).length))||
 (p&&(p.movements?.length||p.goal?.length||p.goalConfig))||old.config.customProducts?.length||old.config.supplies?.length;
 return meaningful?old:null;
 }catch{return null;}finally{if(db){db.close();db=null;}}
}
async function cwOpen(){
 await cwCheckAccess();const row=await cwFetchWorkspace();cwMarkRow(row);cwApply(row?.payload||null);
 const old=await cwCheckOldLocal();$("cwLogin").hidden=true;$("cwApp").hidden=false;$("cwApp").inert=false;document.body.classList.remove("cw-locked");
 showView("inicio");cwStatus("Sincronizado · privado");cwTouch();
 if(old){$("cwLegacy").hidden=false;$("cwLegacyText").textContent=cwRevision?"Hay datos locales anteriores. Descarga un respaldo; no se sobrescribirá la nube.":"Encontré datos locales de la versión anterior. Si te pertenecen, puedes importarlos voluntariamente a tu cuenta."; $("cwLegacyBackup").onclick=()=>downloadJSON("canutos-wings-respaldo-local.json",{appData:old});$("cwLegacyImport").hidden=!!cwRevision;$("cwLegacyImport").onclick=async()=>{if(cwRevision||!confirm("¿Importar los registros locales de este navegador a tu cuenta privada?"))return;try{cwApply(old);await saveData();$("cwLegacy").hidden=true;}catch{}};}
}
async function cwLoginHandler(e){
 e.preventDefault();if(cwBusy)return;cwBusy=true;$("cwSubmitLogin").disabled=true;$("cwSetupToggle").disabled=true;
 const email=$("cwEmail").value.trim(),password=$("cwPassword").value,activation=$("cwActivationCode").value.trim();
 cwAuthMessage(cwLoginMode==="setup"?"Activando tu cuenta privada…":"Verificando tu acceso…");
 try{
  if(cwLoginMode==="setup"){if(password.length<12||!activation)throw new Error("missing");await cwRaw("/functions/v1/activate-owner",{method:"POST",body:{email,password,code:activation}});cwAuthMessage("Cuenta activada. Entrando…");cwLoginMode="login";cwToggleMode(false);}
  const session=await cwRaw("/auth/v1/token?grant_type=password",{method:"POST",body:{email,password}});
  cwSetSession(session);await cwOpen();
 }catch(err){cwSession=null; $("cwApp").hidden=true;$("cwApp").inert=true;
  cwAuthMessage(err?.status===409?"Si ya activaste tu cuenta, selecciona Iniciar sesión.":err?.status===403?"No se autorizó este acceso. Revisa el código y el correo.":err?.status===429?"Demasiados intentos. Espera un momento.":err?.message==="missing"?"Escribe el código y una contraseña de al menos 12 caracteres.":"No pude iniciar sesión. Revisa tu correo, contraseña o conexión.");
 }finally{$("cwPassword").value="";$("cwActivationCode").value="";cwBusy=false;$("cwSubmitLogin").disabled=false;$("cwSetupToggle").disabled=false;}
}
function cwToggleMode(force){
 cwLoginMode=typeof force==="boolean"?(force?"setup":"login"):(cwLoginMode==="login"?"setup":"login");const setup=cwLoginMode==="setup";
 $("cwAuthTitle").textContent=setup?"Activa tu cuenta":"Inicia sesión";$("cwAuthSub").textContent=setup?"Usa tu código privado una sola vez y crea una contraseña que solo tú conozcas.":"Tu punto de venta y tus finanzas, protegidos y disponibles en tus dispositivos.";
 $("cwSetupFields").hidden=!setup;$("cwActivationCode").required=setup;$("cwPassword").autocomplete=setup?"new-password":"current-password";$("cwSubmitLogin").textContent=setup?"Activar y entrar":"Entrar a mi cuenta";$("cwSetupToggle").textContent=setup?"Volver a iniciar sesión":"¿Primera vez? Activar mi cuenta";
}
function cwRecovery(error,snapshot){
 cwBlocked=true;cwDraft=snapshot;$("cwApp").inert=true;$("cwRecover").hidden=false;const conflict=error?.status===409,large=error?.status===413;
 $("cwRecoverTitle").textContent=large?"Límite de tamaño del registro":conflict?"Otro dispositivo guardó cambios":"Problema de sincronización";
 $("cwRecoverText").textContent=large?"El respaldo supera el límite del registro. Descárgalo antes de continuar; podemos archivar cortes antiguos sin contratar un plan de pago.":conflict?"Para proteger tus registros, no sobrescribí la versión de la nube. Descarga tus cambios y carga la versión actual para continuar. Puedes revisar ambos respaldos antes de importar.":"Los cambios no se confirmaron en la nube. Puedes reintentar o descargar un respaldo sin perder tus registros.";
 $("cwRecoverRetry").hidden=conflict||large;$("cwRecoverStatus").textContent="Tus cambios están en la memoria de esta sesión. No cierres la página hasta guardar o descargar el respaldo.";
 cwStatus("Guardado pendiente");
}
async function cwCommit(snapshot){
 if(!cwSession||cwBlocked)throw new Error("Guardado bloqueado");
 if(new TextEncoder().encode(JSON.stringify(snapshot)).length>CW_MAX){const err=new Error("capacidad");err.status=413;throw err;}
 const next=cwRevision+1;let rows;
 if(cwRevision===0){rows=await cwApi("/rest/v1/cw_workspace?select=revision,updated_at",{method:"POST",body:{owner_id:cwSession.user.id,revision:1,payload:snapshot},headers:{Prefer:"return=representation"}});}
 else{rows=await cwApi(cwRowPath("revision,updated_at")+"&revision=eq."+cwRevision,{method:"PATCH",body:{revision:next,payload:snapshot},headers:{Prefer:"return=representation"}});}
 if(!Array.isArray(rows)||rows.length!==1||Number(rows[0].revision)!==next){const err=new Error("conflicto");err.status=409;throw err;}
 cwMarkRow(rows[0]);cwStatus("Sincronizado · privado");
}
async function cwQueueSave(snapshot){
 if(!cwSession||cwBlocked)throw new Error("Sesión no disponible");
 cwPending++;$("cwApp").inert=true;cwStatus("Guardando…");
 const task=cwSaveQueue.catch(()=>{}).then(async()=>{if(cwBlocked){cwDraft=snapshot;throw new Error("Guardado previo pendiente");}try{await cwCommit(snapshot);}catch(error){cwRecovery(error,snapshot);throw error;}});
 cwSaveQueue=task;
 try{return await task;}finally{cwPending--;if(!cwPending&&!cwBlocked){$("cwApp").inert=false;cwTouch();}}
}
async function cwRetry(){
 if(!cwDraft||cwPending)return;$("cwRecoverRetry").disabled=true;$("cwRecoverRefresh").disabled=true;
 try{
 const remote=await cwFetchWorkspace();
 if(remote&&cwCanonical(remote.payload)===cwCanonical(cwDraft)){cwMarkRow(remote);cwApply(remote.payload);}
 else if(Number(remote?.revision||0)===cwRevision){cwBlocked=false;await cwCommit(cwDraft);cwApply(cwDraft);}
 else{cwRecovery({status:409},cwDraft);return;}
 cwDraft=null;cwBlocked=false;$("cwRecover").hidden=true;$("cwApp").inert=false;cwStatus("Sincronizado · privado");cwTouch();
 }catch(err){cwBlocked=true;$("cwRecoverStatus").textContent="Sigue sin confirmarse. No cierres la página sin descargar un respaldo.";}
 finally{$("cwRecoverRetry").disabled=false;$("cwRecoverRefresh").disabled=false;}
}
async function cwRefresh(force=false){
 if(!cwSession||cwPending||cwBlocked||(!force&&Date.now()-cwLastCheck<30000))return;
 if(!force&&!$("inicio").classList.contains("active"))return;
 cwLastCheck=Date.now();cwStatus("Buscando cambios…");$("cwApp").inert=true;
 try{const meta=await cwApi(cwRowPath("revision,updated_at"));if(!Array.isArray(meta)||meta.length>1)throw new Error("Respuesta inválida");
 if(Number(meta[0]?.revision||0)!==cwRevision){const row=await cwFetchWorkspace();cwMarkRow(row);cwApply(row?.payload||null);}
 cwStatus("Sincronizado · privado");
 }catch{cwStatus("Sin conexión · actualiza al volver");}
 finally{if(!cwBlocked)$("cwApp").inert=false;}
}
async function cwRecoverLoad(){
 if(!confirm("¿Cargar la versión de la nube y descartar el intento de guardado local? Descarga primero el respaldo si necesitas conservarlo."))return;
 $("cwRecoverRefresh").disabled=true;try{const row=await cwFetchWorkspace();cwMarkRow(row);cwApply(row?.payload||null);cwDraft=null;cwBlocked=false;$("cwRecover").hidden=true;$("cwApp").inert=false;cwStatus("Sincronizado · privado");cwTouch();}
 catch{$("cwRecoverStatus").textContent="No pudo cargarse la nube. Conserva el respaldo.";}finally{$("cwRecoverRefresh").disabled=false;}
}
function cwSetupUi(){
 document.body.classList.add("cw-locked");$("cwApp").hidden=true;$("cwApp").inert=true;
 $("cwLoginForm").addEventListener("submit",cwLoginHandler);$("cwSetupToggle").addEventListener("click",()=>{cwToggleMode();cwAuthMessage("");});
 $("cwShowPass").addEventListener("click",()=>{const p=$("cwPassword");p.type=p.type==="password"?"text":"password";$("cwShowPass").textContent=p.type==="password"?"Ver":"Ocultar";});
 $("cwLogout").addEventListener("click",()=>{if(confirm("¿Cerrar sesión? Tus datos guardados seguirán en tu cuenta."))cwSignOut();});
 $("cwRefresh").addEventListener("click",()=>cwRefresh(true));$("cwRecoverRetry").addEventListener("click",cwRetry);$("cwRecoverRefresh").addEventListener("click",cwRecoverLoad);
 $("cwRecoverBackup").addEventListener("click",()=>{if(cwDraft)downloadJSON("canutos-wings-cambios-pendientes.json",{appData:cwDraft});$("cwRecoverStatus").textContent="Si tu navegador confirmó la descarga, conserva el archivo en un lugar privado.";});
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)cwRefresh(false);});for(const ev of ["pointerdown","keydown","touchstart"])document.addEventListener(ev,cwTouch,{passive:true});
 window.addEventListener("beforeunload",e=>{if(cwPending||cwDraft){e.preventDefault();e.returnValue="";}});
 window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
 const finish=()=>{$("cwSplash").hidden=true;$("cwLogin").hidden=false;};
 $("cwSkip").addEventListener("click",finish);setTimeout(finish,matchMedia("(prefers-reduced-motion: reduce)").matches?100:2600);
 // The installable app shell has no financial or authentication records cached.
 if("serviceWorker" in navigator&&location.protocol==="https:")navigator.serviceWorker.register("canuto-sw.js").catch(()=>{});
}
