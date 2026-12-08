const dns = require('dns');
try { dns.setDefaultResultOrder('ipv4first'); } catch {}

const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { WebSocketServer } = require('ws');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const KEY_PATH = path.join(DATA_DIR, '.secret.key');
const PUBLIC_DIR = path.join(__dirname, 'public');
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;
const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
const RECONNECT_GRACE_MS = 30 * 1000;

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

function getEncryptionKey() {
  if (process.env.DATA_ENCRYPTION_KEY && /^[0-9a-fA-F]{64}$/.test(process.env.DATA_ENCRYPTION_KEY)) {
    return Buffer.from(process.env.DATA_ENCRYPTION_KEY, 'hex');
  }
  if (fs.existsSync(KEY_PATH)) {
    const hex = fs.readFileSync(KEY_PATH, 'utf8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_PATH, key.toString('hex'), { mode: 0o600 });
  return key;
}

const ENC_KEY = getEncryptionKey();

function encryptPayload(obj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: 1, enc: 'aes-256-gcm',
    iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), data: encrypted.toString('hex')
  });
}

function decryptPayload(rawStr) {
  const parsed = JSON.parse(rawStr);
  if (parsed && parsed.enc === 'aes-256-gcm') {
    const decipher = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, Buffer.from(parsed.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(parsed.data, 'hex')), decipher.final()]);
    return JSON.parse(dec.toString('utf8'));
  }
  return parsed;
}

function defaultDB() {
  return {
    challenges: [], archived: [], deleted: [], notifications: [],
    results: {}, users: [], sessions: {},
    studentStats: {}, studentQuizStats: {},
    teacherStudents: {}, teacherGroups: {}, teacherBlocked: {},
    teacherUnregistered: {}, studentHistory: {}
  };
}

function loadDB() {
  try {
    if (fs.existsSync(DB_PATH)) {
      const p = decryptPayload(fs.readFileSync(DB_PATH, 'utf8'));
      const d = defaultDB();
      return {
        challenges: Array.isArray(p.challenges) ? p.challenges : d.challenges,
        archived: Array.isArray(p.archived) ? p.archived : d.archived,
        deleted: Array.isArray(p.deleted) ? p.deleted : d.deleted,
        notifications: Array.isArray(p.notifications) ? p.notifications : d.notifications,
        results: p.results && typeof p.results === 'object' ? p.results : d.results,
        users: Array.isArray(p.users) ? p.users : d.users,
        sessions: p.sessions && typeof p.sessions === 'object' ? p.sessions : d.sessions,
        studentStats: p.studentStats && typeof p.studentStats === 'object' ? p.studentStats : d.studentStats,
        studentQuizStats: p.studentQuizStats && typeof p.studentQuizStats === 'object' ? p.studentQuizStats : d.studentQuizStats,
        teacherStudents: p.teacherStudents && typeof p.teacherStudents === 'object' ? p.teacherStudents : d.teacherStudents,
        teacherGroups: p.teacherGroups && typeof p.teacherGroups === 'object' ? p.teacherGroups : d.teacherGroups,
        teacherBlocked: p.teacherBlocked && typeof p.teacherBlocked === 'object' ? p.teacherBlocked : d.teacherBlocked,
        teacherUnregistered: p.teacherUnregistered && typeof p.teacherUnregistered === 'object' ? p.teacherUnregistered : d.teacherUnregistered,
        studentHistory: p.studentHistory && typeof p.studentHistory === 'object' ? p.studentHistory : d.studentHistory
      };
    }
  } catch (err) {}
  return defaultDB();
}

let db = loadDB();
function saveDB() {
  try {
    const tmpPath = DB_PATH + '.tmp';
    fs.writeFileSync(tmpPath, encryptPayload(db), { mode: 0o600 });
    fs.renameSync(tmpPath, DB_PATH);
  } catch (err) {}
}

function generateUniqueTeacherCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  let exists = true;
  while (exists) {
    const bytes = crypto.randomBytes(16);
    code = '';
    for (let i = 0; i < 16; i++) code += chars[bytes[i] % chars.length];
    exists = db.users.some(u => u.teacherCode === code);
  }
  return code;
}

let migrated = false;
for (const u of db.users) {
  if (u.role === 'teacher' && u.verified && !u.teacherCode) {
    u.teacherCode = generateUniqueTeacherCode();
    migrated = true;
  }
  if (u.role === 'student') {
    if (u.totalQuizMarks === undefined) { u.totalQuizMarks = 0; migrated = true; }
    if (!u.primaryStudentId) {
      u.primaryStudentId = (Array.isArray(u.studentIds) && u.studentIds[0]) || genId('st');
      if (!Array.isArray(u.studentIds)) u.studentIds = [u.primaryStudentId];
      else if (!u.studentIds.includes(u.primaryStudentId)) u.studentIds.unshift(u.primaryStudentId);
      migrated = true;
    }
  }
  if (!u.preferences || typeof u.preferences !== 'object') {
    u.preferences = {};
    migrated = true;
  }
}
if (!db.teacherUnregistered) {
  db.teacherUnregistered = {};
  migrated = true;
}
if (migrated || !fs.existsSync(DB_PATH)) saveDB();

function purgeRetentionPolicies() {
  const now = Date.now();
  let changed = false;

  const beforeDeleted = db.deleted.length;
  db.deleted = db.deleted.filter(item => (now - (item.deletedAt || now)) < THIRTY_DAYS_MS);
  if (db.deleted.length !== beforeDeleted) changed = true;

  for (const tid of Object.keys(db.teacherUnregistered)) {
    const list = db.teacherUnregistered[tid] || {};
    for (const sid of Object.keys(list)) {
      if (now - (list[sid].unregisteredAt || now) >= TEN_DAYS_MS) {
        delete list[sid];
        changed = true;
      }
    }
  }

  for (const tid of Object.keys(db.teacherStudents)) {
    const roster = db.teacherStudents[tid] || {};
    for (const sid of Object.keys(roster)) {
      const st = roster[sid];
      if (!st.accountId && (now - (st.joinedAt || now) >= FIVE_DAYS_MS)) {
        delete roster[sid];
        changed = true;
      }
    }
  }

  for (const chId of Object.keys(db.results)) {
    const res = db.results[chId];
    if (res && Array.isArray(res.participants)) {
      const origLen = res.participants.length;
      res.participants = res.participants.filter(p => {
        if (!p.accountId && (now - (res.finishedAt || now) >= FIVE_DAYS_MS)) return false;
        return true;
      });
      if (res.participants.length !== origLen) changed = true;
    }
  }

  if (changed) saveDB();
}
purgeRetentionPolicies();
setInterval(purgeRetentionPolicies, 30 * 60 * 1000);

function genId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, origHash] = stored.split(':');
  const hashBuf = crypto.scryptSync(password, salt, 64);
  const origBuf = Buffer.from(origHash, 'hex');
  return hashBuf.length === origBuf.length && crypto.timingSafeEqual(hashBuf, origBuf);
}

function parseCookieHeader(rawCookie) {
  const out = {};
  for (const part of String(rawCookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    try { out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim()); }
    catch { out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim(); }
  }
  return out;
}

function getAuthToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return parseCookieHeader(req.headers.cookie).auth_token || null;
}

function getUserByToken(token) {
  if (!token || !db.sessions[token]) return null;
  return db.users.find(u => u.id === db.sessions[token].userId) || null;
}

function getAuthUser(req) { return getUserByToken(getAuthToken(req)); }

function requireTeacher(req, res) {
  const user = getAuthUser(req);
  if (!user || user.role !== 'teacher') {
    res.status(401).json({ error: 'Teacher authentication required.' });
    return null;
  }
  return user;
}

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, email: u.email, role: u.role,
    provider: u.provider, verified: Boolean(u.verified),
    teacherCode: u.teacherCode || null,
    primaryStudentId: u.primaryStudentId || null,
    preferences: (u.preferences && typeof u.preferences === 'object') ? u.preferences : {},
    totalPoints: u.totalPoints || 0,
    totalQuizMarks: u.totalQuizMarks || 0
  };
}

function mergeStudentIdIntoPrimary(user, fromSid) {
  if (!user || user.role !== 'student') return;
  const toSid = user.primaryStudentId;
  if (!fromSid || !toSid || fromSid === toSid) return;
  let changed = false;

  for (const tid of Object.keys(db.teacherStudents)) {
    const roster = db.teacherStudents[tid] || {};
    if (roster[fromSid]) {
      if (!roster[toSid]) {
        roster[toSid] = {
          ...roster[fromSid],
          studentId: toSid,
          accountId: user.id,
          name: user.name
        };
      } else {
        roster[toSid].points = (Number(roster[toSid].points) || 0) + (Number(roster[fromSid].points) || 0);
        roster[toSid].quizMarks = (Number(roster[toSid].quizMarks) || 0) + (Number(roster[fromSid].quizMarks) || 0);
        roster[toSid].accountId = user.id;
        roster[toSid].name = user.name;
      }
      delete roster[fromSid];
      changed = true;
      broadcastTeacher(tid, 'roster_updated', {});
    }
    for (const g of (db.teacherGroups[tid] || [])) {
      if (Array.isArray(g.studentIds) && g.studentIds.includes(fromSid)) {
        g.studentIds = [...new Set(g.studentIds.map(id => (id === fromSid ? toSid : id)))];
        changed = true;
      }
    }
  }

  for (const tid of Object.keys(db.teacherBlocked)) {
    const blkMap = db.teacherBlocked[tid] || {};
    if (blkMap[fromSid]) {
      if (!blkMap[toSid]) blkMap[toSid] = { ...blkMap[fromSid], studentId: toSid, accountId: user.id };
      delete blkMap[fromSid];
      changed = true;
    }
  }

  if (Array.isArray(db.studentHistory[fromSid]) && db.studentHistory[fromSid].length > 0) {
    if (!Array.isArray(db.studentHistory[toSid])) db.studentHistory[toSid] = [];
    const seen = new Set(db.studentHistory[toSid].map(h => h.id));
    for (const h of db.studentHistory[fromSid]) {
      if (!seen.has(h.id)) {
        db.studentHistory[toSid].push(h);
        seen.add(h.id);
      }
    }
    db.studentHistory[toSid].sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));
    delete db.studentHistory[fromSid];
    changed = true;
  }

  for (const n of db.notifications) {
    if (Array.isArray(n.participantIds) && n.participantIds.includes(fromSid)) {
      n.participantIds = [...new Set(n.participantIds.map(id => (id === fromSid ? toSid : id)))];
      changed = true;
    }
  }

  for (const chId of Object.keys(db.results)) {
    const r = db.results[chId];
    if (r && Array.isArray(r.participants)) {
      for (const p of r.participants) {
        if (p.id === fromSid && !r.participants.some(x => x.id === toSid)) {
          p.id = toSid;
          p.accountId = user.id;
          changed = true;
        }
      }
    }
  }

  delete db.studentStats[fromSid];
  delete db.studentQuizStats[fromSid];
  if (changed) saveDB();
}

function linkStudentIdToUser(user, sid) {
  if (!user || user.role !== 'student') return null;
  if (!Array.isArray(user.studentIds)) user.studentIds = [];
  let changed = false;

  if (!user.primaryStudentId) {
    user.primaryStudentId = user.studentIds[0] || (sid ? String(sid) : genId('st'));
    changed = true;
  }
  if (!user.studentIds.includes(user.primaryStudentId)) {
    user.studentIds.unshift(user.primaryStudentId);
    changed = true;
  }

  const cleanSid = sid ? String(sid).trim() : '';
  if (cleanSid && cleanSid !== user.primaryStudentId) {
    if (!user.studentIds.includes(cleanSid)) {
      user.studentIds.push(cleanSid);
      changed = true;
    }
    mergeStudentIdIntoPrimary(user, cleanSid);
  }

  const targetSid = user.primaryStudentId;
  for (const tid of Object.keys(db.teacherStudents)) {
    const st = (db.teacherStudents[tid] || {})[targetSid];
    if (st) {
      if (st.accountId !== user.id) { st.accountId = user.id; changed = true; }
      if (st.name !== user.name) {
        st.name = user.name;
        changed = true;
        broadcastTeacher(tid, 'roster_updated', {});
      }
    }
  }
  if (changed) saveDB();
  recalculateStudentPoints(targetSid);
  return targetSid;
}

function resolveStudentId(user, rawSid) {
  const sid = String(rawSid || '').trim();
  if (user && user.role === 'student') {
    return linkStudentIdToUser(user, sid);
  }
  return sid;
}

function recalculateStudentPoints(sid) {
  if (!sid) return;
  let mcqTotal = 0;
  let quizTotal = 0;
  for (const tid of Object.keys(db.teacherStudents)) {
    const st = (db.teacherStudents[tid] || {})[sid];
    if (st) {
      mcqTotal += (Number(st.points) || 0);
      quizTotal += (Number(st.quizMarks) || 0);
    }
  }
  const hist = db.studentHistory[sid] || [];
  for (const h of hist) {
    if (h.sessionMode === 'solo' && !h.disconnected) {
      if (h.challengeType === 'quiz') quizTotal += (Number(h.points) || 0);
      else mcqTotal += (Number(h.points) || 0);
    }
  }
  db.studentStats[sid] = mcqTotal;
  db.studentQuizStats[sid] = quizTotal;

  const user = db.users.find(u => u.role === 'student' && (u.primaryStudentId === sid || (Array.isArray(u.studentIds) && u.studentIds.includes(sid))));
  if (user) {
    user.totalPoints = mcqTotal;
    user.totalQuizMarks = quizTotal;
  }
  saveDB();
}

function removeTeacherFromStudent(teacherId, sid) {
  if (!teacherId || !sid) return;
  if (db.teacherStudents[teacherId] && db.teacherStudents[teacherId][sid]) {
    const prev = db.teacherStudents[teacherId][sid];
    if (!db.teacherUnregistered[teacherId]) db.teacherUnregistered[teacherId] = {};
    db.teacherUnregistered[teacherId][sid] = {
      ...prev,
      unregisteredAt: Date.now()
    };
    delete db.teacherStudents[teacherId][sid];
  }
  if (db.teacherGroups[teacherId]) {
    for (const g of db.teacherGroups[teacherId]) {
      g.studentIds = (g.studentIds || []).filter(id => id !== sid);
    }
  }
  if (db.studentHistory[sid]) {
    db.studentHistory[sid] = db.studentHistory[sid].filter(h => h.ownerId !== teacherId);
  }
  recalculateStudentPoints(sid);
  broadcastTeacher(teacherId, 'roster_updated', {});
}

function createSessionForUser(res, user) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[token] = { userId: user.id, createdAt: Date.now() };
  saveDB();
  res.setHeader('Set-Cookie', `auth_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}`);
  return token;
}

function getBaseUrl(req) {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`).split(",")[0].trim();
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  if (process.env.BASE_URL && !isLocal) return process.env.BASE_URL.replace(/\/+$/, '');
  let proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  if (!proto && req.headers["cf-visitor"]) { try { proto = JSON.parse(req.headers["cf-visitor"]).scheme || ""; } catch {} }
  if (!proto) proto = isLocal ? "http" : "https";
  return `${proto}://${host}`;
}

function hasSmtpEnv() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createMailer() {
  return nodemailer.createTransport({
    host: String(process.env.SMTP_HOST).trim(),
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: {
      user: String(process.env.SMTP_USER).trim(),
      pass: String(process.env.SMTP_PASS).trim()
    }
  });
}

async function sendVerificationEmail(req, user) {
  const token = crypto.randomBytes(24).toString('hex');
  user.verifyToken = token;
  user.verifyExpires = Date.now() + 24 * 60 * 60 * 1000;
  saveDB();
  const verifyUrl = `${getBaseUrl(req)}/api/auth/verify?token=${encodeURIComponent(token)}`;
  if (hasSmtpEnv()) {
    try {
      await createMailer().sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: user.email,
        subject: 'Verify your Challenges account',
        html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e4e4e7;border-radius:16px;"><h2>Verify your email</h2><p>Hi ${user.name}, click below to verify and sign in:</p><p style="margin:24px 0;"><a href="${verifyUrl}" style="background:#09090b;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:700;">Verify Email & Sign In</a></p><p style="font-size:12px;color:#71717a;">Link: ${verifyUrl}</p></div>`
      });
      return { sentViaSmtp: true };
    } catch (err) {
      return { sentViaSmtp: false, smtpError: err.message };
    }
  }
  return { sentViaSmtp: false };
}

