/* © 2026 QuizPoker Party – Alle Rechte vorbehalten.
   Nachbau, Kopieren und Weiterverbreitung sind untersagt. */
(function () {
  var toastEl = null, toastTimer = null;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'copy-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
  }
  var NOTICE = '© QuizPoker Party – Kopieren deaktiviert. Alle Rechte vorbehalten.';

  document.addEventListener('contextmenu', function (e) {
    if (e.target.closest('input, textarea')) return;
    e.preventDefault();
    toast(NOTICE);
  });

  document.addEventListener('keydown', function (e) {
    var k = (e.key || '').toLowerCase();
    var mod = e.ctrlKey || e.metaKey;
    var blocked =
      e.key === 'F12' ||
      (mod && e.shiftKey && (k === 'i' || k === 'j' || k === 'c')) ||
      (mod && k === 'u') ||
      (mod && k === 's');
    if (blocked) {
      e.preventDefault();
      toast('© QuizPoker Party – Entwicklerwerkzeuge deaktiviert.');
    }
  });

  ['copy', 'cut'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (e.target.closest('input, textarea')) return;
      e.preventDefault();
      toast(NOTICE);
    });
  });

  document.addEventListener('dragstart', function (e) {
    if (e.target.tagName === 'IMG') e.preventDefault();
  });
})();
