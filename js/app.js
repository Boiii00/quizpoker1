/* ============================================================
   QuizPoker App – UI-Controller, Event-Listener, Rendering
   ============================================================ */

const COLORS = [
  '#f59e0b', // gold
  '#ef4444', // rose
  '#3b82f6', // blue
  '#10b981', // emerald
  '#a855f7', // violet
  '#fb923c', // orange
  '#84cc16', // lime
  '#fbbf24'  // amber
];

const AVATARS = ['🎭','🃏','🎲','🎯','🏆','💎','🍀','🔥','🍿','🎸','🚀','👑'];

let engine = null;
let questions = [];
let usedIds = new Set();
let settings = { muted: false, wakeLock: true };
let wakeLock = null;
let currentActivePlayerId = null;

/* ---------- DOM Refs ---------- */
const $ = (id) => document.getElementById(id);
const screens = {
  setup: $('screen-setup'),
  game: $('screen-game'),
  gameover: $('screen-gameover')
};

function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.remove('active'));
  screens[name].classList.add('active');
}

/* ---------- Wake Lock ---------- */
async function requestWakeLock() {
  if (!settings.wakeLock) return;
  try {
    if (navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (e) { console.warn('Wake Lock nicht verfügbar', e); }
}

function releaseWakeLock() {
  if (wakeLock) { wakeLock.release().then(() => { wakeLock = null; }); }
}

/* ---------- Beforeunload ---------- */
window.addEventListener('beforeunload', (e) => {
  if (engine && engine.phase !== 'IDLE') {
    e.preventDefault();
    e.returnValue = '';
  }
});

/* ---------- Render Setup ---------- */
function renderSetup() {
  const list = $('player-list');
  list.innerHTML = '';
  engine.players.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'player-item' + (i === 0 ? ' selected' : '');
    div.innerHTML = `
      <div class="player-avatar" style="background:${p.color};color:#000">${p.avatar}</div>
      <div class="player-info">
        <div class="player-name">${escapeHtml(p.name)}</div>
        <div class="player-meta">Farbe • Platz ${i+1}</div>
      </div>
    `;
    div.onclick = () => editPlayer(i);
    list.appendChild(div);
  });
  // preselect first
  updateSetupSelection(0);
}

function updateSetupSelection(index) {
  [...$('player-list').children].forEach((c, i) => c.classList.toggle('selected', i === index));
}

function editPlayer(index) {
  const p = engine.players[index];
  const name = prompt('Name für Spieler ' + (index+1) + ' (max. 12 Zeichen):', p.name);
  if (name === null) return;
  const trimmed = name.trim().slice(0, 12) || 'Spieler';
  const color = COLORS[index % COLORS.length];
  const avatar = AVATARS[index % AVATARS.length];
  engine.updatePlayer(index, { name: trimmed, color, avatar });
  renderSetup();
}

$('btn-add-player').onclick = () => {
  if (engine.players.length >= 8) return alert('Maximal 8 Spieler');
  const name = 'Spieler ' + (engine.players.length + 1);
  const color = COLORS[engine.players.length % COLORS.length];
  const avatar = AVATARS[engine.players.length % AVATARS.length];
  engine.addPlayer({ name, color, avatar });
  renderSetup();
};

$('btn-remove-player').onclick = () => {
  if (engine.players.length <= 2) return alert('Mindestens 2 Spieler');
  engine.removePlayer(engine.players.length - 1);
  renderSetup();
};