async function sendPasswordResetEmail(req, user) {
  const code = String(crypto.randomInt(100000, 1000000));
  const token = crypto.randomBytes(24).toString('hex');
  user.resetCode = code;
  user.resetToken = token;
  user.resetExpires = Date.now() + 30 * 60 * 1000;
  saveDB();
  const resetUrl = `${getBaseUrl(req)}/auth?role=${encodeURIComponent(user.role)}&mode=login&resetToken=${encodeURIComponent(token)}`;
  if (hasSmtpEnv()) {
    try {
      await createMailer().sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: user.email,
        subject: 'Reset your Challenges password',
        html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e4e4e7;border-radius:16px;"><h2>Password Reset</h2><p>Hi ${user.name}, your 6-digit password reset code is:</p><p style="font-size:28px;font-weight:800;letter-spacing:0.16em;margin:16px 0;">${code}</p><p>Or click below to set a new password:</p><p style="margin:20px 0;"><a href="${resetUrl}" style="background:#09090b;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:700;">Reset Password</a></p></div>`
      });
      return { sentViaSmtp: true };
    } catch (err) {
      return { sentViaSmtp: false, smtpError: err.message };
    }
  }
  return { sentViaSmtp: false };
}

function isBlockedByTeacher(teacherId, studentId, accountId) {
  const map = db.teacherBlocked[teacherId];
  if (!map) return false;
  if (studentId && map[studentId]) return true;
  if (accountId && Object.values(map).some(b => b.accountId && b.accountId === accountId)) return true;
  return false;
}

function normalizeJsonChallenge(parsed, fallbackName = 'Challenge') {
  const rawList = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed && parsed.questions) ? parsed.questions : null);
  if (!rawList || rawList.length < 1) return null;

  const detectedType = (!Array.isArray(parsed) && parsed && parsed.challengeType === 'quiz')
    || rawList.some(q => q && q.modelAnswer !== undefined)
    ? 'quiz'
    : 'mcq';

  const questions = rawList.map(q => {
    if (!q || !q.text) return null;
    if (detectedType === 'quiz') {
      return {
        id: genId('q'),
        text: String(q.text).trim(),
        modelAnswer: String(q.modelAnswer || '').trim(),
        maxMarks: Math.max(1, parseInt(q.maxMarks, 10) || 1)
      };
    }
    const ch = q.choices && typeof q.choices === 'object' ? q.choices : {};
    const choices = {
      A: String(ch.A || '').trim(),
      B: String(ch.B || '').trim(),
      C: String(ch.C || '').trim(),
      D: String(ch.D || '').trim()
    };
    const filled = ['A', 'B', 'C', 'D'].filter(k => choices[k] !== '');
    if (filled.length < 2) return null;
    let corr = Array.isArray(q.correct)
      ? q.correct.map(c => String(c).toUpperCase().trim()).filter(c => filled.includes(c))
      : (filled.includes(String(q.correct || '').toUpperCase().trim()) ? [String(q.correct).toUpperCase().trim()] : [filled[0]]);
    if (corr.length === 0) corr = [filled[0]];
    if (corr.length > 1 && corr.length >= filled.length) corr = corr.slice(0, filled.length - 1);
    const isMulti = corr.length >= 2;
    return {
      id: genId('q'),
      text: String(q.text).trim(),
      choices,
      correct: isMulti ? corr : corr[0],
      isMultiple: isMulti,
      isDouble: Boolean(q.isDouble),
      maxPoints: Math.max(1, parseInt(q.maxPoints, 10) || (q.isDouble ? (isMulti ? 3000 : 2000) : (isMulti ? 1500 : 1000))),
      duration: Math.max(3, Math.min(300, parseInt(q.duration, 10) || 20))
    };
  }).filter(Boolean);

  if (questions.length < 1) return null;
  return {
    name: (!Array.isArray(parsed) && parsed && parsed.name) ? String(parsed.name).trim() : fallbackName,
    challengeType: detectedType,
    quizDuration: detectedType === 'quiz'
      ? Math.max(60, Math.min(5400, parseInt((parsed && parsed.quizDuration), 10) || 900))
      : undefined,
    questions
  };
}

function extractChallengeFromAiReply(replyText) {
  const regex = /```json\s*([\s\S]*?)```/gi;
  let match;
  let lastValid = null;
  while ((match = regex.exec(replyText)) !== null) {
    try {
      const obj = JSON.parse(match[1].trim());
      const normalized = normalizeJsonChallenge(obj, 'AI Generated Challenge');
      if (normalized) lastValid = normalized;
    } catch {}
  }
  return lastValid;
}

function cleanAiOutputText(rawText) {
  return String(rawText || '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<\|thought\|>[\s\S]*?<\|thought\|>/gi, '')
    .replace(/^(\s*\*\s*(?:User question|Context|Persona|Relevant instruction):[^\n]*\n*)+/gmi, '')
    .trim();
}

async function fetchWithTimeout(url, options, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

let cachedFastNoorModel = null;
let cachedFastNoorModelAt = 0;

const app = express();
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'favicon.png')));
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

const PAGES = ['challenges', 'editor', 'host', 'student', 'archived', 'deleted', 'results', 'auth', 'settings', 'leaderboard', 'history', 'install', 'privacy'];
app.get('/', (req, res) => {
  const user = getAuthUser(req);
  if (user && req.query.choose !== '1') {
    return res.redirect(user.role === 'student' ? '/student' : '/challenges');
  }
  res.sendFile(path.join(PUBLIC_DIR, 'auth.html'));
});
app.get('/index.html', (req, res) => res.redirect(301, '/'));
for (const page of PAGES) {
  app.get(`/${page}.html`, (req, res) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    res.redirect(301, `/${page}${qs}`);
  });
  app.get(`/${page}`, (req, res) => {
    if (page === 'archived' || page === 'deleted') {
      return res.sendFile(path.join(PUBLIC_DIR, 'challenges.html'));
    }
    if (page === 'leaderboard' && req.query.role !== 'student') {
      return res.sendFile(path.join(PUBLIC_DIR, 'challenges.html'));
    }
    res.sendFile(path.join(PUBLIC_DIR, `${page}.html`));
  });
}
app.use(express.static(PUBLIC_DIR, { etag: false, setHeaders: (res) => { res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate"); } }));

app.get('/api/auth/me', (req, res) => {
  const user = getAuthUser(req);
  const qSid = req.query.studentId ? String(req.query.studentId) : '';
  if (user && user.role === 'student') {
    linkStudentIdToUser(user, qSid);
  }
  res.json({
    user: sanitizeUser(user),
    oauthConfigured: {
      google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET)
    },
    smtpConfigured: hasSmtpEnv()
  });
});

app.put('/api/auth/preferences', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in.' });
  if (!user.preferences || typeof user.preferences !== 'object') user.preferences = {};
  const body = req.body || {};
  const allowed = [
    'themePref', 'contrastPref', 'uiScale', 'hideMascot',
    'disableNoorAi', 'disableAnimations', 'materialYouPref', 'inAppNotifsOff', 'webPushNotifsOff', 'viewMode'
  ];
  for (const key of allowed) {
    if (body[key] !== undefined) user.preferences[key] = body[key];
  }
  saveDB();
  wss.clients.forEach(c => {
    if (c.readyState === 1 && c.meta && c.meta.userId === user.id) {
      sendWS(c, 'preferences_updated', user.preferences);
    }
  });
  res.json({ preferences: user.preferences });
});

app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password, role, studentId } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  const userRole = role === 'student' ? 'student' : 'teacher';
  if (!cleanName || !cleanEmail || !password || String(password).length < 6) {
    return res.status(400).json({ error: 'Name, valid email, and password (min 6 chars) are required.' });
  }
  if (db.users.some(u => u.email === cleanEmail && u.role === userRole)) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }
  const primarySid = userRole === 'student' ? (studentId ? String(studentId) : genId('st')) : null;
  const user = {
    id: genId('usr'), name: cleanName, email: cleanEmail,
    passwordHash: hashPassword(String(password)), role: userRole,
    provider: 'email', verified: false, teacherCode: null,
    primaryStudentId: primarySid,
    studentIds: primarySid ? [primarySid] : [],
    nameHistory: [],
    preferences: {},
    totalPoints: (userRole === 'student' && primarySid) ? (db.studentStats[primarySid] || 0) : 0,
    totalQuizMarks: (userRole === 'student' && primarySid) ? (db.studentQuizStats[primarySid] || 0) : 0,
    createdAt: Date.now()
  };
  db.users.push(user);
  const mailStatus = await sendVerificationEmail(req, user);
  const msg = mailStatus.sentViaSmtp
    ? 'Verification email sent! Click the link in your inbox to finish signing in.'
    : (mailStatus.smtpError ? `SMTP error (${mailStatus.smtpError}) - check server terminal for link.` : 'SMTP not configured - check server terminal for your verification link.');
  res.json({ needsVerification: true, email: user.email, message: msg });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password, role, studentId } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const user = db.users.find(u => u.email === cleanEmail && (!role || u.role === role));
  if (!user) return res.status(404).json({ error: "User doesn't exist" });
  if (user.provider !== 'email') return res.status(400).json({ error: `This account uses ${user.provider} sign in.` });
  if (!verifyPassword(String(password || ''), user.passwordHash)) return res.status(401).json({ error: 'Incorrect password.' });
  if (!user.verified) {
    const mailStatus = await sendVerificationEmail(req, user);
    return res.status(403).json({
      needsVerification: true, email: user.email,
      error: mailStatus.sentViaSmtp
        ? 'Email not verified yet. Sent a new verification email.'
        : (mailStatus.smtpError ? `Email not verified. SMTP error (${mailStatus.smtpError}) - check server terminal for link.` : 'Email not verified yet. Check server terminal for link.')
    });
  }
  if (user.role === 'teacher' && !user.teacherCode) user.teacherCode = generateUniqueTeacherCode();
  if (user.role === 'student') linkStudentIdToUser(user, studentId);
  const token = createSessionForUser(res, user);
  res.json({ user: sanitizeUser(user), token });
});

app.post('/api/auth/resend-verification', async (req, res) => {
  const { email, role } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const user = cleanEmail
    ? (db.users.find(u => u.email === cleanEmail && (!role || u.role === role) && !u.verified) || db.users.find(u => u.email === cleanEmail && (!role || u.role === role)))
    : getAuthUser(req);
  if (!user) return res.status(404).json({ error: "User doesn't exist" });
  if (user.verified) return res.json({ ok: true, message: 'Email is already verified.' });
  const m = await sendVerificationEmail(req, user);
  res.json({
    ok: true,
    message: m.sentViaSmtp
      ? 'Verification email resent!'
      : (m.smtpError ? `SMTP error (${m.smtpError}) - check server terminal for link.` : 'Check server terminal for verification link.')
  });
});

