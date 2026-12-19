/* ============================================================
   QuizPoker Engine – reine Game-Logik, 0 DOM-Abhängigkeiten
   State Machine: IDLE -> PRE_FLOP -> FLOP -> TURN -> RIVER ->
   SHOWDOWN_INPUT -> SHOWDOWN_REVEAL -> PAYOUT -> ROUND_END
   ============================================================ */

const PHASES = {
  IDLE: 'IDLE',
  BLINDS: 'BLINDS',
  PRE_FLOP: 'PRE_FLOP',
  FLOP: 'FLOP',
  TURN: 'TURN',
  RIVER: 'RIVER',
  SHOWDOWN_INPUT: 'SHOWDOWN_INPUT',
  SHOWDOWN_REVEAL: 'SHOWDOWN_REVEAL',
  PAYOUT: 'PAYOUT',
  ROUND_END: 'ROUND_END'
};

const ACTIONS = { FOLD: 'FOLD', CHECK: 'CHECK', CALL: 'CALL', RAISE: 'RAISE', ALL_IN: 'ALL_IN' };

class QuizPokerEngine {
  constructor({
    players = [],
    startStack = 1000,
    sb = 10,
    bb = 20,
    categories = [],
    questionTypes = ['all'],
    blindLevels = null,
    rebuy = true
  } = {}) {
    this.startStack = startStack;
    this.sb = sb;
    this.bb = bb;
    this.categories = categories;
    this.questionTypes = questionTypes;
    this.blindLevels = blindLevels;
    this.rebuy = rebuy;

    this.players = players.map((p, i) => ({
      id: p.id || this._uuid(),
      name: p.name || 'Spieler',
      color: p.color || '#64748b',
      avatar: p.avatar || '🎭',
      stack: startStack,
      bet: 0,       // Einsatz in der aktuellen Wettrunde
      totalBet: 0,  // Gesamteinzahlung in dieser Hand (für Side-Pots)
      acted: false, // Hat in dieser Wettrunde gehandelt
      status: 'ACTIVE', // ACTIVE, FOLDED, ALL_IN, BUSTED
      answer: null,
      deviation: null,
      seat: i,
      isDealer: false,
      isSB: false,
      isBB: false
    }));

    this.dealerIndex = -1;
    this.sbIndex = -1;
    this.bbIndex = -1;
    this.phase = PHASES.IDLE;
    this.round = 0;
    this.pot = 0;
    this.sidePots = [];
    this.currentBet = 0;
    this.minRaise = bb;
    this.currentPlayerIndex = -1;
    this.question = null;
    this.hintsRevealed = 0;
    this.showdownInputs = {};
    this.revealed = false;
    this.potWinners = [];
    this.message = '';
    this.allInAutoReveal = false;
    this.answersLocked = false; // true, sobald alle ihre Antwort eingetragen haben
    this.answerDeadline = null; // Epoch-ms: bis wann geantwortet werden muss (90s)
  }

  /* ---------- Config ---------- */
  get config() {
    return {
      startStack: this.startStack,
      sb: this.sb,
      bb: this.bb,
      categories: this.categories,
      questionTypes: this.questionTypes,
      blindLevels: this.blindLevels,
      rebuy: this.rebuy
    };
  }

  setConfig(cfg) {
    this.startStack = cfg.startStack ?? this.startStack;
    this.sb = cfg.sb ?? this.sb;
    this.bb = cfg.bb ?? this.bb;
    this.categories = cfg.categories ?? this.categories;
    this.questionTypes = cfg.questionTypes ?? this.questionTypes;
    this.blindLevels = cfg.blindLevels ?? this.blindLevels;
    this.rebuy = cfg.rebuy ?? this.rebuy;
  }

