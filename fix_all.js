const fs = require('fs');
const path = require('path');

function read(f) { return fs.readFileSync(f, 'utf8'); }
function write(f, c) { fs.writeFileSync(f, c, 'utf8'); }

console.log('--- Applying Challenges, NOOR-O & Chat Fixes ---');

// ============================================================================
// 1. server.js: Favicon route + temp user AI 5-prompt limit + block temp DMs
// ============================================================================
let srv = read('server.js');

if (!srv.includes("app.get('/favicon.ico'")) {
  srv = srv.replace(
    "const app = express();",
    "const app = express();\napp.get('/favicon.ico', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'icon-192.png')));"
  );
  console.log('✓ server.js: Added /favicon.ico route matching icon-192.png');
}

if (!srv.includes("tempNoorIpCounts")) {
  const oldAiPost = "app.post('/api/noor/chat', async (req, res) => {";
  const nentId = ws.meta.studentId || null;
      const targetStudentId = (isTeacher && payload && payload.targetStudentId) ? String(payload.targetStudentId) : null;
      const targetName = (isTeacher && targetStudentId && s.participants.has(targetStudentId)) ? s.participants.get(targetStudentId).name : null;
      const msgId = genId('cmsg');`;
  const newDmBlock = `      const studentId = ws.meta.studentId || null;
      const targetStudentId = (isTeacher && payload && payload.targetStudentId) ? String(payload.targetStudentId) : null;
      const targetP = (isTeacher && targetStudentId) ? s.participants.get(targetStudentId) : null;
      if (isTeacher && targetStudentId) {
        if (!targetP) return sendWS(ws, 'error_msg', { message: 'Selected student is not in this session.' });
        if (!targetP.verified) return sendWS(ws, 'error_msg', { message: 'Cannot send direct messages to temporary students.' });
      }
      const targetName = targetP ? targetP.name : null;
      const msgId = genId('cmsg');`;
  if (srv.includes(oldDmBlock)) {
    srv = srv.replace(oldDmBlock, newDmBlock);
    console.log('✓ server.js: Enforced temporary student DM block');
  }
}
write('server.js', srv);

// ============================================================================
// 2. public/css/style.css: Choice letters contrast + disabled options/inputs + smooth mascot/NOOR-O
// ============================================================================
let css = read('public/css/style.css');

if (!css.includes('.live-choice-btn.selected .choice-letter')) {
  css = css.replace(
    `.live-choice-btn.selected span, .live-choice-btn.selected div { color: var(--accent-text) !important; }`,
    `.live-choice-btn.selected span, .live-choice-btn.selected div { color: var(--accent-text) !important; }\n.live-choice-btn.selected .choice-letter { background: var(--accent-text) !important; color: var(--accent) !important; }`
  );
  console.log('✓ style.css: Fixed choice letter badge contrast in selected state');
}

if (!css.includes('.custom-select-option.is-disabled')) {
  css += `
.custom-select-option.is-disabled,
.custom-select-option:disabled { opacity: 0.45 !important; color: var(--text-muted) !important; cursor: not-allowed !important; pointer-events: none !important; background: transparent !important; transform: none !important; }
.chat-input-bar.is-disabled,
.chat-input-bar:has(textarea:disabled) { opacity: 0.55; background: var(--bg); border-color: var(--border); cursor: not-allowed; }
.chat-input-bar.is-disabled textarea,
.chat-input-bar textarea:disabled { cursor: not-allowed; color: var(--text-muted); }
`;
  console.log('✓ style.css: Added disabled styles for select options and chat bar');
}

if (!css.includes('@keyframes mascotHop')) {
  const mStart = css.indexOf('.mascot-container {');
  const mEnd = css.indexOf('/* NOOR-O AI Floating Action Button */');
  if (mStart !== -1 && mEnd !== -1) {
    const smoothMascot = `.mascot-container {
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
    css = css.slice(0, mStart) + smoothMascot + css.slice(mEnd);
    console.log('✓ style.css: Added smooth mascot styles');
  }
}
write('public/css/style.css', css);