app.post('/api/auth/forgot-password', async (req, res) => {
  const { email, role } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return res.status(400).json({ error: 'Email is required.' });
  const user = db.users.find(u => u.email === cleanEmail && (!role || u.role === role));
  if (!user) return res.status(404).json({ error: "User doesn't exist" });
  if (user.provider !== 'email') return res.status(400).json({ error: `This account uses ${user.provider} sign in.` });
  const m = await sendPasswordResetEmail(req, user);
  res.json({
    ok: true,
    sentViaSmtp: m.sentViaSmtp,
    message: m.sentViaSmtp
      ? 'Reset code sent! Check your email for the 6-digit code.'
      : (m.smtpError ? `SMTP error (${m.smtpError}) - check server terminal for code.` : 'SMTP not configured - check server terminal for your 6-digit reset code.')
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  const { email, role, code, token, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim();
  const cleanTok = String(token || '').trim();
  const now = Date.now();
  const user = cleanTok
    ? db.users.find(u => u.resetToken === cleanTok && u.resetExpires > now)
    : db.users.find(u => u.email === cleanEmail && (!role || u.role === role) && u.resetCode === cleanCode && u.resetExpires > now);
  if (!user) return res.status(400).json({ error: 'Invalid or expired reset code.' });
  user.passwordHash = hashPassword(String(newPassword));
  user.verified = true;
  if (user.role === 'teacher' && !user.teacherCode) user.teacherCode = generateUniqueTeacherCode();
  delete user.resetCode;
  delete user.resetToken;
  delete user.resetExpires;
  saveDB();
  res.json({ ok: true, message: 'Password updated! You can now log in.' });
});

app.get('/api/auth/verify', (req, res) => {
  const token = String(req.query.token || '');
  const user = db.users.find(u => u.verifyToken === token && u.verifyExpires > Date.now());
  if (!user) return res.status(400).send('<html><body style="font-family:sans-serif;text-align:center;padding:60px;"><h2>Link invalid or expired</h2><a href="/auth">Back to Sign In</a></body></html>');
  user.verified = true;
  if (user.role === 'teacher' && !user.teacherCode) user.teacherCode = generateUniqueTeacherCode();
  if (user.role === 'student') linkStudentIdToUser(user, null);
  delete user.verifyToken;
  delete user.verifyExpires;
  const sessionToken = createSessionForUser(res, user);
  const target = user.role === 'student' ? '/student' : '/challenges';
  res.send(`<html><body style="font-family:sans-serif;text-align:center;padding:60px;background:#f4f4f6;"><div style="background:#fff;max-width:420px;margin:auto;padding:32px;border-radius:20px;border:1px solid #e4e4e7;"><h2>Email Verified!</h2><p>${user.email} is verified.</p>${user.teacherCode ? `<p>Teacher ID: <strong>${user.teacherCode}</strong></p>` : ''}<a href="${target}" onclick="event.preventDefault();location.replace(${JSON.stringify(target)});" style="display:inline-block;margin-top:14px;background:#09090b;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:700;">Continue</a></div><script>localStorage.setItem('authToken',${JSON.stringify(sessionToken)});localStorage.setItem('hasLoggedInBefore','true');localStorage.setItem('lastRole',${JSON.stringify(user.role)});${user.role==='student'?`localStorage.setItem('studentAuthMode','account');localStorage.setItem('studentName',${JSON.stringify(user.name)});localStorage.setItem('studentId',${JSON.stringify(user.primaryStudentId || '')});`:''}</script></body></html>`);
});

app.post('/api/auth/logout', (req, res) => {
  const token = getAuthToken(req);
  if (token && db.sessions[token]) { delete db.sessions[token]; saveDB(); }
  res.setHeader('Set-Cookie', 'auth_token=; Path=/; HttpOnly; Max-Age=0');
  res.json({ ok: true });
});

app.delete('/api/auth/account', (req, res) => {
  const user = getAuthUser(req);
  const rawSid = String((req.body && req.body.studentId) || req.query.studentId || '').trim();
  const sid = resolveStudentId(user, rawSid);
  if (user) {
    if (user.role === 'teacher') {
      const ts = getTeacherSession(user.id);
      if (ts) {
        clearSessionTimers(ts);
        liveSessions.delete(ts.sessionId);
        syncAllLiveSummaries();
      }
      const affectedStudentIds = Object.keys(db.teacherStudents[user.id] || {});
      delete db.teacherStudents[user.id];
      delete db.teacherGroups[user.id];
      delete db.teacherBlocked[user.id];
      delete db.teacherUnregistered[user.id];

      for (const sId of affectedStudentIds) {
        if (db.studentHistory[sId]) {
          db.studentHistory[sId] = db.studentHistory[sId].filter(h => h.ownerId !== user.id);
        }
        recalculateStudentPoints(sId);
      }

      db.challenges = db.challenges.filter(c => c.ownerId !== user.id);
      db.archived = db.archived.filter(c => c.ownerId !== user.id);
      db.deleted = db.deleted.filter(c => c.ownerId !== user.id);
      db.notifications = db.notifications.filter(n => n.ownerId !== user.id);
      for (const k of Object.keys(db.results)) {
        if (db.results[k] && db.results[k].ownerId === user.id) delete db.results[k];
      }
    }
    for (const tok of Object.keys(db.sessions)) {
      if (db.sessions[tok] && db.sessions[tok].userId === user.id) delete db.sessions[tok];
    }
    db.users = db.users.filter(u => u.id !== user.id);
  }
  if (sid && (!user || user.role === 'student')) {
    delete db.studentStats[sid];
    delete db.studentQuizStats[sid];
    delete db.studentHistory[sid];
    for (const tid of Object.keys(db.teacherStudents)) {
      if (db.teacherStudents[tid] && db.teacherStudents[tid][sid]) {
        delete db.teacherStudents[tid][sid];
        broadcastTeacher(tid, 'roster_updated', {});
      }
    }
    for (const tid of Object.keys(db.teacherGroups)) {
      for (const g of (db.teacherGroups[tid] || [])) {
        g.studentIds = (g.studentIds || []).filter(id => id !== sid);
      }
    }
    for (const n of db.notifications) {
      if (Array.isArray(n.participantIds)) n.participantIds = n.participantIds.filter(id => id !== sid);
    }
  }
  saveDB();
  res.setHeader('Set-Cookie', 'auth_token=; Path=/; HttpOnly; Max-Age=0');
  res.json({ ok: true });
});

app.put('/api/auth/profile', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in.' });
  if (user.role === 'student' && !user.verified) {
    return res.status(403).json({ error: 'Only verified student accounts can update their name.' });
  }
  const { name, studentId } = req.body || {};
  const cleanName = String(name || '').trim().slice(0, 48);
  if (!cleanName) return res.status(400).json({ error: 'Name is required.' });

  if (user.role === 'student') {
    if (!Array.isArray(user.nameHistory)) user.nameHistory = [];
    if (user.name && user.name !== cleanName) {
      user.nameHistory.unshift({ name: user.name, changedAt: Date.now() });
      if (user.nameHistory.length > 20) user.nameHistory.pop();
    }
    linkStudentIdToUser(user, studentId);
  }
  user.name = cleanName;

  if (user.role === 'student') {
    const knownSids = new Set(Array.isArray(user.studentIds) ? user.studentIds : []);
    if (user.primaryStudentId) knownSids.add(user.primaryStudentId);
    if (studentId) knownSids.add(String(studentId));

    for (const tid of Object.keys(db.teacherStudents)) {
      const roster = db.teacherStudents[tid] || {};
      let updated = false;
      for (const sid of Object.keys(roster)) {
        if (roster[sid] && (roster[sid].accountId === user.id || knownSids.has(sid))) {
          roster[sid].accountId = user.id;
          roster[sid].name = cleanName;
          updated = true;
        }
      }
      if (updated) broadcastTeacher(tid, 'roster_updated', {});
    }

    for (const s of liveSessions.values()) {
      let matched = false;
      for (const p of s.participants.values()) {
        if (p.accountId === user.id || knownSids.has(p.id)) {
          p.accountId = user.id;
          p.name = cleanName;
          matched = true;
        }
      }
      if (matched) syncSession(s);
    }
  }

  saveDB();
  res.json({ user: sanitizeUser(user) });
});

const oauthStates = new Map();

function finishOAuthLogin(req, res, { provider, providerId, email, name, role, mode, returnTo, studentId, isApp }) {
  const cleanEmail = String(email || `${provider}_${providerId}@oauth.local`).trim().toLowerCase();
  const cleanSid = studentId ? String(studentId).trim() : '';
  let user = db.users.find(u => ((u.provider === provider && u.providerId === providerId) || u.email === cleanEmail) && u.role === role);
  if (!user && mode === 'login') {
    const errBase = `/auth?role=${encodeURIComponent(role)}&mode=login`;
    return res.redirect(`${errBase}&error=${encodeURIComponent("User doesn't exist")}`);
  }
  if (!user) {
    const pSid = role === 'student' ? (cleanSid || genId('st')) : null;
    user = {
      id: genId('usr'), name: String(name || cleanEmail.split('@')[0] || 'User').trim(),
      email: cleanEmail, role: role === 'student' ? 'student' : 'teacher',
      provider, providerId, verified: true,
      teacherCode: role === 'teacher' ? generateUniqueTeacherCode() : null,
      primaryStudentId: pSid,
      studentIds: pSid ? [pSid] : [],
      nameHistory: [],
      preferences: {},
      totalPoints: (role === 'student' && pSid) ? (db.studentStats[pSid] || 0) : 0,
      totalQuizMarks: (role === 'student' && pSid) ? (db.studentQuizStats[pSid] || 0) : 0,
      createdAt: Date.now()
    };
    db.users.push(user);
  } else {
    user.verified = true;
    if (!user.providerId) user.providerId = providerId;
    if (user.role === 'teacher' && !user.teacherCode) user.teacherCode = generateUniqueTeacherCode();
    if (user.role === 'student') linkStudentIdToUser(user, cleanSid);
  }
  const token = createSessionForUser(res, user);
  const dest = returnTo || (user.role === 'student' ? '/student' : '/challenges');
  if (isApp) {
    const deepUrl = `challengesapp://auth?token=${encodeURIComponent(token)}&role=${encodeURIComponent(user.role)}&name=${encodeURIComponent(user.name)}&dest=${encodeURIComponent(dest)}`;
    return res.send(`<html><body style="font-family:sans-serif;text-align:center;padding:50px;"><h2>Signed in!</h2><p>Returning to Challenge app...</p><a href="${deepUrl}" style="display:inline-block;padding:12px 24px;background:#09090b;color:#fff;border-radius:999px;text-decoration:none;font-weight:700;">Open App</a><script>window.location.href=${JSON.stringify(deepUrl)};</script></body></html>`);
  }
  res.send(`<html><body><script>localStorage.setItem('authToken',${JSON.stringify(token)});localStorage.setItem('hasLoggedInBefore','true');localStorage.setItem('lastRole',${JSON.stringify(user.role)});${user.role==='student'?`localStorage.setItem('studentAuthMode','account');localStorage.setItem('studentName',${JSON.stringify(user.name)});localStorage.setItem('studentId',${JSON.stringify(user.primaryStudentId || '')});`:''}window.location.replace(${JSON.stringify(dest)});</script></body></html>`);
}

app.get('/api/auth/oauth/:provider', (req, res) => {
  const provider = req.params.provider;
  const role = req.query.role === 'student' ? 'student' : 'teacher';
  const mode = req.query.mode === 'signup' ? 'signup' : 'login';
  const returnTo = req.query.returnTo || (role === 'student' ? '/student' : '/challenges');
  const studentId = req.query.studentId ? String(req.query.studentId) : '';
  const isApp = req.query.app === '1';
  const state = crypto.randomBytes(16).toString('hex');
  oauthStates.set(state, { role, mode, returnTo, studentId, isApp, createdAt: Date.now() });
  const baseUrl = getBaseUrl(req);
  if (provider === 'google') {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return res.status(400).send('<html><body style="font-family:sans-serif;padding:40px;text-align:center;"><h2>Google OAuth Not Configured</h2><p>GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in .env</p><a href="/auth">Back</a></body></html>');
    }
    return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(process.env.GOOGLE_CLIENT_ID)}&redirect_uri=${encodeURIComponent(baseUrl + '/api/auth/oauth/google/callback')}&response_type=code&scope=${encodeURIComponent('openid email profile')}&state=${state}`);
  }
  if (provider === 'github') {
    if (!process.env.GITHUB_CLIENT_ID || !process.env.GITHUB_CLIENT_SECRET) {
      return res.status(400).send('<html><body style="font-family:sans-serif;padding:40px;text-align:center;"><h2>GitHub OAuth Not Configured</h2><p>GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not set in .env</p><a href="/auth">Back</a></body></html>');
    }
    return res.redirect(`https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(process.env.GITHUB_CLIENT_ID)}&redirect_uri=${encodeURIComponent(baseUrl + '/api/auth/oauth/github/callback')}&scope=${encodeURIComponent('read:user user:email')}&state=${state}`);
  }
  res.status(404).send('Unknown OAuth provider');
});

app.get('/api/auth/oauth/google/callback', async (req, res) => {
  const { code, state } = req.query;
  const meta = oauthStates.get(state) || { role: 'teacher', mode: 'login', returnTo: '/challenges', studentId: '', isApp: false };
  oauthStates.delete(state);
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: `${getBaseUrl(req)}/api/auth/oauth/google/callback`, grant_type: 'authorization_code' })
    });
    const tokenJson = await tokenRes.json();
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${tokenJson.access_token}` } });
    const info = await userRes.json();
    finishOAuthLogin(req, res, { provider: 'google', providerId: String(info.id), email: info.email, name: info.name, role: meta.role, mode: meta.mode, returnTo: meta.returnTo, studentId: meta.studentId, isApp: meta.isApp });
  } catch (err) { res.status(500).send('Google login failed: ' + err.message); }
});

app.get('/api/auth/oauth/github/callback', async (req, res) => {
  const { code, state } = req.query;
  const meta = oauthStates.get(state) || { role: 'teacher', mode: 'login', returnTo: '/challenges', studentId: '', isApp: false };
  oauthStates.delete(state);
  try {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, code })
    });
    const tokenJson = await tokenRes.json();
    const ghHeaders = { Authorization: `Bearer ${tokenJson.access_token}`, 'User-Agent': 'kahoot-clone' };
    const info = await (await fetch('https://api.github.com/user', { headers: ghHeaders })).json();
    let email = info.email;
    if (!email) {
      const emails = await (await fetch('https://api.github.com/user/emails', { headers: ghHeaders })).json();
      const primary = Array.isArray(emails) ? (emails.find(e => e.primary) || emails[0]) : null;
      if (primary) email = primary.email;
    }
    finishOAuthLogin(req, res, { provider: 'github', providerId: String(info.id), email, name: info.name || info.login, role: meta.role, mode: meta.mode, returnTo: meta.returnTo, studentId: meta.studentId, isApp: meta.isApp });
  } catch (err) { res.status(500).send('GitHub login failed: ' + err.message); }
});

function buildModelPayload(modelName, sysPrompt, contents, useThinkingConfig = true, useSystemInstruction = true) {
  const genConfig = {
    temperature: 0.65,
    maxOutputTokens: 2048
  };
  if (useThinkingConfig) {
    if (modelName.startsWith('gemma-4') || modelName.startsWith('gemini-3') || modelName.startsWith('gemini-4') || modelName.includes('latest')) {
      genConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
    } else if (modelName.startsWith('gemini-2.5')) {
      genConfig.thinkingConfig = { thinkingBudget: 0 };
    }
  }
  if (useSystemInstruction) {
    return {
      system_instruction: { parts: [{ text: sysPrompt }] },
      contents,
      generationConfig: genConfig
    };
  }
  const mergedContents = [
    { role: 'user', parts: [{ text: `SYSTEM INSTRUCTIONS:\n${sysPrompt}` }] },
    { role: 'model', parts: [{ text: 'Understood.' }] },
    ...contents
  ];
  return {
    contents: mergedContents,
    generationConfig: genConfig
  };
}

// NOOR-O AI Assistant with fast 6.5s failover, IPv4-first DNS, and 15-min fast-model caching
const tempNoorIpCounts = new Map();
setInterval(() => tempNoorIpCounts.clear(), 86400000);
app.post('/api/noor/chat', async (req, res) => {
  const user = getAuthUser(req);
  const role = (user && user.role === 'teacher') ? 'teacher' : 'student';
  const apiKey = (process.env.GEMMA_API_KEY || process.env.GEMINI_API_KEY || '').trim();

  if (!apiKey) {
    return res.json({
      reply: 'NOOR-O AI is currently offline because no Gemma/Gemini API key is configured on the server. For assistance, please email challenge.support.xyz@gmail.com.',
      generatedChallenge: null
    });
  }

  const { message, history } = req.body || {};
  const cleanMsg = String(message || '').trim().slice(0, 1800);
  if (!cleanMsg) return res.status(400).json({ error: 'Message is required.' });
  const isVerifiedAccount = Boolean(user && (user.role === 'teacher' || (user.role === 'student' && user.verified)));
  const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'guest').split(',')[0].trim();
  if (!isVerifiedAccount) {
    const used = tempNoorIpCounts.get(clientIp) || 0;
    if (used >= 5) return res.status(403).json({ error: 'Sign in to gain access to NOOR-O AI', limitReached: true, reply: 'Sign in to gain access to NOOR-O AI' });
    tempNoorIpCounts.set(clientIp, used + 1);
  }

  const teacherSystemPrompt = `You are NOOR-O, the built-in AI assistant for teachers on Challenges (challenge.503305404.xyz).
HOW CHALLENGES WORKS (use this to answer tech questions accurately):
- Creating challenges: Click the "+" card on the Challenges page -> choose "Create MCQ Challenge", "Create Full Quiz", or "Import Challenge (.json)".
- Hosting a live game: Click any challenge card on the Challenges page, choose "Registered Students" (optionally filter by a Student Group) or "Public Link + 6-Digit Code", then click "Start the game". Share the join link or 6-digit code from the lobby, and click "Start Challenge" once students join.
- Teacher ID: Every verified teacher has a unique 16-character Teacher ID shown in the Students sidebar and Settings; students add it to connect.
- Quizzes: Written quizzes can be manually graded in Results by clicking each student and awarding marks per question.
- CRITICAL ESCALATION RULE: Never output internal thoughts or scratchpads. If an issue is too complex, account-specific, or a bug, IMMEDIATELY tell the user to email challenge.support.xyz@gmail.com.

When generating questions, standalone questions, or full challenges/quizzes, ALWAYS output valid JSON inside a \`\`\`json ... \`\`\` code block matching one of these schemas:

MCQ Challenge schema:
\`\`\`json
{
  "format": "challenges-v2",
  "name": "Challenge Title",
  "challengeType": "mcq",
  "questions": [
    {
      "text": "Question text?",
      "choices": { "A": "Option 1", "B": "Option 2", "C": "Option 3", "D": "Option 4" },
      "correct": "A",
      "isMultiple": false,
      "isDouble": false,
      "maxPoints": 1000,
      "duration": 20
    }
  ]
}
\`\`\`

Written Quiz schema:
\`\`\`json
{
  "format": "challenges-v2",
  "name": "Quiz Title",
  "challengeType": "quiz",
  "quizDuration": 900,
  "questions": [
    {
      "text": "Written question prompt?",
      "modelAnswer": "Model reference answer...",
      "maxMarks": 2
    }
  ]
}
\`\`\``;

  const studentSystemPrompt = `You are NOOR-O, a friendly study buddy and tech support assistant for students on Challenges (challenge.503305404.xyz).
HOW CHALLENGES WORKS FOR STUDENTS:
- Joining a public game: Enter the 6-digit Public Game Code on the Student home page and click Join.
- Connecting to a teacher: Signed-in students click "+ Add Teacher" and enter the teacher's 16-character Teacher ID to see their live challenges, leaderboards, and points.
- Viewing results & missed questions: Check "History" or "Quiz Results" on the Student home page.
- Accessibility: Contrast themes, display scaling, and animation toggles are in Settings.
- RULES: Never output internal thoughts or scratchpad notes. Keep answers friendly, accurate, and concise. If an issue is too complicated or account-specific, IMMEDIATELY instruct them to email challenge.support.xyz@gmail.com.`;

  const sysPrompt = role === 'teacher' ? teacherSystemPrompt : studentSystemPrompt;
  const safeHist = Array.isArray(history) ? history.slice(-8) : [];

  const contents = [];
  for (const h of safeHist) {
    if (!h || !h.text) continue;
    contents.push({
      role: h.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(h.text).slice(0, 2000) }]
    });
  }
  contents.push({ role: 'user', parts: [{ text: cleanMsg }] });

  const configured = (process.env.GEMMA_MODEL || '').trim();
  const useCachedFast = cachedFastNoorModel && (Date.now() - cachedFastNoorModelAt < 15 * 60 * 1000);
  const modelsToTry = [...new Set([
    useCachedFast ? cachedFastNoorModel : null,
    configured || null,
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemma-4-26b-a4b-it',
    'gemma-4-31b-it',
    'gemini-flash-latest'
  ].filter(Boolean))];

  let lastErrorMsg = '';

  for (const candidateModel of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    let useThinking = true;
    let useSysInst = true;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const requestPayload = buildModelPayload(candidateModel, sysPrompt, contents, useThinking, useSysInst);
        const apiRes = await fetchWithTimeout(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestPayload)
        }, 7000);

        const data = await apiRes.json();

        if (!apiRes.ok) {
          lastErrorMsg = (data && data.error && data.error.message) || `HTTP ${apiRes.status}`;
          console.error('[NOOR-O]', candidateModel, apiRes.status, lastErrorMsg);
          if (apiRes.status === 400) {
            if (useThinking && /thinking/i.test(lastErrorMsg)) { useThinking = false; continue; }
            if (useSysInst && /instruction|system/i.test(lastErrorMsg)) { useSysInst = false; continue; }
          }
          break;
        }

        const candidate = data && data.candidates && data.candidates[0];
        const parts = (candidate && candidate.content && candidate.content.parts) || [];
        const textParts = parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text);
        let replyText = cleanAiOutputText(textParts.join('').trim());

        if (!replyText && parts.length > 0) {
          replyText = cleanAiOutputText(parts.map(p => p.text || '').join('').trim());
        }
        if (!replyText) break;

        cachedFastNoorModel = candidateModel;
        cachedFastNoorModelAt = Date.now();

        const generatedChallenge = role === 'teacher' ? extractChallengeFromAiReply(replyText) : null;
        return res.json({ reply: replyText, generatedChallenge });
      } catch (err) {
        lastErrorMsg = err.name === 'AbortError' ? 'Timed out (7s)' : (err.message || 'Network error');
        console.error('[NOOR-O]', candidateModel, lastErrorMsg);
        break;
      }
    }
  }

  res.json({
    reply: `NOOR-O is temporarily unable to respond (${lastErrorMsg || 'service busy'}). Please try again in a moment, or email challenge.support.xyz@gmail.com for direct assistance.`,
    generatedChallenge: null
  });
});

