'use strict';
/* ================= the feed =================
   Answers the pages' requests (posts, likes, comments, follows, playlists, reports) from Cato's account server. */
window.CATO_FEED = CLOUD.on ? (() => {
  const URL0 = window.CATO_CLOUD.url + '/storage/v1/object/public/posts/', GENRES = ['Trap', 'Hip-Hop', 'Drill', 'R&B', 'Pop', 'Phonk', 'Lo-fi', 'House', 'Rock', 'Afrobeats', 'Other'], rpc = (n, a) => CLOUD.rpc('feed_' + n, a), q = s => new URLSearchParams(s.split('?')[1] || ''), okU = u => /^[0-9a-f-]{36}$/.test(u) ? u : '0';
  const face = o => o.pv > 0 ? `${URL0}${okU(o.u)}/me/pic.jpg?v=${o.pv}` : '', song = s => (s.artistPic = face(s), s.audio = `${URL0}${okU(s.u)}/${s.id}/audio.mp3`, s.cover = s.cv > 0 ? `${URL0}${okU(s.u)}/${s.id}/cover.jpg?v=${s.cv}` : '', s), songs = r => (r.songs = r.songs.map(song), r), man = a => (a.pic = face(a), a); let mine = null; const up = {};
  async function me() { mine = CLOUD.me ? await rpc('me') : null; if (mine) man(mine); return { me: mine, genres: GENRES }; }
  const put = (id, f, b, type) => CLOUD.put(`${mine.u}/${id}/${f}`, b, type);
  async function api(m, path, d, raw) {
    const p = path.split('?')[0].split('/').slice(1), a = p[1] && decodeURIComponent(p[1]), k = m + ' ' + p[0] + (p[2] ? '/' + p[2] : '');
    switch (k) {
      case 'GET me': return me(); case 'PATCH me': return rpc('edit', { about: d.bio }); case 'GET feed': { const s = q(path); return songs(await rpc('list', { tab: s.get('tab') || 'trending', g: s.get('genre'), q: s.get('q'), o: +s.get('off') || 0 })); }
      case 'GET artists': { const r = await rpc('people', { q: q(path).get('q') }); r.artists.forEach(man); return r; } case 'GET blocked': return rpc('blocked'); case 'GET liked': return songs(await rpc('liked'));
      case 'GET songs': { const r = await rpc('song', { id: a }); song(r.song); r.comments.forEach(man); return r; } case 'DELETE songs': { const w = await rpc('delete', { id: a }); CLOUD.drop(['audio.mp3', 'cover.jpg', 'beat.json'].map(f => w + '/' + f)).catch(() => { }); return {}; }
      case 'POST songs': { const r = await rpc('post', { d: { ...d, remix: undefined } }); if (r.old.length) CLOUD.drop(r.old.flatMap(i => ['audio.mp3', 'cover.jpg', 'beat.json'].map(f => `${r.u}/${i}/${f}`))).catch(() => { }); up[r.id] = 1; return r; }
      case 'PUT songs/project': return put(a, 'beat.json', raw, 'application/json'); case 'PUT songs/cover': await put(a, 'cover.jpg', raw, 'image/jpeg'); return up[a] ? {} : rpc('cover', { id: a }); case 'PUT songs/audio': await put(a, 'audio.mp3', raw, 'audio/mpeg'); await rpc('publish', { id: a }); delete up[a]; return {};
      case 'POST songs/like': return rpc('like', { id: a }); case 'POST songs/play': return rpc('play', { id: a }); case 'POST songs/comments': { const r = await rpc('comment', { id: a, t: d.text }); man(r.comment); return r; } case 'DELETE comments': return rpc('uncomment', { id: +a });
      case 'GET users': { const r = songs(await rpc('user', { who: a })); man(r.user); return r; } case 'GET users/followers': case 'GET users/following': { const r = await rpc('people', { who: a, w: p[2] }); r.artists.forEach(man); return r; } case 'POST users/follow': return rpc('follow', { who: a }); case 'POST users/block': return rpc('block', { who: a });
      case 'PUT me/pic': await put('me', 'pic.jpg', raw, 'image/jpeg'); return rpc('edit', { picture: 'new' }); case 'DELETE me/pic': return rpc('edit', { picture: 'none' });
      case 'GET playlists': if (a) return songs(await rpc('list_get', { id: a })); return rpc('lists', { song: q(path).get('song') }); case 'POST playlists': return rpc('list_set', { act: 'new', n: d.name }); case 'PATCH playlists': return rpc('list_set', { act: 'name', id: a, n: d.name }); case 'DELETE playlists': return rpc('list_set', { act: 'delete', id: a }); case 'POST playlists/songs': return rpc('list_set', { act: 'song', id: a, song: d.song });
      case 'POST report': return rpc('report', { kind: d.kind, target: String(d.target), reason: d.reason }); case 'GET admin/reports': return rpc('reports');
      case 'GET admin': return rpc('reports'); case 'POST admin': { const r = await rpc('resolve', { kind: d.kind, target: String(d.target), act: d.action }); if (r.gone?.length) await CLOUD.drop(r.gone.flatMap(w => ['audio.mp3', 'cover.jpg', 'beat.json'].map(f => w + '/' + f))).catch(() => { }); return {}; }
    } throw Error('Something went wrong.');
  }
  return { api, claim: (name, rules) => rpc('claim', { name, rules }), project: async s => { const r = await fetch(`${URL0}${okU(s.u)}/${s.id}/beat.json`); if (!r.ok) throw Error('This beat isn’t open to use.'); return r.json(); } };
})() : null;