// ============================================================================
// 3. public/js/common.js: Disabled options in initCustomSelect + Leaderboard reactions
//    + 5-prompt temp AI enforcement + smooth NOOR-O animation
// ============================================================================
let cjs = read('public/js/common.js');

// 3.1 Custom select disabled option handling
if (!cjs.includes("btn.classList.contains('is-disabled')")) {
  const oldSyncCustom = `    const opts = Array.from(selectEl.options);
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
    });`;

  const newSyncCustom = `    const opts = Array.from(selectEl.options);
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
    });`;

  if (cjs.includes(oldSyncCustom)) {
    cjs = cjs.replace(oldSyncCustom, newSyncCustom);
    console.log('✓ common.js: Supported disabled options in initCustomSelect');
  }
}

// 3.2 Upgraded Mascot Companion Engine with lb_rise and lb_dip
{
  const startIdx = cjs.indexOf('function initMascotCompanion()');
  const endMarker = cjs.indexOf('// NOOR-O AI Chatbot');
  if (startIdx !== -1 && endMarker !== -1) {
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
      "+{delta} pts! Moving up to #{rank}!",
      "Point boost! +{delta} pts—now #{rank}!",
      "Climbing the board! +{delta} pts at #{rank}!",
      "Momentum! +{delta} pts, holding #{rank}!"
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
     {
    const isAuth = Boolean(localStorage.getItem('authToken'));
    const isAccount = localStorage.getItem('studentAuthMode') === 'account';
    if (role === 'teacher' && isAuth) return false;
    if (role === 'student' && isAuth && isAccount) return false;
    const cur = parseInt(localStorage.getItem('noor_temp_ai_prompts') || '0', 10);
    return cur >= 5;
  }

  function checkAndSyncTempLimitUI() {
    if (isTempUserLimitReached()) {
      inputEl.disabled = true;
      sendBtn.disabled = true;
      inputEl.placeholder = 'Sign in to gain access to NOOR-O AI';
    }
  }

  async function sendMessage() {
    if (isTempUserLimitReached()) {
      showToast('Sign in to gain access to NOOR-O AI', true);
      checkAndSyncTempLimitUI();
      return;
    }`;
  cjs = cjs.replace(oldSendMessage, newSendMessage);

  // Increment temp count after successful send
  const oldFetchAi = "      const d = await res.json();";
  const newFetchAi = `      const d = await res.json();
      if (res.status === 403 && d && d.limitReached) {
        localStorage.setItem('noor_temp_ai_prompts', '5');
        checkAndSyncTempLimitUI();
        showToast('Sign in to gain access to NOOR-O AI', true);
      } else if (res.ok) {
        const isAuth = Boolean(localStorage.getItem('authToken'));
        const isAccount = localStorage.getItem('studentAuthMode') === 'account';
        if (!(role === 'teacher' && isAuth) && !(role === 'student' && isAuth && isAccount)) {
          const c = parseInt(localStorage.getItem('noor_temp_ai_prompts') || '0', 10) + 1;
          localStorage.setItem('noor_temp_ai_prompts', String(c));
          if (c >= 5) checkAndSyncTempLimitUI();
        }
      }`;
  cjs = cjs.replace(oldFetchAi, newFetchAi);

  // Run limit check on panel open
  cjs = cjs.replace(
    "    if (opening) {\n      renderMessages();",
    "    if (opening) {\n      checkAndSyncTempLimitUI();\n      renderMessages();"
  );
  console.log('✓ common.js: Enforced 5-prompt temporary limit on NOOR-O AI');
}

// 3.4 Smooth uniform fullscreen transition for NOOR-O
if (cjs.includes("panel.style.transformOrigin = 'top left';")) {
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
    panel.style.opacity = '0';
    panel.style.transform = 'scale(0.96)';

    flipTimer = setTimeout(() => {
      applyState();
      panel.style.transition = 'none';
      panel.style.opacity = '0';
      panel.style.transform = 'scale(0.97)';
      void panel.offsetWidth;
      requestAnimationFrame(() => {
        panel.style.transition = 'opacity 0.2s cubic-bezier(0.22, 1, 0.36, 1), transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)';
        panel.style.opacity = '1';
        panel.style.transform = 'scale(1)';
        flipTimer = setTimeout(clearInlineFlip, 220);
      });
    }, 110);
  }

`;
    cjs = cjs.slice(0, fsStart) + smoothFs + cjs.slice(fsEnd);
    console.log('✓ common.js: Installed smooth uniform fullscreen NOOR-O animation');
  }
}
write('public/js/common.js', cjs);

// ============================================================================
// 4. public/host.html: Label (temp) & disable temp students in dropdown
// ============================================================================
let htm = read('public/host.html');

if (!htm.includes("Cannot send direct messages to temporary students.")) {
  const oldSendHost = `    function sendHostChat() {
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
    }`;

  const newSendHost = `    function sendHostChat() {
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
    }`;
  if (htm.includes(oldSendHost)) htm = htm.replace(oldSendHost, newSendHost);
}

const oldSyncRecipients = `    function syncChatRecipients() {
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
    }`;

const newSyncRecipients = `    function syncChatRecipients() {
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
    }`;

if (htm.includes(oldSyncRecipients)) {
  htm = htm.replace(oldSyncRecipients, newSyncRecipients);
  console.log('✓ host.html: Labelled and disabled temp students in recipient menu');
}
write('public/host.html', htm);

// ============================================================================
// 5. public/student.html: Mascot pacing (no on-tap speed clash) + Leaderboard rise/dip
//    + Read-only temp chat with unread badges
// ============================================================================
let stm = read('public/student.html');

// 5.1 Replace old mascot helper functions with rise/dip tracking
if (!stm.includes("mascotPrevPoints")) {
  const oldMascotHelpers = `    function pickRandom(arr) {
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
    }`;

  const newMascotHelpers = `    let mascotStreak = 0;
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

    function mascotRemarkForResult(isCorrect, hadChoice, key) {
      if (!window.__mascot || !window.__mascot.react) return;
      if (isCorrect) {
        mascotStreak += 1;
        if (mascotStreak >= 2) {
          window.__mascot.react('streak', { streak: mascotStreak, key, force: true }, 3800);
        } else {
          window.__mascot.react('correct', { key, force: true }, 3500);
        }
      } else {
        mascotStreak = 0;
        if (!hadChoice) {
          window.__mascot.react('timeout', { key, force: true }, 3500);
        } else {
          window.__mascot.react('wrong', { key, force: true }, 3500);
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
    }`;

  if (stm.includes(oldMascotHelpers)) {
    stm = stm.replace(oldMascotHelpers, newMascotHelpers);
    console.log('✓ student.html: Updated mascot helpers for accurate Kahoot pacing');
  }
}

// 5.2 Remove jarring on-tap speed toast so it stops flashing over the breakdown
stm = stm.replace(/mascotRemarkForSpeed\([^)]+\);?/g, '/* speed toast clobber removed */');