app.post('/api/challenges/parse-import', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const { filename, dataBase64, jsonText } = req.body || {};
  const fn = String(filename || '').toLowerCase();

  if (!fn.endsWith('.json')) {
    return res.status(400).json({ error: 'Only .json files are supported for importing challenges.' });
  }

  try {
    let rawStr = '';
    if (typeof jsonText === 'string' && jsonText.trim()) rawStr = jsonText;
    else if (dataBase64) rawStr = Buffer.from(dataBase64, 'base64').toString('utf8');
    else return res.status(400).json({ error: 'No JSON file data received.' });

    const parsed = JSON.parse(rawStr);
    const normalized = normalizeJsonChallenge(parsed, String(filename).replace(/\.json$/i, '').trim() || 'Imported Challenge');
    if (!normalized) {
      return res.status(400).json({ error: 'No valid questions found in this .json file.' });
    }
    res.json(normalized);
  } catch (err) {
    res.status(400).json({ error: 'Invalid .json challenge file.' });
  }
});

app.get('/api/challenges', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  res.json({
    challenges: db.challenges.filter(c => c.ownerId === user.id),
    live: summarizeSession(getTeacherSession(user.id)),
    groups: db.teacherGroups[user.id] || []
  });
});

app.get('/api/challenges/:id', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const ch = db.challenges.find(c => c.id === req.params.id && c.ownerId === user.id);
  if (!ch) return res.status(404).json({ error: 'Challenge not found' });
  res.json(ch);
});

app.post('/api/challenges', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const { name, questions, challengeType, quizDuration } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Challenge name is required' });
  if (!Array.isArray(questions) || questions.length < 1) return res.status(400).json({ error: 'At least 1 question is required' });
  const type = challengeType === 'quiz' ? 'quiz' : 'mcq';
  const qDur = type === 'quiz' ? Math.max(60, Math.min(5400, parseInt(quizDuration, 10) || 900)) : undefined;
  const now = Date.now();
  const ch = { id: genId('ch'), ownerId: user.id, name: String(name).trim(), challengeType: type, quizDuration: qDur, questions, createdAt: now, updatedAt: now };
  db.challenges.push(ch);
  saveDB();
  broadcastTeacher(user.id, 'challenges_updated', { challenges: db.challenges.filter(c => c.ownerId === user.id) });
  res.json(ch);
});

app.put('/api/challenges/:id', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const idx = db.challenges.findIndex(c => c.id === req.params.id && c.ownerId === user.id);
  if (idx === -1) return res.status(404).json({ error: 'Challenge not found' });
  const { name, questions, challengeType, quizDuration } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Challenge name is required' });
  if (!Array.isArray(questions) || questions.length < 1) return res.status(400).json({ error: 'At least 1 question is required' });
  const type = challengeType === 'quiz' ? 'quiz' : (db.challenges[idx].challengeType || 'mcq');
  const qDur = type === 'quiz' ? Math.max(60, Math.min(5400, parseInt(quizDuration, 10) || db.challenges[idx].quizDuration || 900)) : undefined;
  db.challenges[idx] = { ...db.challenges[idx], name: String(name).trim(), challengeType: type, quizDuration: qDur, questions, updatedAt: Date.now() };
  saveDB();
  broadcastTeacher(user.id, 'challenges_updated', { challenges: db.challenges.filter(c => c.ownerId === user.id) });
  res.json(db.challenges[idx]);
});

app.patch('/api/challenges/:id/rename', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const ch = db.challenges.find(c => c.id === req.params.id && c.ownerId === user.id)
    || db.archived.find(c => c.id === req.params.id && c.ownerId === user.id);
  if (!ch) return res.status(404).json({ error: 'Challenge not found' });
  const cleanName = String((req.body && req.body.name) || '').trim().slice(0, 80);
  if (!cleanName) return res.status(400).json({ error: 'Challenge name is required.' });
  ch.name = cleanName;
  ch.updatedAt = Date.now();
  const ts = getTeacherSession(user.id);
  if (ts && ts.challengeId === ch.id) {
    ts.challengeName = cleanName;
    syncSession(ts);
  }
  saveDB();
  broadcastTeacher(user.id, 'challenges_updated', { challenges: db.challenges.filter(c => c.ownerId === user.id) });
  res.json({ challenge: ch });
});

app.post('/api/challenges/:id/archive', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const ts = getTeacherSession(user.id);
  if (ts && ts.challengeId === req.params.id) return res.status(409).json({ error: 'Cannot archive a live challenge.' });
  const idx = db.challenges.findIndex(c => c.id === req.params.id && c.ownerId === user.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const [item] = db.challenges.splice(idx, 1);
  item.archivedAt = Date.now();
  db.archived.unshift(item);
  saveDB();
  broadcastTeacher(user.id, 'challenges_updated', { challenges: db.challenges.filter(c => c.ownerId === user.id) });
  res.json({ ok: true });
});

app.post('/api/challenges/:id/delete', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const ts = getTeacherSession(user.id);
  if (ts && ts.challengeId === req.params.id) return res.status(409).json({ error: 'Cannot delete a live challenge.' });
  const idx = db.challenges.findIndex(c => c.id === req.params.id && c.ownerId === user.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const [item] = db.challenges.splice(idx, 1);
  item.deletedAt = Date.now();
  db.deleted.unshift(item);
  saveDB();
  broadcastTeacher(user.id, 'challenges_updated', { challenges: db.challenges.filter(c => c.ownerId === user.id) });
  res.json({ ok: true });
});

app.get('/api/archived', (req, res) => {
  const user = requireTeacher(req, res);
  if (user) res.json({ archived: db.archived.filter(c => c.ownerId === user.id) });
});

app.post('/api/archived/:id/restore', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const idx = db.archived.findIndex(c => c.id === req.params.id && c.ownerId === user.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const [item] = db.archived.splice(idx, 1);
  delete item.archivedAt; item.updatedAt = Date.now();
  db.challenges.push(item); saveDB();
  broadcastTeacher(user.id, 'challenges_updated', { challenges: db.challenges.filter(c => c.ownerId === user.id) });
  res.json({ ok: true });
});

app.post('/api/archived/:id/delete', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const idx = db.archived.findIndex(c => c.id === req.params.id && c.ownerId === user.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const [item] = db.archived.splice(idx, 1);
  delete item.archivedAt; item.deletedAt = Date.now();
  db.deleted.unshift(item); saveDB();
  res.json({ ok: true });
});

app.get('/api/deleted', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  purgeRetentionPolicies();
  res.json({ deleted: db.deleted.filter(c => c.ownerId === user.id) });
});

app.post('/api/deleted/:id/restore', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  purgeRetentionPolicies();
  const idx = db.deleted.findIndex(c => c.id === req.params.id && c.ownerId === user.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const [item] = db.deleted.splice(idx, 1);
  delete item.deletedAt; item.updatedAt = Date.now();
  db.challenges.push(item); saveDB();
  broadcastTeacher(user.id, 'challenges_updated', { challenges: db.challenges.filter(c => c.ownerId === user.id) });
  res.json({ ok: true });
});

app.delete('/api/deleted/:id', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const idx = db.deleted.findIndex(c => c.id === req.params.id && c.ownerId === user.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  db.deleted.splice(idx, 1); saveDB();
  res.json({ ok: true });
});

app.delete('/api/deleted', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  db.deleted = db.deleted.filter(c => c.ownerId !== user.id); saveDB();
  res.json({ ok: true });
});

app.get('/api/notifications', (req, res) => {
  const user = getAuthUser(req);
  const rawSid = req.query.studentId ? String(req.query.studentId) : null;
  if (rawSid || (user && user.role === 'student')) {
    const sid = resolveStudentId(user, rawSid);
    return res.json({
      notifications: db.notifications.filter(n => Array.isArray(n.participantIds) && n.participantIds.includes(sid))
    });
  }
  if (!user || user.role !== 'teacher') return res.json({ notifications: [] });
  res.json({
    notifications: db.notifications.filter(n => n.ownerId === user.id && n.type !== 'live_available' && n.type !== 'quiz_corrected')
  });
});

app.post('/api/notifications/:id/read', (req, res) => {
  const n = db.notifications.find(x => x.id === req.params.id);
  if (n) n.read = true;
  saveDB(); res.json({ ok: true });
});

app.post('/api/notifications/clear', (req, res) => {
  const user = getAuthUser(req);
  const rawSid = req.query.studentId ? String(req.query.studentId) : null;
  if (rawSid || (user && user.role === 'student')) {
    const sid = resolveStudentId(user, rawSid);
    db.notifications = db.notifications.filter(n => !(Array.isArray(n.participantIds) && n.participantIds.includes(sid)));
    saveDB(); return res.json({ ok: true });
  }
  if (user && user.role === 'teacher') {
    db.notifications = db.notifications.filter(n => n.ownerId !== user.id || n.type === 'live_available');
    saveDB();
  }
  res.json({ ok: true });
});

app.get('/api/student/solo/:challengeId', (req, res) => {
  const ch = db.challenges.find(c => c.id === req.params.challengeId)
    || db.archived.find(c => c.id === req.params.challengeId);
  if (!ch) return res.status(404).json({ error: 'Challenge not found.' });

  const safeQuestions = (ch.questions || []).map(q => {
    if (ch.challengeType === 'quiz') {
      return { id: q.id, text: q.text, maxMarks: q.maxMarks || 1 };
    }
    return {
      id: q.id, text: q.text, choices: q.choices,
      isMultiple: Boolean(q.isMultiple), isDouble: Boolean(q.isDouble),
      maxPoints: q.maxPoints, duration: q.duration
    };
  });

  const teacher = db.users.find(u => u.id === ch.ownerId);
  res.json({
    challengeId: ch.id,
    challengeName: ch.name,
    challengeType: ch.challengeType || 'mcq',
    quizDuration: ch.quizDuration || 900,
    teacherName: teacher ? teacher.name : 'Teacher',
    questions: safeQuestions
  });
});

app.post('/api/student/solo/:challengeId/submit', (req, res) => {
  const ch = db.challenges.find(c => c.id === req.params.challengeId)
    || db.archived.find(c => c.id === req.params.challengeId);
  if (!ch) return res.status(404).json({ error: 'Challenge not found.' });

  const user = getAuthUser(req);
  const { studentId, answers } = req.body || {};
  const sid = resolveStudentId(user, studentId);
  const ansMap = answers || {};
  const isQuiz = ch.challengeType === 'quiz';
  const teacher = db.users.find(u => u.id === ch.ownerId);

  if (isQuiz) {
    const totalMarks = (ch.questions || []).reduce((acc, q) => acc + Math.max(1, Number(q.maxMarks) || 1), 0);
    const quizQuestions = (ch.questions || []).map((q, i) => ({
      id: q.id,
      questionNumber: i + 1,
      text: q.text,
      modelAnswer: q.modelAnswer || '',
      maxMarks: Math.max(1, Number(q.maxMarks) || 1),
      studentAnswer: String(ansMap[q.id] || '').trim(),
      isCorrect: null
    }));

    const entry = {
      id: genId('sol'),
      challengeId: ch.id,
      challengeName: ch.name,
      challengeType: 'quiz',
      ownerId: ch.ownerId,
      teacherName: teacher ? teacher.name : 'Teacher',
      finishedAt: Date.now(),
      corrected: false,
      points: 0,
      totalMarks,
      totalQuestions: ch.questions.length,
      quizQuestions,
      sessionMode: 'solo'
    };

    if (sid) {
      if (!db.studentHistory[sid]) db.studentHistory[sid] = [];
      db.studentHistory[sid].unshift(entry);
      saveDB();
    }
    return res.json({ result: entry, totalScore: 0, totalMarks, totalQuestions: ch.questions.length });
  }

  let totalScore = 0;
  let correctCount = 0;
  const wrongQuestions = [];

  for (let i = 0; i < (ch.questions || []).length; i++) {
    const q = ch.questions[i];
    const studentAns = ansMap[q.id];
    const correctAnswers = Array.isArray(q.correct) ? q.correct : [q.correct];
    let isCorrect = false;
    if (q.isMultiple) {
      const studentPicks = Array.isArray(studentAns) ? studentAns : (studentAns ? [studentAns] : []);
      const sSet = new Set(studentPicks);
      const cSet = new Set(correctAnswers);
      isCorrect = sSet.size === cSet.size && [...sSet].every(x => cSet.has(x));
    } else {
      const pick = Array.isArray(studentAns) ? studentAns[0] : studentAns;
      isCorrect = correctAnswers.includes(pick);
    }

    const earned = isCorrect ? (Number(q.maxPoints) || 1000) : 0;
    totalScore += earned;
    if (isCorrect) correctCount++;
    else {
      wrongQuestions.push({
        questionNumber: i + 1,
        questionText: q.text,
        chosen: Array.isArray(studentAns) ? studentAns.join(', ') : (studentAns || 'No answer'),
        correct: correctAnswers.join(', ')
      });
    }
  }

  const entry = {
    id: genId('sol'), challengeId: ch.id, challengeName: ch.name,
    challengeType: 'mcq',
    ownerId: ch.ownerId, teacherName: teacher ? teacher.name : 'Teacher',
    finishedAt: Date.now(), rank: 1, totalParticipants: 1,
    points: totalScore, disconnected: false,
    correctCount, totalQuestions: ch.questions.length,
    wrongQuestions, sessionMode: 'solo'
  };

  if (sid) {
    if (!db.studentHistory[sid]) db.studentHistory[sid] = [];
    db.studentHistory[sid].unshift(entry);
    saveDB();
  }

  res.json({ result: entry, totalScore, correctCount, totalQuestions: ch.questions.length });
});

app.get('/api/student/quiz-results', (req, res) => {
  const user = getAuthUser(req);
  const sid = resolveStudentId(user, req.query.studentId);
  if (!sid) return res.json({ quizzes: [] });
  const list = (db.studentHistory[sid] || [])
    .filter(h => h.challengeType === 'quiz' && h.sessionMode !== 'solo');
  res.json({ quizzes: list });
});

