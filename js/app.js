/* ============================================================
   QuizPoker App – UI-Controller, Event-Listener, Rendering
   Deal or No Deal Edition
   ============================================================ */

const COLORS = [
  '#f59e0b', '#ef4444', '#3b82f6', '#10b981',
  '#a855f7', '#fb923c', '#84cc16', '#fbbf24'
];

const AVATARS = ['🎭','🃏','🎲','🎯','🏆','💎','🍀','🔥','🍿','🎸','🚀','👑'];

let engine = null;
let questions = [];
let usedIds = new Set();
let settings = { muted: false, wakeLock: true };
let wakeLock = null;
let currentActivePlayerId = null;
let showdownActive = false;

// --- Debug-Modus ---
let debug = false;
if (localStorage.getItem('quizpoker_debug') === 'true') debug = true;
const logDebug = (...args) => debug && console.log('[QuizPoker Debug]', ...args);

/* ---------- DOM Refs ---------- */
const $ = (id) => document.getElementById(id);
const screens = {
  setup: $('screen-setup'),
  game: $('screen-game'),
  gameover: $('screen-gameover')
};

function showScreen(name) {
  Object.entries(screens).forEach(([key, s]) => {
    const isTarget = key === name;
    s.classList.toggle('active', isTarget);
    s.classList.toggle('hidden', !isTarget);
  });
  // Scheinwerfer nur über dem Spieltisch
  const spot = $('spotlight');
  if (spot) spot.classList.toggle('active', name === 'game');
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

/* ---------- Vollbild ---------- */
function enterFullscreen() {
  try {
    if (document.fullscreenElement) return;
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) return;
    const p = req.call(el);
    if (p && p.catch) p.catch(() => { /* z. B. iOS Safari: einfach ignorieren */ });
  } catch (e) { /* nicht unterstützt – PWA/Standalone füllt trotzdem */ }
}

function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      enterFullscreen();
    }
  } catch (e) { /* ignorieren */ }
}

document.addEventListener('fullscreenchange', () => {
  const btn = $('btn-fullscreen');
  if (btn) btn.title = document.fullscreenElement ? 'Vollbild verlassen' : 'Vollbild ein/aus';
});

if ($('btn-fullscreen')) $('btn-fullscreen').onclick = toggleFullscreen;

/* ---------- Beforeunload ---------- */
window.addEventListener('beforeunload', (e) => {
  if (engine && engine.phase !== 'IDLE') {
    e.preventDefault();
    e.returnValue = '';
  }
});

/* ---------- Setup ---------- */
function renderSetup() {
  if (!engine) return;
  const list = $('player-list');
  list.innerHTML = '';
  engine.players.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'player-item' + (i === 0 ? ' selected' : '');
    div.innerHTML = `
      <div class="player-avatar" style="background:${p.color};color:#000">${p.avatar}</div>
      <div class="player-info">
        <div class="player-name">${escapeHtml(p.name)}</div>
        <div class="player-meta">Farbe • Platz ${i + 1}</div>
      </div>
    `;
    div.onclick = () => editPlayer(i);
    list.appendChild(div);
  });
  updateSetupSelection(0);
}

function updateSetupSelection(index) {
  [...$('player-list').children].forEach((c, i) => c.classList.toggle('selected', i === index));
}

function editPlayer(index) {
  const p = engine.players[index];
  const name = prompt('Name für Spieler ' + (index + 1) + ' (max. 12 Zeichen):', p.name);
  if (name === null) return;
  const trimmed = name.trim().slice(0, 12) || 'Spieler';
  const color = COLORS[index % COLORS.length];
  const avatar = AVATARS[index % AVATARS.length];
  engine.updatePlayer(index, { name: trimmed, color, avatar });
  renderSetup();
}

$('btn-add-player').onclick = () => {
  if (!engine) {
    alert('Bitte zuerst "Spiel starten" drücken, um das Spiel zu initialisieren.');
    return;
  }
  if (engine.players.length >= 8) return alert('Maximal 8 Spieler');
  engine.addPlayer({
    name: 'Spieler ' + (engine.players.length + 1),
    color: COLORS[engine.players.length % COLORS.length],
    avatar: AVATARS[engine.players.length % AVATARS.length]
  });
  renderSetup();
};

