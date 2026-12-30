/* Screens and input. Solo games run a Table in the browser; online games talk to the server. */
(function () {
  'use strict';

  const E = window.Engine304;
  const { Table } = window.Table304;
  const app = document.getElementById('app');
  const bar = document.getElementById('bar');
  const sheet = document.getElementById('sheet');
  const toastBox = document.getElementById('toast');
  const ONLINE = !window.SOLO_ONLY && /^https?:$/.test(location.protocol);

  const GLYPH = { S: '\u2660\uFE0E', H: '\u2665\uFE0E', C: '\u2663\uFE0E', D: '\u2666\uFE0E' };
  const SUIT_NAME = { S: 'Spades', H: 'Hearts', C: 'Clubs', D: 'Diamonds' };
  const rankText = (c) => (c[0] === 'T' ? '10' : c[0]);
  const cardText = (c) => rankText(c) + GLYPH[c[1]];
  const bidText = (a) => (a === E.PCC ? 'Partner Close Caps' : String(a));

  const store = {
    get(k, session) { try { return (session ? sessionStorage : localStorage).getItem(k); } catch { return null; } },
    set(k, v, session) { try { (session ? sessionStorage : localStorage).setItem(k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch { /* private mode */ } },
  };

  let mode = 'home'; // home | solo | lobby | online
  let table = null; // solo only
  let view = null;
  let lobby = null;
  let ws = null;
  let roomCode = null;
  let selected = null;
  let bidValue = null;
  let confirming = null; // 'caps' | 'leave'
  let fresh = new Set();
  let toastTimer = null;

  /* Tiny DOM builder. Strings become text nodes, so names can never inject markup. */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    return el;
  }

  function toast(text) {
    toastBox.textContent = text;
    toastBox.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastBox.hidden = true; }, 3500);
  }

  function cardEl(c, opts) {
    opts = opts || {};
    const tag = opts.button ? 'button' : 'div';
    if (!c) return h(tag, { class: 'card back', 'aria-label': 'Face-down card' });
    const red = c[1] === 'H' || c[1] === 'D';
    return h(tag, {
      class: ['card', red ? 'red' : '', opts.class || ''].join(' '),
      'aria-label': `${rankText(c)} of ${SUIT_NAME[c[1]]}${opts.class && opts.class.includes('ind') ? ', your trump card' : ''}`,
      onclick: opts.onclick,
      disabled: opts.disabled,
      type: opts.button ? 'button' : null,
    },
    h('span', { class: 'corner' }, rankText(c), h('span', {}, GLYPH[c[1]])),
    h('span', { class: 'pip' }, GLYPH[c[1]]),
    h('span', { class: 'pts' }, E.points(c) ? String(E.points(c)) : ''));
  }

  /* ---------- header and rules ---------- */

  function renderBar() {
    const inGame = mode !== 'home';
    bar.replaceChildren(...[
      h('span', { class: 'brand' }, '304'),
      mode === 'online' || mode === 'lobby' ? h('span', {}, `Room ${roomCode}`) : null,
      view && view.lastTrick && (mode === 'solo' || mode === 'online') ? h('button', { onclick: showLastTrick }, 'Last trick') : null,
      h('button', { onclick: showRules }, 'Rules'),
      inGame ? h('button', { onclick: askLeave }, confirming === 'leave' ? 'Tap again to leave' : 'Leave') : null,
    ].filter(Boolean));
  }

  function openSheet(...content) {
    const box = h('div', { role: 'dialog', 'aria-modal': 'true' }, ...content,
      h('p', {}, h('button', { class: 'primary', onclick: () => { sheet.hidden = true; } }, 'Close')));
    sheet.replaceChildren(box);
    sheet.hidden = false;
    box.querySelector('button').focus({ preventScroll: true });
  }
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') sheet.hidden = true; });

  function showLastTrick() {
    const t = view.lastTrick;
    if (!t) return;
    openSheet(
      h('h2', {}, `${view.seats[t.winner].name} won the last trick`),
      h('div', { class: 'row' }, t.plays.map((p) => h('div', { style: 'text-align:center' }, cardEl(p.card), h('div', { class: 'note' }, view.seats[p.seat].name)))),
    );
  }

  function showRules() {
    const list = (...items) => h('ul', {}, items.map((i) => h('li', {}, i)));
    const score = [['Bid', 'Make it', 'Miss it'], ['160 to 190', '+1', '\u22122'], ['200 to 240', '+2', '\u22123'], ['250 or more', '+3', '\u22124'], ['Partner Close Caps', '+4', '\u22125']];
    openSheet(
      h('h2', {}, 'How to play 304'),
      list('Four players, partners sit opposite. Play goes to the right.',
        'Strongest to weakest in every suit: J, 9, A, 10, K, Q, 8, 7.',
        'Points: J 30, 9 20, A 11, 10 10, K 3, Q 2. All cards together make 304.'),
      h('h3', {}, 'Bidding'),
      list('Four cards are dealt and you bid from 160 in tens.',
        'You need at least 200 to bid on a second turn, or to outbid your partner.',
        'You may ask your partner to bid for you.',
        'The highest bidder puts one card face down as trump. Then four more cards are dealt.',
        'A second round allows bids from 250, or Partner Close Caps (win all 8 tricks alone).'),
      h('h3', {}, 'Play'),
      list('Follow the suit led if you can.',
        'While trump is hidden, a card that does not follow suit goes face down. If any is a trump, trump is revealed and the highest trump wins.',
        'With a bid of 250 or more, trump is revealed after the first trick.',
        'Caps: if your side has won every trick and is certain to win the rest, call it. A right call before the 7th trick earns one extra token. A wrong call costs 2.'),
      h('h3', {}, 'Tokens'),
      h('table', {}, score.map((r, i) => h('tr', {}, r.map((c) => h(i ? 'td' : 'th', {}, c))))),
      h('p', { class: 'note' }, 'Each side starts with 11 tokens. Take all 22 to win the match.'),
    );
  }

  function askLeave() {
    if (mode !== 'lobby' && confirming !== 'leave') {
      confirming = 'leave';
      renderBar();
      setTimeout(() => { if (confirming === 'leave') { confirming = null; renderBar(); } }, 3000);
      return;
    }
    confirming = null;
    if (ws) {
      const old = ws;
      ws = null;
      if (old.readyState === 1) old.send(JSON.stringify({ t: 'leave' }));
      old.close();
    }
    goHome();
  }

  function goHome() {
    if (table) table.stop();
    table = null;
    view = null;
    lobby = null;
    if (roomCode) store.del('304:' + roomCode);
    roomCode = null;
    mode = 'home';
    if (ONLINE) history.replaceState(null, '', location.pathname);
    renderHome();
  }

  /* ---------- home ---------- */

  function renderHome() {
    renderBar();
    const invite = ONLINE ? (new URLSearchParams(location.search).get('room') || '').toUpperCase() : '';
    const name = h('input', { id: 'name', maxlength: '14', placeholder: 'Your name', autocomplete: 'nickname', value: store.get('304:name') || '' });
    const code = h('input', { id: 'code', maxlength: '5', placeholder: 'CODE', autocapitalize: 'characters', autocomplete: 'off', value: invite, 'aria-label': 'Room code' });
    const myName = () => {
      const n = name.value.trim();
      store.set('304:name', n);
      return n;
    };
    const join = () => (code.value.trim() ? connect({ t: 'join', code: code.value.trim().toUpperCase(), name: myName() }) : toast('Type the room code first.'));
    app.replaceChildren(h('div', { class: 'page' },
      h('div', { class: 'fan' }, ['JS', '9H', 'AC', 'TD'].map((c) => cardEl(c))),
      h('h1', {}, '304'),
      h('p', {}, 'The Sri Lankan partnership card game. Two against two, J is king.'),
      h('label', { class: 'field' }, 'Name', name),
      invite ? h('button', { class: 'primary', onclick: join }, `Join room ${invite}`) : null,
      h('button', { class: invite ? '' : 'primary', onclick: () => startSolo(myName()) }, 'Play against the computer'),
      ONLINE
        ? [
          h('button', { onclick: () => connect({ t: 'create', name: myName() }) }, 'Create a room for friends'),
          h('div', { class: 'join' }, code, h('button', { onclick: join }, 'Join')),
          h('p', { class: 'note' }, 'Any seat without a person is played by the computer.'),
        ]
        : h('p', { class: 'note' }, 'This copy is for playing against the computer. Online rooms need the server version.'),
    ));
  }

  /* ---------- solo ---------- */

  function startSolo(name) {
    mode = 'solo';
    const never = 2 ** 31 - 1;
    table = new Table(
      [{ name: name || 'You', control: 'human' }, { name: 'Kamal', control: 'ai' }, { name: 'Nimali', control: 'ai' }, { name: 'Ravi', control: 'ai' }],
      () => { setView(Object.assign(table.view(0), { host: true, away: [] })); },
      { delays: { handEnd: never, idle: never } },
    );
    // Thrown-in hands still move on by themselves.
    const schedule = table.schedule.bind(table);
    table.schedule = function () {
      schedule();
      const r = this.state.result;
      if (this.state.phase === 'handEnd' && r && (r.kind === 'passed' || r.kind === 'redeal')) this.later(3500, () => this.nextHand());
    };
    table.start();
  }

  /* ---------- online ---------- */

  function connect(first) {
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws = socket;
    let opened = false;
    const slow = setTimeout(() => toast('Waking the server. This can take a minute.'), 3000);
    socket.onopen = () => {
      opened = true;
      clearTimeout(slow);
      if (first.t === 'join') {
        const tab = store.get('304:' + first.code, true);
        first.token = tab || store.get('304:' + first.code);
        first.same = !!tab;
      }
      socket.send(JSON.stringify(first));
    };
    socket.onmessage = (e) => { if (ws === socket) onMessage(JSON.parse(e.data)); };
    socket.onclose = (e) => {
      clearTimeout(slow);
      if (ws !== socket) return;
      ws = null;
      if (e.code === 4000) { toast('This seat was opened in another tab.'); roomCode = null; goHome(); return; }
      if (roomCode) {
        toast('Connection lost. Reconnecting\u2026');
        setTimeout(reconnect, 2000);
      } else if (!opened) toast('Could not reach the server. Try again.');
    };
  }

  function reconnect() {
    if (roomCode && !ws) connect({ t: 'join', code: roomCode, name: store.get('304:name') || '' });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reconnect(); });
  setInterval(() => { if (ws && ws.readyState === 1) ws.send('{"t":"ping"}'); }, 25000);

  function onMessage(msg) {
    if (msg.t === 'joined') {
      roomCode = msg.code;
      store.set('304:' + msg.code, msg.token, true);
      store.set('304:' + msg.code, msg.token);
      history.replaceState(null, '', `?room=${msg.code}`);
    } else if (msg.t === 'lobby') {
      mode = 'lobby';
      lobby = msg;
      view = null;
      renderLobby();
    } else if (msg.t === 'state') {
      mode = 'online';
      setView(msg.view);
    } else if (msg.t === 'error') {
      toast(msg.text);
      if (msg.fatal && ws) { const old = ws; ws = null; old.close(); goHome(); }
    }
  }

  const sendMsg = (m) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
    else toast('Not connected yet.');
  };

  function renderLobby() {
    renderBar();
    const link = `${location.origin}${location.pathname}?room=${lobby.code}`;
    const copy = () => {
      const fail = () => toast('Press and hold the link to copy it.');
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => toast('Invite link copied'), fail);
      else fail();
    };
    const places = ['s', 'e', 'n', 'w'];
    const slots = [0, 1, 2, 3].map((seat) => {
      const rel = (seat - lobby.you + 4) % 4;
      const p = lobby.seats[seat];
      const role = rel === 0 ? 'You' : rel === 2 ? 'Your partner' : 'Opponent';
      return h('div', { class: 'seat-slot' + (p ? ' taken' : ''), style: `grid-area:${places[rel]}` },
        h('small', {}, role),
        p ? h('b', {}, p.name + (p.connected ? '' : ' (away)')) : h('button', { onclick: () => sendMsg({ t: 'seat', seat }) }, 'Sit here'));
    });
    app.replaceChildren(h('div', { class: 'page' },
      h('p', {}, 'Share this code with your friends'),
      h('div', { class: 'code' }, lobby.code),
      h('div', { class: 'link' }, link),
      h('button', { onclick: copy }, 'Copy invite link'),
      h('div', { class: 'seats' }, slots),
      lobby.host
        ? h('button', { class: 'primary', onclick: () => sendMsg({ t: 'start' }) }, 'Start the game')
        : h('p', {}, 'Waiting for the host to start.'),
      h('p', { class: 'note' }, 'Empty seats are played by the computer. Friends can take those seats later.'),
    ));
  }

  /* ---------- the table ---------- */

  let lastHand = 0;

  function setView(v) {
    const before = view;
    view = v;
    if (!before || before.phase !== v.phase || before.turn !== v.turn || v.handNo !== lastHand) {
      selected = null;
      bidValue = null;
      confirming = null;
    }
    lastHand = v.handNo;
    const old = new Set((before && before.trick ? before.trick.plays : []).map((p) => p.seat));
    fresh = new Set((v.trick ? v.trick.plays : []).map((p) => p.seat).filter((s) => !old.has(s)));
    renderTable();
  }

  function doAction(action) {
    selected = null;
    confirming = null;
    if (mode === 'solo') table.act(view.you, action);
    else sendMsg({ t: 'action', action, seq: view.seq });
  }

  const rel = (seat) => (seat - view.you + 4) % 4;
  const nameOf = (seat) => (seat === view.you ? 'You' : view.seats[seat].name);

  function lastCall(seat) {
    if (!['bid4', 'chooseTrump', 'bid8'].includes(view.phase)) return '';
    let text = '';
    for (const ev of view.events) {
      if (ev.type === 'deal') text = '';
      else if (ev.seat !== seat) continue;
      else if (ev.type === 'bid') text = ev.amount === E.PCC ? 'PCC' : String(ev.amount);
      else if (ev.type === 'pass') text = 'Pass';
      else if (ev.type === 'partner') text = 'Partner?';
    }
    return text;
  }

  function playerEl(seat) {
    const pos = ['me', 'right', 'top', 'left'][rel(seat)];
    const away = view.away && view.away.includes(seat);
    const tags = [];
    if (view.dealer === seat) tags.push('dealer');
    if (view.maker === seat) tags.push('bidder');
    if (view.skip === seat) tags.push('sitting out');
    if (away) tags.push('away');
    if (mode === 'online' && view.seats[seat].control === 'ai') tags.push('computer');
    return h('div', { class: `player ${pos}${view.turn === seat ? ' turn' : ''}` },
      h('div', { class: 'name' }, nameOf(seat)),
      h('div', { class: 'meta' }, tags.join(', ')),
      pos === 'me' || !view.counts ? null : h('div', { class: 'backs', 'aria-label': `${view.counts[seat]} cards` }, Array.from({ length: view.skip === seat ? 0 : view.counts[seat] }, () => h('i'))),
      h('span', { class: 'call' }, lastCall(seat)));
  }

  function scoreEl() {
    const mine = view.you % 2;
    const a = view.tokens[mine];
    return h('div', { class: 'score' },
      h('div', { class: 'score-names' },
        h('span', { class: 'us' }, 'Your side ', h('b', {}, String(a))),
        h('span', { class: 'them' }, h('b', {}, String(22 - a)), ' Their side')),
      h('div', { class: 'tokens', 'aria-hidden': 'true' }, Array.from({ length: 22 }, (_, i) => h('i', { class: i < a ? 'mine' : '' }))),
      contractEl());
  }

  function contractEl() {
    if (!view.bid) return h('div', { class: 'contract' }, h('span', {}, `Hand ${view.handNo}`), h('span', {}, 'No bid yet'));
    const trump = view.trumpSuit
      ? `${GLYPH[view.trumpSuit]} ${SUIT_NAME[view.trumpSuit]}${view.trumpOpen ? '' : ' (hidden)'}`
      : 'hidden';
    const mine = view.you % 2;
    const playing = view.phase === 'play' || view.phase === 'trickEnd';
    return h('div', { class: 'contract' },
      h('span', {}, h('strong', {}, `${bidText(view.bid.amount)}`), ` by ${nameOf(view.bid.seat)}`),
      view.maker !== null ? h('span', {}, 'Trump: ', h('strong', {}, trump)) : null,
      playing ? h('span', {}, `Tricks ${view.tricksWon[mine]}-${view.tricksWon[1 - mine]}, points seen ${view.seenPoints[mine]}-${view.seenPoints[1 - mine]}`) : null);
  }

  function trickEl() {
    if (!view.trick) return h('div', { class: 'trick' });
    return h('div', { class: 'trick' }, view.trick.plays.map((p) => h('div', {
      class: `slot p${rel(p.seat)}${view.phase === 'trickEnd' && view.trick.winner === p.seat ? ' won' : ''}${fresh.has(p.seat) ? ' fresh' : ''}`,
    }, cardEl(p.down ? null : p.card))));
  }

  function resultPanel() {
    const r = view.result;
    const mine = view.you % 2;
    let title;
    const lines = [];
    if (r.kind === 'passed') title = 'Everyone passed. Dealing again.';
    else if (r.kind === 'redeal') title = 'Weak hand called. Dealing again.';
    else if (r.kind === 'spoilt') {
      title = 'Spoilt trumps';
      lines.push('The defenders had no trump, so this hand does not count.');
    } else {
      const ourBid = r.makerTeam === mine;
      const weGain = r.success === ourBid;
      if (r.kind === 'caps') title = r.success ? 'Caps!' : 'Wrong Caps';
      else title = r.success ? `${ourBid ? 'You' : 'They'} made ${bidText(r.amount)}` : `${ourBid ? 'You' : 'They'} missed ${bidText(r.amount)}`;
      lines.push(`${weGain ? 'Your side takes' : 'Their side takes'} ${r.moved} token${r.moved === 1 ? '' : 's'}.`);
      if (r.kind === 'scored') lines.push(`Card points: your side ${r.points[mine]}, their side ${r.points[1 - mine]}.`);
      if (r.bonus) lines.push('One extra token for an early Caps call.');
      lines.push(`Trump was ${SUIT_NAME[r.trumpSuit]} ${GLYPH[r.trumpSuit]}.`);
    }
    const over = r.matchWinner !== null;
    const buttons = [];
    if (over) {
      title = r.matchWinner === mine ? 'Your side wins the match' : 'Their side wins the match';
      if (mode === 'solo') buttons.push(h('button', { class: 'primary', onclick: () => table.rematch() }, 'Play again'));
      else if (view.host) buttons.push(h('button', { class: 'primary', onclick: () => sendMsg({ t: 'rematch' }) }, 'Play again'));
      else lines.push('The host can start a new match.');
    } else if (r.kind !== 'passed' && r.kind !== 'redeal') {
      const done = view.ready.includes(view.you);
      buttons.push(h('button', {
        class: 'primary',
        disabled: done,
        onclick: () => (mode === 'solo' ? table.nextHand() : sendMsg({ t: 'ready' })),
      }, done ? 'Waiting for the others' : 'Deal next hand'));
    }
    return h('div', { class: 'panel' }, h('h2', {}, title), lines.map((l) => h('p', {}, l)), h('div', { class: 'row' }, buttons));
  }

  function promptText() {
    if (view.phase === 'handEnd') return '';
    if (view.phase === 'trickEnd') return view.trick.winner === view.you ? 'You win the trick' : `${nameOf(view.trick.winner)} wins the trick`;
    if (view.turn !== view.you) {
      const doing = { bid4: 'is bidding', bid8: 'is bidding', chooseTrump: 'is choosing trump', openChoice: 'is deciding whether to show trump', play: 'to play' }[view.phase];
      return `${nameOf(view.turn)} ${doing}`;
    }
    switch (view.phase) {
      case 'bid4': return view.partnerAsk !== null ? 'Your partner asks you to bid for them' : 'Your bid';
      case 'bid8': return 'Second round: raise to 250 or more, or pass';
      case 'chooseTrump': return 'Pick a card to place face down as trump';
      case 'openChoice': return 'Keep your trump hidden, or show it now?';
      default: {
        const t = view.trick.plays;
        if (!t.length) return 'Your lead. Tap a card twice to play it.';
        const led = t[0].card && t[0].card[1];
        const canFollow = view.hand.some((c) => c[1] === led);
        if (canFollow) return `Follow ${SUIT_NAME[led]}`;
        return view.trumpOpen ? 'Play any card' : 'Play any card. It goes face down.';
      }
    }
  }

  function actionEls() {
    const legal = view.legal || [];
    if (!legal.length) return [];
    const out = [];
    const has = (type) => legal.some((a) => a.type === type);
    if (view.phase === 'bid4' || view.phase === 'bid8') {
      out.push(h('button', { onclick: () => doAction({ type: 'pass' }) }, 'Pass'));
      const amounts = legal.filter((a) => a.type === 'bid' && a.amount !== E.PCC).map((a) => a.amount);
      if (amounts.length) {
        if (!amounts.includes(bidValue)) bidValue = amounts[0];
        const i = amounts.indexOf(bidValue);
        const step = (d) => { bidValue = amounts[i + d]; renderTable(); };
        out.push(h('div', { class: 'stepper' },
          h('button', { onclick: () => step(-1), disabled: i === 0, 'aria-label': 'Lower bid' }, '\u2212'),
          h('button', { class: 'primary', onclick: () => doAction({ type: 'bid', amount: bidValue }) }, `Bid ${bidValue}`),
          h('button', { onclick: () => step(1), disabled: i === amounts.length - 1, 'aria-label': 'Raise bid' }, '+')));
      }
      if (legal.some((a) => a.amount === E.PCC)) {
        out.push(h('button', { onclick: () => doAction({ type: 'bid', amount: E.PCC }) }, 'Partner Close Caps'));
      }
      if (has('partner')) out.push(h('button', { onclick: () => doAction({ type: 'partner' }) }, 'Ask partner'));
      if (has('redeal')) out.push(h('button', { onclick: () => doAction({ type: 'redeal' }) }, 'Redeal (under 15 points)'));
    } else if (view.phase === 'chooseTrump') {
      out.push(h('button', { class: 'primary', disabled: !selected, onclick: () => doAction({ type: 'trump', card: selected }) },
        selected ? `Set ${cardText(selected)} as trump` : 'Choose a card below'));
    } else if (view.phase === 'openChoice') {
      if (has('closed')) out.push(h('button', { class: 'primary', onclick: () => doAction({ type: 'closed' }) }, 'Keep hidden'));
      out.push(h('button', { onclick: () => doAction({ type: 'open' }) }, 'Show trump'));
    } else if (has('caps')) {
      out.push(h('button', {
        onclick: () => {
          if (confirming === 'caps') doAction({ type: 'caps' });
          else { confirming = 'caps'; renderTable(); }
        },
      }, confirming === 'caps' ? 'Tap again: we win every remaining trick' : 'Call Caps'));
    }
    return out;
  }

  const sortHand = (cards) => cards.slice().sort((a, b) =>
    E.SUITS.indexOf(a[1]) - E.SUITS.indexOf(b[1]) || E.strength(b) - E.strength(a));

  function handEl() {
    const cards = sortHand(view.hand);
    if (view.indicator) cards.push(view.indicator);
    const playable = new Set((view.legal || []).filter((a) => a.type === 'play' || a.type === 'trump').map((a) => a.card));
    const mineToAct = playable.size > 0;
    return h('div', { class: 'hand' + (mineToAct ? '' : ' idle') }, cards.map((c) => cardEl(c, {
      button: true,
      disabled: !playable.has(c),
      class: [selected === c ? 'up' : '', c === view.indicator ? 'ind' : ''].join(' '),
      onclick: () => {
        if (selected === c && view.phase === 'play') doAction({ type: 'play', card: c });
        else { selected = c; renderTable(); }
      },
    })));
  }

  function renderTable() {
    renderBar();
    const focused = document.activeElement && document.activeElement.getAttribute('aria-label');
    app.replaceChildren(
      scoreEl(),
      h('div', { class: 'felt' },
        [0, 1, 2, 3].map(playerEl),
        h('div', { class: 'mid' }, trickEl()),
        view.phase === 'handEnd' ? resultPanel() : null),
      h('div', { class: 'prompt', 'aria-live': 'polite' }, promptText()),
      h('div', { class: 'actions' }, actionEls()),
      handEl(),
    );
    if (focused) {
      const again = app.querySelector(`[aria-label="${CSS.escape(focused)}"]`);
      if (again) again.focus({ preventScroll: true });
    }
    announce();
  }

  let lastEvent = 0;
  function announce() {
    for (const ev of view.events) {
      if (ev.n <= lastEvent) continue;
      if (ev.type === 'reveal') toast(`Trump is ${SUIT_NAME[ev.suit]} ${GLYPH[ev.suit]}`);
      if (ev.type === 'caps') toast(`${nameOf(ev.seat)} called Caps`);
    }
    lastEvent = view.events.length ? view.events[view.events.length - 1].n : 0;
    if (view.handNo === 1 && view.events.length <= 1) lastEvent = 0;
  }

  renderHome();
})();