/* ---------- Config collection ---------- */
function collectConfig() {
  const blinds = $('cfg-blinds').value.split('/').map(Number);
  const typeEst = $('type-estimate').checked;
  const typeMult = $('type-multiple').checked;
  const onlyEst = $('type-only-estimate').checked;
  let questionTypes = ['all'];
  if (onlyEst) questionTypes = ['estimate'];
  else if (typeEst && typeMult) questionTypes = ['all'];
  else if (typeEst) questionTypes = ['estimate'];
  else if (typeMult) questionTypes = ['multiple_choice'];

  const categories = [];
  if ($('cat-allgemein').checked) categories.push('Allgemeinwissen');
  if ($('cat-filme').checked) categories.push('Filme & Serien');
  if ($('cat-games').checked) categories.push('PC-Games');

  return {
    startStack: parseInt($('cfg-stack').value),
    sb: blinds[0],
    bb: blinds[1],
    blindLevels: $('cfg-blindlevels').value === 'none' ? null : parseInt($('cfg-blindlevels').value),
    rebuy: $('cfg-rebuy').checked,
    categories,
    questionTypes
  };
}

/* ---------- Start Game ---------- */
$('btn-start-game').onclick = async () => {
  if (engine.players.length < 2 || engine.players.length > 8) {
    return alert('Bitte 2 bis 8 Spieler eintragen.');
  }
  const cats = collectConfig().categories;
  if (cats.length === 0) return alert('Wähle mindestens eine Kategorie.');
  const types = collectConfig().questionTypes;
  if (types.length === 0) return alert('Wähle mindestens einen Frage-Typ.');

  settings = storage.loadSettings();
  audio.mute(settings.muted);
  $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';

  engine.setConfig(collectConfig());
  await requestWakeLock();

  showScreen('game');
  renderGame();
};

$('btn-mute').onclick = () => {
  settings.muted = audio.toggle();
  $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';
  storage.saveSettings(settings);
};

$('btn-menu').onclick = () => {
  $('pause-modal').classList.add('active');
};
$('btn-resume').onclick = () => { $('pause-modal').classList.remove('active'); };
$('btn-reset-used').onclick = () => {
  usedIds = new Set();
  storage.clearUsedIds();
  audio.click ? audio.chip() : null;
  $('pause-modal').classList.remove('active');
  alert('Fragen-Verlauf zurückgesetzt.');
};
$('btn-quit-setup').onclick = () => {
  releaseWakeLock();
  engine = null;
  showScreen('setup');
  $('pause-modal').classList.remove('active');
};

/* ---------- Question filtering ---------- */
function pickQuestion() {
  const pool = questions.filter(q =>
    engine.config.categories.includes(q.category) &&
    (engine.config.questionTypes.includes('all') || engine.config.questionTypes.includes(q.type))
  );
  const available = pool.filter(q => !usedIds.has(q.id));
  const source = available.length > 0 ? available : pool;
  if (source.length === 0) return null;
  const q = source[Math.floor(Math.random() * source.length)];
  usedIds.add(q.id);
  storage.saveUsedIds(usedIds);
  return q;
}

