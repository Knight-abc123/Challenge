const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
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
    teacherStudents: {}, teacherGroups: {}, teacherBlocked: {}, studentHistory: {}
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
        studentHistory: p.studentHistory && typeof p.studentHistory === 'object' ? p.studentHistory : d.studentHistory
      };
    }
  } catch (err) { console.error('DB load error:', err); }
  return defaultDB();
}

let db = loadDB();
function saveDB() {
  try { fs.writeFileSync(DB_PATH, encryptPayload(db), { mode: 0o600 }); }
  catch (err) { console.error('DB save error:', err); }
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
  if (u.role === 'student' && u.totalQuizMarks === undefined) {
    u.totalQuizMarks = 0;
    migrated = true;
  }
}
if (migrated || !fs.existsSync(DB_PATH)) saveDB();

function purgeExpiredDeleted() {
  const now = Date.now();
  const before = db.deleted.length;
  db.deleted = db.deleted.filter(item => (now - (item.deletedAt || now)) < THIRTY_DAYS_MS);
  if (db.deleted.length !== before) saveDB();
}
purgeExpiredDeleted();
setInterval(purgeExpiredDeleted, 60 * 60 * 1000);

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
    totalPoints: u.totalPoints || 0,
    totalQuizMarks: u.totalQuizMarks || 0
  };
}

function linkStudentIdToUser(user, sid) {
  if (!user || user.role !== 'student' || !sid) return;
  if (!Array.isArray(user.studentIds)) user.studentIds = [];
  let changed = false;
  if (!user.studentIds.includes(sid)) {
    user.studentIds.push(sid);
    changed = true;
  }
  for (const tid of Object.keys(db.teacherStudents)) {
    const st = (db.teacherStudents[tid] || {})[sid];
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
  console.log(`\n[EMAIL VERIFY] To: ${user.email}\nLink: ${verifyUrl}\n`);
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
      console.error('SMTP send error:', err.message);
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
  console.log(`\n[PASSWORD RESET] To: ${user.email}\nCode: ${code}\nLink: ${resetUrl}\n`);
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

// --- Pure-Node Document Extraction (DOCX, DOC, PDF, TXT, JSON) ---
function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function extractTextFromDocx(buf) {
  // Scan ZIP Central Directory (PK\x01\x02) or Local File Headers (PK\x03\x04)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocdOffset = i; break; }
  }
  const files = [];
  if (eocdOffset !== -1) {
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);
    let pos = cdOffset;
    while (pos + 46 <= cdOffset + cdSize && pos + 46 <= buf.length) {
      if (buf.readUInt32LE(pos) !== 0x02014b50) break;
      const compMethod = buf.readUInt16LE(pos + 10);
      const compSize = buf.readUInt32LE(pos + 20);
      const fnameLen = buf.readUInt16LE(pos + 28);
      const extraLen = buf.readUInt16LE(pos + 30);
      const commentLen = buf.readUInt16LE(pos + 32);
      const lfhOffset = buf.readUInt32LE(pos + 42);
      const fname = buf.toString('utf8', pos + 46, pos + 46 + fnameLen);
      files.push({ fname, compMethod, compSize, lfhOffset });
      pos += 46 + fnameLen + extraLen + commentLen;
    }
  }
  const docEntry = files.find(f => f.fname === 'word/document.xml');
  if (!docEntry) return '';
  const lfh = docEntry.lfhOffset;
  if (lfh + 30 > buf.length || buf.readUInt32LE(lfh) !== 0x04034b50) return '';
  const lfhNameLen = buf.readUInt16LE(lfh + 26);
  const lfhExtraLen = buf.readUInt16LE(lfh + 28);
  const dataStart = lfh + 30 + lfhNameLen + lfhExtraLen;
  const compSlice = buf.subarray(dataStart, dataStart + docEntry.compSize);
  let xml = '';
  if (docEntry.compMethod === 0) xml = compSlice.toString('utf8');
  else if (docEntry.compMethod === 8) xml = zlib.inflateRawSync(compSlice).toString('utf8');
  else return '';

  const withBreaks = xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<w:cr[^>]*\/>/g, '\n')
    .replace(/<w:tab[^>]*\/>/g, ' ')
    .replace(/<[^>]+>/g, '');
  return decodeXmlEntities(withBreaks);
}

function unescapePdfString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[++i];
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === 'b') out += '\b';
      else if (next === 'f') out += '\f';
      else if (next === '(' || next === ')' || next === '\\') out += next;
      else if (/[0-7]/.test(next)) {
        let oct = next;
        if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
        if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
        out += String.fromCharCode(parseInt(oct, 8));
      } else {
        out += next;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function extractTextFromPdfStream(streamText) {
  const chunks = [];
  // Match BT ... ET text blocks
  const btRegex = /BT([\s\S]*?)ET/g;
  let bt;
  while ((bt = btRegex.exec(streamText)) !== null) {
    const block = bt[1];
    const lines = block.split(/\r?\n/);
    for (const line of lines) {
      let lineText = '';
      // Match TJ arrays [...] TJ
      const tjArrRegex = /\[([^\]]*)\]\s*TJ/g;
      let m;
      let foundInLine = false;
      while ((m = tjArrRegex.exec(line)) !== null) {
        foundInLine = true;
        const inner = m[1];
        const strRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9a-fA-F]+)>/g;
        let sm;
        while ((sm = strRegex.exec(inner)) !== null) {
          if (sm[1] !== undefined) lineText += unescapePdfString(sm[1]);
          else if (sm[2] !== undefined) {
            const hex = sm[2];
            for (let k = 0; k + 1 < hex.length; k += 2) {
              const code = parseInt(hex.slice(k, k + 2), 16);
              if (code >= 32 && code <= 126) lineText += String.fromCharCode(code);
            }
          }
        }
      }
      // Match single Tj strings (...) Tj
      const tjSingleRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
      while ((m = tjSingleRegex.exec(line)) !== null) {
        foundInLine = true;
        lineText += unescapePdfString(m[1]);
      }
      if (foundInLine && lineText.trim()) chunks.push(lineText);
      else if (/\b(?:Td|TD|T\*)\b/.test(line) && chunks.length > 0 && chunks[chunks.length - 1] !== '\n') {
        chunks.push('\n');
      }
    }
    chunks.push('\n');
  }
  return chunks.join('').replace(/\n{3,}/g, '\n\n');
}

function extractTextFromPdf(buf) {
  const rawLatin = buf.toString('latin1');
  const extracted = [];
  const streamRegex = /stream\r?\n([\s\S]*?)endstream/g;
  let match;
  while ((match = streamRegex.exec(rawLatin)) !== null) {
    const headerStart = Math.max(0, match.index - 220);
    const header = rawLatin.slice(headerStart, match.index);
    const streamBody = Buffer.from(match[1], 'latin1');
    let decoded = '';
    if (/\/FlateDecode/i.test(header)) {
      try { decoded = zlib.inflateSync(streamBody).toString('latin1'); }
      catch {
        try { decoded = zlib.inflateRawSync(streamBody).toString('latin1'); }
        catch { decoded = ''; }
      }
    } else {
      decoded = match[1];
    }
    if (decoded && /BT[\s\S]*ET/.test(decoded)) {
      const t = extractTextFromPdfStream(decoded);
      if (t.trim()) extracted.push(t);
    }
  }
  return extracted.join('\n').trim();
}

