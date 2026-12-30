/* One table of 304: who controls each seat, the computer turns and the pauses.
 * Runs inside the browser for solo play and inside the server for online rooms.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./ai.js'));
  else root.Table304 = factory(root.Engine304, root.AI304);
})(typeof self !== 'undefined' ? self : this, function (E, AI) {
  'use strict';

  const DELAYS = { ai: 900, trick: 1900, idle: 90000, handEnd: 45000 };

  class Table {
    /* seats: [{name, control: 'human'|'ai'}] */
    constructor(seats, onChange, opts) {
      opts = opts || {};
      this.seats = seats;
      this.onChange = onChange || (() => {});
      this.delays = Object.assign({}, DELAYS, opts.delays);
      this.rng = opts.rng || Math.random;
      this.samples = opts.samples || 60;
      this.state = E.newMatch({ rng: this.rng });
      this.ready = new Set();
      this.timer = null;
      this.seq = 0;
    }

    start() {
      E.startHand(this.state, this.rng);
      this.changed();
    }

    rematch() {
      this.state = E.newMatch({ rng: this.rng });
      this.start();
    }

    stop() {
      clearTimeout(this.timer);
      this.timer = null;
    }

    changed() {
      this.seq++;
      this.schedule();
      this.onChange();
    }

    later(ms, fn) {
      this.timer = setTimeout(() => {
        this.timer = null;
        fn();
      }, ms);
    }

    schedule() {
      this.stop();
      const st = this.state;
      if (st.phase === 'trickEnd') {
        this.later(this.delays.trick, () => { E.advance(st); this.changed(); });
      } else if (st.phase === 'handEnd') {
        this.ready.clear();
        if (st.result.matchWinner !== null) return;
        // A thrown-in hand has nothing to read, so move on quickly.
        const quick = st.result.kind === 'passed' || st.result.kind === 'redeal';
        this.later(quick ? this.delays.trick * 2 : this.delays.handEnd, () => this.nextHand());
      } else if (st.turn !== null && st.turn !== undefined) {
        const ai = this.seats[st.turn].control === 'ai';
        this.later(ai ? this.delays.ai : this.delays.idle, () => this.moveForSeat(this.state.turn));
      }
    }

    moveForSeat(seat) {
      const view = E.viewFor(this.state, seat, { history: true });
      let action = null;
      try {
        action = AI.choose(view, { rng: this.rng, samples: this.samples });
      } catch (err) {
        console.error('AI error', err);
      }
      if (!E.apply(this.state, seat, action)) {
        const legal = E.legalActions(this.state, seat);
        const fallback = legal.find((a) => a.type === 'pass') || legal[0];
        E.apply(this.state, seat, fallback);
      }
      this.changed();
    }

    act(seat, action) {
      if (!E.apply(this.state, seat, action)) return false;
      this.changed();
      return true;
    }

    nextHand() {
      if (this.state.phase !== 'handEnd' || this.state.result.matchWinner !== null) return;
      E.nextHand(this.state, this.rng);
      this.changed();
    }

    markReady(seat) {
      if (this.state.phase !== 'handEnd') return;
      this.ready.add(seat);
      const waiting = this.seats.some((s, i) => s.control === 'human' && !this.ready.has(i));
      if (!waiting) this.nextHand();
      else this.onChange();
    }

    setControl(seat, control, name) {
      this.seats[seat].control = control;
      if (name) this.seats[seat].name = name;
      const st = this.state;
      // Restart the clock if it is this seat's turn, or if the table was paused.
      if (st.turn === seat || !this.timer) this.schedule();
      this.seq++;
      this.onChange();
    }

    view(seat) {
      const v = E.viewFor(this.state, seat);
      v.seq = this.seq;
      v.seats = this.seats.map((s) => ({ name: s.name, control: s.control }));
      v.ready = Array.from(this.ready);
      return v;
    }
  }

  return { Table };
});
