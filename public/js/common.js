const APP_VERSION = 'v1.13';

const systemDarkMQ = window.matchMedia('(prefers-color-scheme: dark)');

const THEME_BG_COLORS = {
  light: { standard: '#f4f4f6', high: '#ffffff', soft: '#ecebe7' },
  dark: { standard: '#09090b', high: '#000000', soft: '#18181b' }
};

function resolveEffectiveTheme() {
  const pref = localStorage.getItem('themePref') || 'auto';
  if (pref === 'light' || pref === 'dark') return pref;
  return systemDarkMQ.matches ? 'dark' : 'light';
}

function getThemePref() {
  return localStorage.getItem('themePref') || 'auto';
}

function getContrastPref() {
  const c = localStorage.getItem('contrastPref') || 'standard';
  return ['standard', 'high', 'soft'].includes(c) ? c : 'standard';
}

function getDisableAnimations() {
  return localStorage.getItem('disableAnimations') === '1';
}

function isAnimationsDisabled() {
  return getDisableAnimations() || matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function syncSystemBars(effTheme, contrast, overrideBg) {
  const theme = effTheme === 'dark' ? 'dark' : 'light';
  const c = ['standard', 'high', 'soft'].includes(contrast) ? contrast : 'standard';
  const bg = overrideBg || (THEME_BG_COLORS[theme] && THEME_BG_COLORS[theme][c]) || '#09090b';

  document.documentElement.style.backgroundColor = bg;
  if (document.body) document.body.style.backgroundColor = bg;

  const ensureMeta = (name, val) => {
    if (!document.head) return;
    let m = document.head.querySelector(`meta[name="${name}"]`);
    if (!m) {
      m = document.createElement('meta');
      m.setAttribute('name', name);
      document.head.appendChild(m);
    }
    if (m.getAttribute('content') !== val) m.setAttribute('content', val);
  };

  ensureMeta('theme-color', bg);
  ensureMeta('color-scheme', theme);
  ensureMeta('apple-mobile-web-app-capable', 'yes');
  ensureMeta('apple-mobile-web-app-status-bar-style', theme === 'dark' ? 'black-translucent' : 'default');

  try {
    const ab = window.AndroidBridge;
    if (ab) {
      const isDark = theme === 'dark';
      if (typeof ab.setSystemBarsColor === 'function') ab.setSystemBarsColor(bg, isDark);
      else if (typeof ab.setThemeColor === 'function') ab.setThemeColor(bg, isDark);
      else if (typeof ab.setStatusBarColor === 'function') ab.setStatusBarColor(bg, isDark);
    }
  } catch {}
}


function getMaterialYouPref() {
  return localStorage.getItem("materialYouPref") === "1";
}

function syncMaterialYouIcon(val) {
  try {
    if (window.AndroidBridge && typeof window.AndroidBridge.setMaterialYouEnabled === "function") {
      window.AndroidBridge.setMaterialYouEnabled(Boolean(val));
    }
  } catch {}
}

function setMaterialYouPref(enabled) {
  const val = Boolean(enabled);
  localStorage.setItem("materialYouPref", val ? "1" : "0");
  applyTheme();
  syncMaterialYouIcon(val);
  syncPreferencesToServer({ materialYouPref: val });
}

function applyMaterialYouColors() {
  if (!getMaterialYouPref()) {
    document.documentElement.removeAttribute("data-material-you");
    document.documentElement.style.removeProperty("--accent");
    document.documentElement.style.removeProperty("--accent-hover");
    document.documentElement.style.removeProperty("--bg");
    document.documentElement.style.removeProperty("--surface");
    document.documentElement.style.removeProperty("--surface-2");
    document.documentElement.style.removeProperty("--border");
    return null;
  }
  if (window.AndroidBridge && typeof window.AndroidBridge.getMaterialYouColors === "function") {
    try {
      const isDark = resolveEffectiveTheme() === "dark";
      const raw = window.AndroidBridge.getMaterialYouColors(isDark);
      const c = JSON.parse(raw);
      if (c && c.accent && c.bg) {
        document.documentElement.setAttribute("data-material-you", "1");
        document.documentElement.style.setProperty("--accent", c.accent);
        document.documentElement.style.setProperty("--accent-hover", c.accentHover || c.accent);
        document.documentElement.style.setProperty("--bg", c.bg);
        document.documentElement.style.setProperty("--surface", c.surface);
        document.documentElement.style.setProperty("--surface-2", c.surface2);
        document.documentElement.style.setProperty("--border", c.border);
        return c.bg;
      }
    } catch {}
  }
  return null;
}

function applyTheme() {
  const effTheme = resolveEffectiveTheme();
  const contrast = getContrastPref();
  document.documentElement.setAttribute('data-theme', effTheme);
  document.documentElement.setAttribute('data-contrast', contrast);
  document.documentElement.setAttribute('data-no-anim', getDisableAnimations() ? '1' : '0');
  const myBg = applyMaterialYouColors();
  syncSystemBars(effTheme, contrast, myBg);
}

function syncPreferencesToServer(partial) {
  if (!localStorage.getItem('authToken')) return;
  window.__localPrefChanged = true;
  fetch('/api/auth/preferences', {
    method: 'PUT',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(partial)
  }).catch(() => {});
}

function setThemePref(pref) {
  const valid = ['auto', 'light', 'dark'].includes(pref) ? pref : 'auto';
  localStorage.setItem('themePref', valid);
  applyTheme();
  syncPreferencesToServer({ themePref: valid });
}

function setContrastPref(pref) {
  const valid = ['standard', 'high', 'soft'].includes(pref) ? pref : 'standard';
  localStorage.setItem('contrastPref', valid);
  applyTheme();
  updateFooterContrastLabel();
  syncPreferencesToServer({ contrastPref: valid });
}

function setDisableAnimations(disabled) {
  const val = Boolean(disabled);
  localStorage.setItem('disableAnimations', val ? '1' : '0');
  applyTheme();
  syncPreferencesToServer({ disableAnimations: val });
}

function updateFooterContrastLabel() {
  const lbl = document.getElementById('footerContrastLabel');
  if (!lbl) return;
  const map = { standard: 'Standard', high: 'High', soft: 'Soft' };
  lbl.textContent = map[getContrastPref()] || 'Standard';
}

applyTheme();
document.addEventListener('DOMContentLoaded', () => {
  syncSystemBars(resolveEffectiveTheme(), getContrastPref(), applyMaterialYouColors());
  syncMaterialYouIcon(getMaterialYouPref());
});
if ((navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) || (navigator.deviceMemory && navigator.deviceMemory <= 4)) {
  document.documentElement.classList.add('low-end');
}
systemDarkMQ.addEventListener('change', () => {
  if (getThemePref() === 'auto') applyTheme();
});

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getDynamicFontSize(text, mode = 'card') {
  const len = String(text || '').trim().length;
  if (mode === 'card') {
    if (len <= 14) return '1.08rem';
    if (len <= 28) return '0.96rem';
    if (len <= 48) return '0.86rem';
    return '0.78rem';
  }
  if (mode === 'question') {
    if (len <= 36) return 'clamp(1.45rem, 3.8vw, 2.35rem)';
    if (len <= 80) return 'clamp(1.2rem, 2.9vw, 1.8rem)';
    if (len <= 140) return 'clamp(1.02rem, 2.3vw, 1.4rem)';
    return 'clamp(0.92rem, 1.9vw, 1.15rem)';
  }
  if (mode === 'choice') {
    if (len <= 22) return '1.05rem';
    if (len <= 50) return '0.94rem';
    if (len <= 90) return '0.84rem';
    return '0.76rem';
  }
  if (mode === 'input') {
    if (len <= 40) return '0.96rem';
    if (len <= 90) return '0.88rem';
    return '0.8rem';
  }
  return '1rem';
}

function attachDynamicInputSizing(inputEl) {
  if (!inputEl) return;
  const update = () => { inputEl.style.fontSize = getDynamicFontSize(inputEl.value, 'input'); };
  inputEl.addEventListener('input', update);
  update();
}

function showToast(msg, isError = false) {
  let el = document.getElementById('appToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'appToast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.toggle('is-error', Boolean(isError));
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), isError ? 3600 : 2200);
}

const EYE_OPEN_SVG = `<svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF_SVG = `<svg viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

