'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const {
  parseQuiz,
  gradeQuiz,
  publicQuiz,
  answerDisplay,
  round1
} = require('./lib/quiz');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const QUIZ_MD = path.join(DATA_DIR, 'quiz.md');
const QUIZ_JSON = path.join(DATA_DIR, 'quiz.json');
const SUBMISSIONS_JSON = path.join(DATA_DIR, 'submissions.json');

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'teacher2026';
const BODY_LIMIT = 25 * 1024 * 1024;
const MAX_IMAGES_PER_SUBMISSION = 12;

const DEFAULT_QUIZ_MD = `# 信息论基础 · 随堂测试

> 请独立完成。判断题、填空题直接作答；简答题、计算题请尽量输入文字答案（自动判分依据关键词/数值），也可以拍照上传解题过程。

## Q1 | 判断 | 8
信道容量取决于信道的转移概率，而与输入信源的分布无关。

答案：对
解析：信道容量 C = max_{p(x)} I(X;Y)，最大化的是输入分布，但容量数值由信道转移概率决定。

## Q2 | 判断 | 8
对于离散无记忆信源，霍夫曼编码一定是最优的即时码。

答案：对
解析：霍夫曼编码在给定符号概率下可达到最小平均码长，是最优即时码之一。

## Q3 | 填空 | 8
二进制对称信道（BSC）的转移概率为 $p$ 时，其信道容量 $C$ = ____ bit/符号。

答案：1-H(p)|1-H_2(p)|1-H2(p)
解析：$C = 1 - H(p)$，其中 $H(p) = -p\\log_2 p - (1-p)\\log_2(1-p)$。

## Q4 | 填空 | 8
若信源熵为 2 bit/符号，用二进制无失真编码传输，理论最短平均码长为 ____ bit/符号。

答案：2
解析：无失真信源编码的平均码长下界即信源熵。

## Q5 | 简答 | 24
简述香农有噪信道编码定理的内容与意义。

答案：存在|可以任意小；速率小于容量|C；可靠传输|无误
解析：只要信息传输速率 R < C，就存在编码使错误概率任意小；反之 R > C 不可能可靠传输。

## Q6 | 计算 | 24
某离散信源以等概率输出 4 个符号，求该信源的熵 $H(X)$（单位：bit/符号）。

答案：2
容差：0.01
解析：等概率 4 符号，$H(X) = \\log_2 4 = 2$ bit/符号。

## Q7 | 计算 | 20
某 BSC 信道转移概率 $p = 0.1$，求信道容量 $C$（保留两位小数，单位 bit/符号）。

答案：0.53
容差：0.02
解析：$C = 1 - H(0.1) \\approx 1 - 0.469 = 0.531$ bit/符号。
`;