// 5.3 Chat state: allow temporary students to open chat, receive messages, disable input
if (!stm.includes("canOpenChat")) {
  const oldChatState = `      const isVerified = Boolean(studentState.canChat);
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
        : (canChat ? 'Message teacher...' : 'Chat disabled during active question...');`;

  const newChatState = `      const isVerified = Boolean(studentState.canChat);
      const isQuiz = studentState.challengeType === 'quiz';
      const isQuestionPhase = studentState.status === 'question' || studentState.status === 'double_anim';
      const canOpenChat = isQuiz || !isQuestionPhase;
      const canSendChat = isVerified && canOpenChat;

      if (!canOpenChat) studentChatPanel.classList.remove('open');
      if (cBtn) {
        cBtn.disabled = !canOpenChat;
        cBtn.title = !canOpenChat
          ? 'Chat minimized during active question'
          : (isVerified ? 'Open Chat' : 'Open Chat (Read-only for temporary students)');
      }

      stChatInput.disabled = !canSendChat;
      stSendChatBtn.disabled = !canSendChat;
      const stChatBar = stChatInput.closest('.chat-input-bar');
      if (stChatBar) stChatBar.classList.toggle('is-disabled', !canSendChat);
      stChatInput.placeholder = !isVerified
        ? 'Sign in to send messages...'
        : (canSendChat ? 'Message teacher...' : 'Chat disabled during active question...');`;

  if (stm.includes(oldChatState)) {
    stm = stm.replace(oldChatState, newChatState);
    console.log('✓ student.html: Enabled read-only chat panel for temporary students');
  }
}

