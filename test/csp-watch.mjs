// Collects Content-Security-Policy violations on a Playwright page: the page's own
// securitypolicyviolation events (from an init script, which the CSP does not block) and the
// console lines Chromium writes for a refused load or script. Call before page.goto.
//   const csp = await watchCsp(page); … assert.deepEqual(await csp(), []);
export async function watchCsp(page) {
  const seen = [];
  page.on("console", (m) => { if (/Content Security Policy|Refused to (load|execute|frame|apply|connect)/i.test(m.text())) seen.push("console: " + m.text()); });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window.__cspViolations = window.__cspViolations || []).push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`);
    });
  });
  return async () => seen.concat(await page.evaluate(() => window.__cspViolations || []).catch(() => []));
}