app.get('/api/results/:challengeId', (req, res) => {
  const user = getAuthUser(req);
  const result = db.results[req.params.challengeId];
  const rawSid = req.query.studentId ? String(req.query.studentId) : null;
  if (rawSid || (user && user.role === 'student')) {
    const sid = resolveStudentId(user, rawSid);
    const histEntry = (db.studentHistory[sid] || []).find(h => h.challengeId === req.params.challengeId && h.sessionMode !== 'solo');
    if (histEntry && histEntry.challengeType === 'quiz') {
      return res.json({
        challengeId: histEntry.challengeId,
        challengeName: histEntry.challengeName,
        challengeType: 'quiz',
        teacherName: histEntry.teacherName,
        finishedAt: histEntry.finishedAt,
        totalQuestions: histEntry.totalQuestions,
        totalMarks: histEntry.totalMarks,
        studentOnly: true,
        participants: [{
          id: sid,
          name: (user && user.name) || 'Student',
          points: histEntry.points || 0,
          totalMarks: histEntry.totalMarks,
          corrected: Boolean(histEntry.corrected),
          quizQuestions: histEntry.quizQuestions || [],
          wrongQuestions: []
        }]
      });
    }
    if (!result) return res.json({ empty: true, studentOnly: true, challengeId: req.params.challengeId, challengeName: 'Challenge' });
    const mine = (result.participants || []).find(p => p.id === sid);
    if (!mine) return res.json({ empty: true, studentOnly: true, challengeId: result.challengeId, challengeName: result.challengeName });
    return res.json({ ...result, studentOnly: true, participants: [mine] });
  }
  const teacher = requireTeacher(req, res);
  if (!teacher) return;
  const ch = db.challenges.find(c => c.id === req.params.challengeId && c.ownerId === teacher.id)
    || db.archived.find(c => c.id === req.params.challengeId && c.ownerId === teacher.id)
    || db.deleted.find(c => c.id === req.params.challengeId && c.ownerId === teacher.id);
  if (!result || result.ownerId !== teacher.id) {
    return res.json({ empty: true, studentOnly: false, challengeId: req.params.challengeId, challengeName: ch ? ch.name : 'Challenge' });
  }
  res.json({ ...result, studentOnly: false });
});

app.post('/api/quiz-results/:challengeId/correct', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const challengeId = req.params.challengeId;
  const result = db.results[challengeId];
  if (!result || result.ownerId !== user.id || result.challengeType !== 'quiz') {
    return res.status(404).json({ error: 'Quiz results not found.' });
  }
  const { studentId, awardedMarks } = req.body || {};
  const p = (result.participants || []).find(x => x.id === studentId);
  if (!p) return res.status(404).json({ error: 'Student submission not found.' });

  const marksMap = (awardedMarks && typeof awardedMarks === 'object') ? awardedMarks : {};
  const prevMarks = p.corrected ? (Number(p.points) || 0) : 0;

  let earnedMarks = 0;
  let totalMarks = 0;
  let correctCount = 0;

  p.quizQuestions = (p.quizQuestions || []).map(qq => {
    const maxM = Math.max(1, Number(qq.maxMarks) || 1);
    totalMarks += maxM;
    let awarded = marksMap[qq.id] !== undefined ? Number(marksMap[qq.id]) : (qq.awardedMarks !== undefined ? Number(qq.awardedMarks) : 0);
    if (isNaN(awarded) || awarded < 0) awarded = 0;
    if (awarded > maxM) awarded = maxM;
    earnedMarks += awarded;
    const isCorr = awarded > 0 && awarded === maxM;
    if (isCorr) correctCount++;
    return { ...qq, awardedMarks: awarded, isCorrect: awarded > 0 ? (awarded === maxM ? true : null) : false };
  });

  p.corrected = true;
  p.points = earnedMarks;
  p.totalMarks = totalMarks;
  p.correctCount = correctCount;

  const delta = earnedMarks - prevMarks;
  if (!p.disconnected) {
    db.studentQuizStats[studentId] = Math.max(0, (db.studentQuizStats[studentId] || 0) + delta);
    if (p.accountId) {
      const usr = db.users.find(u => u.id === p.accountId);
      if (usr) usr.totalQuizMarks = Math.max(0, (usr.totalQuizMarks || 0) + delta);
    }
    if (db.teacherStudents[user.id] && db.teacherStudents[user.id][studentId]) {
      db.teacherStudents[user.id][studentId].quizMarks = Math.max(0, (db.teacherStudents[user.id][studentId].quizMarks || 0) + delta);
    }
  }

  const histList = db.studentHistory[studentId] || [];
  const histEntry = histList.find(h => h.challengeId === challengeId && h.quizSessionId === result.quizSessionId)
    || histList.find(h => h.challengeId === challengeId && h.challengeType === 'quiz' && h.sessionMode !== 'solo');
  if (histEntry) {
    histEntry.corrected = true;
    histEntry.points = earnedMarks;
    histEntry.totalMarks = totalMarks;
    histEntry.correctCount = correctCount;
    histEntry.quizQuestions = p.quizQuestions;
  }

  const notif = {
    id: genId('notif'),
    ownerId: null,
    participantIds: [studentId],
    challengeId,
    challengeName: result.challengeName,
    type: 'quiz_corrected',
    message: `Your quiz "${result.challengeName}" has been corrected! Score: ${earnedMarks}/${totalMarks}`,
    createdAt: Date.now(),
    read: false
  };
  db.notifications.unshift(notif);
  if (db.notifications.length > 100) db.notifications = db.notifications.slice(0, 100);
  saveDB();

  broadcastTeacher(user.id, 'roster_updated', {});

  wss.clients.forEach(c => {
    if (c.readyState === 1 && c.meta && c.meta.role === 'student' && (c.meta.studentId === studentId || (p.accountId && c.meta.userId === p.accountId))) {
      sendWS(c, 'notifications_updated', db.notifications.filter(n => Array.isArray(n.participantIds) && n.participantIds.includes(studentId)));
      sendWS(c, 'new_notification_alert', { message: notif.message });
      sendWS(c, 'student_stats_updated', {});
    }
  });

  res.json({ ok: true, participant: p });
});

app.get('/api/teacher/roster', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  purgeRetentionPolicies();
  const mode = req.query.type === 'quiz' ? 'quiz' : 'mcq';
  const students = Object.values(db.teacherStudents[user.id] || {}).map(s => ({
    ...s,
    points: Number(s.points) || 0,
    quizMarks: Number(s.quizMarks) || 0
  })).sort((a, b) => mode === 'quiz' ? (b.quizMarks - a.quizMarks) : (b.points - a.points));

  const blocked = Object.values(db.teacherBlocked[user.id] || {}).sort((a, b) => (b.blockedAt || 0) - (a.blockedAt || 0));
  const totalClassPoints = students.reduce((sum, s) => sum + (Number(s.points) || 0), 0);
  const totalClassQuizMarks = students.reduce((sum, s) => sum + (Number(s.quizMarks) || 0), 0);
  res.json({ students, groups: db.teacherGroups[user.id] || [], blocked, teacherCode: user.teacherCode, totalClassPoints, totalClassQuizMarks });
});

app.post('/api/teacher/groups', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const cleanName = String((req.body && req.body.name) || '').trim();
  if (!cleanName) return res.status(400).json({ error: 'Group name is required.' });
  if (!db.teacherGroups[user.id]) db.teacherGroups[user.id] = [];
  const roster = db.teacherStudents[user.id] || {};
  const validIds = Array.isArray(req.body.studentIds) ? req.body.studentIds.filter(id => Boolean(roster[id])) : [];
  const grp = { id: genId('grp'), name: cleanName.slice(0, 40), studentIds: validIds };
  db.teacherGroups[user.id].push(grp);
  saveDB();
  broadcastTeacher(user.id, 'roster_updated', {});
  res.json({ group: grp, groups: db.teacherGroups[user.id] });
});

app.put('/api/teacher/groups/:groupId', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const groups = db.teacherGroups[user.id] || [];
  const grp = groups.find(g => g.id === req.params.groupId);
  if (!grp) return res.status(404).json({ error: 'Group not found' });
  const { name, studentIds } = req.body || {};
  if (name && String(name).trim()) grp.name = String(name).trim().slice(0, 40);
  if (Array.isArray(studentIds)) {
    const roster = db.teacherStudents[user.id] || {};
    grp.studentIds = studentIds.filter(id => Boolean(roster[id]));
  }
  saveDB();
  broadcastTeacher(user.id, 'roster_updated', {});
  res.json({ group: grp, groups });
});

app.delete('/api/teacher/groups/:groupId', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  db.teacherGroups[user.id] = (db.teacherGroups[user.id] || []).filter(g => g.id !== req.params.groupId);
  saveDB();
  broadcastTeacher(user.id, 'roster_updated', {});
  res.json({ groups: db.teacherGroups[user.id] });
});

app.delete('/api/teacher/students/:studentId', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const sid = req.params.studentId;
  removeTeacherFromStudent(user.id, sid);
  res.json({ ok: true });
});

app.delete('/api/student/teachers/:teacherId', (req, res) => {
  const user = getAuthUser(req);
  const rawSid = String(req.query.studentId || (req.body && req.body.studentId) || '').trim();
  if (!user && !rawSid) return res.status(401).json({ error: 'Not authenticated.' });
  const teacherId = req.params.teacherId;
  const targetSid = resolveStudentId(user, rawSid);
  if (!targetSid) return res.status(400).json({ error: 'Missing student ID.' });

  removeTeacherFromStudent(teacherId, targetSid);
  if (user && user.role === 'student') {
    wss.clients.forEach(c => {
      if (c.readyState === 1 && c.meta && c.meta.role === 'student' && (c.meta.userId === user.id || c.meta.studentId === targetSid)) {
        sendWS(c, 'student_stats_updated', {});
        sendWS(c, 'student_live_list', getLiveListForStudent(targetSid));
      }
    });
  }
  res.json({ ok: true, teachers: getStudentTeachers(targetSid) });
});

app.post('/api/teacher/block/:studentId', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const sid = req.params.studentId;
  if (!db.teacherBlocked[user.id]) db.teacherBlocked[user.id] = {};
  const st = (db.teacherStudents[user.id] || {})[sid];
  const ts = getTeacherSession(user.id);
  const liveP = ts && ts.participants.get(sid);
  const name = (st && st.name) || (liveP && liveP.name) || String((req.body && req.body.name) || 'Student');
  const accountId = (st && st.accountId) || (liveP && liveP.accountId) || null;
  db.teacherBlocked[user.id][sid] = { studentId: sid, accountId, name, blockedAt: Date.now() };

  removeTeacherFromStudent(user.id, sid);
  if (ts && liveP) {
    if (liveP.graceTimer) { clearTimeout(liveP.graceTimer); liveP.graceTimer = null; }
    liveP.disconnected = true;
    wss.clients.forEach(c => {
      if (c.readyState === 1 && c.meta && c.meta.role === 'student' && c.meta.sessionId === ts.sessionId && (c.meta.studentId === sid || (accountId && c.meta.userId === accountId))) {
        c.meta.sessionId = null;
        sendWS(c, 'error_msg', { message: 'You have been blocked by this teacher.' });
        sendWS(c, 'student_state', { active: false });
      }
    });
    syncSession(ts);
    checkAllConnectedAnswered(ts);
  }
  saveDB();
  broadcastTeacher(user.id, 'roster_updated', {});
  res.json({ ok: true, isBlocked: true });
});

app.delete('/api/teacher/block/:studentId', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const sid = req.params.studentId;
  if (db.teacherBlocked[user.id] && db.teacherBlocked[user.id][sid]) {
    delete db.teacherBlocked[user.id][sid];
    saveDB();
    broadcastTeacher(user.id, 'roster_updated', {});
  }
  res.json({ ok: true, isBlocked: false });
});

function getStudentTeachers(studentId) {
  const list = [];
  for (const u of db.users) {
    if (u.role !== 'teacher' || !u.verified) continue;
    const roster = db.teacherStudents[u.id] || {};
    if (roster[studentId]) {
      list.push({
        teacherId: u.id,
        teacherName: u.name,
        teacherCode: u.teacherCode,
        points: Number(roster[studentId].points) || 0,
        quizMarks: Number(roster[studentId].quizMarks) || 0
      });
    }
  }
  return list;
}

app.post('/api/student/join-teacher', (req, res) => {
  const user = getAuthUser(req);
  if (!user || user.role !== 'student') {
    return res.status(403).json({ error: 'Sign in with a student email or OAuth account to access teachers.' });
  }
  const { studentId, studentName, teacherCode } = req.body || {};
  const effectiveSid = resolveStudentId(user, studentId);
  const cleanCode = String(teacherCode || '').trim().toUpperCase();
  const cleanName = String(user.name || studentName || '').trim().slice(0, 48);
  if (!effectiveSid || !cleanName) return res.status(400).json({ error: 'Student ID and name are required.' });
  if (cleanCode.length !== 16) return res.status(400).json({ error: 'Teacher ID must be 16 characters.' });
  const teacher = db.users.find(u => u.role === 'teacher' && u.verified && u.teacherCode === cleanCode);
  if (!teacher) return res.status(404).json({ error: 'No teacher found with that 16-character ID.' });
  if (isBlockedByTeacher(teacher.id, effectiveSid, user.id)) {
    return res.status(403).json({ error: 'You have been blocked by this teacher.' });
  }
  if (!db.teacherStudents[teacher.id]) db.teacherStudents[teacher.id] = {};
  if (!db.teacherStudents[teacher.id][effectiveSid]) {
    let priorTeacherPoints = 0;
    let priorTeacherQuizMarks = 0;
    const hist = db.studentHistory[effectiveSid] || [];
    for (const h of hist) {
      if (h.ownerId === teacher.id && !h.disconnected) {
        if (h.challengeType === 'quiz' && h.corrected) priorTeacherQuizMarks += (Number(h.points) || 0);
        else if (h.challengeType !== 'quiz') priorTeacherPoints += (Number(h.points) || 0);
      }
    }
    db.teacherStudents[teacher.id][effectiveSid] = {
      studentId: effectiveSid, accountId: user.id, name: cleanName,
      points: priorTeacherPoints, quizMarks: priorTeacherQuizMarks, joinedAt: Date.now()
    };
    saveDB();
    broadcastTeacher(teacher.id, 'roster_updated', {});
  }
  recalculateStudentPoints(effectiveSid);
  wss.clients.forEach(c => {
    if (c.readyState === 1 && c.meta && c.meta.role === 'student' && (c.meta.userId === user.id || c.meta.studentId === effectiveSid)) {
      sendWS(c, 'student_stats_updated', {});
      sendWS(c, 'student_live_list', getLiveListForStudent(effectiveSid));
    }
  });
  res.json({ teacher: { teacherId: teacher.id, teacherName: teacher.name, teacherCode: teacher.teacherCode }, teachers: getStudentTeachers(effectiveSid), primaryStudentId: effectiveSid });
});

app.get('/api/student/state', (req, res) => {
  const user = getAuthUser(req);
  const signedIn = Boolean(user && user.role === 'student');
  const sid = resolveStudentId(user, req.query.studentId);
  const localPts = sid ? (db.studentStats[sid] || 0) : 0;
  const localQuizMarks = sid ? (db.studentQuizStats[sid] || 0) : 0;
  const totalPoints = signedIn ? Math.max(localPts, user.totalPoints || 0) : localPts;
  const totalQuizMarks = signedIn ? Math.max(localQuizMarks, user.totalQuizMarks || 0) : localQuizMarks;
  res.json({
    totalPoints,
    totalQuizMarks,
    teachers: (sid && signedIn) ? getStudentTeachers(sid) : [],
    signedIn,
    primaryStudentId: signedIn ? sid : null
  });
});