// 5.4 Ensure temp students receive chat notifications and toasts
if (!stm.includes("studentChatMessages.push({ ...payload, delivered: false });\n          renderStudentChatMessages();\n          if (payload.isTeacher) {\n            if (payload.msgId) sock.send('chat_ack', { msgId: payload.msgId });\n            if (studentState && studentState.active && !studentChatPanel.classList.contains('open')) {")) {
  const oldChatReceive = `        } else if (type === 'chat_message') {
          studentChatMessages.push({ ...payload, delivered: false });
          renderStudentChatMessages();
          if (payload.isTeacher) {
            if (payload.msgId) sock.send('chat_ack', { msgId: payload.msgId });
            if (studentState && studentState.canChat && !studentChatPanel.classList.contains('open')) {
              unreadChatCount += 1;
              syncChatBadge();
              showToast(\`\${payload.senderName}: \${payload.text.slice(0, 42)}\`);
            }
          }`;

  const newChatReceive = `        } else if (type === 'chat_message') {
          if (payload.targetStudentId && !(studentState && studentState.canChat)) return;
          studentChatMessages.push({ ...payload, delivered: false });
          renderStudentChatMessages();
          if (payload.isTeacher) {
            if (payload.msgId) sock.send('chat_ack', { msgId: payload.msgId });
            if (studentState && studentState.active && !studentChatPanel.classList.contains('open')) {
              unreadChatCount += 1;
              syncChatBadge();
              showToast(\`\${payload.senderName}: \${payload.text.slice(0, 42)}\`);
            }
          }`;
  if (stm.includes(oldChatReceive)) {
    stm = stm.replace(oldChatReceive, newChatReceive);
    console.log('✓ student.html: Fixed chat receiving for temporary students');
  }
}

// 5.5 Leaderboard phase: Dynamic rise / dip toasts
if (!stm.includes("const rankDipped = mascotPrevRank !== null")) {
  const oldLbBlock = `      if (studentState.status === 'leaderboard') {
        const lb = studentState.leaderboard;
        const me = studentState.me;
        const lbKey = \`\${studentState.questionIndex}_\${lb.top5.map(x => \`\${x.id}:\${x.points}:\${x.disconnected ? 1 : 0}\`).join(',')}\`;`;

  const newLbBlock = `      if (studentState.status === 'leaderboard') {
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
        }`;

  if (stm.includes(oldLbBlock)) {
    stm = stm.replace(oldLbBlock, newLbBlock);
    console.log('✓ student.html: Added Leaderboard rise / dip mascot reactions');
  }
}

// 5.6 Breakdown phase: pass unique bdKey so it holds without clashing
if (stm.includes("mascotRemarkForResult(Boolean(res && res.isCorrect), Boolean(res && res.choice));")) {
  stm = stm.replace(
    "mascotRemarkForResult(Boolean(res && res.isCorrect), Boolean(res && res.choice));",
    "mascotRemarkForResult(Boolean(res && res.isCorrect), Boolean(res && res.choice), bdKey);"
  );
}

write('public/student.html', stm);

// ============================================================================
// 6. Update favicon link & bump version (?v=33) across all HTML files
// ============================================================================
for (const f of fs.readdirSync('public').filter(x => x.endsWith('.html'))) {
  const fp = path.join('public', f);
  let h = read(fp);
  h = h.replace(/<link rel="icon"[^>]*>/g, '<link rel="icon" type="image/png" href="/icon-192.png?v=33" />');
  h = h.replace(/\?v=\d+/g, '?v=33');
  write(fp, h);
}
console.log('✓ Updated favicon links and bumped asset version to ?v=33 across all HTML files');

console.log('--- All patches applied successfully ---');
