"use strict";
require("dotenv").config?.();
const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });
const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || "CHANGE-ME-BEFORE-DEPLOYING-" + crypto.randomBytes(24).toString("hex");
const db = new Database(path.join(__dirname, "data.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL COLLATE NOCASE UNIQUE,
 password_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dice_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 username TEXT NOT NULL,
 room_code TEXT NOT NULL,
 sides INTEGER NOT NULL,
 count INTEGER NOT NULL,
 values_json TEXT NOT NULL,
 base_total INTEGER NOT NULL,
 modifier INTEGER NOT NULL,
 total INTEGER NOT NULL,
 buff TEXT NOT NULL,
 at INTEGER NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_dice_user ON dice_history(user_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_dice_room ON dice_history(room_code, at DESC);
CREATE TABLE IF NOT EXISTS spotify_tokens (
 user_id INTEGER PRIMARY KEY,
 access_token TEXT NOT NULL,
 refresh_token TEXT,
 expires_at INTEGER NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS game_systems (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 tagline TEXT NOT NULL DEFAULT '',
 description TEXT NOT NULL,
 rules_text TEXT NOT NULL,
 attributes_json TEXT NOT NULL DEFAULT '[]',
 author_id INTEGER NOT NULL,
 author_name TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 FOREIGN KEY(author_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_systems_created ON game_systems(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_systems_name ON game_systems(name COLLATE NOCASE);
`);

const sessionMiddleware = session({
 store: new SQLiteStore({ db: "sessions.sqlite", dir: __dirname }),
 secret: SESSION_SECRET, resave: false, saveUninitialized: false,
 cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 1000*60*60*24*14 }
});
app.use(express.json({limit:"30kb"}));
app.use(sessionMiddleware);
app.use(express.static(path.join(__dirname,"public")));
io.engine.use(sessionMiddleware);

const rooms = new Map();
const MAX_ROOM_SIZE = 12;
const statements = {
 userByName: db.prepare("SELECT * FROM users WHERE username = ?"),
 createUser: db.prepare("INSERT INTO users(username,password_hash,created_at) VALUES(?,?,?)"),
 historyUser: db.prepare("SELECT id,username,room_code,sides,count,values_json,base_total,modifier,total,buff,at FROM dice_history WHERE user_id=? ORDER BY at DESC LIMIT 100"),
 historyRoom: db.prepare("SELECT id,username,room_code,sides,count,values_json,base_total,modifier,total,buff,at FROM dice_history WHERE room_code=? ORDER BY at DESC LIMIT 100"),
 insertRoll: db.prepare("INSERT INTO dice_history(user_id,username,room_code,sides,count,values_json,base_total,modifier,total,buff,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)"),
 spotifyGet: db.prepare("SELECT * FROM spotify_tokens WHERE user_id=?"),
 spotifySave: db.prepare("INSERT INTO spotify_tokens(user_id,access_token,refresh_token,expires_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET access_token=excluded.access_token,refresh_token=COALESCE(excluded.refresh_token,spotify_tokens.refresh_token),expires_at=excluded.expires_at"),
 spotifyDelete: db.prepare("DELETE FROM spotify_tokens WHERE user_id=?")
};

function safeUser(user){ return {id:user.id, username:user.username}; }
function requireAuth(req,res,next){ if(!req.session.user) return res.status(401).json({error:"Faça login para continuar."}); next(); }
function validUsername(v){ return typeof v==="string" && /^[\p{L}\p{N}_-]{3,20}$/u.test(v); }
function cleanName(v){ return String(v||"Jogador").trim().replace(/[<>]/g,"").slice(0,24)||"Jogador"; }

app.get("/api/me",(req,res)=>res.json({user:req.session.user||null,spotifyConfigured:Boolean(process.env.SPOTIFY_CLIENT_ID)}));
app.post("/api/register", async (req,res)=>{
 const username=String(req.body.username||"").trim();
 const password=String(req.body.password||"");
 if(!validUsername(username)) return res.status(400).json({error:"O usuário deve ter 3–20 caracteres: letras, números, _ ou -."});
 if(password.length<8 || password.length>128) return res.status(400).json({error:"A senha deve ter entre 8 e 128 caracteres."});
 if(statements.userByName.get(username)) return res.status(409).json({error:"Esse nome de usuário já está em uso."});
 try{
  const hash=await bcrypt.hash(password,12);
  const result=statements.createUser.run(username,hash,Date.now());
  req.session.user={id:Number(result.lastInsertRowid),username};
  res.json({user:req.session.user});
 }catch(e){res.status(500).json({error:"Não foi possível criar a conta."});}
});
app.post("/api/login", async (req,res)=>{
 const username=String(req.body.username||"").trim(), password=String(req.body.password||"");
 const user=statements.userByName.get(username);
 if(!user || !(await bcrypt.compare(password,user.password_hash))) return res.status(401).json({error:"Usuário ou senha incorretos."});
 req.session.user=safeUser(user); res.json({user:req.session.user});
});
app.post("/api/logout",requireAuth,(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/dice-history",requireAuth,(req,res)=>{
 const rows=statements.historyUser.all(req.session.user.id).map(r=>({...r,values:JSON.parse(r.values_json)}));
 res.json({history:rows});
});

// Biblioteca Kadme: sistemas comunitários publicados por qualquer conta autenticada.
app.get("/api/systems",requireAuth,(req,res)=>{
 const q=String(req.query.q||"").trim().slice(0,80);
 const rows=q
  ? db.prepare("SELECT id,name,tagline,description,author_name,created_at,updated_at FROM game_systems WHERE name LIKE ? OR tagline LIKE ? OR description LIKE ? ORDER BY created_at DESC LIMIT 100").all(`%${q}%`,`%${q}%`,`%${q}%`)
  : db.prepare("SELECT id,name,tagline,description,author_name,created_at,updated_at FROM game_systems ORDER BY created_at DESC LIMIT 100").all();
 res.json({systems:rows});
});
app.get("/api/systems/:id",requireAuth,(req,res)=>{
 const row=db.prepare("SELECT id,name,tagline,description,rules_text,attributes_json,author_id,author_name,created_at,updated_at FROM game_systems WHERE id=?").get(req.params.id);
 if(!row)return res.status(404).json({error:"Sistema não encontrado."});
 res.json({system:{...row,attributes:JSON.parse(row.attributes_json)}});
});
app.post("/api/systems",requireAuth,(req,res)=>{
 const name=String(req.body.name||"").trim();
 const tagline=String(req.body.tagline||"").trim();
 const description=String(req.body.description||"").trim();
 const rulesText=String(req.body.rulesText||"").trim();
 let attributes=Array.isArray(req.body.attributes)?req.body.attributes:[];
 if(name.length<3||name.length>60)return res.status(400).json({error:"O nome deve ter entre 3 e 60 caracteres."});
 if(tagline.length>100)return res.status(400).json({error:"O resumo deve ter no máximo 100 caracteres."});
 if(description.length<20||description.length>1200)return res.status(400).json({error:"A descrição deve ter entre 20 e 1.200 caracteres."});
 if(rulesText.length<20||rulesText.length>12000)return res.status(400).json({error:"As regras devem ter entre 20 e 12.000 caracteres."});
 attributes=attributes.map(v=>String(v||"").trim()).filter(Boolean).slice(0,30);
 if(attributes.some(v=>v.length>40))return res.status(400).json({error:"Cada atributo deve ter no máximo 40 caracteres."});
 const id=crypto.randomUUID(),now=Date.now(),user=req.session.user;
 db.prepare("INSERT INTO game_systems(id,name,tagline,description,rules_text,attributes_json,author_id,author_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
  .run(id,name,tagline,description,rulesText,JSON.stringify(attributes),user.id,user.username,now,now);
 res.status(201).json({system:{id,name,tagline,description,rulesText,attributes,authorName:user.username,createdAt:now}});
});
app.get("/api/spotify/config",requireAuth,(req,res)=>{
 res.json({clientId:process.env.SPOTIFY_CLIENT_ID||null,redirectUri:process.env.SPOTIFY_REDIRECT_URI||null,configured:Boolean(process.env.SPOTIFY_CLIENT_ID&&process.env.SPOTIFY_REDIRECT_URI)});
});
app.get("/api/spotify/status",requireAuth,(req,res)=>{
 res.json({connected:Boolean(statements.spotifyGet.get(req.session.user.id))});
});
app.post("/api/spotify/exchange",requireAuth,async(req,res)=>{
 const {code,verifier,redirectUri}=req.body||{};
 if(!process.env.SPOTIFY_CLIENT_ID) return res.status(503).json({error:"Spotify não configurado no servidor."});
 if(!code||!verifier||redirectUri!==process.env.SPOTIFY_REDIRECT_URI) return res.status(400).json({error:"Dados de autorização inválidos."});
 try{
  const body=new URLSearchParams({client_id:process.env.SPOTIFY_CLIENT_ID,grant_type:"authorization_code",code,redirect_uri:redirectUri,code_verifier:verifier});
  const response=await fetch("https://accounts.spotify.com/api/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
  const data=await response.json();
  if(!response.ok) return res.status(400).json({error:data.error_description||"Falha ao conectar ao Spotify."});
  statements.spotifySave.run(req.session.user.id,data.access_token,data.refresh_token||null,Date.now()+data.expires_in*1000);
  res.json({ok:true});
 }catch(e){res.status(502).json({error:"Não foi possível acessar o Spotify."});}
});
app.post("/api/spotify/disconnect",requireAuth,(req,res)=>{statements.spotifyDelete.run(req.session.user.id);res.json({ok:true});});

async function spotifyAccess(userId){
 const row=statements.spotifyGet.get(userId); if(!row) throw new Error("Spotify não conectado.");
 if(row.expires_at>Date.now()+60000) return row.access_token;
 if(!row.refresh_token) throw new Error("Reconecte sua conta do Spotify.");
 const body=new URLSearchParams({client_id:process.env.SPOTIFY_CLIENT_ID,grant_type:"refresh_token",refresh_token:row.refresh_token});
 const response=await fetch("https://accounts.spotify.com/api/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
 const data=await response.json();
 if(!response.ok) throw new Error("Não foi possível renovar a conexão com Spotify.");
 statements.spotifySave.run(userId,data.access_token,null,Date.now()+data.expires_in*1000);
 return data.access_token;
}
app.get("/api/spotify/player",requireAuth,async(req,res)=>{
 try{
  const token=await spotifyAccess(req.session.user.id);
  const r=await fetch("https://api.spotify.com/v1/me/player",{headers:{Authorization:`Bearer ${token}`}});
  if(r.status===204) return res.json({active:false});
  const data=await r.json(); if(!r.ok) return res.status(r.status).json({error:data.error?.message||"Não foi possível consultar o player."});
  res.json({active:true,is_playing:data.is_playing,device:data.device?.name,track:data.item?.name,artist:data.item?.artists?.map(a=>a.name).join(", "),uri:data.item?.uri});
 }catch(e){res.status(400).json({error:e.message});}
});
app.post("/api/spotify/control",requireAuth,async(req,res)=>{
 const action=req.body.action;
 const paths={play:"/me/player/play",pause:"/me/player/pause",next:"/me/player/next",previous:"/me/player/previous"};
 if(!paths[action]) return res.status(400).json({error:"Ação inválida."});
 try{
  const token=await spotifyAccess(req.session.user.id);
  const r=await fetch("https://api.spotify.com/v1"+paths[action],{method:action==="next"||action==="previous"?"POST":"PUT",headers:{Authorization:`Bearer ${token}`}});
  if(!r.ok && r.status!==204) {const data=await r.json().catch(()=>({}));return res.status(r.status).json({error:data.error?.message||"Falha no controle de reprodução. Verifique se há um dispositivo ativo e se sua conta permite esse recurso."});}
  res.json({ok:true});
 }catch(e){res.status(400).json({error:e.message});}
});
app.get("/health",(_req,res)=>res.json({ok:true}));

function makeCode(){let c;do{c=String(Math.floor(1000+Math.random()*9000));}while(rooms.has(c));return c;}
function validRoom(c){return typeof c==="string"&&/^\d{4}$/.test(c);}
function participants(room){return [...room.members.values()].map(({id,name,micOn})=>({id,name,micOn}));}
function emitRoomState(code){const room=rooms.get(code);if(room)io.to(code).emit("room:participants",participants(room));}
function leaveRoom(socket){
 const code=socket.data.roomCode;if(!code)return;
 const room=rooms.get(code),member=room?.members.get(socket.id);
 socket.leave(code);socket.data.roomCode=null;
 if(!room||!member)return;
 room.members.delete(socket.id);
 socket.to(code).emit("room:system",{text:`${member.name} saiu da sala.`,at:Date.now()});
 emitRoomState(code);if(room.members.size===0)rooms.delete(code);
}
io.on("connection",socket=>{
 const user=socket.request.session?.user;
 if(!user){socket.disconnect(true);return;}
 socket.data.user=user;
 socket.on("room:create",(callback=()=>{})=>{
  const code=makeCode();rooms.set(code,{members:new Map(),messages:[],rolls:[]});join(socket,code,callback);
 });
 socket.on("room:join",({code}={},callback=()=>{})=>join(socket,String(code||"").trim(),callback));
 function join(socket,code,callback){
  const room=rooms.get(code);
  if(!validRoom(code))return callback({ok:false,error:"Código inválido. Use quatro números."});
  if(!room)return callback({ok:false,error:"Sala não encontrada."});
  if(room.members.size>=MAX_ROOM_SIZE)return callback({ok:false,error:"Sala cheia."});
  if(socket.data.roomCode)leaveRoom(socket);
  const member={id:socket.id,name:cleanName(user.username),micOn:false,userId:user.id};
  room.members.set(socket.id,member);socket.join(code);socket.data.roomCode=code;
  const history=statements.historyRoom.all(code).map(r=>({...r,values:JSON.parse(r.values_json)})).reverse();
  callback({ok:true,code,selfId:socket.id,participants:participants(room),messages:room.messages.slice(-100),rolls:history.slice(-100)});
  socket.to(code).emit("room:system",{text:`${member.name} entrou na sala.`,at:Date.now()});emitRoomState(code);
 }
 socket.on("chat:send",({text}={},callback=()=>{})=>{
  const code=socket.data.roomCode,room=rooms.get(code),message=String(text||"").trim().slice(0,1000);
  if(!room||!message)return callback({ok:false});
  const item={id:crypto.randomUUID(),senderId:socket.id,sender:user.username,text:message,at:Date.now()};
  room.messages.push(item);if(room.messages.length>300)room.messages.shift();io.to(code).emit("chat:message",item);callback({ok:true});
 });
 socket.on("dice:roll",({sides,count,modifier,buff}={},callback=()=>{})=>{
  const code=socket.data.roomCode,room=rooms.get(code),n=Number(sides),qty=Math.max(1,Math.min(20,Number(count)||1));
  const mod=Math.max(-100000,Math.min(100000,Number(modifier)||0));
  const buffType=["normal","advantage","disadvantage"].includes(buff)?buff:"normal";
  if(!room||!Number.isInteger(n)||n<2||n>100000)return callback({ok:false,error:"Dado inválido."});
  const values=Array.from({length:qty},()=>{
   if(buffType==="normal")return Math.floor(Math.random()*n)+1;
   const a=Math.floor(Math.random()*n)+1,b=Math.floor(Math.random()*n)+1;
   return buffType==="advantage"?Math.max(a,b):Math.min(a,b);
  });
  const baseTotal=values.reduce((a,b)=>a+b,0),total=baseTotal+mod,at=Date.now();
  const item={id:crypto.randomUUID(),sender:user.username,sides:n,count:qty,values,baseTotal,modifier:mod,total,buff:buffType,at};
  room.rolls.push(item);if(room.rolls.length>200)room.rolls.shift();
  statements.insertRoll.run(user.id,user.username,code,n,qty,JSON.stringify(values),baseTotal,mod,total,buffType,at);
  io.to(code).emit("dice:result",item);callback({ok:true});
 });
 socket.on("room:leave",()=>leaveRoom(socket));
 socket.on("voice:refresh",()=>{const code=socket.data.roomCode;if(code)socket.emit("room:participants",participants(rooms.get(code)));});
 socket.on("member:mic",({micOn}={})=>{const m=rooms.get(socket.data.roomCode)?.members.get(socket.id);if(m){m.micOn=Boolean(micOn);emitRoomState(socket.data.roomCode);}});
 socket.on("voice:signal",({to,data}={})=>{const room=rooms.get(socket.data.roomCode);if(room?.members.has(to)&&data&&typeof data==="object")io.to(to).emit("voice:signal",{from:socket.id,data});});
 socket.on("disconnect",()=>leaveRoom(socket));
});

server.listen(PORT,()=>console.log(`Projeto Kadme em http://localhost:${PORT}`));
