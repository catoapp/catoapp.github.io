'use strict';
/* ================= slots and linked tracks =================
   Every mixer channel has numbered slots. A slot holds one of Cato's effects or a plugin installed on the computer, in any order, each with
   its own light and mix knob. A linked track is a mixer channel that other tracks play into, so one preset can sit on all of them. */
const RACK = (() => {
  const B = bench, { el, btn, toast, modal, dlg, li, fxCard, fxPic, tint } = B, P = () => B.P, cl = (v, a, b) => Math.min(b, Math.max(a, v)), SLOTS = 10, MAX = 24, wins = [];
  /* The whole song has slots too. It has no track of its own, so this stands in for one. */
  const song = () => ({ id: 'song', name: 'Song', color: '#eeece8', get chain() { return P().rack || []; } }), owner = id => id === 'song' ? song() : B.track(id);
  /* Plugins at the front of a track live in t.vst, where they add no delay at all. Everything after that is in t.chain. Here it's one list. */
  const pre = i => i.k === 'tune', get = t => [...(t.chain || []).filter(pre).map(i => ({ i })), ...(t.vst || []).map(i => ({ i, v: 1 })), ...(t.chain || []).filter(i => !pre(i)).map(i => ({ i }))], front = t => t.id !== 'song' && !t.link && !LINK.fed(P(), t) && (t.type === 'audio' || t.inst === 'vst');
  function put(t, list) {
    const vst = [], chain = list.filter(e => !e.v && pre(e.i)).map(e => e.i); let head = front(t); for (const e of list) { if (!e.v && pre(e.i)) continue; const isV = e.v || e.i.k === 'vst'; if (head && isV && vst.length < 12) { if (e.v) vst.push(e.i); else { const { k, p, ...x } = e.i; vst.push(x); } } else { head = false; chain.push(e.v ? { k: 'vst', p: {}, ...e.i } : e.i); } }
    if (t.id === 'song') { if (chain.length) P().rack = chain; else delete P().rack; return; } if (vst.length) t.vst = vst; else delete t.vst; t.chain = chain;
  }
  const isV = e => e.v || e.i.k === 'vst', nameOf = e => isV(e) ? e.i.name : fxName(e.i), lit = e => e.i.on !== false, tuned = e => !e.v && pre(e.i), done = (t, e) => B.fxDone(t, !!e && tuned(e));
  const ic = (d, f, o) => Object.assign(el('button', { className: 'b ib', onclick: f, title: o.ariaLabel, ...o }), { innerHTML: li(d) });
  function show(t, e) { if (isV(e)) return VST.open(t, e.i); const w = wins.find(w => w.i === e.i); if (w) { front1(w); return; } const n = wins.length % 6; wins.push({ own: t.id, i: e.i, k: e.i.k, n: get(t).findIndex(x => x.i === e.i), x: Math.max(12, innerWidth / 2 - 330 + n * 28), y: Math.max(12, innerHeight / 2 - 250 + n * 28), z: ++top }); draw(); }
  function add(t, at) {
    if (get(t).length >= MAX) return toast('That’s the most effects one track can hold.'); const dull = t.link || t.type !== 'audio';
    B.addFxDlg({ ...t, chain: t.chain || [] }, k => { const l = get(t), e = { i: k.startsWith('vst:') ? VST.slot(VST.known(k.slice(4))) : fx(k) }; pre(e.i) ? l.unshift(e) : l.splice(Math.min(at, l.length), 0, e); put(t, l); done(t, e); const now = get(owner(t.id)).find(x => x.i === e.i || x.i.id && x.i.id === e.i.id); if (!now) return; if (isV(now)) VST.open(t, now.i, true); else show(t, now); }, dull);
  }
  const move = (t, a, b) => { const l = get(t); if (b < 0 || b >= l.length || a === b || tuned(l[a]) || tuned(l[b])) return false; l.splice(b, 0, l.splice(a, 1)[0]); put(t, l); B.commit(); return true; }, cut = (t, n) => { const l = get(t), [e] = l.splice(n, 1); put(t, l); done(t, e); };
  function menu(t, n) {
    const l = get(t), e = l[n], go = f => () => { dlg.close(); f(); }, B1 = (s, f, o) => btn(s, go(f), o); modal(nameOf(e), el('p', {}, `Slot ${n + 1} on ${t.name}.`), B1('Open', () => show(t, e), { className: 'b go' }), tuned(e) ? null : el('div', { className: 'row' }, B1('Move up', () => move(t, n, n - 1), { disabled: n === 0 || tuned(l[n - 1]) }), B1('Move down', () => move(t, n, n + 1), { disabled: n >= l.length - 1 })), isV(e) || tuned(e) ? null : B1('Make a copy below', () => { const q = get(t); q.splice(n + 1, 0, { i: B.copy(e.i) }); put(t, q); B.commit(); }, { disabled: l.length >= MAX }), B1('Remove', () => cut(t, n)), btn('Cancel', () => dlg.close()));
  }
  /* the small knob: how much of this slot you hear */
  function mix(t, e) {
    if (tuned(e)) return el('span', { className: 'smx' }); const r = el('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round((e.i.w ?? 1) * 100), ariaLabel: `${nameOf(e)} mix` }), ring = el('i'), k = el('span', { className: 'smx' }, ring, r), see = () => { k.style.setProperty('--v', r.value * .75 + '%'); k.style.setProperty('--a', r.value * 2.7 - 135 + 'deg'); k.title = `Mix ${r.value}%. Drag up or down. Double-click for 100%.`; }, set = v => { r.value = v; e.i.w = r.value / 100; see(); B.g?.sync(P()); }; see();
    r.oninput = () => set(r.value); r.onchange = () => B.commit(true); ring.ondblclick = () => { set(100); B.commit(true); }; ring.onpointerdown = ev => { ev.preventDefault(); ev.stopPropagation(); const a = +r.value; B.drag(ev, (dx, dy) => { set(cl(a + (dx - dy) * .7, 0, 100)); tip.textContent = r.value + '%'; tip.style.cssText = `left:${ev.clientX}px;top:${ev.clientY - 34}px`; tip.hidden = false; }, m => { tip.hidden = true; if (m) B.commit(true); }); }; return k;
  }
  const tip = el('div', { className: 'smt', hidden: true }); document.body.append(tip);
  function grab(ev, t, n, row, ul) {
    ev.preventDefault(); let to = n; const rows = [...ul.querySelectorAll('.slot.full')], tops = rows.map(r => r.offsetTop), h = row.offsetHeight; B.drag(ev, (dx, dy) => { row.classList.add('up'); row.style.transform = `translateY(${dy}px)`; const y = tops[n] + dy + h / 2; to = cl(rows.findIndex((r, i) => y < tops[i] + h), 0, rows.length - 1); if (y >= tops.at(-1) + h) to = rows.length - 1; rows.forEach((r, i) => { if (r !== row) r.style.transform = i > n && i <= to ? `translateY(${-h - 2}px)` : i < n && i >= to ? `translateY(${h + 2}px)` : ''; }); }, m => { rows.forEach(r => { r.style.transform = ''; }); row.classList.remove('up'); if (!m) return menu(t, n); move(t, n, to); });
  }
  /* what the mixer shows for one channel */
  function view(t) {
    const l = get(t), ul = el('ol', { className: 'slots' }), named = t.id !== 'song' && t.type === 'audio';
    l.forEach((e, n) => {
      const gone = isV(e) && !VST.known(e.i.uid), num = el('button', { className: 'sn', title: 'Drag to move. Tap for more.', ariaLabel: `Slot ${n + 1}, ${nameOf(e)}. More` }, String(n + 1)), row = el('li', { className: 'slot full' + (lit(e) ? '' : ' off') + (gone ? ' gone' : '') }, num, el('button', { className: 'nm1', onclick: () => show(t, e), title: gone ? VST.host ? 'Not installed on this computer' : 'Only runs in Cato for Windows' : `Open ${nameOf(e)}` }, el('b', {}, nameOf(e)), isV(e) ? el('small', {}, gone ? VST.host ? 'Not installed' : 'Windows only' : 'VST3') : ''), mix(t, e), el('button', { className: 'led', role: 'switch', ariaChecked: lit(e), ariaLabel: `${nameOf(e)} on or off`, onclick: () => { e.i.on = !lit(e); done(t, e); } }));
      num.onpointerdown = ev => { if (ev.button) return; if (tuned(e)) { num.onclick = () => menu(t, n); return; } grab(ev, t, n, row, ul); }; num.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); menu(t, n); } const d = { ArrowUp: -1, ArrowDown: 1 }[ev.key]; if (d && ev.altKey) { ev.preventDefault(); if (move(t, n, n + d)) document.querySelectorAll('.slots .sn')[n + d]?.focus(); } }; ul.append(row);
    });
    for (let n = l.length; n < Math.max(B.PH() ? 0 : SLOTS, Math.min(MAX, l.length + 1)); n++) ul.append(el('li', { className: 'slot' }, el('span', { className: 'sn' }, String(n + 1)), el('button', { className: 'nm1', onclick: () => add(t, n), ariaLabel: `Slot ${n + 1}, empty. Add an effect` }, n === l.length ? 'Add an effect' : `Slot ${n + 1}`)));
    return [named ? el('div', { className: 'spre' }, el('button', { className: 'b', onclick: () => B.presetsDlg(t), title: 'Choose a preset' }, el('span', {}, t.fx || (l.length ? 'Your own mix' : 'Choose a preset')), Object.assign(el('u'), { innerHTML: li('M7 10l5 5 5-5') }))) : '', VST.paused ? el('p', { className: 'note' }, 'Installed plugins are paused after a crash. ', btn('Try again', () => { VST.resume(); B.live(); B.draw(); }, { className: 'b sm' })) : '', ul, VST.host || B.PH() ? '' : el('p', { className: 'note' }, 'Cato for Windows can load your own VST3 plugins here.')];
  }
  /* ---- pop-up windows, one for each open effect ---- */
  let top = 40; const front1 = w => { w.z = ++top; if (w.box) w.box.style.zIndex = w.z; }, shut = w => { w.box?.remove(); const n = wins.indexOf(w); if (n >= 0) wins.splice(n, 1); };
  function draw() {
    for (const w of [...wins]) {
      const t = owner(w.own), l = t && get(t); let n = l ? l.findIndex(e => e.i === w.i) : -1; if (l && n < 0) n = l[w.n]?.i.k === w.k && !l[w.n].v ? w.n : l.findIndex(e => !e.v && e.i.k === w.k); if (n < 0 || location.hash !== '#studio') { shut(w); continue; } w.i = l[n].i; w.n = n;
      const body = el('div', { className: 'fwb' }, fxCard(t, w.i, () => done(t, l[n]))); body.style.setProperty('--c', tint(t.color)); if (!w.box) { w.ttl = el('b'); const hd = el('header', {}, w.ttl, ic('M6 6l12 12M18 6L6 18', () => shut(w), { ariaLabel: 'Close' })); w.box = el('section', { className: 'fwin', role: 'dialog', tabIndex: -1 }, hd, body); document.body.append(w.box); w.box.style.zIndex = w.z; w.box.addEventListener('pointerdown', () => front1(w), true); w.box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); shut(w); } }); hd.onpointerdown = e => { if (e.target.closest('button') || B.PH()) return; e.preventDefault(); const x = w.x, y = w.y; B.drag(e, (dx, dy) => { w.x = x + dx; w.y = y + dy; place(w); }); }; w.box.focus({ preventScroll: true }); } else { const a = w.box.querySelector('.fwb'), y = a.scrollTop; a.replaceWith(body); body.scrollTop = y; }
      w.ttl.textContent = `${fxName(w.i, 1)} on ${t.name}`; w.box.ariaLabel = w.ttl.textContent; place(w);
    }
  }
  function place(w) { if (B.PH()) { w.box.style.left = w.box.style.top = ''; return; } w.x = cl(w.x, 80 - w.box.offsetWidth, innerWidth - 80); w.y = cl(w.y, 0, innerHeight - 44); w.box.style.left = w.x + 'px'; w.box.style.top = w.y + 'px'; }
  addEventListener('hashchange', () => { if (location.hash !== '#studio') [...wins].forEach(shut); }); addEventListener('resize', () => wins.forEach(place));
  /* ---- linked tracks ---- */
  const send = (t, l) => { if (!l) { delete t.out; delete t.lv; delete t.also; return; } t.out = l.id; if (l.vst?.length) put(l, get(l)); };
  /* The arrow under a track: sends the chosen track there, or takes it back. Under the song, a linked track can go to both. */
  function arrow(from, to) {
    if (!from || from.id === to) return; if (to === 'master') { if (!from.out) return toast(`${from.name} already plays into the song.`); from.also = !from.also; if (!from.also) delete from.also; return B.commit(); }
    const l = B.track(to); if (!l) return; if (from.out === to) send(from, null); else if (LINK.loops(P(), from, l)) return toast(`${l.name} already plays into ${from.name}, so that would go in a circle.`, 4500); else { send(from, l); delete from.also; } B.commit();
  }
  /* the knob on a cable: how much goes across */
  function level(t) {
    const r = el('input', { type: 'range', min: 0, max: 125, step: 1, value: Math.round((t.lv ?? 1) * 100), ariaLabel: `How much of ${t.name} goes here` }), ring = el('i'), k = el('span', { className: 'smx lvk' }, ring, r), see = () => { k.style.setProperty('--v', r.value / 125 * 75 + '%'); k.style.setProperty('--a', r.value / 125 * 270 - 135 + 'deg'); k.title = `${t.name}: ${r.value}%. Drag up or down. Double-click for 100%.`; }, set = v => { r.value = v; t.lv = r.value / 100; see(); B.g?.sync(P()); }; see();
    r.oninput = () => set(r.value); r.onchange = () => B.commit(true); ring.ondblclick = () => { set(100); B.commit(true); }; ring.onpointerdown = ev => { ev.preventDefault(); ev.stopPropagation(); const a = +r.value; B.drag(ev, (dx, dy) => { set(cl(a + (dx - dy) * .7, 0, 125)); tip.textContent = r.value + '%'; tip.style.cssText = `left:${ev.clientX}px;top:${ev.clientY - 34}px`; tip.hidden = false; }, m => { tip.hidden = true; if (m) B.commit(true); }); }; return k;
  }
  function routeDlg(t) {
    const ls = [...P().links || [], ...P().tracks].filter(l => l !== t && !LINK.loops(P(), t, l)), now = LINK.to(P(), t), pickB = (n, s, on, f) => el('button', { className: 'b big', 'aria-pressed': on, onclick: () => { f(); dlg.close(); B.commit(); } }, el('span', {}, n), el('small', {}, s));
    modal(`Where does ${t.name} play?`, pickB('Straight into the song', 'No extra track in between.', !now, () => send(t, null)), ...ls.map(l => { const n = LINK.feeds(P(), l).filter(x => x !== t).map(x => x.name); return pickB(l.name, n.length ? `Together with ${n.slice(0, 4).join(', ')}` : 'Nothing else plays into it yet.', now === l, () => send(t, l)); }), btn('New mixer track', () => newLink(t), { className: 'b go' }), btn('Cancel', () => dlg.close()));
  }
  function form(title, o, ok, ...extra) {
    const i = el('input', { type: 'text', value: o.name, placeholder: 'Name it', maxLength: 30, ariaLabel: 'Name' }), can = [...P().tracks, ...(P().links || []).filter(l => l !== o.l && !(o.l && LINK.loops(P(), l, o.l)))], go = () => { const n = i.value.trim(); if (!n) return i.focus(); ok(n, can.filter(t => o.on.has(t.id)), can.filter(t => !o.on.has(t.id))); dlg.close(); B.commit(); }; i.onkeydown = e => { if (e.key === 'Enter') go(); };
    modal(title, i, el('h3', {}, 'Tracks that play into it'), can.length ? el('div', { className: 'lkl' }, ...can.map(t => { const c = el('input', { type: 'checkbox', checked: o.on.has(t.id), onchange: () => c.checked ? o.on.add(t.id) : o.on.delete(t.id) }), was = LINK.to(P(), t); return el('label', { className: 'chk' }, c, el('i', { style: `background:${tint(t.color)}` }), el('span', {}, t.name), was && was !== o.l ? el('small', {}, `now in ${was.name}`) : ''); })) : el('p', {}, 'Add a track first, then send it here.'), btn(o.l ? 'Save' : 'Create it', go, { className: 'b go' }), ...extra, btn('Cancel', () => dlg.close())); if (!B.PH()) i.select();
  }
  function newLink(t) {
    const ls = P().links || []; if (ls.length >= 24) return toast('That’s the most mixer tracks one song can hold.'); const vox = P().tracks.filter(x => x.type === 'audio' && !x.beat && !x.out), on = new Set((t ? [t] : vox).map(x => x.id)), isVox = !t || t.type === 'audio' && !t.beat, base = isVox ? 'Main Vocals' : `${t.name} bus`; let name = base, n = 2; while (ls.some(l => l.name === name)) name = `${base} ${n++}`;
    form('New mixer track', { name, on }, (nm, yes) => { const l = LINK.mk(nm, B.COLORS[(P().tracks.length + ls.length + 1) % B.COLORS.length]); const o = yes.map(x => x.out), same = o.length && o.every(x => x === o[0]) ? o[0] : null; if (same && LINK.get(P(), same)) l.out = same; (P().links ||= []).push(l); for (const x of yes) send(x, l); if (window.MIXER) MIXER.pick = l.id; });
  }
  function editLink(l) {
    form('Edit mixer track', { name: l.name, l, on: new Set(LINK.feeds(P(), l).map(t => t.id)) }, (n, yes, no) => { l.name = n; for (const t of yes) if (t.out !== l.id) send(t, l); for (const t of no) if (t.out === l.id) send(t, null); }, btn('Delete this mixer track', () => { for (const t of LINK.feeds(P(), l)) send(t, LINK.to(P(), l)); P().links = P().links.filter(x => x !== l); if (!P().links.length) delete P().links; dlg.close(); B.commit(); toast('Deleted. Its tracks play on without it.'); }));
  }
  /* Autotune works on a recording, so on a linked track it moves to the vocals that play into it. */
  function settle(l) {
    const i = l.link && l.chain.find(pre); if (!i) return; l.chain = l.chain.filter(x => !pre(x)); const to = [], go = x => { for (const t of LINK.feeds(P(), x)) t.link ? go(t) : t.type === 'audio' && !t.beat && to.push(t); }; go(l); for (const t of to) { t.chain ||= []; const old = t.chain.find(pre); if (old) Object.assign(old, B.copy(i)); else t.chain.unshift(B.copy(i)); } B.commit(); const say = to.length ? `Autotune went on ${to.map(t => t.name).join(' and ')}, because it works on the recording itself.` : 'This preset’s Autotune was left out. It works on a recording, not on a linked track.'; toast(say, 5000); for (const t of to) B.cook(t, say);
  }
  return { arrow, level, view, song, routeDlg, newLink, editLink, settle, draw, get, put, show, get open() { return wins.length > 0; } };
})();
window.RACK = RACK;