/* ---------- Render Game ---------- */
function renderGame() {
  if (!engine) return;

  // Top bar
  $('badge-phase').textContent = phaseLabel(engine.phase);
  $('badge-round').textContent = 'Runde ' + engine.round;
  updatePotDisplay();

  // Players
  renderPlayers();

  // Center
  const qCard = $('question-card');
  const qText = $('question-text');
  const qMeta = $('question-meta');
  const hints = $('hints-container');
  const river = $('river-options');

  if (engine.phase === 'IDLE') {
    qCard.classList.add('hidden');
    hints.classList.add('hidden');
    river.classList.add('hidden');
    $('action-bar').classList.add('hidden');
    $('game-message').textContent = 'Warte auf Spielstart';
    return;
  }

  if (engine.question) {
    qCard.classList.remove('hidden');
    qText.textContent = engine.question.question;
    qMeta.innerHTML = `
      <span class="meta-chip">${engine.question.category}</span>
      <span class="meta-chip">${engine.question.difficulty}</span>
      <span class="meta-chip">${engine.question.type === 'estimate' ? 'Schätzfrage' : 'Multiple-Choice'}</span>
    `;
  } else {
    qCard.classList.add('hidden');
  }

  // Hints reveal state
  [...$('hints-container').children].forEach((slot, i) => {
    const num = i + 1;
    const front = slot.querySelector('.hint-front');
    const back = slot.querySelector('.hint-back');
    if (engine.hintsRevealed >= num) {
      slot.classList.add('revealed');
      if (engine.question && engine.question.hints && engine.question.hints[i]) {
        front.textContent = engine.question.hints[i];
      }
      front.classList.remove('hidden');
      back.classList.add('hidden');
      if (engine.hintsRevealed === num && num <= 3) slot.classList.add('wobble');
    } else {
      slot.classList.remove('revealed', 'wobble');
      front.classList.add('hidden');
      back.classList.remove('hidden');
    }
  });

  // River MC options only at RIVER
  if (engine.phase === 'RIVER' && engine.question && engine.question.type === 'multiple_choice') {
    river.classList.remove('hidden');
    ['A','B','C','D'].forEach((letter, i) => {
      const el = river.querySelector('#opt-' + letter);
      el.textContent = letter + '. ' + (engine.question.options[i] || '');
    });
  } else {
    river.classList.add('hidden');
  }

  // Action bar
  currentActivePlayerId = engine.currentPlayerIndex >= 0 ? engine.players[engine.currentPlayerIndex].id : null;
  const bar = $('action-bar');
  if (engine.phase === 'PRE_FLOP' || engine.phase === 'FLOP' || engine.phase === 'TURN' || engine.phase === 'RIVER') {
    bar.classList.remove('hidden');
    updateActionButtons();
  } else {
    bar.classList.add('hidden');
    $('raise-overlay').classList.add('hidden');
  }

  // Message
  $('game-message').textContent = engine.message;
}

function phaseLabel(p) {
  const map = {
    IDLE: 'IDLE',
    BLINDS: 'BLINDS',
    PRE_FLOP: 'PRE-FLOP',
    FLOP: 'FLOP',
    TURN: 'TURN',
    RIVER: 'RIVER',
    SHOWDOWN_INPUT: 'SHOWDOWN',
    SHOWDOWN_REVEAL: 'ENThÜLLUNG',
    PAYOUT: 'AUSZAHLUNG',
    ROUND_END: 'RUNDE ENDE'
  };
  return map[p] || p;
}

function renderPlayers() {
  const container = $('players-container');
  container.innerHTML = '';
  engine.players.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'player-seat' +
      (p.id === currentActivePlayerId ? ' active-turn' : '') +
      (p.status === 'FOLDED' ? ' folded' : '') +
      (p.status === 'BUSTED' ? ' busted' : '');

    let chipBadge = '';
    if (p.isDealer) chipBadge = '<div class="seat-chip dealer">D</div>';
    else if (p.isSB) chipBadge = '<div class="seat-chip sb">SB</div>';
    else if (p.isBB) chipBadge = '<div class="seat-chip bb">BB</div>';

    const statusLabel = p.status === 'ACTIVE' ? 'ACTIVE' : p.status === 'FOLDED' ? 'FOLD' : p.status === 'ALL_IN' ? 'ALL-IN' : 'BUSTED';
    const statusClass = p.status.toLowerCase();

    div.innerHTML = `
      ${chipBadge}
      <div class="seat-avatar" style="background:${p.color}">${p.avatar}</div>
      <div class="seat-name">${escapeHtml(p.name)}</div>
      <div class="seat-stack">${p.stack.toLocaleString()}</div>
      ${p.bet > 0 ? '<div class="seat-bet">Bet ' + p.bet.toLocaleString() + '</div>' : ''}
      <div class="seat-status ${statusClass}">${statusLabel}</div>
    `;
    container.appendChild(div);
  });
}

function updatePotDisplay() {
  let html = engine.pot.toLocaleString();
  if (engine.sidePots && engine.sidePots.length > 0) {
    html += ' <span class="sidepot-hint">+ ' + engine.sidePots.map(sp => sp.amount.toLocaleString()).join(' + ') + '</span>';
  }
  $('pot-amount').textContent = html;
}

