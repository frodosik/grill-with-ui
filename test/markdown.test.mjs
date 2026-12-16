// Unit tests for markdown.mjs (issue #9: Support markdown).
// Seam: pure md(text) -> safe HTML. No DOM, no server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { md, inline } from "../markdown.mjs";

test("backticks render as code and HTML is escaped", () => {
  assert.equal(md("Use `code` here"), "Use <code>code</code> here");
  assert.equal(
    md("<b>hi</b> `a<b`"),
    "&lt;b&gt;hi&lt;/b&gt; <code>a&lt;b</code>"
  );
});

test("asterisks and underscores render bold and italic", () => {
  assert.equal(md("**bold**"), "<strong>bold</strong>");
  assert.equal(md("*italic*"), "<em>italic</em>");
  assert.equal(md("_italic_"), "<em>italic</em>");
  assert.equal(md("**bold `code`**"), "<strong>bold <code>code</code></strong>");
  assert.equal(md("my_variable_name"), "my_variable_name");
  assert.equal(md("a _real_ emphasis"), "a <em>real</em> emphasis");
});

test("emphasis needs non-whitespace at the edges", () => {
  assert.equal(md("2 * 3 * 4 equals 24"), "2 * 3 * 4 equals 24");
  assert.equal(md("** bold**"), "** bold**");
  assert.equal(md("**bold **"), "**bold **");
  // "* italic*" at the start of a text is a bullet in block markdown; inline keeps it literal.
  assert.equal(inline("* italic*"), "* italic*");
  assert.equal(md("*italic *"), "*italic *");
  assert.equal(md("a *real* emphasis"), "a <em>real</em> emphasis");
});

test("links render as anchors, unsafe URLs stay literal", () => {
  assert.equal(
    md("[docs](https://example.com)"),
    '<a href="https://example.com" target="_blank" rel="noopener noreferrer">docs</a>'
  );
  assert.equal(
    md("[x](javascript:alert(1))"),
    "[x](javascript:alert(1))"
  );
  assert.equal(
    md("[x](ftp://example.com/x)"),
    "[x](ftp://example.com/x)"
  );
  assert.equal(
    md("[x](data:text/plain,hi)"),
    "[x](data:text/plain,hi)"
  );
  assert.equal(
    md("`[x](https://example.com)`"),
    '<code>[x](https://example.com)</code>'
  );
});

test("only absolute http and https links render; everything else stays plain text", () => {
  assert.equal(
    md("[docs](https://example.com/a?b=1)"),
    '<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">docs</a>'
  );
  assert.equal(
    md("[docs](http://example.com)"),
    '<a href="http://example.com" target="_blank" rel="noopener noreferrer">docs</a>'
  );
  // Protocol-relative: would load another origin.
  assert.equal(md("[x](//evil.com)"), "[x](//evil.com)");
  // Relative path: /visual would open the agent's visual unsandboxed.
  assert.equal(md("[x](/visual)"), "[x](/visual)");
  assert.equal(md("[x](#q3)"), "[x](#q3)");
  assert.equal(md("[x](javascript:alert(1))"), "[x](javascript:alert(1))");
  assert.equal(md("[x](data:text/html,hi)"), "[x](data:text/html,hi)");
  assert.equal(md("[x](mailto:a@example.com)"), "[x](mailto:a@example.com)");
});

test("placeholder-shaped input stays literal: NUL never survives into the placeholders", () => {
  assert.equal(md("\0LINK7\0 and \0CODE3\0"), "LINK7 and CODE3");
  // A NUL-built placeholder that names a real stash slot must not pull that slot's tag in again.
  assert.equal(inline("`a` \0CODE0\0"), "<code>a</code> CODE0");
  assert.equal(inline("[x](https://e.com) \0LINK0\0"), '<a href="https://e.com" target="_blank" rel="noopener noreferrer">x</a> LINK0');
  assert.equal(md("[[src/a.ts:1]] \0REF0\0\n\n- `c` \0CODE0\0"), md("[[src/a.ts:1]] REF0\n\n- `c` CODE0"));
  assert.equal(md("```\na\0b\n```"), md("```\nab\n```"), "fenced code drops NUL too");
});

test("formatting never rewrites link URLs", () => {
  assert.equal(
    md("[guide](https://example.com/_docs_/x)"),
    '<a href="https://example.com/_docs_/x" target="_blank" rel="noopener noreferrer">guide</a>'
  );
  assert.equal(
    md("[**bold** guide](https://example.com)"),
    '<a href="https://example.com" target="_blank" rel="noopener noreferrer"><strong>bold</strong> guide</a>'
  );
});

test("links open in a new tab", () => {
  assert.match(
    md("[docs](https://example.com)"),
    /target="_blank" rel="noopener noreferrer"/
  );
});