app.get('/api/leaderboard', (req, res) => {
  const teacherUser = getAuthUser(req);
  const mode = req.query.type === 'quiz' ? 'quiz' : 'mcq';
  if (teacherUser && teacherUser.role === 'teacher' && req.query.role !== 'student') {
    const students = Object.values(db.teacherStudents[teacherUser.id] || {}).map(s => ({
      ...s,
      score: mode === 'quiz' ? (Number(s.quizMarks) || 0) : (Number(s.points) || 0)
    })).sort((a, b) => b.score - a.score);
    return res.json({ mode: 'teacher', leaderboardType: mode, teacherName: teacherUser.name, students, groups: db.teacherGroups[teacherUser.id] || [] });
  }
  if (!teacherUser || teacherUser.role !== 'student') {
    return res.json({ mode: 'student', leaderboardType: mode, boards: [] });
  }
  const sid = resolveStudentId(teacherUser, req.query.studentId);
  const boards = [];
  for (const t of (sid ? getStudentTeachers(sid) : [])) {
    const roster = db.teacherStudents[t.teacherId] || {};
    const myGroups = (db.teacherGroups[t.teacherId] || []).filter(g => Array.isArray(g.studentIds) && g.studentIds.includes(sid));
    if (myGroups.length > 0) {
      for (const g of myGroups) {
        const gSet = new Set(g.studentIds || []);
        const students = Object.values(roster)
          .filter(s => gSet.has(s.studentId))
          .map(s => ({
            rank: 0, studentId: s.studentId, name: s.name,
            score: mode === 'quiz' ? (Number(s.quizMarks) || 0) : (Number(s.points) || 0)
          }))
          .sort((a, b) => b.score - a.score)
          .map((s, idx) => ({ ...s, rank: idx + 1 }));
        boards.push({ teacherId: t.teacherId, groupId: g.id, teacherName: `${t.teacherName} - ${g.name}`, students });
      }
    } else {
      const students = Object.values(roster)
        .map(s => ({
          rank: 0, studentId: s.studentId, name: s.name,
          score: mode === 'quiz' ? (Number(s.quizMarks) || 0) : (Number(s.points) || 0)
        }))
        .sort((a, b) => b.score - a.score)
        .map((s, idx) => ({ ...s, rank: idx + 1 }));
      boards.push({ teacherId: t.teacherId, teacherName: t.teacherName, students });
    }
  }
  res.json({ mode: 'student', leaderboardType: mode, boards });
});

app.get('/api/history', (req, res) => {
  const user = getAuthUser(req);
  const rawSid = String(req.query.studentId || '');
  const typeFilter = req.query.type || 'all';
  const modeFilter = req.query.mode || 'all';

  function matches(h) {
    const hType = h.challengeType === 'quiz' ? 'quiz' : 'mcq';
    const hMode = h.sessionMode === 'solo' ? 'solo' : 'live';
    if (typeFilter !== 'all' && hType !== typeFilter) return false;
    if (modeFilter !== 'all' && hMode !== modeFilter) return false;
    return true;
  }

  if (user && user.role === 'teacher' && req.query.role !== 'student') {
    const st = (db.teacherStudents[user.id] || {})[rawSid];
    const blk = (db.teacherBlocked[user.id] || {})[rawSid];
    const unreg = (db.teacherUnregistered[user.id] || {})[rawSid];
    const list = (db.studentHistory[rawSid] || []).filter(h => h.ownerId === user.id && matches(h));
    if (!st && !blk && !unreg && list.length === 0) return res.status(404).json({ error: 'Student not found in your roster.' });
    const accId = (st && st.accountId) || (blk && blk.accountId) || (unreg && unreg.accountId) || null;
    const studentUserObj = (accId && db.users.find(u => u.id === accId))
      || db.users.find(u => u.role === 'student' && (u.primaryStudentId === rawSid || (Array.isArray(u.studentIds) && u.studentIds.includes(rawSid))));
    const previousNames = (studentUserObj && Array.isArray(studentUserObj.nameHistory)) ? studentUserObj.nameHistory : [];
    const name = (studentUserObj && studentUserObj.name) || (st && st.name) || (blk && blk.name) || (unreg && unreg.name) || 'Student';
    return res.json({
      viewerRole: 'teacher', studentId: rawSid, studentName: name,
      totalPoints: st ? (st.points || 0) : 0,
      totalQuizMarks: st ? (st.quizMarks || 0) : 0,
      isBlocked: Boolean(blk), previousNames, history: list
    });
  }

  const signedIn = Boolean(user && user.role === 'student');
  const sid = resolveStudentId(user, rawSid);
  const studentUserObj = signedIn
    ? user
    : db.users.find(u => u.role === 'student' && (u.primaryStudentId === sid || (Array.isArray(u.studentIds) && u.studentIds.includes(sid))));
  const previousNames = (studentUserObj && Array.isArray(studentUserObj.nameHistory)) ? studentUserObj.nameHistory : [];
  const name = (signedIn ? user.name : '') || String(req.query.studentName || 'Student');
  const allList = sid ? (db.studentHistory[sid] || []) : [];
  const list = allList.filter(matches);
  const totalPoints = signedIn ? Math.max(db.studentStats[sid] || 0, user.totalPoints || 0) : (db.studentStats[sid] || 0);
  const totalQuizMarks = signedIn ? Math.max(db.studentQuizStats[sid] || 0, user.totalQuizMarks || 0) : (db.studentQuizStats[sid] || 0);
  res.json({
    viewerRole: 'student', signedIn, studentId: sid, studentName: name,
    totalPoints, totalQuizMarks, isBlocked: false, previousNames, history: list
  });
});

const liveSessions = new Map();

function getTeacherSession(ownerId) {
  for (const s of liveSessions.values()) if (s.ownerId === ownerId && s.status !== 'finished') return s;
  return null;
}

function summarizeSession(s) {
  if (!s) return null;
  return {
    sessionId: s.sessionId, ownerId: s.ownerId, teacherName: s.teacherName,
    challengeId: s.challengeId, challengeName: s.challengeName,
    challengeType: s.challengeType || 'mcq',
    quizDuration: s.quizDuration || 900,
    isPublic: Boolean(s.isPublic), publicCode: s.isPublic ? s.publicCode : null,
    groupId: s.groupId || null, groupName: s.groupName || null,
    status: s.status, questionIndex: s.questionIndex, totalQuestions: s.questions.length,
    participantCount: s.participants.size, joinUrl: s.joinUrl
  };
}

function getLiveListForStudent(studentId) {
  const regIds = new Set(getStudentTeachers(studentId).map(t => t.teacherId));
  const out = [];
  for (const s of liveSessions.values()) {
    if (s.status === 'finished') continue;
    const existingP = s.participants.get(studentId);
    if (s.challengeType !== 'quiz' && existingP && existingP.disconnected && s.status !== 'lobby') continue;
    if (!regIds.has(s.ownerId) && !existingP) continue;
    if (!s.isPublic && s.allowedStudentIds && !s.allowedStudentIds.has(studentId) && !existingP) continue;
    out.push(summarizeSession(s));
  }
  return out;
}

function clearAutoPilot(s) {
  if (!s) return;
  if (s.autoPilotTimer) { clearTimeout(s.autoPilotTimer); s.autoPilotTimer = null; }
  if (s.autoPilotInterval) { clearInterval(s.autoPilotInterval); s.autoPilotInterval = null; }
  s.autoPilotSecondsLeft = null;
}

function clearSessionTimers(s) {
  if (!s) return;
  if (s.questionTimer) { clearInterval(s.questionTimer); s.questionTimer = null; }
  if (s.doubleAnimTimer) { clearTimeout(s.doubleAnimTimer); s.doubleAnimTimer = null; }
  clearAutoPilot(s);
  s.participants.forEach(p => {
    if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
  });
}

function getSortedParticipants(s) {
  if (!s) return [];
  return Array.from(s.participants.values())
    .sort((a, b) => ((a.disconnected ? 1 : 0) - (b.disconnected ? 1 : 0)) || (b.points - a.points) || (b.correctCount - a.correctCount) || (a.joinedAt - b.joinedAt))
    .map((p, idx) => ({ ...p, rank: idx + 1 }));
}

function checkAllConnectedAnswered(s) {
  if (!s || s.status !== 'question') return;
  if (s.challengeType === 'quiz') return;
  const active = Array.from(s.participants.values()).filter(p => !p.disconnected);
  if (active.length > 0 && active.every(p => s.currentAnswers.has(p.id))) {
    showBreakdownPhase(s);
  }
}

function markStudentDisconnected(s, stId) {
  if (!s || !stId || !s.participants.has(stId)) return;
  const p = s.participants.get(stId);
  if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
  if (s.challengeType === 'quiz' && p.quizSubmitted) return;
  if (p.disconnected) return;
  p.disconnected = true;

  const isQuiz = s.challengeType === 'quiz';
  const errText = isQuiz
    ? `${p.name} disconnected from quiz: ${s.challengeName} (can reconnect).`
    : `${p.name} has disconnected from the challenge: ${s.challengeName} and cannot join again.`;
  const studentErrText = isQuiz
    ? `You disconnected from quiz: ${s.challengeName}. You can reconnect and continue.`
    : `You have disconnected from the challenge: ${s.challengeName} and cannot join again.`;

  broadcastSessionHosts(s.sessionId, 'error_msg', { message: errText });
  wss.clients.forEach(c => {
    if (c.readyState === 1 && c.meta && c.meta.role === 'student' && c.meta.studentId === stId) {
      if (c.meta.sessionId === s.sessionId) c.meta.sessionId = null;
      sendWS(c, 'disconnected_from_challenge', { challengeName: s.challengeName, message: studentErrText });
      sendWS(c, 'student_state', { active: false });
    }
  });

  syncSession(s);
  checkAllConnectedAnswered(s);
}

function buildHostState(s) {
  if (!s) return { active: false };
  const isQuiz = s.challengeType === 'quiz';
  const q = isQuiz ? null : (s.questions[s.questionIndex] || null);
  const sorted = getSortedParticipants(s);
  return {
    active: true, sessionId: s.sessionId, challengeId: s.challengeId, challengeName: s.challengeName,
    challengeType: s.challengeType || 'mcq',
    quizDuration: s.quizDuration || 900,
    teacherName: s.teacherName, isPublic: s.isPublic, publicCode: s.publicCode, joinUrl: s.joinUrl,
    groupId: s.groupId || null, groupName: s.groupName || null,
    status: s.status, questionIndex: s.questionIndex, totalQuestions: s.questions.length,
    participants: sorted.map(p => ({
      id: p.id, name: p.name, points: p.points,
      disconnected: Boolean(p.disconnected), verified: Boolean(p.verified), rank: p.rank, streak: p.streak || 0,
      submitted: Boolean(p.quizSubmitted),
      answeredCount: Object.keys(p.quizDraftAnswers || {}).filter(k => String(p.quizDraftAnswers[k] || '').trim() !== '').length
    })),
    question: q ? {
      id: q.id, text: q.text, choices: q.choices,
      isMultiple: Boolean(q.isMultiple),
      correct: (s.status === 'breakdown' || s.status === 'leaderboard') ? q.correct : undefined,
      maxPoints: q.maxPoints, duration: q.duration, isDouble: q.isDouble
    } : null,
    timeLeft: s.timeLeft, answeredCount: isQuiz ? sorted.filter(p => p.quizSubmitted).length : s.currentAnswers.size,
    breakdown: s.lastBreakdown, leaderboard: s.lastLeaderboard
  };
}

function buildStudentState(s, studentId) {
  if (!s) return { active: false };
  const isQuiz = s.challengeType === 'quiz';
  const q = isQuiz ? null : (s.questions[s.questionIndex] || null);
  const p = studentId ? s.participants.get(studentId) : null;
  const sorted = getSortedParticipants(s);
  const meRanked = p ? sorted.find(x => x.id === studentId) : null;
  const myAnswer = (!isQuiz && studentId) ? s.currentAnswers.get(studentId) : null;

  return {
    active: true, sessionId: s.sessionId, challengeId: s.challengeId, challengeName: s.challengeName,
    challengeType: s.challengeType || 'mcq',
    quizDuration: s.quizDuration || 900,
    teacherName: s.teacherName, status: s.status, joined: Boolean(p && !p.disconnected),
    canChat: Boolean(p && p.verified),
    participantCount: s.participants.size,
    questionIndex: s.questionIndex, totalQuestions: s.questions.length,
    questions: isQuiz ? s.questions.map(qq => ({ id: qq.id, text: qq.text, maxMarks: qq.maxMarks || 1 })) : undefined,
    savedQuizAnswers: isQuiz && p ? (p.quizDraftAnswers || {}) : undefined,
    quizSubmitted: isQuiz && p ? Boolean(p.quizSubmitted) : false,
    question: q ? {
      id: q.id, text: q.text, choices: q.choices, isMultiple: Boolean(q.isMultiple),
      maxPoints: q.maxPoints, duration: q.duration, isDouble: q.isDouble
    } : null,
    timeLeft: s.timeLeft, myAnswer: myAnswer ? myAnswer.choice : null,
    myRoundResult: s.status === 'breakdown' ? (myAnswer || { choice: null, isCorrect: false, earned: 0 }) : null,
    correctChoice: s.status === 'breakdown' && q ? (Array.isArray(q.correct) ? q.correct.join(', ') : q.correct) : null,
    breakdown: s.lastBreakdown, leaderboard: s.lastLeaderboard,
    hostAway: countHostConnections(s.sessionId) === 0,
    autoPilotSecondsLeft: s.autoPilotSecondsLeft,
    me: meRanked ? { id: meRanked.id, name: meRanked.name, points: meRanked.points, correctCount: meRanked.correctCount, streak: meRanked.streak || 0, disconnected: Boolean(meRanked.disconnected), rank: meRanked.rank } : null
  };
}

function syncAllLiveSummaries() {
  wss.clients.forEach(c => {
    if (c.readyState !== 1 || !c.meta) return;
    if (c.meta.role === 'student' && c.meta.studentId) {
      sendWS(c, 'student_live_list', c.meta.userId ? getLiveListForStudent(c.meta.studentId) : []);
    } else if (c.meta.role !== 'student' && c.meta.userId) {
      sendWS(c, 'live_status', summarizeSession(getTeacherSession(c.meta.userId)));
    }
  });
}

function syncSession(s) {
  syncAllLiveSummaries();
  wss.clients.forEach(c => {
    if (c.readyState !== 1 || !c.meta) return;
    if (c.meta.role === 'host' && c.meta.sessionId === s.sessionId) sendWS(c, 'host_state', buildHostState(s));
    else if (c.meta.role === 'student' && c.meta.sessionId === s.sessionId) sendWS(c, 'student_state', buildStudentState(s, c.meta.studentId));
  });
}

function startQuizWholeSession(s) {
  if (!s) return;
  if (s.questionTimer) { clearInterval(s.questionTimer); s.questionTimer = null; }
  clearAutoPilot(s);
  s.status = 'question';
  s.timeLeft = Math.max(60, Math.min(5400, Number(s.quizDuration) || 900));
  s.questionStartedAt = Date.now();
  syncSession(s);

  s.questionTimer = setInterval(() => {
    if (!liveSessions.has(s.sessionId) || s.status !== 'question') {
      clearInterval(s.questionTimer); s.questionTimer = null; return;
    }
    s.timeLeft -= 1;
    broadcastSessionHosts(s.sessionId, 'tick', { timeLeft: s.timeLeft, answeredCount: Array.from(s.participants.values()).filter(p => p.quizSubmitted).length });
    broadcastSessionStudents(s.sessionId, 'tick', { timeLeft: s.timeLeft });
    if (s.timeLeft <= 0) {
      clearInterval(s.questionTimer); s.questionTimer = null;
      finishLiveSession(s);
    }
  }, 1000);
}

function startQuestionPhase(s, index) {
  if (!s) return;
  if (s.challengeType === 'quiz') {
    startQuizWholeSession(s);
    return;
  }
  if (s.questionTimer) { clearInterval(s.questionTimer); s.questionTimer = null; }
  if (s.doubleAnimTimer) { clearTimeout(s.doubleAnimTimer); s.doubleAnimTimer = null; }
  clearAutoPilot(s);
  s.questionIndex = index; s.currentAnswers = new Map(); s.lastBreakdown = null; s.lastLeaderboard = null;
  const q = s.questions[index];
  if (!q) { finishLiveSession(s); return; }
  s.participants.forEach(p => { p.prevPoints = p.points; });
  if (q.isDouble) {
    s.status = 'double_anim'; s.timeLeft = q.duration || 20; syncSession(s);
    s.doubleAnimTimer = setTimeout(() => { beginQuestionTimer(s); }, 2300);
  } else { beginQuestionTimer(s); }
}

