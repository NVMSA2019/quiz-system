'use strict';

/**
 * 题库 Markdown 解析 + 自动判分
 * 题库语法见 README。所有解析结果以 JSON 形式持久化。
 */

const TYPE_ALIASES = {
  '判断': 'judge',
  '判断题': 'judge',
  '填空': 'fill',
  '填空题': 'fill',
  '简答': 'short',
  '简答题': 'short',
  '问答': 'short',
  '问答题': 'short',
  '计算': 'calc',
  '计算题': 'calc'
};

const TYPE_NAMES = {
  judge: '判断题',
  fill: '填空题',
  short: '简答题',
  calc: '计算题'
};

const META_RE = /^(参考答案|答案|解析|评分说明|容差)\s*[：:]\s*([\s\S]*)$/;

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

/** 全角转半角、去空白、统一符号，用于答案比对 */
function norm(s) {
  let str = String(s == null ? '' : s).trim();
  str = str.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
  str = str.replace(/\u3000/g, ' ');
  str = str.replace(/[，、]/g, ',').replace(/。/g, '.').replace(/[（]/g, '(').replace(/[）]/g, ')');
  str = str.replace(/\$/g, '').replace(/\\left|\\right/g, '').replace(/[{}]/g, '');
  str = str.replace(/\s+/g, '');
  return str.toLowerCase();
}