// ---- block markdown (docs/rich-grill-design.md, "Formatting") ----
const chip = (path, line, end) => `<button type="button" class="ref-chip" data-path="${path}" data-line="${line}"${end ? ` data-end="${end}"` : ""} title="Show ${path}:${line}${end ? "-" + end : ""}">${path}:${line}${end ? "-" + end : ""}</button>`;

test("a single plain paragraph renders exactly like the inline renderer (no <p>)", () => {
  for (const s of ["plain line", "Use `code` and **bold**", "line one\nline two", "  padded  ", "", "a | b", "2 * 3 * 4"]) {
    assert.equal(md(s), inline(s), JSON.stringify(s));
  }
  assert.equal(md("line one\nline two"), "line one\nline two");
  assert.equal(md(null), "");
  assert.equal(md(undefined), "");
});

test("blank lines make paragraphs; single newlines inside become <br>", () => {
  assert.equal(md("one\n\ntwo"), "<p>one</p><p>two</p>");
  assert.equal(md("a\nb\n\nc"), "<p>a<br>b</p><p>c</p>");
  assert.equal(md("one\r\n\r\ntwo"), "<p>one</p><p>two</p>");
});

test("bullets, numbered lists and one nesting level", () => {
  assert.equal(md("- a\n- b"), "<ul><li>a</li><li>b</li></ul>");
  assert.equal(md("* a\n* **b**"), "<ul><li>a</li><li><strong>b</strong></li></ul>");
  assert.equal(md("1. one\n2. two"), "<ol><li>one</li><li>two</li></ol>");
  assert.equal(md("3. three\n4. four"), '<ol start="3"><li>three</li><li>four</li></ol>');
  assert.equal(md("- a\n  - a1\n  - a2\n- b"), "<ul><li>a<ul><li>a1</li><li>a2</li></ul></li><li>b</li></ul>");
  assert.equal(md("1. a\n  - x\n2. b"), "<ol><li>a<ul><li>x</li></ul></li><li>b</li></ol>");
  assert.equal(md("- a\n\n- b"), "<ul><li>a</li><li>b</li></ul>", "a blank line between items keeps one list");
  assert.equal(md("- a\n  more of a"), "<ul><li>a<br>more of a</li></ul>", "continuation line");
  assert.equal(md("intro\n- a\n- b"), "<p>intro</p><ul><li>a</li><li>b</li></ul>");
  assert.equal(md("- a\n1. b"), "<ul><li>a</li></ul><ol><li>b</li></ol>");
});

test("checklists", () => {
  assert.equal(md("- [ ] todo\n- [x] done"),
    '<ul class="md-tasks"><li class="md-task"><span class="md-box" role="img" aria-label="to do"></span>todo</li>'
    + '<li class="md-task done"><span class="md-box" role="img" aria-label="done"></span>done</li></ul>');
  assert.equal(md("- [x](https://example.com)\n- b"),
    '<ul><li><a href="https://example.com" target="_blank" rel="noopener noreferrer">x</a></li><li>b</li></ul>', "a link is not a checkbox");
});

test("fenced code: content escaped, no inline formatting, language class", () => {
  assert.equal(md("```ts\nconst a = `x` **b** <i>;\n  indented\n```"),
    '<pre class="md-pre"><code class="lang-ts">const a = `x` **b** &lt;i&gt;;\n  indented</code></pre>');
  assert.equal(md("```\n[[src/a.ts:1]] [x](https://e.com)\n```"), '<pre class="md-pre"><code>[[src/a.ts:1]] [x](https://e.com)</code></pre>');
  assert.equal(md("```\nnever closed"), '<pre class="md-pre"><code>never closed</code></pre>');
  assert.equal(md("````\n```\ninner\n```\n````"), '<pre class="md-pre"><code>```\ninner\n```</code></pre>');
});

test("quotes and GitHub alerts", () => {
  assert.equal(md("> said\n> twice"), '<blockquote class="md-quote"><p>said<br>twice</p></blockquote>');
  assert.equal(md("> - a\n> - b"), '<blockquote class="md-quote"><ul><li>a</li><li>b</li></ul></blockquote>');
  const alert = (tone, label, body) => `<div class="callout c-${tone}" role="note"><div class="callout-h"><span class="callout-l">${label}</span></div>${body ? `<div class="callout-b">${body}</div>` : ""}</div>`;
  assert.equal(md("> [!NOTE]\n> Read *this*."), alert("info", "Note", "<p>Read <em>this</em>.</p>"));
  assert.equal(md("> [!TIP]\n> t"), alert("tip", "Tip", "<p>t</p>"));
  assert.equal(md("> [!IMPORTANT]\n> i"), alert("insight", "Important", "<p>i</p>"));
  assert.equal(md("> [!WARNING]\n> w"), alert("warn", "Warning", "<p>w</p>"));
  assert.equal(md("> [!caution]\n> c"), alert("risk", "Caution", "<p>c</p>"));
  assert.equal(md("> [!WARNING]"), alert("warn", "Warning", ""));
  assert.equal(md("> [!BOGUS]\n> x"), '<blockquote class="md-quote"><p>[!BOGUS]<br>x</p></blockquote>');
});

