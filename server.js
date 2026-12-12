// Shrinking Planet Brawl - multiplayer game server
// Serves the game files, runs online rooms (up to 8 players, bots fill empty spots) and keeps the leaderboard.
// Start: npm start   (PORT can be set by the host; default 3000)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const Core = require('./public/core.js');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const MAX = Core.MAX_PLAYERS;
const TICK = 1 / 60, SEND_EVERY = 3; // simulate 60 times a second, send updates 20 times a second
const LOBBY_WAIT = 6, RESULTS_WAIT = 7;

// ---------------------------------------------------------------- leaderboard storage
// Saved to data/leaderboard.json. If UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set,
// it is also saved to a free Upstash Redis database so it survives server restarts.
const UP_URL = process.env.UPSTASH_REDIS_REST_URL, UP_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
let board = {}; // token -> { name, wins, kos, games, wk: { id, wins, kos, games } }
const weekId = () => Math.floor((Date.now() / 86400000 + 3) / 7); // weeks start Monday 00:00 UTC
async function loadBoard() {
  try {
    if (UP_URL && UP_TOKEN) {
      const r = await fetch(`${UP_URL}/get/spb_board`, { headers: { Authorization: `Bearer ${UP_TOKEN}` } });
      const j = await r.json();
      if (j && j.result) { board = JSON.parse(j.result); console.log('Leaderboard loaded from Upstash:', Object.keys(board).length, 'players'); return; }
    }
  } catch (e) { console.log('Upstash load failed, using local file', e.message); }
  try { board = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'leaderboard.json'), 'utf8')); console.log('Leaderboard loaded from file:', Object.keys(board).length, 'players'); } catch (e) { board = {}; }
}
let saveTimer = null;
function saveBoard() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const json = JSON.stringify(board);
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(path.join(DATA_DIR, 'leaderboard.json'), json); } catch (e) { console.log('Save failed', e.message); }
    if (UP_URL && UP_TOKEN) {
      try { await fetch(`${UP_URL}/set/spb_board`, { method: 'POST', headers: { Authorization: `Bearer ${UP_TOKEN}` }, body: json }); } catch (e) { console.log('Upstash save failed', e.message); }
    }
  }, 3000);
}
function record(token, name, won, kos) {
  if (!token) return;
  const wk = weekId();
  const r = board[token] || (board[token] = { name, wins: 0, kos: 0, games: 0, wk: { id: wk, wins: 0, kos: 0, games: 0 } });
  r.name = name;
  if (!r.wk || r.wk.id !== wk) r.wk = { id: wk, wins: 0, kos: 0, games: 0 };
  r.games++; r.kos += kos; if (won) r.wins++;
  r.wk.games++; r.wk.kos += kos; if (won) r.wk.wins++;
  saveBoard();
}
function topList(period, token) {
  const wk = weekId();
  const rows = [];
  for (const [t, r] of Object.entries(board)) {
    const s = period === 'week' ? (r.wk && r.wk.id === wk ? r.wk : null) : r;
    if (!s || !s.games) continue;
    rows.push({ name: r.name, wins: s.wins, kos: s.kos, games: s.games, me: t === token });
  }
  rows.sort((a, b) => b.wins - a.wins || b.kos - a.kos || a.games - b.games);
  rows.forEach((r, i) => { r.rank = i + 1; });
  const top = rows.slice(0, 25);
  const mine = rows.find(r => r.me);
  if (mine && mine.rank > 25) top.push(mine);
  return top;
}