/** 提取"整体是一个数值"的字符串（允许带单位），否则返回 null */
function strictNumber(s) {
  const str = String(s == null ? '' : s).replace(/\$/g, '').replace(/\s+/g, '').replace(/,/g, '');
  const m = /^[≈约~]?([-+]?\d+(?:\.\d+)?)(?:[a-zA-Z%°℃/·μΩ\u4e00-\u9fff]*)$/.exec(str);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** 从一段文字里提取所有数字（用于计算题） */
function extractNumbers(s) {
  const str = String(s == null ? '' : s).replace(/\$/g, '').replace(/,/g, '');
  const out = [];
  const re = /[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g;
  let m;
  while ((m = re.exec(str))) {
    const n = parseFloat(m[0]);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

function normalizeJudge(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  if (['对', '正确', '√', '✓', '是', 't', 'true', 'y', 'yes', '1'].includes(s)) return true;
  if (['错', '错误', '×', '✗', 'x', '否', 'f', 'false', 'n', 'no', '0'].includes(s)) return false;
  return null;
}

/** 按分号拆成组，组内按 | 拆成备选答案 */
function splitGroups(raw) {
  return String(raw || '')
    .split(/[;；]/)
    .map((g) => g.split('|').map((x) => x.trim()).filter(Boolean))
    .filter((g) => g.length > 0);
}

function parseNumericSpec(raw) {
  const n = strictNumber(raw);
  return n === null ? null : n;
}

function parseAnswerSpec(type, raw, tolerance) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  if (type === 'judge') {
    const j = normalizeJudge(text);
    return j === null ? null : { judge: j };
  }
  if (type === 'fill') {
    return { blanks: splitGroups(text) };
  }
  if (type === 'short') {
    return { keywords: splitGroups(text) };
  }
  if (type === 'calc') {
    const num = parseNumericSpec(text);
    if (num !== null) return { numeric: num, tolerance };
    return { keywords: splitGroups(text) };
  }
  return null;
}

function countBlanks(body) {
  const m = String(body || '').match(/(?:_{3,}|＿{3,})/g);
  return m ? m.length : 0;
}

function parseQuestionHeader(text, index) {
  const parts = String(text)
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  let type = '';
  let typePart = '';
  for (const p of parts) {
    const key = p.replace(/\s/g, '');
    if (TYPE_ALIASES[key]) {
      type = TYPE_ALIASES[key];
      typePart = p;
      break;
    }
  }
  let points = null;
  let pointPart = '';
  for (const p of parts) {
    if (/^\d+(?:\.\d+)?\s*分?$/.test(p)) {
      points = parseFloat(p);
      pointPart = p;
      break;
    }
  }
  let label = '';
  for (const p of parts) {
    if (p !== typePart && p !== pointPart) {
      label = p;
      break;
    }
  }
  if (!label) label = '第' + (index + 1) + '题';
  if (!type) type = 'short';
  if (points === null || !Number.isFinite(points) || points <= 0) points = 5;
  return { label, type, points };
}

/**
 * 解析整份题库
 * @returns {{title:string, description:string, questions:Array, totalPoints:number, warnings:string[]}}
 */
function parseQuiz(markdown) {
  const src = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const headerLines = [];
  const sections = [];
  let current = null;
  let inFence = false;

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      if (current) current.lines.push(line);
      else headerLines.push(line);
      continue;
    }
    if (!inFence && /^##\s+/.test(line)) {
      if (current) sections.push(current);
      current = { title: line.replace(/^##\s+/, '').trim(), lines: [] };
      continue;
    }
    if (current) current.lines.push(line);
    else headerLines.push(line);
  }
  if (current) sections.push(current);

  let title = '';
  const descLines = [];
  for (const line of headerLines) {
    const h = /^#\s+(.*)$/.exec(line);
    if (h && !title) {
      title = h[1].trim();
      continue;
    }
    descLines.push(line.replace(/^>\s?/, ''));
  }
  const description = descLines.join('\n').trim();
  if (!title) title = '随堂测试';

  const warnings = [];
  const questions = [];
  const usedIds = new Set();

  sections.forEach((sec, index) => {
    const head = parseQuestionHeader(sec.title, index);
    let bodyLines = [];
    let answerRaw = '';
    let analysis = '';
    let tolerance = null;
    let fence = false;

    for (const line of sec.lines) {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      if (!fence) {
        const m = META_RE.exec(line.trim());
        if (m) {
          const key = m[1];
          const val = m[2].trim();
          if (key === '答案' || key === '参考答案') {
            if (answerRaw) answerRaw += ' ' + val;
            else answerRaw = val;
          } else if (key === '解析' || key === '评分说明') {
            analysis = analysis ? analysis + '\n' + val : val;
          } else if (key === '容差') {
            const t = parseFloat(val);
            if (Number.isFinite(t) && t >= 0) tolerance = t;
          }
          continue;
        }
      }
      bodyLines.push(line);
    }

    let body = bodyLines.join('\n').replace(/^\s*\n+/, '').replace(/\n+\s*$/, '');
    if (!body) body = '（题目内容为空）';

    const num = index + 1;
    const qid = 'q' + num;
    if (usedIds.has(qid)) usedIds.add(qid);
    usedIds.add(qid);

    let tol = tolerance;
    if (tol === null) tol = 0.01;

    const answer = parseAnswerSpec(head.type, answerRaw, tol);
    if (!answerRaw) {
      warnings.push(`第 ${num} 题（${head.label}）没有写“答案：”，无法自动判分`);
    } else if (!answer) {
      warnings.push(`第 ${num} 题（${head.label}）的答案无法识别，请检查格式`);
    }
    if (head.type === 'fill' && answer && answer.blanks) {
      const c = countBlanks(body);
      if (c > 0 && c !== answer.blanks.length) {
        warnings.push(
          `第 ${num} 题横线数量（${c}）与答案数量（${answer.blanks.length}）不一致，已按答案数量显示输入框`
        );
      }
    }

    questions.push({
      id: qid,
      label: head.label,
      type: head.type,
      typeName: TYPE_NAMES[head.type],
      points: head.points,
      body,
      blanks: head.type === 'fill' ? Math.max(countBlanks(body), answer && answer.blanks ? answer.blanks.length : 1) : 0,
      answerRaw,
      answer,
      analysis,
      tolerance: tol
    });
  });

  if (!questions.length) warnings.push('没有识别到任何题目，请用“## 题目标题”开始每道题');

  const totalPoints = round1(questions.reduce((s, q) => s + q.points, 0));
  return { title, description, questions, totalPoints, warnings };
}

function matchAny(input, alternatives, tolerance) {
  const s = norm(input);
  if (!s) return false;
  for (const alt of alternatives || []) {
    if (norm(alt) === s) return true;
    const a = strictNumber(alt);
    const b = strictNumber(input);
    if (a !== null && b !== null) {
      const tol = Number.isFinite(tolerance) ? tolerance : 0.01;
      if (Math.abs(a - b) <= tol + 1e-9) return true;
    }
  }
  return false;
}

function statusOf(score, max) {
  if (score >= max - 1e-9) return 'correct';
  if (score > 0) return 'partial';
  return 'wrong';
}

function gradeQuestion(q, given) {
  const max = q.points;
  const ans = given || {};
  const value = ans.value;
  const images = Array.isArray(ans.images) ? ans.images.filter(Boolean) : [];
  let score = 0;
  let pending = false;

  if (q.type === 'judge') {
    const v = normalizeJudge(value);
    if (q.answer && typeof q.answer.judge === 'boolean' && v !== null) {
      score = v === q.answer.judge ? max : 0;
    }
  } else if (q.type === 'fill') {
    const blanks = q.answer && Array.isArray(q.answer.blanks) ? q.answer.blanks : [];
    const vals = Array.isArray(value) ? value : value ? [String(value)] : [];
    if (blanks.length) {
      let hit = 0;
      blanks.forEach((alts, i) => {
        if (matchAny(vals[i], alts, q.tolerance)) hit++;
      });
      score = (max * hit) / blanks.length;
    }
  } else {
    const text = String(value == null ? '' : value);
    const hasText = norm(text).length > 0;
    if (q.type === 'calc' && q.answer && typeof q.answer.numeric === 'number') {
      const nums = extractNumbers(text);
      const tol = Number.isFinite(q.answer.tolerance) ? q.answer.tolerance : q.tolerance;
      const hit = nums.some((n) => Math.abs(n - q.answer.numeric) <= tol + 1e-9);
      if (hasText) score = hit ? max : 0;
    } else if (q.answer && Array.isArray(q.answer.keywords) && q.answer.keywords.length) {
      if (hasText) {
        const s = norm(text);
        let hit = 0;
        q.answer.keywords.forEach((alts) => {
          if (alts.some((a) => s.includes(norm(a)))) hit++;
        });
        score = (max * hit) / q.answer.keywords.length;
      }
    }
    if (!hasText && images.length && q.answer) pending = true;
  }

  score = round1(Math.min(max, Math.max(0, score)));
  return { id: q.id, score, max, status: pending ? 'pending' : statusOf(score, max) };
}

function gradeQuiz(quiz, answers) {
  const map = answers && typeof answers === 'object' ? answers : {};
  const details = [];
  let score = 0;
  quiz.questions.forEach((q) => {
    const item = gradeQuestion(q, map[q.id]);
    details.push(item);
    score += item.score;
  });
  return { score: round1(score), details };
}

/** 去掉答案，供学生端使用 */
function publicQuiz(quiz) {
  return {
    title: quiz.title,
    description: quiz.description,
    totalPoints: quiz.totalPoints,
    questions: quiz.questions.map((q) => ({
      id: q.id,
      label: q.label,
      type: q.type,
      typeName: q.typeName,
      points: q.points,
      body: q.body,
      blanks: q.blanks
    }))
  };
}

function answerDisplay(q) {
  if (!q) return '';
  if (q.type === 'judge') {
    if (!q.answer || typeof q.answer.judge !== 'boolean') return q.answerRaw || '';
    return q.answer.judge ? '正确' : '错误';
  }
  if (q.type === 'fill') {
    const bl = q.answer && q.answer.blanks ? q.answer.blanks : [];
    return bl.map((alts, i) => `空${i + 1}：${alts.join(' 或 ')}`).join('\n');
  }
  if (q.type === 'calc' && q.answer && typeof q.answer.numeric === 'number') {
    const tol = Number.isFinite(q.answer.tolerance) ? q.answer.tolerance : q.tolerance;
    return `${q.answer.numeric}（允许误差 ±${tol}）`;
  }
  return q.answerRaw || '';
}

module.exports = {
  parseQuiz,
  gradeQuiz,
  gradeQuestion,
  publicQuiz,
  answerDisplay,
  normalizeJudge,
  norm,
  round1,
  TYPE_NAMES
};
