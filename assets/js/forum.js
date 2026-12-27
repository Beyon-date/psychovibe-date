/* psychovibe 留言墙（wall.html）· 前端
 * 依赖：window.PV_CONFIG（assets/js/pv-config.js）
 * 免登录可看；发帖 / 评论需要「昵称 + 密码」（首次使用自动建号）；提交后进人工审核队列。
 * 无第三方依赖，fetch 直连 Supabase 的 Auth 与 REST 接口。
 */
(function () {
  'use strict';

  var CFG = window.PV_CONFIG || {};
  var BASE = String(CFG.supabaseUrl || '').replace(/\/+$/, '');
  var KEY = String(CFG.supabaseAnonKey || '');
  var READY = /^https?:\/\//.test(BASE) && KEY.length > 20;

  var PAGE = 20;
  var $ = function (id) { return document.getElementById(id); };

  /* 内置表情清单见 assets/stickers/stickers.js（Fluent Emoji, MIT）*/
  var STICKERS = window.PV_STICKERS || [];
  var STICKER_MAP = {};
  STICKERS.forEach(function (st) { STICKER_MAP[st.id] = st; });

  /* 把文字里的 [[stickerId]] 渲染成图片，其余按纯文本走（不过 innerHTML） */
  function renderRich(node, text) {
    text = String(text || '');
    var re = /\[\[([a-z0-9_]+)\]\]/g, last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) node.appendChild(document.createTextNode(text.slice(last, m.index)));
      var st = STICKER_MAP[m[1]];
      if (st) {
        var img = document.createElement('img');
        img.className = 'sticker'; img.src = st.src; img.alt = st.alt; img.title = st.alt;
        node.appendChild(img);
      } else {
        node.appendChild(document.createTextNode(m[0]));
      }
      last = re.lastIndex;
    }
    if (last < text.length) node.appendChild(document.createTextNode(text.slice(last)));
  }

  var el = {
    who: $('who'), loginBtn: $('loginBtn'), logoutBtn: $('logoutBtn'),
    form: $('postForm'), body: $('postBody'), count: $('postCount'), submit: $('postSubmit'),
    msg: $('postMsg'), list: $('list'), empty: $('empty'), more: $('more'),
    offline: $('offline'), total: $('total'),
    modal: $('modal'), nick: $('nick'), pass: $('pass'),
    authMsg: $('authMsg'), enter: $('enter'), cancel: $('cancel'),
    sheet: $('stickerSheet'), grid: $('stickerGrid'), sheetClose: $('stickerClose'), stickerBtn: $('stickerBtn')
  };
  if (!el.list) return;

  if (!READY) {
    if (el.offline) el.offline.hidden = false;
    if (el.loginBtn) el.loginBtn.hidden = true;
    if (el.who) el.who.textContent = '留言墙还没开通';
    if (el.empty) el.empty.hidden = true;
    return;
  }

  /* ---------- 工具 ---------- */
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
  function emailFor(nick) {
    return 'u' + cyrb53hex(String(nick).trim().toLowerCase()) + '@pv-user.com';
  }

  /* 日期只到「天」：今天 / 昨天 / 12月26日 / 2025年12月26日 */
  function dayStr(ts) {
    var d = new Date(ts);
    if (isNaN(d)) return '';
    var now = new Date();
    var same = function (a, b) {
      return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    };
    if (same(d, now)) return '今天';
    var y = new Date(now.getTime() - 86400000);
    if (same(d, y)) return '昨天';
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }
  /* 头像小圆点的底色：按昵称散列取色 */
  function faceColor(nick) {
    var h = parseInt(cyrb53hex(String(nick || '匿')).slice(0, 4), 16) % 360;
    return 'hsl(' + h + ',42%,46%)';
  }
  function say(node, text, cls) {
    if (!node) return;
    node.textContent = text || '';
    node.className = 'msg' + (cls ? ' ' + cls : '');
  }

  /* ---------- 会话 ---------- */
  var SKEY = 'pv:sess';
  function loadSess() {
    try { return JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { return null; }
  }
  function saveSess(s) {
    try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch (e) {}
  }
  function clearSess() {
    try { localStorage.removeItem(SKEY); } catch (e) {}
  }

  /* ---------- 网络 ---------- */
  async function api(path, opts) {
    opts = opts || {};
    var headers = { apikey: KEY, 'Content-Type': 'application/json' };
    headers.Authorization = 'Bearer ' + (opts.token || KEY);
    if (opts.minimal) headers.Prefer = 'return=minimal';
    var res = await fetch(BASE + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    var raw = await res.text();
    var data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = raw; }
    if (!res.ok) {
      var m = (data && (data.msg || data.message || data.error_description || data.error)) || ('请求失败 ' + res.status);
      var err = new Error(m);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function ensureToken() {
    var s = loadSess();
    if (!s || !s.access_token) { clearSess(); return null; }
    if (s.expires_at && s.expires_at * 1000 - 60000 > Date.now()) return s;
    try {
      var r = await api('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', body: { refresh_token: s.refresh_token }
      });
      s.access_token = r.access_token;
      s.refresh_token = r.refresh_token || s.refresh_token;
      s.expires_at = r.expires_at || 0;
      saveSess(s);
      return s;
    } catch (e) {
      clearSess();
      return null;
    }
  }

  /* ---------- 登录 / 注册 ---------- */
  async function enter(nick, pass) {
    var email = emailFor(nick);
    var sess = null, signedIn = false;
    try {
      sess = await api('/auth/v1/token?grant_type=password', {
        method: 'POST', body: { email: email, password: pass }
      });
      signedIn = true;
    } catch (e) {
      if (e.status !== 400 && e.status !== 401 && e.status !== 422) throw e;
    }
    if (!signedIn) {
      var up;
      try {
        up = await api('/auth/v1/signup', { method: 'POST', body: { email: email, password: pass } });
      } catch (e2) {
        throw new Error('这个名字已经被用过了。换个名字，或者再想想密码。');
      }
      if (!up || !up.access_token) {
        if (up && up.user) {
          throw new Error('账号建好了，但 Supabase 还开着「邮箱确认」。请去 Authentication → Providers → Email 把 Confirm email 关掉，然后再登录一次。');
        }
        throw new Error('这个名字已经有人用了，或者密码不对；换个名字，或者再想想密码。');
      }
      sess = up;
    }

    var uid = sess.user && sess.user.id;
    if (!uid) throw new Error('登录返回异常，稍后再试');
    var s = {
      access_token: sess.access_token, refresh_token: sess.refresh_token,
      expires_at: sess.expires_at || 0, user_id: uid, nickname: nick
    };
    saveSess(s);

    var rows = await api('/rest/v1/profiles?select=nickname&id=eq.' + uid, { token: s.access_token });
    if (!rows || !rows.length) {
      try {
        await api('/rest/v1/profiles', { method: 'POST', token: s.access_token, minimal: true, body: { id: uid, nickname: nick } });
      } catch (err) {
        clearSess();
        throw new Error('这个昵称可能已经被人用了，换一个试试');
      }
    }
    return s;
  }

  async function loadRole() {
    state.isAdmin = false;
    var s = await ensureToken();
    if (!s) return;
    try {
      var rows = await api('/rest/v1/profiles?select=is_admin&id=eq.' + s.user_id, { token: s.access_token });
      state.isAdmin = !!(rows && rows[0] && rows[0].is_admin);
    } catch (e) { state.isAdmin = false; }
  }

  function renderWho() {
    var s = loadSess();
    if (s && s.nickname) {
      el.who.textContent = '已登录：' + s.nickname;
      el.loginBtn.hidden = true;
      el.logoutBtn.hidden = false;
      el.form.hidden = false;
    } else {
      el.who.textContent = '还没登录，只能看';
      el.loginBtn.hidden = false;
      el.logoutBtn.hidden = true;
      el.form.hidden = true;
    }
  }

  function openModal() {
    el.modal.hidden = false;
    say(el.authMsg, '');
    setTimeout(function () { el.nick && el.nick.focus(); }, 30);
  }
  function closeModal() { el.modal.hidden = true; }

  /* ---------- 渲染 ---------- */
  var state = { offset: 0, loaded: 0, isAdmin: false };

  function card(post) {
    var box = document.createElement('article');
    box.className = 'card';
    box.style.setProperty('--c', faceColor(post.nickname));

    var head = document.createElement('div');
    head.className = 'card-head';

    var face = document.createElement('span');
    face.className = 'face';
    face.style.background = faceColor(post.nickname);
    face.textContent = String(post.nickname || '匿').trim().slice(0, 1);

    var nick = document.createElement('span');
    nick.className = 'nick';
    nick.textContent = post.nickname || '匿名';

    var date = document.createElement('time');
    date.className = 'date';
    date.textContent = dayStr(post.created_at);
    if (post.created_at) date.setAttribute('datetime', post.created_at);

    head.appendChild(face);
    head.appendChild(nick);
    head.appendChild(date);
    if (post.status === 'hidden') {
      var priv = document.createElement('span');
      priv.className = 'tag-private';
      priv.textContent = '不公开 · 仅作者可见';
      head.appendChild(priv);
    }
    box.appendChild(head);

    var p = document.createElement('p');
    p.className = 'text';
    renderRich(p, post.body);
    box.appendChild(p);

    var cm = document.createElement('div');
    cm.className = 'clist';
    cm.dataset.post = post.id;
    box.appendChild(cm);

    var form = document.createElement('form');
    form.className = 'cform';
    form.dataset.post = post.id;

    var inp = document.createElement('input');
    inp.type = 'text';
    inp.maxLength = 200;
    inp.placeholder = state.isAdmin ? '写一句……（管理员免审）' : '写一句……（评论也要过审核）';
    var sbtn = document.createElement('button');
    sbtn.type = 'button';
    sbtn.className = 'sticker-btn';
    sbtn.textContent = '表情';
    sbtn.addEventListener('click', function () { openSheet(inp); });
    var btn = document.createElement('button');
    btn.type = 'submit';
    btn.className = 'btn ghost';
    btn.textContent = '评论';
    form.appendChild(sbtn);
    form.appendChild(inp);
    form.appendChild(btn);
    box.appendChild(form);

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var s = await ensureToken();
      if (!s) { openModal(); return; }
      var val = inp.value.trim();
      if (!val) return;
      btn.disabled = true;
      try {
        await api('/rest/v1/comments', {
          method: 'POST', token: s.access_token, minimal: true,
          body: { post_id: post.id, user_id: s.user_id, body: val }
        });
        inp.value = '';
        await loadCommentsFor(post.id);
        btn.textContent = state.isAdmin ? '已发布' : '已提交';
        setTimeout(function () { btn.textContent = '评论'; btn.disabled = false; }, 2200);
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '评论';
        alert(e.message || '提交失败');
      }
    });

    if (state.isAdmin) {
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'card-del';
      del.textContent = '删除这条留言';
      del.onclick = async function () {
        if (!confirm('删除这条留言？删了不能恢复。')) return;
        var ss = await ensureToken(); if (!ss) return;
        del.disabled = true;
        try {
          await api('/rest/v1/posts?id=eq.' + post.id, { method: 'DELETE', token: ss.access_token, minimal: true });
          await loadPosts(true);
        } catch (e) { del.disabled = false; alert(e.message || '删除失败'); }
      };
      box.appendChild(del);
    }

    return box;
  }

  function paintComments(postId, list) {
    var box = el.list.querySelector('.clist[data-post="' + postId + '"]');
    if (!box) return;
    box.innerHTML = '';
    if (!list || !list.length) return;
    list.forEach(function (c) {
      var d = document.createElement('div');
      d.className = 'c';
      var b = document.createElement('b');
      b.textContent = c.nickname || '匿名';
      d.appendChild(b);
      renderRich(d, c.body);
      if (state.isAdmin) {
        var cd = document.createElement('button');
        cd.type = 'button';
        cd.className = 'c-del';
        cd.textContent = '删';
        cd.onclick = async function () {
          if (!confirm('删除这条评论？')) return;
          var ss = await ensureToken(); if (!ss) return;
          cd.disabled = true;
          try {
            await api('/rest/v1/comments?id=eq.' + c.id, { method: 'DELETE', token: ss.access_token, minimal: true });
            d.remove();
          } catch (e) { cd.disabled = false; alert(e.message || '删除失败'); }
        };
        d.appendChild(cd);
      }
      box.appendChild(d);
    });
  }

  async function loadCommentsFor(postId) {
    try {
      var cms = await api('/rest/v1/comments?select=id,post_id,nickname,body,created_at&status=eq.approved&post_id=eq.' + postId + '&order=created_at.asc');
      paintComments(postId, cms || []);
    } catch (e) { /* 忽略 */ }
  }

  async function loadPosts(reset) {
    if (reset) {
      state.offset = 0;
      state.loaded = 0;
      el.list.innerHTML = '';
    }
    el.more.disabled = true;
    try {
      var rows = await api('/rest/v1/posts?select=id,nickname,body,created_at,status&or=(status.eq.approved,status.eq.hidden)&order=created_at.desc&limit=' + PAGE + '&offset=' + state.offset);
      if (!rows || !rows.length) {
        el.empty.hidden = state.loaded > 0;
        el.more.hidden = true;
        if (el.total) el.total.textContent = String(state.loaded);
        return;
      }
      rows.forEach(function (p) { el.list.appendChild(card(p)); });
      state.offset += rows.length;
      state.loaded += rows.length;
      el.empty.hidden = true;
      el.more.hidden = rows.length < PAGE;
      if (el.total) el.total.textContent = String(state.loaded) + (rows.length < PAGE ? '' : '+');

      var ids = rows.map(function (r) { return r.id; }).join(',');
      var cms = await api('/rest/v1/comments?select=id,post_id,nickname,body,created_at&status=eq.approved&post_id=in.(' + ids + ')&order=created_at.asc');
      var byPost = {};
      (cms || []).forEach(function (c) {
        (byPost[c.post_id] = byPost[c.post_id] || []).push(c);
      });
      Object.keys(byPost).forEach(function (k) { paintComments(k, byPost[k]); });
    } catch (e) {
      el.empty.hidden = false;
      el.empty.textContent = '留言加载失败，稍后再试';
    } finally {
      el.more.disabled = false;
    }
  }

  /* ---------- 表情面板 ---------- */
  var sheetTarget = null;
  function openSheet(input) {
    sheetTarget = input;
    if (el.sheet) el.sheet.hidden = false;
  }
  function closeSheet() { if (el.sheet) el.sheet.hidden = true; sheetTarget = null; }
  function insertSticker(id) {
    var inp = sheetTarget; if (!inp) return;
    var tok = '[[' + id + ']]';
    var v = inp.value || '';
    var a = (typeof inp.selectionStart === 'number') ? inp.selectionStart : v.length;
    var b = (typeof inp.selectionEnd === 'number') ? inp.selectionEnd : v.length;
    inp.value = v.slice(0, a) + tok + v.slice(b);
    var pos = a + tok.length;
    inp.focus();
    try { inp.setSelectionRange(pos, pos); } catch (err) {}
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    closeSheet();
  }
  if (el.grid) {
    STICKERS.forEach(function (st) {
      var b = document.createElement('button');
      b.type = 'button';
      var im = document.createElement('img');
      im.src = st.src; im.alt = st.alt; im.title = st.alt;
      b.appendChild(im);
      b.addEventListener('click', function () { insertSticker(st.id); });
      el.grid.appendChild(b);
    });
  }
  el.sheetClose && el.sheetClose.addEventListener('click', closeSheet);
  el.sheet && el.sheet.addEventListener('click', function (e) { if (e.target === el.sheet) closeSheet(); });
  el.stickerBtn && el.stickerBtn.addEventListener('click', function () { openSheet(el.body); });

  /* ---------- 事件 ---------- */
  el.loginBtn && el.loginBtn.addEventListener('click', openModal);
  el.logoutBtn && el.logoutBtn.addEventListener('click', function () {
    clearSess();
    state.isAdmin = false;
    renderWho();
    loadPosts(true);
    say(el.msg, '');
  });
  el.cancel && el.cancel.addEventListener('click', closeModal);
  el.modal && el.modal.addEventListener('click', function (e) { if (e.target === el.modal) closeModal(); });

  el.enter && el.enter.addEventListener('click', async function () {
    var nick = (el.nick.value || '').trim();
    var pass = (el.pass.value || '');
    if (nick.length < 1 || nick.length > 20) { say(el.authMsg, '昵称 1–20 个字', 'err'); return; }
    if (pass.length < 6) { say(el.authMsg, '密码至少 6 位', 'err'); return; }
    el.enter.disabled = true;
    say(el.authMsg, '稍等…');
    try {
      await enter(nick, pass);
      el.enter.disabled = false;
      closeModal();
      renderWho();
      say(el.msg, '');
      loadRole().then(function () { loadPosts(true); });
      el.pass.value = '';
    } catch (e) {
      el.enter.disabled = false;
      say(el.authMsg, e.message || '进不去，换个名字再试', 'err');
    }
  });
  el.pass && el.pass.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); el.enter.click(); }
  });

  el.body && el.body.addEventListener('input', function () {
    el.count.textContent = String(el.body.value.length);
  });

  el.form && el.form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var s = await ensureToken();
    if (!s) { openModal(); return; }
    var text = el.body.value.trim();
    if (!text) { say(el.msg, '写点什么再提交', 'err'); return; }
    el.submit.disabled = true;
    say(el.msg, '提交中…');
    try {
      await api('/rest/v1/posts', {
        method: 'POST', token: s.access_token, minimal: true,
        body: { user_id: s.user_id, body: text }
      });
      el.body.value = '';
      el.count.textContent = '0';
      if (state.isAdmin) {
        say(el.msg, '已发布（管理员免审）。', 'ok');
        loadPosts(true);
      } else {
        say(el.msg, '已提交，等审核过了就出现在上面。', 'ok');
      }
    } catch (e) {
      say(el.msg, e.message || '提交失败，稍后再试', 'err');
    } finally {
      el.submit.disabled = false;
    }
  });

  el.more && el.more.addEventListener('click', function () { loadPosts(false); });

  /* ---------- 启动 ---------- */
  renderWho();
  loadRole().then(function () { loadPosts(true); });
})();