$('btn-remove-player').onclick = () => {
  if (!engine) return;
  if (engine.players.length <= 2) return alert('Mindestens 2 Spieler');
  engine.removePlayer(engine.players.length - 1);
  renderSetup();
};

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

/* ---------- Question Pool ---------- */
function pickQuestion() {
  if (!engine || !questions.length) return null;
  const cfg = engine.config;
  const pool = questions.filter(q =>
    cfg.categories.includes(q.category) &&
    (cfg.questionTypes.includes('all') || cfg.questionTypes.includes(q.type))
  );
  const source = pool.length ? pool : questions;
  const available = source.filter(q => !usedIds.has(q.id));
  const list = available.length ? available : source;
  if (!list.length) return null;
  const q = list[Math.floor(Math.random() * list.length)];
  usedIds.add(q.id);
  storage.saveUsedIds(usedIds);
  return q;
}

/* ---------- Start Game ---------- */
$('btn-start-game').onclick = async () => {
  if (!engine) return alert('Spiel wird noch geladen – bitte kurz warten.');
  if (engine.players.length < 2 || engine.players.length > 8) {
    return alert('Bitte 2 bis 8 Spieler eintragen.');
  }
  // Innerhalb der Nutzer-Geste sofort Vollbild anfordern (vor jedem await)
  enterFullscreen();
  // Fragen ggf. nachladen (Start geklickt, bevor der Init-Fetch fertig war)
  if (!questions.length) {
    try {
      const res = await fetch('data/questions.json');
      questions = await res.json();
    } catch (e) { /* unten abgefangen */ }
  }
  if (!questions.length) return alert('Fragen konnten nicht geladen werden. Bitte Verbindung prüfen und neu laden.');

  const cfg = collectConfig();
  if (cfg.categories.length === 0) return alert('Wähle mindestens eine Kategorie.');
  if (cfg.questionTypes.length === 0) return alert('Wähle mindestens einen Frage-Typ.');

  settings = storage.loadSettings();
  audio.mute(settings.muted);
  $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';

  engine.setConfig(cfg);
  // Phase explizit auf PRE_FLOP setzen, damit das Spiel wirklich startet
  engine.phase = PHASES.PRE_FLOP;
  engine.message = 'Vor dem Flop';
  engine.startNewGame();
  engine.setQuestion(pickQuestion());

  logDebug('Spiel wurde gestartet', 'Phase nach Start:', engine.phase);
  await requestWakeLock();
  showScreen('game');
  renderGame();
};

$('btn-mute').onclick = () => {
  settings.muted = audio.toggle();
  $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';
  storage.saveSettings(settings);
};

$('btn-menu').onclick = () => { $('pause-modal').classList.add('active'); };
$('btn-resume').onclick = () => { $('pause-modal').classList.remove('active'); };
$('btn-reset-used').onclick = () => {
  usedIds = new Set();
  storage.clearUsedIds();
  $('pause-modal').classList.remove('active');
  alert('Fragen-Verlauf zurückgesetzt.');
};
$('btn-quit-setup').onclick = () => {
  releaseWakeLock();
  // engine NICHT auf null setzen: renderSetup() braucht die Spielerliste
  if (engine) engine.phase = PHASES.IDLE;
  $('pause-modal').classList.remove('active');
  showScreen('setup');
  renderSetup();
};

/* ---------- Render Game ---------- */
function phaseLabel(p) {
  const map = {
    IDLE: 'IDLE', BLINDS: 'BLINDS', PRE_FLOP: 'PRE-FLOP', FLOP: 'FLOP',
    TURN: 'TURN', RIVER: 'RIVER', SHOWDOWN_INPUT: 'SHOWDOWN',
    SHOWDOWN_REVEAL: 'Enthüllung', PAYOUT: 'AUSZAHLUNG', ROUND_END: 'RUNDE ENDE'
  };
  return map[p] || p;
}