function updateActionButtons() {
  const p = engine.players[engine.currentPlayerIndex];
  const toCall = engine.currentBet - (p ? p.bet : 0);
  const canCheck = toCall === 0;
  const canCall = toCall > 0;

  $('btn-fold').disabled = false;
  $('btn-check-call').disabled = false;
  $('btn-check-call').textContent = canCheck ? 'Check' : ('Call ' + toCall.toLocaleString());
  $('btn-raise').disabled = p && p.stack <= 0;
  $('btn-allin').disabled = p && p.stack <= 0;

  if (!p || p.status !== 'ACTIVE') {
    $('btn-fold').disabled = true;
    $('btn-check-call').disabled = true;
    $('btn-raise').disabled = true;
    $('btn-allin').disabled = true;
  }
}

/* ---------- Betting Actions ---------- */
$('btn-fold').onclick = () => {
  audio.fold();
  act(ACTIONS.FOLD);
};
$('btn-check-call').onclick = () => {
  const p = engine.players[engine.currentPlayerIndex];
  const toCall = engine.currentBet - p.bet;
  if (toCall === 0) { audio.chip(); act(ACTIONS.CHECK); }
  else { audio.chip(); act(ACTIONS.CALL); }
};
$('btn-raise').onclick = () => {
  audio.chip();
  $('raise-overlay').classList.remove('hidden');
  initRaiseSlider();
};
$('btn-allin').onclick = () => { act(ACTIONS.ALL_IN); };

function initRaiseSlider() {
  const p = engine.players[engine.currentPlayerIndex];
  const range = $('raise-range');
  const val = $('raise-val');
  const maxRaise = p.stack; // all-in max
  const toCall = engine.currentBet - p.bet;
  const minRaiseTotal = toCall + engine.minRaise;
  const maxPossible = Math.min(maxRaise, minRaiseTotal + Math.floor((p.stack - toCall) / 1)); // simplify: allow slider 0..stack-toCall as raise amount

  range.min = 0;
  range.max = Math.max(0, p.stack - toCall);
  range.value = Math.min(engine.minRaise, range.max);
  val.textContent = range.value + ' Chips';

  range.oninput = () => val.textContent = range.value + ' Chips';

  $('btn-raise-confirm').onclick = () => {
    const raiseAmt = parseInt(range.value) || 0;
    if (raiseAmt === 0) { act(ACTIONS.CALL); $('raise-overlay').classList.add('hidden'); return; }
    act(ACTIONS.RAISE, raiseAmt);
    $('raise-overlay').classList.add('hidden');
  };
  $('btn-raise-cancel').onclick = () => $('raise-overlay').classList.add('hidden');
}

function act(action, amount = 0) {
  const res = engine.playerAction(currentActivePlayerId, action, amount);
  if (!res.ok) {
    audio.error();
    return;
  }
  audio.chip();
  saveState();
  renderGame();
}

/* ---------- Privacy Gate / Showdown Input ---------- */
function openPrivacyGate(playerId) {
  currentActivePlayerId = playerId;
  const p = engine.players.find(x => x.id === playerId);
  $('privacy-player').textContent = p.name;
  $('privacy-player').style.color = p.color;
  $('privacy-name').textContent = p.name;
  $('privacy-card').style.borderColor = p.color;
  $('privacy-gate').classList.add('active');
  audio.privacy();
}

$('btn-privacy-continue').onclick = () => {
  $('privacy-gate').classList.remove('active');
  openInputPanel();
};

