'use strict';
/* ================= accounts =================
   Songs always live on the device first. With an account, each one is also copied to the server, with the sounds it uses,
   and shows up wherever that person logs in. Off unless window.CATO_CLOUD = { url, key } is set. */
let CLOUDSTART;
const CLOUD = (() => {
  const C = window.CATO_CLOUD, { db, el } = bench, SITE = 'https://catoapp.github.io/app/', MAX = 48 * 1048576; let ses = null, rec = null, busy = null, again = false, timer, say = '', bad = '', recovering = false;
  const tell = (s, b = '') => { if (s === say && b === bad) return; say = s; bad = b; dispatchEvent(new Event('cato-cloud')); };
  const MSG = { user_already_exists: 'That email already has an account. Log in instead.', email_exists: 'That email already has an account. Log in instead.', invalid_credentials: 'That email and password don’t match.', email_not_confirmed: 'Open the link we emailed you first, then log in.', weak_password: 'Pick a longer password, at least 8 characters.', same_password: 'That’s already your password. Pick a new one.', over_email_send_rate_limit: 'Too many emails were sent just now. Try again in an hour.', over_request_rate_limit: 'Too many tries. Wait a few minutes.', email_address_invalid: 'That email doesn’t look right.', validation_failed: 'That email doesn’t look right.', signup_disabled: 'New accounts are closed right now.' };
  async function http(method, path, body, o = {}) {
    let r; try { r = await fetch(C.url + path, { method, headers: { apikey: C.key, ...(o.token ? { Authorization: 'Bearer ' + o.token } : {}), ...(body && !(body instanceof ArrayBuffer) ? { 'Content-Type': 'application/json' } : body ? { 'Content-Type': 'application/octet-stream' } : {}), ...o.headers }, body: body instanceof ArrayBuffer ? body : body ? JSON.stringify(body) : undefined, keepalive: !!o.keep }); } catch { throw Object.assign(Error('Can’t reach Cato’s server. Check your connection.'), { offline: true }); }
    if (o.raw && r.ok) return r; const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch { } if (r.ok) return j; const code = j?.error_code || j?.code || ''; throw Object.assign(Error(MSG[code] || (r.status === 429 ? MSG.over_request_rate_limit : r.status >= 500 ? 'Cato’s server isn’t answering. Try again in a minute.' : j?.msg || j?.message || 'That didn’t work. Try again.')), { status: r.status, code });
  }
  const keep = async s => { ses = s && { a: s.access_token, r: s.refresh_token, x: Date.now() + (s.expires_in || 3600) * 1000 - 60000, id: s.user.id, email: s.user.email, name: s.user.user_metadata?.name || '', g: !!s.user.app_metadata?.providers?.includes('google') }; await (ses ? db.put('meta', 'auth', ses) : db.rm('meta', 'auth')).catch(() => { }); };
  let fresher; async function token() {
    if (!ses) throw Error('Log in first.'); if (Date.now() < ses.x) return ses.a; fresher ||= http('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: ses.r }).then(keep).catch(async e => { if (e.status >= 400 && e.status < 500 && e.status !== 429) { await keep(null); tell('', 'You were logged out. Log in again to keep saving.'); dispatchEvent(new Event('cato-account')); } throw e; }).finally(() => { fresher = null; }); await fresher; return ses.a;
  }
  const call = async (m, p, b, o) => http(m, p, b, { ...o, token: await token() });
  const save = () => db.put('meta', 'cloud', rec), hash = s => { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b, 33) + c | 0; } return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36); }, sig = s => hash(s.json + '|' + (s.del || 0));
  const path = id => `/storage/v1/object/files/${ses.id}/${id}`;
  /* Set when the account has no room left. Songs with a sound still waiting keep the time it was last tried. */
  const WAIT = 30 * 60000, isFull = e => /quota|exceeded|policy|too large|row-level/i.test(e.message) || e.status === 413 || e.status === 403; let full = 0; const due = v => v?.part && Date.now() - v.part > WAIT;
  /* ---- one song up: its sounds first, so a song never points at something that isn't there ---- */
  async function push(s) {
    let part = 0; const p = JSON.parse(s.json), files = [], skipped = []; for (const id of bench.usedIds(p)) { const f = await db.get('files', id).catch(() => null), m = f ? { id, name: f.name, dur: f.dur, kind: f.kind, ts: f.ts, n: f.n } : rec.meta[id]; if (!m) continue; if (f && !rec.up.includes(id)) { if (f.data.byteLength > MAX) { skipped.push(f.name); part = 1; continue; } if (full > Date.now()) { part = 1; continue; }
      /* A full account turns a sound away. The song itself still saves, and the sound is tried again later instead of over and over. */
      try { await call('POST', path(id), f.data instanceof ArrayBuffer ? f.data : await new Blob([f.data]).arrayBuffer(), { headers: { 'x-upsert': 'true' } }); } catch (e) { if (e.offline || e.status === 401 || e.status === 429 || e.status >= 500) throw e; console.warn('upload', e.status, e.message); if (isFull(e)) full = Date.now() + WAIT; part = 1; continue; } rec.up.push(id); rec.meta[id] = m; await save(); } files.push(m); }
    const vst = Object.fromEntries(await Promise.all([...VST.used(p)].map(async i => [i, await VST.state(i)]))), rev = bench.uid() + bench.uid(), h = sig(s);
    await call('POST', '/rest/v1/songs?on_conflict=user_id,id', { id: s.id, name: (s.name || 'Untitled').slice(0, 80), ts: s.ts, del: s.del || null, rev, body: { json: s.json, files, vst } }, { headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } }); rec.v[s.id] = { h, rev, ...(part ? { part: Date.now() } : {}) }; await save(); return skipped;
  }
  async function pull(id) {
    const [r] = await call('GET', `/rest/v1/songs?id=eq.${encodeURIComponent(id)}&select=id,name,ts,del,rev,body`); if (!r || typeof r.body?.json !== 'string') return; const p = JSON.parse(r.body.json); if (!Array.isArray(p.tracks) || !Array.isArray(p.clips)) return; for (const m of r.body.files || []) { rec.meta[m.id] = m; if (!rec.up.includes(m.id)) rec.up.push(m.id); } for (const [i, s] of Object.entries(r.body.vst || {})) await VST.putState(i, s)?.catch(() => { });
    const s = { id: r.id, name: r.name, ts: r.ts, json: r.body.json, ...(r.del ? { del: r.del } : {}) }; await db.put('songs', r.id, s); rec.v[r.id] = { h: sig(s), rev: r.rev }; await save(); return s;
  }
  async function round() {
    await bench.saveNow(); if (!rec || rec.uid !== ses.id) { rec = await db.get('meta', 'cloud').catch(() => null); if (!rec || rec.uid !== ses.id) rec = { uid: ses.id, v: {}, up: [], meta: {} }; }
    const there = new Map((await call('GET', '/rest/v1/songs?select=id,rev&limit=1000')).map(r => [r.id, r.rev])), here = new Map((await db.all('songs')).map(s => [s.id, s])); let changed = false, skipped = [];
    for (const [id, rev] of there) { const v = rec.v[id], s = here.get(id); if (!s) { if (v) { full = 0; await call('DELETE', `/rest/v1/songs?id=eq.${encodeURIComponent(id)}`); delete rec.v[id]; await save(); } else { await pull(id); changed = true; } continue; }
      if (v?.rev === rev) continue; /* changed somewhere else */
      if (id === bench.P.id && (bench.T.on || bench.T.rec)) continue; if (!v || sig(s) !== v.h) { /* and changed here too: keep both */ const p = JSON.parse(s.json); p.id = bench.uid(); p.name = (p.name + ' (this device)').slice(0, 60); await db.put('songs', p.id, { id: p.id, name: p.name, ts: s.ts, json: JSON.stringify(p) }); here.set(p.id, await db.get('songs', p.id)); }
      const n = await pull(id); changed = true; if (n && id === bench.P.id && !n.del) await bench.openSong(JSON.parse(n.json)); here.delete(id); }
    for (const [id, s] of here) { const v = rec.v[id]; if (there.has(id) ? (sig(s) !== v?.h || due(v)) && there.get(id) === v?.rev : !v) { tell('Saving…'); skipped.push(...await push(s)); } else if (!there.has(id) && v) { if (sig(s) === v.h && id !== bench.P.id) { await db.rm('songs', id); delete rec.v[id]; await save(); changed = true; } else { delete rec.v[id]; skipped.push(...await push(s)); } } }
    bads = 0; tell('Saved to your account', skipped.length ? `${skipped[0]} is too big to save online, so it stays on this device.` : full > Date.now() ? 'Your account is full, so new sounds stay on this device. Delete some old songs to make room.' : ''); if (changed) dispatchEvent(new Event('cato-songs'));
  }
  let bads = 0;
  async function sync() {
    if (!C || !ses || recovering) return; if (busy) { again = true; return busy; } clearTimeout(timer); const work = () => round().catch(e => { if (e.offline) tell('Offline. Your songs are safe on this device and will save when you’re back.'); else if (isFull(e)) tell('', 'Your account is full. New songs stay on this device until you delete some.'); else if (ses) tell('', 'Saving to your account didn’t work. Cato will keep trying.'); console.warn('sync', e); timer = setTimeout(sync, bads = Math.min(WAIT, (bads || 22500) * 2)); }); /* wait longer each time it fails */
    /* Two open tabs must not save at the same time. */
    busy = (navigator.locks ? navigator.locks.request('cato-sync', work) : work()).finally(() => { busy = null; if (again) { again = false; timer = setTimeout(sync, 1500); } }); return busy;
  }
  const poke = () => { if (!C || !ses) return; clearTimeout(timer); timer = setTimeout(sync, 4000); };
  /* A sound this device doesn't have yet. */
  async function file(id) { const m = rec?.meta[id]; if (!ses || !m) return null; const data = await (await call('GET', `/storage/v1/object/authenticated/files/${ses.id}/${id}`, null, { raw: true })).arrayBuffer(), f = { ...m, data }; if (f.kind) bench.pins.set(id, { id, name: f.name, kind: f.kind, ts: f.ts, n: f.n || 1 }); else bench.lib.set(id, { id, name: f.name, dur: f.dur, ts: f.ts }); await db.put('files', id, f).catch(() => { }); return f; }
  const begin = async s => { await keep(s); dispatchEvent(new Event('cato-account')); await sync(); };
  /* Songs that are safely in the account leave the device, so the next person here doesn't see them. */
  async function clear() { const keepIds = new Set(); for (const s of await db.all('songs')) { if (rec?.v[s.id]?.h === sig(s) && !rec.v[s.id].part) await db.rm('songs', s.id); else for (const i of bench.usedIds(JSON.parse(s.json))) keepIds.add(i); } for (const i of rec?.up || []) if (!keepIds.has(i)) { await db.rm('files', i); bench.lib.delete(i); bench.pins.delete(i); bench.samples.delete(i); } await db.rm('meta', 'cloud'); await db.rm('meta', 'last'); rec = null; const left = (await db.all('songs')).filter(s => !s.del); await bench.startFresh(left[0]); }
  /* Coming back from an emailed link or from Google. A Google sign-in only counts if it was started here: the code is useless without the verifier this browser kept. */
  const b64 = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''), GK = 'cato-google';
  if (C) {
    const h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search), show = (to, m) => { history.replaceState(null, '', location.pathname + to); if (m) tell('', m); };
    let v = null; try { v = localStorage.getItem(GK); if (q.has('code') || q.has('error')) localStorage.removeItem(GK); } catch { }
    if (h.get('access_token') && h.get('type') === 'recovery') { recovering = true; const t = { access_token: h.get('access_token'), refresh_token: h.get('refresh_token'), expires_in: +h.get('expires_in') || 3600 }; show('#account'); CLOUDSTART = http('GET', '/auth/v1/user', null, { token: t.access_token }).then(user => keep({ ...t, user })).catch(() => { recovering = false; tell('', 'That link has run out. Ask for a new one.'); }); }
    else if (h.get('access_token')) show('#account-login', 'Your email is confirmed. Log in now.');
    else if (q.has('code')) { const code = q.get('code'); show('#account-login'); if (v) CLOUDSTART = http('POST', '/auth/v1/token?grant_type=pkce', { auth_code: code, code_verifier: v }).then(async t => { await keep(t); show('#create'); dispatchEvent(new CustomEvent('cato-welcome')); }).catch(() => tell('', 'Google sign in didn’t finish. Try again.')); }
    else if (q.has('error')) show('#account-login', q.get('error') === 'access_denied' ? '' : 'Google sign in didn’t finish. Try again.');
    else if (h.get('error_code')) show('#account', 'That link has run out. Ask for a new one.');
  }
  let opts; const google = () => opts ||= C ? http('GET', '/auth/v1/settings').then(o => !!o.external?.google).catch(() => { opts = null; return false; }) : Promise.resolve(false);
  const ready = (async () => { if (!C) return; await CLOUDSTART; if (!ses) ses = await db.get('meta', 'auth').catch(() => null) || null; rec = await db.get('meta', 'cloud').catch(() => null); if (rec && ses && rec.uid !== ses.id) rec = null; if (ses) { dispatchEvent(new Event('cato-account')); bench.up.then(sync); } addEventListener('online', sync); addEventListener('visibilitychange', () => { if (ses) document.hidden ? timer && sync() : poke(); }); })();
  return { on: !!C, ready, file, sync, poke, get me() { return ses && { email: ses.email, name: ses.name, google: ses.g }; }, get say() { return say; }, get bad() { return bad; }, get recovering() { return recovering; },
    async signup(name, email, password) { const r = await http('POST', '/auth/v1/signup', { email, password, data: { name } }); if (!r.access_token) return 'confirm'; await begin(r); }, async login(email, password) { await begin(await http('POST', '/auth/v1/token?grant_type=password', { email, password })); },
    google, /* Google won't sign people in inside an app's own window, so the button is for the website. */ get web() { return location.href.startsWith(C?.site || SITE); },
    async withGoogle() { const v = b64(crypto.getRandomValues(new Uint8Array(48))), ch = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))); localStorage.setItem(GK, v); await bench.saveNow(); location.href = `${C.url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(C.site || SITE)}&code_challenge=${ch}&code_challenge_method=s256`; },
    forgot: email => http('POST', '/auth/v1/recover?redirect_to=' + encodeURIComponent(SITE), { email }), async password(p) { await call('PUT', '/auth/v1/user', { password: p }); recovering = false; sync(); },
    async unsaved() { await sync(); return (await db.all('songs')).filter(s => !s.del && (rec?.v[s.id]?.h !== sig(s) || rec.v[s.id].part)).length; },
    async logout() { const t = ses?.a; await clear(); await keep(null); tell(''); http('POST', '/auth/v1/logout?scope=local', null, { token: t }).catch(() => { }); dispatchEvent(new Event('cato-account')); },
    freed() { full = 0; for (const v of Object.values(rec?.v || {})) if (v.part) v.part = 1; }, async erase(password) { if (!ses.g) await http('POST', '/auth/v1/token?grant_type=password', { email: ses.email, password }); for (let i = 0; i < 50; i++) { const l = await call('POST', '/storage/v1/object/list/files', { prefix: ses.id, limit: 100, offset: 0 }); if (!l.length) break; await call('DELETE', '/storage/v1/object/files', { prefixes: l.map(f => `${ses.id}/${f.name}`) }); } await call('POST', '/rest/v1/rpc/delete_me', {}); await db.rm('meta', 'cloud'); rec = null; await keep(null); tell(''); dispatchEvent(new Event('cato-account')); } };
})();
