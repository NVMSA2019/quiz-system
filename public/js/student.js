/* 学生答题端 */
(function () {
  'use strict';

  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const DRAFT_PREFIX = 'qz_draft_';
  const RESULT_PREFIX = 'qz_result_';

  const S = {
    quiz: null,
    answers: {},
    deviceId: '',
    name: '',
    startedAt: 0,
    remainingMs: 0,
    timerId: null,
    submitting: false,
    submitted: false,
    draftTimer: null
  };

  function toast(msg, type) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show ' + (type || '');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(function () {
      toastEl.className = 'toast ' + (type || '');
    }, 2600);
  }

  async function api(url, opt) {
    const options = Object.assign({ headers: { 'Content-Type': 'application/json' } }, opt || {});
    if (options.body && typeof options.body !== 'string') options.body = JSON.stringify(options.body);
    const res = await fetch(url, options);
    let data = {};
    try {
      data = await res.json();
    } catch (e) {}
    if (!res.ok) {
      const err = new Error(data.error || '网络请求失败（' + res.status + '）');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function deviceId() {
    let id = '';
    try {
      id = localStorage.getItem('qz_device') || '';
    } catch (e) {}
    if (!id) {
      id = 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      try {
        localStorage.setItem('qz_device', id);
      } catch (e) {}
    }
    return id;
  }

  function store(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }

  function load(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch (e) {
      return null;
    }
  }

  function remove(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  }

  function fmtClock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function fmtDuration(sec) {
    const s = Math.max(0, Number(sec) || 0);
    if (s < 60) return s + ' 秒';
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m + ' 分' + (r ? ' ' + r + ' 秒' : '');
  }

  function fmtTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = function (n) {
      return String(n).padStart(2, '0');
    };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* ---------------------------- 初始化 ---------------------------- */

  async function init() {
    S.deviceId = deviceId();
    let quiz;
    try {
      quiz = await api('/api/quiz');
    } catch (e) {
      app.innerHTML =
        '<div class="center-page"><div class="entry-card" style="text-align:center">' +
        '<h2>暂时无法加载</h2><p class="sub">' +
        esc(e.message) +
        '</p><button class="btn btn-primary" onclick="location.reload()">重新加载</button></div></div>';
      return;
    }

    S.quiz = quiz;

    if (quiz.status === 'draft') {
      renderNotice('测试尚未开放', '老师还没有发布这份测试，请稍后再打开本页面。');
      return;
    }
    if (quiz.status === 'closed') {
      renderNotice('测试已结束', '本场测试的提交入口已关闭，如有疑问请联系老师。');
      return;
    }
    if (!quiz.questions || !quiz.questions.length) {
      renderNotice('暂无题目', '老师还没有配置题目，请稍后再试。');
      return;
    }

    const cached = load(RESULT_PREFIX + quiz.quizId);
    if (cached && cached.ok) {
      S.submitted = true;
      if (cached.showResult) renderResult(cached, true);
      else renderNotice('你已提交过本场测试', '提交时间：' + fmtTime(cached.time || Date.now()) + '。如需重新作答，请联系老师。');
      return;
    }

    renderEntry();
  }

  function renderNotice(title, text) {
    app.innerHTML =
      '<div class="center-page"><div class="entry-card" style="text-align:center">' +
      '<div class="logo" style="margin:0 auto 18px">!</div>' +
      '<h2>' +
      esc(title) +
      '</h2><p class="sub" style="margin-bottom:0">' +
      esc(text) +
      '</p></div></div>';
  }

  /* ---------------------------- 进入页 ---------------------------- */

  function renderEntry() {
    const q = S.quiz;
    const name = (function () {
      try {
        return localStorage.getItem('qz_name') || '';
      } catch (e) {
        return '';
      }
    })();
    const meta = [];
    meta.push('<span class="meta-chip">共 ' + q.questions.length + ' 题</span>');
    meta.push('<span class="meta-chip">满分 ' + q.totalPoints + ' 分</span>');
    if (q.durationMin) meta.push('<span class="meta-chip">限时 ' + q.durationMin + ' 分钟</span>');
    meta.push('<span class="meta-chip">自动判分</span>');

    const typeCount = {};
    q.questions.forEach(function (x) {
      typeCount[x.typeName] = (typeCount[x.typeName] || 0) + 1;
    });
    const typeText = Object.keys(typeCount)
      .map(function (k) {
        return k + ' ' + typeCount[k];
      })
      .join(' · ');

    app.innerHTML =
      '<div class="center-page"><div class="entry-card">' +
      '<div class="logo">Q</div>' +
      '<h2>' +
      esc(q.title) +
      '</h2>' +
      '<div class="sub">' +
      esc(typeText || '') +
      '</div>' +
      (q.description ? '<div class="md entry-meta">' + window.QZ_MD.render(q.description) + '</div>' : '') +
      '<div class="entry-meta">' +
      meta.join(' ') +
      '</div>' +
      '<div class="field" style="margin-bottom:16px">' +
      '<label for="nameInput">你的姓名 / 昵称（可留空匿名提交）</label>' +
      '<input id="nameInput" class="input" maxlength="24" placeholder="例如：张三" value="' +
      esc(name) +
      '" autocomplete="off">' +
      '</div>' +
      '<button class="btn btn-primary btn-lg" id="startBtn" style="width:100%">开始答题</button>' +
      '<div class="sub" style="margin:12px 0 0;font-size:12.5px;text-align:center">答题过程中答案会自动暂存，请勿关闭 Wi-Fi</div>' +
      '</div></div>';

    const input = document.getElementById('nameInput');
    const start = function () {
      S.name = input.value.trim();
      try {
        localStorage.setItem('qz_name', S.name);
      } catch (e) {}
      beginQuiz();
    };
    document.getElementById('startBtn').addEventListener('click', start);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') start();
    });
    setTimeout(function () {
      input.focus();
    }, 250);
  }

  function beginQuiz() {
    const draftKey = DRAFT_PREFIX + S.quiz.quizId;
    const draft = load(draftKey);
    const questions = S.quiz.questions;

    questions.forEach(function (q) {
      S.answers[q.id] = {
        value: q.type === 'fill' ? new Array(q.blanks || 1).fill('') : '',
        images: []
      };
    });

    if (draft && draft.answers && draft.startedAt) {
      S.startedAt = draft.startedAt;
      questions.forEach(function (q) {
        const d = draft.answers[q.id];
        if (!d) return;
        if (q.type === 'fill') {
          const arr = new Array(q.blanks || 1).fill('');
          (Array.isArray(d.value) ? d.value : []).forEach(function (v, i) {
            if (i < arr.length) arr[i] = v;
          });
          S.answers[q.id].value = arr;
        } else if (typeof d.value === 'string') {
          S.answers[q.id].value = d.value;
        }
      });
      toast('已恢复上次未提交的答案');
    } else {
      S.startedAt = Date.now();
      saveDraft();
    }

    renderQuiz();
    startTimer();
  }

  function saveDraft() {
    clearTimeout(S.draftTimer);
    S.draftTimer = setTimeout(function () {
      const plain = {};
      Object.keys(S.answers).forEach(function (id) {
        const a = S.answers[id];
        if (a && typeof a.value !== 'undefined') plain[id] = { value: a.value };
      });
      store(DRAFT_PREFIX + S.quiz.quizId, { answers: plain, startedAt: S.startedAt, name: S.name });
    }, 350);
  }

  /* ---------------------------- 答题页 ---------------------------- */

  function renderQuiz() {
    const q = S.quiz;
    app.innerHTML =
      '<header class="stu-top"><div class="stu-top-inner">' +
      '<div class="stu-brand"><span class="dot"></span>随堂测试</div>' +
      '<div class="spacer"></div>' +
      '<div id="timer" class="timer hidden">--:--</div>' +
      '</div></header>' +
      '<div class="stu-wrap"><section class="hero">' +
      '<h1>' +
      esc(q.title) +
      '</h1>' +
      (q.description ? '<div class="desc md">' + window.QZ_MD.render(q.description) + '</div>' : '') +
      '<div class="hero-meta">' +
      '<span class="meta-chip">' +
      esc(S.name || '匿名同学') +
      '</span>' +
      '<span class="meta-chip">共 ' + q.questions.length + ' 题 / ' + q.totalPoints + ' 分</span>' +
      (q.durationMin ? '<span class="meta-chip">限时 ' + q.durationMin + ' 分钟</span>' : '') +
      '</div></section></div>' +
      '<div class="progress-strip"><div class="progress-info"><span>答题进度</span><span id="progressText">0 / ' +
      q.questions.length +
      '</span></div><div class="progress-track"><div class="progress-bar" id="progressBar"></div></div></div>' +
      '<div class="stu-wrap"><div class="q-list" id="qList"></div></div>' +
      '<div class="submit-bar"><div class="submit-inner">' +
      '<div class="submit-status" id="submitStatus"></div>' +
      '<button class="btn btn-primary btn-lg" id="submitBtn">提交答卷</button>' +
      '</div></div>';

    const list = document.getElementById('qList');
    list.innerHTML = q.questions.map(buildQuestionCard).join('');

    q.questions.forEach(function (qq) {
      bindQuestion(qq);
    });

    document.getElementById('submitBtn').addEventListener('click', function () {
      doSubmit(false);
    });

    updateProgress();
    window.addEventListener('beforeunload', onUnload);
  }

  function buildQuestionCard(q) {
    const head =
      '<div class="q-head"><span class="q-no">' +
      esc(q.label) +
      '</span><span class="q-type">' +
      esc(q.typeName) +
      '</span><span class="q-points">' +
      q.points +
      ' 分</span></div>';

    let answer = '';
    if (q.type === 'judge') {
      answer =
        '<div class="judge-row">' +
        '<button type="button" class="judge-btn" data-judge="true"><span class="mark">√</span>正确</button>' +
        '<button type="button" class="judge-btn" data-judge="false"><span class="mark">×</span>错误</button>' +
        '</div>';
    } else if (q.type === 'fill') {
      answer = '<div class="answer-inputs" id="fill-' + q.id + '"></div>';
    } else {
      const tip =
        q.type === 'calc'
          ? '自动判分以数值为准，可直接填结果（如 0.53），也可补充文字步骤；支持拍照上传解题过程。'
          : '自动判分依据参考答案关键词，请尽量写全要点；支持拍照上传手写答案。';
      answer =
        '<div class="answer-area">' +
        '<textarea class="answer-textarea" data-text="1" placeholder="在这里输入你的答案…" maxlength="8000"></textarea>' +
        '<div class="answer-tip">' +
        tip +
        '</div>' +
        '<div class="upload-row">' +
        '<button type="button" class="upload-btn" data-camera="1">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8.5A2.5 2.5 0 015.5 6h1.6l1-1.6h7.8l1 1.6h1.6A2.5 2.5 0 0121 8.5v9A2.5 2.5 0 0118.5 20h-13A2.5 2.5 0 013 17.5v-9z"/><circle cx="12" cy="13" r="4"/></svg>' +
        '拍照</button>' +
        '<button type="button" class="upload-btn" data-gallery="1">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-9 9"/></svg>' +
        '相册</button>' +
        '<span class="answer-tip">最多 4 张</span>' +
        '</div>' +
        '<div class="thumbs" data-thumbs="1"></div>' +
        '</div>';
    }

    return (
      '<article class="q-card" id="card-' +
      q.id +
      '">' +
      head +
      '<div class="q-body md" data-body="1">' +
      window.QZ_MD.render(q.body) +
      '</div>' +
      '<div class="q-answer">' +
      answer +
      '</div></article>'
    );
  }

  function bindQuestion(q) {
    const card = document.getElementById('card-' + q.id);
    if (!card) return;
    const existing = S.answers[q.id] || {};

    if (q.type === 'judge') {
      card.querySelectorAll('[data-judge]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const val = btn.getAttribute('data-judge');
          S.answers[q.id].value = val;
          card.querySelectorAll('[data-judge]').forEach(function (b) {
            b.classList.toggle(b.getAttribute('data-judge') === 'true' ? 'sel-true' : 'sel-false', b === btn);
            b.classList.remove(b.getAttribute('data-judge') === 'true' ? 'sel-false' : 'sel-true');
          });
          afterChange(q, card);
        });
      });
      // 恢复之前的选中状态
      if (existing.value === 'true' || existing.value === 'false') {
        const sel = card.querySelector('[data-judge="' + existing.value + '"]');
        if (sel) sel.click();
      }
    }

    if (q.type === 'fill') {
      const holder = card.querySelector('#fill-' + q.id);
      const slots = card.querySelectorAll('.blank-slot');
      const inputs = [];
      for (let i = 0; i < (q.blanks || 1); i++) {
        const input = document.createElement('input');
        input.className = 'blank-input';
        input.type = 'text';
        input.maxLength = 300;
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('aria-label', q.label + ' 第 ' + (i + 1) + ' 空');
        // 恢复之前的值
        if (Array.isArray(existing.value) && existing.value[i] != null) {
          input.value = existing.value[i];
        }
        input.addEventListener('input', function () {
          S.answers[q.id].value[i] = input.value;
          afterChange(q, card);
        });
        if (slots[i]) {
          slots[i].appendChild(input);
        } else {
          const row = document.createElement('div');
          row.className = 'answer-input-row';
          const idx = document.createElement('span');
          idx.className = 'idx';
          idx.textContent = '空 ' + (i + 1);
          row.appendChild(idx);
          row.appendChild(input);
          holder.appendChild(row);
        }
        inputs.push(input);
      }
      card._fillInputs = inputs;
    }

    if (q.type === 'short' || q.type === 'calc') {
      const ta = card.querySelector('[data-text]');
      const thumbs = card.querySelector('[data-thumbs]');
      const camera = card.querySelector('[data-camera]');
      const gallery = card.querySelector('[data-gallery]');

      // 恢复之前的文本值
      if (typeof existing.value === 'string') {
        ta.value = existing.value;
        autoGrow(ta);
      }

      ta.addEventListener('input', function () {
        S.answers[q.id].value = ta.value;
        autoGrow(ta);
        afterChange(q, card);
      });

      const pick = function (useCamera) {
        if (S.answers[q.id].images.length >= 4) {
          toast('每题最多上传 4 张照片', 'err');
          return;
        }
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        if (useCamera) input.setAttribute('capture', 'environment');
        input.style.display = 'none';
        document.body.appendChild(input);
        input.addEventListener('change', function () {
          const files = Array.from(input.files || []);
          document.body.removeChild(input);
          addImages(q, card, files);
        });
        input.click();
      };

      camera.addEventListener('click', function () {
        pick(true);
      });
      gallery.addEventListener('click', function () {
        pick(false);
      });

      renderThumbs(q, card);

      ta.addEventListener('focus', function () {
        setTimeout(function () {
          card.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }, 250);
      });
    }
  }

  function autoGrow(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(360, ta.scrollHeight + 2) + 'px';
  }

  function renderThumbs(q, card) {
    const box = card.querySelector('[data-thumbs]');
    if (!box) return;
    const imgs = S.answers[q.id].images || [];
    box.innerHTML = imgs
      .map(function (src, i) {
        return (
          '<div class="thumb"><img src="' +
          src +
          '" alt="答案照片' +
          (i + 1) +
          '"><button type="button" class="rm" data-rm="' +
          i +
          '">×</button></div>'
        );
      })
      .join('');
    box.querySelectorAll('[data-rm]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const i = Number(btn.getAttribute('data-rm'));
        S.answers[q.id].images.splice(i, 1);
        renderThumbs(q, card);
        afterChange(q, card);
      });
    });
  }

  async function addImages(q, card, files) {
    const cur = S.answers[q.id].images;
    for (const file of files) {
      if (cur.length >= 4) {
        toast('每题最多上传 4 张照片', 'err');
        break;
      }
      if (!/^image\//.test(file.type)) {
        toast('请选择图片文件', 'err');
        continue;
      }
      const placeholder = document.createElement('div');
      placeholder.className = 'thumb thumb-uploading';
      placeholder.textContent = '处理中…';
      const box = card.querySelector('[data-thumbs]');
      if (box) box.appendChild(placeholder);
      try {
        const dataUrl = await compressImage(file);
        cur.push(dataUrl);
        renderThumbs(q, card);
        afterChange(q, card);
      } catch (e) {
        toast('图片读取失败，请换一张或使用 JPG/PNG 格式', 'err');
        placeholder.remove();
      }
    }
  }

  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\//.test(file.type)) {
        reject(new Error('not image'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = function () {
        reject(new Error('read error'));
      };
      reader.onload = function () {
        const img = new Image();
        img.onerror = function () {
          reject(new Error('decode error'));
        };
        img.onload = function () {
          const max = 1600;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) {
            reject(new Error('empty image'));
            return;
          }
          const scale = Math.min(1, max / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          try {
            resolve(canvas.toDataURL('image/jpeg', 0.72));
          } catch (e) {
            reject(e);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function isAnswered(q) {
    const a = S.answers[q.id];
    if (!a) return false;
    if (q.type === 'judge') return a.value === 'true' || a.value === 'false';
    if (q.type === 'fill') return Array.isArray(a.value) && a.value.some(function (v) {
      return String(v || '').trim();
    });
    return String(a.value || '').trim().length > 0 || (a.images && a.images.length > 0);
  }

  function afterChange(q, card) {
    card.classList.toggle('answered', isAnswered(q));
    updateProgress();
    saveDraft();
  }

  function updateProgress() {
    const total = S.quiz.questions.length;
    const done = S.quiz.questions.filter(isAnswered).length;
    const bar = document.getElementById('progressBar');
    const text = document.getElementById('progressText');
    const status = document.getElementById('submitStatus');
    if (bar) bar.style.width = (total ? (done / total) * 100 : 0) + '%';
    if (text) text.textContent = done + ' / ' + total;
    if (status) status.innerHTML = '已答 <b>' + done + '</b> / ' + total + ' 题';
  }

  /* ---------------------------- 计时 ---------------------------- */

  function startTimer() {
    if (!S.quiz.durationMin) return;
    const el = document.getElementById('timer');
    if (!el) return;
    el.classList.remove('hidden');
    const tick = function () {
      const end = S.startedAt + S.quiz.durationMin * 60000;
      S.remainingMs = end - Date.now();
      el.textContent = fmtClock(S.remainingMs);
      el.classList.toggle('warn', S.remainingMs <= 5 * 60000 && S.remainingMs > 60000);
      el.classList.toggle('danger', S.remainingMs <= 60000);
      if (S.remainingMs <= 0) {
        clearInterval(S.timerId);
        S.timerId = null;
        toast('答题时间到，正在自动提交…', 'err');
        doSubmit(true);
      }
    };
    tick();
    clearInterval(S.timerId);
    S.timerId = setInterval(tick, 1000);
  }

  function stopTimer() {
    if (S.timerId) {
      clearInterval(S.timerId);
      S.timerId = null;
    }
  }

  function onUnload(e) {
    if (S.submitted) return;
    e.preventDefault();
    e.returnValue = '答卷尚未提交，确定离开吗？';
    return e.returnValue;
  }

  /* ---------------------------- 提交 ---------------------------- */

  async function doSubmit(auto) {
    if (S.submitting || S.submitted) return;
    const total = S.quiz.questions.length;
    const done = S.quiz.questions.filter(isAnswered).length;
    if (!auto && done < total) {
      if (!confirm('还有 ' + (total - done) + ' 题未作答，确定提交吗？')) return;
    }
    S.submitting = true;
    const btn = document.getElementById('submitBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '提交中…';
    }
    try {
      const res = await api('/api/submit', {
        method: 'POST',
        body: {
          name: S.name,
          deviceId: S.deviceId,
          answers: S.answers,
          startedAt: S.startedAt,
          autoSubmitted: !!auto
        }
      });
      S.submitted = true;
      stopTimer();
      remove(DRAFT_PREFIX + S.quiz.quizId);
      window.removeEventListener('beforeunload', onUnload);
      res.time = Date.now();
      store(RESULT_PREFIX + S.quiz.quizId, res);
      if (res.showResult) renderResult(res, false);
      else renderNotice('提交成功', '答卷已提交给老师，本场测试不展示即时成绩。');
    } catch (e) {
      S.submitting = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '提交答卷';
      }
      toast(e.message, 'err');
    }
  }

  /* ---------------------------- 结果 ---------------------------- */

  function answerText(q, a) {
    if (!a) return '（未作答）';
    if (q.type === 'judge') {
      if (a.value === 'true') return '正确';
      if (a.value === 'false') return '错误';
      return '（未作答）';
    }
    if (q.type === 'fill') {
      const arr = Array.isArray(a.value) ? a.value : [];
      if (!arr.some(function (v) {
        return String(v || '').trim();
      })) return '（未作答）';
      return arr
        .map(function (v, i) {
          return '空' + (i + 1) + '：' + (String(v || '').trim() || '（空）');
        })
        .join('\n');
    }
    const t = String(a.value || '').trim();
    return t || (a.images && a.images.length ? '（仅上传了照片）' : '（未作答）');
  }

  function renderResult(res, restored) {
    const quiz = S.quiz;
    const pct = res.total ? Math.round((res.score / res.total) * 100) : 0;
    const detailMap = {};
    (res.details || []).forEach(function (d) {
      detailMap[d.id] = d;
    });

    const items = quiz.questions
      .map(function (q) {
        const d = detailMap[q.id];
        const review = res.review && res.review[q.id] ? res.review[q.id] : null;
        const ans = (res.answers && res.answers[q.id]) || S.answers[q.id];
        let pill = '<span class="pill pill-gray">未作答</span>';
        if (d) {
          if (d.status === 'correct') pill = '<span class="pill pill-ok">正确</span>';
          else if (d.status === 'partial') pill = '<span class="pill pill-warn">部分得分</span>';
          else if (d.status === 'pending') pill = '<span class="pill pill-warn">待老师评阅</span>';
          else pill = '<span class="pill pill-bad">未得分</span>';
        }
        return (
          '<div class="review-item">' +
          '<div class="review-head"><span class="q-no" style="min-width:30px;height:22px;font-size:12px">' +
          esc(q.label) +
          '</span><span class="q-type">' +
          esc(q.typeName) +
          '</span>' +
          pill +
          '<span style="margin-left:auto;font-weight:700">' +
          (d ? d.score : 0) +
          ' / ' +
          q.points +
          '</span></div>' +
          '<div class="review-label">你的答案：<b>' +
          esc(answerText(q, ans)) +
          '</b></div>' +
          (ans && ans.images && ans.images.length
            ? '<div class="detail-imgs">' +
              ans.images
                .map(function (src) {
                  return '<img src="' + src + '" alt="答案照片">';
                })
                .join('') +
              '</div>'
            : '') +
          (review && review.answer
            ? '<div class="review-analysis"><b>参考答案：</b>' + esc(review.answer).replace(/\n/g, '<br>') + '</div>'
            : '') +
          (review && review.analysis
            ? '<div class="review-analysis"><b>解析：</b>' + window.QZ_MD.render(review.analysis) + '</div>'
            : '') +
          '</div>'
        );
      })
      .join('');

    app.innerHTML =
      '<div class="center-page" style="align-items:flex-start;padding-top:34px"><div class="result-card">' +
      '<div style="text-align:center;margin-bottom:18px">' +
      '<div class="pill pill-ok" style="margin-bottom:10px">' +
      (restored ? '已提交' : '提交成功') +
      '</div>' +
      '<h2 style="margin:0 0 4px">' +
      esc(quiz.title) +
      '</h2>' +
      '<div class="sub" style="color:var(--muted);font-size:13px">' +
      esc(res.name || S.name || '匿名同学') +
      (res.time ? ' · ' + fmtTime(res.time) : '') +
      '</div>' +
      '</div>' +
      '<div class="score-ring" style="--p:' +
      pct +
      '%"><div class="num">' +
      res.score +
      '</div><div class="den">满分 ' +
      res.total +
      ' · ' +
      pct +
      '%</div></div>' +
      '<div class="hero-meta" style="justify-content:center;margin-bottom:20px">' +
      (res.durationSec != null ? '<span class="meta-chip">用时 ' + fmtDuration(res.durationSec) + '</span>' : '') +
      (res.autoSubmitted ? '<span class="meta-chip">超时自动提交</span>' : '') +
      '</div>' +
      '<h3 style="font-size:15px;margin:0 0 8px">逐题回顾</h3>' +
      items +
      '<div style="display:flex;gap:10px;margin-top:22px;justify-content:center;flex-wrap:wrap">' +
      '<button class="btn" id="topBtn">返回顶部</button>' +
      '<button class="btn btn-danger" id="againBtn">重新作答</button>' +
      '</div>' +
      '<div class="sub" style="text-align:center;font-size:12px;margin-top:12px">提示：结果已保存在本设备，刷新页面仍可查看</div>' +
      '</div></div>';

    document.getElementById('topBtn').addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    document.getElementById('againBtn').addEventListener('click', function () {
      if (!confirm('重新作答将开启新的一次提交记录，确定吗？')) return;
      remove(RESULT_PREFIX + quiz.quizId);
      S.submitted = false;
      S.submitting = false;
      S.answers = {};
      location.reload();
    });
  }

  init();
})();