function renderGame() {
  if (!engine) return;

  $('badge-phase').textContent = phaseLabel(engine.phase);
  $('badge-round').textContent = 'Runde ' + engine.round;
  updatePotDisplay();
  renderPlayers();

  const qCard = $('question-card');
  const qText = $('question-text');
  const qMeta = $('question-meta');
  const hints = $('hints-container');
  const river = $('river-options');
  const bar = $('action-bar');

  if (engine.phase === 'IDLE') {
    // Wenn wir Spieler und eine Frage haben, Spiel beginnen
    if (engine.players.length >= 2 && engine.question) {
      engine.phase = PHASES.PRE_FLOP;
      engine.message = 'Vor dem Flop';
    } else {
      qCard.classList.add('hidden');
      hints.classList.add('hidden');
      river.classList.add('hidden');
      bar.classList.add('hidden');
      $('game-message').textContent = 'Warte auf Spielstart';
      return;
    }
  }

  // Question card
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

  // Hints
  [...hints.children].forEach((slot, i) => {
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
    } else {
      slot.classList.remove('revealed', 'wobble');
      front.classList.add('hidden');
      back.classList.remove('hidden');
    }
  });

  // Multiple-Choice options appear only on the River
  if (engine.phase === 'RIVER' && engine.question && engine.question.type === 'multiple_choice') {
    river.classList.remove('hidden');
    ['A', 'B', 'C', 'D'].forEach((letter, i) => {
      const el = river.querySelector('#opt-' + letter);
      el.textContent = letter + '. ' + (engine.question.options[i] || '');
    });
  } else {
    river.classList.add('hidden');
  }

  // Action bar
  currentActivePlayerId = engine.currentPlayerIndex >= 0 ? engine.players[engine.currentPlayerIndex].id : null;
  const bettingPhase = ['PRE_FLOP', 'FLOP', 'TURN', 'RIVER'].includes(engine.phase);
  if (bettingPhase) {
    bar.classList.remove('hidden');
    updateActionButtons();
  } else {
    bar.classList.add('hidden');
    $('raise-overlay').classList.add('hidden');
  }

  // Message
  $('game-message').textContent = engine.message || '';

  // Showdown / Fold-End states
  if (engine.phase === 'SHOWDOWN_INPUT') {
    if (!showdownActive && !$('privacy-gate').classList.contains('active') && !$('input-panel').classList.contains('active')) {
      startShowdown();
    }
  } else if (engine.phase === 'ROUND_END') {
    if (!$('showdown-reveal').classList.contains('active')) {
      showFoldResult();
    }
  }
}

