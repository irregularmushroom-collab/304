/* Computer players for 304.
 * The AI only ever receives the same view a human in that seat would get.
 * It deals the unseen cards at random (respecting what has been revealed),
 * plays each deal to the end with simple rules of thumb, and picks the
 * choice that does best on average.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.AI304 = factory(root.Engine304);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  const { suit, strength, points, team, next, partnerOf, PCC } = E;

  const pick = (list, score) => {
    let best = list[0];
    let bs = -Infinity;
    for (const x of list) {
      const s = score(x);
      if (s > bs) { bs = s; best = x; }
    }
    return best;
  };

  /* ---------- rule-of-thumb card play, used to finish imagined deals ---------- */

  function isBoss(st, card) {
    // No stronger card of this suit is still held by anyone.
    const s = suit(card);
    const v = strength(card);
    for (let i = 0; i < 4; i++) {
      for (const c of st.hands[i]) if (suit(c) === s && strength(c) > v) return false;
    }
    return !(st.indicator && suit(st.indicator) === s && strength(st.indicator) > v);
  }

  function rulePlay(st, seat) {
    const legal = E.legalPlays(st, seat);
    if (legal.length === 1) return legal[0];
    const trump = st.trumpSuit;
    const knowsTrump = st.trumpOpen || seat === st.maker;
    const plays = st.trick.plays;
    const cheap = (c) => -points(c) * 10 - strength(c) - (knowsTrump && suit(c) === trump ? 500 : 0);

    if (plays.length === 0) {
      const bosses = legal.filter((c) => isBoss(st, c));
      if (bosses.length) {
        return pick(bosses, (c) => points(c) + (knowsTrump && suit(c) === trump ? (team(seat) === team(st.maker) ? 40 : -40) : 0));
      }
      return pick(legal, cheap);
    }

    const led = suit(plays[0].card);
    const open = plays.filter((p) => !p.down);
    let win = open[0];
    for (const p of open) {
      const better = suit(p.card) === suit(win.card)
        ? strength(p.card) > strength(win.card)
        : knowsTrump && suit(p.card) === trump;
      if (better) win = p;
    }
    const partnerWinning = team(win.seat) === team(seat);
    const last = plays.length === (st.skip === null ? 3 : 2);
    const following = suit(legal[0]) === led;

    if (following) {
      const beaten = knowsTrump && suit(win.card) === trump && led !== trump;
      const winners = beaten ? [] : legal.filter((c) => strength(c) > strength(win.card));
      if (partnerWinning && (last || isBoss(st, win.card))) return pick(legal, (c) => points(c) * 10 - strength(c));
      if (winners.length && !partnerWinning) {
        if (last) return pick(winners, (c) => points(c) * 10 - strength(c));
        const boss = winners.find((c) => isBoss(st, c));
        if (boss) return boss;
        return pick(legal, cheap);
      }
      return pick(legal, cheap);
    }

    // Cannot follow suit.
    const trumps = knowsTrump ? legal.filter((c) => suit(c) === trump) : [];
    const rest = legal.filter((c) => !trumps.includes(c));
    if (partnerWinning && rest.length) return pick(rest, (c) => (last || isBoss(st, win.card) ? points(c) : -points(c)));
    if (trumps.length) {
      const over = suit(win.card) === trump ? trumps.filter((c) => strength(c) > strength(win.card)) : trumps;
      const worth = plays.reduce((n, p) => n + (p.down ? 0 : points(p.card)), 0);
      if (over.length && (worth >= 10 || last)) return pick(over, (c) => -strength(c));
    }
    return pick(rest.length ? rest : legal, cheap);
  }

  function playOut(st) {
    while (st.phase !== 'handEnd') {
      if (st.phase === 'trickEnd') E.advance(st);
      else if (st.phase === 'openChoice') E.perform(st, st.turn, { type: 'closed' });
      else E.perform(st, st.turn, { type: 'play', card: rulePlay(st, st.turn) });
    }
    return st;
  }

  function cloneState(s) {
    return Object.assign({}, s, {
      hands: s.hands.map((h) => h.slice()),
      stock: s.stock.slice(),
      tokens: s.tokens.slice(),
      events: [],
      trick: s.trick && { leader: s.trick.leader, winner: s.trick.winner, points: s.trick.points, plays: s.trick.plays.map((p) => Object.assign({}, p)) },
      tricks: s.tricks.slice(),
    });
  }

  function utility(st, side) {
    const r = st.result;
    if (!r || r.kind !== 'scored') return 0;
    const tok = (r.success ? r.moved : -r.moved) * (r.makerTeam === side ? 1 : -1);
    return tok * 100 + (r.points[side] - r.points[1 - side]) / 4;
  }

  /* ---------- imagining the unseen cards ---------- */

  function sampleState(view, rng) {
    const me = view.you;
    const all = view.history.concat(view.trick && view.phase !== 'trickEnd' ? [view.trick] : []);
    const seen = new Set(view.hand);
    if (view.indicator) seen.add(view.indicator);
    const played = new Set();
    for (const t of all) for (const p of t.plays) if (p.card) { seen.add(p.card); played.add(p.card); }

    const known = [[], [], [], []];
    known[me] = view.hand.slice();
    const shown = view.shownIndicator;
    if (shown && view.maker !== me && !played.has(shown)) { known[view.maker].push(shown); seen.add(shown); }

    const voids = [new Set(), new Set(), new Set(), new Set()];
    for (const t of all) {
      if (!t.plays.length || !t.plays[0].card) continue;
      const led = suit(t.plays[0].card);
      for (const p of t.plays) if (p.down || (p.card && suit(p.card) !== led)) voids[p.seat].add(led);
    }

    const unknown = E.fullDeck().filter((c) => !seen.has(c));
    const hidden = []; // face-down cards this seat never saw
    for (const t of all) for (const p of t.plays) if (!p.card) hidden.push(p);

    for (let attempt = 0; attempt < 40; attempt++) {
      const strict = attempt < 30;
      let trump = view.trumpSuit;
      if (!trump && view.maker !== null) trump = E.SUITS[Math.floor(rng() * 4)];
      const pool = E.shuffle(unknown.slice(), rng);
      const take = (ok) => {
        const i = pool.findIndex(ok);
        return i === -1 ? null : pool.splice(i, 1)[0];
      };
      let fail = false;

      let indicator = view.indicator;
      if (view.hasIndicator && view.maker !== me) {
        indicator = take((c) => suit(c) === trump);
        if (!indicator) continue;
      }

      const filled = new Map();
      for (const p of hidden) {
        // A face-down card that stayed face down in a finished trick was not a trump.
        const c = take((x) => !strict || suit(x) !== trump || (p.seat === view.maker && !view.trumpOpen));
        if (!c) { fail = true; break; }
        filled.set(p, c);
      }
      if (fail) continue;

      const hands = [0, 1, 2, 3].map((s) => known[s].slice());
      const order = [0, 1, 2, 3].filter((s) => s !== me).sort((a, b) => voids[b].size - voids[a].size);
      for (const s of order) {
        const need = view.counts[s] - hands[s].length - (s === view.maker && view.hasIndicator ? 1 : 0);
        for (let i = 0; i < need; i++) {
          const c = take((x) => !strict || !voids[s].has(suit(x)));
          if (!c) { fail = true; break; }
          hands[s].push(c);
        }
        if (fail) break;
      }
      if (fail) continue;

      const fill = (t) => ({
        leader: t.leader,
        winner: t.winner,
        points: t.points,
        plays: t.plays.map((p) => ({ seat: p.seat, down: p.down, card: p.card || filled.get(p) })),
      });
      return {
        phase: view.phase, dealer: view.dealer, turn: view.turn, tokens: view.tokens.slice(),
        handNo: view.handNo, events: [], eventCount: 0,
        hands, stock: pool, bid: view.bid, passes: view.passes, hadTurn: view.hadTurn.slice(),
        partnerAsk: view.partnerAsk, bid8: view.bid8, bid8Count: view.bid8Count,
        maker: view.maker, indicator, trumpSuit: trump, trumpOpen: view.trumpOpen,
        shownIndicator: view.shownIndicator, trick: view.trick && fill(view.trick),
        tricks: view.history.map(fill), skip: view.skip, exhausting: view.exhausting, result: null,
      };
    }
    return null;
  }

  /* ---------- decisions ---------- */

  function choosePlay(view, rng, samples) {
    const cards = view.legal.filter((a) => a.type === 'play');
    if (cards.length === 1 && view.legal.length === 1) return cards[0];
    const totals = cards.map(() => 0);
    const side = team(view.you);
    let capsSafe = view.legal.some((a) => a.type === 'caps') && view.trickCount >= 3;
    let tried = 0;
    for (let k = 0; k < samples; k++) {
      const base = sampleState(view, rng);
      if (!base) continue;
      tried++;
      if (capsSafe && !E.canForceAll(base, side)) capsSafe = false;
      cards.forEach((a, i) => {
        const st = cloneState(base);
        E.perform(st, view.you, a);
        totals[i] += utility(playOut(st), side);
      });
    }
    if (capsSafe && tried >= 20) return { type: 'caps' };
    if (!tried) return cards[0];
    // Break near-ties by keeping points and trumps back.
    return pick(cards, (a) => totals[cards.indexOf(a)] / tried - points(a.card) * 0.05 - strength(a.card) * 0.01);
  }

  /* Deal out the rest of the hand many times with `trumpCard` as the indicator. */
  function simulateContract(view, trumpCard, amount, rng, samples, open) {
    const me = view.you;
    const mine = view.hand.concat(view.indicator ? [view.indicator] : []);
    const out = [];
    for (let k = 0; k < samples; k++) {
      const pool = E.shuffle(E.fullDeck().filter((c) => !mine.includes(c)), rng);
      const hands = [0, 1, 2, 3].map((s) => (s === me ? mine.filter((c) => c !== trumpCard) : []));
      for (let s = 0; s < 4; s++) {
        const need = 8 - hands[s].length - (s === me ? 1 : 0);
        hands[s].push(...pool.splice(0, need));
      }
      const pcc = amount === PCC;
      const leader = pcc ? me : next(view.dealer);
      const st = {
        phase: 'play', dealer: view.dealer, turn: leader, tokens: [11, 11], events: [], eventCount: 0,
        hands, stock: [], bid: { seat: me, amount }, maker: me, indicator: trumpCard,
        trumpSuit: suit(trumpCard), trumpOpen: false, trick: { leader, plays: [], winner: null },
        tricks: [], skip: pcc ? partnerOf(me) : null, exhausting: false, result: null,
      };
      if (open) { st.hands[me].push(trumpCard); st.indicator = null; st.trumpOpen = true; }
      playOut(st);
      out.push({ points: st.result.points[team(me)], success: st.result.success });
    }
    return out;
  }

  function trumpOptions(view) {
    const cards = view.hand.concat(view.indicator ? [view.indicator] : []);
    const lowest = {};
    for (const c of cards) {
      const s = suit(c);
      if (!lowest[s] || strength(c) < strength(lowest[s])) lowest[s] = c;
    }
    return Object.values(lowest);
  }

  function bestContract(view, rng, samples) {
    let best = null;
    for (const card of trumpOptions(view)) {
      const runs = simulateContract(view, card, 160, rng, samples, false);
      const mean = runs.reduce((n, r) => n + r.points, 0) / runs.length;
      if (!best || mean > best.mean) best = { card, runs, mean };
    }
    return best;
  }

  const chance = (runs, amount) => runs.filter((r) => r.points >= amount).length / runs.length;

  function chooseBid4(view, rng, samples) {
    if (view.legal.some((a) => a.type === 'redeal')) return { type: 'redeal' };
    const me = view.you;
    const pass = { type: 'pass' };
    const bids = view.legal.filter((a) => a.type === 'bid');
    if (!bids.length) return pass;
    const amount = bids[0].amount;
    const holder = view.bid && view.bid.seat;
    if (view.bid && team(holder) === team(me)) return pass;
    const best = bestContract(view, rng, samples);
    const need = amount >= 250 ? 0.72 : amount >= 200 ? 0.66 : 0.6;
    return chance(best.runs, amount) >= need ? bids[0] : pass;
  }

  function chooseBid8(view, rng, samples) {
    const pass = { type: 'pass' };
    const bids = view.legal.filter((a) => a.type === 'bid');
    if (!bids.length) return pass;
    const pcc = bids.find((a) => a.amount === PCC);
    const high = view.hand.filter((c) => c[0] === 'J').length;
    if (pcc && high >= 3) {
      for (const card of trumpOptions(view)) {
        const runs = simulateContract(view, card, PCC, rng, samples, false);
        if (runs.filter((r) => r.success).length / runs.length >= 0.8) return pcc;
      }
    }
    const first = bids[0];
    if (first.amount === PCC || (view.bid8 && team(view.bid8.seat) === team(view.you))) return pass;
    if (view.maker !== null && team(view.maker) === team(view.you) && view.you !== view.maker) return pass;
    const best = bestContract(view, rng, samples);
    return chance(best.runs, first.amount) >= 0.75 ? first : pass;
  }

  function chooseTrumpCard(view, rng, samples) {
    const best = bestContract(view, rng, samples);
    return { type: 'trump', card: best.card };
  }

  function chooseOpen(view, rng, samples) {
    if (!view.legal.some((a) => a.type === 'closed')) return { type: 'open' };
    const card = view.indicator;
    const total = (open) => simulateContract(view, card, view.bid.amount, rng, samples, open)
      .reduce((n, r) => n + (r.success ? 200 : 0) + r.points, 0);
    return total(true) > total(false) * 1.1 ? { type: 'open' } : { type: 'closed' };
  }

  function choose(view, opts) {
    opts = opts || {};
    const rng = opts.rng || Math.random;
    const n = opts.samples || 40;
    switch (view.phase) {
      case 'bid4': return chooseBid4(view, rng, n);
      case 'chooseTrump': return chooseTrumpCard(view, rng, n);
      case 'bid8': return chooseBid8(view, rng, n);
      case 'openChoice': return chooseOpen(view, rng, n);
      case 'play': return choosePlay(view, rng, n);
      default: return null;
    }
  }

  return { choose, rulePlay, sampleState };
});
