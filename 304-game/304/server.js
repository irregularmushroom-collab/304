/* 304 game server: serves the web page and runs online rooms. Start: npm start */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Table } = require('./public/table.js');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const MAX_ROOMS = 500;
const AWAY_MS = Number(process.env.AWAY_MS || 15000); // computer takes over after this
const EMPTY_MS = 30 * 60 * 1000;
// Longer in the lobby: phones drop the connection while the host shares the invite.
const LOBBY_AWAY_MS = 5 * 60 * 1000;
// Messages allowed per connection every 5 seconds (flood protection). Tests play far faster than people.
const BUDGET = process.env.FAST ? 100000 : 60;
const BOT_NAMES = ['Kamal', 'Nimali', 'Ravi', 'Devi'];
const tableOpts = process.env.FAST ? { delays: { ai: 5, trick: 5, handEnd: 200 }, samples: 8 } : {};

const server = http.createServer((req, res) => {
  let url = req.url.split('?')[0];
  if (url === '/health') return res.end('ok');
  if (url === '/') url = '/index.html';
  const file = path.join(PUBLIC, path.normalize(url));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const rooms = new Map();

const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 14) || 'Player';
const send = (ws, msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };

function newCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do code = Array.from({ length: 5 }, () => letters[crypto.randomInt(letters.length)]).join('');
  while (rooms.has(code));
  return code;
}

// cryptographically strong shuffle for online games
const rng = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;

function broadcast(room) {
  for (const p of room.players.values()) {
    if (!p.ws) continue;
    if (room.table) {
      const view = room.table.view(p.seat);
      view.host = room.host === p.token;
      view.away = room.seatOwner.map((t, i) => (t && !room.players.get(t).ws ? i : -1)).filter((i) => i >= 0);
      send(p.ws, { t: 'state', code: room.code, view });
    } else {
      send(p.ws, {
        t: 'lobby',
        code: room.code,
        you: p.seat,
        host: room.host === p.token,
        seats: room.seatOwner.map((t) => (t ? { name: room.players.get(t).name, connected: !!room.players.get(t).ws } : null)),
      });
    }
  }
}

function addPlayer(room, ws, name, seat) {
  const token = crypto.randomBytes(16).toString('hex');
  const player = { token, name, seat, ws, awayTimer: null };
  room.players.set(token, player);
  room.seatOwner[seat] = token;
  if (!room.host) room.host = token;
  return player;
}

function attach(ws, room, player) {
  if (player.ws && player.ws !== ws) { player.ws.session = null; player.ws.close(4000, 'opened elsewhere'); }
  player.ws = ws;
  clearTimeout(player.awayTimer);
  clearTimeout(room.emptyTimer);
  ws.session = { room, player };
  send(ws, { t: 'joined', code: room.code, token: player.token });
  if (room.table) room.table.setControl(player.seat, 'human', player.name);
  else broadcast(room);
}

function passHost(room) {
  const host = room.players.get(room.host);
  if (host && host.ws) return;
  const other = [...room.players.values()].find((p) => p.ws);
  if (other) room.host = other.token;
}

function removePlayer(room, player) {
  clearTimeout(player.awayTimer);
  room.players.delete(player.token);
  room.seatOwner[player.seat] = null;
  if (room.host === player.token) room.host = null;
  if (!room.host) room.host = [...room.players.keys()][0] || null;
  if (room.table) room.table.setControl(player.seat, 'ai', BOT_NAMES[player.seat]);
  else broadcast(room);
}

function closeIfEmpty(room) {
  if ([...room.players.values()].some((p) => p.ws)) return;
  clearTimeout(room.emptyTimer);
  // Stop the computer players while nobody is watching.
  if (room.table) room.table.stop();
  room.emptyTimer = setTimeout(() => rooms.delete(room.code), room.players.size ? EMPTY_MS : 0);
}