function parseRawQuestionsText(raw, filename) {
  const clean = String(raw || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);
  const explicitQuiz = /\b(?:model\s*answer|marks?\s*:)/i.test(clean);
  const hasChoices = lines.some(l => /^(?:\*?\s*)?(?:\[?[A-D]\]?)[).:\-\s]\s*\S+/i.test(l));
  const isQuiz = explicitQuiz && !hasChoices;

  const questions = [];
  let cur = null;

  function flushCurrent() {
    if (!cur || !cur.text) return;
    if (isQuiz || cur._forceQuiz) {
      if (cur.modelAnswer || isQuiz) {
        questions.push({
          id: genId('q'),
          text: cur.text,
          modelAnswer: cur.modelAnswer || 'Review answer',
          maxMarks: Math.max(1, cur.maxMarks || 1)
        });
      }
    } else {
      const filled = ['A', 'B', 'C', 'D'].filter(k => cur.choices[k] && cur.choices[k].trim() !== '');
      if (filled.length >= 2) {
        let corr = (cur.correct || []).filter(c => filled.includes(c));
        if (corr.length === 0) corr = [filled[0]];
        if (corr.length > 1 && corr.length >= filled.length) {
          corr = corr.slice(0, filled.length - 1);
        }
        const isMult = corr.length >= 2;
        questions.push({
          id: genId('q'),
          text: cur.text,
          choices: cur.choices,
          correct: isMult ? corr : corr[0],
          isMultiple: isMult,
          isDouble: Boolean(cur.isDouble),
          maxPoints: cur.maxPoints || (cur.isDouble ? 2000 : 1000),
          duration: cur.duration || 20
        });
      }
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:challenge|title|type)\s*:/i.test(line)) continue;

    // Choice line: A) ..., A. ..., A: ..., *A) ...
    const choiceMatch = line.match(/^(\*)?\s*\(?([A-Da-d])\)?[).:\-]\s+(.+)$/);
    if (choiceMatch && cur && !isQuiz) {
      const key = choiceMatch[2].toUpperCase();
      let val = choiceMatch[3].trim();
      let markedCorrect = Boolean(choiceMatch[1]);
      if (/\(\s*correct\s*\)|\[\s*x\s*\]|\*\s*$/i.test(val)) {
        markedCorrect = true;
        val = val.replace(/\(\s*correct\s*\)|\[\s*x\s*\]|\*\s*$/gi, '').trim();
      }
      cur.choices[key] = val;
      if (markedCorrect && !cur.correct.includes(key)) cur.correct.push(key);
      continue;
    }

    // Correct answer line
    const corrLine = line.match(/^(?:correct(?:\s+answers?)?|answers?|ans)\s*[:.\-]\s*(.+)$/i);
    if (corrLine && cur) {
      const rawAns = corrLine[1].trim();
      if (!isQuiz && /^[A-D](?:\s*[,;&\s]\s*[A-D])*$/i.test(rawAns)) {
        const picks = rawAns.toUpperCase().match(/[A-D]/g) || [];
        cur.correct = [...new Set(picks)];
        continue;
      } else if (isQuiz || !hasChoices) {
        cur._forceQuiz = true;
        cur.modelAnswer = rawAns;
        continue;
      }
    }

    // Model answer line
    const modelLine = line.match(/^(?:model\s*answer|reference\s*answer)\s*[:.\-]\s*(.+)$/i);
    if (modelLine && cur) {
      cur._forceQuiz = true;
      cur.modelAnswer = modelLine[1].trim();
      continue;
    }

    // Marks / Points / Timer / Double
    const marksLine = line.match(/^(?:marks?|score)\s*[:.\-]?\s*(\d+)/i);
    if (marksLine && cur) {
      cur.maxMarks = Math.max(1, parseInt(marksLine[1], 10));
      continue;
    }
    const ptsLine = line.match(/^(?:max\s*points|points?)\s*[:.\-]?\s*(\d+)/i);
    if (ptsLine && cur) {
      cur.maxPoints = Math.max(1, parseInt(ptsLine[1], 10));
      continue;
    }
    const durLine = line.match(/^(?:duration|timer|time)\s*[:.\-]?\s*(\d+)/i);
    if (durLine && cur) {
      cur.duration = Math.max(3, Math.min(300, parseInt(durLine[1], 10)));
      continue;
    }
    if (/^\(?\s*(?:double\s*points|x2)\s*\)?$/i.test(line) && cur) {
      cur.isDouble = true;
      continue;
    }

    // Question header: Q1:, Question 1:, 1., 1), or a line ending with '?'
    const qHeader = line.match(/^(?:question\s*\d+|q\s*\d+|q|\d+)\s*[).:\-]\s*(.+)$/i);
    if (qHeader || line.endsWith('?') || !cur) {
      flushCurrent();
      const qText = qHeader ? qHeader[1].trim() : line;
      cur = {
        text: qText,
        choices: { A: '', B: '', C: '', D: '' },
        correct: [],
        modelAnswer: '',
        maxMarks: 1,
        maxPoints: 1000,
        duration: 20,
        isDouble: false
      };
    } else if (cur && cur.modelAnswer) {
      cur.modelAnswer += ' ' + line;
    } else if (cur && !cur.choices.A) {
      cur.text += ' ' + line;
    }
  }
  flushCurrent();

  const detectedType = questions.some(q => q.modelAnswer !== undefined) ? 'quiz' : 'mcq';
  const titleLine = lines.find(l => /^(?:challenge|title)\s*:/i.test(l));
  const cleanName = titleLine
    ? titleLine.replace(/^(?:challenge|title)\s*:/i, '').trim()
    : String(filename || 'Imported Challenge').replace(/\.[a-z0-9]+$/i, '').trim();

  return { name: cleanName || 'Imported Challenge', challengeType: detectedType, questions };
}