// ---------------------------------------------------------------- names
const BAD = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'pussy', 'nigg', 'fag', 'rape', 'nazi', 'hitler', 'porn', 'sex', 'cock', 'slut', 'whore', 'chutiya', 'madarchod', 'bhenchod', 'randi', 'gandu'];
function cleanName(s) {
  s = String(s || '').replace(/[^A-Za-z0-9 _\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);
  const low = s.toLowerCase().replace(/[^a-z]/g, '');
  if (!s || BAD.some(w => low.includes(w))) s = 'Player' + (100 + Math.random() * 900 | 0);
  return s;
}
function cleanSkin(k) {
  k = k || {};
  const color = Number.isInteger(k.color) && k.color >= 0 && k.color <= 0xffffff ? k.color : 0xffcf3f;
  const acc = Number.isInteger(k.acc) && k.acc >= 0 && k.acc <= 6 ? k.acc : 0;
  const s = { color, acc };
  if (Number.isInteger(k.accColor) && k.accColor >= 0 && k.accColor <= 0xffffff) s.accColor = k.accColor;
  if (k.metal) s.metal = true;
  return s;
}

// ---------------------------------------------------------------- rooms
const rooms = new Map();
let roomSeq = 0;
function genCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c; do { c = ''; for (let i = 0; i < 5; i++) c += A[Math.random() * A.length | 0]; } while ([...rooms.values()].some(r => r.code === c));
  return c;
}
class Room {
  constructor(isPrivate) {
    this.id = ++roomSeq; this.private = isPrivate; this.code = genCode();
    this.clients = new Set(); this.host = null;
    this.phase = 'lobby'; this.phaseT = 0; this.tick = 0; this.t0 = Date.now();
    this.game = new Core.Game({ diff: 1, endWhenNoHumans: true });
    rooms.set(this.id, this);
  }
  humans() { return this.clients.size; }
  info() {
    return {
      t: 'room', code: this.code, private: this.private, phase: this.phase, host: this.host ? this.host.id : 0,
      wait: this.phase === 'lobby' && !this.private ? Math.max(0, Math.ceil(LOBBY_WAIT - this.phaseT)) : this.phase === 'results' ? Math.max(0, Math.ceil(RESULTS_WAIT - this.phaseT)) : 0,
      players: [...this.clients].map(c => ({ id: c.id, name: c.name, color: c.skin.color, host: c === this.host }))
    };
  }
  sendRoom() { const m = JSON.stringify(this.info()); for (const c of this.clients) send(c, m); }
  add(c) {
    if (c.room) c.room.remove(c);
    c.room = this; c.ent = null; this.clients.add(c);
    if (!this.host) this.host = c;
    if (this.phase === 'lobby' && !this.private) this.phaseT = Math.min(this.phaseT, LOBBY_WAIT - 3);
    this.sendRoom();
    if (this.phase === 'game') { // join mid-round as a spectator
      send(c, JSON.stringify({ t: 'round', info: this.game.info(), theme: this.game.theme, you: 0, spectate: 1 }));
    }
    if (this.humans() >= MAX && this.phase === 'lobby') this.startRound();
  }
  remove(c) {
    this.clients.delete(c);
    if (c.ent && c.ent.alive) { c.ent.human = false; c.ent.ai = Core.makeAI(Core.BOTCFG[1]); c.ent.speed = 8.6; c.ent.key = null; }
    c.room = null; c.ent = null;
    if (this.host === c) this.host = this.clients.values().next().value || null;
    if (!this.clients.size) { rooms.delete(this.id); return; }
    this.sendRoom();
  }
  startRound() {
    const list = [...this.clients].slice(0, MAX);
    this.game.reset(list.map(c => ({ name: c.name, skin: c.skin, key: c.id })));
    for (const c of this.clients) c.ent = null;
    for (const e of this.game.ents) if (e.human) { const c = list.find(x => x.id === e.key); if (c) { c.ent = e; c.ack = 0; c.q = []; c.cur = null; } }
    this.phase = 'game'; this.phaseT = 0;
    const info = this.game.info();
    for (const c of this.clients) send(c, JSON.stringify({ t: 'round', info, theme: this.game.theme, you: c.ent ? c.ent.id : 0, spectate: c.ent ? 0 : 1 }));
    this.sendRoom();
  }
  endRound() {
    const g = this.game;
    const places = g.ents.map(e => ({ id: e.id, name: e.name, place: e.place || 1, kos: e.kos, human: e.human, color: e.color })).sort((a, b) => a.place - b.place);
    for (const c of this.clients) if (c.ent) record(c.token, c.name, c.ent.place === 1, c.ent.kos);
    this.phase = 'results'; this.phaseT = 0;
    const m = JSON.stringify({ t: 'results', places, next: RESULTS_WAIT });
    for (const c of this.clients) send(c, m);
    this.sendRoom();
  }
  update(dt) {
    this.phaseT += dt;
    if (this.phase === 'lobby') {
      if (!this.private && this.phaseT >= LOBBY_WAIT && this.humans() > 0) this.startRound();
      else if (!this.private && (this.tick % 60) === 0) this.sendRoom();
    } else if (this.phase === 'game') {
      if (this.game.state !== 'countdown') for (const c of this.clients) this.feedInput(c);
      this.game.step(dt);
      if (this.game.state === 'over' && this.game.overT > 1.8) this.endRound();
    } else if (this.phase === 'results') {
      if (this.phaseT >= RESULTS_WAIT) this.startRound();
      else if ((this.tick % 60) === 0) this.sendRoom();
    }
    this.tick++;
    if (this.phase === 'game' && this.tick % SEND_EVERY === 0) this.broadcast();
  }
  // each input from a player covers exactly 2 server ticks (1/30 s), like on the player's own screen
  feedInput(c) {
    if (!c.ent || !c.q) return;
    if (!c.ent.alive) { if (c.q.length) { c.ack = c.q[c.q.length - 1].s; c.q.length = 0; } c.cur = null; return; }
    if (c.q.length > 4) { // too far behind (bad connection): catch up, keep one-shot actions
      const keep = c.q.splice(c.q.length - 2);
      for (const m of c.q) { if (m.j) keep[0].j = 1; if (m.g) keep[0].g = 1; if (m.d && !keep[0].d) keep[0].d = m.d; c.ack = m.s; }
      c.q = keep; if (c.cur) { c.ack = Math.max(c.ack, c.cur.s); c.cur = null; }
    }
    if (!c.cur && c.q.length) { c.cur = c.q.shift(); c.cur.ticks = 2; this.game.input(c.ent, c.cur); }
    if (c.cur) { c.cur.ticks--; if (c.cur.ticks <= 0) { c.ack = c.cur.s; c.cur = null; } }
  }
  broadcast() {
    const g = this.game, snap = g.snapshot();
    snap.t = 's'; snap.ts = Date.now() - this.t0; snap.ev = g.drain();
    for (const c of this.clients) { snap.ack = c.ack || 0; snap.aq = c.cur ? [c.cur.s, c.cur.ticks] : null; send(c, JSON.stringify(snap)); }
  }
}
function quickRoom() {
  let best = null;
  for (const r of rooms.values()) {
    if (r.private || r.humans() >= MAX) continue;
    const score = (r.phase === 'game' ? 0 : 100) + r.humans();
    if (!best || score > best.s) best = { r, s: score };
  }
  return best ? best.r : new Room(false);
}