  _uuid() {
    return typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  /* ---------- Setup ---------- */
  addPlayer(player) {
    if (this.players.length >= 8) return false;
    this.players.push({
      id: player.id || this._uuid(),
      name: player.name || 'Spieler',
      color: player.color || '#64748b',
      avatar: player.avatar || '🎭',
      stack: this.startStack,
      bet: 0, totalBet: 0, acted: false,
      status: 'ACTIVE',
      answer: null, deviation: null,
      seat: this.players.length,
      isDealer: false, isSB: false, isBB: false
    });
    return true;
  }

  removePlayer(index) {
    if (this.players.length <= 2) return false;
    this.players.splice(index, 1);
    this.players.forEach((p, i) => (p.seat = i));
    return true;
  }

  updatePlayer(index, fields) {
    if (index < 0 || index >= this.players.length) return false;
    Object.assign(this.players[index], fields);
    return true;
  }

  /* ---------- Game Start / Rounds ---------- */
  startNewGame() {
    this.players.forEach(p => {
      p.stack = this.startStack;
      p.bet = 0; p.totalBet = 0; p.acted = false;
      p.status = 'ACTIVE';
      p.answer = null; p.deviation = null;
      p.isDealer = false; p.isSB = false; p.isBB = false;
    });
    this.dealerIndex = -1;
    this.round = 0;
    this.pot = 0; this.sidePots = [];
    this.currentBet = 0; this.minRaise = this.bb;
    this.question = null; this.hintsRevealed = 0;
    this.showdownInputs = {}; this.revealed = false;
    this.potWinners = []; this.message = '';
    this.currentPlayerIndex = -1;
    this.allInAutoReveal = false;
    this.nextRound();
  }

  nextRound() {
    this.round++;
    this._maybeLevelBlinds();

    this.players.forEach(p => {
      if (p.status !== 'BUSTED') {
        p.bet = 0; p.totalBet = 0; p.acted = false;
        p.status = p.stack > 0 ? 'ACTIVE' : 'BUSTED';
        p.answer = null; p.deviation = null;
      }
      p.isDealer = false; p.isSB = false; p.isBB = false;
    });

    this.pot = 0; this.sidePots = [];
    this.currentBet = 0; this.minRaise = this.bb;
    this.question = null; this.hintsRevealed = 0;
    this.showdownInputs = {}; this.revealed = false;
    this.potWinners = []; this.message = '';
    this.currentPlayerIndex = -1;
    this.allInAutoReveal = false;
    this.answersLocked = false;
    this.answerDeadline = null;

    this._assignButtons();
    this._postBlinds();

    this.phase = PHASES.PRE_FLOP;
    this.message = 'Vor dem Flop';
    this._setActingPlayer();
  }

  _maybeLevelBlinds() {
    if (!this.blindLevels || this.round === 1 || (this.round - 1) % this.blindLevels !== 0) return;
    this.sb = Math.max(1, Math.floor(this.sb * 2));
    this.bb = Math.max(2, Math.floor(this.bb * 2));
    this.minRaise = this.bb;
  }

  _assignButtons() {
    const n = this.players.length;
    let d = this.dealerIndex;
    let tries = 0;
    do {
      d = (d + 1) % n;
      tries++;
    } while ((this.players[d].status === 'BUSTED' || this.players[d].stack <= 0) && tries <= n);
    this.dealerIndex = d;

    this.players.forEach(p => { p.isDealer = false; p.isSB = false; p.isBB = false; });
    this.players[d].isDealer = true;

    const actives = this.players.filter(p => p.status !== 'BUSTED' && p.stack > 0);
    if (actives.length === 2) {
      // Heads-Up: Dealer ist Small Blind
      this.players[d].isSB = true;
      this.sbIndex = d;
      const other = actives.find(p => p.id !== this.players[d].id);
      this.bbIndex = this.players.indexOf(other);
      other.isBB = true;
    } else {
      let sb = (d + 1) % n;
      let guard = 0;
      while ((this.players[sb].status === 'BUSTED' || this.players[sb].stack <= 0) && guard++ < n) sb = (sb + 1) % n;
      let bb = (sb + 1) % n;
      guard = 0;
      while ((this.players[bb].status === 'BUSTED' || this.players[bb].stack <= 0) && guard++ < n) bb = (bb + 1) % n;
      this.players[sb].isSB = true;
      this.players[bb].isBB = true;
      this.sbIndex = sb;
      this.bbIndex = bb;
    }
  }

  _postBlinds() {
    const post = (idx, amt) => {
      if (idx < 0 || idx >= this.players.length) return;
      const p = this.players[idx];
      if (p.status === 'BUSTED') return;
      const pay = Math.min(amt, p.stack);
      p.stack -= pay;
      p.bet += pay;
      p.totalBet += pay;
      this.pot += pay;
      if (p.stack === 0) p.status = 'ALL_IN';
    };
    post(this.sbIndex, this.sb);
    post(this.bbIndex, this.bb);
    this.currentBet = this.bb;
    this.minRaise = this.bb;
  }

  /* ---------- Player helpers ---------- */
  _nonFolded() {
    return this.players.filter(p => p.status !== 'FOLDED' && p.status !== 'BUSTED');
  }

  _activePlayers() {
    return this.players.filter(p => p.status === 'ACTIVE');
  }

  _afterAction() {
    if (this._nonFolded().length <= 1) { this._endByFold(); return; }

    const nonFolded = this._nonFolded();
    if (nonFolded.every(p => p.status === 'ALL_IN')) {
      // Sonderfall: Alle All-in vor dem River -> Showdown direkt
      this._runToShowdown();
      return;
    }

    const active = nonFolded.filter(p => p.status === 'ACTIVE');
    const allDone = active.length > 0 && active.every(p => p.acted && p.bet === this.currentBet);
    if (allDone) {
      this._finishBettingRound();
      return;
    }
    this._setActingPlayer();
  }

  _setActingPlayer() {
    if (this._nonFolded().length <= 1) { this._endByFold(); return; }
    if (this._nonFolded().every(p => p.status === 'ALL_IN')) { this._runToShowdown(); return; }

    const n = this.players.length;
    let start;
    if (this.phase === PHASES.PRE_FLOP) {
      if (this._nonFolded().length === 2) {
        start = this.dealerIndex; // Heads-Up: Dealer handelt zuerst
      } else {
        start = (this.bbIndex + 1) % n;
      }
    } else {
      start = (this.dealerIndex + 1) % n;
    }

    let idx = start;
    for (let i = 0; i < n; i++) {
      const p = this.players[idx];
      if (p.status === 'ACTIVE' && (!p.acted || p.bet < this.currentBet)) {
        this.currentPlayerIndex = idx;
        return;
      }
      idx = (idx + 1) % n;
    }

    this.currentPlayerIndex = -1;
    this._finishBettingRound();
  }

  /* ---------- Action API ---------- */
  playerAction(playerId, action, amount = 0) {
    if (this.currentPlayerIndex < 0) return { ok: false, error: 'Kein Spieler am Zug' };
    const p = this.players[this.currentPlayerIndex];
    if (p.id !== playerId) return { ok: false, error: 'Nicht am Zug' };
    if (p.status !== 'ACTIVE') return { ok: false, error: 'Spieler nicht aktiv' };

    const toCall = this.currentBet - p.bet;

    switch (action) {
      case ACTIONS.FOLD:
        p.status = 'FOLDED';
        p.acted = true;
        break;

      case ACTIONS.CHECK:
        if (toCall > 0) return { ok: false, error: 'Check nicht möglich' };
        p.acted = true;
        break;

      case ACTIONS.CALL: {
        const pay = Math.min(toCall, p.stack);
        p.stack -= pay;
        p.bet += pay;
        p.totalBet += pay;
        this.pot += pay;
        if (p.stack === 0) p.status = 'ALL_IN';
        p.acted = true;
        break;
      }

      case ACTIONS.RAISE: {
        // amount = Zielbetrag (raise-to) in dieser Runde
        const minTarget = this.currentBet + this.minRaise;
        const target = Math.max(Number(amount) || 0, minTarget);
        const pay = Math.min(target - p.bet, p.stack);
        p.stack -= pay;
        p.bet += pay;
        p.totalBet += pay;
        this.pot += pay;
        if (p.stack === 0) p.status = 'ALL_IN';
        if (p.bet > this.currentBet) {
          this.minRaise = Math.max(this.bb, p.bet - this.currentBet);
          this.currentBet = p.bet;
        }
        p.acted = true;
        break;
      }

      case ACTIONS.ALL_IN: {
        const pay = p.stack;
        p.stack = 0;
        p.bet += pay;
        p.totalBet += pay;
        this.pot += pay;
        p.status = 'ALL_IN';
        if (p.bet > this.currentBet) {
          this.minRaise = Math.max(this.bb, p.bet - this.currentBet);
          this.currentBet = p.bet;
        }
        p.acted = true;
        break;
      }

      default:
        return { ok: false, error: 'Unbekannte Aktion' };
    }

    this._afterAction();
    return { ok: true, player: p, phase: this.phase };
  }

  _finishBettingRound() {
    this.players.forEach(p => { p.bet = 0; p.acted = false; });
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.currentPlayerIndex = -1;

    if (this.phase === PHASES.RIVER) {
      this._enterShowdownInput();
      return;
    }
    this._advanceToNextPhase();
  }

  _advanceToNextPhase() {
    switch (this.phase) {
      case PHASES.PRE_FLOP:
        this.phase = PHASES.FLOP;
        this.hintsRevealed = 1;
        this.message = 'Flop – Hinweis 1';
        break;
      case PHASES.FLOP:
        this.phase = PHASES.TURN;
        this.hintsRevealed = 2;
        this.message = 'Turn – Hinweis 2';
        break;
      case PHASES.TURN:
        this.phase = PHASES.RIVER;
        this.hintsRevealed = 3;
        this.message = 'River – Hinweis 3';
        break;
      default:
        return;
    }
    this._setActingPlayer();
  }

  _runToShowdown() {
    // Alle All-in (oder nur noch 1 mit Chips) -> direkt Showdown
    this.hintsRevealed = 3;
    this.allInAutoReveal = true;
    this._enterShowdownInput();
  }

  _enterShowdownInput() {
    this.hintsRevealed = 3;
    this.phase = PHASES.SHOWDOWN_INPUT;
    this.currentPlayerIndex = -1;
    // Frühe Antworten (direkt bei der Frage eingegeben) behalten,
    // nur Inputs von gefoldeten/ausgeschiedenen Spielern verwerfen
    this.showdownInputs = Object.fromEntries(
      Object.entries(this.showdownInputs).filter(([pid]) => {
        const p = this.players.find(x => x.id === pid);
        return p && p.status !== 'FOLDED' && p.status !== 'BUSTED';
      })
    );
    this.players.forEach(p => {
      if (p.status === 'ACTIVE' || p.status === 'ALL_IN') {
        p.answer = null;
        p.deviation = null;
      }
    });
    this.message = 'Geheimer Showdown – Antworten eingeben';
  }

  /* ---------- Fold-Sieg ---------- */
  _endByFold() {
    const remaining = this._nonFolded();
    if (remaining.length === 1) {
      const w = remaining[0];
      w.stack += this.pot;
      this.potWinners = [{
        potIndex: 0,
        amount: this.pot,
        eligible: [w.id],
        winners: [{ playerId: w.id, amount: this.pot }]
      }];
    }
    this.hintsRevealed = 3;
    this.revealed = true;
    this.phase = PHASES.ROUND_END;
    this.currentPlayerIndex = -1;
    this.message = remaining.length === 1
      ? 'Alle gefoldet – ' + remaining[0].name + ' gewinnt den Pot'
      : 'Runde beendet';
  }

  /* ---------- Showdown ---------- */
  setQuestion(q) {
    this.question = q;
    this.hintsRevealed = 0;
  }

  setShowdownInput(playerId, answer) {
    const p = this.players.find(x => x.id === playerId);
    if (!p) return false;
    if (p.status === 'FOLDED' || p.status === 'BUSTED') return false;
    // Einmal eingetragen = unveränderbar (und nach dem Sperren ohnehin alles zu)
    if (this.answersLocked) return false;
    if (this.showdownInputs[playerId] !== undefined) return false;
    this.showdownInputs[playerId] = answer;
    this._calculateDeviation(p);
    return true;
  }

  lockAnswers() {
    this.answersLocked = true;
  }

  // Frist abgelaufen: alle ohne Antwort sitzen diese Runde aus (Fold)
  expireUnanswered() {
    const pending = this.pendingAnswerPlayers();
    for (const p of pending) p.status = 'FOLDED';
    this.lockAnswers();
    if (this._nonFolded().length <= 1) this._endByFold();
    return pending.map(p => p.id);
  }

  pendingAnswerPlayers() {
    return this.players.filter(p => (p.status === 'ACTIVE' || p.status === 'ALL_IN') && this.showdownInputs[p.id] === undefined);
  }

  _calculateDeviation(p) {
    if (!this.question) return;
    if (this.question.type === 'estimate') {
      const val = parseFloat(String(this.showdownInputs[p.id]).replace(',', '.'));
      const ans = Number(this.question.answer);
      p.deviation = isNaN(val) ? Infinity : Math.abs(val - ans);
    } else {
      p.deviation = String(this.showdownInputs[p.id]) === String(this.question.answer) ? 0 : 1;
    }
  }

  revealAnswers() {
    if (!this.question) return [];
    this.players.forEach(p => {
      if (p.status === 'ACTIVE' || p.status === 'ALL_IN') {
        this._calculateDeviation(p);
      }
    });
    this.revealed = true;
    this._computePayouts();
    return this.potWinners;
  }

  _computePayouts() {
    const players = this.players;
    const levels = [...new Set(players.map(p => p.totalBet).filter(b => b > 0))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const level of levels) {
      const diff = level - prev;
      const contributors = players.filter(p => p.totalBet >= level);
      const amount = diff * contributors.length;
      const eligible = contributors.filter(p => p.status !== 'FOLDED' && p.status !== 'BUSTED');
      if (eligible.length > 0) {
        pots.push({ amount, eligible: eligible.map(p => p.id), level });
      }
      prev = level;
    }

    const results = [];
    for (let i = 0; i < pots.length; i++) {
      const pot = pots[i];
      const eligiblePlayers = players.filter(p => pot.eligible.includes(p.id));
      let best = Infinity;
      for (const p of eligiblePlayers) {
        const d = p.deviation == null ? Infinity : p.deviation;
        if (d < best) best = d;
      }
      const winners = eligiblePlayers.filter(p => (p.deviation == null ? Infinity : p.deviation) === best);
      if (winners.length === 0) continue;

      const share = Math.floor(pot.amount / winners.length);
      const rest = pot.amount % winners.length;

      // Restchip an den Spieler, der dem Dealer links am nächsten sitzt
      const ordered = [...winners].sort((a, b) => {
        const da = (a.seat - this.dealerIndex + players.length) % players.length;
        const db = (b.seat - this.dealerIndex + players.length) % players.length;
        return da - db;
      });

      const entries = [];
      ordered.forEach((w, idx) => {
        let amt = share;
        if (idx === 0) amt += rest;
        w.stack += amt;
        entries.push({ playerId: w.id, amount: amt });
      });

      results.push({ potIndex: i, amount: pot.amount, eligible: pot.eligible, winners: entries });
    }

    this.potWinners = results;
    this.phase = PHASES.SHOWDOWN_REVEAL;
    return results;
  }

  /* ---------- Round end ---------- */
  endRound() {
    this.phase = PHASES.ROUND_END;
    this.players.forEach(p => {
      p.bet = 0;
      p.totalBet = 0;
      p.acted = false;
      if (p.stack <= 0) p.status = 'BUSTED';
      else if (p.status === 'ALL_IN') p.status = 'ACTIVE';
    });
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.pot = 0;
    this.sidePots = [];
    this.potWinners = [];
    this.showdownInputs = {};
    this.revealed = false;
    this.hintsRevealed = 0;
    this.question = null;
    this.currentPlayerIndex = -1;
    return this.players.map(p => ({ id: p.id, name: p.name, stack: p.stack, status: p.status }));
  }

  rebuyPlayer(playerId) {
    if (!this.rebuy) return false;
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.status !== 'BUSTED') return false;
    p.stack = this.startStack;
    p.status = 'ACTIVE';
    p.answer = null;
    p.deviation = null;
    return true;
  }