function initPasswordToggles(root = document) {
  root.querySelectorAll('input[type="password"]').forEach(inp => {
    if (inp.dataset.pwEnhanced === '1') return;
    inp.dataset.pwEnhanced = '1';
    const wrap = document.createElement('div');
    wrap.className = 'pw-wrap';
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-eye-btn';
    btn.setAttribute('aria-label', 'Show password');
    btn.title = 'Show password';
    btn.innerHTML = EYE_OPEN_SVG;
    wrap.appendChild(btn);

    btn.addEventListener('click', () => {
      const showing = inp.type === 'text';
      inp.type = showing ? 'password' : 'text';
      btn.innerHTML = showing ? EYE_OPEN_SVG : EYE_OFF_SVG;
      btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      btn.title = showing ? 'Show password' : 'Hide password';
    });
  });
}

document.addEventListener('DOMContentLoaded', () => initPasswordToggles());
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-backdrop.open').forEach(m => m.classList.remove('open'));
    document.querySelectorAll('.card-dropdown.open, .custom-select-menu.open, .notif-dropdown.open').forEach(d => d.classList.remove('open'));
    document.querySelectorAll('.custom-select.open').forEach(s => s.classList.remove('open'));
  }
});

function authHeaders(extra = {}) {
  const token = localStorage.getItem('authToken');
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

function applySyncedPreferences(prefs) {
  if (!prefs || typeof prefs !== 'object' || window.__localPrefChanged) return;
  let themeChanged = false;
  if (prefs.themePref && ['auto', 'light', 'dark'].includes(prefs.themePref)) {
    localStorage.setItem('themePref', prefs.themePref);
    themeChanged = true;
  }
  if (prefs.contrastPref && ['standard', 'high', 'soft'].includes(prefs.contrastPref)) {
    localStorage.setItem('contrastPref', prefs.contrastPref);
    themeChanged = true;
  }
  if (prefs.materialYouPref !== undefined) {
    localStorage.setItem('materialYouPref', prefs.materialYouPref ? '1' : '0');
    themeChanged = true;
  }
  if (prefs.disableAnimations !== undefined) {
    localStorage.setItem('disableAnimations', prefs.disableAnimations ? '1' : '0');
    themeChanged = true;
  }
  if (themeChanged) {
    applyTheme();
    updateFooterContrastLabel();
  }
  if (prefs.uiScale !== undefined) {
    const s = parseFloat(prefs.uiScale);
    if (!Number.isNaN(s) && s >= 0.7 && s <= 1.5) {
      localStorage.setItem('uiScale', s);
      applyDisplayScale(s, false);
    }
  }
  if (prefs.hideMascot !== undefined) { localStorage.setItem('hideMascot', prefs.hideMascot ? '1' : '0'); if (window.__mascot && window.__mascot.refreshVisibility) window.__mascot.refreshVisibility(); }
  if (prefs.disableNoorAi !== undefined) {
    localStorage.setItem('disableNoorAi', prefs.disableNoorAi ? '1' : '0');
    if (window.__noorAi) window.__noorAi.refreshVisibility();
  }
  if (prefs.inAppNotifsOff !== undefined) localStorage.setItem('inAppNotifsOff', prefs.inAppNotifsOff ? '1' : '0');
  if (prefs.webPushNotifsOff !== undefined) localStorage.setItem('webPushNotifsOff', prefs.webPushNotifsOff ? '1' : '0');
  if (prefs.viewMode && ['grid', 'menu'].includes(prefs.viewMode)) {
    localStorage.setItem('viewMode', prefs.viewMode);
  }
}

async function fetchAuthState() {
  try {
    const sid = localStorage.getItem('studentId') || '';
    const res = await fetch(`/api/auth/me?studentId=${encodeURIComponent(sid)}`, { headers: authHeaders() });
    const data = await res.json();
    if (data && data.user) {
      if (data.user.role === 'student' && data.user.primaryStudentId) {
        localStorage.setItem('studentId', data.user.primaryStudentId);
        localStorage.setItem('studentName', data.user.name || '');
        localStorage.setItem('studentAuthMode', 'account');
      }
      if (data.user.preferences) applySyncedPreferences(data.user.preferences);
    }
    return data;
  } catch {
    return { user: null };
  }
}

async function requireTeacherAuth() {
  const data = await fetchAuthState();
  if (!data.user || data.user.role !== 'teacher') {
    window.location.href = '/auth';
    return null;
  }
  localStorage.setItem('cachedTeacher', JSON.stringify(data.user));
  return data.user;
}

function moveGlideIndicator(navEl, activeSelector = '.nav-pill.active') {
  if (!navEl) return;
  requestAnimationFrame(() => {
    const active = navEl.querySelector(activeSelector);
    let ind = navEl.querySelector('.nav-glide-indicator');
    if (!active || active.offsetWidth === 0) {
      if (ind) ind.style.opacity = '0';
      return;
    }
    if (!ind) {
      ind = document.createElement('span');
      ind.className = 'nav-glide-indicator';
      ind.setAttribute('aria-hidden', 'true');
      navEl.prepend(ind);
      navEl.classList.add('has-glide');
      ind.style.transition = 'none';
      ind.style.width = active.offsetWidth + 'px';
      ind.style.height = active.offsetHeight + 'px';
      ind.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
      void ind.offsetWidth;
      ind.style.transition = '';
    } else {
      ind.style.opacity = '1';
      ind.style.width = active.offsetWidth + 'px';
      ind.style.height = active.offsetHeight + 'px';
      ind.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
    }
  });
}

function initCustomSelect(selectEl, options = {}) {
  if (!selectEl) return null;
  if (selectEl._syncCustomSelect) {
    selectEl._syncCustomSelect();
    return selectEl._syncCustomSelect;
  }
  const isBox = Boolean(options.isBox || selectEl.classList.contains('input-box'));
  const isCompact = Boolean(options.compact);

  const wrap = document.createElement('div');
  wrap.className = 'custom-select' + (isCompact ? ' is-compact' : '');
  selectEl.parentNode.insertBefore(wrap, selectEl);
  selectEl.style.display = 'none';
  wrap.appendChild(selectEl);

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'custom-select-trigger' + (isBox ? ' is-box' : '') + (isCompact ? ' is-compact' : '');
  trigger.innerHTML = `<span class="custom-select-label"></span><svg class="custom-select-arrow" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`;
  wrap.appendChild(trigger);

  const menu = document.createElement('div');
  menu.className = 'custom-select-menu';
  document.body.appendChild(menu);

  const closeMenu = () => {
    wrap.classList.remove('open');
    menu.classList.remove('open');
  };

  const positionMenu = () => {
    const r = trigger.getBoundingClientRect();
    menu.style.minWidth = Math.max(r.width, isCompact ? 150 : r.width) + 'px';
    menu.style.maxWidth = Math.max(r.width, Math.min(340, window.innerWidth - 24)) + 'px';
    const spaceBelow = window.innerHeight - r.bottom - 12;
    const estH = Math.min(260, menu.scrollHeight || 180);
    if (spaceBelow < estH && r.top > estH + 12) {
      menu.style.top = (r.top - estH - 6) + 'px';
      menu.style.transformOrigin = 'bottom center';
    } else {
      menu.style.top = (r.bottom + 6) + 'px';
      menu.style.transformOrigin = 'top center';
    }
    menu.style.left = Math.max(12, Math.min(r.left, window.innerWidth - Math.max(r.width, menu.offsetWidth) - 12)) + 'px';
  };

  const sync = () => {
    const opts = Array.from(selectEl.options);
    let sel = opts.find(o => o.value === selectEl.value && !o.disabled);
    if (!sel) { sel = opts.find(o => !o.disabled) || opts[0]; if (sel && selectEl.value !== sel.value) selectEl.value = sel.value; }
    trigger.querySelector('.custom-select-label').textContent = sel ? sel.textContent : '';
    trigger.disabled = Boolean(selectEl.disabled);
    if (isCompact) trigger.classList.toggle('is-dm', Boolean(selectEl.value));
    menu.innerHTML = opts.map(o =>
      '<button type="button" class="custom-select-option ' + (o.value === selectEl.value && !o.disabled ? 'selected ' : '') + (o.disabled ? 'is-disabled' : '') + '" data-val="' + escapeHtml(o.value) + '"' + (o.disabled ? ' disabled aria-disabled="true"' : '') + '><span>' + escapeHtml(o.textContent) + '</span>' + (o.value === selectEl.value && !o.disabled ? '<span>&#10003;</span>' : '') + '</button>'
    ).join('');
    menu.querySelectorAll('.custom-select-option').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        if (btn.disabled || btn.classList.contains('is-disabled')) return;
        selectEl.value = btn.dataset.val; closeMenu(); sync();
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
  };

  trigger.addEventListener('click', e => {
    e.stopPropagation();
    if (selectEl.disabled) return;
    const wasOpen = wrap.classList.contains('open');
    document.querySelectorAll('.custom-select.open').forEach(x => x.classList.remove('open'));
    document.querySelectorAll('.custom-select-menu.open').forEach(x => x.classList.remove('open'));
    if (!wasOpen) {
      sync();
      positionMenu();
      wrap.classList.add('open');
      menu.classList.add('open');
    }
  });

  document.addEventListener('click', e => {
    if (!wrap.contains(e.target) && !menu.contains(e.target)) closeMenu();
  });
  window.addEventListener('resize', () => { if (wrap.classList.contains('open')) positionMenu(); });
  window.addEventListener('scroll', () => { if (wrap.classList.contains('open')) closeMenu(); }, { passive: true });

  selectEl.addEventListener('change', sync);
  selectEl._syncCustomSelect = sync;
  sync();
  return sync;
}

function getDisplayScale() {
  let s = parseFloat(localStorage.getItem('uiScale') || '1');
  if (Number.isNaN(s) || s < 0.7 || s > 1.5) s = 1;
  return s;
}

function applyDisplayScale(scale, notify = false) {
  document.documentElement.style.setProperty('--ui-scale', scale.toFixed(2));
  document.documentElement.setAttribute('data-high-scale', scale >= 1.25 ? '1' : '0');
  const accVal = document.getElementById('accScaleValue');
  if (accVal) accVal.textContent = `${Math.round(scale * 100)}%`;
  const minusBtns = [document.getElementById('scaleMinusBtn'), document.getElementById('accScaleMinusBtn')];
  const plusBtns = [document.getElementById('scalePlusBtn'), document.getElementById('accScalePlusBtn')];
  minusBtns.forEach(b => { if (b) b.disabled = scale <= 0.7; });
  plusBtns.forEach(b => { if (b) b.disabled = scale >= 1.5; });
  document.querySelectorAll('.nav-pills, .segmented-pills').forEach(el => moveGlideIndicator(el));
  document.querySelectorAll('.auth-tabs').forEach(el => moveGlideIndicator(el, '.auth-tab.active'));
  if (notify) showToast(`Display size: ${Math.round(scale * 100)}%`);
}

function adjustDisplayScale(delta) {
  let scale = getDisplayScale();
  scale = Math.max(0.7, Math.min(1.5, +(scale + delta).toFixed(2)));
  localStorage.setItem('uiScale', scale);
  applyDisplayScale(scale, true);
  syncPreferencesToServer({ uiScale: scale });
  return scale;
}
window.adjustDisplayScale = adjustDisplayScale;

function isRunningAsApp() {
  try {
    if (window.AndroidBridge) return true;
    if (window.navigator && window.navigator.standalone) return true;
    if (window.matchMedia) {
      if (window.matchMedia('(display-mode: standalone)').matches) return true;
      if (window.matchMedia('(display-mode: fullscreen)').matches) return true;
      if (window.matchMedia('(display-mode: minimal-ui)').matches) return true;
    }
    if (document.referrer && document.referrer.startsWith('android-app://')) return true;
  } catch {}
  return false;
}

function initDisplayControls(onViewChange) {
  applyDisplayScale(getDisplayScale(), false);

  const minusBtn = document.getElementById('scaleMinusBtn');
  const plusBtn = document.getElementById('scalePlusBtn');
  const gridBtn = document.getElementById('viewGridBtn');
  const menuBtn = document.getElementById('viewMenuBtn');
  const contrastBtn = document.getElementById('footerContrastBtn');

  if (minusBtn) {
    minusBtn.addEventListener('click', e => {
      e.preventDefault();
      adjustDisplayScale(-0.1);
    });
  }
  if (plusBtn) {
    plusBtn.addEventListener('click', e => {
      e.preventDefault();
      adjustDisplayScale(0.1);
    });
  }

  if (contrastBtn) {
    updateFooterContrastLabel();
    contrastBtn.addEventListener('click', () => {
      const order = ['standard', 'high', 'soft'];
      const names = { standard: 'Standard', high: 'High Contrast', soft: 'Soft Contrast' };
      const next = order[(order.indexOf(getContrastPref()) + 1) % order.length];
      setContrastPref(next);
      showToast(`Contrast: ${names[next]}`);
    });
  }

  let viewMode = localStorage.getItem('viewMode') || 'grid';
  function applyViewMode(mode, saveSync = false) {
    viewMode = mode;
    localStorage.setItem('viewMode', mode);
    if (gridBtn) gridBtn.classList.toggle('active', mode === 'grid');
    if (menuBtn) menuBtn.classList.toggle('active', mode === 'menu');
    if (saveSync) syncPreferencesToServer({ viewMode: mode });
    if (typeof onViewChange === 'function') onViewChange(mode);
  }

  if (gridBtn) gridBtn.addEventListener('click', () => applyViewMode('grid', true));
  if (menuBtn) menuBtn.addEventListener('click', () => applyViewMode('menu', true));
  applyViewMode(viewMode, false);

  const fl = document.querySelector('.footer-left-links');
  if (fl) {
    const existing = fl.querySelector('a[href="https://FaresFares.org/challenge/install"]');
    if (isRunningAsApp()) {
      if (existing) existing.remove();
    } else if (!existing) {
      const inst = document.createElement('a');
      inst.className = 'footer-link';
      inst.href = 'https://FaresFares.org/challenge/install';
      inst.textContent = 'Install App';
      const siteLink = fl.querySelector('a[href*="FaresFares.org"]');
      if (siteLink) fl.insertBefore(inst, siteLink);
      else fl.appendChild(inst);
    }
  }

  const f = document.querySelector('.site-footer'), c = document.querySelector('.footer-controls');
  if (f && c && !document.getElementById('footerMinBtn')) {
    const b = document.createElement('button');
    b.id = 'footerMinBtn'; b.type = 'button'; b.className = 'ctrl-btn';
    b.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" fill="none" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>';
    const d = document.createElement('span');
    d.className = 'footer-divider'; d.setAttribute('aria-hidden', 'true');
    c.prepend(d); c.prepend(b);
    const setMin = m => {
      f.classList.toggle('minimized', m);
      b.title = m ? 'Expand footer' : 'Minimize footer';
      b.setAttribute('aria-label', b.title);
    };
    let min = localStorage.getItem('footerMinimized') === '1';
    const inner = f.querySelector('.footer-inner');
    setMin(min);
    b.onclick = () => {
      min = !min;
      localStorage.setItem('footerMinimized', min ? '1' : '0');
      if (!inner || isAnimationsDisabled()) { setMin(min); return; }
      inner.style.transition = 'transform 0.13s ease, opacity 0.13s ease';
      inner.style.opacity = '0';
      inner.style.transform = 'translate3d(0, 8px, 0) scale(0.97)';
      setTimeout(() => {
        setMin(min);
        void inner.offsetWidth;
        inner.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease';
        inner.style.opacity = '1';
        inner.style.transform = 'translate3d(0, 0, 0) scale(1)';
      }, 130);
    };
  }
}

async function initNotifications(options = {}) {
  const bellBtn = document.getElementById('notifBellBtn');
  const dropdown = document.getElementById('notifDropdown');
  const badge = document.getElementById('notifBadge');
  const listEl = document.getElementById('notifList');
  const clearBtn = document.getElementById('notifClearBtn');
  if (!bellBtn || !dropdown) return;

  let notifications = [];
  const getStudentQuery = () => {
    const sid = options.studentId ? (localStorage.getItem('studentId') || options.studentId) : '';
    return sid ? `?studentId=${encodeURIComponent(sid)}` : '';
  };

  function renderNotifications(items) {
    notifications = items || [];
    const inAppOff = localStorage.getItem('inAppNotifsOff') === '1';
    const unread = inAppOff ? 0 : notifications.filter(n => !n.read).length;
    if (badge) {
      badge.textContent = unread > 9 ? '9+' : String(unread);
      badge.classList.toggle('show', unread > 0 && !inAppOff);
    }
    if (!listEl) return;
    if (notifications.length === 0) {
      listEl.innerHTML = '<div style="padding:18px 8px;text-align:center;color:var(--text-muted);font-size:0.84rem;">No notifications yet</div>';
      return;
    }
    listEl.innerHTML = notifications.map(n => `
      <button type="button" class="notif-item ${n.read ? '' : 'unread'}" data-id="${escapeHtml(n.id)}" data-ch="${escapeHtml(n.challengeId || '')}" data-ses="${escapeHtml(n.sessionId || '')}">
        <div class="notif-item-msg" style="${n.type === 'disconnect_error' || n.type === 'llm_alert' ? 'color:#ef4444;' : ''}">${escapeHtml(n.message)}</div>
        <div class="notif-item-time">${new Date(n.createdAt).toLocaleString()}</div>
      </button>
    `).join('');

    listEl.querySelectorAll('.notif-item').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const chId = btn.dataset.ch;
        const sesId = btn.dataset.ses;
        await fetch(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', headers: authHeaders() }).catch(() => {});
        if (sesId) {
          window.location.href = `/student?session=${encodeURIComponent(sesId)}`;
          return;
        }
        if (options.onNotificationClick) {
          options.onNotificationClick(chId);
        } else if (chId) {
          window.location.href = `/results?id=${encodeURIComponent(chId)}`;
        }
      });
    });
  }

  async function fetchNotifications() {
    try {
      const res = await fetch(`/api/notifications${getStudentQuery()}`, { headers: authHeaders() });
      const data = await res.json();
      renderNotifications(data.notifications || []);
    } catch {}
  }

  bellBtn.addEventListener('click', e => {
    e.stopPropagation();
    dropdown.classList.toggle('open');
  });

  document.addEventListener('click', e => {
    if (!dropdown.contains(e.target) && e.target !== bellBtn) {
      dropdown.classList.remove('open');
    }
  });

  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      await fetch(`/api/notifications/clear${getStudentQuery()}`, { method: 'POST', headers: authHeaders() });
      renderNotifications([]);
    });
  }

  await fetchNotifications();
  return { renderNotifications, fetchNotifications };
}

