// Markdown renderer for grill-with-ui (issue #9; block markdown: docs/rich-grill-design.md, "Formatting").
// Zero dependencies, no build step. Escape first, then add safe tags: raw HTML never renders.
// This module is the testable seam. page.html inlines the code between the markers verbatim
// (without the `export` keywords); test/page-markdown-parity.test.mjs keeps the two equal.
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);
}

// ---- markdown BEGIN ----
// Inline: code spans, [[path:line]] code-ref chips, safe links, bold, italic. Block: paragraphs,
// lists (one nesting level), checklists, fenced code, quotes, GitHub alerts, pipe tables, ###/####
// headings, rules. A text that is one plain paragraph renders exactly as the inline renderer
// always did (no <p>), so old sessions and tests are unchanged.
const formatInline = (text) => text
  .replace(/\*\*(?!\s)([^*]+?)(?<!\s)\*\*/g, (_, b) => `<strong>${b}</strong>`)
  .replace(/(?<!\*)\*(?!\s)([^*]+?)(?<!\s)\*(?!\*)/g, (_, i) => `<em>${i}</em>`)
  .replace(/(^|\W)_([^_]+?)_(\W|$)/g, (_, pre, i, post) => `${pre}<em>${i}</em>${post}`);
// Only absolute http(s) links render. Relative paths (/visual would open the agent's visual
// unsandboxed), protocol-relative //host, #fragments and every other scheme stay plain text.
const isSafeMdUrl = (url) => /^https?:\/\/[^\s"'<>]+$/.test(url);
// Code-ref chip paths: relative, plain characters only, no empty, "." or ".." segment.
const MD_REF_PATH = /^[A-Za-z0-9_@+.-]+(?:\/[A-Za-z0-9_@+.-]+)*$/;
const mdRefOk = (p) => p.length <= 240 && MD_REF_PATH.test(p) && !p.split("/").some((s) => s === "." || s === "..");
function inline(text) {
  const codes = [], refs = [], links = [];
  const stash = (list, tag, html) => { list.push(html); return `\0${tag}${list.length - 1}\0`; };
  // NUL is the placeholder delimiter below, so input never carries one: "\0LINK0\0" in the text
  // would otherwise be swapped for a stashed tag. Code spans first so ** and * inside code stay literal.
  let s = esc(String(text ?? "").replace(/\0/g, "")).replace(/`([^`\n]+?)`/g, (_, code) => stash(codes, "CODE", `<code>${code}</code>`));
  s = s.replace(/\[\[([^\[\]\s:]+):(\d{1,7})(?:-(\d{1,7}))?\]\]/g, (m, p, a, b) => {
    const line = Number(a), end = b === undefined ? 0 : Number(b);
    if (!mdRefOk(p) || line < 1 || (b !== undefined && (end < line || end - line > 200))) return m;
    const label = `${p}:${line}${b !== undefined ? "-" + end : ""}`;
    return stash(refs, "REF", `<button type="button" class="ref-chip" data-path="${p}" data-line="${line}"${b !== undefined ? ` data-end="${end}"` : ""} title="Show ${label}">${label}</button>`);
  });
  // Links next, formatting the label but keeping the URL literal: the finished <a> is stashed
  // so bold/italic never rewrites the href (e.g. https://example.com/_docs_/x).
  s = s.replace(/\[([^\]]+?)\]\(([^)\s]+?)\)/g, (m, label, url) => (isSafeMdUrl(url)
    ? stash(links, "LINK", `<a href="${url}" target="_blank" rel="noopener noreferrer">${formatInline(label)}</a>`) : m));
  // Content is already escaped, so this injects only our safe tags.
  return formatInline(s)
    .replace(/\0LINK(\d+)\0/g, (m, n) => links[Number(n)] ?? m)
    .replace(/\0REF(\d+)\0/g, (m, n) => refs[Number(n)] ?? m)
    .replace(/\0CODE(\d+)\0/g, (m, n) => codes[Number(n)] ?? m);
}

const MD_FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const MD_HEAD = /^ {0,3}(#{3,4})\s+(.+?)\s*#*\s*$/;
const MD_RULE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const MD_QUOTE = /^ {0,3}> ?/;
const MD_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const MD_TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const MD_ALERTS = { NOTE: ["info", "Note"], TIP: ["tip", "Tip"], IMPORTANT: ["insight", "Important"], WARNING: ["warn", "Warning"], CAUTION: ["risk", "Caution"] };
const mdText = (lines) => inline(lines.map((l) => l.trim()).join("\n")).replace(/\n/g, "<br>");
const mdCells = (line) => {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
};
const mdTableAt = (lines, i) => i + 1 < lines.length && lines[i].includes("|") && lines[i + 1].includes("-")
  && MD_TABLE_SEP.test(lines[i + 1]) && mdCells(lines[i + 1]).length === mdCells(lines[i]).length;
// Does line i start a block other than a list item (which ends a paragraph or a list item's text)?
const mdOpens = (lines, i) => MD_FENCE.test(lines[i]) || MD_HEAD.test(lines[i]) || MD_RULE.test(lines[i])
  || MD_QUOTE.test(lines[i]) || mdTableAt(lines, i);
const mdTask = (text) => { const m = /^\[([ xX])\]\s+(.*)$/.exec(text); return m ? { lines: [m[2]], done: m[1] !== " " } : { lines: [text], done: null }; };
const mdList = (ordered, items, start) => {
  const tag = ordered ? "ol" : "ul", tasks = items.some((it) => it.done !== null);
  const li = (it) => `<li${it.done === null ? "" : ` class="md-task${it.done ? " done" : ""}"`}>`
    + (it.done === null ? "" : `<span class="md-box" role="img" aria-label="${it.done ? "done" : "to do"}"></span>`)
    + mdText(it.lines) + (it.kids ? mdList(it.kids.ordered, it.kids.items, 1) : "") + "</li>";
  return `<${tag}${tasks ? ` class="md-tasks"` : ""}${ordered && start !== 1 ? ` start="${start}"` : ""}>${items.map(li).join("")}</${tag}>`;
};
// Lines → [{ html, p }]; p marks a plain paragraph.
function mdBlocks(lines, depth) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) { i++; continue; }
    if ((m = MD_FENCE.exec(line))) {
      const body = [];
      const closes = (l) => { const c = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(l); return !!c && c[1][0] === m[1][0] && c[1].length >= m[1].length; };
      for (i++; i < lines.length && !closes(lines[i]); i++) body.push(lines[i]);
      i++;
      out.push({ html: `<pre class="md-pre"><code${m[2] ? ` class="lang-${esc(m[2])}"` : ""}>${esc(body.join("\n"))}</code></pre>` });
      continue;
    }
    if ((m = MD_HEAD.exec(line))) { out.push({ html: `<${m[1].length === 3 ? "h4" : "h5"} class="md-h">${inline(m[2])}</${m[1].length === 3 ? "h4" : "h5"}>` }); i++; continue; }
    if (MD_RULE.test(line)) { out.push({ html: "<hr>" }); i++; continue; }
    if (MD_QUOTE.test(line)) {
      const inner = [];
      for (; i < lines.length && MD_QUOTE.test(lines[i]); i++) inner.push(lines[i].replace(MD_QUOTE, ""));
      const a = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(inner[0]);
      const render = (ls) => (depth < 2 ? mdBlocks(ls, depth + 1).map((b) => b.html).join("") : `<p>${mdText(ls.filter((l) => l.trim()))}</p>`);
      if (a) {
        const [tone, label] = MD_ALERTS[a[1].toUpperCase()];
        const rest = (a[2] ? [a[2]] : []).concat(inner.slice(1));
        out.push({ html: `<div class="callout c-${tone}" role="note"><div class="callout-h"><span class="callout-l">${label}</span></div>${rest.some((l) => l.trim()) ? `<div class="callout-b">${render(rest)}</div>` : ""}</div>` });
      } else out.push({ html: `<blockquote class="md-quote">${render(inner)}</blockquote>` });
      continue;
    }
    if (mdTableAt(lines, i)) {
      const head = mdCells(lines[i]);
      const align = mdCells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? " class=\"al-c\"" : /-:$/.test(c) ? " class=\"al-r\"" : ""));
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(mdCells(lines[i]));
      const cells = (r, tag) => head.map((_, k) => `<${tag}${align[k]}>${inline(r[k] ?? "")}</${tag}>`).join("");
      out.push({ html: `<div class="md-table"><table><thead><tr>${cells(head, "th")}</tr></thead><tbody>${rows.map((r) => `<tr>${cells(r, "td")}</tr>`).join("")}</tbody></table></div>` });
      continue;
    }
    if ((m = MD_ITEM.exec(line))) {
      const ordered = /\d/.test(m[2]), start = ordered ? Number(m[2].slice(0, -1)) : 1, items = [];
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) {
          // A blank line ends the list unless the next text is another item of it.
          let j = i + 1;
          while (j < lines.length && !lines[j].trim()) j++;
          const n = j < lines.length && MD_ITEM.exec(lines[j]);
          if (n && (n[1].length >= 2 ? items.length > 0 : /\d/.test(n[2]) === ordered)) { i = j; continue; }
          break;
        }
        const it = MD_ITEM.exec(l), last = items[items.length - 1];
        if (it && it[1].length >= 2 && last) {
          if (!last.kids) last.kids = { ordered: /\d/.test(it[2]), items: [] };
          last.kids.items.push(mdTask(it[3]));
        } else if (it) {
          if (/\d/.test(it[2]) !== ordered) break;
          items.push(mdTask(it[3]));
        } else if (mdOpens(lines, i)) break;
        else (last.kids && /^ {2,}/.test(l) ? last.kids.items[last.kids.items.length - 1] : last).lines.push(l);
        i++;
      }
      out.push({ html: mdList(ordered, items, start) });
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() && !(para.length && (mdOpens(lines, i) || MD_ITEM.test(lines[i]))); i++) para.push(lines[i]);
    out.push({ html: `<p>${mdText(para)}</p>`, p: true });
  }
  return out;
}
function md(text) {
  const src = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\0/g, "");
  const blocks = mdBlocks(src.split("\n"), 0);
  if (!blocks.length || (blocks.length === 1 && blocks[0].p)) return inline(src);
  return blocks.map((b) => b.html).join("");
}
// ---- markdown END ----

export { inline, md };
