const fs = require('fs'), vm = require('vm'), path = require('path');

function r(f) { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); }
function w(f, c) { fs.writeFileSync(f, c, 'utf8'); }

console.log('--- [1/6] server.js: Live streaks & Podium data ---');
let srv = r('server.js');

if (!srv.includes('streak: 0')) {
  srv = srv.replace(
    'verified: isVerified, name: cleanName, points: 0, prevPoints: 0,',
    'verified: isVerified, name: cleanName, points: 0, prevPoints: 0, streak: 0,'
  );
}

if (!srv.includes('p.streak = (p.streak || 0) + 1;')) {
  srv = srv.replace(
    /if\s*\(isCorrect\)\s*\{\s*p\.points\s*\+=\s*earned;\s*p\.correctCount\s*\+=\s*1;\s*\}\s*else\s*\{\s*p\.points\s*\+=\s*earned;\s*\}/,
    'if (isCorrect) { p.points += earned; p.correctCount += 1; p.streak = (p.streak || 0) + 1; }\n      else { p.points += earned; p.streak = 0; }'
  );
}

if (!srv.includes('let correctParticipantsCount = 0;')) {
  srv = srv.replace(
    'const counts = { A: 0, B: 0, C: 0, D: 0 };',
    'const counts = { A: 0, B: 0, C: 0, D: 0 };\n  let correctParticipantsCount = 0;'
  );
}

