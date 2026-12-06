/* Shared helpers for the real-browser regression tests (puppeteer-core + any Chromium). */
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function browserPath() {
  if (process.env.CHROME_PATH) return { exe: process.env.CHROME_PATH, args: [] };
  try { const m = await import('@sparticuz/chromium'); const c = m.default; return { exe: await c.executablePath(), args: c.args.filter(a => !['--single-process', '--no-zygote'].includes(a)) }; }
  catch (e) { throw new Error('Set CHROME_PATH to a Chrome/Chromium binary (or npm i @sparticuz/chromium).'); }
}
export async function launch(w = 1366, h = 768, extra = {}) {
  const puppeteer = (await import('puppeteer-core')).default;
  const { exe, args } = await browserPath();
  const b = await puppeteer.launch({ executablePath: exe, headless: 'shell', args: [...args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required'], defaultViewport: { width: w, height: h, ...extra } });
  const p = await b.newPage(); const issues = [];
  if (process.env.NOVIDEO) { await p.setRequestInterception(true); p.on('request', q => /persona-3-reload|\.webm/.test(q.url()) ? q.abort('blockedbyclient') : q.continue()); }   // isolate app cost from video decode cost
  p.on('console', m => { if (process.env.NOVIDEO && /ERR_BLOCKED_BY_CLIENT|persona-3-reload|\.webm/.test(m.text())) return; if (['error', 'warning'].includes(m.type())) issues.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', e => issues.push('PAGEERROR: ' + e.message));
  p.on('requestfailed', r => !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test((r.failure() || {}).errorText || '') && issues.push('REQFAILED: ' + r.url() + ' ' + ((r.failure() || {}).errorText)));
  p.on('response', r => { if (r.status() >= 400) issues.push('HTTP ' + r.status() + ': ' + r.url()); });
  if (process.env.DEBUG_NAV) { const t0 = Date.now(); p.on('framenavigated', f => { if (f === p.mainFrame()) console.log(`   [nav +${Date.now() - t0}ms] ${f.url()}`); }); }
  return { b, p, issues };
}
export async function login(p, B, user = 'demo', pw = 'Velvet-Blue-2024!') {
  await p.goto(B + '/accounts/login/'); await p.type('#id_username', user); await p.type('#id_password', pw);
  await Promise.all([p.waitForNavigation(), p.click('.authbox button[type=submit]')]);
}
export function reporter() {
  const R = [];
  const ck = (name, ok, detail = '') => { R.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : '')); };
  const summary = issues => {
    const f = R.filter(r => !r.ok).length;
    console.log(`\n${R.length - f}/${R.length} checks passed, ${f} failed; browser console/network issues: ${issues.length}`);
    issues.slice(0, 15).forEach(i => console.log('  ! ' + i));
    return f + issues.length;
  };
  return { ck, summary, R };
}

/* Wait until every GSAP tween has finished (screenshots must show the settled layout, not a mid-animation frame). */
export async function settle(p, ms = 25000) {
  await p.waitForFunction(() => !window.gsap || window.gsap.globalTimeline.getChildren(true, true, false).filter(t => t.isActive()).length === 0, { timeout: ms, polling: 250 }).catch(() => {});
  await sleep(800);
}