function beginQuestionTimer(s) {
  if (!s) return;
  const q = s.questions[s.questionIndex];
  s.status = 'question'; s.timeLeft = q.duration || 20; s.questionStartedAt = Date.now(); syncSession(s);
  s.questionTimer = setInterval(() => {
    if (!liveSessions.has(s.sessionId) || s.status !== 'question') { clearInterval(s.questionTimer); s.questionTimer = null; return; }
    s.timeLeft -= 1;
    broadcastSessionHosts(s.sessionId, 'tick', { timeLeft: s.timeLeft, answeredCount: s.currentAnswers.size });
    broadcastSessionStudents(s.sessionId, 'tick', { timeLeft: s.timeLeft });
    if (s.timeLeft <= 0) { clearInterval(s.questionTimer); s.questionTimer = null; showBreakdownPhase(s); }
  }, 1000);
}

function showBreakdownPhase(s) {
  if (!s) return;
  if (s.challengeType === 'quiz') { finishLiveSession(s); return; }
  if (s.questionTimer) { clearInterval(s.questionTimer); s.questionTimer = null; }
  if (s.doubleAnimTimer) { clearTimeout(s.doubleAnimTimer); s.doubleAnimTimer = null; }
  clearAutoPilot(s);
  s.status = 'breakdown';
  const q = s.questions[s.questionIndex];
  const counts = { A: 0, B: 0, C: 0, D: 0 };
  let correctParticipantsCount = 0;
  const activeChoices = ['A', 'B', 'C', 'D'].filter(k => q.choices && q.choices[k] && q.choices[k].trim() !== '');

  s.participants.forEach(p => {
    const ans = s.currentAnswers.get(p.id);
    if (ans && ans.choice) {
      const picks = Array.isArray(ans.choice) ? ans.choice : [ans.choice];
      picks.forEach(c => { if (counts[c] !== undefined) counts[c]++; });
    }
    if (ans && ans.isCorrect) correctParticipantsCount++;
    if (!ans || !ans.isCorrect) {
      p.streak = 0;
      p.wrongQuestions.push({
        questionNumber: s.questionIndex + 1,
        questionText: q.text,
        chosen: ans ? (Array.isArray(ans.choice) ? ans.choice.join(', ') : (ans.choice || 'No answer')) : 'No answer',
        correct: Array.isArray(q.correct) ? q.correct.join(', ') : q.correct
      });
    }
  });

  s.lastBreakdown = {
    counts, activeChoices,
    correct: q.correct,
    isQuiz: false, correctCount: correctParticipantsCount, totalParticipants: s.participants.size
  };
  syncSession(s);
  scheduleAutoPilotIfHostAway(s, showLeaderboardPhase);
}

function showLeaderboardPhase(s) {
  if (!s) return;
  if (s.questionTimer) { clearInterval(s.questionTimer); s.questionTimer = null; }
  if (s.doubleAnimTimer) { clearTimeout(s.doubleAnimTimer); s.doubleAnimTimer = null; }
  clearAutoPilot(s);
  s.status = 'leaderboard';
  const sorted = getSortedParticipants(s);
  s.lastLeaderboard = {
    top5: sorted.slice(0, 5).map(p => ({ id: p.id, name: p.name, prevPoints: p.prevPoints, points: p.points, streak: p.streak || 0, disconnected: Boolean(p.disconnected), rank: p.rank })),
    totalParticipants: sorted.length,
    isFinalQuestion: s.questionIndex >= s.questions.length - 1
  };
  syncSession(s);
  scheduleAutoPilotIfHostAway(s, advanceAfterLeaderboard);
}

function advanceAfterLeaderboard(s) {
  if (!s) return;
  if (s.questionIndex + 1 < s.questions.length) startQuestionPhase(s, s.questionIndex + 1);
  else finishLiveSession(s);
}

function cancelLiveSession(s) {
  if (!s) return;
  clearSessionTimers(s);
  s.status = 'finished';
  for (const n of db.notifications) {
    if (n.sessionId === s.sessionId) delete n.sessionId;
  }
  saveDB();
  broadcastSessionHosts(s.sessionId, 'game_cancelled', { challengeId: s.challengeId, challengeName: s.challengeName });
  broadcastSessionStudents(s.sessionId, 'game_cancelled', { challengeId: s.challengeId, challengeName: s.challengeName });
  wss.clients.forEach(c => {
    if (c.readyState === 1 && c.meta && c.meta.sessionId === s.sessionId) c.meta.sessionId = null;
  });
  liveSessions.delete(s.sessionId);
  syncAllLiveSummaries();
}

function finishLiveSession(s) {
  if (!s) return;
  clearSessionTimers(s);
  const sorted = getSortedParticipants(s);
  const totalQuestions = s.questions.length;
  const participantIds = sorted.map(p => p.id);
  const finishedAt = Date.now();
  const isQuiz = s.challengeType === 'quiz';

  if (isQuiz) {
    const quizSessionId = genId('qses');
    const totalMarks = s.questions.reduce((acc, q) => acc + Math.max(1, Number(q.maxMarks) || 1), 0);

    const quizParticipants = sorted.map(p => {
      const saved = p.quizDraftAnswers || {};
      const qList = s.questions.map((q, idx) => ({
        id: q.id,
        questionNumber: idx + 1,
        text: q.text,
        modelAnswer: q.modelAnswer || '',
        maxMarks: Math.max(1, Number(q.maxMarks) || 1),
        studentAnswer: String(saved[q.id] || '').trim(),
        isCorrect: null
      }));

      if (!db.studentHistory[p.id]) db.studentHistory[p.id] = [];
      db.studentHistory[p.id].unshift({
        id: genId('hst'),
        quizSessionId,
        challengeId: s.challengeId,
        challengeName: s.challengeName,
        challengeType: 'quiz',
        ownerId: s.ownerId,
        teacherName: s.teacherName,
        finishedAt,
        corrected: false,
        points: 0,
        totalMarks,
        totalQuestions,
        quizQuestions: qList,
        sessionMode: 'live'
      });

      return {
        id: p.id,
        accountId: p.accountId || null,
        name: p.name,
        rank: p.rank,
        points: 0,
        totalMarks,
        corrected: false,
        disconnected: false,
        submitted: Boolean(p.quizSubmitted),
        correctCount: 0,
        totalQuestions,
        quizQuestions: qList,
        wrongQuestions: []
      };
    });

    db.results[s.challengeId] = {
      quizSessionId,
      challengeId: s.challengeId,
      ownerId: s.ownerId,
      teacherName: s.teacherName,
      challengeName: s.challengeName,
      challengeType: 'quiz',
      finishedAt,
      totalQuestions,
      totalMarks,
      participants: quizParticipants
    };
  } else {
    for (const p of sorted) {
      const pts = p.disconnected ? 0 : p.points;
      if (!p.disconnected) {
        db.studentStats[p.id] = (db.studentStats[p.id] || 0) + pts;
        if (p.accountId) {
          const usr = db.users.find(u => u.id === p.accountId);
          if (usr) usr.totalPoints = (usr.totalPoints || 0) + pts;
        }
        if (db.teacherStudents[s.ownerId] && db.teacherStudents[s.ownerId][p.id]) {
          db.teacherStudents[s.ownerId][p.id].points = (db.teacherStudents[s.ownerId][p.id].points || 0) + pts;
        }
      }
      if (!db.studentHistory[p.id]) db.studentHistory[p.id] = [];
      db.studentHistory[p.id].unshift({
        id: genId('hst'), challengeId: s.challengeId, challengeName: s.challengeName,
        challengeType: 'mcq',
        ownerId: s.ownerId, teacherName: s.teacherName, finishedAt,
        rank: p.rank, totalParticipants: sorted.length, points: pts, disconnected: Boolean(p.disconnected),
        correctCount: p.correctCount, totalQuestions, wrongQuestions: p.wrongQuestions,
        sessionMode: 'live'
      });
    }

    db.results[s.challengeId] = {
      challengeId: s.challengeId, ownerId: s.ownerId, teacherName: s.teacherName, challengeName: s.challengeName,
      challengeType: 'mcq',
      finishedAt, totalQuestions,
      participants: sorted.map(p => ({
        id: p.id, accountId: p.accountId || null, name: p.name, rank: p.rank,
        points: p.disconnected ? 0 : p.points, disconnected: Boolean(p.disconnected),
        correctCount: p.correctCount, totalQuestions, wrongQuestions: p.wrongQuestions
      }))
    };
  }

  for (const n of db.notifications) {
    if (n.sessionId === s.sessionId) delete n.sessionId;
  }
  saveDB();

  const finalPayload = {
    challengeId: s.challengeId, challengeName: s.challengeName,
    challengeType: s.challengeType || 'mcq',
    top5: sorted.slice(0, 5).map(p => ({ id: p.id, name: p.name, points: p.disconnected ? 0 : p.points, correctCount: p.correctCount, streak: p.streak || 0, disconnected: Boolean(p.disconnected), rank: p.rank })),
    participants: sorted.map(p => ({ id: p.id, name: p.name, points: p.disconnected ? 0 : p.points, correctCount: p.correctCount, streak: p.streak || 0, disconnected: Boolean(p.disconnected), rank: p.rank })), focusStreak: sorted.find(p => !p.disconnected && (p.streak || 0) >= 3) || null,
    totalQuestions,
    totalParticipants: sorted.length
  };
  s.status = 'finished';
  broadcastSessionHosts(s.sessionId, 'game_finished', finalPayload);
  broadcastSessionStudents(s.sessionId, 'game_finished', finalPayload);
  broadcastTeacher(s.ownerId, 'notifications_updated', db.notifications.filter(n => n.ownerId === s.ownerId && n.type !== 'live_available' && n.type !== 'quiz_corrected'));
  wss.clients.forEach(c => {
    if (c.readyState === 1 && c.meta && c.meta.role === 'student') {
      if (participantIds.includes(c.meta.studentId)) {
        sendWS(c, 'notifications_updated', db.notifications.filter(n => Array.isArray(n.participantIds) && n.participantIds.includes(c.meta.studentId)));
        sendWS(c, 'student_stats_updated', {});
      }
      if (c.meta.sessionId === s.sessionId) c.meta.sessionId = null;
    }
  });
  liveSessions.delete(s.sessionId);
  syncAllLiveSummaries();
}

app.get('/api/live', (req, res) => {
  const user = getAuthUser(req);
  res.json({
    live: (user && user.role === 'teacher') ? summarizeSession(getTeacherSession(user.id)) : null,
    groups: (user && user.role === 'teacher') ? (db.teacherGroups[user.id] || []) : []
  });
});

function generateUnique6DigitCode() {
  let code = '';
  do { code = String(crypto.randomInt(100000, 1000000)); }
  while (Array.from(liveSessions.values()).some(s => s.isPublic && s.publicCode === code));
  return code;
}

app.post('/api/live/start', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  if (!user.verified) return res.status(403).json({ error: 'Please verify your email before starting a challenge.' });
  if (getTeacherSession(user.id)) return res.status(409).json({ error: 'You already have a live challenge running.' });
  const { challengeId, isPublic, groupId } = req.body || {};
  const ch = db.challenges.find(c => c.id === challengeId && c.ownerId === user.id);
  if (!ch) return res.status(404).json({ error: 'Challenge not found' });
  if (!ch.questions || ch.questions.length < 1) return res.status(400).json({ error: 'Challenge has no questions' });
  if (db.results[ch.id]) { delete db.results[ch.id]; saveDB(); }
  const pub = Boolean(isPublic);
  let grp = null;
  if (!pub && groupId) {
    grp = (db.teacherGroups[user.id] || []).find(g => g.id === groupId) || null;
  }
  const publicCode = pub ? generateUnique6DigitCode() : null;
  const sessionId = genId('ses');
  const joinUrl = pub ? `${getBaseUrl(req)}/student?code=${publicCode}` : `${getBaseUrl(req)}/student?session=${sessionId}`;
  const s = {
    sessionId, ownerId: user.id, teacherName: user.name, challengeId: ch.id, challengeName: ch.name,
    challengeType: ch.challengeType || 'mcq',
    quizDuration: ch.quizDuration || 900,
    isPublic: pub, publicCode, groupId: grp ? grp.id : null, groupName: grp ? grp.name : null,
    allowedStudentIds: grp ? new Set(grp.studentIds || []) : null,
    joinUrl, status: 'lobby', questions: ch.questions.map(q => ({ ...q })),
    questionIndex: 0, timeLeft: 0, questionStartedAt: 0,
    participants: new Map(), currentAnswers: new Map(),
    lastBreakdown: null, lastLeaderboard: null,
    questionTimer: null, autoPilotTimer: null, autoPilotInterval: null, autoPilotSecondsLeft: null, doubleAnimTimer: null
  };
  liveSessions.set(sessionId, s);
  syncAllLiveSummaries();

  try {
    let targetStudentIds = [];
    if (grp) targetStudentIds = Array.from(s.allowedStudentIds || []);
    else targetStudentIds = Object.keys(db.teacherStudents[user.id] || {});
    targetStudentIds = targetStudentIds.filter(sid => !isBlockedByTeacher(user.id, sid, null));

    if (targetStudentIds.length > 0) {
      const notif = {
        id: genId('notif'),
        ownerId: user.id,
        participantIds: targetStudentIds,
        challengeId: ch.id,
        challengeName: ch.name,
        sessionId: s.sessionId,
        type: 'live_available',
        message: `${user.name} started ${ch.challengeType === 'quiz' ? 'quiz' : 'challenge'} "${ch.name}". Tap to join now!`,
        createdAt: Date.now(),
        read: false
      };
      db.notifications.unshift(notif);
      if (db.notifications.length > 100) db.notifications = db.notifications.slice(0, 100);
      saveDB();

      wss.clients.forEach(c => {
        if (c.readyState === 1 && c.meta && c.meta.role === 'student' && targetStudentIds.includes(c.meta.studentId)) {
          sendWS(c, 'notifications_updated', db.notifications.filter(n => Array.isArray(n.participantIds) && n.participantIds.includes(c.meta.studentId)));
          sendWS(c, 'new_notification_alert', { message: notif.message, sessionId: s.sessionId });
        }
      });
    }
  } catch (err) {}

  res.json({ live: summarizeSession(s) });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  });
}, 20000);