function gradeWrittenAnswer(studentText, modelAnswer, maxMarks) {
  const sClean = String(studentText || '').trim().toLowerCase();
  const mClean = String(modelAnswer || '').trim().toLowerCase();
  const marks = Math.max(1, Number(maxMarks) || 1);
  if (!sClean || !mClean) return { earned: 0, percentage: 0, feedback: 'No answer provided.' };
  if (sClean === mClean) return { earned: marks, percentage: 100, feedback: 'Exact match with model answer.' };

  const stopWords = new Set(['the','a','an','is','are','was','were','in','on','at','to','for','of','and','or','with','as','by','that','it','this']);
  const getTokens = str => str.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !stopWords.has(w));
  const sTokens = getTokens(sClean);
  const mTokens = getTokens(mClean);
  if (mTokens.length === 0) return { earned: marks, percentage: 100, feedback: 'Good response.' };

  let matched = 0;
  for (const mt of mTokens) {
    if (sTokens.some(st => st === mt || st.includes(mt) || mt.includes(st))) matched++;
  }
  const coverage = matched / mTokens.length;

  const getBigrams = str => {
    const bg = new Set();
    for (let i = 0; i < str.length - 1; i++) bg.add(str.slice(i, i + 2));
    return bg;
  };
  const sBg = getBigrams(sClean);
  const mBg = getBigrams(mClean);
  let bgOverlap = 0;
  sBg.forEach(bg => { if (mBg.has(bg)) bgOverlap++; });
  const dice = (2 * bgOverlap) / (sBg.size + mBg.size || 1);

  const composite = (coverage * 0.7) + (dice * 0.3);
  let earned = 0;
  if (composite >= 0.85) earned = marks;
  else if (composite >= 0.65) earned = Math.round(marks * 0.8 * 10) / 10;
  else if (composite >= 0.45) earned = Math.round(marks * 0.5 * 10) / 10;
  else if (composite >= 0.25) earned = Math.round(marks * 0.25 * 10) / 10;

  const pct = Math.round((earned / marks) * 100);
  let feedback = 'Needs improvement.';
  if (pct >= 90) feedback = 'Excellent understanding!';
  else if (pct >= 70) feedback = 'Good answer, captured key concepts.';
  else if (pct >= 40) feedback = 'Partially correct, missed some key points.';

  return { earned, percentage: pct, feedback };
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

const PAGES = ['challenges', 'editor', 'host', 'student', 'archived', 'deleted', 'results', 'auth', 'settings', 'leaderboard', 'history', 'install'];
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
  res.json({
    user: sanitizeUser(getAuthUser(req)),
    oauthConfigured: {
      google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET)
    },
    smtpConfigured: hasSmtpEnv()
  });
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
  const user = {
    id: genId('usr'), name: cleanName, email: cleanEmail,
    passwordHash: hashPassword(String(password)), role: userRole,
    provider: 'email', verified: false, teacherCode: null,
    studentIds: (userRole === 'student' && studentId) ? [String(studentId)] : [],
    nameHistory: [],
    totalPoints: (userRole === 'student' && studentId) ? (db.studentStats[studentId] || 0) : 0,
    totalQuizMarks: (userRole === 'student' && studentId) ? (db.studentQuizStats[studentId] || 0) : 0,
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
  const { email, password, role } = req.body || {};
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
  if (user.role === 'student' && Array.isArray(user.studentIds)) {
    for (const sId of user.studentIds) {
      user.totalPoints = Math.max(user.totalPoints || 0, db.studentStats[sId] || 0);
      user.totalQuizMarks = Math.max(user.totalQuizMarks || 0, db.studentQuizStats[sId] || 0);
    }
  }
  delete user.verifyToken;
  delete user.verifyExpires;
  const sessionToken = createSessionForUser(res, user);
  const target = user.role === 'student' ? '/student' : '/challenges';
  res.send(`<html><body style="font-family:sans-serif;text-align:center;padding:60px;background:#f4f4f6;"><div style="background:#fff;max-width:420px;margin:auto;padding:32px;border-radius:20px;border:1px solid #e4e4e7;"><h2>Email Verified!</h2><p>${user.email} is verified.</p>${user.teacherCode ? `<p>Teacher ID: <strong>${user.teacherCode}</strong></p>` : ''}<a href="${target}" onclick="event.preventDefault();location.replace(${JSON.stringify(target)});" style="display:inline-block;margin-top:14px;background:#09090b;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:700;">Continue</a></div><script>localStorage.setItem('authToken',${JSON.stringify(sessionToken)});localStorage.setItem('hasLoggedInBefore','true');localStorage.setItem('lastRole',${JSON.stringify(user.role)});${user.role==='student'?`localStorage.setItem('studentAuthMode','account');localStorage.setItem('studentName',${JSON.stringify(user.name)});`:''}</script></body></html>`);
});

app.post('/api/auth/logout', (req, res) => {
  const token = getAuthToken(req);
  if (token && db.sessions[token]) { delete db.sessions[token]; saveDB(); }
  res.setHeader('Set-Cookie', 'auth_token=; Path=/; HttpOnly; Max-Age=0');
  res.json({ ok: true });
});

