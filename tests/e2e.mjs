// Test de bout en bout : fausse XELIBANK + 3 faux marchands, dans Chromium.
// Lancer :  node tests/e2e.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = readFileSync(path.join(dir, '..', 'xeli-turbo.user.js'), 'utf8');
const CARD = { name: 'Xelito Belek', number: '5355 8812 3456 7890', expiry: '03/28', cvv: '417' };

// Faux Tampermonkey : stockage partagé entre tous les onglets/iframes
const GM_SHIM = `(() => {
  const store = {}; const L = {};
  const clone = (v) => v === undefined ? v : JSON.parse(JSON.stringify(v));
  window.__gmNotify = (k, n) => { const o = store[k]; if (n === undefined) delete store[k]; else store[k] = n; (L[k] || []).forEach((fn) => fn(k, o, n, true)); };
  window.GM_getValue = (k, d) => (k in store ? clone(store[k]) : d);
  window.GM_setValue = (k, v) => { const o = store[k]; store[k] = clone(v); window.__gmSet(k, JSON.stringify(v)); setTimeout(() => (L[k] || []).forEach((fn) => fn(k, o, clone(v), false))); };
  window.GM_deleteValue = (k) => { delete store[k]; window.__gmSet(k, null); };
  window.GM_listValues = () => Object.keys(store);
  window.GM_addValueChangeListener = (k, fn) => { (L[k] = L[k] || []).push(fn); };
  window.GM_registerMenuCommand = () => {};
})();`;

