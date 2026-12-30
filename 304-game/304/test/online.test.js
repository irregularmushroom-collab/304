// Starts the real server and plays online with several clients. Run: npm test
const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const PORT = 3999;
const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
  env: Object.assign({}, process.env, { PORT, FAST: '1', AWAY_MS: '300' }), stdio: ['ignore', 'pipe', 'inherit'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(first, autoplay) {
  const c = { inbox: [], view: null, lobby: null, errors: [], hands: new Set(), token: null, code: null };
  c.ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  c.send = (m) => c.ws.send(JSON.stringify(m));
  c.ws.on('open', () => c.send(first));
  c.ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.t === 'joined') { c.token = m.token; c.code = m.code; }
    if (m.t === 'lobby') c.lobby = m;
    if (m.t === 'error') c.errors.push(m.text);
    if (m.t === 'state') {
      c.view = m.view;
      const v = m.view;
      if (v.phase === 'handEnd') {
        if (v.result.kind === 'scored' || v.result.kind === 'caps') c.hands.add(v.handNo);
        if (autoplay && !v.ready.includes(v.you)) c.send({ t: 'ready' });
      } else if (autoplay && v.turn === v.you && v.legal.length) {
        const pool = v.legal.filter((a) => !['redeal', 'partner', 'caps'].includes(a.type));
        const pass = pool.find((a) => a.type === 'pass');
        const bid = pool.find((a) => a.type === 'bid');
        const a = bid && Math.random() < 0.4 ? bid : pass || pool[Math.floor(Math.random() * pool.length)];
        setTimeout(() => c.ws.readyState === 1 && c.send({ t: 'action', action: a, seq: v.seq }), 3);
      }
    }
  });
  return c;
}

async function until(fn, what, ms = 40000) {
  const end = Date.now() + ms;
  while (!fn()) {
    assert(Date.now() < end, 'timed out waiting for ' + what);
    await sleep(20);
  }
}

(async () => {
  await new Promise((r) => server.stdout.once('data', r));
  const host = client({ t: 'create', name: 'Host' }, true);
  await until(() => host.lobby, 'lobby');
  const friends = [1, 2, 3].map((i) => client({ t: 'join', code: host.code, name: 'F' + i }, true));
  await until(() => friends.every((f) => f.lobby) && host.lobby.seats.every(Boolean), 'four seats');
  const extra = client({ t: 'join', code: host.code, name: 'Fifth' });
  await until(() => extra.errors.length, 'room full');
  friends[0].send({ t: 'start' }); // only the host may start
  await sleep(100);
  assert(!host.view);
  host.send({ t: 'start' });
  await until(() => host.hands.size >= 3, 'three scored hands with four people');
  console.log('four people: ok');

  const all = [host, ...friends];
  const seats = new Set(all.map((c) => c.view.you));
  assert.strictEqual(seats.size, 4);

  // One drops: the computer takes the seat, then the same player returns to it.
  const gone = friends[2];
  const seat = gone.view.you;
  gone.ws.close();
  await until(() => host.view.seats[seat].control === 'ai', 'computer takes over');
  const before = host.hands.size;
  await until(() => host.hands.size > before || host.view.result?.matchWinner != null, 'play continues');
  const back = client({ t: 'join', code: host.code, token: gone.token }, true);
  await until(() => back.view, 'rejoin');
  assert.strictEqual(back.view.you, seat);
  await until(() => host.view.seats[seat].control === 'human', 'seat handed back');
  console.log('disconnect and rejoin: ok');

  // Host alone against three computers.
  const solo = client({ t: 'create', name: 'Alone' }, true);
  await until(() => solo.lobby, 'lobby 2');
  solo.send({ t: 'start' });
  await until(() => solo.hands.size >= 3, 'hands against computers');
  assert.strictEqual(solo.view.seats.filter((s) => s.control === 'ai').length, 3);
  console.log('one person and three computers: ok');

  // Everyone leaves for a moment; the table must resume on return.
  solo.ws.close();
  await sleep(700);
  const again = client({ t: 'join', code: solo.code, token: solo.token }, true);
  await until(() => again.view, 'return');
  const n = again.view.handNo;
  await until(() => again.view.handNo > n || again.view.result?.matchWinner != null, 'table resumes');
  console.log('resume after everyone left: ok');

  // Junk must not crash the server.
  const junk = client({ t: 'create', name: 'x' });
  await until(() => junk.lobby, 'junk lobby');
  for (const m of ['nonsense', 'null', '{"t":5}', '{"t":"action"}', '{"t":"seat","seat":9}']) junk.ws.send(m);
  await sleep(200);
  assert.strictEqual(server.exitCode, null);
  console.log('all online checks passed');
  server.kill();
  process.exit(0);
})().catch((e) => { console.error(e); server.kill(); process.exit(1); });
