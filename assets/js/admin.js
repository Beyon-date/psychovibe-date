/* psychovibe 审核台 · 逻辑
 * 登录方式与留言墙一致（昵称 + 密码）；进入后要求 profiles.is_admin = true
 * 如何把自己设成管理员：见 supabase/schema.sql 末尾注释
 */
(function () {
  'use strict';

  var CFG = window.PV_CONFIG || {};
  var BASE = String(CFG.supabaseUrl || '').replace(/\/+$/, '');
  var KEY = String(CFG.supabaseAnonKey || '');
  var READY = /^https?:\/\//.test(BASE) && KEY.length > 20;
  var SKEY = 'pv:sess';
  var $ = function (id) { return document.getElementById(id); };

  var el = {
    setup: $('a-setup'), login: $('a-login'), main: $('a-main'),
    nick: $('a-nick'), pass: $('a-pass'), enter: $('a-enter'), msg: $('a-msg'),
    who: $('a-who'), out: $('a-out'),
    pendingPosts: $('list-pending-posts'), pendingComments: $('list-pending-comments'),
    live: $('list-live'), hidden: $('list-hidden'), stats: $('a-stats'), refresh: $('a-refresh'),
    tabs: document.querySelectorAll('[data-tab]'), panels: document.querySelectorAll('[data-panel]')
  };

  if (!READY) {
    el.setup.hidden = false;
    el.login.hidden = true;
    return;
  }

  function cyrb53hex(str, seed) {
    seed = seed || 0;
    var h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (var i = 0, ch; i < str.length; i++) {
      ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }
  function emailFor(nick) { return 'u' + cyrb53hex(String(nick).trim().toLowerCase()) + '@pv-user.com'; }

  function loadSess() { try { return JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { return null; } }
  function saveSess(s) { try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch (e) {} }
  function clearSess() { try { localStorage.removeItem(SKEY); } catch (e) {} }

  async function api(path, opts) {
    opts = opts || {};
    var headers = { apikey: KEY, 'Content-Type': 'application/json' };
    headers.Authorization = 'Bearer ' + (opts.token || KEY);
    if (opts.minimal) headers.Prefer = 'return=minimal';
    var res = await fetch(BASE + path, {
      method: opts.method || 'GET', headers: headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    var raw = await res.text();
    var data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = raw; }
    if (!res.ok) {
      var m = (data && (data.msg || data.message || data.error_description || data.error)) || ('请求失败 ' + res.status);
      var err = new Error(m); err.status = res.status; throw err;
    }
    return data;
  }

  async function login(nick, pass) {
    var s;
    try {
      s = await api('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: emailFor(nick), password: pass } });
    } catch (e) {
      throw new Error('昵称或密码不对（审核台不能注册新号，先在留言墙发一次帖）');
    }
    var uid = s.user.id;
    saveSess({ access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || 0, user_id: uid, nickname: nick });
    var rows = await api('/rest/v1/profiles?select=nickname,is_admin&id=eq.' + uid, { token: s.access_token });
    if (!rows || !rows.length || !rows[0].is_admin) {
      clearSess();
      throw new Error('这个号还不是审核员。去 SQL Editor 执行：update public.profiles set is_admin = true where nickname = \'' + nick + '\';');
    }
    return s;
  }

  function fmt(ts) {
    var d = new Date(ts); if (isNaN(d)) return '';
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function el_(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  /* 留言里的 [[sticker]] 标记 → 图片（和留言墙同一套，清单在 assets/stickers/stickers.js） */
  var STICKER_MAP = {};
  (window.PV_STICKERS || []).forEach(function (s) { STICKER_MAP[s.id] = [s.src, s.alt]; });
  function richText(text) {
    var frag = document.createDocumentFragment();
    text = String(text || '');
    var re = /\[\[([a-z0-9_]+)\]\]/g, last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      var st = STICKER_MAP[m[1]];
      if (st) { var im = document.createElement('img'); im.className = 'sticker'; im.src = st[0]; im.alt = st[1]; frag.appendChild(im); }
      else frag.appendChild(document.createTextNode(m[0]));
      last = re.lastIndex;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    return frag;
  }
  function richP(text) {
    var n = document.createElement('p'); n.className = 'ibody'; n.appendChild(richText(text)); return n;
  }

  /* ---------- 数据 ---------- */
  var TOKEN = null;

  async function patch(path, body) {
    return api(path, { method: 'PATCH', token: TOKEN, minimal: true, body: body });
  }
  async function del(path) {
    return api(path, { method: 'DELETE', token: TOKEN, minimal: true });
  }

  async function loadAll() {
    el.stats.textContent = '读取中…';
    try {
      var pending = await api('/rest/v1/posts?select=id,nickname,body,created_at&status=eq.pending&order=created_at.asc', { token: TOKEN });
      var pc = await api('/rest/v1/comments?select=id,post_id,nickname,body,created_at&status=eq.pending&order=created_at.asc', { token: TOKEN });
      var live = await api('/rest/v1/posts?select=id,nickname,body,created_at&status=eq.approved&order=created_at.desc&limit=30', { token: TOKEN });
      var hid = await api('/rest/v1/posts?select=id,nickname,body,created_at&status=eq.hidden&order=created_at.desc&limit=30', { token: TOKEN });

      el.stats.textContent = '待审留言 ' + pending.length + ' 条 · 待审评论 ' + pc.length + ' 条 · 已公开 ' + live.length + ' 条 · 不公开 ' + hid.length + ' 条（最多显示 30）';
      renderPendingPosts(pending);
      renderPendingComments(pc);
      renderLive(live);
      renderHidden(hid);
    } catch (e) {
      el.stats.textContent = '读取出错：' + e.message;
    }
  }

  function renderPendingPosts(rows) {
    el.pendingPosts.innerHTML = '';
    if (!rows.length) { el.pendingPosts.appendChild(el_('p', 'empty', '没有待审留言')); return; }
    rows.forEach(function (p) {
      var c = el_('article', 'item');
      var head = el_('div', 'ihead');
      head.appendChild(el_('b', '', p.nickname || '匿名'));
      head.appendChild(el_('span', 'time', fmt(p.created_at) + ' · ' + p.body.length + ' 字'));
      c.appendChild(head);
      c.appendChild(richP(p.body));
      var ops = el_('div', 'iops');
      var ok = el_('button', 'ok', '通过');
      var pv = el_('button', 'no', '不公开');
      var no = el_('button', 'no', '退回');
      var rm = el_('button', 'rm', '删除');
      ok.onclick = async function () {
        ok.disabled = true;
        await patch('/rest/v1/posts?id=eq.' + p.id, { status: 'approved', reviewed_at: new Date().toISOString() });
        loadAll();
      };
      pv.onclick = async function () {
        pv.disabled = true;
        await patch('/rest/v1/posts?id=eq.' + p.id, { status: 'hidden', reviewed_at: new Date().toISOString() });
        loadAll();
      };
      no.onclick = async function () {
        var r = prompt('退回理由（可以留空，只有你自己看）', '');
        if (r === null) return;
        no.disabled = true;
        await patch('/rest/v1/posts?id=eq.' + p.id, { status: 'rejected', reject_reason: r, reviewed_at: new Date().toISOString() });
        loadAll();
      };
      rm.onclick = async function () {
        if (!confirm('确定删掉这条？删了不能恢复')) return;
        await del('/rest/v1/posts?id=eq.' + p.id);
        loadAll();
      };
      ops.appendChild(ok); ops.appendChild(pv); ops.appendChild(no); ops.appendChild(rm);
      c.appendChild(ops);
      el.pendingPosts.appendChild(c);
    });
  }

  async function renderPendingComments(rows) {
    el.pendingComments.innerHTML = '';
    if (!rows.length) { el.pendingComments.appendChild(el_('p', 'empty', '没有待审评论')); return; }
    var ids = rows.map(function (r) { return r.post_id; }).join(',');
    var map = {};
    try {
      var posts = await api('/rest/v1/posts?select=id,body&id=in.(' + ids + ')', { token: TOKEN });
      posts.forEach(function (p) { map[p.id] = p.body; });
    } catch (e) {}
    rows.forEach(function (c) {
      var box = el_('article', 'item');
      var head = el_('div', 'ihead');
      head.appendChild(el_('b', '', c.nickname || '匿名'));
      head.appendChild(el_('span', 'time', fmt(c.created_at)));
      box.appendChild(head);
      box.appendChild(richP(c.body));
      var ctx = map[c.post_id] || '（原留言已删除）';
      box.appendChild(el_('p', 'ctx', '↳ 原留言：' + String(ctx).slice(0, 60)));
      var ops = el_('div', 'iops');
      var ok = el_('button', 'ok', '通过');
      var no = el_('button', 'no', '退回');
      ok.onclick = async function () { await patch('/rest/v1/comments?id=eq.' + c.id, { status: 'approved', reviewed_at: new Date().toISOString() }); loadAll(); };
      no.onclick = async function () { await patch('/rest/v1/comments?id=eq.' + c.id, { status: 'rejected', reviewed_at: new Date().toISOString() }); loadAll(); };
      ops.appendChild(ok); ops.appendChild(no);
      box.appendChild(ops);
      el.pendingComments.appendChild(box);
    });
  }

  function renderLive(rows) {
    el.live.innerHTML = '';
    if (!rows.length) { el.live.appendChild(el_('p', 'empty', '还没公开任何留言')); return; }
    rows.forEach(function (p) {
      var box = el_('article', 'item live');
      var head = el_('div', 'ihead');
      head.appendChild(el_('b', '', p.nickname || '匿名'));
      head.appendChild(el_('span', 'time', fmt(p.created_at)));
      box.appendChild(head);
      box.appendChild(richP(p.body));
      var ops = el_('div', 'iops');
      var hide = el_('button', 'no', '不公开');
      var rm = el_('button', 'rm', '删除');
      hide.onclick = async function () { await patch('/rest/v1/posts?id=eq.' + p.id, { status: 'hidden', reviewed_at: new Date().toISOString() }); loadAll(); };
      rm.onclick = async function () { if (confirm('删除后不可恢复，继续？')) { await del('/rest/v1/posts?id=eq.' + p.id); loadAll(); } };
      ops.appendChild(hide); ops.appendChild(rm);
      box.appendChild(ops);
      el.live.appendChild(box);
    });
  }

  function renderHidden(rows) {
    el.hidden.innerHTML = '';
    if (!rows.length) { el.hidden.appendChild(el_('p', 'empty', '没有「不公开」的留言')); return; }
    rows.forEach(function (p) {
      var box = el_('article', 'item');
      var head = el_('div', 'ihead');
      head.appendChild(el_('b', '', p.nickname || '匿名'));
      head.appendChild(el_('span', 'time', fmt(p.created_at)));
      box.appendChild(head);
      box.appendChild(richP(p.body));
      var ops = el_('div', 'iops');
      var pub = el_('button', 'ok', '改为公开');
      var rm = el_('button', 'rm', '删除');
      pub.onclick = async function () { await patch('/rest/v1/posts?id=eq.' + p.id, { status: 'approved', reviewed_at: new Date().toISOString() }); loadAll(); };
      rm.onclick = async function () { if (confirm('删除后不可恢复，继续？')) { await del('/rest/v1/posts?id=eq.' + p.id); loadAll(); } };
      ops.appendChild(pub); ops.appendChild(rm);
      box.appendChild(ops);
      el.hidden.appendChild(box);
    });
  }

  /* ---------- 界面 ---------- */
  function showMain(s) {
    el.login.hidden = true;
    el.main.hidden = false;
    el.who.textContent = '审核员：' + (s.nickname || '');
    TOKEN = s.access_token;
    loadAll();
  }

  el.enter && el.enter.addEventListener('click', async function () {
    el.msg.textContent = '';
    el.enter.disabled = true;
    try {
      var s = await login(el.nick.value.trim(), el.pass.value);
      showMain(s);
    } catch (e) {
      el.msg.textContent = e.message;
      el.enter.disabled = false;
    }
  });
  el.out && el.out.addEventListener('click', function () {
    clearSess(); TOKEN = null;
    el.main.hidden = true; el.login.hidden = false; el.pass.value = '';
  });
  el.refresh && el.refresh.addEventListener('click', loadAll);

  Array.prototype.forEach.call(el.tabs, function (t) {
    t.addEventListener('click', function () {
      var key = t.dataset.tab;
      Array.prototype.forEach.call(el.tabs, function (x) { x.classList.toggle('on', x === t); });
      Array.prototype.forEach.call(el.panels, function (p) { p.hidden = p.dataset.panel !== key; });
    });
  });

  // 已登录过就直接进
  (async function boot() {
    var s = loadSess();
    if (!s || !s.access_token) { el.login.hidden = false; return; }
    try {
      var rows = await api('/rest/v1/profiles?select=is_admin&id=eq.' + s.user_id, { token: s.access_token });
      if (rows && rows.length && rows[0].is_admin) { showMain(s); return; }
    } catch (e) {}
    clearSess();
    el.login.hidden = false;
  })();
})();