// ---------------------------------------------------------------- http (game files + leaderboard api)
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (url.pathname === '/api/health') {
    let players = 0; for (const r of rooms.values()) players += r.humans();
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ spb: 1, rooms: rooms.size, players }));
  }
  if (url.pathname === '/api/leaderboard') {
    const period = url.searchParams.get('period') === 'week' ? 'week' : 'all';
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ period, rows: topList(period, url.searchParams.get('token') || '') }));
  }
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=300' });
    res.end(data);
  });
});

// ---------------------------------------------------------------- websocket
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });
let clientSeq = 0;
// Testing only: SPB_LAG=150 SPB_JITTER=100 simulates a slow, uneven connection (milliseconds, each way).
const LAG = +process.env.SPB_LAG || 0, JIT = +process.env.SPB_JITTER || 0;
function delayed(c, key, fn) {
  if (!LAG && !JIT) return fn();
  const now = Date.now(); const t = Math.max(c[key] || 0, now + LAG + Math.random() * JIT); c[key] = t;
  setTimeout(fn, t - now);
}
function send(c, msg) { delayed(c, '_outT', () => { if (c.ws.readyState === 1) c.ws.send(msg); }); }
wss.on('connection', ws => {
  const c = { id: ++clientSeq, ws, name: 'Player', token: '', skin: cleanSkin(), room: null, ent: null, ack: 0, msgs: 0, alive: true };
  ws._spb = c;
  ws.on('pong', () => { c.alive = true; });
  ws.on('message', raw0 => delayed(c, '_inT', () => onMessage(raw0)));
  const onMessage = raw => {
    if (++c.msgs > 150) return; // flood guard (reset every second)
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    switch (m.t) {
      case 'hello':
        c.name = cleanName(m.name); c.token = String(m.token || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 40); c.skin = cleanSkin(m.skin);
        send(c, JSON.stringify({ t: 'welcome', id: c.id, name: c.name }));
        break;
      case 'quick': quickRoom().add(c); break;
      case 'create': new Room(true).add(c); break;
      case 'join': {
        const code = String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const r = [...rooms.values()].find(x => x.code === code);
        if (!r) send(c, JSON.stringify({ t: 'err', msg: 'No room with that code.' }));
        else if (r.humans() >= MAX) send(c, JSON.stringify({ t: 'err', msg: 'That room is full.' }));
        else r.add(c);
        break;
      }
      case 'start': if (c.room && c.room.host === c && c.room.phase === 'lobby') c.room.startRound(); break;
      case 'leave': if (c.room) c.room.remove(c); send(c, JSON.stringify({ t: 'left' })); break;
      case 'in':
        if (!Number.isInteger(m.s)) break;
        if (c.room && c.ent && c.q && c.room.phase === 'game' && c.room.game.state !== 'countdown') { c.q.push(m); if (c.q.length > 30) c.q.splice(0, c.q.length - 30); }
        else c.ack = m.s;
        break;
      case 'emote': if (c.room && c.ent && c.room.phase === 'game') c.room.game.emote(c.ent, +m.n || 1); break;
      case 'ping': send(c, JSON.stringify({ t: 'pong', c: m.c })); break;
    }
  };
  ws.on('close', () => { if (c.room) c.room.remove(c); });
  ws.on('error', () => {});
});
setInterval(() => { for (const ws of wss.clients) ws.ping(); }, 20000);

// ---------------------------------------------------------------- main loop
let last = Date.now(), acc = 0, secT = 0;
setInterval(() => {
  const now = Date.now(); acc += Math.min(0.25, (now - last) / 1000); last = now;
  while (acc >= TICK) {
    acc -= TICK;
    for (const r of rooms.values()) r.update(TICK);
  }
  if (now - secT > 1000) { secT = now; for (const ws of wss.clients) if (ws._spb) ws._spb.msgs = 0; }
}, 1000 / 60);

loadBoard().then(() => server.listen(PORT, () => console.log(`Shrinking Planet Brawl server running on port ${PORT}`)));
