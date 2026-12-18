/* ============================================================
   QuizPoker Engine – reine Game-Logik, 0 DOM-Abhängigkeiten
   State Machine: IDLE -> BLINDS -> PRE_FLOP -> FLOP -> TURN ->
   RIVER -> SHOWDOWN_INPUT -> SHOWDOWN_REVEAL -> PAYOUT -> ROUND_END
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
    blindLevels = null, // null oder Zahl (alle X Runden)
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
      id: p.id || self_cryptoRandomUUID(),
      name: p.name || 'Spieler',
      color: p.color || '#64748b',
      avatar: p.avatar || '🎭',
      stack: startStack,
      bet: 0,
      status: 'ACTIVE', // ACTIVE, FOLDED, ALL_IN, BUSTED
      answer: null,
      deviation: null,
      seat: i,
      isDealer: i === 0,
      isSB: false,
      isBB: false
    }));

    this.dealerIndex = 0;
    this.phase = PHASES.IDLE;
    this.round = 0;
    this.pot = 0;
    this.sidePots = [];
    this.currentBet = 0; // höchster Einsatz dieser Wettrunde
    this.minRaise = bb;
    this.currentPlayerIndex = -1;
    this.question = null;
    this.hintsRevealed = 0;
    this.actingCount = 0; // Spieler, die in dieser Wettrunde noch handeln müssen
    this.lastRaiserIndex = -1;
    this.showdownInputs = {};
    this.revealed = false;
    this.potWinners = [];
    this.message = '';
    this.allInAutoReveal = false;
    this.usedQuestionIds = new Set();
  }

  /* ---------------- Setup / Control ---------------- */

  setConfig(cfg) {
    this.startStack = cfg.startStack ?? this.startStack;
    this.sb = cfg.sb ?? this.sb;
    this.bb = cfg.bb ?? this.bb;
    this.categories = cfg.categories ?? this.categories;
    this.questionTypes = cfg.questionTypes ?? this.questionTypes;
    this.blindLevels = cfg.blindLevels ?? this.blindLevels;
    this.rebuy = cfg.rebuy ?? this.rebuy;
  }

  addPlayer(player) {
    if (this.players.length >= 8) return false;
    const id = player.id || self_cryptoRandomUUID();
    this.players.push({
      id,
      name: player.name || 'Spieler',
      color: player.color || '#64748b',
      avatar: player.avatar || '🎭',
      stack: this.startStack,
      bet: 0,
      status: 'ACTIVE',
      answer: null,
      deviation: null,
      seat: this.players.length,
      isDealer: false,
      isSB: false,
      isBB: false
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

  startNewGame() {
    this.players.forEach(p => {
      p.stack = this.startStack;
      p.bet = 0;
      p.status = p.stack > 0 ? 'ACTIVE' : 'BUSTED';
      p.answer = null;
      p.deviation = null;
      p.isDealer = false;
      p.isSB = false;
      p.isBB = false;
    });
    this.dealerIndex = 0;
    this.round = 0;
    this.pot = 0;
    this.sidePots = [];
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.currentPlayerIndex = -1;
    this.question = null;
    this.hintsRevealed = 0;
    this.actingCount = 0;
    this.lastRaiserIndex = -1;
    this.showdownInputs = {};
    this.revealed = false;
    this.potWinners = [];
    this.message = '';
    this.allInAutoReveal = false;
    this._assignButtons();
    this.nextRound();
  }

  nextRound() {
    // Blinds / Dealer Rotation
    this.round++;
    this._maybeLevelBlinds();
    this._assignButtons();
    this._postBlinds();

    this.phase = PHASES.BLINDS;
    this.pot = 0;
    this.sidePots = [];
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.hintsRevealed = 0;
    this.question = null;
    this.showdownInputs = {};
    this.revealed = false;
    this.potWinners = [];
    this.allInAutoReveal = false;
    this.message = 'Blinds gesetzt';

    // Reset Round-Bet for all active
    this.players.forEach(p => { if (p.status !== 'BUSTED') { p.bet = 0; p.status = 'ACTIVE'; p.answer = null; p.deviation = null; } });

    // Determine first actor Pre-Flop
    this._advanceToNextPhase();
  }

  _maybeLevelBlinds() {
    if (!this.blindLevels || this.round % this.blindLevels !== 0) return;
    this.sb *= 2;
    this.bb *= 2;
    this.minRaise = this.bb;
  }

  _assignButtons() {
    const actives = this.players.filter(p => p.status !== 'BUSTED' && p.stack > 0);
    if (actives.length === 0) return;
    // find next non-busted dealer clockwise
    let d = this.dealerIndex;
    let tries = 0;
    while (this.players[d].status === 'BUSTED' || this.players[d].stack === 0) {
      d = (d + 1) % this.players.length;
      tries++;
      if (tries > this.players.length) break;
    }
    this.dealerIndex = d;
    this.players.forEach(p => { p.isDealer = false; p.isSB = false; p.isBB = false; });
    this.players[this.dealerIndex].isDealer = true;

    const n = actives.length;
    if (n === 2) {
      // Heads-Up: Dealer is SB, other is BB
      this.players[this.dealerIndex].isSB = true;
      const other = actives.find(p => p.id !== this.players[this.dealerIndex].id);
      other.isBB = true;
      this.sbIndex = this.dealerIndex;
      this.bbIndex = this.players.findIndex(p => p.id === other.id);
    } else {
      let sbIdx = (this.dealerIndex + 1) % this.players.length;
      while (this.players[sbIdx].status === 'BUSTED' || this.players[sbIdx].stack === 0) sbIdx = (sbIdx + 1) % this.players.length;
      let bbIdx = (sbIdx + 1) % this.players.length;
      while (this.players[bbIdx].status === 'BUSTED' || this.players[bbIdx].stack === 0) bbIdx = (bbIdx + 1) % this.players.length;
      this.players[sbIdx].isSB = true;
      this.players[bbIdx].isBB = true;
      this.sbIndex = sbIdx;
      this.bbIndex = bbIdx;
    }
  }

  _postBlinds() {
    // Post SB
    if (this.sbIndex >= 0) {
      const p = this.players[this.sbIndex];
      const amt = Math.min(this.sb, p.stack);
      p.stack -= amt; p.bet += amt;
      if (p.stack === 0) p.status = 'ALL_IN';
      this.pot += amt;
    }
    // Post BB
    if (this.bbIndex >= 0) {
      const p = this.players[this.bbIndex];
      const amt = Math.min(this.bb, p.stack);
      p.stack -= amt; p.bet += amt;
      if (p.stack === 0) p.status = 'ALL_IN';
      this.pot += amt;
    }
    this.currentBet = this.bb;
    this.minRaise = this.bb;
  }

  /* ---------------- Phase transitions ---------------- */

  _advanceToNextPhase() {
    switch (this.phase) {
      case PHASES.IDLE:
        this.phase = PHASES.PRE_FLOP;
        this._drawQuestion();
        break;
      case PHASES.BLINDS:
        this.phase = PHASES.PRE_FLOP;
        this._drawQuestion();
        break;
      case PHASES.PRE_FLOP:
        this.phase = PHASES.FLOP;
        this._revealHint(1);
        break;
      case PHASES.FLOP:
        this.phase = PHASES.TURN;
        this._revealHint(2);
        break;
      case PHASES.TURN:
        this.phase = PHASES.RIVER;
        this._revealHint(3);
        break;
      case PHASES.RIVER:
        this._enterShowdownInput();
        break;
      default:
        break;
    }
    this._setActingPlayer();
  }

  _drawQuestion() {
    // expects external callback to assign question; engine just marks phase ready
    this.message = 'Wettrunde läuft';
  }

  setQuestion(q) {
    this.question = q;
    this.hintsRevealed = 0;
    this.message = q ? 'Frage gezogen' : 'Keine Frage';
  }

  _revealHint(n) {
    if (this.hintsRevealed >= n) return;
    this.hintsRevealed = n;
    this.message = `Hinweis ${n} aufgedeckt`;
  }

  revealAllHints() {
    this.hintsRevealed = 3;
    this.message = 'Alle Hinweise aufgedeckt';
  }

  /* ---------------- Betting ---------------- */

  _activePlayers() {
    return this.players.filter(p => p.status === 'ACTIVE' || p.status === 'ALL_IN');
  }

  _nonFolded() {
    return this.players.filter(p => p.status !== 'FOLDED' && p.status !== 'BUSTED');
  }

  _isBettingRoundOver() {
    const active = this._nonFolded();
    // Everyone who can act has either matched currentBet or is all-in/folded
    for (const p of active) {
      if (p.status === 'ACTIVE' && p.bet < this.currentBet) return false;
    }
    // If only one non-folded remains, round over
    if (active.length <= 1) return true;
    // Check if all remaining are all-in
    const allIn = active.every(p => p.status === 'ALL_IN');
    if (allIn) return true;
    return true;
  }

  _setActingPlayer() {
    // determine first actor based on phase
    let idx = -1;
    const n = this.players.length;

    if (this.phase === PHASES.PRE_FLOP) {
      // UTG: left of BB
      idx = (this.bbIndex + 1) % n;
      // heads-up special: dealer (SB) acts first pre-flop
      if (this._nonFolded().length === 2) {
        idx = this.dealerIndex;
      }
    } else {
      // post-flop: first active left of dealer
      idx = (this.dealerIndex + 1) % n;
    }

    // skip folded/busted/all-in until we find an ACTIVE player who still needs to act
    // But if all active are all-in, no actor.
    const nonFolded = this._nonFolded();
    if (nonFolded.length <= 1) {
      this.currentPlayerIndex = -1;
      this._finishBettingRound();
      return;
    }
    if (nonFolded.every(p => p.status === 'ALL_IN')) {
      this.currentPlayerIndex = -1;
      this._finishBettingRound();
      return;
    }

    // find next ACTIVE player with bet < currentBet starting from idx
    let start = idx;
    let tries = 0;
    while (tries < n) {
      const p = this.players[start];
      if (p.status === 'ACTIVE' && p.bet < this.currentBet) {
        this.currentPlayerIndex = start;
        this.actingCount = this._countActors();
        return;
      }
      start = (start + 1) % n;
      tries++;
    }
    // no one needs to act -> round over
    this.currentPlayerIndex = -1;
    this._finishBettingRound();
  }

  _countActors() {
    return this._nonFolded().filter(p => p.status === 'ACTIVE' && p.bet < this.currentBet).length;
  }

  _finishBettingRound() {
    // reset bets for next street? In poker, bets stay in pot; currentBet resets to 0 for next round, player bets carry as pot contributions.
    // Here we keep p.bet as total contributed this round; currentBet resets at next phase.
    this.currentBet = 0;
    this.minRaise = this.bb;
    this._advanceToNextPhase();
  }

  /* Returns {ok, error} */
  playerAction(playerId, action, amount = 0) {
    const p = this.players.find(x => x.id === playerId);
    if (!p) return { ok: false, error: 'Spieler nicht gefunden' };
    if (this.currentPlayerIndex < 0 || this.players[this.currentPlayerIndex].id !== playerId) {
      return { ok: false, error: 'Nicht am Zug' };
    }
    if (p.status !== 'ACTIVE') return { ok: false, error: 'Spieler nicht aktiv' };

    const nonFolded = this._nonFolded();
    const toCall = this.currentBet - p.bet;

    switch (action) {
      case ACTIONS.FOLD:
        p.status = 'FOLDED';
        break;
      case ACTIONS.CHECK:
        if (toCall > 0) return { ok: false, error: 'Check nicht möglich, Einsatz offen' };
        break;
      case ACTIONS.CALL: {
        const pay = Math.min(toCall, p.stack);
        p.stack -= pay; p.bet += pay; this.pot += pay;
        if (p.stack === 0) p.status = 'ALL_IN';
        break;
      }
      case ACTIONS.RAISE: {
        const raiseAmt = Math.max(amount, this.minRaise);
        const totalNeeded = toCall + raiseAmt;
        const pay = Math.min(totalNeeded, p.stack);
        p.stack -= pay; p.bet += pay; this.pot += pay;
        if (p.stack === 0) p.status = 'ALL_IN';
        if (raiseAmt > 0 && p.bet > this.currentBet) {
          this.currentBet = p.bet;
          this.minRaise = Math.max(this.bb, p.bet - (this.currentBet - raiseAmt)); // simplified: last raise increment
          this.lastRaiserIndex = this.players.findIndex(x => x.id === playerId);
        }
        break;
      }
      case ACTIONS.ALL_IN: {
        const pay = p.stack;
        p.stack = 0; p.bet += pay; this.pot += pay; p.status = 'ALL_IN';
        if (p.bet > this.currentBet) {
          this.currentBet = p.bet;
          this.minRaise = Math.max(this.bb, p.bet - (this.currentBet - (this.currentBet - p.bet)));
          this.lastRaiserIndex = this.players.findIndex(x => x.id === playerId);
        }
        break;
      }
      default:
        return { ok: false, error: 'Unbekannte Aktion' };
    }

    // After action, check if round over
    if (this._isBettingRoundOver()) {
      this.currentPlayerIndex = -1;
      // check side-pot all-in auto reveal for river
      if (this.phase === PHASES.RIVER) {
        this._enterShowdownInput();
      } else {
        this._finishBettingRound();
      }
    } else {
      this._setActingPlayer();
    }
    return { ok: true, player: p, phase: this.phase };
  }

  /* ---------------- Showdown ---------------- */

  _enterShowdownInput() {
    this.phase = PHASES.SHOWDOWN_INPUT;
    this.revealed = false;
    this.potWinners = [];
    this.currentPlayerIndex = -1;
    this.message = 'Geheimer Showdown – Einsätze einsetzen';
  }

  setShowdownInput(playerId, answer) {
    const p = this.players.find(x => x.id === playerId);
    if (!p) return false;
    if (p.status === 'FOLDED' || p.status === 'BUSTED') return false;
    this.showdownInputs[playerId] = answer;
    this._calculateDeviation(p);
    return true;
  }

  _calculateDeviation(p) {
    if (!this.question) return;
    if (this.question.type === 'estimate') {
      const val = parseFloat(String(this.showdownInputs[p.id]));
      const ans = this.question.answer;
      p.deviation = isNaN(val) ? Infinity : Math.abs(val - ans);
    } else {
      p.deviation = String(this.showdownInputs[p.id]) === String(this.question.answer) ? 0 : 1;
    }
  }

  revealAnswers() {
    this.phase = PHASES.SHOWDOWN_REVEAL;
    this.revealed = true;
    this.potWinners = this._computePayouts();
    this.message = 'Auswertung';
    return this.potWinners;
  }

  _computePayouts() {
    // Build side pots based on bets of non-folded players
    const participants = this._nonFolded(); // includes all-in & active who didn't fold
    if (participants.length === 0) return [];

    // Sort by bet ascending
    const sorted = [...participants].sort((a, b) => a.bet - b.bet);
    const pots = [];
    let prev = 0;
    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i].bet;
      if (cur <= prev) continue;
      const diff = cur - prev;
      const eligible = sorted.slice(i).filter(p => p.status !== 'FOLDED'); // players with bet >= cur
      pots.push({ amount: diff * eligible.length, eligible: eligible.map(p => p.id), level: cur });
      prev = cur;
    }

    // Determine winner(s) per pot
    const results = [];
    for (const pot of pots) {
      const eligibleIds = pot.eligible;
      const eligiblePlayers = this.players.filter(p => eligibleIds.includes(p.id));
      // find best deviation among eligible
      let best = Infinity;
      for (const p of eligiblePlayers) {
        const d = p.deviation == null ? Infinity : p.deviation;
        if (d < best) best = d;
      }
      const winners = eligiblePlayers.filter(p => (p.deviation == null ? Infinity : p.deviation) === best);
      const split = Math.floor(pot.amount / winners.length);
      const rest = pot.amount % winners.length;

      // order winners by seat relative to dealer for odd chip
      const dealerIdx = this.dealerIndex;
      const ordered = [...winners].sort((a, b) => {
        const da = (a.seat - dealerIdx + this.players.length) % this.players.length;
        const db = (b.seat - dealerIdx + this.players.length) % this.players.length;
        return da - db;
      });

      let restGiven = false;
      const winnerEntries = [];
      for (let w = 0; w < winners.length; w++) {
        let amt = split;
        if (!restGiven && w === 0 && rest > 0) { amt += rest; restGiven = true; }
        winnerEntries.push({ playerId: winners[w].id, amount: amt, seat: winners[w].seat });
      }
      results.push({ potIndex: pots.indexOf(pot), amount: pot.amount, eligible: eligibleIds, winners: winnerEntries });
    }

    // Apply stacks
    for (const r of results) {
      for (const w of r.winners) {
        const p = this.players.find(x => x.id === w.playerId);
        p.stack += w.amount;
      }
    }

    // Mark statuses: active players remain active unless busted (shouldn't happen after payout)
    this.phase = PHASES.PAYOUT;
    return results;
  }

  /* ---------------- Round end / Rebuy ---------------- */

  endRound() {
    this.phase = PHASES.ROUND_END;
    this._resetRoundBets();
    return this.players.map(p => ({ id: p.id, name: p.name, stack: p.stack, status: p.status }));
  }

  _resetRoundBets() {
    this.players.forEach(p => { p.bet = 0; if (p.stack === 0) p.status = 'BUSTED'; else if (p.status === 'ALL_IN') p.status = 'ACTIVE'; });
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.sidePots = [];
    this.pot = 0;
    this.potWinners = [];
    this.revealed = false;
    this.showdownInputs = {};
    this.hintsRevealed = 0;
  }

  rebuyPlayer(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p) return false;
    if (p.status !== 'BUSTED') return false;
    if (!this.rebuy) return false;
    p.stack = this.startStack;
    p.status = 'ACTIVE';
    p.answer = null;
    p.deviation = null;
    return true;
  }

  isGameOver() {
    const actives = this.players.filter(p => p.status !== 'BUSTED');
    return actives.length <= 1;
  }

  getWinner() {
    const actives = this.players.filter(p => p.status !== 'BUSTED');
    if (actives.length === 1) return actives[0];
    return null;
  }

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
      config: {
        startStack: this.startStack, sb: this.sb, bb: this.bb,
        categories: this.categories, questionTypes: this.questionTypes,
        blindLevels: this.blindLevels, rebuy: this.rebuy
      }
    };
  }

  loadState(state) {
    this.phase = state.phase;
    this.round = state.round;
    this.dealerIndex = state.dealerIndex;
    this.sbIndex = state.sbIndex;
    this.bbIndex = state.bbIndex;
    this.pot = state.pot;
    this.sidePots = state.sidePots;
    this.currentBet = state.currentBet;
    this.minRaise = state.minRaise;
    this.currentPlayerIndex = state.currentPlayerIndex;
    this.question = state.question;
    this.hintsRevealed = state.hintsRevealed;
    this.showdownInputs = state.showdownInputs;
    this.revealed = state.revealed;
    this.potWinners = state.potWinners;
    this.message = state.message;
    if (state.config) this.setConfig(state.config);
    // restore players fully (preserve references where possible)
    if (state.players) {
      this.players = state.players.map((p, i) => {
        const cur = this.players[i];
        return cur ? { ...cur, ...p } : p;
      });
      // ensure length matches
      while (this.players.length < state.players.length) this.players.push(state.players[this.players.length]);
    }
    this.usedQuestionIds = state.usedQuestionIds || new Set();
  }
}

// helper
function self_cryptoRandomUUID() {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

if (typeof window !== 'undefined') window.QuizPokerEngine = QuizPokerEngine;
if (typeof window !== 'undefined') window.PHASES = PHASES;
if (typeof window !== 'undefined') window.ACTIONS = ACTIONS;