/* ------------------------------ 工具函数 ------------------------------ */

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function writeJsonAtomic(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function roundTime(ms) {
  return Math.max(0, Math.round((Number(ms) || 0) / 1000));
}

function uuid(n) {
  return crypto.randomBytes(n || 8).toString('hex');
}

function nowIso() {
  return new Date().toISOString();
}

/* ------------------------------ 数据层 ------------------------------ */

const state = {
  markdown: '',
  quiz: null,
  submissions: []
};

function loadState() {
  ensureDirs();
  if (!fs.existsSync(QUIZ_MD)) fs.writeFileSync(QUIZ_MD, DEFAULT_QUIZ_MD, 'utf8');
  state.markdown = fs.readFileSync(QUIZ_MD, 'utf8');

  const saved = readJson(QUIZ_JSON, null);
  if (saved && Array.isArray(saved.questions) && saved.questions.length) {
    state.quiz = saved;
    if (!state.quiz.status) state.quiz.status = 'draft';
    if (typeof state.quiz.showResult !== 'boolean') state.quiz.showResult = true;
    if (!Number.isFinite(state.quiz.durationMin)) state.quiz.durationMin = 0;
  } else {
    state.quiz = buildQuiz(state.markdown, { durationMin: 0, showResult: true, status: 'draft' });
    writeJsonAtomic(QUIZ_JSON, state.quiz);
  }

  const subs = readJson(SUBMISSIONS_JSON, []);
  state.submissions = Array.isArray(subs) ? subs : [];
}

function buildQuiz(markdown, options) {
  const opt = options || {};
  const parsed = parseQuiz(markdown);
  return {
    version: 1,
    updatedAt: nowIso(),
    title: parsed.title,
    description: parsed.description,
    questions: parsed.questions,
    totalPoints: parsed.totalPoints,
    durationMin: Math.max(0, parseInt(opt.durationMin, 10) || 0),
    showResult: opt.showResult !== false,
    status: ['draft', 'open', 'closed'].includes(opt.status) ? opt.status : 'draft',
    warnings: parsed.warnings
  };
}

function saveSubmission(sub) {
  state.submissions.push(sub);
  writeJsonAtomic(SUBMISSIONS_JSON, state.submissions);
}

function persistSubmissions() {
  writeJsonAtomic(SUBMISSIONS_JSON, state.submissions);
}

function effectiveScore(sub) {
  let total = 0;
  (sub.details || []).forEach((d) => {
    const ov = sub.overrides && Object.prototype.hasOwnProperty.call(sub.overrides, d.id) ? Number(sub.overrides[d.id]) : null;
    total += Number.isFinite(ov) ? ov : d.score;
  });
  return round1(total);
}

/* ------------------------------ 统计 ------------------------------ */

function latestPerStudent(submissions) {
  const map = new Map();
  submissions.forEach((s) => {
    const key = s.deviceId || s.id;
    const prev = map.get(key);
    if (!prev || String(s.submittedAt) >= String(prev.submittedAt)) map.set(key, s);
  });
  return Array.from(map.values());
}

function buildStats(quiz, submissions) {
  const list = latestPerStudent(submissions);
  const total = quiz ? quiz.totalPoints : 0;
  const scores = list.map((s) => effectiveScore(s));
  const count = list.length;
  const avg = count ? round1(scores.reduce((a, b) => a + b, 0) / count) : 0;
  const max = count ? Math.max.apply(null, scores) : 0;
  const min = count ? Math.min.apply(null, scores) : 0;
  const pass = count ? scores.filter((s) => total > 0 && s / total >= 0.6).length : 0;
  const buckets = [
    { label: '90-100%', count: 0 },
    { label: '80-89%', count: 0 },
    { label: '70-79%', count: 0 },
    { label: '60-69%', count: 0 },
    { label: '0-59%', count: 0 }
  ];
  list.forEach((s) => {
    const p = total > 0 ? (effectiveScore(s) / total) * 100 : 0;
    if (p >= 90) buckets[0].count++;
    else if (p >= 80) buckets[1].count++;
    else if (p >= 70) buckets[2].count++;
    else if (p >= 60) buckets[3].count++;
    else buckets[4].count++;
  });

  const questions = (quiz ? quiz.questions : []).map((q) => {
    let sum = 0;
    let graded = 0;
    let pending = 0;
    let full = 0;
    list.forEach((s) => {
      const d = (s.details || []).find((x) => x.id === q.id);
      if (!d) return;
      if (d.status === 'pending') pending++;
      sum += d.score;
      graded++;
      if (d.score >= q.points - 1e-9) full++;
    });
    return {
      id: q.id,
      label: q.label,
      type: q.type,
      points: q.points,
      avgScore: graded ? round1(sum / graded) : 0,
      rate: graded && q.points > 0 ? sum / graded / q.points : 0,
      fullCount: full,
      pending
    };
  });

  return {
    count,
    avg,
    max,
    min,
    total,
    passRate: count ? pass / count : 0,
    passCount: pass,
    distribution: buckets,
    questions,
    attempts: submissions.length
  };
}

/* ------------------------------ 图片 ------------------------------ */

const IMG_RE = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i;

function saveImage(dataUrl) {
  const m = IMG_RE.exec(String(dataUrl || '').trim());
  if (!m) return null;
  const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!buf.length || buf.length > 3 * 1024 * 1024) return null;
  const name = uuid(10) + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return '/uploads/' + name;
}