function renderPlayers() {
  const container = $('players-container');
  container.innerHTML = '';
  engine.players.forEach((p) => {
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
  $('pot-amount').innerHTML = html;
}

function updateActionButtons() {
  const p = engine.currentPlayerIndex >= 0 ? engine.players[engine.currentPlayerIndex] : null;
  if (!p) {
    $('btn-fold').disabled = true;
    $('btn-check-call').disabled = true;
    $('btn-raise').disabled = true;
    $('btn-allin').disabled = true;
    return;
  }
  const toCall = engine.currentBet - p.bet;
  $('btn-fold').disabled = false;
  $('btn-check-call').disabled = false;
  $('btn-check-call').innerHTML = toCall === 0 ? 'Check' : ('Call<br><span class="sub">' + toCall.toLocaleString() + '</span>');
  $('btn-raise').disabled = p.stack <= 0;
  $('btn-allin').disabled = p.stack <= 0;
}

/* ---------- Betting Actions ---------- */
$('btn-fold').onclick = () => { audio.fold(); act(ACTIONS.FOLD); };
$('btn-check-call').onclick = () => {
  const p = engine.players[engine.currentPlayerIndex];
  if (!p) return;
  const toCall = engine.currentBet - p.bet;
  audio.chip();
  act(toCall === 0 ? ACTIONS.CHECK : ACTIONS.CALL);
};
$('btn-raise').onclick = () => {
  const p = engine.players[engine.currentPlayerIndex];
  if (!p) return;
  audio.chip();
  $('raise-overlay').classList.remove('hidden');
  initRaiseSlider();
};
$('btn-allin').onclick = () => { audio.allin(); act(ACTIONS.ALL_IN); };

function initRaiseSlider() {
  const p = engine.players[engine.currentPlayerIndex];
  const toCall = engine.currentBet - p.bet;
  const minTarget = engine.currentBet + engine.minRaise;
  const maxTarget = p.bet + p.stack;
  const range = $('raise-range');
  const val = $('raise-val');

  range.min = minTarget;
  range.max = Math.max(minTarget, maxTarget);
  range.step = 1;
  range.value = Math.min(range.max, minTarget);
  val.textContent = Number(range.value).toLocaleString() + ' Chips';

  range.oninput = () => { val.textContent = Number(range.value).toLocaleString() + ' Chips'; };

  $('btn-raise-confirm').onclick = () => {
    const target = parseInt(range.value) || minTarget;
    audio.chip();
    $('raise-overlay').classList.add('hidden');
    act(ACTIONS.RAISE, target);
  };
  $('btn-raise-cancel').onclick = () => $('raise-overlay').classList.add('hidden');

  document.querySelectorAll('.chip-preset').forEach(btn => {
    btn.onclick = () => {
      const kind = btn.dataset.amt;
      let target = minTarget;
      if (kind === 'bb') target = engine.currentBet + engine.bb;
      else if (kind === 'half') target = engine.currentBet + Math.floor(engine.pot / 2);
      else if (kind === 'pot') target = engine.currentBet + engine.pot;
      else if (kind === 'allin') target = maxTarget;
      target = Math.max(minTarget, Math.min(maxTarget, target));
      range.value = target;
      val.textContent = target.toLocaleString() + ' Chips';
    };
  });
}

function act(action, amount = 0) {
  $('raise-overlay').classList.add('hidden');
  const res = engine.playerAction(currentActivePlayerId, action, amount);
  if (!res.ok) {
    audio.error();
    $('game-message').textContent = res.error || 'Aktion nicht möglich';
    return;
  }
  logDebug('Aktion ausgeführt', action, 'Spieler:', currentActivePlayerId?.name, 'Phase:', engine.phase);
  saveState();
  renderGame();
  if (engine.phase === 'SHOWDOWN_INPUT') {
    startShowdown();
  }
}

/* ---------- Showdown Flow ---------- */
function startShowdown() {
  if (showdownActive) return;
  const next = findFirstShowdownPlayer();
  logDebug('Showdown beginnt', 'Nächster Spieler:', next ? next.name : 'keiner');
  if (!next) {
    logDebug('Kein Spieler für Showdown gefunden, zeige Enthüllung');
    showReveal();
    return;
  }
  showdownActive = true;
  openPrivacyGate(next.id);
}

function findFirstShowdownPlayer() {
  const n = engine.players.length;
  const start = (engine.dealerIndex + 1) % n;
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    const p = engine.players[idx];
    if ((p.status === 'ACTIVE' || p.status === 'ALL_IN') && engine.showdownInputs[p.id] === undefined) {
      return p;
    }
  }
  return null;
}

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
  $('input-hint').textContent = '';

  $('input-estimate').classList.add('hidden');
  $('input-mc').classList.add('hidden');

  if (q.type === 'estimate') {
    $('input-estimate').classList.remove('hidden');
    const inp = $('input-estimate-val');
    inp.value = '';
    inp.focus();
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
  }

  // Ein einziger Bestätigen-Handler – je nach Fragetyp
  $('btn-input-confirm').onclick = () => {
    if (q.type === 'estimate') {
      const val = $('input-estimate-val').value.trim();
      if (val === '') return audio.error();
      submitInput(val);
    } else {
      const sel = $('input-mc').querySelector('.mc-btn.selected');
      if (!sel) return audio.error();
      submitInput(sel.dataset.opt);
    }
  };

  $('input-panel').classList.add('active');
  audio.privacy();
}

