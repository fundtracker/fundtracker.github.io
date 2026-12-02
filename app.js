/* Travel Fund Tracker
 * - Everyone opens the same link and sees a view-only tracker (data.json in the GitHub repo).
 * - The treasurer unlocks editing on her own devices with an "edit key" (a GitHub token limited to
 *   this one repo). Each change is saved to data.json on GitHub, so everyone sees it.
 * - Opened locally (not on github.io), it works on this device only — handy for testing.
 */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Where the shared data lives: https://OWNER.github.io/REPO/ → github.com/OWNER/REPO/data.json
  const GH = (() => {
    const h = location.hostname;
    if (!h.endsWith('.github.io')) return null;
    const owner = h.split('.')[0];
    // https://OWNER.github.io/ is served from the repo named "OWNER.github.io";
    // https://OWNER.github.io/REPO/ from the repo "REPO".
    const first = location.pathname.split('/').filter(Boolean)[0];
    const repo = first && !/\.html?$/.test(first) ? first : `${owner}.github.io`;
    return { owner, repo, path: 'data.json' };
  })();
  const API = GH && `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/${GH.path}`;

  const LS = { key: 'tft:key', data: 'tft:data', dirty: 'tft:dirty' };
  let data = null;
  let sha = null;
  let editKey = localStorage.getItem(LS.key) || '';
  const isAdmin = () => !!editKey;

  // ---------- helpers ----------
  const cur = () => data.settings.currency || '₱';
  const money = (n) => cur() + Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 });
  const per = () => Number(data.settings.perCutoff) || 0;
  const pkey = (memberId, cutoff) => `${memberId}|${cutoff}`;
  // Each member pays for themself + their companions (partner, daughter...): per x heads every cut-off.
  const memberOf = (id) => data.members.find((m) => m.id === id);
  const heads = (m) => 1 + ((m && m.companions) || []).length;
  const dueFor = (idOrM) => per() * heads(typeof idOrM === 'string' ? memberOf(idOrM) : idOrM);
  const totalHeads = () => data.members.reduce((s, m) => s + heads(m), 0);
  const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
  const compLabel = (c) => c.name || cap(c.relation) || 'Companion';
  const COLORS = ['pink', 'purple', 'blue', 'orange', 'green', 'yellow'];
  const DEFAULT_COLORS = { shane: 'pink', sharica: 'purple', rica: 'blue', kem: 'orange', ericka: 'green' };
  const colorOf = (m, i) => `col-${(m && COLORS.includes(m.color) && m.color) || DEFAULT_COLORS[m && m.id] || COLORS[i % COLORS.length]}`;
  const newCompId = () => 'p' + Math.random().toString(36).slice(2, 8);
  // Everyone a member pays for: themself ('me') + each companion (stable ids).
  const people = (m) => [{ id: 'me', name: m.name, rel: '' },
    ...((m.companions || []).map((c) => ({ id: c.id, name: compLabel(c), rel: c.name ? c.relation : '' })))];
  // Who a payment covers. Older records without "covers" count for the whole group.
  const coversOf = (m, p) => {
    const ids = people(m).map((x) => x.id);
    const cv = p && Array.isArray(p.covers) ? p.covers.filter((id) => ids.includes(id)) : null;
    return cv && cv.length ? cv : ids;
  };
  // How much one person (me / companion) has saved: each payment is split equally among the people it covers.
  const personSaved = (m, personId, cs) => cs.reduce((sum, c) => {
    const p = data.payments[pkey(m.id, c.key)];
    if (!p || !p.amount) return sum;
    const cv = coversOf(m, p);
    return cv.includes(personId) ? sum + p.amount / cv.length : sum;
  }, 0);
  const amountOf = (memberId, cutoff) => Number((data.payments[pkey(memberId, cutoff)] || {}).amount || 0);
  const fmtDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
  const daysUntil = (iso) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((new Date(y, m - 1, d) - t) / 86400000); };
  const initials = (n) => String(n).trim().slice(0, 1).toUpperCase() || '?';

  function toast(msg, ms = 2600) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms);
  }
  function syncLine(text, kind = '') { const el = $('#syncLine'); el.textContent = text; el.className = 'sync ' + kind; }

  // Cut-offs: the 15th and the last day of every month from start to end.
  function cutoffs() {
    const out = [];
    let [y, m] = data.settings.startMonth.split('-').map(Number);
    const [ey, em] = data.settings.endMonth.split('-').map(Number);
    let guard = 0;
    while ((y < ey || (y === ey && m <= em)) && guard++ < 120) {
      const last = new Date(y, m, 0).getDate();
      out.push({ key: `${y}-${pad(m)}-15`, y, m, d: 15 });
      out.push({ key: `${y}-${pad(m)}-${pad(last)}`, y, m, d: last });
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }
  function status(memberId, c) {
    const a = amountOf(memberId, c.key);
    const m = memberOf(memberId);
    const p = data.payments[pkey(memberId, c.key)];
    if (a > 0 && a >= dueFor(memberId) && coversOf(m, p).length >= heads(m)) return 'paid';
    if (a > 0) return 'partial';
    return c.key <= todayISO() ? 'due' : 'soon';
  }
  // "2/4" label for a partly-covered group
  function coverLabel(memberId, c) {
    const m = memberOf(memberId);
    const p = data.payments[pkey(memberId, c.key)];
    if (!p || heads(m) < 2) return '';
    const n = Math.min(coversOf(m, p).length, Math.floor(p.amount / (per() || 1)) || 1);
    return `${n}/${heads(m)}`;
  }
  function memberStats(m, cs) {
    const saved = cs.reduce((s, c) => s + amountOf(m.id, c.key), 0);
    const goal = dueFor(m) * cs.length;
    const dueSoFar = dueFor(m) * cs.filter((c) => c.key <= todayISO()).length;
    const paidCount = cs.filter((c) => amountOf(m.id, c.key) >= dueFor(m)).length;
    return { saved, goal, dueSoFar, behind: Math.max(0, dueSoFar - saved), paidCount };
  }

  // ---------- GitHub storage ----------
  const b64encode = (str) => btoa(unescape(encodeURIComponent(str)));
  const b64decode = (b) => decodeURIComponent(escape(atob(b.replace(/\n/g, ''))));
  const ghHeaders = () => {
    const h = { Accept: 'application/vnd.github+json' };
    if (editKey) h.Authorization = `Bearer ${editKey}`;
    return h;
  };

  async function fetchRemote() {
    if (API) {
      try {
        const r = await fetch(`${API}?t=${Date.now()}`, { headers: ghHeaders(), cache: 'no-store' });
        if (r.ok) { const j = await r.json(); sha = j.sha; return JSON.parse(b64decode(j.content)); }
      } catch { /* fall back below */ }
    }
    const r = await fetch(`data.json?t=${Date.now()}`, { cache: 'no-store' });
    return r.json();
  }

  async function load() {
    const local = JSON.parse(localStorage.getItem(LS.data) || 'null');
    const dirty = localStorage.getItem(LS.dirty) === '1';
    if (!GH) { data = local || await fetchRemote(); return; }      // local testing: this device only
    try {
      const remote = await fetchRemote();
      // treasurer has unsaved changes from an offline moment → keep them and push
      if (isAdmin() && dirty && local) { data = local; schedulePush(); }
      else { data = remote; localStorage.setItem(LS.data, JSON.stringify(data)); }
    } catch {
      data = local || { version: 1, settings: {}, members: [], payments: {} };
      syncLine('Offline — showing the last saved copy.', 'bad');
    }
  }

  // Older saved copies don't have companions yet → take them from the starting data.json once.
  async function addMissingCompanions() {
    let changed = false;
    for (const m of (data && data.members) || []) for (const c of m.companions || []) if (!c.id) { c.id = newCompId(); changed = true; }
    if (!data || !data.members.some((m) => !('companions' in m))) return changed;
    let seed = null;
    try { seed = await (await fetch(`data.json?t=${Date.now()}`, { cache: 'no-store' })).json(); } catch { /* ignore */ }
    for (const m of data.members) {
      if ('companions' in m) continue;
      const s = seed && seed.members.find((x) => x.id === m.id);
      m.companions = s && s.companions ? s.companions : [];
    }
    return true;
  }

  let pushTimer = null;
  function schedulePush() { clearTimeout(pushTimer); pushTimer = setTimeout(push, 900); }
  async function push() {
    if (!GH) { syncLine('Saved on this device.', 'ok'); localStorage.setItem(LS.dirty, '0'); return; }
    if (!editKey) return;
    syncLine('Sharing update…');
    try {
      // get the latest file version so we never overwrite blindly
      const head = await fetch(`${API}?t=${Date.now()}`, { headers: ghHeaders(), cache: 'no-store' });
      if (head.ok) sha = (await head.json()).sha;
      const body = { message: `Update travel fund (${new Date().toLocaleString()})`, content: b64encode(JSON.stringify(data, null, 2) + '\n') };
      if (sha) body.sha = sha;
      const r = await fetch(API, { method: 'PUT', headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 || r.status === 404 ? 'key' : `HTTP ${r.status}`);
      sha = (await r.json()).content.sha;
      localStorage.setItem(LS.dirty, '0');
      syncLine('✓ Shared — everyone sees this update now.', 'ok');
    } catch (e) {
      syncLine(e.message === 'key'
        ? 'Not shared: the edit key was not accepted. Check it in Settings.'
        : 'Not shared yet (no internet?). It will retry when you make the next change.', 'bad');
    }
  }

  function save() {
    data.updatedAt = new Date().toISOString();
    localStorage.setItem(LS.data, JSON.stringify(data));
    localStorage.setItem(LS.dirty, '1');
    render();
    schedulePush();
  }

  // ---------- rendering ----------
  function render() {
    document.body.classList.toggle('admin', isAdmin());
    const mb = $('#modeBadge');
    mb.textContent = isAdmin() ? 'Treasurer' : 'View only';
    mb.classList.toggle('admin', isAdmin());
    $('#appTitle').textContent = data.settings.title || 'Travel Fund';
    $('#tripLine').textContent = data.settings.tripName || 'Our trip';

    const cs = cutoffs();
    const members = data.members;
    const stats = members.map((m) => memberStats(m, cs));
    const saved = stats.reduce((s, x) => s + x.saved, 0);
    const goal = stats.reduce((s, x) => s + x.goal, 0);
    const pct = goal ? Math.min(100, (saved / goal) * 100) : 0;

    $('#totalSaved').textContent = money(saved);
    $('#totalGoal').textContent = `of ${money(goal)} goal · ${totalHeads()} travellers`;
    const C = 2 * Math.PI * 34;
    $('#totalRing').innerHTML = `<svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="34" fill="none" stroke="#efe9f7" stroke-width="10"/>
      <circle cx="40" cy="40" r="34" fill="none" stroke="url(#rg)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct / 100)}"/>
      <defs><linearGradient id="rg"><stop offset="0" stop-color="#ffb36b"/><stop offset="1" stop-color="#6b5bd6"/></linearGradient></defs></svg><span>${Math.round(pct)}%</span>`;
    $('#routeFill').style.width = pct + '%';
    $('#routePlane').style.left = `max(15px, min(calc(100% - 15px), ${pct}%))`;
    if (cs.length) {
      $('#routeFrom').textContent = `${MONTHS[cs[0].m - 1]} ${cs[0].y}`;
      const last = cs[cs.length - 1];
      $('#routeTo').textContent = data.settings.tripDate ? `✈ ${fmtDate(data.settings.tripDate)}` : `${MONTHS[last.m - 1]} ${last.y}`;
    }

    renderNext(cs);
    renderMembers(members, stats);
    renderTable(cs, members);
    renderIdeas(cs);
    if (data.updatedAt && !$('#syncLine').textContent) {
      syncLine(`Last updated ${new Date(data.updatedAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}`);
    }
  }

  function renderNext(cs) {
    const t = todayISO();
    const next = cs.find((c) => c.key >= t);
    const el = $('#nextCard');
    const tripDays = data.settings.tripDate ? daysUntil(data.settings.tripDate) : null;
    const tripTxt = tripDays != null && tripDays >= 0 ? ` Trip in <b>${tripDays} day${tripDays === 1 ? '' : 's'}</b> ✈️` : '';
    if (!next) {
      el.innerHTML = `<div class="cal"><div class="m">DONE</div><div class="d">🎉</div></div>
        <div><div class="t1">Saving period complete!</div><div class="t2">Time to pack your bags.${tripTxt}</div></div>`;
      return;
    }
    const days = daysUntil(next.key);
    const when = days === 0 ? '<b>today</b>' : days === 1 ? '<b>tomorrow</b>' : `in <b>${days} days</b>`;
    const started = cs[0].key <= t;
    el.innerHTML = `<div class="cal"><div class="m">${MONTHS[next.m - 1].toUpperCase()}</div><div class="d">${next.d}</div></div>
      <div><div class="t1">${started ? 'Next cut-off' : 'First cut-off'}: ${fmtDate(next.key)}</div>
      <div class="t2">${when} · ${money(per())} per traveller · ${money(per() * totalHeads())} together.${tripTxt}</div></div>`;
  }

  function renderMembers(members, stats) {
    $('#memberGrid').innerHTML = members.map((m, i) => {
      const s = stats[i];
      const pctM = s.goal ? Math.min(100, (s.saved / s.goal) * 100) : 0;
      let badge;
      if (!s.dueSoFar && !s.saved) badge = '<span class="badge wait">Starts soon</span>';
      else if (s.behind > 0) badge = `<span class="badge behind">Behind ${money(s.behind)}</span>`;
      else badge = `<span class="badge ok">${s.saved > s.dueSoFar ? 'Ahead ✓' : 'On track ✓'}</span>`;
      return `<div class="member ${colorOf(m, i)}">
        <div class="m-top">
          <span class="avatar">${esc(initials(m.name))}</span>
          <div class="m-name"><h3>${esc(m.name)}${heads(m) > 1 ? ` <span class="plus">+${heads(m) - 1}</span>` : ''}</h3><div class="muted">${money(dueFor(m))} per cut-off · ${s.paidCount}/${cutoffs().length} paid</div></div>
          ${badge}
        </div>
        ${heads(m) > 1 ? `<div class="comps">${people(m).map((x) => `<span class="comp ${x.id === 'me' ? 'me' : ''}">${esc(x.name)}${x.rel ? ` <small>${esc(x.rel)}</small>` : ''} <b>${money(Math.round(personSaved(m, x.id, cutoffs())))}</b></span>`).join('')}</div>` : ''}
        <div class="m-amt"><b>${money(s.saved)}</b><span>of ${money(s.goal)}</span></div>
        <div class="bar"><i style="width:${pctM}%"></i></div>
        <div class="m-foot"><span>${Math.round(pctM)}% saved</span><span>${money(Math.max(0, s.goal - s.saved))} to go</span></div>
      </div>`;
    }).join('');
  }

  const ICON = {
    paid: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    partial: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
    due: '!',
    soon: '',
  };

  function renderTable(cs, members) {
    const tbl = $('#payTable');
    tbl.style.setProperty('--n', members.length);
    let html = `<div class="pt-head"><span class="lbl">Cut-off</span>${members.map((m, i) =>
      `<span class="who ${colorOf(m, i)}"><span class="avatar">${esc(initials(m.name))}${heads(m) > 1 ? `<i class="cnt">+${heads(m) - 1}</i>` : ''}</span><span class="nm">${esc(m.name)}</span></span>`).join('')}<span class="lbl r">Total</span></div>`;
    let month = '';
    for (const c of cs) {
      const mk = `${c.y}-${c.m}`;
      if (mk !== month) {
        month = mk;
        const mcs = cs.filter((x) => x.y === c.y && x.m === c.m);
        const got = mcs.reduce((s, x) => s + members.reduce((t, m) => t + amountOf(m.id, x.key), 0), 0);
        html += `<div class="pt-month">${MONTHS_LONG[c.m - 1]} ${c.y} <span class="muted small" style="float:right">${money(got)} / ${money(per() * totalHeads() * mcs.length)}</span></div>`;
      }
      const dow = DAYS[new Date(c.y, c.m - 1, c.d).getDay()];
      const sum = members.reduce((s, m) => s + amountOf(m.id, c.key), 0);
      html += `<div class="pt-row"><span class="date">${MONTHS[c.m - 1]} ${c.d}<small>${dow}</small></span>${members.map((m) => {
        const st = status(m.id, c);
        const p = data.payments[pkey(m.id, c.key)];
        const title = `${m.name} · ${fmtDate(c.key)} · ${p ? money(p.amount) + (p.paidOn ? ' paid ' + fmtDate(p.paidOn) : '') : st === 'due' ? 'not yet paid' : 'upcoming'}`;
        const inner = st === 'partial' && coverLabel(m.id, c) ? `<span class="frac">${coverLabel(m.id, c)}</span>` : ICON[st];
        return `<span class="cell"><button class="pay ${st}" data-m="${esc(m.id)}" data-c="${c.key}" title="${esc(title)}" aria-label="${esc(title)}">${inner}</button></span>`;
      }).join('')}<span class="sum">${money(sum)}</span></div>`;
    }
    tbl.innerHTML = html;
  }

  // ---------- trip ideas ----------
  let ideaFilter = 'all';
  function renderIdeas(cs) {
    const ideas = window.TRIP_IDEAS || [];
    const budget = per() * cs.length;                        // what each traveller will have saved
    const n = totalHeads() || 1;
    const savedEach = data.members.reduce((s, m) => s + cs.reduce((t, c) => t + amountOf(m.id, c.key), 0), 0) / n;
    const monthly = per() * 2;
    const last = cs[cs.length - 1];
    $('#ideasBudget').innerHTML = `
      <div class="b-item"><span class="k">Budget per traveller</span><b>${money(budget)}</b><small>by ${last ? MONTHS_LONG[last.m - 1] + ' ' + last.y : '—'}</small></div>
      <div class="b-item"><span class="k">Saved so far (per traveller)</span><b>${money(Math.round(savedEach))}</b><small>${n} travellers · ${money(monthly)} each per month</small></div>`;

    const verdict = (it) => {
      if (it.max <= budget) return { cls: 'fit', txt: '✅ Fits our budget' };
      if (it.min <= budget) return { cls: 'tight', txt: '🟡 Tight fit — book promo fares' };
      const extra = it.min - budget;
      const months = Math.ceil(extra / (monthly || 1));
      return { cls: 'more', txt: `🔼 Needs ${money(extra)} more each (≈${months} more month${months > 1 ? 's' : ''} of saving)` };
    };
    const list = ideas
      .filter((it) => ideaFilter === 'all' || it.where === ideaFilter || (ideaFilter === 'fits' && it.min <= budget))
      .slice().sort((a, b) => a.min - b.min);
    const chosen = (data.settings.tripName || '').toLowerCase();
    $('#ideaGrid').innerHTML = list.map((it) => {
      const v = verdict(it);
      const ready = savedEach >= it.min;
      const isOurs = chosen && chosen.includes(it.name.split(/[ ,(]/)[0].toLowerCase());
      return `<article class="idea">
        <div class="idea-art" style="background:linear-gradient(135deg, ${it.grad[0]}, ${it.grad[1]})">
          <span class="emo">${it.emoji}</span>
          <span class="tag">${it.where === 'Philippines' ? '🇵🇭 Local' : '🌏 Abroad'}</span>
          <span class="days">${esc(it.days)}</span>
          ${isOurs ? '<span class="ours">★ Our trip</span>' : ''}
        </div>
        <div class="idea-body">
          <h3>${esc(it.name)}</h3>
          <div class="area">${esc(it.area)}${it.visa ? ` · <span class="${/needed/i.test(it.visa) ? 'visa-need' : /check/i.test(it.visa) ? 'visa-check' : 'visa-ok'}">${esc(it.visa)}</span>` : ''}</div>
          <div class="price">${money(it.min)} – ${money(it.max)} <small>per person</small></div>
          <div class="verdict ${v.cls}">${v.txt}</div>
          ${ready ? '<div class="verdict ready">🎉 You already have enough saved for this!</div>' : ''}
          <p>${esc(it.why)}</p>
          <div class="best">🗓 Best time: ${esc(it.best)}</div>
          <button class="btn ghost small admin-only" data-pick="${esc(it.name)}">${isOurs ? '✓ This is our trip' : 'Set as our trip'}</button>
        </div>
      </article>`;
    }).join('') || '<div class="card muted">No trips match this filter.</div>';
  }
  $$('.filters button').forEach((b) => b.addEventListener('click', () => {
    ideaFilter = b.dataset.f;
    $$('.filters button').forEach((x) => x.classList.toggle('on', x === b));
    renderIdeas(cutoffs());
  }));
  $('#ideaGrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b || !isAdmin()) return;
    data.settings.tripName = b.dataset.pick;
    save();
    toast(`Our trip: ${b.dataset.pick} ✈️`);
  });

  // ---------- payment dialog ----------
  const dlg = $('#payDialog');
  const pf = $('#payForm');
  let editing = null;
  let amountTouched = false;
  const tickedIds = () => $$('#payPeople input:checked').map((x) => x.value);
  $('#payPeople').addEventListener('change', () => {
    if (!amountTouched) pf.amount.value = per() * tickedIds().length;
    syncChips();
  });
  $('#payPeople').addEventListener('click', (e) => {
    if (!e.target.closest('.pp-all')) return;
    $$('#payPeople input').forEach((x) => { x.checked = true; });
    if (!amountTouched) pf.amount.value = dueFor(editing.memberId);
    syncChips();
  });
  function openPay(memberId, cutoffKey) {
    if (!isAdmin()) return;
    const m = data.members.find((x) => x.id === memberId);
    const i = data.members.indexOf(m);
    editing = { memberId, cutoffKey };
    const p = data.payments[pkey(memberId, cutoffKey)];
    $('#payAvatar').textContent = initials(m.name);
    $('#payAvatar').className = `avatar`;
    $('#payAvatar').parentElement.className = `dlg-head ${colorOf(m, i)}`;
    $('#payWho').textContent = m.name;
    $('#payWhen').textContent = `Cut-off ${fmtDate(cutoffKey)} · ${money(dueFor(m))} due${heads(m) > 1 ? ` (${heads(m)} people)` : ''}`;
    pf.amount.value = p ? p.amount : dueFor(m);
    amountTouched = !!p;
    const cv = p ? coversOf(m, p) : people(m).map((x) => x.id);
    const list = $('#payPeople');
    list.hidden = heads(m) < 2;
    list.innerHTML = heads(m) < 2 ? '' : `<div class="pp-head"><span>Who is this payment for?</span><button type="button" class="pp-all">Select all</button></div>` +
      people(m).map((x) => `<label class="pp"><input type="checkbox" value="${esc(x.id)}" ${cv.includes(x.id) ? 'checked' : ''}>
        <span class="pp-name">${esc(x.name)}${x.id === 'me' ? ' <small>(own share)</small>' : x.rel ? ` <small>${esc(x.rel)}</small>` : ''}</span>
        <span class="pp-amt">${money(per())}</span></label>`).join('');
    pf.paidOn.value = p && p.paidOn ? p.paidOn : todayISO();
    pf.note.value = p && p.note ? p.note : '';
    syncChips();
    dlg.showModal();
  }
  function syncChips() {
    const a = Number(pf.amount.value || 0);
    $$('.quick .chip').forEach((c) => {
      const on = c.dataset.amt === 'full' ? a >= dueFor(editing.memberId) : a === 0;
      c.classList.toggle('on', on);
      c.classList.toggle('zero', c.dataset.amt === '0');
    });
  }
  $$('.quick .chip').forEach((c) => c.addEventListener('click', () => {
    const full = c.dataset.amt === 'full';
    pf.amount.value = full ? dueFor(editing.memberId) : 0;
    $$('#payPeople input').forEach((x) => { x.checked = full; });
    amountTouched = false;
    syncChips();
  }));
  pf.amount.addEventListener('input', () => { amountTouched = true; syncChips(); });
  pf.addEventListener('submit', (e) => {
    e.preventDefault();
    const k = pkey(editing.memberId, editing.cutoffKey);
    const amount = Number(pf.amount.value || 0);
    const m = memberOf(editing.memberId);
    const ticked = tickedIds();
    if (amount > 0 && heads(m) > 1 && !ticked.length) { toast('Tick who this payment is for'); return; }
    if (amount > 0) {
      data.payments[k] = { amount, paidOn: pf.paidOn.value || todayISO(), note: pf.note.value.trim() };
      if (heads(m) > 1 && ticked.length < heads(m)) data.payments[k].covers = ticked;
    }
    else delete data.payments[k];
    dlg.close();
    save();
    toast(amount > 0 ? `Saved: ${data.members.find((m) => m.id === editing.memberId).name} paid ${money(amount)}` : 'Marked as not paid');
  });
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $('#payTable').addEventListener('click', (e) => {
    const b = e.target.closest('.pay');
    if (b) openPay(b.dataset.m, b.dataset.c);
  });

  // ---------- settings ----------
  function fillSettings() {
    const f = $('#settingsForm');
    for (const k of ['tripName', 'tripDate', 'startMonth', 'endMonth', 'perCutoff', 'currency']) f[k].value = data.settings[k] ?? '';
    $('#memberInputs').innerHTML = data.members.map((m, i) => memberInput(m, i)).join('');
    $('#keyInput').value = '';
    $('#removeKeyBtn').hidden = !isAdmin();
    $('#saveKeyBtn').hidden = isAdmin();
    $('#keyInput').closest('label').hidden = isAdmin();
    $('#keyStatus').textContent = isAdmin()
      ? '✓ Editing is unlocked on this device. Changes you make are shared with everyone automatically.'
      : 'Only the treasurer can record payments. Everyone else sees a view-only tracker that updates automatically.';
  }
  const compRow = (c = {}) => `<div class="comp-row" data-cid="${esc(c.id || '')}">
      <input class="c-name" value="${esc(c.name || '')}" placeholder="Name">
      <input class="c-rel" value="${esc(c.relation || '')}" placeholder="Partner, daughter…">
      <button type="button" class="x" title="Delete companion">✕</button></div>`;
  const memberInput = (m, i) => `<div class="member-block ${colorOf(m, i)}" data-id="${esc(m.id)}" data-color="${esc(colorOf(m, i).slice(4))}">
    <div class="member-input"><span class="avatar">${esc(initials(m.name || '?'))}</span>
      <input class="m-in" value="${esc(m.name)}" placeholder="Name (leave empty to remove)"></div>
    <div class="swatches">${COLORS.map((c) => `<button type="button" class="sw sw-${c} ${colorOf(m, i) === 'col-' + c ? 'on' : ''}" data-sw="${c}" title="${c}"></button>`).join('')}</div>
    <div class="comp-list">${(m.companions || []).map(compRow).join('')}</div>
    <button type="button" class="add-comp">+ Add companion (partner, child, sibling…)</button>
  </div>`;
  $('#memberInputs').addEventListener('click', (e) => {
    if (e.target.closest('.add-comp')) {
      const list = e.target.closest('.member-block').querySelector('.comp-list');
      list.insertAdjacentHTML('beforeend', compRow());
      list.lastElementChild.querySelector('.c-name').focus();
    }
    const sw = e.target.closest('[data-sw]');
    if (sw) {
      const blk = sw.closest('.member-block');
      blk.dataset.color = sw.dataset.sw;
      blk.className = `member-block col-${sw.dataset.sw}`;
      blk.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', b === sw));
    }
    const x = e.target.closest('.x');
    if (x) { const row = x.closest('.comp-row'); row.parentNode.removeChild(row); }
  });

  $('#settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.endMonth.value < f.startMonth.value) { toast('The last saving month must be after the start month'); return; }
    Object.assign(data.settings, {
      tripName: f.tripName.value.trim(), tripDate: f.tripDate.value, startMonth: f.startMonth.value,
      endMonth: f.endMonth.value, perCutoff: Number(f.perCutoff.value), currency: f.currency.value.trim() || '₱',
    });
    save(); toast('Trip details saved');
  });
  $('#addMemberBtn').addEventListener('click', () => {
    const i = $$('#memberInputs .member-block').length;
    $('#memberInputs').insertAdjacentHTML('beforeend', memberInput({ id: '', name: '', companions: [] }, i));
    $('#memberInputs .member-block:last-child .m-in').focus();
  });
  $('#membersForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const next = [];
    for (const blk of $$('#memberInputs .member-block')) {
      const name = blk.querySelector('.m-in').value.trim();
      const id = blk.dataset.id;
      const companions = $$('.comp-row', blk)
        .map((r) => ({ id: r.dataset.cid || newCompId(), name: r.querySelector('.c-name').value.trim(), relation: r.querySelector('.c-rel').value.trim() }))
        .filter((c) => c.name || c.relation);
      if (!name) {
        if (id && Object.keys(data.payments).some((k) => k.startsWith(id + '|')) &&
            !confirm(`Remove ${data.members.find((m) => m.id === id)?.name}? Their payment records will be hidden.`)) {
          next.push(data.members.find((m) => m.id === id));
        }
        continue;
      }
      next.push({ id: id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Math.random().toString(36).slice(2, 6), name, companions, color: blk.dataset.color || undefined });
    }
    data.members = next;
    save(); fillSettings(); toast('Members saved');
  });

  $('#exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `Travel Fund Backup ${todayISO()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
  });
  $('#importInput').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (!d.settings || !Array.isArray(d.members) || typeof d.payments !== 'object') throw new Error();
      if (!confirm('Replace the tracker with this backup? Everyone will see the restored data.')) return;
      data = d; save(); fillSettings(); toast('Backup restored');
    } catch { toast('That file is not a Travel Fund backup'); }
  });

  // ---------- treasurer key ----------
  $('#saveKeyBtn').addEventListener('click', async () => {
    const k = $('#keyInput').value.trim();
    if (!k) { toast('Paste the edit key first'); return; }
    if (GH) {
      try {
        const r = await fetch(`https://api.github.com/repos/${GH.owner}/${GH.repo}`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${k}` } });
        const j = r.ok ? await r.json() : null;
        if (!j || !j.permissions || !j.permissions.push) { toast('That key can’t edit this tracker. Please check it.'); return; }
      } catch { toast('No internet — try again'); return; }
    }
    editKey = k; localStorage.setItem(LS.key, k);
    await load(); render(); fillSettings();
    toast('Editing unlocked on this device ✓');
  });
  $('#removeKeyBtn').addEventListener('click', () => {
    if (!confirm('Lock editing on this device? You can unlock again with the edit key.')) return;
    editKey = ''; localStorage.removeItem(LS.key);
    render(); fillSettings(); toast('This device is now view-only');
  });

  // ---------- tabs ----------
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => {
    $$('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    $$('.tab').forEach((t) => t.classList.toggle('on', t.id === `tab-${b.dataset.tab}`));
    if (b.dataset.tab === 'settings') fillSettings();
  }));

  // viewers: refresh every minute while the page is open
  async function refresh() {
    if (document.hidden || isAdmin() || !GH) return;
    try { data = await fetchRemote(); localStorage.setItem(LS.data, JSON.stringify(data)); syncLine(''); render(); } catch { /* keep showing */ }
  }

  (async () => {
    await load();
    if (await addMissingCompanions() && (isAdmin() || !GH)) save();
    render();
    fillSettings();
    setInterval(refresh, 180000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  })().catch((e) => { console.error(e); syncLine('Could not load the tracker. Please refresh.', 'bad'); });
})();