/* ------------------------------ HTTP 工具 ------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, status, text, type) {
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(text);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const err = new Error('提交内容过大，请减少照片数量或尺寸');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const raw = await readBody(req, BODY_LIMIT);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (e) {
    const err = new Error('请求格式错误');
    err.status = 400;
    throw err;
  }
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

/* ------------------------------ 管理员会话 ------------------------------ */

const sessions = new Map();
const loginAttempts = new Map();
const SESSION_TTL = 12 * 60 * 60 * 1000;

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest();
}

function passwordOk(input) {
  const a = sha256(input);
  const b = sha256(ADMIN_PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createSession(res, req) {
  const token = uuid(24);
  sessions.set(token, Date.now() + SESSION_TTL);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `qz_admin=${token}; HttpOnly; Path=/; Max-Age=${SESSION_TTL / 1000}; SameSite=Lax${secure}`
  );
  return token;
}

function adminOk(req) {
  const token = parseCookies(req).qz_admin;
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp) return false;
  if (Date.now() > exp) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function requireAdmin(req, res) {
  if (adminOk(req)) return true;
  sendJson(res, 401, { error: '请先登录教师后台' });
  return false;
}

/* ------------------------------ 静态文件 ------------------------------ */

function serveFile(res, filePath, cache) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      sendText(res, 404, 'Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': cache || 'no-cache'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function servePublic(res, urlPath, cache) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const filePath = path.join(PUBLIC_DIR, clean);
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(PUBLIC_DIR))) {
    sendText(res, 403, 'Forbidden');
    return;
  }
  serveFile(res, resolved, cache);
}

/* ------------------------------ 业务处理 ------------------------------ */

function currentQuizForStudent() {
  const quiz = state.quiz;
  const updatedAt = quiz.updatedAt || nowIso();
  if (quiz.status !== 'open') {
    return {
      status: quiz.status,
      title: quiz.title,
      description: quiz.description,
      totalPoints: quiz.totalPoints,
      quizId: updatedAt
    };
  }
  const pub = publicQuiz(quiz);
  return Object.assign(pub, {
    status: quiz.status,
    durationMin: quiz.durationMin,
    showResult: quiz.showResult,
    quizId: updatedAt,
    serverNow: Date.now()
  });
}

