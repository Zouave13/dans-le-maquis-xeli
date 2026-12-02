// ==UserScript==
// @name         Xeli Turbo
// @namespace    https://github.com/zouave13/dans-le-maquis-xeli
// @version      1.0.0
// @description  XELIBANK : récupère la carte dès que le serveur la donne, la diffuse aux onglets de paiement armés, remplit et clique sur Payer. Journal détaillé.
// @match        *://*/*
// @exclude      *://challenges.cloudflare.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
  'use strict';

  // ───────────────────────── RÉGLAGES ─────────────────────────
  const CFG = {
    // Côté XELIBANK
    revealProbe: true,      // tenter /api/reveal dès la fin des 60 s, sans attendre le signal du serveur
    probeEveryMs: 300,      // intervalle entre deux tentatives pendant la sonde
    probeForMs: 12000,      // durée max de la sonde
    revealRetryMs: 150,     // nouvel essai si le serveur dit "carte dispo" mais la requête échoue
    revealRetryMax: 30,
    // Côté marchands
    payMaxWaitMs: 1500,     // attente max que tous les champs (y compris iframes) soient remplis avant de cliquer
    paySettleMs: 80,        // petite pause après remplissage, le temps que le site valide les champs
    postPayWatchMs: 60000,  // surveillance (messages, 3-D Secure, URL) après le clic sur Payer
    cardMaxAgeMs: 10 * 60 * 1000, // une carte plus vieille que ça est ignorée
  };
  const VERSION = '1.0.0';

  // ───────────────────────── OUTILS ─────────────────────────
  const IS_TOP = (() => { try { return window.top === window.self; } catch { return false; } })();
  const HOST = location.hostname;
  const IS_XELI = /(^|\.)xelibank\.com$/i.test(HOST);
  const FID = Math.random().toString(36).slice(2, 7);
  const T0 = Date.now();
  const now = () => performance.timeOrigin + performance.now();
  const hms = (t) => {
    const d = new Date(t);
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  };
  const digits = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const last4 = (n) => digits(n).slice(-4);
  const onReady = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn());
  const ss = {
    get(k) { try { return sessionStorage.getItem('xt:' + k); } catch { return null; } },
    set(k, v) { try { v == null ? sessionStorage.removeItem('xt:' + k) : sessionStorage.setItem('xt:' + k, v); } catch { /* iframe sandbox */ } },
  };

  // Masquage : jamais de numéro complet ni de CVV dans le journal, ni d'e-mail.
  const PAN_RE = /\b(?:\d[ -]?){12,18}\d\b/g;
  function maskStr(s) {
    return s
      .replace(PAN_RE, (m) => '••••' + digits(m).slice(-4))
      .replace(/("(?:cvv|cvc|csc|cvn|securityCode|security_code|cryptogram)"\s*:\s*)"?\d{3,4}"?/gi, '$1"***"')
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
  }
  function mask(v, depth = 0) {
    if (v == null) return v;
    if (typeof v === 'string') return maskStr(v.length > 4000 ? v.slice(0, 4000) + '…[tronqué]' : v);
    if (typeof v !== 'object' || depth > 6) return v;
    if (Array.isArray(v)) return v.slice(0, 200).map((x) => mask(x, depth + 1));
    const o = {};
    for (const k of Object.keys(v)) o[k] = /^(cvv|cvc|csc|cvn|securityCode)$/i.test(k) ? '***' : mask(v[k], depth + 1);
    return o;
  }

  // ───────────────────────── JOURNAL ─────────────────────────
  const LOG_KEY = `log:${new Date(T0).toISOString()}:${HOST}:${FID}`;
  const logs = [];
  let persist = IS_XELI; // les autres pages ne sauvegardent leur journal que si elles participent
  let flushTimer = null;
  function log(ev, data, lv = 'info') {
    const t = now();
    const e = { t: Math.round(t * 10) / 10, h: hms(t), host: HOST, f: FID + (IS_TOP ? '' : ' iframe'), ev, lv };
    if (data !== undefined) e.d = mask(data);
    logs.push(e);
    if (logs.length > 6000) logs.splice(0, 1000);
    if (!persist && logs.length > 300) logs.splice(0, 100);
    try { (lv === 'err' || lv === 'warn' ? console.warn : console.log)('[XeliTurbo]', e.h, ev, e.d === undefined ? '' : e.d); } catch { /* */ }
    if (persist) scheduleFlush();
  }
  function scheduleFlush() { if (!flushTimer) flushTimer = setTimeout(flush, 400); }
  function flush() { clearTimeout(flushTimer); flushTimer = null; try { GM_setValue(LOG_KEY, logs); } catch { /* */ } }
  function enablePersist(reason) {
    if (persist) return;
    persist = true;
    log('journal activé pour cette page', { reason, url: location.href.split('?')[0] });
  }
  addEventListener('pagehide', () => { if (persist) flush(); });

  function exportLogs() {
    flush();
    let all = [];
    for (const k of GM_listValues()) {
      if (!k.startsWith('log:')) continue;
      const arr = GM_getValue(k, []);
      if (Array.isArray(arr)) all = all.concat(arr);
    }
    all.sort((a, b) => a.t - b.t);
    const icon = { err: '❌', warn: '⚠️', ok: '✅', info: '  ' };
    const lines = all.map((e) => `${e.h} ${icon[e.lv] || '  '} [${e.host} ${e.f}] ${e.ev}${e.d !== undefined ? ' ' + JSON.stringify(e.d) : ''}`);
    const head = [
      `Xeli Turbo v${VERSION} — journal exporté le ${new Date().toString()}`,
      `Navigateur : ${navigator.userAgent}`,
      `Réglages : ${JSON.stringify(CFG)}`,
      `${all.length} événements`, '', '',
    ].join('\n');
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`;
    download(`xeli-journal-${stamp}.txt`, head + lines.join('\n'));
  }
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = name;
    (document.body || document.documentElement).appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  }
  function clearLogs() {
    for (const k of GM_listValues()) if (k.startsWith('log:')) GM_deleteValue(k);
    logs.length = 0;
    log('journal vidé');
  }
  function pruneOld() {
    const limit = Date.now() - 10 * 24 * 3600e3;
    for (const k of GM_listValues()) {
      if (k.startsWith('log:')) { const ts = Date.parse(k.slice(4, 28)); if (ts && ts < limit) GM_deleteValue(k); }
      if (k.startsWith('tab:')) { const v = GM_getValue(k, null); if (!v || Date.now() - (v.t || 0) > 3600e3) GM_deleteValue(k); }
    }
  }

  // Injection d'un script dans le "monde" de la page (pour lire le réseau du site)
  function injectPage(fn, arg) {
    const run = () => {
      try {
        const s = document.createElement('script');
        s.textContent = `(${fn})(${JSON.stringify(arg == null ? null : arg)});`;
        (document.head || document.documentElement).appendChild(s);
        s.remove();
      } catch { /* CSP */ }
    };
    if (document.documentElement) run();
    else new MutationObserver((_, mo) => { if (document.documentElement) { mo.disconnect(); run(); } }).observe(document, { childList: true });
  }

  // ───────────────────────── PANNEAU (UI) ─────────────────────────
  const CSS_BASE = `
    :host{all:initial}
    .p{position:fixed;z-index:2147483647;font:12px/1.35 -apple-system,BlinkMacSystemFont,Helvetica,Arial,sans-serif;color:#eee;background:rgba(18,18,22,.94);border:1px solid #444;border-radius:10px;padding:8px 10px;box-shadow:0 6px 24px rgba(0,0,0,.45);width:290px}
    .h{display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:4px}
    .min{cursor:pointer;background:none;border:none;color:#aaa;font-size:14px}
    .row{margin:4px 0}
    .big{font-size:15px;font-weight:800}
    .red{color:#ff5a5a}.green{color:#4cd964}.orange{color:#ffb340}.grey{color:#999}
    button.b{cursor:pointer;border:1px solid #555;background:#2a2a30;color:#eee;border-radius:6px;padding:4px 7px;margin:2px 2px 2px 0;font:inherit}
    button.b:hover{background:#3a3a42}
    button.on{background:#0a84ff;border-color:#0a84ff;color:#fff}
    button.real.on{background:#e0242c;border-color:#e0242c}
    .card{font-family:Menlo,monospace;font-size:15px;background:#000;padding:6px;border-radius:6px;margin:4px 0;user-select:all}
    .tabs div{border-top:1px solid #333;padding:3px 0}
    .alert{background:#e0242c;color:#fff;font-weight:800;font-size:16px;text-align:center;padding:8px;border-radius:6px;margin:4px 0;animation:bl 1s infinite}
    @keyframes bl{50%{opacity:.6}}
    .hid .body{display:none}
  `;
  function makePanel(pos) {
    const host = document.createElement('div');
    host.setAttribute('data-xeli-turbo', '1');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS_BASE}</style><div class="p" style="${pos}"><div class="h"><span>⚡ Xeli Turbo <span class="grey">v${VERSION}</span></span><button class="min" title="Réduire">–</button></div><div class="body"></div></div>`;
    const panel = root.querySelector('.p');
    root.querySelector('.min').onclick = () => panel.classList.toggle('hid');
    (document.body || document.documentElement).appendChild(host);
    return { host, root, body: root.querySelector('.body') };
  }
  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'onclick') e.onclick = v; else if (k === 'class') e.className = v; else e.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) e.append(k.nodeType ? k : String(k));
    return e;
  }

  // ════════════════════════════════════════════════════════════
  //  PARTIE 1 — XELIBANK
  // ════════════════════════════════════════════════════════════

  // Ce code tourne DANS la page XELIBANK (même contexte que le site).
  // Il écoute le WebSocket et les réponses /api/*, et appelle /api/reveal
  // à la milliseconde où la carte devient disponible.
  function xeliPageHook(cfg) {
    if (window.__xtHook) return;
    window.__xtHook = 1;
    try { document.documentElement.setAttribute('data-xt-hook', '1'); } catch (e) { /* */ }
    const P = () => performance.timeOrigin + performance.now();
    const emit = (kind, data) => {
      try { document.dispatchEvent(new CustomEvent('xt-page', { detail: JSON.stringify(Object.assign({ kind, t: P() }, data || {})) })); } catch (e) { /* */ }
    };
    const origFetch = window.fetch.bind(window);
    const OrigWS = window.WebSocket;
    let offset = null; // horloge serveur - horloge locale
    const rounds = {};
    let lastCardKey = '';

    function handleCard(card, version, source, roundId, ms) {
      if (!card || typeof card !== 'object' || !card.number) { emit('card-bad', { source, keys: card && typeof card === 'object' ? Object.keys(card) : String(card).slice(0, 80) }); return; }
      const key = [card.number, card.expiry, card.cvv, version].join('|');
      if (key === lastCardKey) return;
      lastCardKey = key;
      emit('card', { card, version, source, roundId, ms });
    }

    async function reveal(roundId, why, attempt) {
      const r = rounds[roundId] || (rounds[roundId] = {});
      if (r.done || r.inflight) return;
      r.inflight = true;
      r.attempts = (r.attempts || 0) + 1;
      const t0 = performance.now();
      let retry = false;
      try {
        const res = await origFetch('/api/reveal', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roundId }), cache: 'no-store', credentials: 'same-origin',
        });
        const ms = Math.round(performance.now() - t0);
        const txt = await res.text();
        if (res.ok) {
          let card = null;
          try { card = JSON.parse(txt); } catch (e) { /* */ }
          r.done = true;
          emit('reveal-ok', { why, attempt: r.attempts, ms, status: res.status });
          handleCard(card, Number(res.headers.get('X-Card-Version')) || 1, 'xt:' + why, roundId, ms);
        } else {
          emit('reveal-fail', { why, attempt: r.attempts, ms, status: res.status, body: txt.slice(0, 300), retryAfter: res.headers.get('Retry-After') });
          if (res.status === 429) r.rateLimited = true;
          retry = r.canReveal && !r.rateLimited;
        }
      } catch (e) {
        emit('reveal-error', { why, attempt: r.attempts, err: String(e) });
        retry = r.canReveal;
      } finally {
        r.inflight = false;
      }
      if (retry && !r.done && r.attempts < cfg.revealRetryMax) setTimeout(() => reveal(roundId, 'retry'), cfg.revealRetryMs);
    }

    function probe(id) {
      const r = rounds[id];
      if (!r || r.done || r.rateLimited) return;
      if (r.choice && r.choice !== 'keep') { emit('probe-stop', { why: 'pas voté Recevoir', choice: r.choice }); return; }
      if (P() - r.probeStart > cfg.probeForMs) { emit('probe-stop', { why: 'délai dépassé' }); return; }
      reveal(id, 'sonde');
      setTimeout(() => probe(id), cfg.probeEveryMs);
    }

    function onState(st, src) {
      if (!st || typeof st !== 'object' || !st.id) return;
      if (typeof st.serverNow === 'number' && st.serverNow > 0) offset = st.serverNow - Date.now();
      const r = rounds[st.id] || (rounds[st.id] = {});
      const changed = r.phase !== st.phase || r.canReveal !== !!st.canReveal || r.choice !== st.choice || r.endsAt !== st.endsAt;
      Object.assign(r, { phase: st.phase, endsAt: st.endsAt, choice: st.choice, canReveal: !!st.canReveal });
      if (changed) {
        emit('state', {
          src, id: st.id, day: st.day, phase: st.phase, choice: st.choice, canReveal: !!st.canReveal,
          startedAt: st.startedAt, endsAt: st.endsAt, resultAt: st.resultAt, nextStart: st.nextStart, seatAt: st.seatAt,
          keep: st.keep, give: st.give, ownClicks: st.ownClicks, balance: st.balance, amountCents: st.amountCents,
          serverNow: st.serverNow, offset,
        });
      }
      if (r.canReveal && !r.done) reveal(st.id, 'serveur:canReveal');
      if (cfg.revealProbe && st.phase === 'battle' && typeof st.endsAt === 'number' && !r.probeScheduled) {
        r.probeScheduled = true;
        const localEnd = st.endsAt - (offset || 0);
        const wait = Math.max(0, localEnd - Date.now());
        emit('probe-scheduled', { inMs: wait, localEnd });
        setTimeout(() => { r.probeStart = P(); probe(st.id); }, wait);
      }
    }

    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      const p = origFetch(input, init);
      if (url.indexOf('/api/') === -1) return p;
      const t0 = performance.now();
      let path = url;
      try { path = new URL(url, location.href).pathname; } catch (e) { /* */ }
      const method = ((init && init.method) || 'GET').toUpperCase();
      p.then(async (res) => {
        const ms = Math.round(performance.now() - t0);
        emit('fetch', { path, method, status: res.status, ms });
        if (!res.ok) return;
        if (/\/api\/state$/.test(path)) {
          try { const j = await res.clone().json(); onState(j && j.state ? j.state : j, 'http'); } catch (e) { /* */ }
        } else if (/\/api\/reveal$/.test(path)) {
          try { handleCard(await res.clone().json(), Number(res.headers.get('X-Card-Version')) || 1, 'site', null, ms); } catch (e) { /* */ }
        }
      }, (e) => emit('fetch-error', { path, err: String(e) }));
      return p;
    };

    function XTWebSocket(url, protocols) {
      const ws = protocols === undefined ? new OrigWS(url) : new OrigWS(url, protocols);
      let path = '';
      try { path = new URL(url, location.href).pathname; } catch (e) { /* */ }
      const tag = path.replace('/api/', '');
      ws.addEventListener('open', () => emit('ws', { path: tag, ev: 'ouvert' }));
      ws.addEventListener('close', (e) => emit('ws', { path: tag, ev: 'fermé', code: e.code, clean: e.wasClean }));
      if (tag === 'chat') return ws;
      // Notre écouteur est posé AVANT celui du site : on réagit avant même l'animation.
      ws.addEventListener('message', (ev) => {
        if (typeof ev.data !== 'string' || ev.data.charAt(0) !== '{') return;
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.type === 'state') onState(m.state, 'ws');
        else if (m.type === 'ledger') emit('ledger', { m });
        else if (m.type !== 'pong') emit('ws-msg', { path: tag, type: m.type, m: m.type === 'seat' || m.type === 'calendar' ? m : undefined });
      });
      return ws;
    }
    XTWebSocket.prototype = OrigWS.prototype;
    ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach((k) => { XTWebSocket[k] = OrigWS[k]; });
    window.WebSocket = XTWebSocket;
    emit('hook-ready', {});
  }

  function xeliMain() {
    let status = GM_getValue('xstatus', {}) || {};
    let statusTimer = null;
    const setStatus = (patch) => {
      status = Object.assign({}, status, patch, { t: Date.now() });
      if (!statusTimer) statusTimer = setTimeout(() => { statusTimer = null; GM_setValue('xstatus', status); }, 60);
    };

    if (IS_TOP) pruneOld();
    log('démarrage sur XELIBANK', { version: VERSION, url: location.href, cadre: IS_TOP ? 'principal' : 'iframe', ua: navigator.userAgent });
    injectPage(xeliPageHook, CFG);

    let endLocal = null;
    document.addEventListener('xt-page', (e) => {
      let d;
      try { d = JSON.parse(e.detail); } catch { return; }
      switch (d.kind) {
        case 'hook-ready':
          log('espion réseau installé dans la page', undefined, 'ok');
          break;
        case 'state': {
          if (typeof d.endsAt === 'number') endLocal = d.endsAt - (d.offset || 0);
          const lv = d.phase === 'battle' && d.choice !== 'keep' ? 'warn' : 'info';
          log(`état du tour : ${d.phase}${d.canReveal ? ' — CARTE DISPONIBLE' : ''}`, d, d.canReveal ? 'ok' : lv);
          setStatus({
            id: d.id, day: d.day, phase: d.phase, choice: d.choice, canReveal: d.canReveal,
            endsLocal: endLocal, nextLocal: d.nextStart ? d.nextStart - (d.offset || 0) : null,
            keep: d.keep, give: d.give, balance: d.balance, amountCents: d.amountCents, offset: d.offset,
          });
          break;
        }
        case 'card': {
          const c = d.card;
          const payload = {
            seq: Date.now(), number: c.number, expiry: c.expiry, cvv: c.cvv, name: c.name || '',
            version: d.version, source: d.source, roundId: d.roundId, tCard: d.t, test: false,
          };
          GM_setValue('card', payload);
          log('🎉 CARTE REÇUE ET ENVOYÉE AUX ONGLETS', {
            source: d.source, version: d.version, requeteMs: d.ms, fin: '••••' + last4(c.number), expiry: c.expiry, nom: c.name,
            msApresFinDuVote: endLocal ? Math.round(d.t - endLocal) : null, champs: Object.keys(c),
          }, 'ok');
          setStatus({ cardAt: d.t });
          break;
        }
        case 'card-bad': log('réponse carte inattendue', d, 'err'); break;
        case 'reveal-ok': log('reveal OK', d, 'ok'); break;
        case 'reveal-fail': log('reveal refusé', d, d.why === 'sonde' ? 'info' : 'warn'); break;
        case 'reveal-error': log('reveal erreur réseau', d, 'err'); break;
        case 'probe-scheduled': log('sonde programmée à la fin du vote', d); break;
        case 'probe-stop': log('sonde arrêtée', d, 'warn'); break;
        case 'ledger': log('transactions (ledger)', d.m); break;
        case 'fetch': if (!/\/api\/state$/.test(d.path) || d.status !== 200) log('requête ' + d.path, d, d.status >= 400 ? 'warn' : 'info'); break;
        default: log(d.kind, d);
      }
    });

    if (IS_TOP) onReady(buildXeliPanel);
  }

  function buildXeliPanel() {
    const { body } = makePanel('top:8px;right:8px');
    const vote = el('div');
    const timer = el('div', { class: 'row' });
    const cardBox = el('div');
    const tabsBox = el('div', { class: 'row tabs' });
    const btns = el('div', { class: 'row' },
      el('button', { class: 'b', onclick: rehearse, title: 'Envoie une FAUSSE carte (4111…) : les onglets remplissent mais ne cliquent jamais.' }, '🧪 Répétition'),
      el('button', { class: 'b', onclick: exportLogs }, '📥 Journal'),
      el('button', { class: 'b', onclick: () => { if (confirm('Vider tout le journal Xeli Turbo ?')) clearLogs(); } }, '🗑️'),
    );
    body.append(vote, timer, cardBox, tabsBox, btns);

    let st = GM_getValue('xstatus', {}) || {};
    GM_addValueChangeListener('xstatus', (k, o, n) => { st = n || {}; });
    let card = GM_getValue('card', null);
    GM_addValueChangeListener('card', (k, o, n) => { card = n; renderCard(); });

    function renderCard() {
      cardBox.textContent = '';
      if (!card || Date.now() - card.seq > CFG.cardMaxAgeMs) return;
      const copy = (txt, label) => el('button', { class: 'b', onclick: () => navigator.clipboard.writeText(txt).catch(() => { /* */ }) }, label);
      const e = card.expiry || '';
      cardBox.append(
        el('div', { class: 'row ' + (card.test ? 'orange' : 'green') }, card.test ? '🧪 Fausse carte (répétition)' : `💳 Carte reçue à ${hms(card.tCard || card.seq)}`),
        el('div', { class: 'card' }, card.number, el('br'), `${e}   CVV ${card.cvv}`, el('br'), card.name || ''),
        el('div', {}, copy(digits(card.number), 'Copier n°'), copy(e, 'Copier date'), copy(card.cvv, 'Copier CVV')),
      );
    }
    renderCard();

    function renderTabs() {
      tabsBox.textContent = '';
      const list = GM_listValues().filter((k) => k.startsWith('tab:')).map((k) => GM_getValue(k, null)).filter((v) => v && Date.now() - v.t < 15 * 60e3);
      const armed = list.filter((v) => v.mode !== 'off');
      tabsBox.append(el('div', { class: armed.some((v) => v.mode === 'real') ? '' : 'orange' },
        armed.length ? `Onglets armés : ${armed.filter((v) => v.mode === 'real').length} en RÉEL, ${armed.filter((v) => v.mode === 'test').length} en TEST` : '⚠️ Aucun onglet de paiement armé'));
      for (const v of armed) {
        const f = v.groups || [];
        const ok = (g) => (f.includes(g) ? '✅' : '❌');
        tabsBox.append(el('div', {},
          el('b', { class: v.mode === 'real' ? 'red' : 'orange' }, v.mode === 'real' ? 'RÉEL ' : 'TEST '),
          `${v.host}  N°${ok('number')} Date${ok('exp')} CVV${ok('cvv')} Payer${v.pay ? '✅' : '❌'}`,
          el('br'), el('span', { class: 'grey' }, v.status || ''),
          Date.now() - v.t > 90e3 ? el('span', { class: 'orange' }, ' (onglet en veille ?)') : null));
      }
    }

    function tick() {
      vote.textContent = '';
      const t = Date.now();
      if (st.phase === 'battle' && st.endsLocal && t < st.endsLocal + 2000) {
        if (st.choice === 'keep') vote.append(el('div', { class: 'row big green' }, '✅ Tu as voté RECEVOIR'));
        else vote.append(el('div', { class: 'alert' }, '👉 CLIQUE SUR « RECEVOIR » !'));
        timer.textContent = `Fin du vote dans ${Math.max(0, (st.endsLocal - t) / 1000).toFixed(1)} s`;
      } else if (st.nextLocal && st.nextLocal > t) {
        const s = Math.round((st.nextLocal - t) / 1000);
        timer.textContent = `Prochain tour à ${hms(st.nextLocal).slice(0, 8)} (dans ${Math.floor(s / 3600)}h${String(Math.floor(s / 60) % 60).padStart(2, '0')}m${String(s % 60).padStart(2, '0')}s)`;
      } else {
        timer.textContent = st.phase ? `Phase : ${st.phase}${st.canReveal ? ' — carte disponible' : ''}` : 'En attente des infos du site…';
      }
    }
    setInterval(tick, 100);
    setInterval(renderTabs, 1000);
    tick(); renderTabs();
  }

  function rehearse() {
    const payload = { seq: Date.now(), number: '4111 1111 1111 1111', expiry: '12/29', cvv: '123', name: 'TEST XELI', version: 0, source: 'répétition', tCard: now(), test: true };
    log('🧪 répétition : fausse carte envoyée aux onglets');
    GM_setValue('card', payload);
  }

  // ════════════════════════════════════════════════════════════
  //  PARTIE 2 — PAGES DE PAIEMENT (marchands et leurs iframes)
  // ════════════════════════════════════════════════════════════

  const RX = {
    bad: /promo|coupon|voucher|gift|cadeau|fid[ée]lit|loyalty|iban|\bbic\b|t[ée]l[ée]phone|phone|postal|zip|siret|e-?mail|search|recherche|newsletter|birth|naissance/i,
    cvv: /cvv|cvc|csc|cvn|\bcv2\b|cryptogram|crypto|security.?code|code.{0,8}s[ée]curit|securitycode|card.?code|\bcid\b|verification.?(code|value)/i,
    expCombined: /mm\s*\/\s*(aa|yy)|encryptedexpirydate|exp(iry|iration)?.?date|date.{0,15}(exp|validit|fin)/i,
    month: /(exp|expir|validit).{0,20}(month|mois|\bmm\b)|(month|mois).{0,20}(exp|expir|validit)|cc-?exp-?month|card.?month|exp.?month|expirationmonth|^mm$|\bmois\b|\bmonth\b/i,
    year: /(exp|expir|validit).{0,20}(year|ann[ée]e|\byy|\baa\b)|(year|ann[ée]e).{0,20}(exp|expir|validit)|cc-?exp-?year|card.?year|exp.?year|expirationyear|^(yy|aa|yyyy|aaaa)$|\bann[ée]e\b|\byear\b/i,
    exp: /expir|expiry|validit|cc-?exp\b|\bexp\b/i,
    name: /holder|titulaire|card.?name|name.?on.?card|nom.{0,20}carte|cc-?name|cardname|porteur|nameoncard/i,
    number: /card.?num|cardnumber|cc.?num|ccnumber|num[eé]ro.{0,15}carte|n°.{0,5}carte|encryptedcardnumber|credit.?card|card.?no\b|cardno|\bpan\b|numero.?cb|card ?#|carte bancaire/i,
    panPlaceholder: /\d{4}[\s•*x]+\d{4}[\s•*x]+\d{4}/i,
  };
  const MONTHS = [/janv|jan/i, /f[ée]v|feb/i, /mars|mar/i, /avr|apr/i, /mai|may/i, /juin|jun/i, /juil|jul/i, /ao[uû]|aug/i, /sept|sep/i, /oct/i, /nov/i, /d[ée]c|dec/i];

  function isVisible(e) {
    if (!e || !e.isConnected) return false;
    if (!e.getClientRects().length) return false;
    const cs = getComputedStyle(e);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  function fieldText(e) {
    const parts = [e.name, e.id, e.placeholder, e.getAttribute('aria-label'), e.getAttribute('data-fieldtype'),
      e.getAttribute('data-elements-stable-field-name'), e.getAttribute('data-testid'), e.getAttribute('data-cy'),
      e.getAttribute('data-qa'), e.title, typeof e.className === 'string' ? e.className : ''];
    try { if (e.labels) for (const l of e.labels) parts.push(l.innerText); } catch { /* */ }
    const lb = e.getAttribute('aria-labelledby');
    if (lb) for (const id of lb.split(/\s+/)) { const n = e.ownerDocument.getElementById(id); if (n) parts.push(n.innerText); }
    return parts.filter(Boolean).join(' | ').replace(/\s+/g, ' ').slice(0, 400);
  }
  function looksMonthSelect(s) {
    const o = [...s.options].filter((x) => x.value !== '');
    return o.length >= 12 && o.length <= 13 && o.filter((x) => { const n = parseInt(x.value, 10); return n >= 1 && n <= 12; }).length >= 12;
  }
  function looksYearSelect(s) {
    const y = new Date().getFullYear();
    const vals = [...s.options].map((x) => x.value + ' ' + x.text);
    return s.options.length <= 30 && vals.some((v) => v.includes(String(y)) || v.includes(String(y + 1)));
  }
  function classify(e) {
    if (e.tagName === 'INPUT') {
      const ty = (e.getAttribute('type') || 'text').toLowerCase();
      if (!['text', 'tel', 'number', 'password', 'search'].includes(ty)) return null;
    }
    if (e.disabled || e.readOnly || !isVisible(e)) return null;
    const ac = (e.getAttribute('autocomplete') || '').toLowerCase();
    if (ac.includes('cc-number')) return 'number';
    if (ac.includes('cc-csc')) return 'cvv';
    if (ac.includes('cc-exp-month')) return 'month';
    if (ac.includes('cc-exp-year')) return 'year';
    if (ac.includes('cc-exp')) return 'exp';
    if (ac.includes('cc-name')) return 'name';
    const s = fieldText(e);
    if (!s) return null;
    if (RX.bad.test(s)) return null;
    if (e.tagName === 'SELECT') {
      if (RX.month.test(s) || looksMonthSelect(e)) return 'month';
      if (RX.year.test(s) || looksYearSelect(e)) return 'year';
      return null;
    }
    if (RX.cvv.test(s)) return 'cvv';
    if (RX.expCombined.test(s)) return 'exp';
    if (RX.month.test(s)) return 'month';
    if (RX.year.test(s)) return 'year';
    if (RX.exp.test(s)) return 'exp';
    if (RX.name.test(s)) return 'name';
    if (RX.number.test(s) || RX.panPlaceholder.test(e.placeholder || '')) return 'number';
    return null;
  }
  function allFields(root, out) {
    root.querySelectorAll('input, select').forEach((x) => out.push(x));
    for (const n of root.querySelectorAll('*')) if (n.shadowRoot) allFields(n.shadowRoot, out);
    return out;
  }
  function scan() {
    const f = { number: [], exp: [], month: [], year: [], cvv: [], name: [] };
    for (const x of allFields(document, [])) { const k = classify(x); if (k) f[k].push(x); }
    // Sur une page principale, on ne croit aux champs date/nom que s'il y a aussi un numéro ou un CVV
    if (IS_TOP && !f.number.length && !f.cvv.length) { f.exp = []; f.month = []; f.year = []; f.name = []; }
    return f;
  }
  const kindsOf = (f) => Object.keys(f).filter((k) => f[k].length);
  const groupsOf = (kinds) => { const g = new Set(); for (const k of kinds) if (k !== 'name') g.add(k === 'month' || k === 'year' ? 'exp' : k); return [...g]; };

  function parseExpiry(x) {
    const m = String(x || '').match(/(\d{1,2})\s*\/\s*(\d{2,4})/);
    if (!m) return null;
    const mm = m[1].padStart(2, '0');
    const yyyy = m[2].length === 2 ? '20' + m[2] : m[2];
    return { mm, m: parseInt(mm, 10), yy: yyyy.slice(-2), yyyy };
  }
  function protoSetter(e) {
    const W = e.ownerDocument.defaultView || window;
    const P = e.tagName === 'SELECT' ? W.HTMLSelectElement.prototype : e.tagName === 'TEXTAREA' ? W.HTMLTextAreaElement.prototype : W.HTMLInputElement.prototype;
    return Object.getOwnPropertyDescriptor(P, 'value').set;
  }
  const fire = (e, type) => e.dispatchEvent(new Event(type, { bubbles: true }));

  // Écrit une valeur comme si on la collait au clavier (événements "de confiance"),
  // et retombe sur une écriture directe si le site ne l'a pas acceptée.
  function setText(e, val) {
    const want = digits(val) || val;
    const got = () => (digits(val) ? digits(e.value) : e.value);
    try { e.focus({ preventScroll: true }); } catch { /* */ }
    let how = 'collage';
    let ok = false;
    try { if (e.select) e.select(); } catch { /* */ }
    try { ok = e.ownerDocument.execCommand('insertText', false, val); } catch { /* */ }
    if (!ok || got() !== want) {
      how = 'écriture directe';
      try { protoSetter(e).call(e, val); } catch { e.value = val; }
      try { e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val })); } catch { fire(e, 'input'); }
    }
    fire(e, 'change');
    try { e.blur(); } catch { /* */ }
    return { ok: got() === want, how, valeur: e.value };
  }
  function setExp(e, x) {
    const hint = (e.placeholder || '') + ' ' + fieldText(e);
    const long = /aaaa|yyyy/i.test(hint);
    const tries = long ? [`${x.mm}/${x.yyyy}`, `${x.mm}${x.yyyy}`, `${x.mm} / ${x.yyyy}`] : [`${x.mm}/${x.yy}`, `${x.mm}${x.yy}`, `${x.mm} / ${x.yy}`];
    const want = digits(tries[0]);
    let r;
    for (const v of tries) {
      r = setText(e, v);
      if (digits(e.value) === want) return Object.assign(r, { ok: true, format: v });
    }
    return Object.assign(r, { ok: false, essais: tries });
  }
  function setSelect(e, kind, x) {
    const opts = [...e.options];
    let pick;
    if (kind === 'month') {
      pick = opts.find((o) => /^\s*\d{1,2}\s*$/.test(o.value) && parseInt(o.value, 10) === x.m)
        || opts.find((o) => { const n = (o.text.match(/\d{1,2}/) || [])[0]; return n && parseInt(n, 10) === x.m; })
        || opts.find((o) => MONTHS[x.m - 1].test(o.text));
    } else {
      pick = opts.find((o) => o.value.trim() === x.yyyy || o.value.trim() === x.yy)
        || opts.find((o) => o.text.includes(x.yyyy))
        || opts.find((o) => o.text.trim() === x.yy);
    }
    if (!pick) return { ok: false, how: 'menu', pourquoi: 'option introuvable', options: opts.slice(0, 30).map((o) => `${o.value}=${o.text}`) };
    try { e.focus({ preventScroll: true }); } catch { /* */ }
    try { protoSetter(e).call(e, pick.value); } catch { e.value = pick.value; }
    pick.selected = true;
    fire(e, 'input'); fire(e, 'change');
    try { e.blur(); } catch { /* */ }
    return { ok: e.value === pick.value, how: 'menu', choisi: pick.text.trim() };
  }

  function fillAll(c) {
    const t0 = performance.now();
    const f = scan();
    const x = parseExpiry(c.expiry);
    const res = { champs: {}, filled: [], failed: [] };
    const doField = (kind, e, fn) => {
      try {
        const r = fn();
        res.champs[kind + (res.champs[kind] ? '#2' : '')] = Object.assign(r, { tag: e.tagName.toLowerCase(), desc: fieldText(e).slice(0, 120) });
        (r.ok ? res.filled : res.failed).push(kind);
      } catch (err) {
        res.failed.push(kind);
        res.champs[kind] = { ok: false, err: String(err) };
      }
    };
    for (const e of f.number) doField('number', e, () => setText(e, digits(c.number)));
    if (x) {
      for (const e of f.exp) doField('exp', e, () => setExp(e, x));
      for (const e of f.month) doField('month', e, () => (e.tagName === 'SELECT' ? setSelect(e, 'month', x) : setText(e, x.mm)));
      for (const e of f.year) doField('year', e, () => (e.tagName === 'SELECT' ? setSelect(e, 'year', x)
        : setText(e, e.maxLength === 4 || /aaaa|yyyy/i.test(e.placeholder || '') ? x.yyyy : x.yy)));
    } else if (f.exp.length || f.month.length || f.year.length) res.failed.push('date illisible: ' + c.expiry);
    for (const e of f.cvv) doField('cvv', e, () => setText(e, String(c.cvv)));
    if (c.name) for (const e of f.name) doField('name', e, () => setText(e, c.name));
    res.ms = Math.round((performance.now() - t0) * 10) / 10;
    res.filledGroups = groupsOf(res.filled);
    return res;
  }

  // ── Bouton Payer ──
  const PAY_RX = /payer|paiement|valider (ma |la |le |mon )?(commande|paiement|achat)|confirmer (ma |la |le |mon )?(commande|paiement|achat)|passer (la )?commande|commander|acheter|r[ée]gler|finaliser|place order|pay now|\bpay\b|complete (order|purchase)|buy now|proc[ée]der au paiement/i;
  const PAY_BAD = /paypal|apple ?pay|google ?pay|klarna|alma|oney|floa|cofidis|lydia|[234] ?x\b|[234] fois|plusieurs fois|annuler|modifier|retour|code promo|appliquer|ajouter|connexion|se connecter|identifier|cr[ée]er un compte|newsletter|chat|panier/i;
  const textOf = (e) => (e.innerText || e.value || e.getAttribute('aria-label') || e.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  function payCandidates() {
    const out = [];
    for (const e of document.querySelectorAll('button, input[type=submit], input[type=button], [role=button], a[href], [type=submit]')) {
      if (!isVisible(e)) continue;
      const t = textOf(e);
      if (!t || t.length > 80 || PAY_BAD.test(t)) continue;
      let score = 0;
      if (/^(payer|pay\b)|payer maintenant|payer \d|valider et payer|confirmer et payer|payer ma commande/i.test(t)) score += 10;
      if (PAY_RX.test(t)) score += 5;
      if (/€|\d+[,.]\d{2}/.test(t)) score += 2;
      if (e.tagName === 'BUTTON' || e.type === 'submit') score += 1;
      if (e.tagName === 'A') score -= 2;
      if (score >= 5) out.push({ e, t, score });
    }
    return out.sort((a, b) => b.score - a.score);
  }
  function findPay() {
    const sel = GM_getValue('paysel:' + HOST, null);
    if (sel) {
      try {
        const e = document.querySelector(sel);
        if (e && isVisible(e)) return { e, via: 'désigné', t: textOf(e) };
      } catch { /* */ }
    }
    const c = payCandidates()[0];
    return c ? { e: c.e, via: 'auto', t: c.t } : null;
  }
  function cssPath(e) {
    const uniq = (s) => { try { return document.querySelectorAll(s).length === 1; } catch { return false; } };
    if (e.id && !/\d{4,}|:/.test(e.id) && uniq('#' + CSS.escape(e.id))) return '#' + CSS.escape(e.id);
    for (const a of ['data-testid', 'data-test', 'data-qa', 'data-cy', 'name', 'aria-label']) {
      const v = e.getAttribute(a);
      if (v) { const s = `${e.tagName.toLowerCase()}[${a}="${v.replace(/"/g, '\\"')}"]`; if (uniq(s)) return s; }
    }
    const parts = [];
    for (let n = e; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) {
      let s = n.tagName.toLowerCase();
      const p = n.parentElement;
      if (p) { const same = [...p.children].filter((x) => x.tagName === n.tagName); if (same.length > 1) s += `:nth-of-type(${same.indexOf(n) + 1})`; }
      parts.unshift(s);
    }
    return 'body > ' + parts.join(' > ');
  }
  const isDisabled = (e) => e.disabled || e.getAttribute('aria-disabled') === 'true';
  function waitEnabled(e, ms) {
    return new Promise((resolve) => {
      if (!isDisabled(e)) return resolve(true);
      const mo = new MutationObserver(() => { if (!isDisabled(e)) { mo.disconnect(); clearTimeout(t); resolve(true); } });
      mo.observe(e, { attributes: true });
      const t = setTimeout(() => { mo.disconnect(); resolve(false); }, ms);
    });
  }
  function outline(e, color) { try { e.style.outline = `4px solid ${color}`; e.style.outlineOffset = '2px'; } catch { /* */ } }

  // Espion réseau côté marchand (réponses de paiement : refus, 3DS…)
  function merchantNetHook() {
    if (window.__xtNet) return;
    window.__xtNet = 1;
    try { document.documentElement.setAttribute('data-xt-net', '1'); } catch (e) { /* */ }
    const KW = /pay|paiement|payment|order|commande|checkout|cart|panier|3ds|threeds|authent|adyen|stripe|braintree|lyra|payzen|systempay|worldline|ingenico|ogone|payline|hipay|mangopay|authoriz|transaction|card|carte/i;
    const NOISE = /google|analytics|doubleclick|facebook|tiktok|criteo|hotjar|datadog|sentry|segment|optimizely|abtasty|contentsquare|didomi|onetrust|braze|pixel|collect|beacon|\/log|metrics|rum|tracking|batch/i;
    const emit = (d) => { try { document.dispatchEvent(new CustomEvent('xt-net', { detail: JSON.stringify(d) })); } catch (e) { /* */ } };
    const clean = (u) => { try { const x = new URL(u, location.href); return x.origin + x.pathname; } catch (e) { return String(u).slice(0, 200); } };
    const want = (m, u) => !NOISE.test(u) && (m !== 'GET' || KW.test(u));
    const of = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      const m = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      const t0 = performance.now();
      const p = of.apply(this, arguments);
      if (want(m, url)) {
        p.then(async (r) => {
          let body = '';
          try { if (/json|text|html/.test(r.headers.get('content-type') || '')) body = (await r.clone().text()).slice(0, 1500); } catch (e) { /* */ }
          emit({ k: 'fetch', m, url: clean(url), st: r.status, ms: Math.round(performance.now() - t0), body });
        }, (e) => emit({ k: 'fetch-err', m, url: clean(url), err: String(e) }));
      }
      return p;
    };
    const XO = XMLHttpRequest.prototype.open;
    const XS = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__xt = { m: String(m).toUpperCase(), u: String(u) }; return XO.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      const x = this.__xt;
      if (x && want(x.m, x.u)) {
        const t0 = performance.now();
        this.addEventListener('loadend', () => {
          let body = '';
          try { if (this.responseType === '' || this.responseType === 'text') body = String(this.responseText).slice(0, 1500); } catch (e) { /* */ }
          emit({ k: 'xhr', m: x.m, url: clean(x.u), st: this.status, ms: Math.round(performance.now() - t0), body });
        });
      }
      return XS.apply(this, arguments);
    };
  }

  function merchantMain() {
    let lastSeq = null;
    let armedByTop = null; // pour les iframes : mode transmis par la page principale
    let armT = 0;
    let netWindowUntil = 0;

    const mode = () => (IS_TOP ? ss.get('mode') || 'off' : (armedByTop && Date.now() - armT < 10 * 60e3 ? armedByTop : 'off'));

    // Réseau (page principale armée seulement)
    document.addEventListener('xt-net', (e) => {
      if (Date.now() > netWindowUntil) return;
      let d;
      try { d = JSON.parse(e.detail); } catch { return; }
      const bad = d.st >= 400 || /refus|declin|denied|fail|error|erreur|insufficient|3ds|challenge|authentication/i.test(d.body || '');
      log(`réseau ${d.m} ${d.url} → ${d.st} (${d.ms} ms)`, { body: d.body }, bad ? 'warn' : 'info');
    });
    if (IS_TOP && mode() !== 'off') injectPage(merchantNetHook);

    // Carte reçue (toutes les frames de tous les onglets la reçoivent en même temps)
    GM_addValueChangeListener('card', (k, o, c) => onCard(c, 'diffusion'));

    function onCard(c, why) {
      if (!c || !c.number || c.seq === lastSeq) return;
      if (Date.now() - c.seq > CFG.cardMaxAgeMs) return;
      const m = mode();
      if (m === 'off') return;
      lastSeq = c.seq;
      const tRecv = now();
      enablePersist('carte reçue');
      netWindowUntil = Date.now() + CFG.postPayWatchMs + 10e3;
      log(`carte reçue (${c.test ? 'FAUSSE carte de répétition' : 'VRAIE carte'}) via ${why}`, {
        fin: '••••' + last4(c.number), expiry: c.expiry, latenceDepuisXeliMs: c.tCard ? Math.round(tRecv - c.tCard) : null, mode: m,
      }, 'ok');
      const r = fillAll(c);
      log(r.filled.length ? `champs remplis en ${r.ms} ms : ${r.filled.join(', ')}` : 'aucun champ carte trouvé dans ce cadre', r, r.failed.length ? 'warn' : r.filled.length ? 'ok' : 'info');
      if (!IS_TOP) {
        try { window.top.postMessage({ xt: 'filled', seq: c.seq, fid: FID, host: HOST, groups: r.filledGroups, failed: r.failed }, '*'); } catch { /* */ }
      } else {
        payFlow(c, r, tRecv);
      }
    }

    if (!IS_TOP) {
      // ── IFRAME (ex. champ de carte hébergé par le prestataire de paiement) ──
      let lastReport = '';
      const report = (force) => {
        const g = groupsOf(kindsOf(scan()));
        const key = g.join(',');
        if (!g.length || (!force && key === lastReport)) return;
        lastReport = key;
        try { window.top.postMessage({ xt: 'fields', fid: FID, host: HOST, groups: g }, '*'); } catch { /* */ }
      };
      addEventListener('message', (ev) => {
        const d = ev.data;
        if (!d || d.xt !== 'arm' || ev.source !== window.top) return;
        const was = mode();
        armedByTop = d.mode;
        armT = Date.now();
        if (d.mode !== 'off') {
          report(true);
          if (was === 'off') { const c = GM_getValue('card', null); if (c) onCard(c, 'carte déjà disponible'); }
        }
      });
      onReady(() => {
        [300, 1500, 4000].forEach((ms) => setTimeout(() => report(false), ms));
        let deb;
        new MutationObserver(() => { if (mode() === 'off') return; clearTimeout(deb); deb = setTimeout(() => report(false), 500); })
          .observe(document.documentElement, { childList: true, subtree: true });
        setInterval(() => { if (mode() !== 'off') report(true); }, 3000);
      });
      return;
    }

    // ── PAGE PRINCIPALE D'UN MARCHAND ──
    const TAB = ss.get('tab') || Math.random().toString(36).slice(2, 8);
    ss.set('tab', TAB);
    const children = new Map(); // fid -> {host, groups, t}
    const earlyFilled = new Map(); // seq -> Set(groupes) reçus avant la page principale
    let own = { number: [], exp: [], month: [], year: [], cvv: [], name: [] };
    let status = '';
    let panel = null;
    let flow = null;

    addEventListener('message', (ev) => {
      const d = ev.data;
      if (!d || typeof d !== 'object' || !d.xt) return;
      if (d.xt === 'fields') {
        children.set(d.fid, { host: d.host, groups: d.groups, t: Date.now() });
        if (!panel) showPanel();
        render();
        if (mode() !== 'off') broadcastArm();
      } else if (d.xt === 'filled') {
        log(`iframe ${d.host} remplie : ${(d.groups || []).join(', ') || 'rien'}`, { echecs: d.failed }, d.failed && d.failed.length ? 'warn' : 'ok');
        if (flow && d.seq === flow.seq) { for (const g of d.groups || []) flow.filled.add(g); flow.check(); }
        else { // l'iframe a été plus rapide que la page principale : on garde pour plus tard
          const s = earlyFilled.get(d.seq) || new Set();
          for (const g of d.groups || []) s.add(g);
          earlyFilled.set(d.seq, s);
        }
      }
    });

    function broadcastArm() {
      const msg = { xt: 'arm', mode: mode() };
      const walk = (w) => {
        let n = 0;
        try { n = w.frames.length; } catch { return; }
        for (let i = 0; i < n; i++) {
          let f;
          try { f = w.frames[i]; f.postMessage(msg, '*'); } catch { continue; }
          walk(f);
        }
      };
      walk(window);
    }
    setInterval(() => { if (mode() !== 'off') broadcastArm(); }, 2000);

    function allGroups() {
      const g = new Set(groupsOf(kindsOf(own)));
      for (const [fid, v] of children) { if (Date.now() - v.t > 90e3) children.delete(fid); else v.groups.forEach((x) => g.add(x)); }
      return [...g];
    }

    function heartbeat() {
      if (mode() === 'off') { GM_deleteValue('tab:' + TAB); return; }
      const pb = findPay();
      GM_setValue('tab:' + TAB, { host: HOST, title: document.title.slice(0, 60), mode: mode(), groups: allGroups(), pay: pb ? pb.t : null, status, t: Date.now() });
    }
    function setStatus(s, lv) { status = `${hms(now()).slice(0, 12)} ${s}`; render(); heartbeat(); if (lv) log(s, undefined, lv); }

    function payFlow(c, ownRes, tRecv) {
      const expected = new Set(allGroups());
      const f = { seq: c.seq, filled: new Set(ownRes.filledGroups), done: false };
      for (const g of earlyFilled.get(c.seq) || []) f.filled.add(g);
      earlyFilled.clear();
      flow = f;
      setStatus(`carte reçue, remplissage…`);
      f.check = () => {
        if (f.done) return;
        const missing = [...expected].filter((g) => !f.filled.has(g));
        if (!missing.length) go('tous les champs remplis');
      };
      const go = (why) => {
        if (f.done) return;
        f.done = true;
        clearTimeout(f.timer);
        const missing = [...expected].filter((g) => !f.filled.has(g));
        log(`prêt à payer (${why})`, { attendus: [...expected], remplis: [...f.filled], manquants: missing, msDepuisCarte: Math.round(now() - tRecv) }, missing.length ? 'warn' : 'ok');
        setTimeout(() => pay(c, f, tRecv), CFG.paySettleMs);
      };
      f.timer = setTimeout(() => go(`délai ${CFG.payMaxWaitMs} ms écoulé`), CFG.payMaxWaitMs);
      f.check();
    }

    async function pay(c, f, tRecv) {
      if (!f.filled.size) {
        setStatus('❌ aucun champ carte rempli — pas de clic. Colle la carte à la main depuis le panneau XELIBANK.', 'err');
        return;
      }
      const pb = findPay();
      if (!pb) {
        setStatus('❌ bouton Payer introuvable — clique toi-même !', 'err');
        log('candidats boutons', { candidats: payCandidates().slice(0, 6).map((x) => x.t) }, 'err');
        return;
      }
      const key = 'paid:' + last4(c.number) + ':' + c.expiry + ':' + c.version;
      if (c.test || mode() !== 'real') {
        outline(pb.e, '#e0242c');
        setStatus(`🧪 TEST : aurait cliqué sur « ${pb.t} » (${pb.via}) ${Math.round(now() - tRecv)} ms après la carte`, 'ok');
        return;
      }
      if (ss.get(key)) { setStatus('déjà cliqué Payer avec cette carte dans cet onglet (pas de 2e clic auto)', 'warn'); return; }
      ss.set(key, String(Date.now()));
      if (isDisabled(pb.e)) {
        log('bouton Payer désactivé, j’attends qu’il s’active (1,5 s max)…', { texte: pb.t }, 'warn');
        const ok = await waitEnabled(pb.e, 1500);
        log(ok ? 'bouton activé' : 'bouton toujours désactivé, je clique quand même', undefined, ok ? 'ok' : 'warn');
      }
      ss.set('postpay', JSON.stringify({ t: Date.now(), fin: last4(c.number) }));
      try { pb.e.focus({ preventScroll: true }); } catch { /* */ }
      pb.e.click();
      setStatus(`💥 CLIC PAYER « ${pb.t} » (${pb.via}) ${Math.round(now() - tRecv)} ms après la carte`, 'ok');
      watchAfterPay(CFG.postPayWatchMs);
    }

    function watchAfterPay(ms) {
      const seen = new Set();
      let lastUrl = location.href;
      const BADW = /refus|échou|echou|erreur|error|d[ée]clin|impossible|invalide|insuffisant|rejet|expir|plafond|limite|non autoris/i;
      const check = () => {
        if (location.href !== lastUrl) { lastUrl = location.href; log('nouvelle URL', { url: location.href.split('?')[0] }); }
        const nodes = document.querySelectorAll('[role=alert], [aria-live], [class*=error i], [class*=erreur i], [class*=alert i], [class*=refus i], [class*=decline i], [class*=notification i], [class*=toast i], [class*=message i]');
        for (const n of nodes) {
          if (!isVisible(n)) continue;
          const t = (n.innerText || '').replace(/\s+/g, ' ').trim();
          if (t && t.length < 400 && !seen.has(t)) { seen.add(t); log('message à l’écran', { texte: t }, BADW.test(t) ? 'err' : 'info'); if (BADW.test(t)) setStatus('❌ ' + t.slice(0, 120)); }
        }
        for (const fr of document.querySelectorAll('iframe')) {
          const s = fr.src || '';
          if (s && !seen.has(s) && /3ds|acs|challenge|authent|secure|threeds/i.test(s)) { seen.add(s); log('🔐 iframe 3-D Secure détectée', { src: s.split('?')[0] }, 'warn'); setStatus('🔐 3-D Secure demandé'); }
        }
      };
      let deb;
      const mo = new MutationObserver(() => { clearTimeout(deb); deb = setTimeout(check, 150); });
      mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      check();
      setTimeout(() => { mo.disconnect(); check(); log('fin de la surveillance après paiement'); }, ms);
    }

    // Page chargée juste après un paiement (redirection) : on note ce qu'elle dit
    const pp = ss.get('postpay');
    if (pp) {
      let d = null;
      try { d = JSON.parse(pp); } catch { /* */ }
      if (d && Date.now() - d.t < 5 * 60e3) {
        enablePersist('page après paiement');
        onReady(() => setTimeout(() => {
          const txt = (document.body ? document.body.innerText : '').replace(/\s+/g, ' ');
          const hits = (txt.match(/[^.!?]{0,80}(merci|confirm|valid|refus|échou|echou|erreur|d[ée]clin|3-?d|authentif|annul|insuffisant|plafond)[^.!?]{0,80}/gi) || []).slice(0, 12);
          log('📄 page chargée après le clic Payer', { url: location.href.split('?')[0], titre: document.title, msDepuisClic: Date.now() - d.t, extraits: hits }, 'ok');
          watchAfterPay(Math.max(5000, CFG.postPayWatchMs - (Date.now() - d.t)));
        }, 1200));
      } else ss.set('postpay', null);
    }
    if (mode() !== 'off') enablePersist('onglet armé');

    // ── Panneau ──
    let picking = false;
    let modeBtns = {};
    let fieldsLine;
    let payLine;
    let statusLine;
    function showPanel() {
      if (panel || !document.body) return;
      panel = makePanel('bottom:8px;right:8px');
      const b = panel.body;
      const mk = (m, label, cls) => (modeBtns[m] = el('button', { class: 'b ' + (cls || ''), onclick: () => setMode(m) }, label));
      fieldsLine = el('div', { class: 'row' });
      payLine = el('div', { class: 'row' });
      statusLine = el('div', { class: 'row grey' });
      b.append(
        el('div', { class: 'row' }, 'Mode : ', mk('off', 'OFF'), mk('test', 'TEST'), mk('real', 'RÉEL', 'real')),
        fieldsLine, payLine,
        el('div', { class: 'row' },
          el('button', { class: 'b', onclick: startPick, title: 'Clique ensuite sur le bouton Payer du site (ça ne paie pas).' }, '🎯 Désigner Payer'),
          el('button', { class: 'b', onclick: () => { GM_deleteValue('paysel:' + HOST); log('désignation du bouton Payer effacée'); render(); } }, '↺ auto'),
          el('button', { class: 'b', onclick: rehearse }, '🧪 Répétition'),
          el('button', { class: 'b', onclick: exportLogs }, '📥 Journal')),
        statusLine,
      );
      render();
    }
    function render() {
      if (!panel) return;
      const m = mode();
      for (const [k, btn] of Object.entries(modeBtns)) btn.classList.toggle('on', k === m);
      const g = allGroups();
      const ok = (x) => (g.includes(x) ? '✅' : '❌');
      const nb = [...children.values()].length;
      fieldsLine.textContent = `Champs carte : N° ${ok('number')}  Date ${ok('exp')}  CVV ${ok('cvv')}${nb ? `  (${nb} iframe${nb > 1 ? 's' : ''} de paiement)` : ''}`;
      const pb = findPay();
      payLine.textContent = pb ? `Bouton Payer : « ${pb.t} » (${pb.via})` : 'Bouton Payer : ❌ pas trouvé — utilise 🎯';
      statusLine.textContent = status || (m === 'real' ? 'Armé en RÉEL : paiera tout seul dès la carte reçue.' : m === 'test' ? 'Armé en TEST : remplit mais ne clique jamais.' : 'Désarmé.');
    }
    function setMode(m) {
      ss.set('mode', m);
      log(`mode de l’onglet : ${m}`, { url: location.href.split('?')[0] }, m === 'real' ? 'ok' : 'info');
      if (m !== 'off') {
        enablePersist('onglet armé');
        injectPage(merchantNetHook);
        broadcastArm();
        rescan();
        const c = GM_getValue('card', null);
        if (c && !c.test && Date.now() - c.seq < CFG.cardMaxAgeMs) onCard(c, 'carte déjà disponible');
      } else broadcastArm();
      status = '';
      render();
      heartbeat();
    }
    function startPick() {
      picking = true;
      setStatus('🎯 Clique maintenant sur le bouton Payer du site (le clic sera bloqué, rien ne sera payé). Échap pour annuler.');
      let hovered = null;
      const isOurs = (ev) => ev.composedPath().some((n) => n && n.getAttribute && n.getAttribute('data-xeli-turbo'));
      const over = (ev) => { if (isOurs(ev)) return; if (hovered) hovered.style.outline = ''; hovered = ev.target; hovered.style.outline = '3px dashed #0a84ff'; };
      const stop = () => { picking = false; document.removeEventListener('mouseover', over, true); document.removeEventListener('click', click, true); document.removeEventListener('keydown', esc, true); if (hovered) hovered.style.outline = ''; };
      const click = (ev) => {
        if (isOurs(ev)) return;
        ev.preventDefault(); ev.stopImmediatePropagation();
        const t = ev.target.closest('button, input, [role=button], a') || ev.target;
        const sel = cssPath(t);
        GM_setValue('paysel:' + HOST, sel);
        stop();
        outline(t, '#4cd964');
        log('bouton Payer désigné', { sel, texte: textOf(t) }, 'ok');
        setStatus(`✅ bouton Payer enregistré : « ${textOf(t)} »`);
      };
      const esc = (ev) => { if (ev.key === 'Escape') { stop(); setStatus('désignation annulée'); } };
      document.addEventListener('mouseover', over, true);
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', esc, true);
    }
    function rescan() {
      own = scan();
      if (!panel && (kindsOf(own).length || mode() !== 'off')) showPanel();
      render();
    }

    try { GM_registerMenuCommand('⚡ Xeli Turbo : afficher le panneau ici', () => { showPanel(); render(); }); } catch { /* */ }

    onReady(() => {
      rescan();
      [1000, 3000].forEach((ms) => setTimeout(rescan, ms));
      let deb;
      new MutationObserver(() => { if (mode() === 'off' || picking) return; clearTimeout(deb); deb = setTimeout(rescan, 600); })
        .observe(document.documentElement, { childList: true, subtree: true });
      heartbeat();
      setInterval(heartbeat, 5000);
      if (mode() !== 'off') {
        broadcastArm();
        const c = GM_getValue('card', null);
        if (c && !c.test && Date.now() - c.seq < CFG.cardMaxAgeMs) setTimeout(() => onCard(c, 'carte déjà disponible (rechargement)'), 300);
      }
    });
    addEventListener('pagehide', () => { if (mode() === 'off') GM_deleteValue('tab:' + TAB); });
  }

  // ───────────────────────── DÉMARRAGE ─────────────────────────
  try {
    if (IS_XELI) xeliMain();
    else merchantMain();
  } catch (err) {
    log('erreur interne Xeli Turbo', { err: String(err && err.stack || err) }, 'err');
  }
})();
