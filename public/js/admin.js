/* 教师后台 */
(function () {
  'use strict';

  const $ = function (id) {
    return document.getElementById(id);
  };
  const toastEl = $('toast');

  const S = {
    quiz: null,
    submissions: [],
    stats: null,
    tab: 'edit',
    dirty: false,
    saving: false,
    search: '',
    timer: null,
    openModalId: null
  };

  function toast(msg, type) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show ' + (type || '');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(function () {
      toastEl.className = 'toast ' + (type || '');
    }, 2800);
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
      const err = new Error(data.error || '请求失败（' + res.status + '）');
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

  function pct(n) {
    return Math.round((Number(n) || 0) * 1000) / 10 + '%';
  }

  function fmtTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = function (n) {
      return String(n).padStart(2, '0');
    };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function fmtDuration(sec) {
    const s = Math.max(0, Number(sec) || 0);
    if (s < 60) return s + ' 秒';
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m + ' 分' + (r ? r + ' 秒' : '');
  }

  /* ---------------------------- 登录 ---------------------------- */

  async function init() {
    try {
      const sess = await api('/api/admin/session');
      if (sess.ok) {
        showAdmin();
        await loadData(true);
        return;
      }
    } catch (e) {}
    $('loadingView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
    $('pwd').focus();
  }

  $('loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    $('loginErr').textContent = '';
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    btn.textContent = '登录中…';
    try {
      await api('/api/admin/login', { method: 'POST', body: { password: $('pwd').value } });
      $('loginView').classList.add('hidden');
      showAdmin();
      await loadData(true);
    } catch (err) {
      $('loginErr').textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = '登录';
    }
  });

  function showAdmin() {
    $('loadingView').classList.add('hidden');
    $('loginView').classList.add('hidden');
    $('adminView').classList.remove('hidden');
    setupShare();
    startAutoRefresh();
  }

  $('logoutBtn').addEventListener('click', async function () {
    try {
      await api('/api/admin/logout', { method: 'POST' });
    } catch (e) {}
    location.reload();
  });

  /* ---------------------------- 数据加载 ---------------------------- */

  async function loadData(forceEditor) {
    let data;
    try {
      data = await api('/api/admin/data');
    } catch (e) {
      if (e.status === 401) {
        $('adminView').classList.add('hidden');
        $('loginView').classList.remove('hidden');
        return;
      }
      toast(e.message, 'err');
      return;
    }
    S.quiz = data.quiz;
    S.submissions = data.submissions || [];
    S.stats = data.stats;

    if (forceEditor || !S.dirty) {
      $('mdInput').value = S.quiz.markdown || '';
      $('durationInput').value = S.quiz.durationMin || 0;
      $('showResultInput').checked = !!S.quiz.showResult;
      S.dirty = false;
      renderPreview();
      updateSaveHint();
    }

    $('statusSelect').value = S.quiz.status;
    $('quizSummary').textContent = '共 ' + S.quiz.questions.length + ' 题 · ' + S.quiz.totalPoints + ' 分';
    $('subCountBadge').textContent = S.stats.count;
    $('subCountBadge').className = 'pill ' + (S.stats.count ? 'pill-ok' : 'pill-gray');

    renderWarnings();
    renderStats();
    renderSubmissions();
    renderEntryHint();
    if (S.openModalId) openDetail(S.openModalId, true);
  }

  function renderEntryHint() {
    const map = {
      draft: '当前为草稿状态，学生打开链接会看到“尚未开放”。',
      open: '测试开放中，学生可扫码进入答题。',
      closed: '测试已结束，学生无法再提交。'
    };
    $('shareHint').textContent = map[S.quiz.status] || '';
  }

  function renderWarnings() {
    const box = $('warnBox');
    const list = S.quiz.warnings || [];
    if (!list.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = '<b>检测到以下问题（不影响保存）：</b><ul>' + list.map(function (w) {
      return '<li>' + esc(w) + '</li>';
    }).join('') + '</ul>';
  }

  function updateSaveHint() {
    $('saveHint').textContent = S.dirty ? '有未保存的修改' : '已保存';
    $('saveHint').style.color = S.dirty ? 'var(--warn)' : 'var(--muted)';
  }

  /* ---------------------------- 学生入口二维码 ---------------------------- */

  function setupShare() {
    const url = location.origin + '/';
    $('studentUrl').textContent = url;
    const box = $('qrBox');
    try {
      const qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      box.innerHTML = qr.createImgTag(3, 4);
      const img = box.querySelector('img');
      if (img) {
        img.style.width = '100%';
        img.style.height = '100%';
        img.alt = '学生答题二维码';
      }
    } catch (e) {
      box.textContent = '二维码生成失败';
    }
  }

  $('copyLinkBtn').addEventListener('click', async function () {
    const url = location.origin + '/';
    try {
      await navigator.clipboard.writeText(url);
      toast('链接已复制', 'ok');
    } catch (e) {
      const input = document.createElement('input');
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      toast('链接已复制', 'ok');
    }
  });

  /* ---------------------------- 标签页 ---------------------------- */

  $('tabs').addEventListener('click', function (e) {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    const tab = btn.getAttribute('data-tab');
    S.tab = tab;
    Array.from($('tabs').querySelectorAll('button')).forEach(function (b) {
      b.classList.toggle('active', b === btn);
    });
    ['edit', 'subs', 'stats'].forEach(function (t) {
      $('tab-' + t).classList.toggle('active', t === tab);
    });
    if (tab !== 'edit') loadData(false);
  });

  /* ---------------------------- 编辑器 ---------------------------- */

  let previewTimer = null;

  function renderPreview() {
    const md = $('mdInput').value;
    $('preview').innerHTML = window.QZ_MD.render(md) || '<div class="empty-state">暂无内容</div>';
  }

  $('mdInput').addEventListener('input', function () {
    S.dirty = true;
    updateSaveHint();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 260);
  });

  $('mdFile').addEventListener('change', function (e) {
    const file = (e.target.files || [])[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      $('mdInput').value = String(reader.result || '');
      S.dirty = true;
      updateSaveHint();
      renderPreview();
      toast('已载入「' + file.name + '」，确认内容后保存', 'ok');
    };
    reader.onerror = function () {
      toast('文件读取失败', 'err');
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  });

  $('templateBtn').addEventListener('click', function () {
    const tpl =
      '\n## Q8 | 判断 | 5\n这里写题干，支持 $公式$。\n\n答案：对\n解析：\n\n' +
      '## Q9 | 填空 | 5\n题干中需要填空的位置写 ____。\n\n答案：答案1|备选写法\n解析：\n\n' +
      '## Q10 | 简答 | 10\n简述题题干。\n\n答案：关键词1|同义词；关键词2；关键词3\n解析：\n\n' +
      '## Q11 | 计算 | 10\n计算题题干。\n\n答案：4.5\n容差：0.01\n解析：\n';
    $('mdInput').value += tpl;
    S.dirty = true;
    updateSaveHint();
    renderPreview();
    $('mdInput').scrollTop = $('mdInput').scrollHeight;
    toast('已追加题型模板');
  });

  $('reloadBtn').addEventListener('click', function () {
    if (S.dirty && !confirm('将丢弃未保存的修改，确定还原吗？')) return;
    loadData(true);
    toast('已还原为上次保存的题库');
  });

  $('durationInput').addEventListener('input', function () {
    S.dirty = true;
    updateSaveHint();
  });
  $('showResultInput').addEventListener('change', function () {
    S.dirty = true;
    updateSaveHint();
  });

  async function save(status) {
    if (S.saving) return;
    const markdown = $('mdInput').value;
    if (!markdown.trim()) {
      toast('题库内容不能为空', 'err');
      return;
    }
    const durationMin = Math.max(0, Math.min(300, parseInt($('durationInput').value, 10) || 0));
    S.saving = true;
    $('saveDraftBtn').disabled = true;
    $('saveOpenBtn').disabled = true;
    try {
      const res = await api('/api/admin/quiz', {
        method: 'POST',
        body: {
          markdown: markdown,
          durationMin: durationMin,
          showResult: $('showResultInput').checked,
          status: status
        }
      });
      S.dirty = false;
      await loadData(true);
      toast('已保存' + (status === 'open' ? '，测试已开放' : status === 'closed' ? '，测试已结束' : ''), 'ok');
      if (res.warnings && res.warnings.length) toast('有 ' + res.warnings.length + ' 条解析提示，请查看下方提示框');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      S.saving = false;
      $('saveDraftBtn').disabled = false;
      $('saveOpenBtn').disabled = false;
    }
  }

  $('saveDraftBtn').addEventListener('click', function () {
    save('draft');
  });

  $('saveOpenBtn').addEventListener('click', function () {
    if (S.quiz.status !== 'open' && !confirm('保存后测试将立即对学生开放，确定吗？')) return;
    save('open');
  });

  $('statusSelect').addEventListener('change', async function () {
    const next = $('statusSelect').value;
    if (next === 'open') {
      if (!confirm('确定要开放答题吗？保存后学生即可进入答题。')) {
        $('statusSelect').value = S.quiz.status;
        return;
      }
    }
    if (S.dirty && !confirm('题库有未保存的修改，将一并保存。确定继续吗？')) {
      $('statusSelect').value = S.quiz.status;
      return;
    }
    save(next);
  });

  /* ---------------------------- 统计渲染 ---------------------------- */

  function statCards(stats) {
    return (
      card('提交人数', stats.count, '人', true) +
      card('平均分', stats.avg, '/ ' + stats.total) +
      card('最高分', stats.max, '分') +
      card('最低分', stats.min, '分') +
      card('及格率', Math.round(stats.passRate * 100), '%')
    );
  }

  function card(label, value, unit, accent) {
    return (
      '<div class="stat-card' +
      (accent ? ' accent' : '') +
      '"><div class="label">' +
      label +
      '</div><div class="value">' +
      value +
      (unit ? '<small>' + unit + '</small>' : '') +
      '</div></div>'
    );
  }

  function renderStats() {
    const stats = S.stats;
    if (!stats) return;
    $('statCards').innerHTML = statCards(stats);
    $('statCards2').innerHTML = statCards(stats);

    const maxRate = 1;
    $('perQuestionChart').innerHTML = stats.questions.length
      ? stats.questions
          .map(function (q) {
            const rate = Math.max(0, Math.min(1, q.rate));
            const color = rate >= 0.8 ? 'ok' : rate >= 0.5 ? 'warn' : 'bad';
            return (
              '<div class="bar-row"><span class="name" title="' +
              esc(q.label) +
              '">' +
              esc(q.label) +
              ' · ' +
              esc(typeName(q.type)) +
              '</span><div class="bar-track"><div class="bar-fill ' +
              color +
              '" style="width:' +
              Math.max(2, (rate / maxRate) * 100) +
              '%"></div></div><span class="val">' +
              q.avgScore +
              '/' +
              q.points +
              '（' +
              pct(rate) +
              '）</span></div>'
            );
          })
          .join('')
      : '<div class="empty-state">暂无数据</div>';

    const maxCount = Math.max.apply(null, stats.distribution.map(function (d) {
      return d.count;
    }).concat([1]));
    $('distChart').innerHTML = stats.distribution
      .map(function (d) {
        return (
          '<div class="bar-row"><span class="name">' +
          d.label +
          '</span><div class="bar-track"><div class="bar-fill" style="width:' +
          Math.max(d.count ? 4 : 0, (d.count / maxCount) * 100) +
          '%"></div></div><span class="val">' +
          d.count +
          ' 人</span></div>'
        );
      })
      .join('');

    $('questionStatsTable').innerHTML =
      '<table class="data"><thead><tr><th>题号</th><th>类型</th><th>满分</th><th>平均分</th><th>得分率</th><th>满分人数</th><th>图片待评</th></tr></thead><tbody>' +
      stats.questions
        .map(function (q) {
          return (
            '<tr style="cursor:default"><td>' +
            esc(q.label) +
            '</td><td>' +
            esc(typeName(q.type)) +
            '</td><td>' +
            q.points +
            '</td><td class="score-cell">' +
            q.avgScore +
            '</td><td>' +
            pct(q.rate) +
            '</td><td>' +
            q.fullCount +
            '</td><td>' +
            (q.pending ? '<span class="pill pill-warn">' + q.pending + '</span>' : '—') +
            '</td></tr>'
          );
        })
        .join('') +
      '</tbody></table>';
  }

  function typeName(t) {
    return { judge: '判断题', fill: '填空题', short: '简答题', calc: '计算题' }[t] || t;
  }

  /* ---------------------------- 答题记录 ---------------------------- */

  function effectiveScore(sub) {
    let total = 0;
    const map = {};
    (sub.details || []).forEach(function (d) {
      map[d.id] = d;
    });
    (S.quiz.questions || []).forEach(function (q) {
      const ov = sub.overrides && Object.prototype.hasOwnProperty.call(sub.overrides, q.id) ? sub.overrides[q.id] : null;
      const d = map[q.id];
      total += ov != null ? Number(ov) : d ? d.score : 0;
    });
    return Math.round(total * 10) / 10;
  }

  function renderSubmissions() {
    const box = $('subsTable');
    const keyword = S.search.trim();
    const list = S.submissions.filter(function (s) {
      return !keyword || String(s.name || '').indexOf(keyword) > -1;
    });

    if (!list.length) {
      box.innerHTML =
        '<div class="empty-state"><div class="big">📋</div>' +
        (keyword ? '没有匹配的记录' : '还没有学生提交，开放答题后这里会实时显示') +
        '</div>';
      return;
    }

    const rows = list
      .map(function (sub) {
        const score = effectiveScore(sub);
        const pending = (sub.details || []).filter(function (d) {
          return d.status === 'pending';
        }).length;
        return (
          '<tr data-id="' +
          esc(sub.id) +
          '"><td><b>' +
          esc(sub.name || '匿名同学') +
          '</b></td><td class="score-cell">' +
          score +
          ' <span style="color:var(--muted);font-weight:400">/ ' +
          S.quiz.totalPoints +
          '</span></td><td>' +
          fmtDuration(sub.durationSec) +
          '</td><td>' +
          fmtTime(sub.submittedAt) +
          '</td><td>' +
          (sub.attempt || 1) +
          '</td><td>' +
          (sub.autoSubmitted ? '<span class="pill pill-warn">超时提交</span>' : '<span class="pill pill-gray">主动提交</span>') +
          (pending ? ' <span class="pill pill-warn">' + pending + ' 题待评</span>' : '') +
          '</td><td style="color:var(--brand);font-weight:600">查看 ›</td></tr>'
        );
      })
      .join('');

    box.innerHTML =
      '<table class="data"><thead><tr><th>姓名</th><th>得分</th><th>用时</th><th>提交时间</th><th>第几次</th><th>状态</th><th></th></tr></thead><tbody>' +
      rows +
      '</tbody></table>';

    box.querySelectorAll('tr[data-id]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        openDetail(tr.getAttribute('data-id'));
      });
    });
  }

  $('searchInput').addEventListener('input', function () {
    S.search = $('searchInput').value;
    renderSubmissions();
  });

  $('refreshBtn').addEventListener('click', function () {
    loadData(false).then(function () {
      toast('已刷新', 'ok');
    });
  });

  $('exportBtn').addEventListener('click', function () {
    if (!S.stats || !S.stats.count) {
      toast('暂无答题记录可导出', 'err');
      return;
    }
    location.href = '/api/admin/export.csv';
  });

  $('resetBtn').addEventListener('click', async function () {
    if (!S.stats || !S.stats.count) {
      toast('当前没有记录');
      return;
    }
    const v = prompt('将删除全部答题记录和照片，且不可恢复。\n请输入 RESET 确认：');
    if (v !== 'RESET') return;
    try {
      await api('/api/admin/reset', { method: 'POST', body: { confirm: 'RESET' } });
      toast('已清空答题记录', 'ok');
      await loadData(false);
    } catch (e) {
      toast(e.message, 'err');
    }
  });

  /* ---------------------------- 答题详情 ---------------------------- */

  function answerText(q, sub) {
    const a = sub.answers && sub.answers[q.id];
    if (!a) return '（未作答）';
    if (q.type === 'judge') {
      if (a.value === 'true') return '正确';
      if (a.value === 'false') return '错误';
      return '（未作答）';
    }
    if (q.type === 'fill') {
      const arr = Array.isArray(a.value) ? a.value : [];
      if (!arr.length) return '（未作答）';
      return arr
        .map(function (v, i) {
          return '空' + (i + 1) + '：' + (String(v || '').trim() || '（空）');
        })
        .join('\n');
    }
    const text = String(a.value || '').trim();
    if (text) return text;
    return a.images && a.images.length ? '（仅上传照片）' : '（未作答）';
  }

  function statusPill(d) {
    if (!d) return '<span class="pill pill-gray">未作答</span>';
    if (d.status === 'pending') return '<span class="pill pill-warn">图片待评</span>';
    if (d.status === 'correct') return '<span class="pill pill-ok">正确</span>';
    if (d.status === 'partial') return '<span class="pill pill-warn">部分得分</span>';
    return '<span class="pill pill-bad">错误</span>';
  }

  function openDetail(id, silent) {
    const sub = S.submissions.find(function (s) {
      return s.id === id;
    });
    if (!sub) return;
    S.openModalId = id;
    const detailMap = {};
    (sub.details || []).forEach(function (d) {
      detailMap[d.id] = d;
    });

    const items = S.quiz.questions
      .map(function (q) {
        const d = detailMap[q.id];
        const a = (sub.answers && sub.answers[q.id]) || {};
        const imgs = a.images || [];
        const ov = sub.overrides && Object.prototype.hasOwnProperty.call(sub.overrides, q.id) ? sub.overrides[q.id] : '';
        return (
          '<div class="detail-q">' +
          '<div class="dq-head"><span class="q-no" style="min-width:30px;height:22px;font-size:12px">' +
          esc(q.label) +
          '</span><span class="q-type">' +
          esc(q.typeName) +
          '</span>' +
          statusPill(d) +
          '<span class="dq-score">' +
          (d ? d.score : 0) +
          ' / ' +
          q.points +
          '</span></div>' +
          '<div class="dq-body md">' +
          window.QZ_MD.render(q.body) +
          '</div>' +
          '<div class="dq-answer"><span style="color:var(--muted)">学生答案：</span>' +
          esc(answerText(q, sub)) +
          '</div>' +
          (imgs.length
            ? '<div class="detail-imgs">' +
              imgs
                .map(function (src) {
                  return '<img src="' + src + '" alt="答案照片" data-view="' + src + '">';
                })
                .join('') +
              '</div>'
            : '') +
          (q.answer
            ? '<div class="dq-meta"><b>参考答案：</b>' + esc(q.answer).replace(/\n/g, '<br>') + '</div>'
            : '') +
          (q.analysis ? '<div class="dq-meta"><b>解析：</b>' + window.QZ_MD.render(q.analysis) + '</div>' : '') +
          '<div class="override-line">人工改分：<input type="number" min="0" max="' +
          q.points +
          '" step="0.5" value="' +
          ov +
          '" placeholder="' +
          (d ? d.score : 0) +
          '" data-override="' +
          q.id +
          '"><span>满分 ' +
          q.points +
          ' 分，留空则按自动判分</span></div>' +
          '</div>'
        );
      })
      .join('');

    $('modalRoot').innerHTML =
      '<div class="modal-mask" id="detailMask"><div class="modal" style="max-width:760px">' +
      '<div class="modal-head"><span>答题详情</span><span class="pill pill-gray">' +
      esc(sub.name || '匿名同学') +
      '</span><span class="spacer" style="flex:1"></span><button type="button" class="btn btn-ghost btn-sm" id="closeModal">关闭</button></div>' +
      '<div class="modal-body">' +
      '<div class="sub-detail-head"><h3 style="margin:0">总分 <span style="color:var(--brand-dark)">' +
      effectiveScore(sub) +
      '</span> / ' +
      sub.total +
      '</h3><span class="meta-chip">用时 ' +
      fmtDuration(sub.durationSec) +
      '</span><span class="meta-chip">' +
      fmtTime(sub.submittedAt) +
      '</span><span class="meta-chip">第 ' +
      (sub.attempt || 1) +
      ' 次提交</span></div>' +
      items +
      '</div>' +
      '<div class="modal-foot"><button type="button" class="btn btn-danger" id="delSub">删除此记录</button><span style="flex:1"></span><button type="button" class="btn" id="closeModal2">关闭</button></div>' +
      '</div></div>';

    $('detailMask').addEventListener('click', function (e) {
      if (e.target.id === 'detailMask') closeDetail();
    });
    $('closeModal').addEventListener('click', closeDetail);
    $('closeModal2').addEventListener('click', closeDetail);

    $('modalRoot').querySelectorAll('[data-view]').forEach(function (img) {
      img.addEventListener('click', function () {
        showImage(img.getAttribute('data-view'));
      });
    });

    $('modalRoot').querySelectorAll('[data-override]').forEach(function (input) {
      input.addEventListener('change', async function () {
        const qid = input.getAttribute('data-override');
        const raw = input.value.trim();
        if (raw === '') return;
        const score = Number(raw);
        try {
          await api('/api/admin/submission', {
            method: 'PATCH',
            body: { id: sub.id, qid: qid, score: score }
          });
          toast('已更新得分', 'ok');
          await loadData(false);
        } catch (e) {
          toast(e.message, 'err');
          input.value = '';
        }
      });
    });

    $('delSub').addEventListener('click', async function () {
      if (!confirm('删除该学生的这条答题记录？此操作不可恢复。')) return;
      try {
        await api('/api/admin/submission?id=' + encodeURIComponent(sub.id), { method: 'DELETE' });
        closeDetail();
        toast('已删除记录', 'ok');
        await loadData(false);
      } catch (e) {
        toast(e.message, 'err');
      }
    });

    if (!silent) document.body.style.overflow = 'hidden';
  }

  function closeDetail() {
    S.openModalId = null;
    $('modalRoot').innerHTML = '';
    document.body.style.overflow = '';
  }

  function showImage(src) {
    const div = document.createElement('div');
    div.className = 'img-viewer';
    div.innerHTML = '<img src="' + src + '" alt="答案照片">';
    div.addEventListener('click', function () {
      div.remove();
    });
    document.body.appendChild(div);
  }

  /* ---------------------------- 自动刷新 ---------------------------- */

  function startAutoRefresh() {
    clearInterval(S.timer);
    S.timer = setInterval(function () {
      if (document.hidden) return;
      if (S.tab === 'edit' || S.openModalId) return;
      loadData(false);
    }, 12000);
  }

  window.addEventListener('beforeunload', function (e) {
    if (!S.dirty) return;
    e.preventDefault();
    e.returnValue = '题库有未保存的修改，确定离开吗？';
    return e.returnValue;
  });

  init();
})();
