"use strict";
const socket=io();
const $=id=>document.getElementById(id);
const views=["auth","lobby","room"];
let currentCode=null,myId=null,myUser=null,authMode="login",localStream=null,muted=false;
const peers=new Map(),remoteAudio=new Map();
function showView(id){views.forEach(v=>$(v).classList.toggle("hidden",v!==id));}
function toast(s){const el=$("toast");el.textContent=s;el.classList.add("show");clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove("show"),2500);}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function time(at){return new Date(at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"});}
async function api(url,options={}){const r=await fetch(url,{credentials:"same-origin",headers:{"Content-Type":"application/json",...(options.headers||{})},...options});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||"Erro na solicitação.");return data;}
async function init(){try{const d=await api("/api/me");if(d.user){myUser=d.user;socket.connect();showLobby();}else showView("auth");}catch{showView("auth");}}
function showLobby(){ $("currentUser").textContent=myUser.username;showView("lobby");loadSpotifyStatus();loadSystems();}
$("showLogin").onclick=()=>setAuthMode("login");$("showRegister").onclick=()=>setAuthMode("register");
function setAuthMode(mode){authMode=mode;$("showLogin").classList.toggle("active",mode==="login");$("showRegister").classList.toggle("active",mode==="register");$("authSubmit").textContent=mode==="login"?"Entrar":"Criar conta";$("authPassword").autocomplete=mode==="login"?"current-password":"new-password";$("authError").textContent="";}
$("authSubmit").onclick=async()=>{try{const d=await api("/api/"+(authMode==="login"?"login":"register"),{method:"POST",body:JSON.stringify({username:$("authUsername").value.trim(),password:$("authPassword").value})});myUser=d.user;socket.connect();showLobby();}catch(e){$("authError").textContent=e.message;}};
$("authPassword").addEventListener("keydown",e=>{if(e.key==="Enter")$("authSubmit").click();});
$("logout").onclick=async()=>{await api("/api/logout",{method:"POST"});socket.disconnect();myUser=null;showView("auth");};
$("createRoom").onclick=()=>socket.emit("room:create",r=>r.ok?enterRoom(r):$("lobbyError").textContent=r.error);
$("joinRoom").onclick=()=>socket.emit("room:join",{code:$("roomCode").value.trim()},r=>r.ok?enterRoom(r):$("lobbyError").textContent=r.error);
$("roomCode").oninput=e=>e.target.value=e.target.value.replace(/\D/g,"").slice(0,4);
$("roomCode").onkeydown=e=>{if(e.key==="Enter")$("joinRoom").click();};
function enterRoom(r){currentCode=r.code;myId=r.selfId;$("roomCodeLabel").textContent=r.code;$("chatMessages").innerHTML="";$("rollHistory").innerHTML="";r.messages.forEach(addMessage);r.rolls.forEach(addRoll);renderParticipants(r.participants);showView("room");toast("Você entrou na sala "+r.code);}
$("copyCode").onclick=async()=>{try{await navigator.clipboard.writeText(currentCode);toast("Código copiado!");}catch{toast("Código: "+currentCode);}};
function addMessage(m){const n=document.createElement("div");n.className="message";n.innerHTML=`<div class="avatar">${esc((m.sender||"?")[0].toUpperCase())}</div><div class="message-body"><div class="message-meta">${esc(m.sender)}<time>${time(m.at)}</time></div><div class="message-text">${esc(m.text)}</div></div>`;$("chatMessages").append(n);$("chatMessages").scrollTop=$("chatMessages").scrollHeight;}
function addSystem(m){const n=document.createElement("div");n.className="system-message";n.textContent=m.text+" · "+time(m.at);$("chatMessages").append(n);}
$("chatForm").onsubmit=e=>{e.preventDefault();const text=$("chatInput").value.trim();if(text)socket.emit("chat:send",{text},r=>{if(r.ok)$("chatInput").value="";});};
function addRoll(r){const n=document.createElement("div");n.className="roll-item";const buff=r.buff&&r.buff!=="normal"?" · "+(r.buff==="advantage"?"Vantagem":"Desvantagem"):"";const mod=r.modifier?` ${r.modifier>0?"+":""}${r.modifier}`:"";n.innerHTML=`<div class="roll-item-top"><span>${esc(r.sender)} · ${time(r.at)}</span><strong>D${r.sides} × ${r.count}</strong></div><div class="roll-values">[ ${r.values.join(" · ")} ] = ${r.baseTotal??r.total}${mod} <b>= ${r.total}</b>${buff}</div>`;$("rollHistory").prepend(n);$("lastRoll").querySelector("strong").textContent=r.total;}
function roll(sides){const count=Math.max(1,Math.min(20,Number($("diceCount").value)||1)),modifier=Math.max(-100000,Math.min(100000,Number($("diceModifier").value)||0)),buff=$("buffType").value;socket.emit("dice:roll",{sides,count,modifier,buff},r=>{if(!r.ok)toast(r.error||"Falha na rolagem.");});}
document.querySelectorAll(".die").forEach(b=>b.onclick=()=>roll(Number(b.dataset.sides)));
$("rollCustom").onclick=()=>{const n=Number($("customSides").value);if(!Number.isInteger(n)||n<2||n>100000)return toast("Escolha um dado entre D2 e D100000.");roll(n);};
$("clearRolls").onclick=()=>{$("rollHistory").innerHTML="";toast("Visualização limpa; histórico salvo na conta.");};
function renderParticipants(list){$("participantCount").textContent=list.length;$("participants").innerHTML=list.map(p=>`<li class="participant"><span class="avatar">${esc(p.name[0].toUpperCase())}</span><span>${esc(p.name)}${p.id===myId?" (você)":""}</span><span class="mic-state">${p.micOn?"●":"○"}</span></li>`).join("");}
$("openHistory").onclick=async()=>{try{const d=await api("/api/dice-history");$("personalHistory").innerHTML=d.history.length?d.history.map(r=>`<div class="history-row"><b>${esc(r.username)}</b> · Sala ${r.room_code} · D${r.sides} × ${r.count}<div>[${r.values.join(", ")}] · base ${r.base_total} · modificador ${r.modifier>=0?"+":""}${r.modifier} · <b>Total ${r.total}</b></div><small>${new Date(r.at).toLocaleString("pt-BR")} · ${esc(r.buff)}</small></div>`).join(""):"<p class='hint'>Você ainda não fez rolagens.</p>";$("historyModal").classList.remove("hidden");}catch(e){toast(e.message);}};
$("closeHistory").onclick=()=>$("historyModal").classList.add("hidden");

// Biblioteca Kadme — catálogo comunitário de sistemas de RPG.
async function loadSystems(query=""){
 try{
  const d=await api("/api/systems"+(query?"?q="+encodeURIComponent(query):""));
  $("systemsGrid").innerHTML=d.systems.length?d.systems.map(x=>`<article class="system-card"><div class="system-card-top"><span class="system-kicker">SISTEMA DE RPG</span><span class="system-date">${new Date(x.created_at).toLocaleDateString("pt-BR")}</span></div><h3>${esc(x.name)}</h3><p class="system-tagline">${esc(x.tagline||"Sistema criado pela comunidade")}</p><p class="system-description">${esc(x.description)}</p><div class="system-card-footer"><span>Por <b>${esc(x.author_name)}</b></span><button class="secondary small" data-system-id="${esc(x.id)}">Ver sistema</button></div></article>`).join(""):`<div class="empty-library"><strong>Nenhum sistema encontrado.</strong><p>Que tal publicar o primeiro?</p><button class="secondary" id="emptyAddSystem">Adicionar sistema</button></div>`;
  document.querySelectorAll("[data-system-id]").forEach(b=>b.onclick=()=>openSystem(b.dataset.systemId));
  const empty=$("emptyAddSystem");if(empty)empty.onclick=()=>openSystemForm();
 }catch(e){$("systemsGrid").innerHTML=`<p class="error">${esc(e.message)}</p>`;}
}
function openSystemForm(){ $("systemForm").reset();$("systemFormError").textContent="";$("systemCreateModal").classList.remove("hidden"); }
$("newSystem").onclick=openSystemForm;
$("closeSystemCreate").onclick=()=>$ ("systemCreateModal").classList.add("hidden");
$("searchSystems").onclick=()=>loadSystems($("systemSearch").value.trim());
$("systemSearch").addEventListener("keydown",e=>{if(e.key==="Enter")$("searchSystems").click();});
$("systemForm").onsubmit=async e=>{
 e.preventDefault();$("systemFormError").textContent="";
 const payload={name:$("systemName").value.trim(),tagline:$("systemTagline").value.trim(),description:$("systemDescription").value.trim(),rulesText:$("systemRules").value.trim(),attributes:$("systemAttributes").value.split(",").map(x=>x.trim()).filter(Boolean)};
 try{await api("/api/systems",{method:"POST",body:JSON.stringify(payload)});$("systemCreateModal").classList.add("hidden");$("systemSearch").value="";await loadSystems();toast("Sistema publicado na Biblioteca Kadme!");}
 catch(err){$("systemFormError").textContent=err.message;}
};
async function openSystem(id){
 try{const d=await api("/api/systems/"+encodeURIComponent(id)),x=d.system;$("systemDetailName").textContent=x.name;
 const attrs=x.attributes?.length?`<section class="system-detail-section"><h3>Atributos</h3><div class="attribute-chips">${x.attributes.map(a=>`<span>${esc(a)}</span>`).join("")}</div></section>`:"";
 $("systemDetailContent").innerHTML=`<p class="system-tagline">${esc(x.tagline||"")}</p><p class="system-author">Criado por <b>${esc(x.author_name)}</b> · ${new Date(x.created_at).toLocaleDateString("pt-BR")}</p><section class="system-detail-section"><h3>Sobre o sistema</h3><p>${esc(x.description)}</p></section>${attrs}<section class="system-detail-section"><h3>Regras</h3><div class="system-rules">${esc(x.rules_text)}</div></section>`;
 $("systemDetailModal").classList.remove("hidden");
 }catch(e){toast(e.message);}
}
$("closeSystemDetail").onclick=()=>$ ("systemDetailModal").classList.add("hidden");

async function startVoice(){if(!navigator.mediaDevices?.getUserMedia)return toast("A voz exige HTTPS ou localhost.");try{localStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});$("joinVoice").disabled=true;$("joinVoice").textContent="Microfone ativo";$("muteVoice").disabled=false;$("voiceStatus").textContent="Microfone conectado";$("voiceStatus").parentElement.parentElement.classList.add("active");socket.emit("member:mic",{micOn:true});socket.emit("voice:refresh");}catch(e){toast("Não foi possível acessar o microfone.");}}
$("joinVoice").onclick=startVoice;$("muteVoice").onclick=()=>{if(!localStream)return;muted=!muted;localStream.getAudioTracks().forEach(t=>t.enabled=!muted);$("muteVoice").textContent=muted?"Ativar áudio":"Silenciar";socket.emit("member:mic",{micOn:!muted});};
async function makePeer(id,initiator){if(peers.has(id)||!localStream)return;const pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});peers.set(id,pc);localStream.getTracks().forEach(t=>pc.addTrack(t,localStream));pc.onicecandidate=e=>{if(e.candidate)socket.emit("voice:signal",{to:id,data:{candidate:e.candidate}});};pc.ontrack=e=>{let a=remoteAudio.get(id);if(!a){a=document.createElement("audio");a.autoplay=true;a.playsInline=true;document.body.append(a);remoteAudio.set(id,a);}a.srcObject=e.streams[0];a.play().catch(()=>{});};pc.onconnectionstatechange=()=>{if(["failed","closed","disconnected"].includes(pc.connectionState))closePeer(id);};if(initiator){const offer=await pc.createOffer();await pc.setLocalDescription(offer);socket.emit("voice:signal",{to:id,data:{description:pc.localDescription}});}}
function closePeer(id){peers.get(id)?.close();peers.delete(id);const a=remoteAudio.get(id);if(a){a.srcObject=null;a.remove();}remoteAudio.delete(id);}
socket.on("room:participants",list=>{renderParticipants(list);if(localStream){const ids=new Set(list.map(p=>p.id));for(const id of peers.keys())if(!ids.has(id))closePeer(id);list.filter(p=>p.id!==myId).forEach(p=>makePeer(p.id,myId.localeCompare(p.id)<0));}});
socket.on("voice:signal",async({from,data})=>{if(!localStream)return;try{if(!peers.has(from))await makePeer(from,false);const pc=peers.get(from);if(data.description){await pc.setRemoteDescription(data.description);if(data.description.type==="offer"){const answer=await pc.createAnswer();await pc.setLocalDescription(answer);socket.emit("voice:signal",{to:from,data:{description:pc.localDescription}});}}else if(data.candidate)await pc.addIceCandidate(data.candidate);}catch(e){console.warn(e);}});
socket.on("chat:message",addMessage);socket.on("room:system",addSystem);socket.on("dice:result",addRoll);
async function leaveRoom(){localStream?.getTracks().forEach(t=>t.stop());localStream=null;[...peers.keys()].forEach(closePeer);socket.emit("room:leave");currentCode=null;showLobby();$("joinVoice").disabled=false;$("joinVoice").textContent="Ativar microfone";$("muteVoice").disabled=true;$("voiceStatus").textContent="Desconectado";$("voiceStatus").parentElement.parentElement.classList.remove("active");}
$("leaveRoom").onclick=leaveRoom;
socket.on("connect",()=>{});socket.on("connect_error",()=>{});
/* Spotify OAuth 2.0 Authorization Code + PKCE */
function base64url(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
async function sha256(v){return crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));}
async function loadSpotifyStatus(){try{const d=await api("/api/spotify/status");$("spotifyStatus").textContent=d.connected?"Conta conectada":"Não conectado";$("spotifyControls").classList.toggle("hidden",!d.connected);$("spotifyConnect").classList.toggle("hidden",d.connected);}catch{}}
$("spotifyConnect").onclick=async()=>{try{const c=await api("/api/spotify/config");if(!c.configured)return toast("O administrador precisa configurar SPOTIFY_CLIENT_ID e SPOTIFY_REDIRECT_URI.");const verifier=base64url(crypto.getRandomValues(new Uint8Array(64)));sessionStorage.setItem("spotify_verifier",verifier);sessionStorage.setItem("spotify_redirect",c.redirectUri);const challenge=base64url(await sha256(verifier));const state=base64url(crypto.getRandomValues(new Uint8Array(16)));sessionStorage.setItem("spotify_state",state);const params=new URLSearchParams({client_id:c.clientId,response_type:"code",redirect_uri:c.redirectUri,code_challenge_method:"S256",code_challenge:challenge,state,scope:"user-read-playback-state user-modify-playback-state"});location.href="https://accounts.spotify.com/authorize?"+params.toString();}catch(e){toast(e.message);}};
async function spotifyCallback(){const p=new URLSearchParams(location.search),code=p.get("code"),state=p.get("state"),error=p.get("error");if(error){history.replaceState({}, "", "/");toast("Conexão com Spotify cancelada.");return;}if(!code)return;if(state!==sessionStorage.getItem("spotify_state")){history.replaceState({}, "", "/");return toast("Estado de autorização inválido.");}try{await api("/api/spotify/exchange",{method:"POST",body:JSON.stringify({code,verifier:sessionStorage.getItem("spotify_verifier"),redirectUri:sessionStorage.getItem("spotify_redirect")})});toast("Spotify conectado!");}catch(e){toast(e.message);}finally{["spotify_verifier","spotify_redirect","spotify_state"].forEach(k=>sessionStorage.removeItem(k));history.replaceState({}, "", "/");loadSpotifyStatus();}}
async function spotifyPlayer(){try{const d=await api("/api/spotify/player");$("spotifyTrack").textContent=d.active?`${d.track} — ${d.artist} · ${d.device}`:"Abra o Spotify em um dispositivo para começar."; }catch(e){toast(e.message);}}
document.querySelectorAll("[data-spotify]").forEach(b=>b.onclick=async()=>{try{await api("/api/spotify/control",{method:"POST",body:JSON.stringify({action:b.dataset.spotify})});setTimeout(spotifyPlayer,700);}catch(e){toast(e.message);}});
$("spotifyRefresh").onclick=spotifyPlayer;$("spotifyDisconnect").onclick=async()=>{await api("/api/spotify/disconnect",{method:"POST"});loadSpotifyStatus();toast("Spotify desconectado.");};
$("loadSpotifyEmbed").onclick=()=>{const raw=$("spotifyEmbedUrl").value.trim();const m=raw.match(/open\.spotify\.com\/(playlist|album|track|episode)\/([A-Za-z0-9]+)/);if(!m)return toast("Cole um link público válido do Spotify.");$("spotifyEmbed").innerHTML=`<iframe src="https://open.spotify.com/embed/${m[1]}/${m[2]}?utm_source=generator" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;};
if(location.search.includes("code="))spotifyCallback();
init();
