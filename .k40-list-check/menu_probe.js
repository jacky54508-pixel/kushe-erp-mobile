/* K40 isolated acceptance diagnostics. Observation only; no application writes.
 * Installed before product listeners by Playwright context.add_init_script().
 */
(function () {
  'use strict';
  const limit = 240;
  const attributes = ['style', 'hidden', 'open', 'popover', 'class', 'aria-expanded'];
  let running = false;
  let finished = true;
  let reason = 'not-started';
  let logs = [];
  let dropped = 0;
  let sequence = 0;
  let generation = 0;
  let startedAt = null;
  let endedAt = null;
  let finalState = null;
  let menu = null;
  let summary = null;
  let panel = null;
  let ancestors = [];
  let observer = null;
  let deadline = null;
  let enterDeadline = null;

  function describe(node) {
    if (!node) return null;
    if (node === window) return { kind: 'window' };
    if (node === document) return { kind: 'document' };
    if (node === window.visualViewport) return { kind: 'visualViewport' };
    if (!(node instanceof Element)) return { kind: node.nodeName || 'other' };
    const result = {
      tag: node.tagName.toLowerCase(),
      id: node.id || '',
      classes: (node.getAttribute('class') || '').slice(0, 180)
    };
    if (node.matches('summary, button')) {
      result.text = (node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    }
    return result;
  }

  function rect(node) {
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom,
      width: box.width, height: box.height };
  }

  function position(node) {
    if (!node) return null;
    return { node: describe(node), connected: node.isConnected,
      left: node.scrollLeft, top: node.scrollTop,
      scrollWidth: node.scrollWidth, scrollHeight: node.scrollHeight,
      clientWidth: node.clientWidth, clientHeight: node.clientHeight };
  }

  function snapshot() {
    const viewport = window.visualViewport;
    const bar = document.querySelector('.erp-global-hscroll');
    let popoverOpen = false;
    try { popoverOpen = !!panel && panel.matches(':popover-open'); } catch (_) {}
    return {
      menu: describe(menu), connected: !!menu && menu.isConnected,
      open: !!menu && menu.open,
      popover: panel ? panel.getAttribute('popover') : null,
      popoverOpen,
      expanded: summary ? summary.getAttribute('aria-expanded') : null,
      activeElement: describe(document.activeElement),
      summaryRect: rect(summary), panelRect: rect(panel),
      ancestorScroll: ancestors.map(position),
      window: { x: window.scrollX, y: window.scrollY,
        width: window.innerWidth, height: window.innerHeight },
      visualViewport: viewport ? {
        offsetLeft: viewport.offsetLeft, offsetTop: viewport.offsetTop,
        pageLeft: viewport.pageLeft, pageTop: viewport.pageTop,
        width: viewport.width, height: viewport.height, scale: viewport.scale
      } : null,
      globalHorizontalScrollbar: bar ? { ...position(bar), rect: rect(bar) } : null
    };
  }

  function record(type, detail) {
    if (!running) return;
    if (logs.length >= limit) { dropped += 1; return; }
    logs.push({ at: performance.now(), type, ...detail, state: snapshot() });
  }

  function clearObservation() {
    if (observer) observer.disconnect();
    observer = null;
    window.clearTimeout(deadline);
    window.clearTimeout(enterDeadline);
    deadline = null;
    enterDeadline = null;
  }

  function finish(why) {
    if (!running) return;
    record('finish', { reason: why });
    finalState = snapshot();
    running = false;
    finished = true;
    reason = why;
    endedAt = performance.now();
    clearObservation();
  }

  function observeEvent(event) {
    if (!running) return;
    const currentGeneration = generation;
    const detail = { sequence: ++sequence, event: event.type,
      target: describe(event.target), isTrusted: event.isTrusted,
      targetScroll: event.target instanceof Element ? position(event.target) : null,
      relatedTarget: describe(event.relatedTarget),
      key: typeof event.key === 'string' ? event.key : null,
      oldState: typeof event.oldState === 'string' ? event.oldState : null,
      newState: typeof event.newState === 'string' ? event.newState : null,
      eventTimeStamp: event.timeStamp, eventPhase: event.eventPhase,
      defaultPrevented: event.defaultPrevented };
    record('event-before', detail);
    // This is a microtask checkpoint, not a promise that target handlers ran.
    queueMicrotask(() => {
      if (!running || currentGeneration !== generation) return;
      record('event-microtask-after', { ...detail,
        defaultPrevented: event.defaultPrevented, eventPhase: event.eventPhase });
    });
    if (event.type === 'keydown' && event.key === 'Enter' && enterDeadline === null) {
      enterDeadline = window.setTimeout(() => finish('100ms-after-enter'), 100);
    }
  }

  for (const type of ['scroll', 'focusin', 'focusout', 'toggle', 'beforetoggle',
    'click', 'keydown', 'keyup']) {
    document.addEventListener(type, observeEvent, { capture: true, passive: true });
  }
  window.addEventListener('resize', observeEvent, { capture: true, passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', observeEvent, { passive: true });
    window.visualViewport.addEventListener('scroll', observeEvent, { passive: true });
  }

  window.__k40MenuProbe = {
    start(element) {
      clearObservation();
      generation += 1;
      menu = element;
      summary = menu && menu.querySelector(':scope > summary');
      panel = menu && menu.querySelector(':scope > .k40-row-menu-panel');
      if (!(menu instanceof Element) || !summary || !panel) {
        throw new Error('K40 probe requires an existing menu, summary and panel');
      }
      ancestors = [];
      for (let node = summary.parentElement; node; node = node.parentElement) ancestors.push(node);
      logs = [];
      dropped = 0;
      sequence = 0;
      startedAt = performance.now();
      endedAt = null;
      finalState = null;
      finished = false;
      reason = null;
      running = true;
      observer = new MutationObserver((changes) => {
        record('attributes', { changes: changes.map(change => ({
          target: describe(change.target), attribute: change.attributeName,
          oldValue: change.oldValue,
          value: change.target.getAttribute(change.attributeName)
        })) });
      });
      for (const node of new Set([menu, summary, panel, ...ancestors])) {
        observer.observe(node, { attributes: true, attributeOldValue: true,
          attributeFilter: attributes });
      }
      record('start', {});
      deadline = window.setTimeout(() => finish('5s-timeout'), 5000);
      return { startedAt, limit };
    },
    mark(label) { record('mark', { label: String(label).slice(0, 160) }); },
    read() {
      return { finished, running, reason, startedAt, endedAt,
        limit, droppedEvents: dropped, logs, finalState };
    },
    stop() { finish('explicit-stop'); }
  };
})();