async function handleSubmit(req, res) {
  const quiz = state.quiz;
  if (!quiz || quiz.status !== 'open') {
    sendJson(res, 403, { error: '测试当前未开放提交' });
    return;
  }
  const body = await readJsonBody(req);
  const name = String(body.name || '').trim().slice(0, 24) || '匿名同学';
  const deviceId = String(body.deviceId || '').slice(0, 64) || uuid(8);
  const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};
  const startedAt = Number(body.startedAt) || Date.now() - 1000;
  const autoSubmitted = !!body.autoSubmitted;
  const attempt = state.submissions.filter((s) => s.deviceId === deviceId).length + 1;

  const cleanAnswers = {};
  let imageCount = 0;
  const savedImages = [];

  for (const q of quiz.questions) {
    const given = answers[q.id];
    if (!given || typeof given !== 'object') continue;
    const value = given.value;
    let normalizedValue = value;
    if (q.type === 'judge') {
      normalizedValue = value === true || value === 'true' ? 'true' : value === false || value === 'false' ? 'false' : value == null ? '' : String(value);
    } else if (q.type === 'fill') {
      normalizedValue = Array.isArray(value) ? value.slice(0, 12).map((v) => String(v == null ? '' : v).slice(0, 300)) : '';
    } else {
      normalizedValue = value == null ? '' : String(value).slice(0, 8000);
    }
    if (normalizedValue === '' || (Array.isArray(normalizedValue) && !normalizedValue.some((v) => String(v).trim()))) {
      if (!(Array.isArray(given.images) && given.images.length)) {
        continue;
      }
    }

    const images = [];
    if (Array.isArray(given.images)) {
      for (const img of given.images.slice(0, 4)) {
        if (imageCount >= MAX_IMAGES_PER_SUBMISSION) break;
        if (typeof img !== 'string') continue;
        if (img.startsWith('data:image/')) {
          const saved = saveImage(img);
          if (saved) {
            images.push(saved);
            savedImages.push(saved);
            imageCount++;
          }
        } else if (/^\/uploads\/[a-f0-9]{20}\.(png|jpg|webp)$/.test(img)) {
          images.push(img);
          imageCount++;
        }
      }
    }

    cleanAnswers[q.id] = { value: normalizedValue, images };
  }

  const result = gradeQuiz(quiz, cleanAnswers);
  const submittedAt = nowIso();
  const sub = {
    id: 's' + Date.now().toString(36) + uuid(3),
    quizId: quiz.updatedAt,
    name,
    deviceId,
    submittedAt,
    durationSec: Math.min(24 * 3600, Math.max(0, roundTime(Date.now() - Math.min(startedAt, Date.now())))),
    autoSubmitted,
    attempt,
    score: result.score,
    total: quiz.totalPoints,
    details: result.details,
    answers: cleanAnswers,
    overrides: {}
  };

  try {
    saveSubmission(sub);
  } catch (e) {
    savedImages.forEach((p) => {
      try {
        fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(p)));
      } catch (err) {}
    });
    throw new Error('保存答题记录失败，请重试');
  }

  if (!quiz.showResult) {
    sendJson(res, 200, { ok: true, id: sub.id, showResult: false });
    return;
  }

  const review = {};
  quiz.questions.forEach((q) => {
    review[q.id] = { answer: answerDisplay(q), analysis: q.analysis || '' };
  });

  sendJson(res, 200, {
    ok: true,
    id: sub.id,
    showResult: true,
    name: sub.name,
    score: sub.score,
    total: sub.total,
    durationSec: sub.durationSec,
    autoSubmitted: sub.autoSubmitted,
    details: sub.details,
    answers: sub.answers,
    review
  });
}

function handleAdminData(req, res) {
  const quiz = state.quiz;
  sendJson(res, 200, {
    quiz: {
      title: quiz.title,
      description: quiz.description,
      questions: quiz.questions.map((q) => ({
        id: q.id,
        label: q.label,
        type: q.type,
        typeName: q.typeName,
        points: q.points,
        body: q.body,
        answerRaw: q.answerRaw,
        analysis: q.analysis,
        answer: answerDisplay(q)
      })),
      totalPoints: quiz.totalPoints,
      durationMin: quiz.durationMin,
      showResult: quiz.showResult,
      status: quiz.status,
      updatedAt: quiz.updatedAt,
      markdown: state.markdown,
      warnings: quiz.warnings || []
    },
    submissions: state.submissions.slice().sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt))),
    stats: buildStats(quiz, state.submissions),
    serverNow: Date.now()
  });
}

async function handleSaveQuiz(req, res) {
  const body = await readJsonBody(req);
  const markdown = String(body.markdown == null ? '' : body.markdown);
  if (!markdown.trim()) {
    sendJson(res, 400, { error: '题库内容不能为空' });
    return;
  }
  const parsed = parseQuiz(markdown);
  if (!parsed.questions.length) {
    sendJson(res, 400, { error: '没有解析到题目，请检查“## 题干标题”格式', warnings: parsed.warnings });
    return;
  }
  const opt = {
    durationMin: body.durationMin,
    showResult: body.showResult,
    status: body.status
  };
  const quiz = buildQuiz(markdown, opt);
  quiz.warnings = parsed.warnings;

  fs.writeFileSync(QUIZ_MD, markdown, 'utf8');
  writeJsonAtomic(QUIZ_JSON, quiz);
  state.markdown = markdown;
  state.quiz = quiz;

  sendJson(res, 200, { ok: true, warnings: parsed.warnings, totalPoints: quiz.totalPoints });
}

function toCsvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function answerText(q, sub) {
  const a = sub.answers && sub.answers[q.id];
  if (!a) return '';
  if (q.type === 'judge') {
    if (a.value === 'true' || a.value === true) return '正确';
    if (a.value === 'false' || a.value === false) return '错误';
    return '';
  }
  if (q.type === 'fill') return Array.isArray(a.value) ? a.value.join(' | ') : String(a.value || '');
  return String(a.value || '');
}

function handleExport(req, res, host) {
  const quiz = state.quiz;
  const rows = latestPerStudent(state.submissions);
  const header = ['姓名', '总分', '满分', '用时(秒)', '提交时间', '提交次数', '作答方式'];
  quiz.questions.forEach((q) => header.push(`${q.label}得分`));
  quiz.questions.forEach((q) => header.push(`${q.label}答案`));
  quiz.questions.forEach((q) => header.push(`${q.label}照片`));

  const lines = [header.map(toCsvCell).join(',')];
  rows.forEach((sub) => {
    const detailMap = {};
    (sub.details || []).forEach((d) => (detailMap[d.id] = d));
    const row = [
      sub.name,
      effectiveScore(sub),
      sub.total,
      sub.durationSec,
      sub.submittedAt,
      sub.attempt || 1,
      sub.autoSubmitted ? '超时自动提交' : '主动提交'
    ];
    quiz.questions.forEach((q) => {
      const ov = sub.overrides && Object.prototype.hasOwnProperty.call(sub.overrides, q.id) ? sub.overrides[q.id] : null;
      const d = detailMap[q.id];
      row.push(ov != null ? ov : d ? d.score : 0);
    });
    quiz.questions.forEach((q) => row.push(answerText(q, sub)));
    quiz.questions.forEach((q) => {
      const a = sub.answers && sub.answers[q.id];
      const imgs = a && Array.isArray(a.images) ? a.images : [];
      row.push(imgs.map((p) => `http://${host}${p}`).join(' '));
    });
    lines.push(row.map(toCsvCell).join(','));
  });

  const csv = '\uFEFF' + lines.join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="quiz-scores.csv"',
    'Cache-Control': 'no-store'
  });
  res.end(csv);
}