function openInputPanel() {
  const p = engine.players.find(x => x.id === currentActivePlayerId);
  $('input-player').textContent = p.name;
  $('input-player').style.color = p.color;
  $('input-card').style.borderColor = p.color;
  const q = engine.question;
  $('input-question').textContent = q.question;
  $('input-unit').textContent = q.unit || '';
  $('input-hint').textContent = q.fact ? '' : 'Antworte nach bestem Wissen.';
  $('input-estimate').classList.add('hidden');
  $('input-mc').classList.add('hidden');

  if (q.type === 'estimate') {
    $('input-estimate').classList.remove('hidden');
    const inp = $('input-estimate-val');
    inp.value = '';
    inp.focus();
    $('btn-input-confirm').onclick = () => {
      const val = inp.value.trim();
      if (val === '') return audio.error();
      submitInput(val);
    };
    inp.onkeypress = (e) => { if (e.key === 'Enter') $('btn-input-confirm').click(); };
  } else {
    $('input-mc').classList.remove('hidden');
    $('input-mc').querySelectorAll('.mc-btn').forEach(btn => {
      btn.classList.remove('selected');
      btn.onclick = () => {
        $('input-mc').querySelectorAll('.mc-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
      };
    });
    $('btn-input-confirm').onclick = () => {
      const sel = $('input-mc').querySelector('.mc-btn.selected');
      if (!sel) return audio.error();
      submitInput(sel.dataset.opt);
    };
  }

  // move confirm button reference for MC too
  if (!$('btn-input-confirm').onclick) {
    $('btn-input-confirm').onclick = () => {
      const sel = $('input-mc').querySelector('.mc-btn.selected');
      if (!sel) return audio.error();
      submitInput(sel.dataset.opt);
    };
  }

  $('input-panel').classList.add('active');
  audio.privacy();
}

function submitInput(answer) {
  engine.setShowdownInput(currentActivePlayerId, answer);
  audio.chip();
  saveState();
  $('input-panel').classList.remove('active');

  // find next player who needs input
  const next = findNextShowdownPlayer();
  if (next) {
    openPrivacyGate(next.id);
  } else {
    // all done -> reveal
    setTimeout(() => {
      $('input-panel').classList.remove('active');
      showReveal();
    }, 600);
  }
}

function findNextShowdownPlayer() {
  // iterate players starting after current, find ACTIVE or ALL_IN without input
  const start = engine.players.findIndex(p => p.id === currentActivePlayerId);
  let idx = start;
  let tries = 0;
  while (tries < engine.players.length) {
    idx = (idx + 1) % engine.players.length;
    tries++;
    const p = engine.players[idx];
    if ((p.status === 'ACTIVE' || p.status === 'ALL_IN') && engine.showdownInputs[p.id] === undefined) {
      return p;
    }
  }
  return null;
}

/* ---------- Showdown Reveal ---------- */
function showReveal() {
  $('showdown-reveal').classList.add('active');
  const q = engine.question;
  const correct = q.type === 'estimate' ? String(q.answer) + (q.unit ? ' ' + q.unit : '') : (q.options[['A','B','C','D'].indexOf(String(q.answer))] || q.answer);
  $('reveal-answer').textContent = 'Richtige Antwort: ' + correct;
  $('reveal-fact').textContent = q.fact || '';

  // reveal all hints visually
  engine.revealAllHints();

  // build list sorted by deviation
  const list = $('reveal-list');
  list.innerHTML = '';
  const participants = engine._nonFolded();
  const scored = participants.map(p => ({
    name: p.name, color: p.color,
    deviation: p.deviation == null ? Infinity : p.deviation,
    answer: engine.showdownInputs[p.id],
    seat: p.seat
  })).sort((a, b) => a.deviation - b.deviation);

  scored.forEach(s => {
    const div = document.createElement('div');
    div.className = 'reveal-item';
    const exact = s.deviation === 0;
    div.innerHTML = `
      <div class="reveal-player" style="color:${s.color}">${escapeHtml(s.name)}</div>
      <div>
        <div style="font-weight:700;color:var(--text)">Tipp: ${escapeHtml(String(s.answer))}</div>
        <div class="reveal-deviation ${exact ? 'exact' : ''}">${s.deviation === Infinity ? '–' : 'Abweichung ' + s.deviation}</div>
      </div>
    `;
    list.appendChild(div);
  });

  $('btn-reveal-next').onclick = () => {
    $('showdown-reveal').classList.remove('active');
    engine.revealAnswers();
    saveState();
    renderPayout();
  };
}

function renderPayout() {
  // Simple modal-style payout inside reveal card, then round end
  const list = $('reveal-list');
  list.innerHTML = '';
  $('reveal-answer').textContent = 'Auszahlung';
  $('reveal-fact').textContent = '';

  const winners = engine.potWinners || [];
  if (winners.length === 0) {
    $('reveal-footer').innerHTML = '<button id="btn-payout-next" class="btn btn-primary">Runde beenden</button>';
    $('btn-payout-next').onclick = endRoundAndContinue;
    return;
  }

  winners.forEach((pot, pi) => {
    pot.winners.forEach(w => {
      const div = document.createElement('div');
      div.className = 'reveal-item';
      const p = engine.players.find(x => x.id === w.playerId);
      div.innerHTML = `
        <div class="reveal-player" style="color:${p.color}">${escapeHtml(p.name)}</div>
        <div style="font-weight:800;color:var(--gold)">+${w.amount.toLocaleString()} Chips (Pot ${pi+1})</div>
      `;
      list.appendChild(div);
    });
  });

  $('reveal-footer').innerHTML = '<button id="btn-payout-next" class="btn btn-primary">Runde beenden</button>';
  $('btn-payout-next').onclick = endRoundAndContinue;
}

function endRoundAndContinue() {
  $('showdown-reveal').classList.remove('active');
  const state = engine.endRound();
  saveState();
  if (engine.isGameOver()) {
    showGameOver();
  } else {
    // offer rebuy for busted
    const busted = engine.players.filter(p => p.status === 'BUSTED');
    if (busted.length > 0 && engine.config.rebuy) {
      if (confirm('Einige Spieler sind raus. Rebuy erlauben?')) {
        busted.forEach(p => engine.rebuyPlayer(p.id));
        saveState();
      }
    }
    engine.nextRound();
    renderGame();
  }
}

/* ---------- Game Over ---------- */
function showGameOver() {
  const winner = engine.getWinner();
  showScreen('gameover');
  $('gameover-winner').textContent = winner ? '🏆 Gewinner: ' + winner.name + ' (' + winner.stack.toLocaleString() + ' Chips)' : 'Unentschieden / Alle raus';
  const lb = $('gameover-leaderboard');
  lb.innerHTML = '';
  [...engine.players].sort((a,b) => b.stack - a.stack).forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'leaderboard-item';
    div.innerHTML = `
      <div class="leaderboard-rank">${i+1}.</div>
      <div class="leaderboard-name">${escapeHtml(p.name)}</div>
      <div class="leaderboard-stack">${p.stack.toLocaleString()}</div>
    `;
    lb.appendChild(div);
  });
}

/* ---------- Save / Load ---------- */
function saveState() {
  const st = engine.getState();
  st.usedQuestionIds = Array.from(usedIds);
  storage.saveState(st);
}

function loadSavedGame() {
  const st = storage.loadState();
  if (!st) return false;
  engine = new QuizPokerEngine();
  engine.loadState(st);
  usedIds = new Set(st.usedQuestionIds || []);
  settings = storage.loadSettings();
  audio.mute(settings.muted);
  $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';
  return true;
}

/* ---------- Init ---------- */
window.addEventListener('DOMContentLoaded', async () => {
  // load questions
  try {
    const res = await fetch('data/questions.json');
    questions = await res.json();
  } catch (e) {
    console.error('Fragen konnten nicht geladen werden', e);
    questions = [];
  }

  // restore or new engine
  if (!loadSavedGame()) {
    engine = new QuizPokerEngine();
    for (let i = 0; i < 4; i++) {
      engine.addPlayer({
        name: 'Spieler ' + (i+1),
        color: COLORS[i],
        avatar: AVATARS[i]
      });
    }
  }

  showScreen('setup');
  renderSetup();
  await requestWakeLock();
});

/* ---------- Utils ---------- */
function escapeHtml(t) {
  return String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":"&#39;"}[c]));
}