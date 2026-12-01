/* 轻量 Markdown 渲染（支持公式、表格、代码块、填空横线） */
(function (global) {
  'use strict';

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderMath(tex, display) {
    if (global.katex && typeof global.katex.renderToString === 'function') {
      try {
        return global.katex.renderToString(tex, {
          displayMode: !!display,
          throwOnError: false,
          strict: 'ignore',
          trust: false
        });
      } catch (e) {
        return '<code class="math-fallback">' + escapeHtml(tex) + '</code>';
      }
    }
    return '<code class="math-fallback">' + escapeHtml(tex) + '</code>';
  }

  /** 先把公式抽出来，避免被 Markdown 语法破坏 */
  function tokenizeMath(src) {
    const maths = [];
    let out = '';
    let i = 0;
    const text = String(src == null ? '' : src);

    function push(tex, display) {
      maths.push(renderMath(tex, display));
      out += '\u0002M' + (maths.length - 1) + '\u0003';
    }

    while (i < text.length) {
      const ch = text[i];
      if (text.startsWith('$$', i)) {
        const end = text.indexOf('$$', i + 2);
        if (end > -1) {
          push(text.slice(i + 2, end).replace(/\n/g, ' '), true);
          i = end + 2;
          continue;
        }
      }
      if (text.startsWith('\\[', i)) {
        const end = text.indexOf('\\]', i + 2);
        if (end > -1) {
          push(text.slice(i + 2, end).replace(/\n/g, ' '), true);
          i = end + 2;
          continue;
        }
      }
      if (text.startsWith('\\(', i)) {
        const end = text.indexOf('\\)', i + 2);
        if (end > -1) {
          push(text.slice(i + 2, end), false);
          i = end + 2;
          continue;
        }
      }
      if (ch === '\\' && text[i + 1] === '$') {
        out += '$';
        i += 2;
        continue;
      }
      if (ch === '$') {
        const lineEnd = text.indexOf('\n', i);
        const limit = lineEnd === -1 ? text.length : lineEnd;
        let end = -1;
        for (let j = i + 1; j < limit; j++) {
          if (text[j] === '\\') {
            j++;
            continue;
          }
          if (text[j] === '$') {
            end = j;
            break;
          }
        }
        if (end > i + 1 && text[i + 1] !== ' ' && text[end - 1] !== ' ') {
          push(text.slice(i + 1, end), false);
          i = end + 1;
          continue;
        }
      }
      out += ch;
      i++;
    }
    return { text: out, maths: maths };
  }

  function renderInline(text) {
    let s = escapeHtml(text);
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
      if (!/^(https?:\/\/|\/)/.test(url)) return m;
      return '<img src="' + url + '" alt="' + alt + '">';
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
      if (!/^(https?:\/\/|\/)/.test(url)) return m;
      return '<a href="' + url + '" target="_blank" rel="noopener">' + label + '</a>';
    });
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/(?:_{3,}|＿{3,})/g, '<span class="blank-slot"></span>');
    return s;
  }

  function splitRow(row) {
    let r = row.trim();
    if (r.startsWith('|')) r = r.slice(1);
    if (r.endsWith('|')) r = r.slice(0, -1);
    return r.split('|').map(function (c) {
      return c.trim();
    });
  }

  function renderBlocks(src) {
    const lines = String(src || '').split('\n');
    let html = '';
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*$/.test(line)) {
        i++;
        continue;
      }

      const fence = /^\s*(```|~~~)\s*([\w+-]*)\s*$/.exec(line);
      if (fence) {
        const marker = fence[1];
        const buf = [];
        i++;
        while (i < lines.length && !new RegExp('^\\s*' + marker).test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        html += '<pre class="md-code"><code>' + escapeHtml(buf.join('\n')) + '</code></pre>';
        continue;
      }

      let m = /^(#{1,6})\s+(.*)$/.exec(line);
      if (m) {
        const level = Math.min(6, m[1].length + 1);
        html += '<h' + level + '>' + renderInline(m[2]) + '</h' + level + '>';
        i++;
        continue;
      }

      if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
        html += '<hr>';
        i++;
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          buf.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        html += '<blockquote>' + renderBlocks(buf.join('\n')) + '</blockquote>';
        continue;
      }

      if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
        const head = splitRow(line);
        const sep = splitRow(lines[i + 1]);
        const align = sep.map(function (c) {
          const left = c.startsWith(':');
          const right = c.endsWith(':');
          if (left && right) return 'center';
          if (right) return 'right';
          return left ? 'left' : '';
        });
        i += 2;
        const rows = [];
        while (i < lines.length && /\|/.test(lines[i]) && !/^\s*$/.test(lines[i])) {
          rows.push(splitRow(lines[i]));
          i++;
        }
        html += '<div class="md-table-wrap"><table><thead><tr>';
        head.forEach(function (c, idx) {
          html += '<th' + (align[idx] ? ' style="text-align:' + align[idx] + '"' : '') + '>' + renderInline(c) + '</th>';
        });
        html += '</tr></thead><tbody>';
        rows.forEach(function (r) {
          html += '<tr>';
          head.forEach(function (_, idx) {
            html += '<td' + (align[idx] ? ' style="text-align:' + align[idx] + '"' : '') + '>' + renderInline(r[idx] || '') + '</td>';
          });
          html += '</tr>';
        });
        html += '</tbody></table></div>';
        continue;
      }

      const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
      const ol = /^\s*\d+\.\s+(.*)$/.exec(line);
      if (ul || ol) {
        const ordered = !!ol;
        const items = [];
        const re = ordered ? /^\s*\d+\.\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
        while (i < lines.length) {
          const mm = re.exec(lines[i]);
          if (!mm) break;
          items.push(mm[1]);
          i++;
        }
        const tag = ordered ? 'ol' : 'ul';
        html += '<' + tag + '>';
        items.forEach(function (it) {
          html += '<li>' + renderInline(it) + '</li>';
        });
        html += '</' + tag + '>';
        continue;
      }

      const buf = [];
      while (i < lines.length) {
        const l = lines[i];
        if (/^\s*$/.test(l)) break;
        if (/^\s*(```|~~~)/.test(l)) break;
        if (/^#{1,6}\s+/.test(l)) break;
        if (/^\s*>\s?/.test(l)) break;
        if (/^\s*[-*+]\s+/.test(l) || /^\s*\d+\.\s+/.test(l)) break;
        if (/^\s*\|/.test(l)) break;
        buf.push(l);
        i++;
      }
      if (buf.length) html += '<p>' + buf.map(renderInline).join('<br>') + '</p>';
      else i++;
    }
    return html;
  }

  function render(md) {
    const tokenized = tokenizeMath(md);
    let html = renderBlocks(tokenized.text);
    html = html.replace(/\u0002M(\d+)\u0003/g, function (m, idx) {
      return tokenized.maths[Number(idx)] || '';
    });
    return html;
  }

  global.QZ_MD = { render: render, escapeHtml: escapeHtml };
})(window);