/* ------------------------------ 路由 ------------------------------ */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const method = req.method || 'GET';

  try {
    // 页面
    if (p === '/' || p === '/index.html') return serveFile(res, path.join(PUBLIC_DIR, 'index.html'), 'no-cache');
    if (p === '/admin' || p === '/admin/') return serveFile(res, path.join(PUBLIC_DIR, 'admin.html'), 'no-cache');
    if (p.startsWith('/uploads/')) {
      const name = path.basename(p);
      if (!/^[a-f0-9]{20}\.(png|jpg|webp)$/.test(name)) return sendText(res, 404, 'Not Found');
      return serveFile(res, path.join(UPLOAD_DIR, name), 'public, max-age=31536000, immutable');
    }
    if (p.startsWith('/vendor/')) return servePublic(res, p, 'public, max-age=31536000, immutable');
    if (p.startsWith('/js/') || p.startsWith('/assets/')) return servePublic(res, p, 'no-cache');

    // 学生 API
    if (p === '/api/quiz' && method === 'GET') return sendJson(res, 200, currentQuizForStudent());

    if (p === '/api/submit' && method === 'POST') return handleSubmit(req, res);

    // 教师 API
    if (p === '/api/admin/login' && method === 'POST') {
      const ip = req.socket.remoteAddress || 'unknown';
      const rec = loginAttempts.get(ip) || { count: 0, resetAt: Date.now() + 10 * 60 * 1000 };
      if (Date.now() > rec.resetAt) {
        rec.count = 0;
        rec.resetAt = Date.now() + 10 * 60 * 1000;
      }
      if (rec.count >= 10) {
        return sendJson(res, 429, { error: '尝试次数过多，请 10 分钟后再试' });
      }
      const body = await readJsonBody(req);
      if (!passwordOk(body.password || '')) {
        rec.count++;
        loginAttempts.set(ip, rec);
        return sendJson(res, 401, { error: '密码错误' });
      }
      loginAttempts.delete(ip);
      createSession(res, req);
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/admin/logout' && method === 'POST') {
      const token = parseCookies(req).qz_admin;
      if (token) sessions.delete(token);
      res.setHeader('Set-Cookie', 'qz_admin=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/admin/session' && method === 'GET') {
      return sendJson(res, 200, { ok: adminOk(req) });
    }

    if (p.startsWith('/api/admin/')) {
      if (!requireAdmin(req, res)) return;

      if (p === '/api/admin/data' && method === 'GET') return handleAdminData(req, res);
      if (p === '/api/admin/quiz' && method === 'POST') return handleSaveQuiz(req, res);

      if (p === '/api/admin/reset' && method === 'POST') {
        const body = await readJsonBody(req);
        if (body.confirm !== 'RESET') return sendJson(res, 400, { error: '确认参数不正确' });
        state.submissions = [];
        persistSubmissions();
        for (const f of fs.readdirSync(UPLOAD_DIR)) {
          try {
            fs.unlinkSync(path.join(UPLOAD_DIR, f));
          } catch (e) {}
        }
        return sendJson(res, 200, { ok: true });
      }

      if (p === '/api/admin/submission' && method === 'DELETE') {
        const id = url.searchParams.get('id');
        const target = state.submissions.find((s) => s.id === id);
        if (!target) return sendJson(res, 404, { error: '记录不存在' });
        state.submissions = state.submissions.filter((s) => s.id !== id);
        persistSubmissions();
        (Object.values(target.answers || {})).forEach((a) => {
          (a.images || []).forEach((img) => {
            try {
              fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(img)));
            } catch (e) {}
          });
        });
        return sendJson(res, 200, { ok: true });
      }

      if (p === '/api/admin/submission' && method === 'PATCH') {
        const body = await readJsonBody(req);
        const sub = state.submissions.find((s) => s.id === body.id);
        if (!sub) return sendJson(res, 404, { error: '记录不存在' });
        const qid = String(body.qid || '');
        const q = state.quiz.questions.find((x) => x.id === qid);
        if (!q) return sendJson(res, 400, { error: '题目不存在' });
        const score = Number(body.score);
        if (!Number.isFinite(score) || score < 0 || score > q.points) {
          return sendJson(res, 400, { error: `分数需在 0 ~ ${q.points} 之间` });
        }
        if (!sub.overrides) sub.overrides = {};
        sub.overrides[qid] = round1(score);
        sub.score = effectiveScore(sub);
        persistSubmissions();
        return sendJson(res, 200, { ok: true, score: sub.score });
      }

      if (p === '/api/admin/export.csv' && method === 'GET') {
        return handleExport(req, res, req.headers.host || `localhost:${PORT}`);
      }

      return sendJson(res, 404, { error: '接口不存在' });
    }

    if (p === '/healthz') return sendText(res, 200, 'ok');
    return sendText(res, 404, 'Not Found');
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    if (status >= 500) console.error('[error]', err);
    if (!res.headersSent) sendJson(res, status, { error: (err && err.message) || '服务器错误' });
    else res.end();
  }
});

function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  Object.keys(nets).forEach((name) => {
    (nets[name] || []).forEach((net) => {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    });
  });
  return out;
}

loadState();
server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  随堂测试系统已启动');
  console.log('  学生答题：http://localhost:' + PORT + '/');
  lanAddresses().forEach((ip) => console.log('           http://' + ip + ':' + PORT + '/'));
  console.log('  教师后台：http://localhost:' + PORT + '/admin');
  if (!process.env.ADMIN_PASSWORD) {
    console.log('  默认管理密码：teacher2026 （建议用环境变量 ADMIN_PASSWORD 修改）');
  }
  console.log('');
});
