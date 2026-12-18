/* ============================================================
   QuizPoker Storage – localStorage Manager
   ============================================================ */

const STORAGE_KEY = 'quizpoker_state';
const USED_IDS_KEY = 'quizpoker_used_ids';
const SETTINGS_KEY = 'quizpoker_settings';

const storage = {
  saveState(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) { /* quota or private mode */ }
  },
  loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  },
  clearState() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
  },
  saveUsedIds(ids) {
    try { localStorage.setItem(USED_IDS_KEY, JSON.stringify(Array.from(ids))); } catch (e) {}
  },
  loadUsedIds() {
    try {
      const raw = localStorage.getItem(USED_IDS_KEY);
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch (e) { return new Set(); }
  },
  clearUsedIds() {
    try { localStorage.removeItem(USED_IDS_KEY); } catch (e) {}
  },
  saveSettings(s) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) {}
  },
  loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? JSON.parse(raw) : { muted: false, wakeLock: true };
    } catch (e) { return { muted: false, wakeLock: true }; }
  }
};

if (typeof window !== 'undefined') window.quizStorage = storage;