const NOOR_FACE_SVG = `
  <svg viewBox="0 0 100 100" style="display:block;width:100%;height:100%;margin:0 auto;" aria-hidden="true">
    <circle cx="50" cy="50" r="47" fill="var(--surface)" stroke="var(--text)" stroke-width="4.5"/>
    <path d="M50 20 C34 20 27 34 27 50 C27 68 37 77 50 77 C63 77 73 68 73 50 C73 34 66 20 50 20 Z" fill="#ffffff" stroke="#09090b" stroke-width="4"/>
    <circle cx="41" cy="48" r="4" fill="#09090b"/>
    <circle cx="59" cy="48" r="4" fill="#09090b"/>
    <circle cx="42.5" cy="46.5" r="1.3" fill="#ffffff"/>
    <circle cx="60.5" cy="46.5" r="1.3" fill="#ffffff"/>
    <path d="M47 56 Q50 60 53 56" stroke="#09090b" stroke-width="3" stroke-linecap="round" fill="none"/>
    <ellipse cx="36" cy="53" rx="2.8" ry="1.4" fill="#d4d4d8"/>
    <ellipse cx="64" cy="53" rx="2.8" ry="1.4" fill="#d4d4d8"/>
  </svg>
`;

// Live-Session Student NOOR-O Companion (scales with --ui-scale via style.css)
function initMascotCompanion() {
  if (document.getElementById('mascotWidget') || !document.body) return;
  const mascotEl = document.createElement('div');
  mascotEl.id = 'mascotWidget'; mascotEl.className = 'mascot-container';
  mascotEl.innerHTML = '<div class="mascot-avatar" id="mascotAvatar" role="button" tabindex="0" aria-label="NOOR-O companion"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="M50 15 C28 15 20 32 20 54 C20 74 32 85 50 85 C68 85 80 74 80 54 C80 32 72 15 50 15 Z" fill="#ffffff" stroke="#09090b" stroke-width="5"/><circle cx="38" cy="48" r="5" fill="#09090b"/><circle cx="62" cy="48" r="5" fill="#09090b"/><circle cx="40" cy="46" r="1.5" fill="#ffffff"/><circle cx="64" cy="46" r="1.5" fill="#ffffff"/><path d="M46 58 Q50 63 54 58" stroke="#09090b" stroke-width="4" stroke-linecap="round" fill="none"/><ellipse cx="32" cy="55" rx="3" ry="1.5" fill="#d4d4d8"/><ellipse cx="68" cy="55" rx="3" ry="1.5" fill="#d4d4d8"/></svg></div><div class="mascot-bubble" id="mascotBubble"><span id="mascotText"></span></div>';
  document.body.appendChild(mascotEl);
  const avatar = document.getElementById('mascotAvatar'), bubble = document.getElementById('mascotBubble'), textEl = document.getElementById('mascotText');
  let bubbleTimer = null, hopTimer = null, sessionActive = false, hostMode = false, lastMsg = '', lastMsgAt = 0;
  const seenKeys = new Set(), lastPicked = {};
  const POOLS = {
    lobby: ['Warming up! Stay sharp.', 'Lock in\u2014it\'s almost go time!', 'Take a breath, you\'ve got this!', 'Ready to climb to #1?'],
    double_anim: ['DOUBLE POINTS! Make it count!', '2x points incoming\u2014focus up!', 'Clutch round! 2x multiplier active!'],
    correct: ['Boom! Spot on!', 'Clean hit! Keep that rolling!', 'Nailed it! Big points!', 'Too easy for you!', 'Sharp! Right on the money!'],
    streak: ['On fire! {streak} in a row!', 'Unstoppable! {streak}-question streak!', 'Pure momentum\u2014{streak} straight!', '{streak}x streak! Nobody\'s catching you!'],
    wrong: ['Shake it off\u2014next one\'s yours!', 'Tough round! Bounce back strong.', 'Keep your head up, lots of game left!', 'Reset and lock in for the comeback!'],
    timeout: ['Time flew! Ready up for the next!', 'Too close! Catch the next one early.', 'Clock won that round\u2014strike faster next!'],
    lb_rise: ['+{delta} pts! Moving up to #{rank}!', 'Point boost! +{delta} pts\u2014now #{rank}!', 'Climbing the board! +{delta} pts at #{rank}!', 'Momentum! +{delta} pts, holding #{rank}!'],
    lb_podium: ['Top 3 energy! Holding #{rank} (+{delta} pts)!', 'Podium spot #{rank}! +{delta} pts\u2014defend it!', 'Leading the pack at #{rank} (+{delta} pts)!'],
    lb_dip: ['Dipped to #{rank}\u2014next round is yours!', 'Slipped in the standings (#{rank})\u2014lock in for a comeback!', 'No rise that round at #{rank}\u2014bounce back on the next!', 'Tough dip to #{rank}! One big answer flips this!'],
    end_great: ['Phenomenal work! What a performance!', 'Crushed it! Elite accuracy!', 'Masterclass! GG!', 'Unbelievable run\u2014be proud of that score!'],
    end_good: ['Solid effort! Close to perfection!', 'Nice job! One step closer to 100%!', 'Good game\u2014keep building on it!'],
    end_try: ['Good try! Review your misses and bounce back stronger!', 'Every round teaches something\u2014next match is yours!', 'Keep practicing\u2014your comeback starts next game!'],
    tap: ['You\'ve got this!', 'Stay locked in!', 'Believe in the comeback!', 'Fast fingers win rounds!', 'Focus beats luck!'],
    host_lobby: ['Lobby is open! Ready for a showdown?', 'Challengers are lining up\u2014let\'s go!', 'Waiting for the squad to lock in!'],
    host_double: ['DOUBLE POINTS! The leaderboard could flip!', '2x points round\u2014watch the standings shake up!'],
    host_bd_perfect: ['100% accuracy! Everyone nailed that one!', 'Clean sweep! The whole room got it right!'],
    host_bd_tough: ['Ooh, tricky question! Only {pct}% got that right!', 'That one stumped most of the room ({pct}% correct)!'],
    host_bd_good: ['{pct}% got it right! Let\'s see the standings!', 'Solid round\u2014{pct}% accuracy across the room!'],
    host_lead_change: ['{name} is taking the lead!', 'New leader! {name} jumps to #1!', '{name} steals the top spot!'],
    host_catchup_streak: ['{name} is catching up with a streak of {streak}!', 'Watch out! {name} is climbing on a {streak}-answer streak!', '{name} is heating up with {streak} in a row!'],
    host_streak_leader: ['{name} is unstoppable with a streak of {streak}!', '{name} holds #1 on a {streak}-question streak!'],
    host_close_race: ['Neck and neck! Only {gap} pts between {name} and {name2}!', 'Razor-thin lead! {name} leads {name2} by just {gap} pts!'],
    host_lb_climber: ['Big climb! {name} jumps up to #{rank}!', '{name} is on the move\u2014up to #{rank}!'],
    host_lb_hold: ['{name} holds onto 1st place!', '{name} stays on top at #1!'],
    host_podium: ['What a finish! Congrats {name} on #1!', 'GG everyone! {name} takes the crown!'],
    host_tap: ['Great energy in the room!', 'Who\'s taking #1 next?', 'Watch those answer streaks!']
  };
  function pickLine(ev, data) {
    const list = POOLS[ev] || POOLS.tap;
    let idx = Math.floor(Math.random() * list.length);
    if (list.length > 1 && idx === lastPicked[ev]) idx = (idx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
    lastPicked[ev] = idx;
    return list[idx].replace(/\{streak\}/g, String((data && data.streak) || 2)).replace(/\{rank\}/g, String((data && data.rank) || 1)).replace(/\{delta\}/g, String((data && data.delta) || 0)).replace(/\{name\}/g, String((data && data.name) || 'Player')).replace(/\{name2\}/g, String((data && data.name2) || 'Player')).replace(/\{gap\}/g, String((data && data.gap) || 0)).replace(/\{pct\}/g, String((data && data.pct) || 0));
  }
  function hideBubble() { clearTimeout(bubbleTimer); bubble.classList.remove('show'); }
  function refreshVisibility() { const h = localStorage.getItem('hideMascot') === '1'; mascotEl.classList.toggle('visible', sessionActive && !h); mascotEl.classList.toggle('hidden', !sessionActive || h); if (!sessionActive || h) hideBubble(); }
  function setVisible(show) { sessionActive = Boolean(show); refreshVisibility(); }
  function setHostMode(flag) { hostMode = Boolean(flag); }
  function say(msg, duration = 3800, opts = {}) {
    if (localStorage.getItem('hideMascot') === '1' || (!sessionActive && !opts.forceShow)) return false;
    const clean = String(msg || '').trim(); if (!clean) return false;
    if (opts.key) { if (seenKeys.has(opts.key)) return false; seenKeys.add(opts.key); }
    const now = Date.now(), cd = opts.cooldown !== undefined ? opts.cooldown : 8000;
    if (!opts.force && clean === lastMsg && (now - lastMsgAt) < cd) return false;
    lastMsg = clean; lastMsgAt = now;
    mascotEl.classList.add('visible'); mascotEl.classList.remove('hidden');
    textEl.textContent = clean; bubble.classList.add('show');
    if (!isAnimationsDisabled()) { avatar.classList.remove('is-talking'); void avatar.offsetWidth; avatar.classList.add('is-talking'); clearTimeout(hopTimer); hopTimer = setTimeout(() => avatar.classList.remove('is-talking'), 450); }
    clearTimeout(bubbleTimer); bubbleTimer = setTimeout(() => bubble.classList.remove('show'), duration);
    return true;
  }
  function react(ev, data = {}, duration = 3800) { if (data && data.key && seenKeys.has(data.key)) return false; return say(pickLine(ev, data), duration, { key: data && data.key, force: Boolean(data && data.force), cooldown: data && data.cooldown !== undefined ? data.cooldown : 3500 }); }
  function resetSession() { seenKeys.clear(); lastMsg = ''; lastMsgAt = 0; hideBubble(); }
  bubble.addEventListener('click', e => { e.stopPropagation(); hideBubble(); });
  avatar.addEventListener('click', e => { e.stopPropagation(); if (!sessionActive) return; if (bubble.classList.contains('show')) hideBubble(); else react(hostMode ? 'host_tap' : 'tap', { force: true, cooldown: 0 }, 3000); });
  avatar.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); avatar.click(); } });
  window.__mascot = { setVisible, setHostMode, refreshVisibility, say, react, hideBubble, resetSession };
}
if (document.body) initMascotCompanion(); else document.addEventListener('DOMContentLoaded', () => initMascotCompanion());