let T_END = 0;
const months = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${String(i + 1).padStart(2, '0')}</option>`).join('');
const years = Array.from({ length: 11 }, (_, i) => `<option value="${2026 + i}">${2026 + i}</option>`).join('');
const PAGES = {
  'xelibank.com/': () => `<!doctype html><html><body><h1>Fausse XELIBANK</h1><div id="card"></div><script>
    (async () => {
      const st = await (await fetch('/api/state')).json();
      const ws = new WebSocket('wss://xelibank.com/api/socket');
      ws.onmessage = (e) => { const m = JSON.parse(e.data);
        if (m.type === 'state' && m.state.canReveal) setTimeout(async () => { // le vrai site attend la fin de son animation
          const r = await fetch('/api/reveal', { method: 'POST', body: JSON.stringify({ roundId: m.state.id }) });
          document.getElementById('card').textContent = 'site: ' + r.status; }, 1500); };
    })();</script></body></html>`,
  // Marchand 1 : menus déroulants mois/année, CVC dans une iframe d'un autre domaine
  'shop-one.test/checkout': () => `<!doctype html><html><body><h2>Shop One</h2>
    <form onsubmit="event.preventDefault()">
      <input name="phone" placeholder="Téléphone">
      <label for="cn">Numéro de carte</label><input id="cn" autocomplete="cc-number" placeholder="1234 1234 1234 1234">
      <label>Mois d'expiration <select id="mm" name="expMonth"><option value="">Mois</option>${months}</select></label>
      <label>Année d'expiration <select id="yy" name="expYear"><option value="">Année</option>${years}</select></label>
      <input id="nm" name="cardholder" placeholder="Nom du titulaire">
      <iframe src="https://psp-one.test/cvc" style="height:40px"></iframe>
      <button type="button">Appliquer le code promo</button>
      <button type="submit" id="pay">Payer 49,99 €</button>
    </form><script>
      addEventListener('message', (e) => { if (e.data && e.data.cvc !== undefined) window.__cvc = e.data.cvc; });
      document.getElementById('pay').onclick = () => { window.__paid = { t: Date.now(), cn: cn.value, mm: mm.value, yy: yy.value, nm: nm.value, cvc: window.__cvc }; };
    </script></body></html>`,
  'psp-one.test/cvc': () => `<!doctype html><html><body><input name="cvc" placeholder="CVC" oninput="parent.postMessage({cvc:this.value},'*')"></body></html>`,
  // Marchand 2 : numéro dans une iframe (style Adyen), date avec masque "MM / AA", bouton désactivé tant que tout n'est pas valide
  'shop-two.test/paiement': () => `<!doctype html><html><body><h2>Shop Two</h2>
    <iframe src="https://psp-two.test/number" style="height:40px"></iframe>
    <input id="exp" placeholder="MM / AA" maxlength="7">
    <input id="cvv" name="securityCode" placeholder="Cryptogramme visuel" maxlength="3">
    <button id="go" disabled>Valider et payer</button>
    <script>
      let num = '';
      const d = (s) => s.replace(/\\D/g, '');
      const ok = () => { go.disabled = !(num.length === 16 && d(exp.value).length === 4 && cvv.value.length === 3); };
      exp.addEventListener('input', () => { const v = d(exp.value).slice(0, 4); exp.value = v.length > 2 ? v.slice(0, 2) + ' / ' + v.slice(2) : v; ok(); });
      cvv.addEventListener('input', ok);
      addEventListener('message', (e) => { if (e.data && e.data.num !== undefined) { num = e.data.num; ok(); } });
      go.onclick = () => { window.__paid = { t: Date.now(), num, exp: exp.value, cvv: cvv.value }; };
    </script></body></html>`,
  'psp-two.test/number': () => `<!doctype html><html><body><input data-fieldtype="encryptedCardNumber" autocomplete="off" oninput="parent.postMessage({num:this.value.replace(/\\D/g,'')},'*')"></body></html>`,
  // Marchand 3 : en mode TEST, doit remplir mais ne JAMAIS cliquer
  'shop-three.test/pay': () => `<!doctype html><html><body><h2>Shop Three</h2>
    <input id="a" autocomplete="cc-number"><input id="b" autocomplete="cc-exp" placeholder="MM/AA"><input id="c" autocomplete="cc-csc">
    <button id="p">Payer maintenant</button><script>p.onclick = () => { window.__paid = 1; };</script></body></html>`,
};

const browser = await chromium.launch();
const ctx = await browser.newContext();
const master = {};
await ctx.exposeBinding('__gmSet', async (src, k, v) => {
  const val = v == null ? undefined : JSON.parse(v);
  if (val === undefined) delete master[k]; else master[k] = val;
  for (const p of ctx.pages()) for (const f of p.frames()) {
    if (f === src.frame) continue;
    f.evaluate(([k, n]) => window.__gmNotify && window.__gmNotify(k, n), [k, val]).catch(() => {});
  }
});
await ctx.addInitScript({ content: GM_SHIM + '\n' + SCRIPT });

await ctx.route('**/*', async (route) => {
  const u = new URL(route.request().url());
  const key = u.host + u.pathname;
  if (u.host === 'xelibank.com' && u.pathname === '/api/state') {
    return route.fulfill({ json: { state: { id: 'r2', day: 2, phase: 'battle', choice: 'keep', canReveal: false, startedAt: T_END - 60000, endsAt: T_END, serverNow: Date.now(), nextStart: null } } });
  }
  if (u.host === 'xelibank.com' && u.pathname === '/api/reveal') {
    if (Date.now() < T_END + 250) return route.fulfill({ status: 403, json: { error: 'pas encore' } });
    return route.fulfill({ json: CARD, headers: { 'X-Card-Version': '1' } });
  }
  if (PAGES[key]) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGES[key]() });
  return route.fulfill({ status: 404, body: '' });
});
await ctx.routeWebSocket('wss://xelibank.com/api/socket', (ws) => {
  setTimeout(() => ws.send(JSON.stringify({ type: 'state', state: { id: 'r2', day: 2, phase: 'keep', choice: 'keep', canReveal: true, endsAt: T_END, serverNow: Date.now() } })), Math.max(0, T_END + 400 - Date.now()));
});

T_END = Date.now() + 9000;
const shops = [['https://shop-one.test/checkout', 'real'], ['https://shop-two.test/paiement', 'real'], ['https://shop-three.test/pay', 'test']];
const pages = [];
for (const [url, mode] of shops) {
  const p = await ctx.newPage();
  await p.goto(url);
  await p.evaluate((m) => sessionStorage.setItem('xt:mode', m), mode);
  await p.reload();
  pages.push(p);
}
const xeli = await ctx.newPage();
await xeli.goto('https://xelibank.com/');
await xeli.waitForTimeout(Math.max(0, T_END - Date.now()) + 3500);

const res = [];
for (const p of pages) res.push(await p.evaluate(() => window.__paid ?? null));
const filled3 = await pages[2].evaluate(() => [a.value, b.value, c.value]);
await xeli.screenshot({ path: path.join(dir, 'xeli-panel.png') });
await pages[1].screenshot({ path: path.join(dir, 'shop-two.png') });

// Chronologie
let all = [];
for (const [k, v] of Object.entries(master)) if (k.startsWith('log:')) all = all.concat(v);
all.sort((a, b) => a.t - b.t);
const tEnd = T_END;
console.log('\n──── Journal (t = ms après la fin du vote) ────');
for (const e of all) {
  if (e.t < tEnd - 2000) continue;
  console.log(`${String(Math.round(e.t - tEnd)).padStart(6)}  ${e.lv.padEnd(4)} [${e.host}${e.f.includes('iframe') ? ' iframe' : ''}] ${e.ev}`);
}
console.log('\n──── Résultats ────');
const check = (name, cond, extra) => { console.log(`${cond ? 'OK ' : 'ÉCHEC'}  ${name}`, extra ?? ''); if (!cond) process.exitCode = 1; };
const [p1, p2, p3] = res;
check('Shop One payé avec les bonnes valeurs', p1 && p1.cn.replace(/\D/g, '') === '5355881234567890' && p1.mm === '3' && p1.yy === '2028' && p1.cvc === '417' && p1.nm === 'Xelito Belek', p1 && { ...p1, msApresFinVote: p1.t - tEnd });
check('Shop Two payé (iframe numéro + date masquée + bouton activé)', p2 && p2.num === '5355881234567890' && p2.exp === '03 / 28' && p2.cvv === '417', p2 && { ...p2, msApresFinVote: p2.t - tEnd });
check('Shop Three (TEST) rempli mais PAS cliqué', p3 === null && filled3[0].replace(/\D/g, '') === '5355881234567890' && filled3[1].replace(/\D/g, '') === '0328' && filled3[2] === '417', filled3);
const leaked = JSON.stringify(all).includes('5355881234567890') || JSON.stringify(all).includes('5355 8812 3456 7890') || /"417"/.test(JSON.stringify(all));
check('Aucun numéro complet ni CVV dans le journal', !leaked);
await browser.close();