function handle(ws, msg) {
  if (msg.t === 'ping') return send(ws, { t: 'pong' });

  if (msg.t === 'create') {
    if (ws.session) return;
    if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'error', text: 'The server is full. Try again later.' });
    const room = { code: newCode(), players: new Map(), seatOwner: [null, null, null, null], host: null, table: null, emptyTimer: null };
    rooms.set(room.code, room);
    return attach(ws, room, addPlayer(room, ws, cleanName(msg.name), 0));
  }

  if (msg.t === 'join') {
    if (ws.session) return;
    const room = rooms.get(String(msg.code || '').toUpperCase().trim());
    if (!room) return send(ws, { t: 'error', fatal: true, text: 'No room with that code. Check the letters with your host.' });
    const known = msg.token && room.players.get(String(msg.token));
    // Take the old seat back after a reload or a dropped line, but never push out another open tab.
    if (known && (!known.ws || msg.same)) return attach(ws, room, known);
    let seat = room.seatOwner.indexOf(null);
    // Suggest the seat opposite the host first, so two friends end up as partners.
    if (room.seatOwner[2] === null) seat = 2;
    if (seat === -1) return send(ws, { t: 'error', fatal: true, text: 'That room already has four players.' });
    return attach(ws, room, addPlayer(room, ws, cleanName(msg.name), seat));
  }

  if (!ws.session) return;
  const { room, player } = ws.session;

  if (msg.t === 'seat' && !room.table) {
    const seat = Number(msg.seat);
    if (![0, 1, 2, 3].includes(seat) || room.seatOwner[seat]) return;
    room.seatOwner[player.seat] = null;
    room.seatOwner[seat] = player.token;
    player.seat = seat;
    return broadcast(room);
  }
  if (msg.t === 'start' && !room.table && room.host === player.token) {
    const seats = room.seatOwner.map((t, i) =>
      t && room.players.get(t).ws ? { name: room.players.get(t).name, control: 'human' } : { name: t ? room.players.get(t).name : BOT_NAMES[i], control: 'ai' });
    for (const p of room.players.values()) clearTimeout(p.awayTimer);
    room.table = new Table(seats, () => broadcast(room), Object.assign({ rng }, tableOpts));
    return room.table.start();
  }
  if (msg.t === 'leave') {
    ws.session = null;
    removePlayer(room, player);
    send(ws, { t: 'left' });
    return closeIfEmpty(room);
  }
  if (!room.table) return;
  if (msg.t === 'action' && msg.action && typeof msg.action === 'object') {
    if (msg.seq !== room.table.seq || !room.table.act(player.seat, msg.action)) broadcast(room);
    return;
  }
  if (msg.t === 'ready') return room.table.markReady(player.seat);
  if (msg.t === 'rematch' && room.host === player.token && room.table.state.result && room.table.state.result.matchWinner !== null) {
    return room.table.rematch();
  }
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.budget = BUDGET;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (data) => {
    if (--ws.budget < 0) return; // flood protection, refilled below
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg && typeof msg.t === 'string') {
      try { handle(ws, msg); } catch (err) { console.error(err); }
    }
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    if (!ws.session) return;
    const { room, player } = ws.session;
    player.ws = null;
    ws.session = null;
    player.awayTimer = setTimeout(() => {
      passHost(room);
      if (room.table) {
        // Only let the computer carry on if somebody is still at the table.
        if ([...room.players.values()].some((p) => p.ws)) room.table.setControl(player.seat, 'ai');
      } else removePlayer(room, player);
      closeIfEmpty(room);
    }, room.table ? AWAY_MS : LOBBY_AWAY_MS);
    broadcast(room);
    closeIfEmpty(room);
  });
});

setInterval(() => { for (const ws of wss.clients) ws.budget = BUDGET; }, 5000).unref();
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 25000).unref();

server.listen(PORT, () => console.log(`304 is running at http://localhost:${PORT}`));