if (!srv.includes('if (ans && ans.isCorrect) correctParticipantsCount++;')) {
  srv = srv.replace(
    /if\s*\(!ans\s*\|\|\s*!ans\.isCorrect\)\s*\{\s*p\.wrongQuestions\.push\(\{/,
    'if (ans && ans.isCorrect) correctParticipantsCount++;\n    if (!ans || !ans.isCorrect) {\n      p.streak = 0;\n      p.wrongQuestions.push({'
  );
}

if (!srv.includes('isQuiz: false, correctCount: correctParticipantsCount')) {
  srv = srv.replace(
    'isQuiz: false, totalParticipants: s.participants.size',
    'isQuiz: false, correctCount: correctParticipantsCount, totalParticipants: s.participants.size'
  );
}

if (!srv.includes('streak: p.streak || 0, disconnected: Boolean(p.disconnected), rank: p.rank')) {
  srv = srv.replace(
    /top5:\s*sorted\.slice\(0,\s*5\)\.map\(p\s*=>\s*\(\{\s*id:\s*p\.id,\s*name:\s*p\.name,\s*prevPoints:\s*p\.prevPoints,\s*points:\s*p\.points,\s*disconnected:\s*Boolean\(p\.disconnected\),\s*rank:\s*p\.rank\s*\}\)\),/,
    'top5: sorted.slice(0, 5).map(p => ({ id: p.id, name: p.name, prevPoints: p.prevPoints, points: p.points, streak: p.streak || 0, disconnected: Boolean(p.disconnected), rank: p.rank })),'
  );
  srv = srv.replace(
    'disconnected: Boolean(p.disconnected), verified: Boolean(p.verified), rank: p.rank,',
    'disconnected: Boolean(p.disconnected), verified: Boolean(p.verified), rank: p.rank, streak: p.streak || 0,'
  );
  srv = srv.replace(
    /me:\s*meRanked\s*\?\s*\{[\s\S]*?rank:\s*meRanked\.rank\s*\}\s*:\s*null/,
    'me: meRanked ? { id: meRanked.id, name: meRanked.name, points: meRanked.points, correctCount: meRanked.correctCount, streak: meRanked.streak || 0, disconnected: Boolean(meRanked.disconnected), rank: meRanked.rank } : null'
  );
}

if (!srv.includes('participants: sorted.map(p => ({ id: p.id, name: p.name, points: p.disconnected ? 0 : p.points')) {
  srv = srv.replace(
    /top5:\s*sorted\.slice\(0,\s*5\)\.map\(p\s*=>\s*\(\{\s*id:\s*p\.id,\s*name:\s*p\.name,\s*points:\s*p\.disconnected\s*\?\s*0\s*:\s*p\.points,\s*correctCount:\s*p\.correctCount,\s*disconnected:\s*Boolean\(p\.disconnected\),\s*rank:\s*p\.rank\s*\}\)\),/,
    'top5: sorted.slice(0, 5).map(p => ({ id: p.id, name: p.name, points: p.disconnected ? 0 : p.points, correctCount: p.correctCount, streak: p.streak || 0, disconnected: Boolean(p.disconnected), rank: p.rank })),\n    participants: sorted.map(p => ({ id: p.id, name: p.name, points: p.disconnected ? 0 : p.points, correctCount: p.correctCount, streak: p.streak || 0, disconnected: Boolean(p.disconnected), rank: p.rank })), focusStreak: sorted.find(p => !p.disconnected && (p.streak || 0) >= 3) || null,'
  );
}

if (!srv.includes("if (s.questionIndex >= s.questions.length - 1) finishLiveSession(s);")) {
  srv = srv.replace(
    "if (s.status === 'breakdown') showLeaderboardPhase(s);",
    "if (s.status === 'breakdown') { if (s.questionIndex >= s.questions.length - 1) finishLiveSession(s); else showLeaderboardPhase(s); }"
  );
}
w('server.js', srv);
console.log('[OK] server.js');

console.log('--- [2/6] public/css/style.css: Streak badges & Podium CSS ---');
let css = r('public/css/style.css');
if (!css.includes('.lb-streak-badge')) {
  css += `
.lb-streak-badge { display: inline-flex; align-items: center; gap: 0.2rem; padding: 0.18rem 0.55rem; border-radius: var(--radius-pill); background: rgba(249,115,22,0.14); color: #ea580c; border: 1px solid rgba(249,115,22,0.38); font-size: 0.76rem; font-weight: 800; line-height: 1.1; white-space: nowrap; flex-shrink: 0; }
html[data-theme="dark"] .lb-streak-badge { background: rgba(251,146,60,0.16); color: #fb923c; border-color: rgba(251,146,60,0.42); }
.podium-stage { position: relative; text-align: center; padding: 0.4rem 0 0.2rem; overflow: hidden; }
.podium-header { display: flex; flex-direction: column; align-items: center; gap: 0.4rem; margin-bottom: 1.1rem; }
.podium-title-pill { display: inline-block; padding: 0.42rem 1.15rem; border-radius: var(--radius-pill); background: var(--accent); color: var(--accent-text); font-weight: 800; font-size: 1.05rem; }
.podium-sub-pill { display: inline-block; padding: 0.24rem 0.85rem; border-radius: var(--radius-pill); background: var(--surface-2); border: 1px solid var(--border-strong); color: var(--text-secondary); font-weight: 700; font-size: 0.8rem; }
.podium-skip-btn { position: absolute; top: 0.25rem; right: 0.25rem; z-index: 4; }
.podium-pillars { position: relative; display: flex; align-items: flex-end; justify-content: center; gap: clamp(0.45rem, 2vw, 1.15rem); min-height: 17.5rem; padding: 2.2rem 0.35rem 0; margin: 0 auto 1.25rem; max-width: 40rem; }
.podium-col { flex: 1 1 0; max-width: 11.5rem; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; position: relative; }
.podium-spotlight { position: absolute; bottom: 6rem; left: 50%; width: 15rem; height: 15rem; border-radius: 50%; background: radial-gradient(circle, rgba(234,179,8,0.28) 0%, transparent 70%); transform: translate3d(-50%, 0, 0) scale(0.3); opacity: 0; pointer-events: none; transition: transform 0.55s var(--ease), opacity 0.45s ease; z-index: 0; }
.podium-col.is-name-shown .podium-spotlight { opacity: 1; transform: translate3d(-50%, 0, 0) scale(1); }
.podium-player-name { position: relative; z-index: 2; font-weight: 800; font-size: clamp(0.86rem, 2.2vw, 1.15rem); color: var(--text); margin-bottom: 0.55rem; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0; transform: translate3d(0, 12px, 0) scale(0.85); transition: opacity 0.32s var(--ease), transform 0.38s var(--ease); }
.podium-col.is-name-shown .podium-player-name { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
.podium-pillar { position: relative; z-index: 1; width: 100%; border-radius: var(--radius-md) var(--radius-md) 0.45rem 0.45rem; border: 1.5px solid var(--border-strong); background: var(--surface-2); display: flex; flex-direction: column; align-items: center; justify-content: flex-start; padding: 0.85rem 0.45rem; gap: 0.3rem; opacity: 0; transform: translate3d(0, 48px, 0) scaleY(0.45); transform-origin: bottom center; transition: transform 0.52s var(--ease), opacity 0.28s ease; box-shadow: var(--shadow-md); }
.podium-col.is-risen .podium-pillar { opacity: 1; transform: translate3d(0, 0, 0) scaleY(1); }
.podium-rank-1 .podium-pillar { min-height: 12.6rem; background: linear-gradient(180deg, rgba(234,179,8,0.22), rgba(234,179,8,0.05)); border-color: rgba(234,179,8,0.65); }
.podium-rank-2 .podium-pillar { min-height: 9.6rem; background: linear-gradient(180deg, rgba(148,163,184,0.24), rgba(148,163,184,0.06)); border-color: rgba(148,163,184,0.58); }
.podium-rank-3 .podium-pillar { min-height: 7.2rem; background: linear-gradient(180deg, rgba(217,119,6,0.2), rgba(217,119,6,0.05)); border-color: rgba(217,119,6,0.52); }
.podium-medal { font-size: clamp(1.4rem, 3.2vw, 2rem); line-height: 1; }
.podium-pts { font-weight: 800; font-size: clamp(0.88rem, 2.2vw, 1.15rem); font-variant-numeric: tabular-nums; color: var(--text); }
.podium-acc { font-size: clamp(0.68rem, 1.6vw, 0.8rem); font-weight: 600; color: var(--text-secondary); }
.podium-rest-wrap { opacity: 0; transform: translate3d(0, 14px, 0); pointer-events: none; transition: opacity 0.35s var(--ease), transform 0.38s var(--ease); text-align: left; }
.podium-rest-wrap.is-visible { opacity: 1; transform: translate3d(0, 0, 0); pointer-events: auto; }
.podium-me-banner { display: inline-flex; align-items: center; gap: 0.5rem; margin: 0 auto 1rem; padding: 0.5rem 1.1rem; border-radius: var(--radius-pill); background: var(--accent); color: var(--accent-text); font-weight: 700; font-size: 0.88rem; }
.podium-confetti-canvas { position: fixed; inset: 0; width: 100vw; height: 100dvh; pointer-events: none; z-index: 70; }
@media (max-width: 560px) { .podium-pillars { min-height: 14rem; padding-top: 1.8rem; } .podium-rank-1 .podium-pillar { min-height: 9.8rem; } .podium-rank-2 .podium-pillar { min-height: 7.6rem; } .podium-rank-3 .podium-pillar { min-height: 5.8rem; } }
`;
  w('public/css/style.css', css);
}
console.log('[OK] style.css');

console.log('--- [3/6] public/settings.html: Live Companion toggle for all ---');
let set = r('public/settings.html');
if (set.includes('${isStudentMode ? `')) {
  set = set.replace(
    /\$\{isStudentMode\s*\?\s*`[\s\S]*?id="toggleMascot"[\s\S]*?`\s*:\s*''\}/,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding-top:0.75rem;border-top:1px solid var(--border);">
  <div>
    <strong style="font-size:0.9rem;display:block;">NOOR-O Live Companion</strong>
    <span style="font-size:0.78rem;color:var(--text-secondary);">
      \${isStudentMode ? 'Show NOOR-O study partner during live MCQ challenges.' : 'Show NOOR-O live commentator during hosted MCQ challenges.'}
    </span>
  </div>
  <label class="toggle-switch">
    <input type="checkbox" id="toggleMascot" \${liveCompanionOn ? 'checked' : ''} />
    <span class="toggle-slider"></span>
  </label>
</div>`
  );
  w('public/settings.html', set);
}
console.log('[OK] settings.html');

console.log('--- [4/6] public/js/common.js: Mascot Host Lines & Podium Engine ---');
let cjs = r('public/js/common.js');

if (!cjs.includes('host_lead_change')) {
  cjs = cjs.replace(
    "let bubbleTimer = null, hopTimer = null, sessionActive = false, lastMsg = '', lastMsgAt = 0;",
    "let bubbleTimer = null, hopTimer = null, sessionActive = false, hostMode = false, lastMsg = '', lastMsgAt = 0;"
  );
  cjs = cjs.replace(
    "tap: ['You\\'ve got this!', 'Stay locked in!', 'Believe in the comeback!', 'Fast fingers win rounds!', 'Focus beats luck!']",
    `tap: ['You\\'ve got this!', 'Stay locked in!', 'Believe in the comeback!', 'Fast fingers win rounds!', 'Focus beats luck!'],
    host_lobby: ['Lobby is open! Ready for a showdown?', 'Challengers are lining up—let\\'s go!', 'Waiting for the squad to lock in!'],
    host_double: ['DOUBLE POINTS! The leaderboard could flip!', '2x points round—watch the standings shake up!'],
    host_bd_perfect: ['100% accuracy! Everyone nailed that one!', 'Clean sweep! The whole room got it right!'],
    host_bd_tough: ['Ooh, tricky question! Only {pct}% got that right!', 'That one stumped most of the room ({pct}% correct)!'],
    host_bd_good: ['{pct}% got it right! Let\\'s see the standings!', 'Solid round—{pct}% accuracy across the room!'],
    host_lead_change: ['{name} is taking the lead!', 'New leader! {name} jumps to #1!', '{name} steals the top spot!'],
    host_catchup_streak: ['{name} is catching up with a streak of {streak}!', 'Watch out! {name} is climbing on a {streak}-answer streak!', '{name} is heating up with {streak} in a row!'],
    host_streak_leader: ['{name} is unstoppable with a streak of {streak}!', '{name} holds #1 on a {streak}-question streak!'],
    host_close_race: ['Neck and neck! Only {gap} pts between {name} and {name2}!', 'Razor-thin lead! {name} leads {name2} by just {gap} pts!'],
    host_lb_climber: ['Big climb! {name} jumps up to #{rank}!', '{name} is on the move—up to #{rank}!'],
    host_lb_hold: ['{name} holds onto 1st place!', '{name} stays on top at #1!'],
    host_podium: ['{name} takes the crown at #1!', 'GG! {name} wins the podium!', 'Champion crowned—{name} finishes #1!'],
    host_tap: ['Great energy in the room!', 'Who\\'s taking #1 next?', 'Watch those answer streaks!']`
  );
  cjs = cjs.replace(
    "return list[idx].replace(/\\{streak\\}/g, String((data && data.streak) || 2)).replace(/\\{rank\\}/g, String((data && data.rank) || 1)).replace(/\\{delta\\}/g, String((data && data.delta) || 0));",
    "return list[idx].replace(/\\{streak\\}/g, String((data && data.streak) || 2)).replace(/\\{rank\\}/g, String((data && data.rank) || 1)).replace(/\\{delta\\}/g, String((data && data.delta) || 0)).replace(/\\{name\\}/g, String((data && data.name) || 'Player')).replace(/\\{name2\\}/g, String((data && data.name2) || 'Player')).replace(/\\{gap\\}/g, String((data && data.gap) || 0)).replace(/\\{pct\\}/g, String((data && data.pct) || 0));"
  );
  cjs = cjs.replace(
    "function setVisible(show) { sessionActive = Boolean(show); const h = localStorage.getItem('hideMascot') === '1'; mascotEl.classList.toggle('visible', sessionActive && !h); mascotEl.classList.toggle('hidden', !sessionActive || h); if (!sessionActive || h) hideBubble(); }",
    "function refreshVisibility() { const h = localStorage.getItem('hideMascot') === '1'; mascotEl.classList.toggle('visible', sessionActive && !h); mascotEl.classList.toggle('hidden', !sessionActive || h); if (!sessionActive || h) hideBubble(); }\n  function setVisible(show) { sessionActive = Boolean(show); refreshVisibility(); }\n  function setHostMode(flag) { hostMode = Boolean(flag); }"
  );
  cjs = cjs.replace(
    "else react('tap', { force: true, cooldown: 0 }, 3000);",
    "else react(hostMode ? 'host_tap' : 'tap', { force: true, cooldown: 0 }, 3000);"
  );
  cjs = cjs.replace(
    "window.__mascot = { setVisible, say, react, hideBubble, resetSession };",
    "window.__mascot = { setVisible, setHostMode, refreshVisibility, say, react, hideBubble, resetSession };"
  );
}

if (!cjs.includes('window.renderPodiumAndLeaderboard')) {
  cjs += `
function launchPodiumConfetti() {
  if (isAnimationsDisabled()) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'podium-confetti-canvas';
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d'), dpr = Math.min(2, window.devicePixelRatio || 1);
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
    ctx.globalAlpha = elapsed > 2000 ? Math.max(0, 1 - (elapsed - 2000) / 700) : 1;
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
  if (Array.isArray(container._podiumTimers)) container._podiumTimers.forEach(clearTimeout);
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
    (rest.length ? '<h3 style="margin:0 0 0.6rem;font-size:0.95rem;color:var(--text-secondary);\">Rest of Leaderboard</h3><div class="leaderboard-list" style="margin-top:0;">' + rest.map(p => '<div class="lb-row"><div class="lb-left"><span class="lb-rank">' + (p.disconnected ? '&mdash;' : ('#' + p.rank)) + '</span><span class="lb-name">' + escapeHtml(p.name) + (opts.myStudentId && p.id === opts.myStudentId ? ' (You)' : '') + '</span>' + ((!p.disconnected && (p.streak || 0) >= 3) ? '<span class="lb-streak-badge">&#128293; ' + p.streak + '</span>' : '') + '</div><span class="lb-points">' + (p.disconnected ? '<span class="status-disconnected">Disconnected</span>' : ((p.points || 0) + ' pts')) + '</span></div>').join('') + '</div>' : ''),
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
`;
}
w('public/js/common.js', cjs);
console.log('[OK] common.js');

console.log('--- [5/6] public/host.html: Leaderboard streaks, Host Mascot & Podium ---');
let htm = r('public/host.html');

if (!htm.includes('finishedHostState')) {
  htm = htm.replace(
    'let currentState = null;',
    "let currentState = null, finishedHostState = null;\n    let hostMascotSessionId = '', hostPrevLeaderId = '', hostPrevRanks = {};"
  );
  htm = htm.replace(
    "if (type === 'host_state') {\n          currentState = payload;\n          renderHost();\n        }",
    "if (type === 'host_state') {\n          if (finishedHostState && (!payload || !payload.active)) return;\n          if (payload && payload.active) finishedHostState = null;\n          currentState = payload;\n          renderHost();\n        }"
  );
  htm = htm.replace(
    "} else if (type === 'game_finished') {\n          doubleOverlay.classList.remove('active');\n          window.location.href = `/results?id=${encodeURIComponent(payload.challengeId)}`;\n        }",
    `} else if (type === 'game_finished') {
          doubleOverlay.classList.remove('active');
          if (payload && payload.challengeType === 'quiz') { window.location.href = '/results?id=' + encodeURIComponent(payload.challengeId); return; }
          finishedHostState = payload; currentState = null;
          updateChatState(); hostTopExitBtn.style.display = 'none';
          if (window.__mascot) { window.__mascot.setHostMode(true); window.__mascot.setVisible(true); }
          window.renderPodiumAndLeaderboard(stage, payload, {
            isHost: true,
            onTop1Revealed(winner) { if (window.__mascot && window.__mascot.react && winner) window.__mascot.react('host_podium', { name: winner.name, key: 'hpodium_' + payload.challengeId, force: true }, 4500); },
            actionsHtml: '<a href="/results?id=' + encodeURIComponent(payload.challengeId) + '" class="btn btn-secondary">Full Results &amp; Export</a><a href="/challenges" class="btn btn-primary">Back to Challenges</a>'
          });
        }`
  );
  htm = htm.replace(
    "} else if (type === 'error_msg') {\n          showToast(payload.message, true);\n        }",
    `} else if (type === 'error_msg') {
          showToast(payload.message, true);
        } else if (type === 'preferences_updated' && window.__mascot) {
          const inMcq = Boolean((finishedHostState && finishedHostState.challengeType !== 'quiz') || (currentState && currentState.active && currentState.challengeType !== 'quiz'));
          window.__mascot.setVisible(inMcq);
        }`
  );
  htm = htm.replace(
    /function\s+renderHost\s*\(\)\s*\{[\s\S]*?if\s*\(!currentState\s*\|\|\s*!currentState\.active\)\s*\{[\s\S]*?doubleOverlay\.classList\.remove\('active'\);/,
    `function renderHost() {
      updateChatState();
      if (finishedHostState) return;
      if (!currentState || !currentState.active) {
        if (window.__mascot) { window.__mascot.setVisible(false); window.__mascot.resetSession(); }
        hostMascotSessionId = ''; hostPrevLeaderId = ''; hostPrevRanks = {};
        doubleOverlay.classList.remove('active');`
  );
  htm = htm.replace(
    "const isQuiz = currentState.challengeType === 'quiz';\n      doubleOverlay.classList.toggle('active', currentState.status === 'double_anim');",
    `const isQuiz = currentState.challengeType === 'quiz';
      if (currentState.sessionId !== hostMascotSessionId) { hostMascotSessionId = currentState.sessionId; hostPrevLeaderId = ''; hostPrevRanks = {}; if (window.__mascot) { window.__mascot.setHostMode(true); window.__mascot.resetSession(); } }
      if (window.__mascot) window.__mascot.setVisible(!isQuiz);
      doubleOverlay.classList.toggle('active', currentState.status === 'double_anim');
      if (!isQuiz && currentState.status === 'double_anim' && window.__mascot && window.__mascot.react) window.__mascot.react('host_double', { key: 'hdbl_' + currentState.sessionId + '_' + currentState.questionIndex, force: true }, 2600);`
  );
  htm = htm.replace(
    "if (currentState.status === 'lobby') {",
    "if (currentState.status === 'lobby') {\n        if (!isQuiz && window.__mascot && window.__mascot.react) window.__mascot.react('host_lobby', { key: 'hlobby_' + currentState.sessionId }, 3600);"
  );
  htm = htm.replace(
    "if (currentState.status === 'breakdown') {\n        const q = currentState.question;",
    `if (currentState.status === 'breakdown') {
        const q = currentState.question;
        if (!isQuiz && window.__mascot && window.__mascot.react) {
          const activeCnt = Math.max(1, (currentState.participants || []).filter(p => !p.disconnected).length);
          const pct = Math.round((((currentState.breakdown && currentState.breakdown.correctCount) || 0) / activeCnt) * 100);
          const hbdKey = 'hbd_' + currentState.sessionId + '_' + currentState.questionIndex;
          if (pct === 100) window.__mascot.react('host_bd_perfect', { pct, key: hbdKey, force: true }, 3800);
          else if (pct < 45) window.__mascot.react('host_bd_tough', { pct, key: hbdKey, force: true }, 3800);
          else window.__mascot.react('host_bd_good', { pct, key: hbdKey, force: true }, 3800);
        }`
  );
  htm = htm.replace(
    '<button id="hostNextBtn" type="button" class="btn btn-primary btn-lg">Next &rarr;</button>',
    `<button id="hostNextBtn" type="button" class="btn btn-primary btn-lg">\${currentState.questionIndex >= currentState.totalQuestions - 1 ? 'View Podium &rarr;' : 'Next &rarr;'}</button>`
  );
  htm = htm.replace(
    "if (currentState.status === 'leaderboard') {\n        const lb = currentState.leaderboard;",
    `if (currentState.status === 'leaderboard') {
        const lb = currentState.leaderboard;
        if (!isQuiz && window.__mascot && window.__mascot.react) {
          const hlbKey = 'hlb_' + currentState.sessionId + '_' + currentState.questionIndex;
          const activeP = (currentState.participants || []).filter(p => !p.disconnected);
          const leader = activeP[0] || null, runnerUp = activeP[1] || null;
          const catchStreak = activeP.find((p, i) => i > 0 && (p.streak || 0) >= 3 && (hostPrevRanks[p.id] === undefined || p.rank < hostPrevRanks[p.id] || i <= 3));
          const anyStreak3 = activeP.find(p => (p.streak || 0) >= 3);
          const climber = activeP.find((p, i) => i > 0 && hostPrevRanks[p.id] && p.rank < hostPrevRanks[p.id]);
          if (leader && leader.points > 0 && leader.id !== hostPrevLeaderId) window.__mascot.react('host_lead_change', { name: leader.name, key: hlbKey, force: true }, 4200);
          else if (catchStreak) window.__mascot.react('host_catchup_streak', { name: catchStreak.name, streak: catchStreak.streak, key: hlbKey, force: true }, 4200);
          else if (leader && runnerUp && leader.points > 0 && (leader.points - runnerUp.points) <= 350) window.__mascot.react('host_close_race', { name: leader.name, name2: runnerUp.name, gap: leader.points - runnerUp.points, key: hlbKey, force: true }, 4200);
          else if (anyStreak3) window.__mascot.react('host_streak_leader', { name: anyStreak3.name, streak: anyStreak3.streak, key: hlbKey, force: true }, 4200);
          else if (climber) window.__mascot.react('host_lb_climber', { name: climber.name, rank: climber.rank, key: hlbKey, force: true }, 4200);
          else if (leader) window.__mascot.react('host_lb_hold', { name: leader.name, rank: 1, key: hlbKey, force: true }, 4200);
          hostPrevLeaderId = leader ? leader.id : '';
          hostPrevRanks = {}; activeP.forEach(p => { hostPrevRanks[p.id] = p.rank; });
        }`
  );
}

// Add streak flame badge to host leaderboard
htm = htm.replace(
  /<span class="lb-name">\$\{escapeHtml\(p\.name\)\}<\/span>(?!\$\{)/g,
  `<span class="lb-name">\${escapeHtml(p.name)}</span>\${(!p.disconnected && (p.streak || 0) >= 3) ? \`<span class="lb-streak-badge" title="\${p.streak} correct in a row">&#128293; \${p.streak}</span>\` : ''}`
);
w('public/host.html', htm);
console.log('[OK] host.html');

console.log('--- [6/6] public/student.html: Leaderboard streaks & Student Podium ---');
let stm = r('public/student.html');

if (!stm.includes('renderedPodiumKey')) {
  stm = stm.replace(
    "let lastMascotFinishKey = '';",
    "let lastMascotFinishKey = '';\n    let renderedPodiumKey = '';"
  );
  stm = stm.replace(
    "function resetMascotTracking() {",
    "function resetMascotTracking() { renderedPodiumKey = '';"
  );
  stm = stm.replace(
    "gameView.innerHTML = `\n          <div style=\"text-align:center;\">\n            <span class=\"badge\">${isQuizFin ? 'Quiz Submitted' : (finishedState.isSolo ? 'Solo Practice Complete' : 'Challenge Finished')}</span>",
    `if (!isQuizFin && !finishedState.isSolo && window.renderPodiumAndLeaderboard) {
          if (renderedPodiumKey !== finKey) {
            renderedPodiumKey = finKey;
            window.renderPodiumAndLeaderboard(gameView, finishedState, {
              isHost: false, myStudentId: studentId,
              actionsHtml: '<a href="/results?id=' + encodeURIComponent(finishedState.challengeId) + '&studentId=' + encodeURIComponent(studentId) + '" class="btn btn-secondary">Check My Results</a><a href="/history?role=student" class="btn btn-secondary">View History</a><button id="backToHomeBtn" type="button" class="btn btn-primary">Return Home</button>'
            });
            document.getElementById('backToHomeBtn').addEventListener('click', () => { finishedState = null; studentState = null; lastMascotFinishKey = ''; renderedPodiumKey = ''; refreshStudentState(); renderStudentGame(); });
          }
          return;
        }
        gameView.innerHTML = \`
          <div style="text-align:center;">
            <span class="badge">\${isQuizFin ? 'Quiz Submitted' : (finishedState.isSolo ? 'Solo Practice Complete' : 'Challenge Finished')}</span>`
  );
}

// Add streak flame badge to student leaderboard
stm = stm.replace(
  /<span class="lb-name">\$\{escapeHtml\(p\.name\)\}\s*\$\{p\.id === studentId \? '\(You\)' : ''\}<\/span>(?!\$\{)/g,
  `<span class="lb-name">\${escapeHtml(p.name)} \${p.id === studentId ? '(You)' : ''}</span>\${(!p.disconnected && (p.streak || 0) >= 3) ? \`<span class="lb-streak-badge" title="\${p.streak} correct in a row">&#128293; \${p.streak}</span>\` : ''}`
);
w('public/student.html', stm);
console.log('[OK] student.html');

console.log('--- Cache-busting (?v=38) across all HTML files ---');
for (const f of fs.readdirSync('public').filter(x => x.endsWith('.html'))) {
  const fp = path.join('public', f);
  w(fp, r(fp).replace(/\?v=\d+/g, '?v=38'));
}
if (fs.existsSync('public/sw.js')) {
  w('public/sw.js', r('public/sw.js').replace(/(['"])([^'"]*?)-v?\d+\1/g, '$1$2-v38$1'));
}

console.log('--- Validating syntax on all files ---');
for (const f of ['public/host.html', 'public/student.html', 'public/settings.html']) {
  const h = r(f);
  for (const m of h.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    new vm.Script(m[1], { filename: f });
  }
}
console.log('[OK] HTML inline scripts valid!');
