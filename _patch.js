const fs = require('fs');
const path = require('path');

function read(f) { return fs.readFileSync(f, 'utf8'); }
function write(f, c) { fs.writeFileSync(f, c, 'utf8'); }

function replaceExact(file, label, oldStr, newStr) {
  const content = read(file);
  if (!content.includes(oldStr)) {
    throw new Error(`Anchor not found for [${label}] in ${file}`);
  }
  write(file, content.replace(oldStr, newStr));
  console.log(`Patched: ${file} -> ${label}`);
}

function replaceIfNotYet(file, label, marker, oldStr, newStr) {
  const content = read(file);
  if (content.includes(marker)) {
    console.log(`Already present: ${file} -> ${label}`);
    return;
  }
  replaceExact(file, label, oldStr, newStr);
}

// 1. server.js: Block teacher DMs to temporary (unverified) students
replaceIfNotYet(
  'server.js',
  'block DMs to temporary students',
  'Cannot send direct messages to temporary students.',
`      const studentId = ws.meta.sns in initCustomSelect
replaceIfNotYet(
  'public/js/common.js',
  'custom select disabled options',
  "btn.classList.contains('is-disabled')",
`    const opts = Array.from(selectEl.options);
    const sel = opts.find(o => o.value === selectEl.value) || opts[0];
    trigger.querySelector('.custom-select-label').textContent = sel ? sel.textContent : '';
    trigger.disabled = Boolean(selectEl.disabled);
    if (isCompact) {
      trigger.classList.toggle('is-dm', Boolean(selectEl.value));
    }
    menu.innerHTML = opts.map(o => \`
      <button type="button" class="custom-select-option \${o.value === selectEl.value ? 'selected' : ''}" data-val="\${escapeHtml(o.value)}">
        <span>\${escapeHtml(o.textContent)}</span>
        \${o.value === selectEl.value ? '<span>&#10003;</span>' : ''}
      </button>
    \`).join('');
    menu.querySelectorAll('.custom-select-option').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        selectEl.value = btn.dataset.val;
        closeMenu();
        sync();
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });`,
`    const opts = Array.from(selectEl.options);
    let sel = opts.find(o => o.value === selectEl.value && !o.disabled);
    if (!sel) {
      sel = opts.find(o => !o.disabled) || opts[0];
      if (sel && selectEl.value !== sel.value) selectEl.value = sel.value;
    }
    trigger.querySelector('.custom-select-label').textContent = sel ? sel.textContent : '';
    trigger.disabled = Boolean(selectEl.disabled);
    if (isCompact) {
      trigger.classList.toggle('is-dm', Boolean(selectEl.value));
    }
    menu.innerHTML = opts.map(o => \`
      <button type="button" class="custom-select-option \${o.value === selectEl.value ? 'selected' : ''} \${o.disabled ? 'is-disabled' : ''}" data-val="\${escapeHtml(o.value)}" \${o.disabled ? 'disabled aria-disabled="true"' : ''}>
        <span>\${escapeHtml(o.textContent)}</span>
        \${o.value === selectEl.value && !o.disabled ? '<span>&#10003;</span>' : ''}
      </button>
    \`).join('');
    menu.querySelectorAll('.custom-select-option').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        if (btn.disabled || btn.classList.contains('is-disabled')) return;
        selectEl.value = btn.dataset.val;
        closeMenu();
        sync();
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });`
);

// 3. public/js/common.js: Upgraded Mascot Companion Engine (with lb_rise / lb_dip / lb_podium)
{
  const cjs = read('public/js/common.js');
  const startIdx = cjs.indexOf('function initMascotCompanion()');
  const endMarker = cjs.indexOf('// NOOR-O AI Chatbot');
  if (startIdx === -1 || endMarker === -1) {
    throw new Error('Could not locate initMascotCompanion block in public/js/common.js');
  }
  const newMascotFn = `function initMascotCompanion() {
  if (document.getElementById('mascotWidget') || !document.body) return;

  const mascotEl = document.createElement('div');
  mascotEl.id = 'mascotWidget';
  mascotEl.className = 'mascot-container';
  mascotEl.innerHTML = \`
    <div class="mascot-avatar" id="mascotAvatar" role="button" tabindex="0" aria-label="NOOR-O companion">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <path d="M50 15 C28 15 20 32 20 54 C20 74 32 85 50 85 C68 85 80 74 80 54 C80 32 72 15 50 15 Z" fill="#ffffff" stroke="#09090b" stroke-width="5"/>
        <circle cx="38" cy="48" r="5" fill="#09090b"/>
        <circle cx="62" cy="48" r="5" fill="#09090b"/>
        <circle cx="40" cy="46" r="1.5" fill="#ffffff"/>
        <circle cx="64" cy="46" r="1.5" fill="#ffffff"/>
        <path d="M46 58 Q50 63 54 58" stroke="#09090b" stroke-width="4" stroke-linecap="round" fill="none"/>
        <ellipse cx="32" cy="55" rx="3" ry="1.5" fill="#d4d4d8"/>
        <ellipse cx="68" cy="55" rx="3" ry="1.5" fill="#d4d4d8"/>
      </svg>
    </div>
    <div class="mascot-bubble" id="mascotBubble">
      <span id="mascotText"></span>
    </div>
  \`;
  document.body.appendChild(mascotEl);

  const avatar = document.getElementById('mascotAvatar');
  const bubble = document.getElementById('mascotBubble');
  const textEl = document.getElementById('mascotText');

  let bubbleTimer = null;
  let hopTimer = null;
  let sessionActive = false;
  let lastMsg = '';
  let lastMsgAt = 0;
  const seenKeys = new Set();
  const lastPickedByEvent = {};

  const POOLS = {
    lobby: [
      "Warming up! Stay sharp.",
      "Lock in—it's almost go time!",
      "Take a breath, you've got this!",
      "Eyes on the screen, fingers ready!",
      "Ready to climb to #1?"
    ],
    double_anim: [
      "DOUBLE POINTS! Make it count!",
      "2x points incoming—focus up!",
      "Big points on the line right now!",
      "Clutch round! 2x multiplier active!"
    ],
    question: [
      "Read carefully, then strike!",
      "Speed + accuracy = big points!",
      "Trust your gut!",
      "You know this one—let's go!",
      "Quick eyes, steady tap!",
      "Stay sharp—clock's ticking!"
    ],
    speed_fast: [
      "Whoa, lightning fast!",
      "Speedy reflexes! Instant lock-in!",
      "Blink and you'd miss that speed!",
      "Zero hesitation—love the confidence!",
      "Rocket fingers! Let's see how it lands!"
    ],
    speed_clutch: [
      "Phew! Right before the buzzer!",
      "Clutch last-second lock-in!",
      "Just in the nick of time!",
      "Buzzer-beater! Heart racing!",
      "Saved it at the final second!"
    ],
    speed_steady: [
      "Taking time to think it through—smart!",
      "Steady and thoughtful pacing!",
      "Solid focus! Fingers crossed...",
      "Answer locked! Let's see the reveal!",
      "Measured and calm—nice!"
    ],
    correct: [
      "Boom! Spot on!",
      "Clean hit! Keep that rolling!",
      "Nailed it! Big points!",
      "Too easy for you!",
      "Sharp! Right on the money!",
      "Bullseye! Great read!"
    ],
    streak: [
      "On fire! {streak} in a row!",
      "Unstoppable! {streak}-question streak!",
      "Pure momentum—{streak} straight!",
      "{streak}x streak! Nobody's catching you!",
      "Heating up! {streak} correct back-to-back!"
    ],
    wrong: [
      "Shake it off—next one's yours!",
      "Tough round! Bounce back strong.",
      "Keep your head up, lots of game left!",
      "Learning moment—get 'em on the next!",
      "Reset and lock in for the comeback!"
    ],
    timeout: [
      "Time flew! Ready up for the next!",
      "Too close! Catch the next one early.",
      "Clock won that round—strike faster next!"
    ],
    lb_rise: [
      "Point boost! +{delta} pts—up to #{rank}!",
      "On the rise! #{rank} with +{delta} pts!",
      "Climbing! +{delta} pts added—now #{rank}!",
      "Momentum building! +{delta} pts, holding #{rank}!"
    ],
    lb_podium: [
      "Top 3 energy! Holding #{rank} (+{delta} pts)!",
      "Podium spot #{rank}! +{delta} pts—defend it!",
      "Leading the pack at #{rank} (+{delta} pts)!",
      "Stay sharp—you're #{rank} on the podium!"
    ],
    lb_dip: [
      "Dipped to #{rank}—next round is yours!",
      "Slipped in the standings (#{rank})—lock in for a comeback!",
      "No rise that round at #{rank}—bounce back on the next!",
      "Tough dip to #{rank}! One big answer flips this!"
    ],
    end_great: [
      "Phenomenal work! What a performance!",
      "Crushed it! Elite accuracy!",
      "Masterclass! GG!",
      "Unbelievable run—be proud of that score!"
    ],
    end_good: [
      "Solid effort! Close to perfection!",
      "Nice job! One step closer to 100%!",
      "Good game—review a couple misses and dominate next time!",
      "Strong showing! Keep building on it!"
    ],
    end_try: [
      "Good try! Review your misses and bounce back stronger!",
      "Every round teaches something—next match is yours!",
      "Shake it off! Check the missed questions and run it back!",
      "Keep practicing—your comeback starts next game!"
    ],
    tap: [
      "You've got this!",
      "Stay locked in!",
      "Believe in the comeback!",
      "Fast fingers win rounds!",
      "Focus beats luck!"
    ]
  };

  function pickLine(event, data = {}) {
    const list = POOLS[event] || POOLS.tap;
    let idx = Math.floor(Math.random() * list.length);
    if (list.length > 1 && idx === lastPickedByEvent[event]) {
      idx = (idx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
    }
    lastPickedByEvent[event] = idx;
    return list[idx]
      .replace(/\\{streak\\}/g, String(data.streak || 2))
      .replace(/\\{rank\\}/g, String(data.rank || 1))
      .replace(/\\{delta\\}/g, String(data.delta || 0))
      .replace(/\\{points\\}/g, String(data.points || 0));
  }

  function triggerHop() {
    if (isAnimationsDisabled()) return;
    avatar.classList.remove('is-talking');
    void avatar.offsetWidth;
    avatar.classList.add('is-talking');
    clearTimeout(hopTimer);
    hopTimer = setTimeout(() => avatar.classList.remove('is-talking'), 450);
  }

  function hideBubble() {
    clearTimeout(bubbleTimer);
    bubble.classList.remove('show');
  }

  function setVisible(show) {
    sessionActive = Boolean(show);
    const isHiddenPref = localStorage.getItem('hideMascot') === '1';
    if (!sessionActive || isHiddenPref) {
      mascotEl.classList.remove('visible');
      mascotEl.classList.add('hidden');
      hideBubble();
    } else {
      mascotEl.classList.add('visible');
      mascotEl.classList.remove('hidden');
    }
  }

  function say(msg, duration = 3800, opts = {}) {
    if (localStorage.getItem('hideMascot') === '1') return false;
    if (!sessionActive && !opts.forceShow) return false;
    const clean = String(msg || '').trim();
    if (!clean) return false;

    if (opts.key) {
      if (seenKeys.has(opts.key)) return false;
      seenKeys.add(opts.key);
      if (seenKeys.size > 150) {
        const first = seenKeys.values().next().value;
        seenKeys.delete(first);
      }
    }

    const now = Date.now();
    const cooldown = opts.cooldown !== undefined ? opts.cooldown : 8000;
    if (!opts.force && clean === lastMsg && (now - lastMsgAt) < cooldown) {
      return false;
    }

    lastMsg = clean;
    lastMsgAt = now;
    mascotEl.classList.add('visible');
    mascotEl.classList.remove('hidden');
    textEl.textContent = clean;
    bubble.classList.add('show');
    triggerHop();

    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => bubble.classList.remove('show'), duration);
    return true;
  }

  function react(event, data = {}, duration = 3800) {
    if (data && data.key && seenKeys.has(data.key)) return false;
    const line = pickLine(event, data);
    return say(line, duration, {
      key: data ? data.key : undefined,
      force: Boolean(data && data.force),
      cooldown: (data && data.cooldown !== undefined) ? data.cooldown : 3500
    });
  }

  function resetSession() {
    seenKeys.clear();
    lastMsg = '';
    lastMsgAt = 0;
    hideBubble();
  }

  bubble.addEventListener('click', e => {
    e.stopPropagation();
    hideBubble();
  });

  avatar.addEventListener('click', e => {
    e.stopPropagation();
    if (!sessionActive) return;
    if (bubble.classList.contains('show')) hideBubble();
    else react('tap', { force: true, cooldown: 0 }, 3000);
  });

  avatar.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      avatar.click();
    }
  });

  window.__mascot = { setVisible, say, react, hideBubble, resetSession };
}

if (document.body) initMascotCompanion();
else document.addEventListener('DOMContentLoaded', () => initMascotCompanion());

`;
  write('public/js/common.js', cjs.slice(0, startIdx) + newMascotFn + cjs.slice(endMarker));
  console.log('Patched: public/js/common.js -> mascot companion engine');
}

// 4. public/js/common.js: Smooth uniform GPU fade+scale fullscreen transition (no FLIP text stretch)
{
  const cjs = read('public/js/common.js');
  const fsStart = cjs.indexOf('  function clearInlineFlip()');
  const fsEnd = cjs.indexOf('  function closePanelSmooth(');
  if (fsStart !== -1 && fsEnd !== -1) {
    const smoothFs = `  function clearInlineFlip() {
    clearTimeout(flipTimer);
    panel.style.transition = '';
    panel.style.opacity = '';
    panel.style.transform = '';
    panel.style.transformOrigin = '';
  }

  function toggleFullscreenAnimated() {
    clearInlineFlip();
    const nextFs = !isFullscreen;
    const applyState = () => {
      isFullscreen = nextFs;
      if (isFullscreen && window.innerWidth > 720) {
        sidebarCollapsed = false;
        panel.classList.remove('sidebar-collapsed');
      }
      syncFullscreenUI();
      msgsEl.scrollTop = msgsEl.scrollHeight;
    };

    if (isAnimationsDisabled()) {
      applyState();
      return;
    }

    panel.style.transition = 'opacity 0.11s ease, transform 0.11s ease';
    patrast fix',
  '.live-choice-btn.selected .choice-letter',
`.live-choice-btn.selected { background: var(--accent) !important; border-color: var(--accent) !important; }
.live-choice-btn.selected span, .live-choice-btn.selected div { color: var(--accent-text) !important; }`,
`.live-choice-btn.selected { background: var(--accent) !important; border-color: var(--accent) !important; }
.live-choice-btn.selected span, .live-choice-btn.selected div { color: var(--accent-text) !important; }
.live-choice-btn.selected .choice-letter { background: var(--accent-text) !important; color: var(--accent) !important; }`
);

replaceIfNotYet(
  'public/css/style.css',
  'disabled custom select option style',
  '.custom-select-option.is-disabled',
`.custom-select-option.selected { background: var(--accent); color: var(--accent-text); }`,
`.custom-select-option.selected { background: var(--accent); color: var(--accent-text); }
.custom-select-option.is-disabled,
.custom-select-option:disabled { opacity: 0.45; color: var(--text-muted); cursor: not-allowed; background: transparent !important; transform: none !important; }`
);

replaceIfNotYet(
  'public/css/style.css',
  'disabled chat input bar style',
  '.chat-input-bar.is-disabled',
`.chat-input-bar:focus-within { border-color: var(--text); box-shadow: 0 0 0 3px var(--focus-ring); background: var(--surface); }`,
`.chat-input-bar:focus-within { border-color: var(--text); box-shadow: 0 0 0 3px var(--focus-ring); background: var(--surface); }
.chat-input-bar.is-disabled,
.chat-input-bar:has(textarea:disabled) { opacity: 0.55; background: var(--bg); border-color: var(--border); cursor: not-allowed; }
.chat-input-bar.is-disabled textarea,
.chat-input-bar textarea:disabled { cursor: not-allowed; color: var(--text-muted); }`
);

{
  let css = read('public/css/style.css');
  // Smooth animated NOOR-O AI sidebar & containment
  if (!css.includes('contain: layout style;') && css.includes('.noor-ai-panel {')) {
    css = css.replace(
      '.noor-ai-panel {\n  position: fixed;',
      '.noor-ai-panel {\n  contain: layout style;\n  position: fixed;'
    );
  }
  if (!css.includes('transition: width 0.22s var(--ease)') && css.includes('.noor-ai-panel.is-fullscreen.sidebar-collapsed .noor-ai-sidebar')) {
    css = css.replace(
`.noor-ai-sidebar {
  width: 15.5rem;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  display: none;
  flex-direction: column;
  padding: 0.55rem;
  gap: 0.45rem;
  flex-shrink: 0;
  min-height: 0;
}
.noor-ai-panel.is-fullscreen .noor-ai-sidebar {
  display: flex;
}
.noor-ai-panel.is-fullscreen.sidebar-collapsed .noor-ai-sidebar {
  display: none !important;
}
@media (max-width: 720px) {
  .noor-ai-panel.is-fullscreen .noor-ai-sidebar {
    position: absolute;
    inset: 0 auto 0 0;
    width: min(16.5rem, 82vw);
    z-index: 10;
    box-shadow: var(--shadow-lg);
  }
}`,
`.noor-ai-sidebar {
  width: 15.5rem;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  display: none;
  flex-direction: column;
  padding: 0.55rem;
  gap: 0.45rem;
  flex-shrink: 0;
  min-height: 0;
  overflow: hidden;
  transition: width 0.22s var(--ease), padding 0.22s var(--ease), opacity 0.18s ease, transform 0.22s var(--ease), border-width 0.22s ease;
}
.noor-ai-panel.is-fullscreen .noor-ai-sidebar {
  display: flex;
  opacity: 1;
}
.noor-ai-panel.is-fullscreen.sidebar-collapsed .noor-ai-sidebar {
  width: 0;
  padding-left: 0;
  padding-right: 0;
  border-width: 0;
  opacity: 0;
  pointer-events: none;
}
@media (max-width: 720px) {
  .noor-ai-panel.is-fullscreen .noor-ai-sidebar {
    position: absolute;
    inset: 0 auto 0 0;
    width: min(16.5rem, 82vw);
    z-index: 10;
    box-shadow: var(--shadow-lg);
    transform: translate3d(0, 0, 0);
  }
  .noor-ai-panel.is-fullscreen.sidebar-collapsed .noor-ai-sidebar {
    width: min(16.5rem, 82vw);
    padding: 0.55rem;
    border-width: 1px;
    opacity: 0;
    transform: translate3d(-108%, 0, 0);
    pointer-events: none;
  }
}`
    );
  }
  // Smooth mascot CSS block
  if (!css.includes('@keyframes mascotHop')) {
    const mStart = css.indexOf('.mascot-container {');
    const mEnd = css.indexOf('/* NOOR-O AI Floating Action Button */');
    if (mStart === -1 || mEnd === -1) throw new Error('Could not find mascot CSS block in style.css');
    const smoothMascotCss = `.mascot-container {
  position: fixed;
  bottom: calc(5.2rem * var(--ui-scale));
  left: calc(1rem * var(--ui-scale));
  z-index: 45;
  display: flex;
  align-items: flex-end;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translate3d(0, 16px, 0) scale(0.9);
  transform-origin: bottom left;
  transition: transform 0.26s var(--ease), opacity 0.2s ease, visibility 0s linear 0.26s;
}
.mascot-container.visible {
  opacity: 1;
  visibility: visible;
  transform: translate3d(0, 0, 0) scale(1);
  transition: transform 0.26s var(--ease), opacity 0.2s ease, visibility 0s;
}
.mascot-container.hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translate3d(0, 16px, 0) scale(0.9);
}
@media (max-width: 900px) {
  body:has(.site-footer:not(.minimized)) .mascot-container {
    bottom: calc(7.6rem + 0.4rem * var(--ui-scale));
  }
}
.mascot-avatar {
  width: calc(5.6rem * var(--ui-scale));
  height: calc(5.6rem * var(--ui-scale));
  border-radius: 50%;
  background: var(--surface);
  border: calc(3px * var(--ui-scale)) solid var(--text);
  box-shadow: var(--shadow-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  cursor: pointer;
  position: relative;
  flex-shrink: 0;
  transition: transform 0.16s var(--ease);
}
.mascot-avatar:active { transform: scale(0.92); }
.mascot-avatar.is-talking { animation: mascotHop 0.42s var(--ease); }
@keyframes mascotHop {
  0% { transform: translateY(0) scale(1); }
  35% { transform: translateY(-7px) scale(1.06) rotate(-4deg); }
  70% { transform: translateY(1px) scale(0.98) rotate(2deg); }
  100% { transform: translateY(0) scale(1) rotate(0deg); }
}
.mascot-avatar svg { width: calc(4rem * var(--ui-scale)); height: calc(4rem * var(--ui-scale)); fill: currentColor; }
.mascot-bubble {
  position: absolute;
  bottom: calc(100% - (1.05rem * var(--ui-scale)));
  left: calc(100% - (0.5rem * var(--ui-scale)));
  width: max-content;
  max-width: min(calc(18.5rem * var(--ui-scale)), calc(100vw - 8rem));
  background: var(--surface);
  color: var(--text);
  border: calc(2px * var(--ui-scale)) solid var(--text);
  border-radius: calc(1.2rem * var(--ui-scale)) calc(1.2rem * var(--ui-scale)) calc(1.2rem * var(--ui-scale)) calc(0.25rem * var(--ui-scale));
  padding: calc(0.68rem * var(--ui-scale)) calc(1.05rem * var(--ui-scale));
  font-size: calc(0.92rem * var(--ui-scale));
  font-weight: 700;
  line-height: 1.35;
  word-break: break-word;
  box-shadow: var(--shadow-lg);
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transform: translate3d(-8px, 10px, 0) scale(0.92);
  transform-origin: bottom left;
  transition: opacity 0.2s var(--ease), transform 0.2s var(--ease), visibility 0s linear 0.2s;
  cursor: pointer;
}
.mascot-bubble.show {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translate3d(0, 0, 0) scale(1);
  transition: opacity 0.2s var(--ease), transform 0.2s var(--ease), visibility 0s;
}

`;
    css = css.slice(0, mStart) + smoothMascotCss + css.slice(mEnd);
  }
  write('public/css/style.css', css);
  console.log('Patched: public/css/style.css -> smooth sidebar, fullscreen, and mascot');
}

// 6. public/host.html: Label (temp), disable temp students in dropdown, guard sendHostChat
replaceIfNotYet(
  'public/host.html',
  'guard sendHostChat against temp DMs',
  'Cannot send direct messages to temporary students.',
`    function sendHostChat() {
      const txt = htChatInput.value.trim().slice(0, 350);
      if (!txt || !currentState || (currentState.challengeType !== 'quiz' && (currentState.status === 'question' || currentState.status === 'double_anim'))) return;
      sock.send('chat_message', {
        senderName: teacherName,
        text: txt,
        targetStudentId: chatRecipientSelect.value || null
      });
      htChatInput.value = '';
      htChatInput.style.height = 'auto';
      htChatCounter.style.display = 'none';
    }`,
`    function sendHostChat() {
      const txt = htChatInput.value.trim().slice(0, 350);
      if (!txt || !currentState || (currentState.challengeType !== 'quiz' && (currentState.status === 'question' || currentState.status === 'double_anim'))) return;
      const targetId = chatRecipientSelect.value || null;
      if (targetId) {
        const targetP = (currentState.participants || []).find(p => p.id === targetId);
        if (!targetP || !targetP.verified) {
          showToast('Cannot send direct messages to temporary students.', true);
          chatRecipientSelect.value = '';
          syncChatRecipients();
          return;
        }
      }
      sock.send('chat_message', {
        senderName: teacherName,
        text: txt,
        targetStudentId: targetId
      });
      htChatInput.value = '';
      htChatInput.style.height = 'auto';
      htChatCounter.style.display = 'none';
    }`
);

replaceIfNotYet(
  'public/host.html',
  'label and disable temp students in recipient dropdown',
  '(temp)',
`    function syncChatRecipients() {
      if (!currentState) return;
      const prevVal = chatRecipientSelect.value;
      const active = (currentState.participants || []).filter(p => !p.disconnected);
      chatRecipientSelect.innerHTML = '<option value="">Everyone</option>' +
        active.map(p => \`<option value="\${escapeHtml(p.id)}">\${escapeHtml(p.name)}</option>\`).join('');
      if (prevVal && active.some(p => p.id === prevVal)) {
        chatRecipientSelect.value = prevVal;
      } else {
        chatRecipientSelect.value = '';
        htChatInput.placeholder = 'Message everyone...';
      }
      initCustomSelect(chatRecipientSelect, { compact: true });
    }`,
`    function syncChatRecipients() {
      if (!currentState) return;
      const prevVal = chatRecipientSelect.value;
      const active = (currentState.participants || []).filter(p => !p.disconnected);
      chatRecipientSelect.innerHTML = '<option value="">Everyone</option>' +
        active.map(p => \`<option value="\${escapeHtml(p.id)}" \${p.verified ? '' : 'disabled'}>\${escapeHtml(p.name)}\${p.verified ? '' : ' (temp)'}</option>\`).join('');
      if (prevVal && active.some(p => p.id === prevVal && p.verified)) {
        chatRecipientSelect.value = prevVal;
      } else {
        chatRecipientSelect.value = '';
        htChatInput.placeholder = 'Message everyone...';
      }
      initCustomSelect(chatRecipientSelect, { compact: true });
    }`
);

// 7. public/student.html: Mascot engine hooks + leaderboard rise/dip toasts + read-only temp chat
replaceIfNotYet(
  'public/student.html',
  'mascot remarks & streak/points tracking',
  'mascotPrevPoints',
`    function pickRandom(arr) {
      return arr[Math.floor(Math.random() * arr.length)];
    }

    function mascotRemarkForSpeed(timeLeft, duration) {
      if (!window.__mascot) return;
      const dur = Math.max(1, Number(duration) || 20);
      const elapsed = Math.max(0, dur - (Number(timeLeft) || 0));
      const ratio = elapsed / dur;
      if (timeLeft <= 3 || ratio >= 0.8) {
        window.__mascot.say(pickRandom([
          "Phew! Right before the buzzer!",
          "Clutch last-second lock-in!",
          "Just in the nick of time!"
        ]));
      } else if (ratio <= 0.25 || elapsed <= 3.5) {
        window.__mascot.say(pickRandom([
          "Whoa, lightning fast!",
          "Speedy reflexes! Instant answer!",
          "Locked in at full speed!"
        ]));
      } else {
        window.__mascot.say(pickRandom([
          "Taking time to think it through—smart!",
          "Steady and thoughtful pacing!",
          "Solid focus! Let's see how you did!"
        ]));
      }
    }

    function mascotRemarkForResult(isCorrect, hadChoice) {
      if (!window.__mascot) return;
      if (isCorrect) {
        window.__mascot.say(pickRandom([
          "Spot on! Keep up the streak!",
          "Nailed it! Brilliant!",
          "Bullseye! You're on fire!"
        ]));
      } else if (!hadChoice) {
        window.__mascot.say(pickRandom([
          "Time slipped away! Watch the clock!",
          "Too slow on that one—stay sharp!"
        ]));
      } else {
        window.__mascot.say(pickRandom([
          "Not quite—study that one harder!",
          "Oops! You'll get the next one!",
          "Keep pushing! Learn from this miss!"
        ]));
      }
    }

    function mascotRemarkForEnd(correctCount, totalQuestions) {
      if (!window.__mascot) return;
      const total = Math.max(1, Number(totalQuestions) || 1);
      const acc = (Number(correctCount) || 0) / total;
      if (acc >= 0.8) {
        window.__mascot.say("Phenomenal work! Keep up the great momentum!", 5500);
      } else if (acc >= 0.5) {
        window.__mascot.say("Good effort! Keep practicing to get 100%!", 5500);
      } else {
        window.__mascot.say("Study harder! Review your mistakes and bounce back!", 5500);
      }
    }`,
`    let mascotStreak = 0;
    let mascotPrevRank = null;
    let mascotPrevPoints = null;
    let mascotActiveSessionId = '';

    function resetMascotTracking() {
      mascotStreak = 0;
      mascotPrevRank = null;
      mascotPrevPoints = null;
      mascotActiveSessionId = '';
      if (window.__mascot && window.__mascot.resetSession) window.__mascot.resetSession();
    }

    function mascotRemarkForSpeed(timeLeft, duration, key) {
      if (!window.__mascot || !window.__mascot.react) return;
      const dur = Math.max(1, Number(duration) || 20);
      const elapsed = Math.max(0, dur - (Number(timeLeft) || 0));
      const ratio = elapsed / dur;
      if (timeLeft <= 3 || ratio >= 0.8) {
        window.__mascot.react('speed_clutch', { key, force: true });
      } else if (ratio <= 0.25 || elapsed <= 3.5) {
        window.__mascot.react('speed_fast', { key, force: true });
      } else {
        window.__mascot.react('speed_steady', { key, force: true });
      }
    }

    function mascotRemarkForResult(isCorrect, hadChoice, key) {
      if (!window.__mascot || !window.__mascot.react) return;
      if (isCorrect) {
        mascotStreak += 1;
        if (mascotStreak >= 2) {
          window.__mascot.react('streak', { streak: mascotStreak, key, force: true }, 4200);
        } else {
          window.__mascot.react('correct', { key, force: true });
        }
      } else {
        mascotStreak = 0;
        if (!hadChoice) {
          window.__mascot.react('timeout', { key, force: true });
        } else {
          window.__mascot.react('wrong', { key, force: true });
        }
      }
    }

    function mascotRemarkForEnd(correctCount, totalQuestions, key) {
      if (!window.__mascot || !window.__mascot.react) return;
      const total = Math.max(1, Number(totalQuestions) || 1);
      const acc = (Number(correctCount) || 0) / total;
      if (acc >= 0.8) {
        window.__mascot.react('end_great', { key, force: true }, 5500);
      } else if (acc >= 0.5) {
        window.__mascot.react('end_good', { key, force: true }, 5500);
      } else {
        window.__mascot.react('end_try', { key, force: true }, 5500);
      }
    }`
);

replaceIfNotYet(
  'public/student.html',
  'solo speed remark key 1',
  'solo_spd_',
`              const elapsedSec = (performance.now() - soloQuestionStartMs) / 1000;
              const dur = Number(q.duration) || 20;
              mascotRemarkForSpeed(Math.max(0, dur - elapsedSec), dur);`,
`              const elapsedSec = (performance.now() - soloQuestionStartMs) / 1000;
              const dur = Number(q.duration) || 20;
              mascotRemarkForSpeed(Math.max(0, dur - elapsedSec), dur, \`solo_spd_\${soloSession.challengeId}_\${soloSession.currentIndex}\`);`
);

replaceIfNotYet(
  'public/student.html',
  'solo speed remark key 2',
  'solo_mspd_',
`          if (!isQuiz && q.isMultiple) {
            const elapsedSec = (performance.now() - soloQuestionStartMs) / 1000;
            const dur = Number(q.duration) || 20;
            mascotRemarkForSpeed(Math.max(0, dur - elapsedSec), dur);
          }`,
`          if (!isQuiz && q.isMultiple) {
            const elapsedSec = (performance.now() - soloQuestionStartMs) / 1000;
            const dur = Number(q.duration) || 20;
            mascotRemarkForSpeed(Math.max(0, dur - elapsedSec), dur, \`solo_mspd_\${soloSession.challengeId}_\${soloSession.currentIndex}\`);
          }`
);

replaceIfNotYet(
  'public/student.html',
  'remove duplicate solo end remark',
  'solo_end_removed_dup',
`          renderStudentGame();
          if (finishedState.challengeType !== 'quiz') {
            mascotRemarkForEnd(d.correctCount, d.totalQuestions);
          }`,
`          // solo_end_removed_dup: handled once in renderStudentGame()
          renderStudentGame();`
);

replaceIfNotYet(
  'public/student.html',
  'temp student read-only chat state',
  'canOpenChat',
`      const isVerified = Boolean(studentState.canChat);
      const isQuiz = studentState.challengeType === 'quiz';
      const isQuestionPhase = studentState.status === 'question' || studentState.status === 'double_anim';
      const canChat = isVerified && (isQuiz || !isQuestionPhase);

      if (!canChat) studentChatPanel.classList.remove('open');
      if (cBtn) {
        cBtn.disabled = !canChat;
        cBtn.title = !isVerified
          ? 'Chat disabled for non-verified accounts'
          : (isQuestionPhase ? 'Chat minimized during active question' : 'Open Chat');
      }

      stChatInput.disabled = !canChat;
      stSendChatBtn.disabled = !canChat;
      stChatInput.placeholder = !isVerified
        ? 'Chat disabled for non-verified accounts'
        : (canChat ? 'Message teacher...' : 'Chat disabled during active question...');`,
`      const isVerified = Boolean(studentState.canChat);
      const isQuiz = studentState.challengeType === 'quiz';
      const isQuestionPhase = studentState.status === 'question' || studentState.status === 'double_anim';
      const canOpenChat = isQuiz || !isQuestionPhase;
      const canSendChat = isVerified && canOpenChat;

      if (!canOpenChat) studentChatPanel.classList.remove('open');
      if (cBtn) {
        cBtn.disabled = !canOpenChat;
        cBtn.title = !canOpenChat
          ? 'Chat minimized during active question'
          : (isVerified ? 'Open Chat' : 'View Chat (Read-only for temporary students)');
      }

      stChatInput.disabled = !canSendChat;
      stSendChatBtn.disabled = !canSendChat;
      const stChatBar = stChatInput.closest('.chat-input-bar');
      if (stChatBar) stChatBar.classList.toggle('is-disabled', !canSendChat);
      stChatInput.placeholder = !isVerified
        ? 'Sign in with a verified account to send messages'
        : (canSendChat ? 'Message teacher...' : 'Chat disabled during active question...');`
);

replaceIfNotYet(
  'public/student.html',
  'pass finKey to mascotRemarkForEnd',
  'mascotRemarkForEnd(corrCnt, finishedState.totalQuestions, finKey)',
`          mascotRemarkForEnd(corrCnt, finishedState.totalQuestions);`,
`          mascotRemarkForEnd(corrCnt, finishedState.totalQuestions, finKey);`
);

replaceIfNotYet(
  'public/student.html',
  'reset mascot tracking on exit/home',
  'resetMascotTracking();',
`      if (!studentState || !studentState.active || !studentState.joined) {
        if (window.__mascot) window.__mascot.setVisible(false);
        if (window.__noorAi) window.__noorAi.setVisible(true);
        doubleOverlay.classList.remove('active');
        studentExitBtn.style.display = 'none';`,
`      if (!studentState || !studentState.active || !studentState.joined) {
        if (window.__mascot) window.__mascot.setVisible(false);
        resetMascotTracking();
        if (window.__noorAi) window.__noorAi.setVisible(true);
        doubleOverlay.classList.remove('active');
        studentExitBtn.style.display = 'none';`
);

replaceIfNotYet(
  'public/student.html',
  'lobby and double_anim mascot reactions',
  'mascotActiveSessionId !== studentState.sessionId',
`      doubleOverlay.classList.toggle('active', studentState.status === 'double_anim');

      if (studentState.status === 'lobby') {
        gameView.innerHTML = \`
          <div style="text-align:center;padding:1.5rem 0.5rem;">
            <span class="badge badge-live">Connected</span>
            <h2 style="margin:0.9rem 0 0.4rem;">You're in, \${escapeHtml(studentName)}!</h2>
            <p style="color:var(--text-secondary);">Waiting for <strong>\${escapeHtml(studentState.teacherName)}</strong> to start <strong>\${escapeHtml(studentState.challengeName)}</strong>...</p>
            <p style="margin-top:1rem;font-weight:700;">\${studentState.participantCount} participant\${studentState.participantCount === 1 ? '' : 's'} in lobby</p>
          </div>
        \`;
        return;
      }`,
`      if (studentState.sessionId && mascotActiveSessionId !== studentState.sessionId) {
        resetMascotTracking();
        mascotActiveSessionId = studentState.sessionId;
      }

      doubleOverlay.classList.toggle('active', studentState.status === 'double_anim');
      if (!isQuiz && studentState.status === 'double_anim' && window.__mascot && window.__mascot.react) {
        window.__mascot.react('double_anim', { key: \`dbl_\${studentState.sessionId}_\${studentState.questionIndex}\`, force: true }, 2600);
      }

      if (studentState.status === 'lobby') {
        if (!isQuiz && window.__mascot && window.__mascot.react) {
          window.__mascot.react('lobby', { key: \`lobby_\${studentState.sessionId}\` });
        }
        gameView.innerHTML = \`
          <div style="text-align:center;padding:1.5rem 0.5rem;">
            <span class="badge badge-live">Connected</span>
            <h2 style="margin:0.9rem 0 0.4rem;">You're in, \${escapeHtml(studentName)}!</h2>
            <p style="color:var(--text-secondary);">Waiting for <strong>\${escapeHtml(studentState.teacherName)}</strong> to start <strong>\${escapeHtml(studentState.challengeName)}</strong>...</p>
            <p style="margin-top:1rem;font-weight:700;">\${studentState.participantCount} participant\${studentState.participantCount === 1 ? '' : 's'} in lobby</p>
          </div>
        \`;
        return;
      }`
);

replaceIfNotYet(
  'public/student.html',
  'live question & speed keys mascot reactions',
  'live_spd_',
`        if (!answered) {
          if (isMulti) {
            gameView.querySelectorAll('.student-ans-btn').forEach(btn => {
              btn.addEventListener('click', () => {
                const c = btn.dataset.choice;
                if (multiAnswerPicks.includes(c)) multiAnswerPicks = multiAnswerPicks.filter(x => x !== c);
                else if (multiAnswerPicks.length < 3) multiAnswerPicks.push(c);
                else showToast('Maximum 3 answers', true);
                btn.classList.toggle('selected', multiAnswerPicks.includes(c));
              });
            });
            document.getElementById('submitMultiBtn').addEventListener('click', () => {
              if (multiAnswerPicks.length < 2) { showToast('Select at least 2 answers', true); return; }
              mascotRemarkForSpeed(studentState.timeLeft, q.duration);
              sock.send('student_answer', { studentId, choice: multiAnswerPicks });
              multiAnswerPicks = [];
            });
          } else {
            gameView.querySelectorAll('.student-ans-btn').forEach(btn => {
              btn.addEventListener('click', () => {
                mascotRemarkForSpeed(studentState.timeLeft, q.duration);
                sock.send('student_answer', { studentId, choice: btn.dataset.choice });
              });
            });
          }
        }`,
`        if (!answered) {
          if (studentState.status === 'question' && window.__mascot && window.__mascot.react) {
            window.__mascot.react('question', { key: \`q_\${studentState.sessionId}_\${studentState.questionIndex}\` }, 2600);
          }
          if (isMulti) {
            gameView.querySelectorAll('.student-ans-btn').forEach(btn => {
              btn.addEventListener('click', () => {
                const c = btn.dataset.choice;
                if (multiAnswerPicks.includes(c)) multiAnswerPicks = multiAnswerPicks.filter(x => x !== c);
                else if (multiAnswerPicks.length < 3) multiAnswerPicks.push(c);
                else showToast('Maximum 3 answers', true);
                btn.classList.toggle('selected', multiAnswerPicks.includes(c));
              });
            });
            document.getElementById('submitMultiBtn').addEventListener('click', () => {
              if (multiAnswerPicks.length < 2) { showToast('Select at least 2 answers', true); return; }
              mascotRemarkForSpeed(studentState.timeLeft, q.duration, \`live_spd_\${studentState.sessionId}_\${studentState.questionIndex}\`);
              sock.send('student_answer', { studentId, choice: multiAnswerPicks });
              multiAnswerPicks = [];
            });
          } else {
            gameView.querySelectorAll('.student-ans-btn').forEach(btn => {
              btn.addEventListener('click', () => {
                mascotRemarkForSpeed(studentState.timeLeft, q.duration, \`live_spd_\${studentState.sessionId}_\${studentState.questionIndex}\`);
                sock.send('student_answer', { studentId, choice: btn.dataset.choice });
              });
            });
          }
        }`
);

replaceIfNotYet(
  'public/student.html',
  'pass bdKey to mascotRemarkForResult',
  'mascotRemarkForResult(Boolean(res && res.isCorrect), Boolean(res && res.choice), bdKey)',
`          mascotRemarkForResult(Boolean(res && res.isCorrect), Boolean(res && res.choice));`,
`          mascotRemarkForResult(Boolean(res && res.isCorrect), Boolean(res && res.choice), bdKey);`
);

replaceIfNotYet(
  'public/student.html',
  'leaderboard rise/dip mascot reactions',
  'lbMascotKey',
`      if (studentState.status === 'leaderboard') {
        const lb = studentState.leaderboard;
        const me = studentState.me;
        const lbKey = \`\${studentState.questionIndex}_\${lb.top5.map(x => \`\${x.id}:\${x.points}:\${x.disconnected ? 1 : 0}\`).join(',')}\`;`,
`      if (studentState.status === 'leaderboard') {
        const lb = studentState.leaderboard;
        const me = studentState.me;
        const lbKey = \`\${studentState.questionIndex}_\${lb.top5.map(x => \`\${x.id}:\${x.points}:\${x.disconnected ? 1 : 0}\`).join(',')}\`;
        if (!isQuiz && me && window.__mascot && window.__mascot.react) {
          const lbMascotKey = \`lb_\${studentState.sessionId}_\${studentState.questionIndex}\`;
          const curPts = Number(me.points) || 0;
          const prevPts = mascotPrevPoints !== null ? mascotPrevPoints : 0;
          const delta = curPts - prevPts;
          const rankImproved = mascotPrevRank !== null && me.rank < mascotPrevRank;
          const rankDipped = mascotPrevRank !== null && me.rank > mascotPrevRank;

          if (rankDipped || delta <= 0) {
            window.__mascot.react('lb_dip', { rank: me.rank, delta: Math.max(0, delta), key: lbMascotKey, force: true }, 4000);
          } else if (me.rank <= 3 && !rankImproved) {
            window.__mascot.react('lb_podium', { rank: me.rank, delta, key: lbMascotKey, force: true }, 4000);
          } else {
            window.__mascot.react('lb_rise', { rank: me.rank, delta, key: lbMascotKey, force: true }, 4000);
          }
          mascotPrevPoints = curPts;
          mascotPrevRank = me.rank;
        }`
);

replaceIfNotYet(
  'public/student.html',
  'temp students receive public chat notifications & ignore DMs',
  'if (payload.targetStudentId && !(studentState && studentState.canChat)) return;',
`        } else if (type === 'chat_message') {
          studentChatMessages.push({ ...payload, delivered: false });
          renderStudentChatMessages();
          if (payload.isTeacher) {
            if (payload.msgId) sock.send('chat_ack', { msgId: payload.msgId });
            if (studentState && studentState.canChat && !studentChatPanel.classList.contains('open')) {
              unreadChatCount += 1;
              syncChatBadge();
              showToast(\`\${payload.senderName}: \${payload.text.slice(0, 42)}\`);
            }
          }`,
`        } else if (type === 'chat_message') {
          if (payload.targetStudentId && !(studentState && studentState.canChat)) return;
          studentChatMessages.push({ ...payload, delivered: false });
          renderStudentChatMessages();
          if (payload.isTeacher) {
            if (payload.msgId) sock.send('chat_ack', { msgId: payload.msgId });
            if (studentState && studentState.active && studentState.joined && !studentChatPanel.classList.contains('open')) {
              unreadChatCount += 1;
              syncChatBadge();
              showToast(\`\${payload.senderName}: \${payload.text.slice(0, 42)}\`);
            }
          }`
);

// 8. Bump ?v=32 across all HTML pages and sw.js (if present)
for (const f of fs.readdirSync('public').filter(x => x.endsWith('.html'))) {
  const fp = path.join('public', f);
  write(fp, read(fp).replace(/\?v=\d+/g, '?v=32'));
}
if (fs.existsSync('public/sw.js')) {
  const sw = read('public/sw.js').replace(/(['"])([^'"]*?)-v?\d+\1/g, '$1$2-v32$1');
  write('public/sw.js', sw);
}
console.log('Updated all asset versions to ?v=32');