app.delete('/api/auth/account', (req, res) => {
  const user = getAuthUser(req);
  const sid = String((req.body && req.body.studentId) || req.query.studentId || '').trim();
  if (user) {
    if (user.role === 'teacher') {
      const ts = getTeacherSession(user.id);
      if (ts) {
        clearSessionTimers(ts);
        liveSessions.delete(ts.sessionId);
        syncAllLiveSummaries();
      }
      db.challenges = db.challenges.filter(c => c.ownerId !== user.id);
      db.archived = db.archived.filter(c => c.ownerId !== user.id);
      db.deleted = db.deleted.filter(c => c.ownerId !== user.id);
      db.notifications = db.notifications.filter(n => n.ownerId !== user.id);
      for (const k of Object.keys(db.results)) {
        if (db.results[k] && db.results[k].ownerId === user.id) delete db.results[k];
      }
      delete db.teacherStudents[user.id];
      delete db.teacherGroups[user.id];
      delete db.teacherBlocked[user.id];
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
    if (studentId) {
      if (!Array.isArray(user.studentIds)) user.studentIds = [];
      if (!user.studentIds.includes(String(studentId))) user.studentIds.push(String(studentId));
    }
  }
  user.name = cleanName;

  if (user.role === 'student') {
    const knownSids = new Set(Array.isArray(user.studentIds) ? user.studentIds : []);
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
    user = {
      id: genId('usr'), name: String(name || cleanEmail.split('@')[0] || 'User').trim(),
      email: cleanEmail, role: role === 'student' ? 'student' : 'teacher',
      provider, providerId, verified: true,
      teacherCode: role === 'teacher' ? generateUniqueTeacherCode() : null,
      studentIds: (role === 'student' && cleanSid) ? [cleanSid] : [],
      nameHistory: [],
      totalPoints: (role === 'student' && cleanSid) ? (db.studentStats[cleanSid] || 0) : 0,
      totalQuizMarks: (role === 'student' && cleanSid) ? (db.studentQuizStats[cleanSid] || 0) : 0,
      createdAt: Date.now()
    };
    db.users.push(user);
  } else {
    user.verified = true;
    if (!user.providerId) user.providerId = providerId;
    if (user.role === 'teacher' && !user.teacherCode) user.teacherCode = generateUniqueTeacherCode();
    if (user.role === 'student' && cleanSid) {
      if (!Array.isArray(user.studentIds)) user.studentIds = [];
      if (!user.studentIds.includes(cleanSid)) {
        user.studentIds.push(cleanSid);
        user.totalPoints = Math.max(user.totalPoints || 0, db.studentStats[cleanSid] || 0);
        user.totalQuizMarks = Math.max(user.totalQuizMarks || 0, db.studentQuizStats[cleanSid] || 0);
      }
    }
  }
  const token = createSessionForUser(res, user);
  const dest = returnTo || (user.role === 'student' ? '/student' : '/challenges');
  if (isApp) {
    const deepUrl = `challengesapp://auth?token=${encodeURIComponent(token)}&role=${encodeURIComponent(user.role)}&name=${encodeURIComponent(user.name)}&dest=${encodeURIComponent(dest)}`;
    return res.send(`<html><body style="font-family:sans-serif;text-align:center;padding:50px;"><h2>Signed in!</h2><p>Returning to Challenge app...</p><a href="${deepUrl}" style="display:inline-block;padding:12px 24px;background:#09090b;color:#fff;border-radius:999px;text-decoration:none;font-weight:700;">Open App</a><script>window.location.href=${JSON.stringify(deepUrl)};</script></body></html>`);
  }
  res.send(`<html><body><script>localStorage.setItem('authToken',${JSON.stringify(token)});localStorage.setItem('hasLoggedInBefore','true');localStorage.setItem('lastRole',${JSON.stringify(user.role)});${user.role==='student'?`localStorage.setItem('studentAuthMode','account');localStorage.setItem('studentName',${JSON.stringify(user.name)});`:''}window.location.replace(${JSON.stringify(dest)});</script></body></html>`);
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

// Import Parser Endpoint (JSON, TXT, DOCX, DOC, PDF)
app.post('/api/challenges/parse-import', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  const { filename, dataBase64 } = req.body || {};
  const fn = String(filename || '').toLowerCase();
  if (!dataBase64) return res.status(400).json({ error: 'No file data received.' });

  try {
    const buf = Buffer.from(dataBase64, 'base64');
    if (fn.endsWith('.json')) {
      const parsed = JSON.parse(buf.toString('utf8'));
      const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed && parsed.questions) ? parsed.questions : null);
      if (!rawList || rawList.length < 1) return res.status(400).json({ error: 'JSON file contains no questions.' });
      const detectedType = (parsed && parsed.challengeType === 'quiz') || rawList.some(q => q.modelAnswer !== undefined) ? 'quiz' : 'mcq';
      const questions = rawList.map((q, i) => {
        if (!q || !q.text) return null;
        if (detectedType === 'quiz') {
          return {
            id: genId('q'), text: String(q.text).trim(),
            modelAnswer: String(q.modelAnswer || '').trim(),
            maxMarks: Math.max(1, parseInt(q.maxMarks, 10) || 1)
          };
        }
        const ch = q.choices && typeof q.choices === 'object' ? q.choices : {};
        const choices = { A: String(ch.A || '').trim(), B: String(ch.B || '').trim(), C: String(ch.C || '').trim(), D: String(ch.D || '').trim() };
        const filled = ['A', 'B', 'C', 'D'].filter(k => choices[k] !== '');
        if (filled.length < 2) return null;
        let corr = Array.isArray(q.correct) ? q.correct.filter(c => filled.includes(c)) : (filled.includes(q.correct) ? [q.correct] : [filled[0]]);
        if (corr.length === 0) corr = [filled[0]];
        if (corr.length > 1 && corr.length >= filled.length) corr = corr.slice(0, filled.length - 1);
        const isMulti = corr.length >= 2;
        return {
          id: genId('q'), text: String(q.text).trim(), choices,
          correct: isMulti ? corr : corr[0], isMultiple: isMulti,
          isDouble: Boolean(q.isDouble),
          maxPoints: Math.max(1, parseInt(q.maxPoints, 10) || (q.isDouble ? 2000 : 1000)),
          duration: Math.max(3, Math.min(300, parseInt(q.duration, 10) || 20))
        };
      }).filter(Boolean);

      if (questions.length < 1) return res.status(400).json({ error: 'No valid questions found in JSON.' });
      return res.json({
        name: (!Array.isArray(parsed) && parsed.name) ? String(parsed.name).trim() : filename.replace(/\.json$/i, ''),
        challengeType: detectedType,
        questions
      });
    }

    let extractedText = '';
    if (fn.endsWith('.docx')) {
      extractedText = extractTextFromDocx(buf);
    } else if (fn.endsWith('.pdf')) {
      extractedText = extractTextFromPdf(buf);
      if (!extractedText || extractedText.length < 8) {
        return res.status(422).json({ error: 'This PDF appears to be a scanned image with no selectable text.', needsOcr: true });
      }
    } else if (fn.endsWith('.doc')) {
      const ascii = buf.toString('latin1').replace(/[^\x20-\x7E\r\n]/g, ' ');
      const utf16 = buf.toString('utf16le').replace(/[^\x20-\x7E\r\n]/g, ' ');
      extractedText = utf16.length > ascii.length ? utf16 : ascii;
    } else {
      extractedText = buf.toString('utf8');
    }

    const parsedDoc = parseRawQuestionsText(extractedText, filename);
    if (!parsedDoc.questions || parsedDoc.questions.length < 1) {
      return res.status(400).json({ error: 'Could not recognize questions. Format like "1. Question?" followed by "A) ... B) ... Correct: A".' });
    }
    res.json(parsedDoc);
  } catch (err) {
    console.error('Import parse error:', err);
    res.status(400).json({ error: 'Failed to read or parse file.' });
  }
});

// Challenges API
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
  const { name, questions, challengeType } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Challenge name is required' });
  if (!Array.isArray(questions) || questions.length < 1) return res.status(400).json({ error: 'At least 1 question is required' });
  const type = challengeType === 'quiz' ? 'quiz' : 'mcq';
  const now = Date.now();
  const ch = { id: genId('ch'), ownerId: user.id, name: String(name).trim(), challengeType: type, questions, createdAt: now, updatedAt: now };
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
  const { name, questions, challengeType } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Challenge name is required' });
  if (!Array.isArray(questions) || questions.length < 1) return res.status(400).json({ error: 'At least 1 question is required' });
  const type = challengeType === 'quiz' ? 'quiz' : (db.challenges[idx].challengeType || 'mcq');
  db.challenges[idx] = { ...db.challenges[idx], name: String(name).trim(), challengeType: type, questions, updatedAt: Date.now() };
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
  purgeExpiredDeleted();
  res.json({ deleted: db.deleted.filter(c => c.ownerId === user.id) });
});

app.post('/api/deleted/:id/restore', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
  purgeExpiredDeleted();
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
  const sid = req.query.studentId ? String(req.query.studentId) : null;
  if (sid) return res.json({ notifications: db.notifications.filter(n => Array.isArray(n.participantIds) && n.participantIds.includes(sid)) });
  const user = getAuthUser(req);
  if (!user || user.role !== 'teacher') return res.json({ notifications: [] });
  res.json({ notifications: db.notifications.filter(n => n.ownerId === user.id && n.type !== 'live_available') });
});