function submitInput(answer) {
  engine.setShowdownInput(currentActivePlayerId, answer);
  audio.chip();
  saveState();
  $('input-panel').classList.remove('active');

  const next = findFirstShowdownPlayer();
  if (next) {
    openPrivacyGate(next.id);
  } else {
    showdownActive = false;
    showReveal();
  }
}

/* ---------- Reveal ---------- */
function showReveal() {
  logDebug('Showdown Enthüllung beginnt');
  const q = engine.question;
  if (!q) return;

  // Erst Auswertung berechnen
  engine.revealAnswers();

  $('showdown-reveal').classList.add('active');
  const correct = q.type === 'estimate'
    ? String(q.answer) + (q.unit ? ' ' + q.unit : '')
    : (q.options[['A', 'B', 'C', 'D'].indexOf(String(q.answer))] || q.answer);
  $('reveal-answer').textContent = 'Richtige Antwort: ' + correct;
  $('reveal-fact').textContent = q.fact || '';

  const list = $('reveal-list');
  list.innerHTML = '';

  const participants = engine.players.filter(p => p.status === 'ACTIVE' || p.status === 'ALL_IN');
  const scored = participants.map(p => ({
    name: p.name, color: p.color,
    deviation: p.deviation == null ? Infinity : p.deviation,
    answer: engine.showdownInputs[p.id]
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

  $('btn-reveal-next').onclick = renderPayout;
}

function renderPayout() {
  const list = $('reveal-list');
  list.innerHTML = '';
  $('reveal-answer').textContent = 'Auszahlung';
  $('reveal-fact').textContent = '';

  const winners = engine.potWinners || [];
  if (winners.length === 0) {
    $('btn-reveal-next').textContent = 'Runde beenden';
    $('btn-reveal-next').onclick = finishRound;
    return;
  }

  winners.forEach((pot, pi) => {
    pot.winners.forEach(w => {
      const p = engine.players.find(x => x.id === w.playerId);
      if (!p) return;
      const div = document.createElement('div');
      div.className = 'reveal-item';
      div.innerHTML = `
        <div class="reveal-player" style="color:${p.color}">${escapeHtml(p.name)}</div>
        <div style="font-weight:800;color:var(--gold)">+${w.amount.toLocaleString()} Chips (Pot ${pi + 1})</div>
      `;
      list.appendChild(div);
    });
  });

  $('btn-reveal-next').textContent = 'Runde beenden';
  $('btn-reveal-next').onclick = finishRound;
}

/* ---------- Fold-Sieg Anzeige ---------- */
function showFoldResult() {
  const q = engine.question;
  if (!q) return;

  $('showdown-reveal').classList.add('active');
  const correct = q.type === 'estimate'
    ? String(q.answer) + (q.unit ? ' ' + q.unit : '')
    : (q.options[['A', 'B', 'C', 'D'].indexOf(String(q.answer))] || q.answer);
  $('reveal-answer').textContent = 'Richtige Antwort: ' + correct;
  $('reveal-fact').textContent = q.fact || '';

  const list = $('reveal-list');
  list.innerHTML = '';

  (engine.potWinners || []).forEach(pot => {
    pot.winners.forEach(w => {
      const p = engine.players.find(x => x.id === w.playerId);
      if (!p) return;
      const div = document.createElement('div');
      div.className = 'reveal-item';
      div.innerHTML = `
        <div class="reveal-player" style="color:${p.color}">🏆 ${escapeHtml(p.name)}</div>
        <div style="font-weight:800;color:var(--gold)">+${w.amount.toLocaleString()} Chips</div>
      `;
      list.appendChild(div);
    });
  });

  $('btn-reveal-next').textContent = 'Runde beenden';
  $('btn-reveal-next').onclick = finishRound;
}

function finishRound() {
  $('showdown-reveal').classList.remove('active');
  showdownActive = false;
  engine.endRound();
  saveState();

  if (engine.isGameOver()) {
    showGameOver();
    return;
  }

  const busted = engine.players.filter(p => p.status === 'BUSTED');
  if (busted.length > 0 && engine.config.rebuy) {
    if (confirm('Einige Spieler sind raus. Rebuy erlauben?')) {
      busted.forEach(p => engine.rebuyPlayer(p.id));
      saveState();
    }
  }

  engine.nextRound();
  engine.setQuestion(pickQuestion());
  renderGame();
}

/* ---------- Game Over ---------- */
function showGameOver() {
  const winner = engine.getWinner();
  showScreen('gameover');
  $('gameover-winner').textContent = winner
    ? '🏆 Gewinner: ' + winner.name + ' (' + winner.stack.toLocaleString() + ' Chips)'
    : 'Unentschieden / Alle raus';

  const lb = $('gameover-leaderboard');
  lb.innerHTML = '';
  [...engine.players].sort((a, b) => b.stack - a.stack).forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'leaderboard-item';
    div.innerHTML = `
      <div class="leaderboard-rank">${i + 1}.</div>
      <div class="leaderboard-name">${escapeHtml(p.name)}</div>
      <div class="leaderboard-stack">${p.stack.toLocaleString()}</div>
    `;
    lb.appendChild(div);
  });
}

$('btn-new-game').onclick = () => {
  if (engine && engine.players.length >= 2) {
    engine.startNewGame();
    engine.setQuestion(pickQuestion());
    showScreen('game');
    renderGame();
  }
};

$('btn-setup').onclick = () => {
  releaseWakeLock();
  showScreen('setup');
  renderSetup();
};

/* ---------- Save / Load ---------- */
function saveState() {
  if (!engine) return;
  const st = engine.getState();
  st.usedQuestionIds = Array.from(usedIds);
  storage.saveState(st);
}

function loadSavedGame() {
  const st = storage.loadState();
  if (!st) return false;
  try {
    engine = new QuizPokerEngine();
    engine.loadState(st);
    usedIds = new Set(st.usedQuestionIds || []);
    settings = storage.loadSettings();
    audio.mute(settings.muted);
    $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';
    return true;
  } catch (e) {
    console.warn('Gespeicherter State konnte nicht geladen werden', e);
    return false;
  }
}

/* ---------- Init ---------- */
window.addEventListener('DOMContentLoaded', async () => {
  // Engine zuerst synchron initialisieren (Buttons sind schon klickbar,
  // bevor der Fragen-Fetch fertig ist – sonst "engine is null" beim Start)
  const restored = loadSavedGame();
  if (!restored) {
    engine = new QuizPokerEngine();
    for (let i = 0; i < 4; i++) {
      engine.addPlayer({
        name: 'Spieler ' + (i + 1),
        color: COLORS[i],
        avatar: AVATARS[i]
      });
    }
    logDebug('Neues Spiel gestartet', 'Spieleranzahl:', engine.players.length, 'Phase:', engine.phase);
    showScreen('setup');
    renderSetup();
  } else if (engine.phase && engine.phase !== 'IDLE') {
    // Laufendes Spiel nach Reload fortsetzen
    logDebug('Laufendes Spiel fortgesetzt', 'Phase:', engine.phase);
    showScreen('game');
    await requestWakeLock();
    renderGame();
  } else {
    // Kein laufendes Spiel → Setup anzeigen (neues Spiel oder weiter früher gespeicherter Stand)
    showScreen('setup');
    renderSetup();
    // Hinweis im Footer, falls viele Spieler schon da sind
    if (engine.players.length >= 2) {
      $('game-message').textContent = 'Willkommen! Drücke "Spiel starten", um zu beginnen.';
    }
    logDebug('Setup angezeigt', 'Spieleranzahl:', engine.players.length);
  }

  // Fragen erst jetzt laden – Setup/Engine existieren bereits
  try {
    const res = await fetch('data/questions.json');
    questions = await res.json();
  } catch (e) {
    console.error('Fragen konnten nicht geladen werden', e);
    questions = [];
  }
});

/* ---------- Utils ---------- */
function escapeHtml(t) {
  return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- CSS Helper (inline, falls benötigt) ---------- */
// Stelle sicher, dass .spotlight, .reveal-seal etc. existieren – HTML sorgt dafür.