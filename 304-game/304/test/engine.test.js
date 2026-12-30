// Plays many complete matches and checks the rules hold. Run: npm test
const assert = require('assert');
const E = require('../public/engine.js');
const AI = require('../public/ai.js');

let seed = 12345;
const rng = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

function allCards(st) {
  const c = st.hands.flat().concat(st.stock, st.indicator ? [st.indicator] : []);
  for (const t of st.tricks) c.push(...t.plays.map((p) => p.card));
  if (st.trick && st.phase !== 'handEnd') c.push(...st.trick.plays.map((p) => p.card));
  if (st.phase === 'handEnd' && st.trick && !st.tricks.includes(st.trick)) c.push(...st.trick.plays.map((p) => p.card));
  return c;
}

function checkPrivacy(st) {
  for (let seat = 0; seat < 4; seat++) {
    const v = E.viewFor(st, seat);
    if (st.indicator && seat !== st.maker) {
      assert(!JSON.stringify(v).includes('"' + st.indicator + '"'), 'indicator leaked');
      if (!st.trumpOpen) assert.strictEqual(v.trumpSuit, null, 'trump suit leaked');
    }
    for (let o = 0; o < 4; o++) {
      if (o === seat) continue;
      for (const c of st.hands[o]) {
        if (c === st.shownIndicator) continue;
        assert(!JSON.stringify([v.hand, v.indicator, v.trick, v.lastTrick, v.legal]).includes('"' + c + '"'), 'hand leaked ' + c);
      }
    }
  }
}

function run(matches, smart) {
  const tally = { hands: 0, scored: 0, made: 0, passed: 0, spoilt: 0, redeal: 0, caps: 0, pcc: 0, reveal: 0 };
  for (let m = 0; m < matches; m++) {
    const st = E.newMatch({ rng });
    E.startHand(st, rng);
    let guard = 0;
    while (guard++ < 20000) {
      assert.strictEqual(new Set(allCards(st)).size, allCards(st).length, 'duplicate card');
      assert.strictEqual(st.tokens[0] + st.tokens[1], 22);
      if (st.phase === 'handEnd') {
        const r = st.result;
        tally.hands++;
        tally[r.kind] = (tally[r.kind] || 0) + 1;
        if (r.kind === 'scored') {
          if (r.success) tally.made++;
          if (r.amount === E.PCC) tally.pcc++;
          else assert.strictEqual(r.points[0] + r.points[1], 304, 'points must total 304');
        }
        if (r.matchWinner !== null || (smart && tally.hands % 12 === 0)) break;
        E.nextHand(st, rng);
        continue;
      }
      if (st.phase === 'trickEnd') { E.advance(st); continue; }
      const seat = st.turn;
      const legal = E.legalActions(st, seat);
      assert(legal.length, 'no legal action in ' + st.phase);
      checkPrivacy(st);
      let a;
      if (smart) a = AI.choose(E.viewFor(st, seat, { history: true }), { rng, samples: 24 });
      else {
        const bids = legal.filter((x) => x.type === 'bid');
        const other = legal.filter((x) => x.type !== 'bid' && x.type !== 'redeal' && x.type !== 'partner' && x.type !== 'caps');
        const r = rng();
        if (legal.some((x) => x.type === 'caps') && r < 0.02) a = { type: 'caps' };
        else if (legal.some((x) => x.type === 'partner') && r < 0.08) a = { type: 'partner' };
        else if (bids.length && r < 0.3) a = rng() < 0.05 ? bids[bids.length - 1] : bids[0];
        else a = other[Math.floor(rng() * other.length)];
      }
      assert(E.apply(st, seat, a), 'illegal action ' + JSON.stringify(a) + ' in ' + st.phase);
    }
    assert(guard < 20000, 'match did not finish');
  }
  return tally;
}

console.log('random players', run(1500, false));
const t = Date.now();
console.log('computer players', run(4, true), (Date.now() - t) + 'ms');

// Illegal moves must be rejected.
const st = E.newMatch({ rng, dealer: 0 });
E.startHand(st, rng);
assert(!E.apply(st, 2, { type: 'pass' }), 'out of turn');
assert(!E.apply(st, 1, { type: 'bid', amount: 155 }), 'bad bid');
assert(E.apply(st, 1, { type: 'bid', amount: 160 }));
assert(E.apply(st, 2, { type: 'pass' }));
assert(!E.apply(st, 3, { type: 'bid', amount: 170 }), 'partner of bidder needs 200');
assert(E.apply(st, 3, { type: 'bid', amount: 200 }));
console.log('all checks passed');