function sendWS(ws, type, payload) { if (ws.readyState === 1) ws.send(JSON.stringify({ type, payload })); }
function broadcastTeacher(ownerId, type, payload) {
  const msg = JSON.stringify({ type, payload });
  wss.clients.forEach(c => { if (c.readyState === 1 && c.meta && c.meta.userId === ownerId) c.send(msg); });
}
function broadcastSessionHosts(sessionId, type, payload) {
  const msg = JSON.stringify({ type, payload });
  wss.clients.forEach(c => { if (c.readyState === 1 && c.meta && c.meta.role === 'host' && c.meta.sessionId === sessionId) c.send(msg); });
}
function broadcastSessionStudents(sessionId, type, payload, targetStudentId = null) {
  const msg = JSON.stringify({ type, payload });
  wss.clients.forEach(c => {
    if (c.readyState === 1 && c.meta && c.meta.role === 'student' && c.meta.sessionId === sessionId) {
      if (!targetStudentId || c.meta.studentId === targetStudentId) c.send(msg);
    }
  });
}
function countHostConnections(sessionId) {
  let n = 0;
  wss.clients.forEach(c => { if (c.readyState === 1 && c.meta && c.meta.role === 'host' && c.meta.sessionId === sessionId) n++; });
  return n;
}
function countStudentConnections(sessionId, studentId) {
  let n = 0;
  wss.clients.forEach(c => { if (c.readyState === 1 && c.meta && c.meta.role === 'student' && c.meta.sessionId === sessionId && c.meta.studentId === studentId) n++; });
  return n;
}
function scheduleAutoPilotIfHostAway(s, fn) {
  clearAutoPilot(s);
  if (countHostConnections(s.sessionId) === 0) {
    s.autoPilotSecondsLeft = 5;
    broadcastSessionStudents(s.sessionId, 'autopilot_tick', { secondsLeft: s.autoPilotSecondsLeft, hostAway: true });
    s.autoPilotInterval = setInterval(() => {
      if (!liveSessions.has(s.sessionId) || countHostConnections(s.sessionId) > 0) {
        clearAutoPilot(s);
        return;
      }
      s.autoPilotSecondsLeft -= 1;
      if (s.autoPilotSecondsLeft <= 0) {
        clearAutoPilot(s);
        fn(s);
      } else {
        broadcastSessionStudents(s.sessionId, 'autopilot_tick', { secondsLeft: s.autoPilotSecondsLeft, hostAway: true });
      }
    }, 1000);
  }
}

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const cookieUser = getUserByToken(parseCookieHeader(req.headers.cookie).auth_token);
  ws.meta = { role: 'viewer', studentId: null, userId: cookieUser ? cookieUser.id : null, sessionId: null };
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    const { type, payload } = msg || {};
    if (type === 'register_teacher') {
      const usr = getUserByToken(payload && payload.token) || cookieUser;
      if (usr && usr.role === 'teacher') { ws.meta.role = 'teacher'; ws.meta.userId = usr.id; sendWS(ws, 'live_status', summarizeSession(getTeacherSession(usr.id))); }
    } else if (type === 'register_host') {
      const usr = getUserByToken(payload && payload.token) || cookieUser;
      if (usr && usr.role === 'teacher') {
        ws.meta.userId = usr.id; ws.meta.role = 'host';
        const reqSid = payload && payload.sessionId;
        const s = (reqSid && liveSessions.get(reqSid) && liveSessions.get(reqSid).ownerId === usr.id) ? liveSessions.get(reqSid) : getTeacherSession(usr.id);
        ws.meta.sessionId = s ? s.sessionId : null;
        if (s) { clearAutoPilot(s); syncSession(s); }
        else { sendWS(ws, 'host_state', buildHostState(s)); }
      } else { sendWS(ws, 'host_state', { active: false }); }
    } else if (type === 'host_exit') {
      const sid = ws.meta.sessionId;
      ws.meta.role = 'teacher';
      ws.meta.sessionId = null;
      if (sid) {
        const s = liveSessions.get(sid);
        if (s && countHostConnections(s.sessionId) === 0) {
          syncSession(s);
          if (s.status === 'breakdown') { scheduleAutoPilotIfHostAway(s, showLeaderboardPhase); }
          else if (s.status === 'leaderboard') { scheduleAutoPilotIfHostAway(s, advanceAfterLeaderboard); }
        }
      }
    } else if (type === 'register_student') {
      const usr = getUserByToken(payload && payload.token) || cookieUser;
      const signedInStudent = (usr && usr.role === 'student') ? usr : null;
      ws.meta.role = 'student';
      ws.meta.userId = signedInStudent ? signedInStudent.id : null;
      ws.meta.studentId = resolveStudentId(signedInStudent, payload && payload.studentId);
      sendWS(ws, 'student_live_list', ws.meta.userId ? getLiveListForStudent(ws.meta.studentId) : []);
      for (const s of liveSessions.values()) {
        if (s.status !== 'finished' && s.participants.has(ws.meta.studentId)) {
          const p = s.participants.get(ws.meta.studentId);
          if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
          if (!p.disconnected || s.status === 'lobby' || s.challengeType === 'quiz') {
            ws.meta.sessionId = s.sessionId;
            sendWS(ws, 'student_state', buildStudentState(s, ws.meta.studentId));
          }
          break;
        }
      }
    } else if (type === 'student_join') {
      const { studentId, name, sessionId, publicCode, accountId, token } = payload || {};
      const usr = getUserByToken(token) || cookieUser;
      const signedInStudent = (usr && usr.role === 'student') ? usr : null;
      const effectiveSid = resolveStudentId(signedInStudent, studentId);
      const isVerified = Boolean(signedInStudent && signedInStudent.verified);
      const cleanName = String((signedInStudent ? signedInStudent.name : name) || '').trim().slice(0, 48);
      if (!cleanName) return sendWS(ws, 'error_msg', { message: 'Please enter your name.' });
      let s = null;
      if (publicCode) {
        s = Array.from(liveSessions.values()).find(x => x.isPublic && x.publicCode === String(publicCode).trim() && x.status !== 'finished');
        if (!s) return sendWS(ws, 'error_msg', { message: 'Invalid 6-digit public game code.' });
      } else if (sessionId) {
        if (!signedInStudent) return sendWS(ws, 'error_msg', { message: 'Temporary accounts can only join public games with a 6-digit code.' });
        s = liveSessions.get(sessionId);
        if (!s || s.status === 'finished') return sendWS(ws, 'error_msg', { message: 'This challenge is no longer live.' });
        if (!s.isPublic && !getStudentTeachers(effectiveSid).some(t => t.teacherId === s.ownerId) && !s.participants.has(effectiveSid)) return sendWS(ws, 'error_msg', { message: 'You must register with this teacher first.' });
        if (!s.isPublic && s.allowedStudentIds && !s.allowedStudentIds.has(effectiveSid) && !s.participants.has(effectiveSid)) return sendWS(ws, 'error_msg', { message: 'This challenge is broadcast to a specific group only.' });
      }
      if (!s) return sendWS(ws, 'error_msg', { message: 'Challenge not found.' });
      if (isBlockedByTeacher(s.ownerId, effectiveSid, signedInStudent ? signedInStudent.id : accountId)) {
        return sendWS(ws, 'error_msg', { message: 'You have been blocked by this teacher.' });
      }

      const existing = s.participants.get(effectiveSid);
      const isQuiz = s.challengeType === 'quiz';
      if (!isQuiz) {
        if (existing && existing.disconnected && s.status !== 'lobby') {
          return sendWS(ws, 'error_msg', { message: `You have disconnected from the challenge: ${s.challengeName} and cannot join again.` });
        }
        if (!existing && s.status !== 'lobby') return sendWS(ws, 'error_msg', { message: 'This challenge is already in progress.' });
      }

      ws.meta.role = 'student';
      ws.meta.userId = signedInStudent ? signedInStudent.id : null;
      ws.meta.studentId = effectiveSid;
      ws.meta.sessionId = s.sessionId;
      if (!existing) {
        s.participants.set(effectiveSid, {
          id: effectiveSid, accountId: (signedInStudent ? signedInStudent.id : null) || accountId || null,
          verified: isVerified, name: cleanName, points: 0, prevPoints: 0, streak: 0,
          disconnected: false, graceTimer: null, correctCount: 0, wrongQuestions: [],
          quizDraftAnswers: {}, quizSubmitted: false,
          joinedAt: Date.now()
        });
      } else {
        if (existing.graceTimer) { clearTimeout(existing.graceTimer); existing.graceTimer = null; }
        existing.disconnected = false;
        existing.name = cleanName;
        existing.verified = isVerified;
        if (signedInStudent) existing.accountId = signedInStudent.id;
      }
      syncSession(s);
    } else if (type === 'student_exit') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      const sid = ws.meta.studentId || (payload && payload.studentId);
      ws.meta.sessionId = null;
      if (s && sid) {
        const p = s.participants.get(sid);
        if (p && p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
        if (s.status === 'lobby') {
          s.participants.delete(sid);
          syncSession(s);
        } else {
          markStudentDisconnected(s, sid);
        }
      }
    } else if (type === 'quiz_autosave') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (!s || s.challengeType !== 'quiz' || s.status !== 'question') return;
      const sid = ws.meta.studentId || (payload && payload.studentId);
      const p = s.participants.get(sid);
      if (!p || p.quizSubmitted) return;
      const answers = (payload && payload.answers && typeof payload.answers === 'object') ? payload.answers : {};
      p.quizDraftAnswers = { ...answers };
      broadcastSessionHosts(s.sessionId, 'host_state', buildHostState(s));
    } else if (type === 'quiz_submit') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (!s || s.challengeType !== 'quiz' || s.status !== 'question') return;
      const sid = ws.meta.studentId || (payload && payload.studentId);
      const p = s.participants.get(sid);
      if (!p || p.quizSubmitted) return;
      const answers = (payload && payload.answers && typeof payload.answers === 'object') ? payload.answers : {};
      p.quizDraftAnswers = { ...answers };
      p.quizSubmitted = true;
      sendWS(ws, 'student_state', buildStudentState(s, sid));
      broadcastSessionHosts(s.sessionId, 'host_state', buildHostState(s));
    } else if (type === 'quiz_paste_flag') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (!s || s.challengeType !== 'quiz' || s.status !== 'question') return;
      const sid = ws.meta.studentId || (payload && payload.studentId);
      const p = s.participants.get(sid);
      if (!p) return;
      if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
      p.disconnected = true;
      ws.meta.sessionId = null;

      const alertMsg = `Potential LLM (AI) use by ${p.name}`;
      broadcastSessionHosts(s.sessionId, 'error_msg', { message: alertMsg });
      broadcastTeacher(s.ownerId, 'new_notification_alert', { message: alertMsg, isError: true });

      sendWS(ws, 'disconnected_from_challenge', {
        challengeName: s.challengeName,
        isPasteDisconnect: true,
        message: 'Disconnected: Pasting large text is not allowed during quizzes. Text was undone. You may reconnect to continue.'
      });
      sendWS(ws, 'student_state', { active: false });
      syncSession(s);
    } else if (type === 'student_answer') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (!s || s.status !== 'question' || s.challengeType === 'quiz') return;
      const studentId = ws.meta.studentId || (payload && payload.studentId);
      const choice = payload && payload.choice;
      const p = s.participants.get(studentId);
      if (!p || p.disconnected || s.currentAnswers.has(studentId)) return;
      const q = s.questions[s.questionIndex];
      if (!q) return;

      const correctAnswers = Array.isArray(q.correct) ? q.correct : [q.correct];
      let isCorrect = false;
      if (q.isMultiple) {
        const studentPicks = Array.isArray(choice) ? choice : (choice ? [choice] : []);
        const sSet = new Set(studentPicks);
        const cSet = new Set(correctAnswers);
        isCorrect = sSet.size === cSet.size && [...sSet].every(x => cSet.has(x));
      } else {
        const pick = Array.isArray(choice) ? choice[0] : choice;
        isCorrect = correctAnswers.includes(pick);
      }

      const elapsed = Math.max(0, (Date.now() - s.questionStartedAt) / 1000);
      const duration = Math.max(1, Number(q.duration) || 10);
      const ratio = Math.max(0, Math.min(1, 1 - (elapsed / duration)));
      const earned = isCorrect ? Math.round(Number(q.maxPoints || 1000) * (0.5 + 0.5 * ratio)) : 0;

      if (isCorrect) { p.points += earned; p.correctCount += 1; p.streak = (p.streak || 0) + 1; }
      else { p.points += earned; p.streak = 0; }
      s.currentAnswers.set(studentId, { choice, isCorrect, earned });

      sendWS(ws, 'student_state', buildStudentState(s, studentId));
      broadcastSessionHosts(s.sessionId, 'tick', { timeLeft: s.timeLeft, answeredCount: s.currentAnswers.size });
      checkAllConnectedAnswered(s);
    } else if (type === 'host_start_game') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (!s || s.status !== 'lobby') return;
      if (s.participants.size < 1) return sendWS(ws, 'error_msg', { message: 'Wait for at least 1 participant to join.' });
      startQuestionPhase(s, 0);
    } else if (type === 'host_skip_timer') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (s && s.status === 'question' && s.challengeType !== 'quiz') showBreakdownPhase(s);
    } else if (type === 'host_next') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (!s) return;
      const now = Date.now();
      if (now - lastHostNextAt < 400) return;
      lastHostNextAt = now;
      if (s.status === 'breakdown') { if (s.questionIndex >= s.questions.length - 1) finishLiveSession(s); else showLeaderboardPhase(s); }
      else if (s.status === 'leaderboard') advanceAfterLeaderboard(s);
    } else if (type === 'host_finish_quiz') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (s && s.challengeType === 'quiz') finishLiveSession(s);
    } else if (type === 'host_end_now') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (s) cancelLiveSession(s);
    } else if (type === 'chat_message') {
      const sid = ws.meta.sessionId;
      const s = sid ? liveSessions.get(sid) : null;
      if (!s || s.status === 'finished') return;
      if (s.challengeType !== 'quiz' && (s.status === 'question' || s.status === 'double_anim')) return;
      const isTeacher = ws.meta.role === 'teacher' || ws.meta.role === 'host';
      if (!isTeacher) {
        const p = s.participants.get(ws.meta.studentId);
        if (!p || !p.verified) {
          return sendWS(ws, 'error_msg', { message: 'Only verified student accounts can send chat messages.' });
        }
      }
      const text = String(payload && payload.text || '').trim().slice(0, 350);
      if (!text) return;
      const senderName = isTeacher ? s.teacherName : String(payload && payload.senderName || 'Student').trim();
      const studentId = ws.meta.studentId || null;
      const targetStudentId = (isTeacher && payload && payload.targetStudentId) ? String(payload.targetStudentId) : null;
      const targetP = (isTeacher && targetStudentId) ? s.participants.get(targetStudentId) : null;
      if (isTeacher && targetStudentId) {
        if (!targetP) return sendWS(ws, 'error_msg', { message: 'Selected student is not in this session.' });
        if (!targetP.verified) return sendWS(ws, 'error_msg', { message: 'Cannot send direct messages to temporary students.' });
      }
      const targetName = targetP ? targetP.name : null;
      const msgId = genId('cmsg');

      const chatPayload = { msgId, senderName, text, isTeacher, studentId, targetStudentId, targetName, timestamp: Date.now() };
      sendWS(ws, 'chat_message', chatPayload);
      if (isTeacher) {
        if (targetStudentId) broadcastSessionStudents(s.sessionId, 'chat_message', chatPayload, targetStudentId);
        else broadcastSessionStudents(s.sessionId, 'chat_message', chatPayload);
      } else {
        broadcastSessionHosts(s.sessionId, 'chat_message', chatPayload);
      }
    } else if (type === 'chat_ack') {
      const sid = ws.meta.sessionId;
      const s = sid ? liveSessions.get(sid) : null;
      if (!s) return;
      const { msgId } = payload || {};
      if (!msgId) return;
      if (ws.meta.role === 'student') broadcastSessionHosts(s.sessionId, 'chat_ack', { msgId });
      else broadcastSessionStudents(s.sessionId, 'chat_ack', { msgId });
    }
  });
  ws.on('close', () => {
    if (ws.meta && ws.meta.role === 'host' && ws.meta.sessionId) {
      const s = liveSessions.get(ws.meta.sessionId);
      if (s && countHostConnections(s.sessionId) === 0) {
        syncSession(s);
        if (s.status === 'breakdown') scheduleAutoPilotIfHostAway(s, showLeaderboardPhase);
        else if (s.status === 'leaderboard') scheduleAutoPilotIfHostAway(s, advanceAfterLeaderboard);
      }
    } else if (ws.meta && ws.meta.role === 'student' && ws.meta.sessionId && ws.meta.studentId) {
      const sid = ws.meta.sessionId;
      const stId = ws.meta.studentId;
      ws.meta.sessionId = null;
      const s = liveSessions.get(sid);
      if (s && countStudentConnections(sid, stId) === 0) {
        const p = s.participants.get(stId);
        if (p && !p.disconnected) {
          if (p.graceTimer) clearTimeout(p.graceTimer);
          p.graceTimer = setTimeout(() => {
            p.graceTimer = null;
            if (!liveSessions.has(sid) || countStudentConnections(sid, stId) > 0) return;
            if (s.status === 'lobby' && s.challengeType !== 'quiz') {
              s.participants.delete(stId);
              syncSession(s);
            } else {
              markStudentDisconnected(s, stId);
            }
          }, RECONNECT_GRACE_MS);
        }
      }
    }
  });
});

let lastHostNextAt = 0;

server.listen(PORT, '0.0.0.0', () => {});