  isGameOver() {
    return this.players.filter(p => p.status !== 'BUSTED').length <= 1;
  }

  getWinner() {
    const alive = this.players.filter(p => p.status !== 'BUSTED');
    return alive.length === 1 ? alive[0] : null;
  }

  /* ---------- Persistence ---------- */
  getState() {
    return {
      phase: this.phase,
      round: this.round,
      dealerIndex: this.dealerIndex,
      sbIndex: this.sbIndex,
      bbIndex: this.bbIndex,
      pot: this.pot,
      sidePots: this.sidePots,
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      currentPlayerIndex: this.currentPlayerIndex,
      players: this.players.map(p => ({ ...p })),
      question: this.question,
      hintsRevealed: this.hintsRevealed,
      showdownInputs: this.showdownInputs,
      revealed: this.revealed,
      potWinners: this.potWinners,
      message: this.message,
      allInAutoReveal: this.allInAutoReveal,
      answersLocked: this.answersLocked,
      answerDeadline: this.answerDeadline,
      config: this.config
    };
  }

  loadState(state) {
    this.phase = state.phase;
    this.round = state.round;
    this.dealerIndex = state.dealerIndex ?? -1;
    this.sbIndex = state.sbIndex ?? -1;
    this.bbIndex = state.bbIndex ?? -1;
    this.pot = state.pot ?? 0;
    this.sidePots = state.sidePots || [];
    this.currentBet = state.currentBet ?? 0;
    this.minRaise = state.minRaise ?? this.bb;
    this.currentPlayerIndex = state.currentPlayerIndex ?? -1;
    this.question = state.question || null;
    this.hintsRevealed = state.hintsRevealed ?? 0;
    this.showdownInputs = state.showdownInputs || {};
    this.revealed = !!state.revealed;
    this.potWinners = state.potWinners || [];
    this.message = state.message || '';
    this.allInAutoReveal = !!state.allInAutoReveal;
    this.answersLocked = !!state.answersLocked;
    this.answerDeadline = state.answerDeadline ?? null;
    if (state.config) this.setConfig(state.config);

    if (Array.isArray(state.players)) {
      this.players = state.players.map((p, i) => ({
        bet: 0,
        totalBet: 0,
        acted: false,
        status: 'ACTIVE',
        answer: null,
        deviation: null,
        seat: i,
        isDealer: false,
        isSB: false,
        isBB: false,
        ...p
      }));
    }
  }
}

if (typeof window !== 'undefined') {
  window.QuizPokerEngine = QuizPokerEngine;
  window.PHASES = PHASES;
  window.ACTIONS = ACTIONS;
}