function initNoorAiAssistant(options = {}) {
  if (document.getElementById('noorAiFab')) return window.__noorAi;

  const role = options.role === 'teacher' ? 'teacher' : 'student';
  const STORAGE_KEY = `noor_ai_chats_v1_${role}`;
  const FIFTEEN_DAYS_MS = 15 * 24 * 60 * 60 * 1000;

  let visibleAllowed = options.initialVisible !== false;
  let isFullscreen = false;
  let sidebarCollapsed = window.innerWidth <= 720;
  let isSending = false;
  let conversations = [];
  let activeConvId = null;
  let closeResetTimer = null;
  let flipTimer = null;

  function loadInitialConversations() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      const now = Date.now();
      conversations = Array.isArray(raw)
        ? raw.filter(c => c && c.id && Array.isArray(c.messages) && (now - (c.updatedAt || c.createdAt || now)) < FIFTEEN_DAYS_MS)
        : [];
    } catch {
      conversations = [];
    }
    saveConversations();
  }

  function pruneConversationsInPlace() {
    const now = Date.now();
    conversations = conversations.filter(c => c && c.id && Array.isArray(c.messages) && (now - (c.updatedAt || c.createdAt || now)) < FIFTEEN_DAYS_MS);
  }

  function saveConversations() {
    pruneConversationsInPlace();
    conversations = conversations
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      .slice(0, 40);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations)); } catch {}
  }

  function getActiveConversation() {
    return activeConvId ? (conversations.find(c => c.id === activeConvId) || null) : null;
  }

  function ensureActiveConversation(firstTitle) {
    let conv = getActiveConversation();
    if (!conv) {
      const now = Date.now();
      conv = {
        id: `nc_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        title: String(firstTitle || 'New Chat').slice(0, 48),
        createdAt: now,
        updatedAt: now,
        messages: []
      };
      conversations.unshift(conv);
      activeConvId = conv.id;
    }
    return conv;
  }

  loadInitialConversations();

  const fab = document.createElement('button');
  fab.id = 'noorAiFab';
  fab.type = 'button';
  fab.className = 'noor-ai-fab';
  fab.setAttribute('aria-label', 'Open NOOR-O AI Assistant');
  fab.title = 'NOOR-O AI';
  fab.innerHTML = NOOR_FACE_SVG.trim();
  document.body.appendChild(fab);

  const panel = document.createElement('div');
  panel.id = 'noorAiPanel';
  panel.className = 'noor-ai-panel' + (sidebarCollapsed ? ' sidebar-collapsed' : '');
  panel.innerHTML = `
    <div class="noor-ai-header">
      <div class="noor-ai-title-wrap">
        <button id="noorAiHistoryToggleBtn" type="button" class="noor-ctrl-btn" title="Toggle chat history" aria-label="Toggle chat history" style="display:none;">
          <svg viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
        </button>
        <span class="noor-ai-mini-face">${NOOR_FACE_SVG.trim()}</span>
        <strong style="font-size:0.92rem;">NOOR-O</strong>
        <span class="badge">${role === 'teacher' ? 'Teacher AI' : 'Study Buddy'}</span>
      </div>
      <div class="noor-ai-header-actions">
        <button id="noorAiExpandBtn" type="button" class="noor-ctrl-btn" title="Fullscreen" aria-label="Toggle fullscreen">
          <svg id="noorAiExpandIcon" viewBox="0 0 24 24"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
        </button>
        <button id="noorAiMinBtn" type="button" class="noor-ctrl-btn" title="Minimize" aria-label="Minimize NOOR-O">
          <svg viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <button id="noorAiCloseBtn" type="button" class="noor-ctrl-btn noor-close-btn" title="Exit NOOR-O" aria-label="Exit NOOR-O">
          <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
    </div>

    <div class="noor-ai-body-layout">
      <aside id="noorAiSidebar" class="noor-ai-sidebar">
        <div class="noor-sidebar-head">
          <strong style="font-size:0.8rem;color:var(--text);">Chat History</strong>
          <button id="noorAiNewChatBtn" type="button" class="btn btn-primary btn-sm" style="padding:0.2rem 0.55rem;font-size:0.7rem;">+ New Chat</button>
        </div>
        <div id="noorAiConvList" class="noor-conv-list"></div>
      </aside>

      <div class="noor-ai-main-chat">
        <div class="noor-ai-disclaimers">
          <div>&bull; Messages sent to NOOR-O go through Google services.</div>
          <div>&bull; NOOR-O is an AI and can be inaccurate and make mistakes.</div>
        </div>
        <div id="noorAiMessages" class="noor-ai-messages"></div>
        <div>
          <div class="chat-input-bar">
            <textarea id="noorAiInput" rows="1" maxlength="1800" class="chat-textarea" placeholder="${role === 'teacher' ? 'Ask for tech help or generate a quiz...' : 'Ask a study question or tech help...'}"></textarea>
            <button id="noorAiSendBtn" type="button" class="chat-send-btn" aria-label="Send to NOOR-O">
              <svg viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            </button>
          </div>
          <div class="noor-bottom-disclaimer">Chats are automatically deleted after 15 days.</div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(panel);

  const msgsEl = document.getElementById('noorAiMessages');
  const inputEl = document.getElementById('noorAiInput');
  const sendBtn = document.getElementById('noorAiSendBtn');
  const closeBtn = document.getElementById('noorAiCloseBtn');
  const minBtn = document.getElementById('noorAiMinBtn');
  const expandBtn = document.getElementById('noorAiExpandBtn');
  const expandIcon = document.getElementById('noorAiExpandIcon');
  const historyToggleBtn = document.getElementById('noorAiHistoryToggleBtn');
  const newChatBtn = document.getElementById('noorAiNewChatBtn');
  const convListEl = document.getElementById('noorAiConvList');

  function formatAiText(raw, stripJsonCard) {
    let text = String(raw || '');
    if (stripJsonCard) {
      text = text.replace(/```json[\s\S]*?```/gi, '').trim();
      if (!text) text = 'Here is your generated challenge! You can upload it directly to your Challenges page or download the .json file below.';
    }
    let html = escapeHtml(text);
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`\n]+)`/g, '<code style="background:var(--surface-2);padding:0.08rem 0.3rem;border-radius:4px;font-size:0.8em;">$1</code>');
    html = html.replace(/\n/g, '<br>');
    return html;
  }

  function downloadGeneratedJson(ch) {
    const safeName = String(ch.name || 'challenge').replace(/[^a-z0-9_-]+/gi, '_');
    const payload = {
      format: 'challenges-v2',
      name: ch.name || 'AI Challenge',
      challengeType: ch.challengeType || 'mcq',
      quizDuration: ch.quizDuration,
      questions: Array.isArray(ch.questions) ? ch.questions : []
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 400);
  }

  function renderSidebar() {
    pruneConversationsInPlace();
    if (conversations.length === 0) {
      convListEl.innerHTML = '<div style="padding:1rem 0.5rem;text-align:center;color:var(--text-muted);font-size:0.76rem;">No saved chats yet.</div>';
      return;
    }
    convListEl.innerHTML = conversations.map(c => `
      <div class="noor-conv-item ${c.id === activeConvId ? 'active' : ''}" data-cid="${escapeHtml(c.id)}" style="display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:0.4rem;">
        <div style="min-width:0;flex:1;">
          <div class="noor-conv-title">${escapeHtml(c.title || 'Chat')}</div>
          <div class="noor-conv-time">${new Date(c.updatedAt || c.createdAt).toLocaleDateString()}</div>
        </div>
        <button type="button" class="noor-conv-del" data-del-cid="${escapeHtml(c.id)}" title="Delete chat" style="border:none;background:transparent;color:var(--text-muted);cursor:pointer;font-size:0.85rem;padding:0.15rem 0.3rem;border-radius:4px;">&times;</button>
      </div>
    `).join('');

    convListEl.querySelectorAll('.noor-conv-item').forEach(row => {
      row.addEventListener('click', e => {
        e.stopPropagation();
        activeConvId = row.dataset.cid;
        if (window.innerWidth <= 720) {
          sidebarCollapsed = true;
          panel.classList.add('sidebar-collapsed');
        }
        renderSidebar();
        renderMessages();
      });
    });

    convListEl.querySelectorAll('.noor-conv-del').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const delId = btn.dataset.delCid;
        conversations = conversations.filter(c => c.id !== delId);
        if (activeConvId === delId) activeConvId = null;
        saveConversations();
        renderSidebar();
        renderMessages();
      });
    });
  }

  function renderEmptyWelcome() {
    const chips = role === 'teacher'
      ? ['Generate a 5-question MCQ on Physics', 'Create a 3-question written Quiz', 'How do I host a live game?']
      : ['Quiz me on Biology basics', 'Explain photosynthesis simply', 'How do I join a teacher?'];

    msgsEl.innerHTML = `
      <div class="noor-msg model">
        <div class="noor-msg-bubble">
          Hi! I'm <strong>NOOR-O</strong>. ${role === 'teacher'
            ? 'Ask me to generate standalone questions or full MCQ/Quiz challenges in .json, or ask for technical help.'
            : 'I can help you study any topic, practice questions, or solve technical issues.'}
        </div>
        <div class="noor-chips">
          ${chips.map(c => `<button type="button" class="noor-chip">${escapeHtml(c)}</button>`).join('')}
        </div>
      </div>
    `;
    msgsEl.querySelectorAll('.noor-chip').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        e.preventDefault();
        inputEl.value = btn.textContent;
        sendMessage();
      });
    });
  }

  function renderMessages() {
    const conv = getActiveConversation();
    const msgList = conv ? conv.messages : [];
    if (msgList.length === 0 && !isSending) {
      renderEmptyWelcome();
      return;
    }
    msgsEl.innerHTML = '';
    msgList.forEach(item => {
      const wrap = document.createElement('div');
      wrap.className = `noor-msg ${item.role}`;

      const bubble = document.createElement('div');
      bubble.className = 'noor-msg-bubble';
      bubble.innerHTML = item.role === 'user'
        ? escapeHtml(item.text).replace(/\n/g, '<br>')
        : formatAiText(item.text, Boolean(item.generatedChallenge));
      wrap.appendChild(bubble);

      if (role === 'teacher' && item.generatedChallenge) {
        const ch = item.generatedChallenge;
        const card = document.createElement('div');
        card.className = 'noor-challenge-card';
        const qLen = Array.isArray(ch.questions) ? ch.questions.length : 0;
        card.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;flex-wrap:wrap;">
            <strong style="font-size:0.84rem;">${escapeHtml(ch.name)}</strong>
            <span class="badge ${ch.challengeType === 'quiz' ? 'badge-quiz' : ''}">${ch.challengeType === 'quiz' ? 'Quiz' : 'MCQ'} &bull; ${qLen} Q${qLen === 1 ? '' : 's'}</span>
          </div>
          <div class="noor-challenge-actions">
            <button type="button" class="btn btn-primary btn-sm noor-upload-btn" ${item.uploaded ? 'disabled' : ''}>${item.uploaded ? 'Uploaded &#10003;' : 'Upload to Challenges'}</button>
            <button type="button" class="btn btn-secondary btn-sm noor-dl-btn">Download .json</button>
          </div>
        `;
        const upBtn = card.querySelector('.noor-upload-btn');
        upBtn.addEventListener('click', async e => {
          e.stopPropagation();
          upBtn.disabled = true;
          upBtn.textContent = 'Uploading...';
          try {
            const res = await fetch('/api/challenges', {
              method: 'POST',
              headers: authHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({
                name: ch.name,
                challengeType: ch.challengeType,
                quizDuration: ch.quizDuration,
                questions: ch.questions
              })
            });
            const d = await res.json();
            if (!res.ok) {
              showToast(d.error || 'Could not upload challenge.', true);
              upBtn.disabled = false;
              upBtn.textContent = 'Upload to Challenges';
              return;
            }
            item.uploaded = true;
            saveConversations();
            upBtn.innerHTML = 'Uploaded &#10003;';
            showToast(`"${ch.name}" uploaded to Challenges!`);
            window.dispatchEvent(new CustomEvent('noorChallengeUploaded', { detail: d }));
          } catch {
            showToast('Network error uploading challenge.', true);
            upBtn.disabled = false;
            upBtn.textContent = 'Upload to Challenges';
          }
        });
        card.querySelector('.noor-dl-btn').addEventListener('click', e => {
          e.stopPropagation();
          downloadGeneratedJson(ch);
        });
        wrap.appendChild(card);
      }
      msgsEl.appendChild(wrap);
    });

    if (isSending) {
      const thinking = document.createElement('div');
      thinking.className = 'noor-msg model';
      thinking.innerHTML = '<div class="noor-msg-bubble" style="color:var(--text-muted);">NOOR-O is thinking...</div>';
      msgsEl.appendChild(thinking);
    }
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  function syncFullscreenUI() {
    panel.classList.toggle('is-fullscreen', isFullscreen);
    historyToggleBtn.style.display = isFullscreen ? 'inline-flex' : 'none';
    expandBtn.title = isFullscreen ? 'Exit Fullscreen' : 'Fullscreen';
    expandIcon.innerHTML = isFullscreen
      ? '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>'
      : '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>';
    if (isFullscreen) renderSidebar();
  }

  function clearInlineFlip() { clearTimeout(flipTimer); panel.style.transition = ''; panel.style.opacity = ''; panel.style.transform = ''; panel.style.transformOrigin = ''; }
  function toggleFullscreenAnimated() {
    clearInlineFlip();
    const nextFs = !isFullscreen;
    const apply = () => { isFullscreen = nextFs; if (isFullscreen && window.innerWidth > 720) { sidebarCollapsed = false; panel.classList.remove('sidebar-collapsed'); } syncFullscreenUI(); msgsEl.scrollTop = msgsEl.scrollHeight; };
    if (isAnimationsDisabled()) { apply(); return; }
    panel.style.transition = 'opacity 0.11s ease, transform 0.11s ease'; panel.style.opacity = '0'; panel.style.transform = 'scale(0.96)';
    flipTimer = setTimeout(() => {
      apply(); panel.style.transition = 'none'; panel.style.opacity = '0'; panel.style.transform = 'translate3d(0,8px,0) scale(0.97)'; void panel.offsetWidth;
      requestAnimationFrame(() => { panel.style.transition = 'opacity 0.2s cubic-bezier(0.22,1,0.36,1), transform 0.2s cubic-bezier(0.22,1,0.36,1)'; panel.style.opacity = '1'; panel.style.transform = 'translate3d(0,0,0) scale(1)'; flipTimer = setTimeout(clearInlineFlip, 220); });
    }, 110);
  }

  function closePanelSmooth(resetConversation) {
    clearInlineFlip();
    clearTimeout(closeResetTimer);
    panel.classList.remove('open');

    const cleanup = () => {
      if (panel.classList.contains('open')) return;
      isFullscreen = false;
      syncFullscreenUI();
      if (resetConversation) {
        activeConvId = null;
        renderMessages();
      }
    };

    if (isAnimationsDisabled()) {
      cleanup();
    } else {
      closeResetTimer = setTimeout(cleanup, 250);
    }
  }

  function isTempAiUser() { const h = Boolean(localStorage.getItem('authToken')); return !h || (role === 'student' && localStorage.getItem('studentAuthMode') !== 'account'); }
  function isTempUserLimitReached() { return isTempAiUser() && parseInt(localStorage.getItem('noor_temp_ai_prompts') || '0', 10) >= 5; }
  function checkAndSyncTempLimitUI() {
    const locked = isTempUserLimitReached(), bar = inputEl.closest('.chat-input-bar');
    inputEl.disabled = locked; sendBtn.disabled = locked || isSending;
    inputEl.placeholder = locked ? 'Sign in to gain access to NOOR-O AI' : (role === 'teacher' ? 'Ask for tech help or generate a quiz...' : 'Ask a study question or tech help...');
    if (bar) bar.classList.toggle('is-disabled', locked);
  }
  async function sendMessage() {
    if (isTempUserLimitReached()) { checkAndSyncTempLimitUI(); showToast('Sign in to gain access to NOOR-O AI', true); return; }
    const txt = inputEl.value.trim(); if (!txt || isSending) return;
    const conv = ensureActiveConversation(txt), targetConvId = conv.id;
    const historySnapshot = conv.messages.slice(-10).map(m => ({ role: m.role, text: m.text }));
    conv.messages.push({ role: 'user', text: txt }); conv.updatedAt = Date.now();
    if (conv.messages.length === 1) conv.title = txt.slice(0, 48);
    saveConversations(); inputEl.value = ''; inputEl.style.height = 'auto'; isSending = true; sendBtn.disabled = true; renderSidebar(); renderMessages();
    const controller = new AbortController(), clientTimer = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch('/api/noor/chat', { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ message: txt, history: historySnapshot }), signal: controller.signal });
      const d = await res.json();
      if (res.status === 403 && d && d.limitReached) { localStorage.setItem('noor_temp_ai_prompts', '5'); checkAndSyncTempLimitUI(); showToast('Sign in to gain access to NOOR-O AI', true); }
      else if (res.ok && isTempAiUser()) { const c = parseInt(localStorage.getItem('noor_temp_ai_prompts') || '0', 10) + 1; localStorage.setItem('noor_temp_ai_prompts', String(c)); if (c >= 5) { checkAndSyncTempLimitUI(); showToast('Sign in to gain access to NOOR-O AI', true); } }
      const targetConv = conversations.find(c => c.id === targetConvId) || conv;
      targetConv.messages.push({ role: 'model', text: (d && d.reply) || (d && d.error) || 'Sorry, I could not respond right now. Please email challenge.support.xyz@gmail.com for assistance.', generatedChallenge: (d && d.generatedChallenge) || null, uploaded: false });
      targetConv.updatedAt = Date.now();
    } catch {
      const targetConv = conversations.find(c => c.id === targetConvId) || conv;
      targetConv.messages.push({ role: 'model', text: 'Connection error or timeout reaching NOOR-O. If this continues, please email challenge.support.xyz@gmail.com.', generatedChallenge: null });
      targetConv.updatedAt = Date.now();
    } finally {
      clearTimeout(clientTimer); saveConversations(); isSending = false; checkAndSyncTempLimitUI(); renderSidebar(); renderMessages();
    }
  }

  function refreshVisibility() {
    const disabledInSettings = localStorage.getItem('disableNoorAi') === '1';
    const shouldShow = visibleAllowed && !disabledInSettings;
    fab.classList.toggle('visible', shouldShow);
    if (!shouldShow) closePanelSmooth(false);
  }

  function setVisible(show) {
    visibleAllowed = Boolean(show);
    refreshVisibility();
  }

  fab.addEventListener('click', e => {
    e.stopPropagation();
    clearTimeout(closeResetTimer);
    clearInlineFlip();
    const opening = !panel.classList.contains('open');
    if (opening) {
      checkAndSyncTempLimitUI();
      if (isTempUserLimitReached()) showToast('Sign in to gain access to NOOR-O AI', true);
      renderMessages();
      if (isFullscreen) renderSidebar();
      panel.classList.add('open');
      setTimeout(() => {
        inputEl.focus();
        msgsEl.scrollTop = msgsEl.scrollHeight;
      }, 60);
    } else {
      closePanelSmooth(false);
    }
  });

  minBtn.addEventListener('click', e => {
    e.stopPropagation();
    closePanelSmooth(false);
  });

  closeBtn.addEventListener('click', e => {
    e.stopPropagation();
    closePanelSmooth(true);
  });

  expandBtn.addEventListener('click', e => {
    e.stopPropagation();
    toggleFullscreenAnimated();
  });

  historyToggleBtn.addEventListener('click', e => {
    e.stopPropagation();
    sidebarCollapsed = !sidebarCollapsed;
    panel.classList.toggle('sidebar-collapsed', sidebarCollapsed);
  });

  newChatBtn.addEventListener('click', e => {
    e.stopPropagation();
    activeConvId = null;
    if (window.innerWidth <= 720) {
      sidebarCollapsed = true;
      panel.classList.add('sidebar-collapsed');
    }
    renderSidebar();
    renderMessages();
    inputEl.focus();
  });

  inputEl.addEventListener('input', () => {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(110, inputEl.scrollHeight) + 'px';
  });
  inputEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
  sendBtn.addEventListener('click', e => {
    e.stopPropagation();
    sendMessage();
  });

  document.addEventListener('click', e => {
    if (!panel.classList.contains('open') || isFullscreen) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (path.includes(panel) || path.includes(fab) || panel.contains(e.target) || fab.contains(e.target)) {
      return;
    }
    closePanelSmooth(false);
  });

  renderMessages();
  refreshVisibility();

  window.__noorAi = { setVisible, refreshVisibility };
  return window.__noorAi;
}

function createSocketClient(handlers = {}) {
  let ws = null;
  let closedByUser = false;
  let reconnectTimer = null;

  function connect() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}`);

    ws.addEventListener('open', () => { if (handlers.onOpen) handlers.onOpen(ws); });
    ws.addEventListener('message', evt => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'preferences_updated' && msg.payload) {
          window.__localPrefChanged = false;
          applySyncedPreferences(msg.payload);
        }
        if (handlers.onMessage) handlers.onMessage(msg.type, msg.payload);
      } catch {}
    });
    ws.addEventListener('close', () => {
      if (!closedByUser && !reconnectTimer) {
        reconnectTimer = setTimeout(connect, 900);
      }
    });
  }

  connect();

  return {
    send(type, payload) {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, payload }));
    },
    reconnectNow() {
      if (closedByUser) return;
      if (!ws || ws.readyState === 2 || ws.readyState === 3) connect();
    },
    close() {
      closedByUser = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    }
  };
}

