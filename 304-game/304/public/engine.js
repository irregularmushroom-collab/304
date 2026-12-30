/* 304 rules engine (Sri Lankan). Shared by the browser and the server.
 * Rules follow https://www.pagat.com/jass/304.html
 * Seats 0-3 run counter-clockwise; (seat + 1) % 4 is the player on your right.
 * Seats 0 and 2 are partners, 1 and 3 are partners.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine304 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SUITS = ['S', 'H', 'C', 'D'];
  const RANKS = ['J', '9', 'A', 'T', 'K', 'Q', '8', '7']; // strongest first
  const POINTS = { J: 30, 9: 20, A: 11, T: 10, K: 3, Q: 2, 8: 0, 7: 0 };
  const PCC = 1000; // Partner Close Caps

  const rank = (c) => c[0];
  const suit = (c) => c[1];
  const strength = (c) => 7 - RANKS.indexOf(c[0]);
  const points = (c) => POINTS[c[0]];
  const team = (seat) => seat % 2;
  const next = (seat) => (seat + 1) % 4;
  const partnerOf = (seat) => (seat + 2) % 4;
  const sumPoints = (cards) => cards.reduce((n, c) => n + points(c), 0);

  function fullDeck() {
    const d = [];
    for (const s of SUITS) for (const r of RANKS) d.push(r + s);
    return d;
  }

  function shuffle(a, rng) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function addEvent(st, ev) {
    ev.n = ++st.eventCount;
    st.events.push(ev);
    if (st.events.length > 14) st.events.shift();
  }

  function newMatch(opts) {
    opts = opts || {};
    const rng = opts.rng || Math.random;
    return {
      phase: 'idle',
      dealer: opts.dealer != null ? opts.dealer : Math.floor(rng() * 4),
      tokens: [11, 11],
      handNo: 0,
      events: [],
      eventCount: 0,
    };
  }

  function startHand(st, rng) {
    rng = rng || Math.random;
    const deck = shuffle(fullDeck(), rng);
    const hands = [[], [], [], []];
    for (let i = 0; i < 4; i++) {
      const s = (st.dealer + 1 + i) % 4;
      hands[s] = deck.splice(0, 4);
    }
    st.handNo++;
    Object.assign(st, {
      phase: 'bid4',
      turn: next(st.dealer),
      hands,
      stock: deck,
      bid: null,
      passes: 0,
      hadTurn: [false, false, false, false],
      partnerAsk: null,
      bid8: null,
      bid8Count: 0,
      maker: null,
      indicator: null,
      trumpSuit: null,
      trumpOpen: false,
      shownIndicator: null,
      trick: null,
      tricks: [],
      skip: null,
      exhausting: false,
      result: null,
    });
    addEvent(st, { type: 'deal', seat: st.dealer });
    return st;
  }

  /* ---------- legal actions ---------- */

  function legalPlays(st, seat) {
    const hand = st.hands[seat];
    const ind = seat === st.maker && !st.trumpOpen ? st.indicator : null;
    const plays = st.trick.plays;
    if (plays.length === 0) {
      if (hand.length === 0) return ind ? [ind] : [];
      let list = hand;
      if (seat === st.maker && !st.trumpOpen && st.tricks.length === 0) {
        const f = list.filter((c) => suit(c) !== st.trumpSuit);
        if (f.length) list = f;
      }
      if (seat === st.maker && st.exhausting) {
        const f = list.filter((c) => suit(c) === st.trumpSuit);
        if (f.length) list = f;
      }
      return list.slice();
    }
    const led = suit(plays[0].card);
    const follow = hand.filter((c) => suit(c) === led);
    if (follow.length) return follow;
    if (hand.length === 0) return ind ? [ind] : [];
    const list = hand.slice();
    if (ind && led !== st.trumpSuit) list.push(ind);
    return list;
  }

  function bid4Minimum(st, actor) {
    let min = st.bid ? st.bid.amount + 10 : 160;
    const asker = st.partnerAsk;
    const restricted =
      st.hadTurn[actor] ||
      (asker !== null && st.hadTurn[asker]) ||
      (st.bid && team(st.bid.seat) === team(actor));
    if (restricted) min = Math.max(min, 200);
    return min;
  }

  function canCaps(st, seat) {
    if (st.phase !== 'play' || st.turn !== seat) return false;
    if (st.bid.amount === PCC || team(seat) !== team(st.maker)) return false;
    if (st.tricks.length < 2) return false;
    return st.tricks.every((t) => team(t.winner) === team(seat));
  }

  function legalActions(st, seat) {
    if (st.turn !== seat) return [];
    const out = [];
    switch (st.phase) {
      case 'bid4': {
        const asking = st.partnerAsk !== null;
        if (!asking && seat === next(st.dealer) && !st.hadTurn[seat] && sumPoints(st.hands[seat]) < 15) {
          out.push({ type: 'redeal' });
        }
        out.push({ type: 'pass' });
        for (let a = bid4Minimum(st, seat); a <= 300; a += 10) out.push({ type: 'bid', amount: a });
        if (!asking && !(st.bid && st.bid.seat === partnerOf(seat))) out.push({ type: 'partner' });
        break;
      }
      case 'chooseTrump':
        for (const c of st.hands[seat]) out.push({ type: 'trump', card: c });
        break;
      case 'bid8': {
        out.push({ type: 'pass' });
        if (!(st.bid8 && team(st.bid8.seat) === team(seat))) {
          const floor = Math.max(250, (st.bid8 ? st.bid8.amount : st.bid.amount) + 10);
          for (let a = floor; a <= 300; a += 10) out.push({ type: 'bid', amount: a });
          const top = st.bid8 ? st.bid8.amount : st.bid.amount;
          if (top < PCC) out.push({ type: 'bid', amount: PCC });
        }
        break;
      }
      case 'openChoice': {
        const hand = st.hands[seat];
        const leads = st.bid.amount === PCC || seat === next(st.dealer);
        const stuck = leads && hand.every((c) => suit(c) === st.trumpSuit);
        if (!stuck) out.push({ type: 'closed' });
        out.push({ type: 'open' });
        break;
      }
      case 'play':
        for (const c of legalPlays(st, seat)) out.push({ type: 'play', card: c });
        if (canCaps(st, seat)) out.push({ type: 'caps' });
        break;
    }
    return out;
  }

  const sameAction = (a, b) => a.type === b.type && a.amount === b.amount && a.card === b.card;

  /* ---------- transitions ---------- */

  function chooseTrumpPhase(st, seat) {
    st.maker = seat;
    st.turn = seat;
    st.phase = 'chooseTrump';
  }

  function toOpenChoice(st) {
    // Spoilt trumps: the defenders hold no trump at all.
    if (st.bid.amount !== PCC) {
      const defenders = [next(st.maker), next(partnerOf(st.maker))];
      if (defenders.every((s) => st.hands[s].every((c) => suit(c) !== st.trumpSuit))) {
        endHand(st, { kind: 'spoilt', keepDealer: true, trumpSuit: st.trumpSuit });
        return;
      }
    }
    st.phase = 'openChoice';
    st.turn = st.maker;
  }

  function revealIndicator(st) {
    st.trumpOpen = true;
    if (st.indicator) {
      st.shownIndicator = st.indicator;
      st.hands[st.maker].push(st.indicator);
      st.indicator = null;
    }
    addEvent(st, { type: 'reveal', seat: st.maker, suit: st.trumpSuit });
  }

  const activeCount = (st) => (st.skip === null ? 4 : 3);

  function seatAfter(st, seat) {
    let s = next(seat);
    if (s === st.skip) s = next(s);
    return s;
  }

  function resolveTrick(st) {
    const t = st.trick;
    const trumps = t.plays.filter((p) => suit(p.card) === st.trumpSuit);
    if (!st.trumpOpen && trumps.some((p) => p.down)) {
      for (const p of t.plays) {
        if (p.down && (p.seat !== st.maker || suit(p.card) === st.trumpSuit)) p.down = false;
      }
      revealIndicator(st);
    }
    const led = suit(t.plays[0].card);
    let pool = trumps.length ? trumps : t.plays.filter((p) => suit(p.card) === led);
    let best = pool[0];
    for (const p of pool) if (strength(p.card) > strength(best.card)) best = p;
    t.winner = best.seat;
    t.points = sumPoints(t.plays.map((p) => p.card));
    if (!st.trumpOpen && st.bid.amount >= 250 && st.tricks.length === 0) revealIndicator(st);
    st.phase = 'trickEnd';
    st.turn = null;
    addEvent(st, { type: 'trick', seat: t.winner });
  }

  /* Move on after a completed trick has been shown. */
  function advance(st) {
    if (st.phase !== 'trickEnd') return st;
    const t = st.trick;
    st.tricks.push(t);
    if (st.bid.amount === PCC && t.winner !== st.maker) finishScored(st);
    else if (st.tricks.length === 8) finishScored(st);
    else {
      st.trick = { leader: t.winner, plays: [], winner: null };
      st.turn = t.winner;
      st.phase = 'play';
    }
    return st;
  }

  const stakes = (amount) => (amount === PCC ? [4, 5] : amount >= 250 ? [3, 4] : amount >= 200 ? [2, 3] : [1, 2]);

  function transfer(st, toTeam, n) {
    const from = 1 - toTeam;
    const moved = Math.min(n, st.tokens[from]);
    st.tokens[from] -= moved;
    st.tokens[toTeam] += moved;
    return moved;
  }

  function teamPoints(tricks) {
    const pts = [0, 0];
    for (const t of tricks) pts[team(t.winner)] += t.points;
    return pts;
  }

  function finishScored(st, caps) {
    const mt = team(st.maker);
    const amount = st.bid.amount;
    const pts = teamPoints(st.tricks);
    const [win, lose] = stakes(amount);
    let success;
    let moved;
    if (caps) {
      success = caps.correct;
      moved = success ? transfer(st, mt, win + caps.bonus) : transfer(st, 1 - mt, 2);
    } else {
      if (amount === PCC) success = st.tricks.length === 8 && st.tricks.every((t) => t.winner === st.maker);
      else success = pts[mt] >= amount;
      moved = success ? transfer(st, mt, win) : transfer(st, 1 - mt, lose);
    }
    endHand(st, {
      kind: caps ? 'caps' : 'scored',
      success,
      makerTeam: mt,
      maker: st.maker,
      amount,
      points: pts,
      moved,
      bonus: caps && caps.correct ? caps.bonus : 0,
      trumpSuit: st.trumpSuit,
    });
  }

  function endHand(st, result) {
    st.result = result;
    st.phase = 'handEnd';
    st.turn = null;
    const out = st.tokens.findIndex((n) => n === 0);
    st.result.matchWinner = out === -1 ? null : 1 - out;
    addEvent(st, { type: 'handEnd' });
  }

  function nextHand(st, rng) {
    if (st.phase !== 'handEnd' || st.result.matchWinner !== null) return st;
    if (!st.result.keepDealer) st.dealer = next(st.dealer);
    return startHand(st, rng);
  }

  /* Can `side` win every remaining trick against any defence? (perfect information) */
  function canForceAll(st, side) {
    const hands = st.hands.map((h) => h.slice());
    if (st.indicator) hands[st.maker].push(st.indicator);
    const trump = st.trumpSuit;
    const memo = new Map();
    const active = activeCount(st);
    const beats = (a, b) => (suit(a) === suit(b) ? strength(a) > strength(b) : suit(a) === trump);

    function solve(seat, plays) {
      if (plays.length === active) {
        let best = plays[0];
        for (const p of plays) if (beats(p.card, best.card)) best = p;
        if (team(best.seat) !== side) return false;
        if (hands.every((h, i) => i === st.skip || h.length === 0)) return true;
        return solve(best.seat, []);
      }
      let key = null;
      if (plays.length === 0) {
        key = seat + '|' + hands.map((h) => h.slice().sort().join('')).join('/');
        if (memo.has(key)) return memo.get(key);
      }
      const hand = hands[seat];
      let options = hand;
      if (plays.length) {
        const f = hand.filter((c) => suit(c) === suit(plays[0].card));
        if (f.length) options = f;
      }
      // Cards that are adjacent among those still unplayed behave identically.
      const elsewhere = new Set();
      hands.forEach((h, i) => { if (i !== seat) h.forEach((c) => elsewhere.add(c)); });
      plays.forEach((p) => elsewhere.add(p.card));
      const picks = [];
      const sorted = options.slice().sort((a, b) => (suit(a) === suit(b) ? strength(b) - strength(a) : suit(a) < suit(b) ? -1 : 1));
      let prev = null;
      for (const c of sorted) {
        let equivalent = prev !== null && suit(prev) === suit(c);
        if (equivalent) {
          for (let i = RANKS.indexOf(rank(prev)) + 1; i < RANKS.indexOf(rank(c)); i++) {
            if (elsewhere.has(RANKS[i] + suit(c))) equivalent = false;
          }
        }
        if (!equivalent) picks.push(c);
        prev = c;
      }
      const ours = team(seat) === side;
      let result = !ours;
      for (const c of picks) {
        const at = hand.indexOf(c);
        hand.splice(at, 1);
        plays.push({ seat, card: c });
        const r = solve(seatAfter(st, seat), plays);
        plays.pop();
        hand.splice(at, 0, c);
        if (r === ours) { result = ours; break; }
      }
      if (key) memo.set(key, result);
      return result;
    }

    return solve(st.turn, st.trick.plays.map((p) => ({ seat: p.seat, card: p.card })));
  }

  /* Apply an action that is already known to be legal. */
  function perform(st, seat, a) {
    switch (st.phase) {
      case 'bid4': {
        if (a.type === 'redeal') {
          addEvent(st, { type: 'redeal', seat });
          endHand(st, { kind: 'redeal', keepDealer: true });
          return;
        }
        if (a.type === 'partner') {
          st.partnerAsk = seat;
          st.turn = partnerOf(seat);
          addEvent(st, { type: 'partner', seat });
          return;
        }
        const slot = st.partnerAsk !== null ? st.partnerAsk : seat;
        if (a.type === 'bid') {
          st.bid = { seat, amount: a.amount };
          st.passes = 0;
          addEvent(st, { type: 'bid', seat, amount: a.amount });
        } else {
          st.passes++;
          addEvent(st, { type: 'pass', seat });
        }
        st.hadTurn[seat] = true;
        st.hadTurn[slot] = true;
        st.partnerAsk = null;
        if (st.bid && st.passes >= 3) chooseTrumpPhase(st, st.bid.seat);
        else if (!st.bid && st.passes >= 4) endHand(st, { kind: 'passed' });
        else st.turn = next(slot);
        return;
      }
      case 'chooseTrump': {
        const hand = st.hands[seat];
        hand.splice(hand.indexOf(a.card), 1);
        st.indicator = a.card;
        st.trumpSuit = suit(a.card);
        addEvent(st, { type: 'trumpChosen', seat });
        if (st.stock.length) {
          for (let i = 0; i < 4; i++) {
            const s = (st.dealer + 1 + i) % 4;
            st.hands[s].push(...st.stock.splice(0, 4));
          }
          st.phase = 'bid8';
          st.turn = seat;
          st.bid8 = null;
          st.bid8Count = 0;
        } else toOpenChoice(st);
        return;
      }
      case 'bid8': {
        if (a.type === 'bid') {
          st.bid8 = { seat, amount: a.amount };
          addEvent(st, { type: 'bid', seat, amount: a.amount });
        } else addEvent(st, { type: 'pass', seat });
        st.bid8Count++;
        if (st.bid8Count < 4) st.turn = next(seat);
        else if (st.bid8) {
          st.hands[st.maker].push(st.indicator);
          st.indicator = null;
          st.trumpSuit = null;
          st.bid = st.bid8;
          chooseTrumpPhase(st, st.bid8.seat);
        } else toOpenChoice(st);
        return;
      }
      case 'openChoice': {
        const pcc = st.bid.amount === PCC;
        st.skip = pcc ? partnerOf(st.maker) : null;
        const leader = pcc ? st.maker : next(st.dealer);
        if (a.type === 'open') revealIndicator(st);
        st.trick = { leader, plays: [], winner: null };
        st.phase = 'play';
        st.turn = leader;
        return;
      }
      case 'play': {
        if (a.type === 'caps') {
          const correct = canForceAll(st, team(seat));
          const early = st.tricks.length < 6 || (st.tricks.length === 6 && st.trick.plays.length === 0);
          addEvent(st, { type: 'caps', seat, correct });
          finishScored(st, { correct, bonus: correct && early ? 1 : 0 });
          return;
        }
        const card = a.card;
        const hand = st.hands[seat];
        const wasIndicator = card === st.indicator && seat === st.maker;
        const leading = st.trick.plays.length === 0;
        const down = !st.trumpOpen && !leading && suit(card) !== suit(st.trick.plays[0].card);
        if (wasIndicator) st.indicator = null;
        else hand.splice(hand.indexOf(card), 1);
        st.trick.plays.push({ seat, card, down });
        if (wasIndicator && !down) {
          st.trumpOpen = true;
          st.shownIndicator = card;
          addEvent(st, { type: 'reveal', seat, suit: st.trumpSuit });
        }
        if (leading && seat === st.maker && st.skip === null && suit(card) === st.trumpSuit) {
          const others = st.hands.some((h, i) => i !== seat && h.some((c) => suit(c) === st.trumpSuit));
          if (!others) st.exhausting = true;
        }
        if (st.trick.plays.length === activeCount(st)) resolveTrick(st);
        else st.turn = seatAfter(st, seat);
      }
    }
  }

  function apply(st, seat, action) {
    if (!action || !legalActions(st, seat).some((x) => sameAction(x, action))) return false;
    perform(st, seat, { type: action.type, amount: action.amount, card: action.card });
    return true;
  }

  /* ---------- what one seat is allowed to know ---------- */

  function viewTrick(st, t, seat, completed) {
    if (!t) return null;
    return {
      leader: t.leader,
      winner: t.winner,
      points: t.points,
      plays: t.plays.map((p) => {
        const visible = !p.down || p.seat === seat || (completed && seat === st.maker);
        return { seat: p.seat, down: p.down, card: visible ? p.card : null };
      }),
    };
  }

  function viewFor(st, seat, opts) {
    opts = opts || {};
    const v = {
      phase: st.phase,
      handNo: st.handNo,
      dealer: st.dealer,
      turn: st.turn,
      you: seat,
      tokens: st.tokens.slice(),
      events: st.events.slice(),
      result: st.result,
    };
    if (st.phase === 'idle') return v;
    const isMaker = seat === st.maker;
    const completed = st.phase === 'trickEnd';
    const done = completed ? st.tricks.concat([st.trick]) : st.tricks;
    const tricksWon = [0, 0];
    const seenPoints = [0, 0];
    for (const t of done) {
      tricksWon[team(t.winner)]++;
      for (const p of viewTrick(st, t, seat, true).plays) if (p.card) seenPoints[team(t.winner)] += points(p.card);
    }
    Object.assign(v, {
      hand: st.hands[seat].slice(),
      indicator: isMaker ? st.indicator : null,
      hasIndicator: !!st.indicator,
      counts: st.hands.map((h, i) => h.length + (i === st.maker && st.indicator ? 1 : 0)),
      bid: st.bid,
      bid8: st.bid8,
      passes: st.passes,
      hadTurn: st.hadTurn.slice(),
      partnerAsk: st.partnerAsk,
      bid8Count: st.bid8Count,
      maker: st.maker,
      trumpOpen: st.trumpOpen,
      trumpSuit: st.trumpOpen || isMaker ? st.trumpSuit : null,
      shownIndicator: st.shownIndicator,
      trick: viewTrick(st, st.trick, seat, completed),
      lastTrick: st.tricks.length ? viewTrick(st, st.tricks[st.tricks.length - 1], seat, true) : null,
      trickCount: st.tricks.length,
      tricksWon,
      seenPoints,
      skip: st.skip,
      exhausting: st.exhausting,
      legal: legalActions(st, seat),
    });
    if (opts.history) v.history = st.tricks.map((t) => viewTrick(st, t, seat, true));
    return v;
  }

  return {
    SUITS, RANKS, POINTS, PCC,
    rank, suit, strength, points, team, next, partnerOf, sumPoints, fullDeck, shuffle, stakes,
    newMatch, startHand, nextHand, legalActions, legalPlays, apply, perform, advance, viewFor, canForceAll,
  };
});
