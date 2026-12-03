(function () {
  'use strict';
  const bindings = new WeakMap();

  // Search state is presentation-only. The caller owns its existing filters
  // and result renderer; this helper never reads or writes business storage.
  function bind(input, commit, refresh, options = {}) {
    if (!input) return;
    bindings.get(input)?.dispose();
    const resolve = options.resolve || (() => input.id ? document.getElementById(input.id) : input);
    const active = options.active || (() => true);
    const delay = Number.isFinite(options.delay) ? Math.max(0, options.delay) : 160;
    let timer = 0, generation = 0, composing = false, disposed = false;
    const current = () => !disposed && active() && input.isConnected && resolve() === input;
    const cancel = () => { window.clearTimeout(timer); timer = 0; generation += 1; };
    const run = () => {
      cancel();
      const ticket = generation;
      timer = window.setTimeout(() => {
        timer = 0;
        if (ticket !== generation || composing || !current()) return;
        const focused = document.activeElement === input;
        const selection = {start: input.selectionStart, end: input.selectionEnd,
          direction: input.selectionDirection, scrollLeft: input.scrollLeft};
        let changedFocus = false;
        const movedFocus = event => {
          if (event.target !== input && event.target !== document.body) changedFocus = true;
        };
        const movedPointer = event => { if (event.target !== input) changedFocus = true; };
        const movedKeyboard = event => { if (event.key === 'Tab') changedFocus = true; };
        if (focused) {
          document.addEventListener('focusin', movedFocus, true);
          document.addEventListener('pointerdown', movedPointer, true);
          document.addEventListener('keydown', movedKeyboard, true);
        }
        const cleanup = () => {
          document.removeEventListener('focusin', movedFocus, true);
          document.removeEventListener('pointerdown', movedPointer, true);
          document.removeEventListener('keydown', movedKeyboard, true);
        };
        const restore = () => {
          cleanup();
          if (!focused || changedFocus || disposed || ticket !== generation || !active()) return;
          const next = resolve(), now = document.activeElement;
          if (!next?.isConnected || next.closest('[hidden],[inert]') || !next.getClientRects().length) return;
          if (now !== input && now !== next && now !== document.body && now !== document.documentElement) return;
          next.focus({preventScroll: true});
          if (Number.isInteger(selection.start) && Number.isInteger(selection.end)) {
            next.setSelectionRange(Math.min(selection.start, next.value.length),
              Math.min(selection.end, next.value.length), selection.direction || 'none');
          }
          next.scrollLeft = selection.scrollLeft;
        };
        try {
          const result = refresh();
          if (result && typeof result.then === 'function') result.then(restore, error => { cleanup(); throw error; });
          else restore();
        } catch (error) { cleanup(); throw error; }
      }, delay);
    };
    const start = () => { if (!current()) return; composing = true; cancel(); };
    const change = event => {
      if (!current()) return;
      if (composing || event.isComposing) { composing = true; cancel(); return; }
      commit(input.value); run();
    };
    const end = () => {
      if (!current()) return;
      composing = false; commit(input.value); run();
    };
    input.addEventListener('compositionstart', start);
    input.addEventListener('input', change);
    input.addEventListener('compositionend', end);
    const dispose = () => {
      cancel(); disposed = true;
      input.removeEventListener('compositionstart', start);
      input.removeEventListener('input', change);
      input.removeEventListener('compositionend', end);
      bindings.delete(input);
    };
    bindings.set(input, {cancel, dispose});
    return {cancel, dispose};
  }

  function cancelWithin(root) {
    if (!root) return;
    bindings.get(root)?.cancel();
    root.querySelectorAll('input').forEach(input => bindings.get(input)?.cancel());
  }

  window.KusheSearchInput = Object.freeze({bind, cancelWithin,
    isBound: input => bindings.has(input)});
})();