const ICONS = {
  home: `<svg viewBox="0 0 24 24"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`,
  bell: `<svg viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  settings: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>`,
  dots: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>`,
  google: `<svg viewBox="0 0 24 24" width="18" height="18"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"/></svg>`,
  github: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.11.78-.25.78-.55 0-.27-.01-1.18-.01-2.14-3.2.69-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14 0 1.54-.01 2.79-.01 3.17 0 .31.21.67.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z"/></svg>`
};

function launchPodiumConfetti() {
  if (isAnimationsDisabled()) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'podium-confetti-canvas';
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = window.innerWidth, h = window.innerHeight;
  canvas.width = w * dpr; canvas.height = h * dpr; ctx.scale(dpr, dpr);
  const colors = ['#facc15', '#38bdf8', '#f43f5e', '#4ade80', '#a78bfa', '#fb923c'];
  const pieces = Array.from({ length: 85 }, () => ({
    x: w * (0.15 + Math.random() * 0.7), y: h * (0.2 + Math.random() * 0.25),
    vx: (Math.random() - 0.5) * 9, vy: -4 - Math.random() * 7,
    sz: 5 + Math.random() * 6, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.25,
    col: colors[Math.floor(Math.random() * colors.length)]
  }));
  const start = performance.now();
  function tick(now) {
    const elapsed = now - start;
    ctx.clearRect(0, 0, w, h);
    const alpha = elapsed > 2000 ? Math.max(0, 1 - (elapsed - 2000) / 700) : 1;
    ctx.globalAlpha = alpha;
    for (const p of pieces) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.26; p.vx *= 0.99; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.col; ctx.fillRect(-p.sz / 2, -p.sz / 4, p.sz, p.sz * 0.55);
      ctx.restore();
    }
    if (elapsed < 2700 && canvas.parentNode) requestAnimationFrame(tick);
    else if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }
  requestAnimationFrame(tick);
}