app.post('/api/notifications/:id/read', (req, res) => {
  const n = db.notifications.find(x => x.id === req.params.id);
  if (n) n.read = true;
  saveDB(); res.json({ ok: true });
});

app.post('/api/notifications/clear', (req, res) => {
  const sid = req.query.studentId ? String(req.query.studentId) : null;
  if (sid) {
    db.notifications = db.notifications.filter(n => !(Array.isArray(n.participantIds) && n.participantIds.includes(sid)));
    saveDB(); return res.json({ ok: true });
  }
  const user = getAuthUser(req);
  if (user && user.role === 'teacher') { db.notifications = db.notifications.filter(n => n.ownerId !== user.id || n.type === 'live_available'); saveDB(); }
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
    teacherName: teacher ? teacher.name : 'Teacher',
    questions: safeQuestions
  });
});

app.post('/api/student/solo/:challengeId/submit', (req, res) => {
  const ch = db.challenges.find(c => c.id === req.params.challengeId)
    || db.archived.find(c => c.id === req.params.challengeId);
  if (!ch) return res.status(404).json({ error: 'Challenge not found.' });

  const { studentId, answers } = req.body || {};
  const sid = String(studentId || '').trim();
  const ansMap = answers || {};
  const isQuiz = ch.challengeType === 'quiz';
  let totalScore = 0;
  let correctCount = 0;
  const wrongQuestions = [];
  const questionBreakdown = [];

  for (let i = 0; i < (ch.questions || []).length; i++) {
    const q = ch.questions[i];
    if (isQuiz) {
      const studentText = String(ansMap[q.id] || '').trim();
      const grade = gradeWrittenAnswer(studentText, q.modelAnswer, q.maxMarks);
      totalScore += grade.earned;
      if (grade.percentage >= 60) correctCount++;
      else {
        wrongQuestions.push({
          questionNumber: i + 1, questionText: q.text,
          chosen: studentText || '(No answer)', correct: q.modelAnswer,
          earned: grade.earned, maxMarks: q.maxMarks
        });
      }
      questionBreakdown.push({
        id: q.id, text: q.text, studentAnswer: studentText,
        modelAnswer: q.modelAnswer, earned: grade.earned,
        maxMarks: q.maxMarks, feedback: grade.feedback
      });
    } else {
      const studentAns = ansMap[q.id];
      const correctAnswers = Array.isArray(q.correct) ? q.correct : [q.correct];
      let isCorrect = false;
      if (q.isMultiple) {
        const studentChoices = Array.isArray(studentAns) ? studentAns : (studentAns ? [studentAns] : []);
        const sSet = new Set(studentChoices);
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
          questionNumber: i + 1, questionText: q.text,
          chosen: Array.isArray(studentAns) ? studentAns.join(', ') : (studentAns || 'No answer'),
          correct: correctAnswers.join(', ')
        });
      }
    }
  }

  const teacher = db.users.find(u => u.id === ch.ownerId);
  const entry = {
    id: genId('sol'), challengeId: ch.id, challengeName: ch.name,
    challengeType: ch.challengeType || 'mcq',
    ownerId: ch.ownerId, teacherName: teacher ? teacher.name : 'Teacher',
    finishedAt: Date.now(), rank: 1, totalParticipants: 1,
    points: totalScore, disconnected: false,
    correctCount, totalQuestions: ch.questions.length,
    wrongQuestions, questionBreakdown: isQuiz ? questionBreakdown : undefined,
    sessionMode: 'solo'
  };

  if (sid) {
    if (!db.studentHistory[sid]) db.studentHistory[sid] = [];
    db.studentHistory[sid].unshift(entry);
    saveDB();
  }

  res.json({ result: entry, totalScore, correctCount, totalQuestions: ch.questions.length });
});

app.get('/api/results/:challengeId', (req, res) => {
  const result = db.results[req.params.challengeId];
  const sid = req.query.studentId ? String(req.query.studentId) : null;
  if (sid) {
    if (!result) return res.json({ empty: true, studentOnly: true, challengeId: req.params.challengeId, challengeName: 'Challenge' });
    const mine = (result.participants || []).find(p => p.id === sid);
    if (!mine) return res.json({ empty: true, studentOnly: true, challengeId: result.challengeId, challengeName: result.challengeName });
    return res.json({ ...result, studentOnly: true, participants: [mine] });
  }
  const user = requireTeacher(req, res);
  if (!user) return;
  const ch = db.challenges.find(c => c.id === req.params.challengeId && c.ownerId === user.id)
    || db.archived.find(c => c.id === req.params.challengeId && c.ownerId === user.id)
    || db.deleted.find(c => c.id === req.params.challengeId && c.ownerId === user.id);
  if (!result || result.ownerId !== user.id) {
    return res.json({ empty: true, studentOnly: false, challengeId: req.params.challengeId, challengeName: ch ? ch.name : 'Challenge' });
  }
  res.json({ ...result, studentOnly: false });
});

