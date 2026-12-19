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

/* ---------- Online-Modus (Host = autoritativ, Gast = Mirror) ---------- */
let netMode = null; // null | 'host' | 'guest'
let netMyId = null; // eigene Spieler-ID in der Host-Engine
let inputPurpose = 'showdown'; // 'answerphase' = Pflichtantwort zu Rundenbeginn, 'showdown' = Eingabe in der Endphase
let remoteAnsweredCount = 0; // Gast: Anzahl aller abgegebenen Antworten (vom Host mitgesendet)
let lobbyPlayers = []; // Gast-Spiegel der Lobbyliste
let myLobbyName = '';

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

/* ---------- Setup ---------- */
let lastAddedIndex = -1;
function renderSetup() {
  if (!engine) return;
  const list = $('player-list');
  list.innerHTML = '';
  engine.players.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'player-item' + (i === 0 ? ' selected' : '') + (i === lastAddedIndex ? ' just-added' : '');
    div.innerHTML = `
      <div class="player-avatar" style="background:${p.color};color:#000">${p.avatar}</div>
      <div class="player-info">
        <div class="player-name">${escapeHtml(p.name)}</div>
        <div class="player-meta">Platz ${i + 1}</div>
      </div>
      <span class="player-edit" title="Name ändern">✏️</span>
    `;
    div.onclick = () => editPlayer(i);
    list.appendChild(div);
  });
  lastAddedIndex = -1;
  const countEl = $('player-count');
  if (countEl) countEl.textContent = engine.players.length + '/8';
  const addBtn = $('btn-add-player');
  if (addBtn) addBtn.disabled = engine.players.length >= 8;
  const removeBtn = $('btn-remove-player');
  if (removeBtn) removeBtn.disabled = engine.players.length <= 2;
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
  lastAddedIndex = engine.players.length - 1;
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
  const questionTypes = ['estimate']; // nur Schätzfragen

  const categories = [];
  if ($('cat-allgemein').checked) categories.push('Allgemeinwissen');
  if ($('cat-filme').checked) categories.push('Filme & Serien');
  if ($('cat-games').checked) categories.push('PC-Games');
  if ($('cat-sport')?.checked) categories.push('Sport');
  if ($('cat-geografie')?.checked) categories.push('Geografie');
  if ($('cat-geschichte')?.checked) categories.push('Geschichte');
  if ($('cat-wissenschaft')?.checked) categories.push('Wissenschaft');
  if ($('cat-musik')?.checked) categories.push('Musik');
  if ($('cat-essen')?.checked) categories.push('Essen & Trinken');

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
  const estimates = questions.filter(q => q.type === 'estimate');
  const pool = estimates.filter(q => cfg.categories.includes(q.category));
  const source = pool.length ? pool : estimates;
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
  if (netMode) return leaveLobby();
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
  const bar = $('action-bar');

  if (engine.phase === 'IDLE') {
    // Wenn wir Spieler und eine Frage haben, Spiel beginnen
    if (engine.players.length >= 2 && engine.question) {
      engine.phase = PHASES.PRE_FLOP;
      engine.message = 'Vor dem Flop';
    } else {
      qCard.classList.add('hidden');
      hints.classList.add('hidden');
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
      <span class="meta-chip">Schätzfrage</span>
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

  // Antwortphase läuft, bis alle geantwortet haben und gesperrt ist
  const answering = !!engine.question && !engine.answersLocked && ['PRE_FLOP', 'FLOP', 'TURN', 'RIVER'].includes(engine.phase);
  qCard.classList.toggle('awaiting-answers', answering);

  // Action bar (erst nach der Antwortphase aktiv)
  currentActivePlayerId = engine.currentPlayerIndex >= 0 ? engine.players[engine.currentPlayerIndex].id : null;
  const bettingPhase = ['PRE_FLOP', 'FLOP', 'TURN', 'RIVER'].includes(engine.phase) && !answering;
  if (bettingPhase) {
    bar.classList.remove('hidden');
    updateActionButtons();
  } else {
    bar.classList.add('hidden');
    $('raise-overlay').classList.add('hidden');
  }

  // Message
  $('game-message').textContent = engine.message || '';

  // Antwort-Leiste direkt unter der Frage: Pflichtantwort zu Rundenbeginn, danach gesperrt
  const answerBar = $('answer-bar');
  if (answerBar) {
    const inRound = ['PRE_FLOP', 'FLOP', 'TURN', 'RIVER', 'SHOWDOWN_INPUT'].includes(engine.phase);
    const showAns = !!engine.question && inRound;
    answerBar.classList.toggle('hidden', !showAns);
    answerBar.classList.toggle('answering', showAns && !engine.answersLocked);
    answerBar.classList.toggle('locked', showAns && engine.answersLocked);
    if (showAns) {
      const btn = $('btn-enter-answer');
      const txt = $('answer-status-text');
      const fill = $('answer-progress-fill');
      const pool = engine.players.filter(p => p.status === 'ACTIVE' || p.status === 'ALL_IN');
      const locked = engine.answersLocked;
      btn.classList.toggle('hidden', locked);
      if (netMode) {
        const mine = engine.showdownInputs[netMyId];
        const answered = netMode === 'host'
          ? pool.filter(p => engine.showdownInputs[p.id] !== undefined).length
          : remoteAnsweredCount;
        if (fill) fill.style.width = pool.length ? Math.round(answered / pool.length * 100) + '%' : '0%';
        if (locked) {
          txt.textContent = `🔒 Antworten gesperrt · ${answered}/${pool.length} · deine: ${mine ?? '–'}`;
        } else if (mine !== undefined) {
          btn.classList.add('hidden');
          txt.textContent = `✓ Deine Antwort: ${mine} · gesperrt (${answered}/${pool.length})`;
        } else {
          btn.disabled = false;
          btn.textContent = '✍️ Antwort eingeben';
          txt.textContent = `✍️ Runde startet erst, wenn alle geantwortet haben (${answered}/${pool.length})`;
        }
      } else {
        const pending = engine.pendingAnswerPlayers();
        const answered = pool.length - pending.length;
        if (fill) fill.style.width = pool.length ? Math.round(answered / pool.length * 100) + '%' : '0%';
        if (locked) {
          txt.textContent = `🔒 Alle Antworten gesperrt (${answered}/${pool.length})`;
        } else {
          btn.disabled = !pending.length;
          btn.textContent = pending.length ? `✍️ ${pending[0].name} antworten` : '✍️ Antworten laufen…';
          txt.textContent = `✍️ Jeder muss antworten (${answered}/${pool.length}) – danach ist alles gesperrt!`;
        }
      }
    }
  }

  // Antwortphase: nächsten Spieler automatisch zur Eingabe auffordern
  if (answering) maybePromptAnswerPhase();

  // Showdown / Fold-End states
  if (netMode) {
    // Online: jeder gibt nur die eigene Antwort ein (kein Privacy-Gate nötig)
    if (engine.phase === 'SHOWDOWN_INPUT') {
      if (netMode === 'host' && allShowdownAnswered()) onlineReveal();
      else openOwnShowdownInput();
    } else if (engine.phase === 'ROUND_END' && !$('showdown-reveal').classList.contains('active')) {
      showFoldResult();
    }
  } else if (engine.phase === 'SHOWDOWN_INPUT') {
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
      ${engine.showdownInputs[p.id] !== undefined ? '<div class="seat-answered">✓ Antwort</div>' : ''}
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
  // Online: Buttons nur für den Spieler aktivieren, der am Zug ist
  if (netMode && p.id !== netMyId) {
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

// Antwort direkt bei der Frage eingeben (jederzeit während der Runde änderbar)
$('btn-enter-answer').onclick = () => {
  if (!engine || !engine.question || engine.answersLocked) return;
  inputPurpose = 'answerphase';
  if (netMode) {
    const me = engine.players.find(p => p.id === netMyId);
    if (!me || (me.status !== 'ACTIVE' && me.status !== 'ALL_IN')) return;
    if (engine.showdownInputs[netMyId] !== undefined) return; // schon eingetragen = gesperrt
    currentActivePlayerId = netMyId;
    openInputPanel();
  } else {
    const pending = engine.pendingAnswerPlayers();
    if (!pending.length) return;
    openPrivacyGate(pending[0].id);
  }
};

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
  if (netMode === 'guest') {
    net.sendToHost({ type: 'action', playerId: netMyId, action, amount });
    return;
  }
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
  if (netMode === 'host') broadcastState();
}

/* ---------- Showdown Flow ---------- */
function startShowdown() {
  if (netMode) { openOwnShowdownInput(); return; }
  inputPurpose = 'showdown';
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

  // Nur Schätzfragen: immer das Zahlenfeld
  $('input-estimate').classList.remove('hidden');
  const inp = $('input-estimate-val');
  inp.value = '';
  inp.focus();
  inp.onkeypress = (e) => { if (e.key === 'Enter') $('btn-input-confirm').click(); };

  $('btn-input-confirm').onclick = () => {
    const val = $('input-estimate-val').value.trim();
    if (val === '') return audio.error();
    submitInput(val);
  };

  $('input-panel').classList.add('active');
  audio.privacy();
}

function submitInput(answer) {
  if (netMode === 'guest') {
    net.sendToHost({ type: 'answer', playerId: netMyId, answer });
    engine.showdownInputs[netMyId] = answer;
    audio.chip();
    $('input-panel').classList.remove('active');
    renderGame();
    $('game-message').textContent = '✓ Antwort gesendet – gesperrt, warte auf die anderen…';
    return;
  }
  if (netMode === 'host') {
    engine.setShowdownInput(netMyId, answer);
    audio.chip();
    saveState();
    $('input-panel').classList.remove('active');
    maybeLockAnswers();
    broadcastState();
    if (engine.phase === PHASES.SHOWDOWN_INPUT && allShowdownAnswered()) {
      onlineReveal();
    } else {
      renderGame();
    }
    return;
  }
  engine.setShowdownInput(currentActivePlayerId, answer);
  audio.chip();
  saveState();
  $('input-panel').classList.remove('active');
  if (inputPurpose === 'answerphase') {
    // Zu Rundenbeginn: nächsten Spieler holen oder Antworten sperren
    const pending = engine.pendingAnswerPlayers();
    if (pending.length) openPrivacyGate(pending[0].id);
    else finishAnswerPhase();
    return;
  }

  const next = findFirstShowdownPlayer();
  if (next) {
    openPrivacyGate(next.id);
  } else {
    showdownActive = false;
    showReveal();
  }
}

/* ---------- Reveal ---------- */
function showReveal(alreadyRevealed = false) {
  logDebug('Showdown Enthüllung beginnt');
  const q = engine.question;
  if (!q) return;

  // Erst Auswertung berechnen (online hat der Host das schon getan)
  if (!alreadyRevealed) engine.revealAnswers();

  $('showdown-reveal').classList.add('active');
  const correct = String(q.answer) + (q.unit ? ' ' + q.unit : '');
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

  const medals = ['🥇', '🥈', '🥉'];
  scored.forEach((s, idx) => {
    const div = document.createElement('div');
    div.className = 'reveal-item' + (idx === 0 && scored.length ? ' winner-row' : '');
    const exact = s.deviation === 0;
    const rank = medals[idx] || (idx + 1) + '.';
    const devText = s.deviation === Infinity ? '– keine Antwort' : 'Abweichung ' + s.deviation;
    const winnerTag = idx === 0 && scored.length ? ' • 🏆 am nächsten dran!' : '';
    div.innerHTML = `
      <div class="reveal-player" style="color:${s.color}">${rank} ${escapeHtml(s.name)}</div>
      <div>
        <div style="font-weight:700;color:var(--text)">Tipp: ${escapeHtml(String(s.answer ?? '–'))}</div>
        <div class="reveal-deviation ${exact ? 'exact' : ''}">${devText}${winnerTag}</div>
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
  const correct = String(q.answer) + (q.unit ? ' ' + q.unit : '');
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

  if (netMode === 'guest') {
    net.sendToHost({ type: 'next-round' });
    $('game-message').textContent = 'Warte, bis der Host die nächste Runde startet…';
    return;
  }

  engine.endRound();
  saveState();

  if (engine.isGameOver()) {
    if (netMode === 'host') broadcastState({ gameOver: true });
    showGameOver();
    return;
  }

  const busted = engine.players.filter(p => p.status === 'BUSTED');
  if (busted.length > 0 && engine.config.rebuy) {
    if (netMode === 'host') {
      // Online kein confirm(): Host kauft alle Busteds automatisch neu ein
      busted.forEach(p => engine.rebuyPlayer(p.id));
      saveState();
    } else if (confirm('Einige Spieler sind raus. Rebuy erlauben?')) {
      busted.forEach(p => engine.rebuyPlayer(p.id));
      saveState();
    }
  }

  engine.nextRound();
  engine.setQuestion(pickQuestion());
  renderGame();
  if (netMode === 'host') broadcastState({ toScreen: 'game' });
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
  if (netMode === 'guest') { net.sendToHost({ type: 'new-game' }); return; }
  if (engine && engine.players.length >= 2) {
    engine.startNewGame();
    engine.setQuestion(pickQuestion());
    showScreen('game');
    renderGame();
    if (netMode === 'host') broadcastState({ toScreen: 'game' });
  }
};

$('btn-setup').onclick = () => {
  if (netMode) return leaveLobby();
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

// Kein Auto-Restore mehr: Reload/Einladungslink startet immer frisch im Setup.

/* ============================================================
   Online-Lobby (PeerJS/WebRTC) – Host führt, Gäste empfangen
   ============================================================ */
function lobbyMsg(t) { const el = $('lobby-status'); if (el) el.textContent = t || ''; }
function lobbyList() { return engine ? engine.players.map(p => ({ id: p.id, name: p.name, color: p.color, avatar: p.avatar })) : []; }

function updateLobbyUI() {
  const list = $('lobby-players');
  if (!list) return;
  const ps = netMode === 'host' ? lobbyList() : lobbyPlayers;
  list.innerHTML = '';
  ps.forEach((p, i) => {
    const chip = document.createElement('span');
    chip.className = 'lobby-player-chip' + (netMode === 'host' && i === 0 ? ' host' : '');
    chip.innerHTML = `<span class="lobby-player-avatar" style="background:${p.color}">${p.avatar}</span>${escapeHtml(p.name)}`;
    list.appendChild(chip);
  });
  const startBtn = $('btn-host-start');
  if (startBtn) {
    startBtn.classList.toggle('hidden', netMode !== 'host');
    startBtn.disabled = ps.length < 2;
    startBtn.textContent = ps.length < 2 ? 'Spiel starten (ab 2 Spieler)' : 'Spiel starten (' + ps.length + ' Spieler)';
  }
}

function setOnlineLobbyUI(on) {
  $('app').classList.toggle('online-lobby', on);
  $('lobby-entry').classList.toggle('hidden', on);
  $('lobby-room').classList.toggle('hidden', !on);
  // Gäste sehen die Einstellungen nur lesend, der Host stellt sie in der Pre-Lobby ein
  const guestView = on && netMode === 'guest';
  document.querySelectorAll('#screen-setup .setup-grid input, #screen-setup .setup-grid select').forEach(el => { el.disabled = guestView; });
  if (on) updateLobbyUI();
}

function applyConfigToUI(cfg) {
  if (!cfg) return;
  const setVal = (id, v) => { const el = $(id); if (el && v !== undefined && v !== null) el.value = String(v); };
  setVal('cfg-stack', cfg.startStack);
  if (cfg.sb !== undefined && cfg.bb !== undefined) setVal('cfg-blinds', cfg.sb + '/' + cfg.bb);
  setVal('cfg-blindlevels', cfg.blindLevels == null ? 'none' : cfg.blindLevels);
  const rb = $('cfg-rebuy');
  if (rb) rb.checked = !!cfg.rebuy;
  const catMap = {
    'Allgemeinwissen': 'cat-allgemein', 'Filme & Serien': 'cat-filme', 'PC-Games': 'cat-games',
    'Sport': 'cat-sport', 'Geografie': 'cat-geografie', 'Geschichte': 'cat-geschichte',
    'Wissenschaft': 'cat-wissenschaft', 'Musik': 'cat-musik', 'Essen & Trinken': 'cat-essen'
  };
  Object.entries(catMap).forEach(([name, id]) => {
    const el = $(id);
    if (el) el.checked = (cfg.categories || []).includes(name);
  });
  try { engine.setConfig(cfg); } catch (e) { /* ignorieren */ }
}

function genRoomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function sanitizeStateFor(playerId) {
  const st = JSON.parse(JSON.stringify(engine.getState()));
  st.answeredCount = engine.players.filter(p =>
    (p.status === 'ACTIVE' || p.status === 'ALL_IN') && engine.showdownInputs[p.id] !== undefined
  ).length;
  const revealed = st.phase === PHASES.SHOWDOWN_REVEAL || st.phase === PHASES.ROUND_END;
  if (st.question && !revealed) delete st.question.answer;
  if (!revealed) {
    const inp = st.showdownInputs || {};
    st.showdownInputs = inp[playerId] !== undefined ? { [playerId]: inp[playerId] } : {};
    st.players.forEach(p => { p.deviation = null; p.answer = null; });
  }
  return st;
}

function broadcastState(extra = {}) {
  if (netMode !== 'host') return;
  net.conns.forEach((conn) => {
    net.sendTo(conn, { type: 'state', state: sanitizeStateFor(conn.playerId), ...extra });
  });
}

function broadcastLobby() {
  if (netMode !== 'host') return;
  net.broadcast({ type: 'lobby', players: lobbyList() });
}

function allShowdownAnswered() {
  const ps = engine.players.filter(p => p.status === 'ACTIVE' || p.status === 'ALL_IN');
  return ps.length > 0 && ps.every(p => engine.showdownInputs[p.id] !== undefined);
}

function onlineReveal() {
  engine.revealAnswers();
  saveState();
  broadcastState();
  showReveal(true); // Button führt wie lokal weiter zur Auszahlung (renderPayout)
}

function maybeLockAnswers() {
  if (netMode !== 'host' || !engine || engine.answersLocked) return;
  if (engine.pendingAnswerPlayers().length === 0) engine.lockAnswers();
}

function finishAnswerPhase() {
  if (!engine) return;
  engine.lockAnswers();
  inputPurpose = 'showdown';
  saveState();
  if (netMode === 'host') broadcastState();
  renderGame();
}

function maybePromptAnswerPhase() {
  if (!engine || !engine.question || engine.answersLocked) return;
  if (!['PRE_FLOP', 'FLOP', 'TURN', 'RIVER'].includes(engine.phase)) return;
  if ($('privacy-gate').classList.contains('active') || $('input-panel').classList.contains('active') || $('showdown-reveal').classList.contains('active')) return;
  if (netMode === 'guest') {
    const me = engine.players.find(p => p.id === netMyId);
    if (me && (me.status === 'ACTIVE' || me.status === 'ALL_IN') && engine.showdownInputs[netMyId] === undefined) {
      inputPurpose = 'answerphase';
      currentActivePlayerId = netMyId;
      openInputPanel();
    }
    return;
  }
  const pending = engine.pendingAnswerPlayers();
  if (!pending.length) {
    if (netMode === 'host') { engine.lockAnswers(); broadcastState(); renderGame(); }
    return;
  }
  inputPurpose = 'answerphase';
  if (netMode === 'host') {
    if (pending[0].id === netMyId) { currentActivePlayerId = netMyId; openInputPanel(); }
    // Gast-Spieler werden über ihren eigenen Broadcast aufgefordert
  } else {
    openPrivacyGate(pending[0].id);
  }
}

function openOwnShowdownInput() {
  if (!netMode || !engine || engine.phase !== PHASES.SHOWDOWN_INPUT) return false;
  if ($('input-panel').classList.contains('active') || $('showdown-reveal').classList.contains('active')) return true;
  const me = engine.players.find(p => p.id === netMyId);
  if (!me || (me.status !== 'ACTIVE' && me.status !== 'ALL_IN')) return false;
  if (engine.showdownInputs[netMyId] !== undefined) return false;
  inputPurpose = 'showdown';
  currentActivePlayerId = netMyId;
  openInputPanel();
  return true;
}

function hostAdvanceRound() {
  if (netMode !== 'host') return;
  if (engine.phase === PHASES.PRE_FLOP) return; // schon weiter (doppelter Klick eines Gasts)
  finishRound();
}

function hostNewGame() {
  if (netMode !== 'host') return;
  engine.startNewGame();
  engine.setQuestion(pickQuestion());
  showScreen('game');
  renderGame();
  broadcastState({ toScreen: 'game' });
}

function applyRemoteState(data) {
  const st = data.state;
  if (!st) return;
  remoteAnsweredCount = st.answeredCount || 0;
  engine.loadState(st);
  if (st.question && st.question.id) usedIds.add(st.question.id);
  if (data.gameOver) { showGameOver(); return; }
  showScreen('game');
  renderGame();
  if (engine.phase === PHASES.SHOWDOWN_REVEAL) {
    showReveal(true); // Button führt wie lokal weiter zur Auszahlung (renderPayout)
  }
}

function handleNetMessage(data, conn) {
  if (!data || !data.type) return;

  if (netMode === 'host') {
    if (data.type === 'join') {
      if (engine.players.length >= 8) { net.sendTo(conn, { type: 'error', msg: 'Lobby ist voll (max. 8 Spieler).' }); return; }
      const idx = engine.players.length;
      const name = String(data.name || 'Spieler').trim().slice(0, 12) || 'Spieler';
      engine.addPlayer({ name, color: COLORS[idx % COLORS.length], avatar: AVATARS[idx % AVATARS.length] });
      const p = engine.players[engine.players.length - 1];
      conn.playerId = p.id;
      net.sendTo(conn, { type: 'welcome', playerId: p.id, players: lobbyList(), config: collectConfig() });
      broadcastLobby();
      updateLobbyUI();
      lobbyMsg(engine.players.length + ' Spieler in der Lobby.');
    } else if (data.type === 'action') {
      const res = engine.playerAction(data.playerId, data.action, data.amount || 0);
      if (!res.ok) { net.sendTo(conn, { type: 'notice', msg: res.error || 'Aktion nicht möglich' }); return; }
      saveState();
      renderGame();
      broadcastState();
    } else if (data.type === 'answer') {
      engine.setShowdownInput(data.playerId, data.answer);
      saveState();
      maybeLockAnswers();
      broadcastState();
      if (engine.phase === PHASES.SHOWDOWN_INPUT && allShowdownAnswered()) onlineReveal();
      else renderGame();
    } else if (data.type === 'next-round') {
      hostAdvanceRound();
    } else if (data.type === 'new-game') {
      hostNewGame();
    }
    return;
  }

  if (netMode === 'guest') {
    if (data.type === 'welcome') {
      netMyId = data.playerId;
      lobbyPlayers = data.players || [];
      applyConfigToUI(data.config);
      updateLobbyUI();
      lobbyMsg('Du bist dabei als ' + myLobbyName + ' – Einstellungen vom Host übernommen, warte auf Start.');
    } else if (data.type === 'config') {
      applyConfigToUI(data.config);
    } else if (data.type === 'lobby') {
      lobbyPlayers = data.players || [];
      updateLobbyUI();
    } else if (data.type === 'state') {
      applyRemoteState(data);
    } else if (data.type === 'notice') {
      audio.error();
      $('game-message').textContent = data.msg || '';
    } else if (data.type === 'error') {
      lobbyMsg(data.msg || 'Fehler');
    }
  }
}

function leaveLobby() {
  netMode = null; netMyId = null; lobbyPlayers = [];
  try { net.destroy(); } catch (e) { /* ignorieren */ }
  try { storage.clearState(); } catch (e) { /* ignorieren */ }
  try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignorieren */ }
  location.reload();
}

$('btn-create-lobby').onclick = () => {
  if (typeof Peer === 'undefined') return lobbyMsg('Online-Modul wird noch geladen – bitte kurz warten oder Seite neu laden (Internet nötig).');
  myLobbyName = ($('lobby-name').value.trim().slice(0, 12)) || 'Host';
  const code = genRoomCode();
  netMode = 'host';
  engine = new QuizPokerEngine();
  engine.addPlayer({ name: myLobbyName, color: COLORS[0], avatar: AVATARS[0] });
  netMyId = engine.players[0].id;
  $('lobby-code-display').textContent = code;
  const link = location.origin && location.origin !== 'null'
    ? location.origin + location.pathname + '?room=' + code
    : location.href.split('?')[0] + '?room=' + code;
  $('lobby-link').value = link;
  try { history.replaceState(null, '', '?room=' + code); } catch (e) { /* ignorieren */ }
  setOnlineLobbyUI(true);
  lobbyMsg('Verbinde mit dem Lobby-Server…');
  requestWakeLock();
  net.initHost(code,
    () => lobbyMsg('Lobby offen – schicke den Einladungslink an deine Freunde.'),
    () => lobbyMsg('Lobby konnte nicht erstellt werden (Internet nötig?).'));
};

$('btn-join-lobby').onclick = () => {
  if (typeof Peer === 'undefined') return lobbyMsg('Online-Modul wird noch geladen – bitte kurz warten oder Seite neu laden (Internet nötig).');
  const code = (($('lobby-code').value.trim()) || (new URLSearchParams(location.search).get('room') || '')).toUpperCase();
  if (!code) return lobbyMsg('Bitte einen Lobby-Code eingeben oder Einladungslink öffnen.');
  myLobbyName = ($('lobby-name').value.trim().slice(0, 12)) || 'Spieler';
  netMode = 'guest';
  $('lobby-code-display').textContent = code;
  setOnlineLobbyUI(true);
  lobbyMsg('Verbinde mit Lobby ' + code + '…');
  requestWakeLock();
  net.connectToHost(code,
    () => { net.sendToHost({ type: 'join', name: myLobbyName }); lobbyMsg('Verbunden – warte auf den Host…'); },
    () => lobbyMsg('Lobby nicht gefunden. Code prüfen oder Host um einen neuen Link bitten.'));
};

$('btn-copy-link').onclick = async () => {
  const v = $('lobby-link').value;
  if (!v) return;
  try { await navigator.clipboard.writeText(v); }
  catch (e) { $('lobby-link').select(); document.execCommand('copy'); }
  lobbyMsg('Link kopiert ✓ – jetzt an Freunde schicken.');
};

$('btn-leave-lobby').onclick = leaveLobby;

$('btn-host-start').onclick = async () => {
  if (netMode !== 'host') return;
  if (!engine || engine.players.length < 2) return alert('Mindestens 2 Spieler warten – erst Gäste einladen.');
  enterFullscreen();
  if (!questions.length) {
    try { const res = await fetch('data/questions.json'); questions = await res.json(); } catch (e) { /* unten abgefangen */ }
  }
  if (!questions.length) return alert('Fragen konnten nicht geladen werden. Bitte Verbindung prüfen.');
  const cfg = collectConfig();
  if (cfg.categories.length === 0) return alert('Wähle mindestens eine Kategorie.');
  settings = storage.loadSettings();
  audio.mute(settings.muted);
  $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';
  engine.setConfig(cfg);
  engine.phase = PHASES.PRE_FLOP;
  engine.message = 'Vor dem Flop';
  engine.startNewGame();
  engine.setQuestion(pickQuestion());
  showScreen('game');
  renderGame();
  broadcastState({ toScreen: 'game' });
};

// Host: Änderungen in der Pre-Lobby sofort an alle Gäste senden
document.querySelectorAll('#screen-setup .setup-grid select, #screen-setup .setup-grid input').forEach(el => {
  el.addEventListener('change', () => {
    if (netMode === 'host') net.broadcast({ type: 'config', config: collectConfig() });
  });
});

// Nachrichten + Verbindungs-Events verdrahten
net.onMessage = (data, conn) => handleNetMessage(data, conn);
net.onDisconnect = (conn) => {
  if (netMode === 'host') {
    const pid = conn.playerId;
    if (engine && engine.phase === PHASES.IDLE && pid) {
      const i = engine.players.findIndex(p => p.id === pid);
      if (i >= 0) { engine.removePlayer(i); broadcastLobby(); updateLobbyUI(); }
    }
    lobbyMsg('Ein Spieler hat die Verbindung verloren.');
  } else if (netMode === 'guest') {
    lobbyMsg('Verbindung zum Host getrennt.');
  }
};

/* ---------- Init ---------- */
window.addEventListener('DOMContentLoaded', async () => {
  // Einladungslink ?room=CODE vorbefüllen
  const roomParam = new URLSearchParams(location.search).get('room');
  if (roomParam) {
    const codeEl = $('lobby-code');
    if (codeEl) codeEl.value = roomParam.toUpperCase();
    lobbyMsg('Lobby-Code übernommen – Namen eingeben und auf „Beitreten" tippen.');
  }

  // Immer frisch starten (kein Laden der vorherigen Runde bei Reload/Link)
  storage.clearState();
  usedIds = storage.loadUsedIds();
  settings = storage.loadSettings();
  audio.mute(settings.muted);
  $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';

  // Engine synchron initialisieren (Buttons sind schon klickbar,
  // bevor der Fragen-Fetch fertig ist – sonst "engine is null" beim Start)
  engine = new QuizPokerEngine();
  for (let i = 0; i < 4; i++) {
    engine.addPlayer({
      name: 'Spieler ' + (i + 1),
      color: COLORS[i],
      avatar: AVATARS[i]
    });
  }
  logDebug('Frisch gestartet', 'Spieleranzahl:', engine.players.length, 'Phase:', engine.phase);
  showScreen('setup');
  renderSetup();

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