window.renderPodiumAndLeaderboard = function renderPodiumAndLeaderboard(container, data, opts = {}) {
  if (!container || !data) return;
  if (Array.isArray(container._podiumTimers)) { container._podiumTimers.forEach(clearTimeout); }
  container._podiumTimers = [];
  const all = (Array.isArray(data.participants) && data.participants.length) ? data.participants : (data.top5 || []);
  const connected = all.filter(p => !p.disconnected);
  const top3 = connected.slice(0, 3);
  const topIds = new Set(top3.map(p => p.id));
  const rest = all.filter(p => !topIds.has(p.id));
  const totalQ = Math.max(1, Number(data.totalQuestions) || 1);
  const medals = { 1: String.fromCodePoint(0x1F947), 2: String.fromCodePoint(0x1F948), 3: String.fromCodePoint(0x1F949) };
  const order = top3.length >= 3 ? [top3[1], top3[0], top3[2]] : (top3.length === 2 ? [top3[1], top3[0]] : top3.slice());
  const me = opts.myStudentId ? all.find(p => p.id === opts.myStudentId) : null;
  container.innerHTML = [
    '<div class="podium-stage">',
    '  <button type="button" id="podiumSkipBtn" class="btn btn-secondary btn-sm podium-skip-btn">Skip</button>',
    '  <div class="podium-header">',
    '    <span class="podium-title-pill">' + escapeHtml(data.challengeName || 'Challenge') + '</span>',
    '    <span class="podium-sub-pill">Podium</span>',
    '  </div>',
    '  <div class="podium-pillars">' + order.map(p => {
      const r = p.rank || 1;
      return '<div class="podium-col podium-rank-' + r + '" data-prank="' + r + '">' +
        (r === 1 ? '<div class="podium-spotlight"></div>' : '') +
        '<div class="podium-player-name">' + escapeHtml(p.name) + (opts.myStudentId && p.id === opts.myStudentId ? ' (You)' : '') + '</div>' +
        '<div class="podium-pillar">' +
          '<div class="podium-medal">' + (medals[r] || ('#' + r)) + '</div>' +
          '<div class="podium-pts">' + (p.points || 0) + ' pts</div>' +
          '<div class="podium-acc">' + (p.correctCount || 0) + ' out of ' + totalQ + '</div>' +
          ((p.streak || 0) >= 3 ? '<span class="lb-streak-badge">&#128293; ' + p.streak + '</span>' : '') +
        '</div></div>';
    }).join('') + '</div>',
    '  <div id="podiumRestWrap" class="podium-rest-wrap">',
    (me ? '<div style="text-align:center;"><div class="podium-me-banner">' + (me.disconnected ? 'Disconnected' : ('You finished #' + me.rank + ' with ' + (me.points || 0) + ' pts!')) + '</div></div>' : ''),
    (rest.length ? '<h3 style="margin:0 0 0.6rem;font-size:0.95rem;color:var(--text-secondary);">Rest of Leaderboard</h3><div class="leaderboard-list" style="margin-top:0;">' + rest.map(p => '<div class="lb-row"><div class="lb-left"><span class="lb-rank">' + (p.disconnected ? '&mdash;' : ('#' + p.rank)) + '</span><span class="lb-name">' + escapeHtml(p.name) + (opts.myStudentId && p.id === opts.myStudentId ? ' (You)' : '') + '</span>' + ((!p.disconnected && (p.streak || 0) >= 3) ? '<span class="lb-streak-badge">&#128293; ' + p.streak + '</span>' : '') + '</div><span class="lb-points">' + (p.disconnected ? '<span class="status-disconnected">Disconnected</span>' : ((p.points || 0) + ' pts')) + '</span></div>').join('') + '</div>' : ''),
    '    <div style="display:flex;justify-content:center;gap:0.65rem;flex-wrap:wrap;margin-top:1.2rem;">' + (opts.actionsHtml || '') + '</div>',
    '  </div>',
    '</div>'
  ].join('');
  const restWrap = document.getElementById('podiumRestWrap');
  const skipBtn = document.getElementById('podiumSkipBtn');
  function revealAllInstant(withConfetti) {
    container._podiumTimers.forEach(clearTimeout); container._podiumTimers = [];
    container.querySelectorAll('.podium-col').forEach(c => c.classList.add('is-risen', 'is-name-shown'));
    if (restWrap) restWrap.classList.add('is-visible');
    if (skipBtn) skipBtn.style.display = 'none';
    if (withConfetti) launchPodiumConfetti();
    if (opts.onTop1Revealed && top3[0]) opts.onTop1Revealed(top3[0]);
    if (opts.onComplete) opts.onComplete();
  }
  if (skipBtn) skipBtn.addEventListener('click', () => revealAllInstant(false));
  if (isAnimationsDisabled() || top3.length === 0) { revealAllInstant(false); return; }
  const seq = [3, 2, 1].filter(rk => top3.some(p => p.rank === rk));
  let delay = 420;
  seq.forEach(rk => {
    const col = container.querySelector('.podium-col[data-prank="' + rk + '"]');
    const stepGap = rk === 1 ? 1250 : 1050;
    container._podiumTimers.push(setTimeout(() => {
      if (col) col.classList.add('is-risen');
      container._podiumTimers.push(setTimeout(() => {
        if (col) col.classList.add('is-name-shown');
        if (rk === 1) {
          launchPodiumConfetti();
          if (opts.onTop1Revealed && top3[0]) opts.onTop1Revealed(top3[0]);
        }
      }, 420));
    }, delay));
    delay += stepGap;
  });
  container._podiumTimers.push(setTimeout(() => {
    if (restWrap) restWrap.classList.add('is-visible');
    if (skipBtn) skipBtn.style.display = 'none';
    if (opts.onComplete) opts.onComplete();
  }, delay + 520));
};