app.get('/api/teacher/roster', (req, res) => {
  const user = requireTeacher(req, res);
  if (!user) return;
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
  if (db.teacherStudents[user.id] && db.teacherStudents[user.id][sid]) delete db.teacherStudents[user.id][sid];
  for (const g of (db.teacherGroups[user.id] || [])) {
    g.studentIds = (g.studentIds || []).filter(id => id !== sid);
  }
  saveDB();
  broadcastTeacher(user.id, 'roster_updated', {});
  res.json({ ok: true });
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

  if (db.teacherStudents[user.id] && db.teacherStudents[user.id][sid]) delete db.teacherStudents[user.id][sid];
  for (const g of (db.teacherGroups[user.id] || [])) {
    g.studentIds = (g.studentIds || []).filter(id => id !== sid);
  }
  if (ts && liveP) {
    if (liveP.graceTimer) { clearTimeout(liveP.graceTimer); liveP.graceTimer = null; }
    liveP.disconnected = true;
    wss.clients.forEach(c => {
      if (c.readyState === 1 && c.meta && c.meta.role === 'student' && c.meta.sessionId === ts.sessionId && c.meta.studentId === sid) {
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
  const cleanCode = String(teacherCode || '').trim().toUpperCase();
  const cleanName = String(user.name || studentName || '').trim().slice(0, 48);
  if (!studentId || !cleanName) return res.status(400).json({ error: 'Student ID and name are required.' });
  if (cleanCode.length !== 16) return res.status(400).json({ error: 'Teacher ID must be 16 characters.' });
  const teacher = db.users.find(u => u.role === 'teacher' && u.verified && u.teacherCode === cleanCode);
  if (!teacher) return res.status(404).json({ error: 'No teacher found with that 16-character ID.' });
  if (isBlockedByTeacher(teacher.id, studentId, user.id)) {
    return res.status(403).json({ error: 'You have been blocked by this teacher.' });
  }
  if (!db.teacherStudents[teacher.id]) db.teacherStudents[teacher.id] = {};
  if (!db.teacherStudents[teacher.id][studentId]) {
    const sids = new Set(Array.isArray(user.studentIds) ? user.studentIds : []);
    sids.add(studentId);
    let priorTeacherPoints = 0;
    let priorTeacherQuizMarks = 0;
    for (const sId of sids) {
      const hist = db.studentHistory[sId] || [];
      for (const h of hist) {
        if (h.ownerId === teacher.id && !h.disconnected) {
          if (h.challengeType === 'quiz') priorTeacherQuizMarks += (Number(h.points) || 0);
          else priorTeacherPoints += (Number(h.points) || 0);
        }
      }
    }
    db.teacherStudents[teacher.id][studentId] = {
      studentId, accountId: user.id, name: cleanName,
      points: priorTeacherPoints, quizMarks: priorTeacherQuizMarks, joinedAt: Date.now()
    };
    saveDB();
    broadcastTeacher(teacher.id, 'roster_updated', {});
  }
  linkStudentIdToUser(user, studentId);
  res.json({ teacher: { teacherId: teacher.id, teacherName: teacher.name, teacherCode: teacher.teacherCode }, teachers: getStudentTeachers(studentId) });
});

app.get('/api/student/state', (req, res) => {
  const sid = String(req.query.studentId || '');
  const user = getAuthUser(req);
  const signedIn = Boolean(user && user.role === 'student');
  if (signedIn && sid) linkStudentIdToUser(user, sid);
  const localPts = sid ? (db.studentStats[sid] || 0) : 0;
  const localQuizMarks = sid ? (db.studentQuizStats[sid] || 0) : 0;
  const totalPoints = signedIn ? Math.max(localPts, user.totalPoints || 0) : localPts;
  const totalQuizMarks = signedIn ? Math.max(localQuizMarks, user.totalQuizMarks || 0) : localQuizMarks;
  res.json({ totalPoints, totalQuizMarks, teachers: (sid && signedIn) ? getStudentTeachers(sid) : [], signedIn });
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
  const sid = String(req.query.studentId || '');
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
  const sid = String(req.query.studentId || '');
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
    const st = (db.teacherStudents[user.id] || {})[sid];
    const blk = (db.teacherBlocked[user.id] || {})[sid];
    const list = (db.studentHistory[sid] || []).filter(h => h.ownerId === user.id && matches(h));
    if (!st && !blk && list.length === 0) return res.status(404).json({ error: 'Student not found in your roster.' });
    const accId = (st && st.accountId) || (blk && blk.accountId) || null;
    const studentUserObj = (accId && db.users.find(u => u.id === accId))
      || db.users.find(u => u.role === 'student' && Array.isArray(u.studentIds) && u.studentIds.includes(sid));
    const previousNames = (studentUserObj && Array.isArray(studentUserObj.nameHistory)) ? studentUserObj.nameHistory : [];
    const name = (studentUserObj && studentUserObj.name) || (st && st.name) || (blk && blk.name) || 'Student';
    return res.json({
      viewerRole: 'teacher', studentId: sid, studentName: name,
      totalPoints: st ? (st.points || 0) : 0,
      totalQuizMarks: st ? (st.quizMarks || 0) : 0,
      isBlocked: Boolean(blk), previousNames, history: list
    });
  }

  const signedIn = Boolean(user && user.role === 'student');
  if (signedIn && sid) linkStudentIdToUser(user, sid);
  const studentUserObj = signedIn
    ? user
    : db.users.find(u => u.role === 'student' && Array.isArray(u.studentIds) && u.studentIds.includes(sid));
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
    if (existingP && existingP.disconnected && s.status !== 'lobby') continue;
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
  const active = Array.from(s.participants.values()).filter(p => !p.disconnected);
  if (active.length > 0 && active.every(p => s.currentAnswers.has(p.id))) {
    showBreakdownPhase(s);
  }
}

function markStudentDisconnected(s, stId) {
  if (!s || !stId || !s.participants.has(stId)) return;
  const p = s.participants.get(stId);
  if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
  if (p.disconnected) return;
  p.disconnected = true;

  const errText = `${p.name} has disconnected from the challenge: ${s.challengeName} and cannot join again.`;
  const studentErrText = `You have disconnected from the challenge: ${s.challengeName} and cannot join again.`;
  const notif = {
    id: genId('notif'),
    ownerId: s.ownerId,
    participantIds: [stId],
    challengeId: s.challengeId,
    challengeName: s.challengeName,
    type: 'disconnect_error',
    message: errText,
    createdAt: Date.now(),
    read: false
  };
  db.notifications.unshift(notif);
  if (db.notifications.length > 100) db.notifications = db.notifications.slice(0, 100);
  saveDB();

  broadcastSessionHosts(s.sessionId, 'error_msg', { message: errText });
  broadcastTeacher(s.ownerId, 'notifications_updated', db.notifications.filter(n => n.ownerId === s.ownerId && n.type !== 'live_available'));
  wss.clients.forEach(c => {
    if (c.readyState === 1 && c.meta && c.meta.role === 'student' && c.meta.studentId === stId) {
      if (c.meta.sessionId === s.sessionId) c.meta.sessionId = null;
      sendWS(c, 'notifications_updated', db.notifications.filter(n => Array.isArray(n.participantIds) && n.participantIds.includes(stId)));
      sendWS(c, 'disconnected_from_challenge', { challengeName: s.challengeName, message: studentErrText });
      sendWS(c, 'student_state', { active: false });
    }
  });

  syncSession(s);
  checkAllConnectedAnswered(s);
}

function buildHostState(s) {
  if (!s) return { active: false };
  const q = s.questions[s.questionIndex] || null;
  const sorted = getSortedParticipants(s);
  return {
    active: true, sessionId: s.sessionId, challengeId: s.challengeId, challengeName: s.challengeName,
    challengeType: s.challengeType || 'mcq',
    teacherName: s.teacherName, isPublic: s.isPublic, publicCode: s.publicCode, joinUrl: s.joinUrl,
    groupId: s.groupId || null, groupName: s.groupName || null,
    status: s.status, questionIndex: s.questionIndex, totalQuestions: s.questions.length,
    participants: sorted.map(p => ({ id: p.id, name: p.name, points: p.points, disconnected: Boolean(p.disconnected), verified: Boolean(p.verified), rank: p.rank })),
    question: q ? {
      id: q.id, text: q.text, choices: q.choices,
      isMultiple: Boolean(q.isMultiple),
      correct: (s.status === 'breakdown' || s.status === 'leaderboard') ? q.correct : undefined,
      modelAnswer: (s.status === 'breakdown' || s.status === 'leaderboard') ? q.modelAnswer : undefined,
      maxPoints: q.maxPoints, maxMarks: q.maxMarks, duration: q.duration, isDouble: q.isDouble
    } : null,
    timeLeft: s.timeLeft, answeredCount: s.currentAnswers.size, breakdown: s.lastBreakdown, leaderboard: s.lastLeaderboard
  };
}

function buildStudentState(s, studentId) {
  if (!s) return { active: false };
  const q = s.questions[s.questionIndex] || null;
  const p = studentId ? s.participants.get(studentId) : null;
  const sorted = getSortedParticipants(s);
  const meRanked = p ? sorted.find(x => x.id === studentId) : null;
  const myAnswer = studentId ? s.currentAnswers.get(studentId) : null;
  return {
    active: true, sessionId: s.sessionId, challengeId: s.challengeId, challengeName: s.challengeName,
    challengeType: s.challengeType || 'mcq',
    teacherName: s.teacherName, status: s.status, joined: Boolean(p && !p.disconnected),
    canChat: Boolean(p && p.verified),
    participantCount: s.participants.size,
    questionIndex: s.questionIndex, totalQuestions: s.questions.length,
    question: q ? {
      id: q.id, text: q.text, choices: q.choices, isMultiple: Boolean(q.isMultiple),
      maxPoints: q.maxPoints, maxMarks: q.maxMarks, duration: q.duration, isDouble: q.isDouble
    } : null,
    timeLeft: s.timeLeft, myAnswer: myAnswer ? myAnswer.choice : null,
    myRoundResult: s.status === 'breakdown' ? (myAnswer || { choice: null, isCorrect: false, earned: 0 }) : null,
    correctChoice: s.status === 'breakdown' && q ? (q.modelAnswer || (Array.isArray(q.correct) ? q.correct.join(', ') : q.correct)) : null,
    breakdown: s.lastBreakdown, leaderboard: s.lastLeaderboard,
    hostAway: countHostConnections(s.sessionId) === 0,
    autoPilotSecondsLeft: s.autoPilotSecondsLeft,
    me: meRanked ? { id: meRanked.id, name: meRanked.name, points: meRanked.points, correctCount: meRanked.correctCount, disconnected: Boolean(meRanked.disconnected), rank: meRanked.rank } : null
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

function startQuestionPhase(s, index) {
  if (!s) return;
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
  if (s.questionTimer) { clearInterval(s.questionTimer); s.questionTimer = null; }
  if (s.doubleAnimTimer) { clearTimeout(s.doubleAnimTimer); s.doubleAnimTimer = null; }
  clearAutoPilot(s);
  s.status = 'breakdown';
  const q = s.questions[s.questionIndex];
  const isQuiz = s.challengeType === 'quiz';
  const counts = { A: 0, B: 0, C: 0, D: 0 };
  const activeChoices = isQuiz ? [] : ['A', 'B', 'C', 'D'].filter(k => q.choices && q.choices[k] && q.choices[k].trim() !== '');

  s.participants.forEach(p => {
    const ans = s.currentAnswers.get(p.id);
    if (!isQuiz && ans && ans.choice) {
      const picks = Array.isArray(ans.choice) ? ans.choice : [ans.choice];
      picks.forEach(c => { if (counts[c] !== undefined) counts[c]++; });
    }
    if (!ans || !ans.isCorrect) {
      p.wrongQuestions.push({
        questionNumber: s.questionIndex + 1,
        questionText: q.text,
        chosen: ans ? (Array.isArray(ans.choice) ? ans.choice.join(', ') : (ans.choice || 'No answer')) : 'No answer',
        correct: isQuiz ? q.modelAnswer : (Array.isArray(q.correct) ? q.correct.join(', ') : q.correct)
      });
    }
  });

  s.lastBreakdown = {
    counts, activeChoices,
    correct: isQuiz ? q.modelAnswer : q.correct,
    isQuiz, totalParticipants: s.participants.size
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
    top5: sorted.slice(0, 5).map(p => ({ id: p.id, name: p.name, prevPoints: p.prevPoints, points: p.points, disconnected: Boolean(p.disconnected), rank: p.rank })),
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
    if (c.readyState === 1 && c.meta && c.meta.sessionId === s.sessionId) {
      c.meta.sessionId = null;
    }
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

  for (const p of sorted) {
    const pts = p.disconnected ? 0 : p.points;
    if (!p.disconnected) {
      if (isQuiz) {
        db.studentQuizStats[p.id] = (db.studentQuizStats[p.id] || 0) + pts;
        if (p.accountId) {
          const usr = db.users.find(u => u.id === p.accountId);
          if (usr) usr.totalQuizMarks = (usr.totalQuizMarks || 0) + pts;
        }
        if (db.teacherStudents[s.ownerId] && db.teacherStudents[s.ownerId][p.id]) {
          db.teacherStudents[s.ownerId][p.id].quizMarks = (db.teacherStudents[s.ownerId][p.id].quizMarks || 0) + pts;
        }
      } else {
        db.studentStats[p.id] = (db.studentStats[p.id] || 0) + pts;
        if (p.accountId) {
          const usr = db.users.find(u => u.id === p.accountId);
          if (usr) usr.totalPoints = (usr.totalPoints || 0) + pts;
        }
        if (db.teacherStudents[s.ownerId] && db.teacherStudents[s.ownerId][p.id]) {
          db.teacherStudents[s.ownerId][p.id].points = (db.teacherStudents[s.ownerId][p.id].points || 0) + pts;
        }
      }
    }
    if (!db.studentHistory[p.id]) db.studentHistory[p.id] = [];
    db.studentHistory[p.id].unshift({
      id: genId('hst'), challengeId: s.challengeId, challengeName: s.challengeName,
      challengeType: s.challengeType || 'mcq',
      ownerId: s.ownerId, teacherName: s.teacherName, finishedAt,
      rank: p.rank, totalParticipants: sorted.length, points: pts, disconnected: Boolean(p.disconnected),
      correctCount: p.correctCount, totalQuestions, wrongQuestions: p.wrongQuestions,
      sessionMode: 'live'
    });
  }

  db.results[s.challengeId] = {
    challengeId: s.challengeId, ownerId: s.ownerId, teacherName: s.teacherName, challengeName: s.challengeName,
    challengeType: s.challengeType || 'mcq',
    finishedAt, totalQuestions,
    participants: sorted.map(p => ({
      id: p.id, name: p.name, rank: p.rank,
      points: p.disconnected ? 0 : p.points, disconnected: Boolean(p.disconnected),
      correctCount: p.correctCount, totalQuestions, wrongQuestions: p.wrongQuestions
    }))
  };

  for (const n of db.notifications) {
    if (n.sessionId === s.sessionId) delete n.sessionId;
  }
  saveDB();

  const finalPayload = {
    challengeId: s.challengeId, challengeName: s.challengeName,
    challengeType: s.challengeType || 'mcq',
    top5: sorted.slice(0, 5).map(p => ({ id: p.id, name: p.name, points: p.disconnected ? 0 : p.points, correctCount: p.correctCount, disconnected: Boolean(p.disconnected), rank: p.rank })),
    totalQuestions,
    totalParticipants: sorted.length
  };
  s.status = 'finished';
  broadcastSessionHosts(s.sessionId, 'game_finished', finalPayload);
  broadcastSessionStudents(s.sessionId, 'game_finished', finalPayload);
  broadcastTeacher(s.ownerId, 'notifications_updated', db.notifications.filter(n => n.ownerId === s.ownerId && n.type !== 'live_available'));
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
    if (grp) {
      targetStudentIds = Array.from(s.allowedStudentIds || []);
    } else {
      targetStudentIds = Object.keys(db.teacherStudents[user.id] || {});
    }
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
        message: `${user.name} started challenge "${ch.name}". Tap to join now!`,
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
  } catch (err) {
    console.error('Live notification error:', err);
  }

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
      ws.meta.role = 'student';
      ws.meta.userId = (usr && usr.role === 'student') ? usr.id : null;
      ws.meta.studentId = payload && payload.studentId ? String(payload.studentId) : null;
      if (usr && usr.role === 'student' && ws.meta.studentId) linkStudentIdToUser(usr, ws.meta.studentId);
      sendWS(ws, 'student_live_list', ws.meta.userId ? getLiveListForStudent(ws.meta.studentId) : []);
      for (const s of liveSessions.values()) {
        if (s.status !== 'finished' && s.participants.has(ws.meta.studentId)) {
          const p = s.participants.get(ws.meta.studentId);
          if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
          if (!p.disconnected || s.status === 'lobby') {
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
        if (!s.isPublic && !getStudentTeachers(studentId).some(t => t.teacherId === s.ownerId) && !s.participants.has(studentId)) return sendWS(ws, 'error_msg', { message: 'You must register with this teacher first.' });
        if (!s.isPublic && s.allowedStudentIds && !s.allowedStudentIds.has(studentId) && !s.participants.has(studentId)) return sendWS(ws, 'error_msg', { message: 'This challenge is broadcast to a specific group only.' });
      }
      if (!s) return sendWS(ws, 'error_msg', { message: 'Challenge not found.' });
      if (isBlockedByTeacher(s.ownerId, studentId, signedInStudent ? signedInStudent.id : accountId)) {
        return sendWS(ws, 'error_msg', { message: 'You have been blocked by this teacher.' });
      }
      const existing = s.participants.get(studentId);
      if (existing && existing.disconnected && s.status !== 'lobby') {
        return sendWS(ws, 'error_msg', { message: `You have disconnected from the challenge: ${s.challengeName} and cannot join again.` });
      }
      if (!existing && s.status !== 'lobby') return sendWS(ws, 'error_msg', { message: 'This challenge is already in progress.' });
      ws.meta.role = 'student';
      ws.meta.userId = signedInStudent ? signedInStudent.id : null;
      ws.meta.studentId = studentId;
      ws.meta.sessionId = s.sessionId;
      if (signedInStudent && studentId) linkStudentIdToUser(signedInStudent, studentId);
      if (!existing) {
        s.participants.set(studentId, {
          id: studentId, accountId: (signedInStudent ? signedInStudent.id : null) || accountId || null,
          verified: isVerified, name: cleanName, points: 0, prevPoints: 0,
          disconnected: false, graceTimer: null, correctCount: 0, wrongQuestions: [], joinedAt: Date.now()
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
    } else if (type === 'student_answer') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (!s || s.status !== 'question') return;
      const studentId = ws.meta.studentId || (payload && payload.studentId);
      const choice = payload && payload.choice;
      const p = s.participants.get(studentId);
      if (!p || p.disconnected || s.currentAnswers.has(studentId)) return;
      const q = s.questions[s.questionIndex];
      if (!q) return;

      const isQuiz = s.challengeType === 'quiz';
      let isCorrect = false;
      let earned = 0;

      if (isQuiz) {
        const res = gradeWrittenAnswer(choice, q.modelAnswer, q.maxMarks || 1);
        earned = res.earned;
        isCorrect = res.percentage >= 60;
      } else {
        const correctAnswers = Array.isArray(q.correct) ? q.correct : [q.correct];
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
        earned = isCorrect ? Math.round(Number(q.maxPoints || 1000) * (0.5 + 0.5 * ratio)) : 0;
      }

      if (isCorrect) { p.points += earned; p.correctCount += 1; }
      else { p.points += earned; }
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
      if (s && s.status === 'question') showBreakdownPhase(s);
    } else if (type === 'host_next') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (!s) return;
      const now = Date.now();
      if (now - lastHostNextAt < 400) return;
      lastHostNextAt = now;
      if (s.status === 'breakdown') showLeaderboardPhase(s);
      else if (s.status === 'leaderboard') advanceAfterLeaderboard(s);
    } else if (type === 'host_end_now') {
      const s = ws.meta.sessionId ? liveSessions.get(ws.meta.sessionId) : null;
      if (s) cancelLiveSession(s);
    } else if (type === 'chat_message') {
      const sid = ws.meta.sessionId;
      const s = sid ? liveSessions.get(sid) : null;
      if (!s || s.status === 'finished') return;
      if (s.status === 'question' || s.status === 'double_anim') return;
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
      const targetName = (isTeacher && targetStudentId && s.participants.has(targetStudentId)) ? s.participants.get(targetStudentId).name : null;
      const msgId = genId('cmsg');

      const chatPayload = { msgId, senderName, text, isTeacher, studentId, targetStudentId, targetName, timestamp: Date.now() };
      sendWS(ws, 'chat_message', chatPayload);
      if (isTeacher) {
        if (targetStudentId) {
          broadcastSessionStudents(s.sessionId, 'chat_message', chatPayload, targetStudentId);
        } else {
          broadcastSessionStudents(s.sessionId, 'chat_message', chatPayload);
        }
      } else {
        broadcastSessionHosts(s.sessionId, 'chat_message', chatPayload);
      }
    } else if (type === 'chat_ack') {
      const sid = ws.meta.sessionId;
      const s = sid ? liveSessions.get(sid) : null;
      if (!s) return;
      const { msgId } = payload || {};
      if (!msgId) return;
      if (ws.meta.role === 'student') {
        broadcastSessionHosts(s.sessionId, 'chat_ack', { msgId });
      } else {
        broadcastSessionStudents(s.sessionId, 'chat_ack', { msgId });
      }
    }
  });
  ws.on('close', () => {
    if (ws.meta && ws.meta.role === 'host' && ws.meta.sessionId) {
      const s = liveSessions.get(ws.meta.sessionId);
      if (s && countHostConnections(s.sessionId) === 0) {
        syncSession(s);
        if (s.status === 'breakdown') { scheduleAutoPilotIfHostAway(s, showLeaderboardPhase); }
        else if (s.status === 'leaderboard') { scheduleAutoPilotIfHostAway(s, advanceAfterLeaderboard); }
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
            if (s.status === 'lobby') {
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

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n==================================================');
  console.log('  Challenges Platform Running');
  console.log(`  Local: http://localhost:${PORT}/challenges`);
  console.log('==================================================\n');
});