test("pipe tables with a separator row, alignment, ragged rows", () => {
  assert.equal(md("| A | B |\n|---|:--:|\n| **1** | 2 |\n| 3 |"),
    '<div class="md-table"><table><thead><tr><th>A</th><th class="al-c">B</th></tr></thead><tbody>'
    + '<tr><td><strong>1</strong></td><td class="al-c">2</td></tr><tr><td>3</td><td class="al-c"></td></tr></tbody></table></div>');
  assert.equal(md("a | b\n--|--:\nc | d"), '<div class="md-table"><table><thead><tr><th>a</th><th class="al-r">b</th></tr></thead><tbody><tr><td>c</td><td class="al-r">d</td></tr></tbody></table></div>');
  assert.equal(md("| a | b |\n| c | d |"), "| a | b |\n| c | d |", "no separator row: not a table");
  assert.equal(md("| x \\| y | z |\n|---|---|"), '<div class="md-table"><table><thead><tr><th>x | y</th><th>z</th></tr></thead><tbody></tbody></table></div>');
});

test("small headings and rules; # and ## are never page headings", () => {
  assert.equal(md("### Why\ntext"), '<h4 class="md-h">Why</h4><p>text</p>');
  assert.equal(md("#### Sub ##\n\n---\n\nx"), '<h5 class="md-h">Sub</h5><hr><p>x</p>');
  assert.equal(md("# Big"), "# Big");
  assert.equal(md("## Big"), "## Big");
});

test("code-ref chips: [[path:line]] and [[path:line-end]]", () => {
  assert.equal(md("see [[src/queue.ts:42]]"), `see ${chip("src/queue.ts", 42)}`);
  assert.equal(inline("[[src/queue.ts:42-60]]"), chip("src/queue.ts", 42, 60));
  assert.equal(md("[[.github/workflows/e2e.yml:3]]"), chip(".github/workflows/e2e.yml", 3));
  assert.equal(md("[[my_file_name.ts:1]]"), chip("my_file_name.ts", 1), "underscores in a path are not emphasis");
  assert.equal(md("`[[src/a.ts:1]]`"), "<code>[[src/a.ts:1]]</code>", "no chip inside code");
  for (const bad of ["[[../etc/passwd:1]]", "[[src/../x.ts:1]]", "[[/etc/passwd:1]]", "[[./a.ts:1]]", "[[a//b.ts:1]]", "[[a.ts:0]]",
    "[[a.ts:9-3]]", "[[a.ts:1-300]]", "[[a b.ts:1]]", "[[C:\\x:1]]", "[[a.ts]]", "[[https://e.com/x:1]]"]) {
    assert.equal(md(bad), inline(bad), bad);
    assert.ok(!md(bad).includes("ref-chip"), `no chip for ${bad}`);
  }
});

test("XSS: raw HTML, unsafe links and attribute injection stay inert in every construct", () => {
  const evil = ["<img src=x onerror=alert(1)>", "<script>alert(1)</script>", '"><svg onload=alert(1)>'];
  for (const e of evil) {
    for (const wrap of [(x) => x, (x) => `- ${x}\n- b`, (x) => `> ${x}`, (x) => `> [!NOTE]\n> ${x}`, (x) => `| ${x} | b |\n|---|---|\n| ${x} | c |`, (x) => `### ${x}`, (x) => "```\n" + x + "\n```", (x) => `a\n\n${x}`]) {
      const out = md(wrap(e));
      assert.ok(!/<(img|script|svg)\b/i.test(out), `tag survived: ${out}`);
      assert.ok(!/<[^>]*\son\w+=/i.test(out), `handler attribute inside a tag: ${out}`);
    }
  }
  assert.equal(md("- [x](javascript:alert(1))"), "<ul><li>[x](javascript:alert(1))</li></ul>");
  assert.equal(md("> [x](data:text/html,hi)"), '<blockquote class="md-quote"><p>[x](data:text/html,hi)</p></blockquote>');
  // A ref chip never lets a quote or angle bracket into its attributes.
  for (const inj of ['[[a" onclick="alert(1):1]]', "[[a'onmouseover=x:1]]", "[[a<b>.ts:1]]", '[[x.ts:1" data-x="]]', "[[a&quot;b:1]]"]) {
    const out = md(inj);
    assert.ok(!out.includes("ref-chip"), `chip rendered for ${inj}: ${out}`);
    assert.ok(!/<[^>]*\son\w+=/i.test(out), out);
  }
  assert.equal(md("```js\" onmouseover=\"x\n```").includes('class="lang-js"'), false, "a fence info string with quotes is not a fence");
});
