/* K40 list action menus. Presentation only: no Store, storage or network access.
 * Existing buttons stay in their original DOM ancestry and retain their handlers.
 */
(function () {
  'use strict';
  const selector = '#appShell details[data-k40-row-menu]';
  let active = null;
  let observer = null;

  function clearPosition(panel) {
    ['left', 'top', 'max-width', 'max-height', 'visibility'].forEach((name) => panel.style.removeProperty(name));
    panel.removeAttribute('data-k40-floating');
  }

  function rememberScrollPosition(entry) {
    const ancestors = [];
    for (let node = entry.summary.parentElement; node; node = node.parentElement) {
      ancestors.push({ node, left: node.scrollLeft, top: node.scrollTop });
    }
    const viewport = window.visualViewport;
    const trigger = entry.summary.getBoundingClientRect();
    entry.scrollPosition = {
      ancestors, windowX: window.scrollX, windowY: window.scrollY,
      viewportX: viewport ? viewport.offsetLeft : 0,
      viewportY: viewport ? viewport.offsetTop : 0,
      triggerX: trigger.left, triggerY: trigger.top
    };
  }

  function anchorHasMoved(entry) {
    const initial = entry.scrollPosition;
    if (!initial) return false;
    const viewport = window.visualViewport;
    const trigger = entry.summary.getBoundingClientRect();
    return window.scrollX !== initial.windowX || window.scrollY !== initial.windowY ||
      (viewport ? viewport.offsetLeft : 0) !== initial.viewportX ||
      (viewport ? viewport.offsetTop : 0) !== initial.viewportY ||
      trigger.left !== initial.triggerX || trigger.top !== initial.triggerY ||
      initial.ancestors.some(({ node, left, top }) => node.scrollLeft !== left || node.scrollTop !== top);
  }

  function closeAfterScroll(event) {
    if (!active || (event.target instanceof Node && active.panel.contains(event.target))) return;
    /* Scrolling into view can dispatch its scroll event after this menu opens.
     * Only movement after opening invalidates its position; mirrored scrollbar
     * notifications and delayed events with unchanged coordinates do not. */
    if (anchorHasMoved(active)) closeMenu(false);
  }

  function closeMenu(restoreFocus) {
    const entry = active;
    if (!entry) return;
    active = null;
    if (observer) observer.disconnect();
    if (typeof entry.panel.hidePopover === 'function' && entry.panel.hasAttribute('popover')) {
      try { entry.panel.hidePopover(); } catch (_) { /* A detached panel is already closed. */ }
    }
    entry.panel.removeAttribute('popover');
    entry.menu.open = false;
    entry.summary.setAttribute('aria-expanded', 'false');
    clearPosition(entry.panel);
    if (entry.fallbackCell) entry.fallbackCell.removeAttribute('data-k40-menu-cell');
    if (restoreFocus && entry.summary.isConnected) entry.summary.focus({ preventScroll: true });
  }

  function positionMenu(entry) {
    if (!entry.menu.isConnected || !entry.menu.open) { closeMenu(false); return; }
    const trigger = entry.summary.getBoundingClientRect();
    if (!trigger.width || !trigger.height) { closeMenu(false); return; }
    const viewport = window.visualViewport;
    const leftEdge = viewport ? viewport.offsetLeft : 0;
    const topEdge = viewport ? viewport.offsetTop : 0;
    const viewportWidth = viewport ? viewport.width : document.documentElement.clientWidth;
    const viewportHeight = viewport ? viewport.height : document.documentElement.clientHeight;
    const margin = 8;
    const gap = 6;
    const panel = entry.panel;
    panel.style.maxWidth = Math.max(0, viewportWidth - margin * 2) + 'px';
    panel.style.maxHeight = Math.max(24, viewportHeight - margin * 2) + 'px';
    const naturalHeight = panel.getBoundingClientRect().height;
    const below = Math.max(0, topEdge + viewportHeight - margin - trigger.bottom - gap);
    const above = Math.max(0, trigger.top - topEdge - margin - gap);
    const openBelow = below >= naturalHeight || below >= above;
    panel.style.maxHeight = Math.max(24, openBelow ? below : above) + 'px';
    const bounds = panel.getBoundingClientRect();
    const x = Math.max(leftEdge + margin, Math.min(trigger.right - bounds.width, leftEdge + viewportWidth - margin - bounds.width));
    const wantedTop = openBelow ? trigger.bottom + gap : trigger.top - gap - bounds.height;
    const y = Math.max(topEdge + margin, Math.min(wantedTop, topEdge + viewportHeight - margin - bounds.height));
    panel.style.left = Math.round(x) + 'px';
    panel.style.top = Math.round(y) + 'px';
    panel.style.removeProperty('visibility');
  }

  function openMenu(menu) {
    if (active && active.menu === menu) { positionMenu(active); return; }
    closeMenu(false);
    const summary = menu.querySelector(':scope > summary');
    const panel = menu.querySelector(':scope > .k40-row-menu-panel');
    if (!summary || !panel || !panel.querySelector('button, a[href]')) return;
    menu.open = true;
    summary.setAttribute('aria-expanded', 'true');
    panel.setAttribute('data-k40-floating', '');
    panel.style.visibility = 'hidden';
    active = { menu, summary, panel };
    /* The top layer escapes table/sticky overflow without moving action buttons.
     * Fixed positioning is retained for browsers without the Popover API.
     */
    if (typeof panel.showPopover === 'function') {
      panel.setAttribute('popover', 'manual');
      try { panel.showPopover(); } catch (_) { panel.removeAttribute('popover'); }
    }
    if (!panel.hasAttribute('popover')) {
      const cell = menu.closest('td');
      if (cell && window.getComputedStyle(cell).position === 'sticky') {
        active.fallbackCell = cell;
        cell.setAttribute('data-k40-menu-cell', '');
      }
    }
    positionMenu(active);
    if (!active) return;
    rememberScrollPosition(active);
    if (!observer) observer = new MutationObserver(() => {
      if (active && (!active.menu.isConnected || !active.summary.getClientRects().length)) closeMenu(false);
    });
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'class', 'style', 'aria-hidden']
    });
  }

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const summary = target.closest('summary');
    const menu = summary && summary.parentElement;
    if (menu && menu.matches(selector)) {
      event.preventDefault();
      event.stopPropagation();
      if (active && active.menu === menu) closeMenu(false);
      else openMenu(menu);
      return;
    }
    if (!active) return;
    const entry = active;
    if (!entry.menu.contains(target)) { closeMenu(false); return; }
    const action = target.closest('button, a[href]');
    if (action && entry.panel.contains(action)) {
      /* Let the original click handler open its dialog or confirmation first. */
      window.setTimeout(() => { if (active === entry) closeMenu(false); }, 0);
    }
  }, true);

  document.addEventListener('toggle', (event) => {
    const menu = event.target;
    if (!(menu instanceof Element) || !menu.matches(selector)) return;
    if (menu.open) openMenu(menu);
    else if (active && active.menu === menu) closeMenu(false);
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !active) return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
  }, true);
  document.addEventListener('focusin', (event) => {
    if (active && !active.menu.contains(event.target)) closeMenu(false);
  });
  document.addEventListener('scroll', closeAfterScroll, true);
  window.addEventListener('resize', () => closeMenu(false));
  window.addEventListener('hashchange', () => closeMenu(false));
  window.addEventListener('pagehide', () => closeMenu(false));
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => closeMenu(false));
    window.visualViewport.addEventListener('scroll', closeAfterScroll);
  }
})();
