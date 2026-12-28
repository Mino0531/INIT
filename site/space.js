// 공지사항 페이지(notice.html)와 아이디어 페이지(ideas.html)의 동작.
//  - 공지사항: 배포할 때 만들어 둔 data/notices.json을 읽어 마감이 가까운 순으로 보여 준다.
//  - 아이디어: 팀 비공개 저장소의 이슈를 글 저장소로 쓴다. 글 = 이슈, 관심 = 👍 반응, 댓글 = 이슈 댓글.
//    #주제 와 [[다른 아이디어 제목]]을 읽어 주제와 아이디어를 잇는 그림(그래프)을 그린다.
// 사용자가 쓴 글은 모두 textContent로만 넣는다(HTML로 해석하지 않는다).
(function () {
  'use strict';

  var CONFIG = {
    ideaRepo: 'Mino0531/INIT-ideas',   // 아이디어를 저장하는 비공개 저장소 (소유자/이름)
    noticesUrl: 'data/notices.json',
    api: 'https://api.github.com'
  };

  var $ = function (id) { return document.getElementById(id); };
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function el(tag, props) {
    var n = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v == null || v === false) return;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var kid = arguments[i];
      if (Array.isArray(kid)) kid.forEach(function (c) { if (c != null && c !== false) n.append(c); });
      else if (kid != null && kid !== false) n.append(kid);
    }
    return n;
  }
  function svgEl(tag, attrs) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  function httpUrl(v) {
    try { var u = new URL(String(v)); return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : ''; } catch (e) { return ''; }
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function kstToday() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
  function md(d) { return d ? d.slice(5, 7) + '.' + d.slice(8, 10) : ''; }
  function stamp(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function ago(iso) {
    var d = new Date(iso), s = (Date.now() - d) / 1000;
    if (isNaN(s)) return '';
    if (s < 60) return '방금';
    if (s < 3600) return Math.floor(s / 60) + '분 전';
    if (s < 86400) return Math.floor(s / 3600) + '시간 전';
    if (s < 86400 * 7) return Math.floor(s / 86400) + '일 전';
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }

  // 공지·아이디어 페이지 공통: 화면 테마(첫 페이지와 같은 저장 값), 돌아가기, 키보드 테두리 되살리기
  (function page() {
    var root = document.documentElement, tbtn = $('theme');
    function applyTheme(dark) {
      root.dataset.theme = dark ? 'dark' : 'light';
      if (tbtn) tbtn.setAttribute('aria-label', dark ? '밝은 화면으로 전환' : '어두운 화면으로 전환');
    }
    applyTheme(root.dataset.theme === 'dark');
    if (tbtn) tbtn.addEventListener('click', function () {
      var dark = root.dataset.theme !== 'dark';
      applyTheme(dark);
      try { localStorage.setItem('init-theme', dark ? 'dark' : 'light'); } catch (e) { /* 저장하지 못해도 이번 화면에는 적용된다 */ }
    });
    // 첫 페이지에서 넘어왔으면 보던 자리로 그대로 돌아간다. 주소를 직접 열었으면 첫 페이지로 간다.
    Array.prototype.forEach.call(document.querySelectorAll('[data-back]'), function (a) {
      a.addEventListener('click', function (ev) {
        var from = '';
        try { from = new URL(document.referrer).origin === location.origin ? new URL(document.referrer).pathname : ''; } catch (e) { /* 다른 곳에서 옴 */ }
        if (from && !/(notice|ideas)\.html$/.test(from) && history.length > 1) { ev.preventDefault(); history.back(); }
      });
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Tab') Array.prototype.forEach.call(document.querySelectorAll('.quiet'), function (n) { n.classList.remove('quiet'); });
    });
  })();

  /* ════════════════════════════ 공지사항 ════════════════════════════ */
  (function notices() {
    var list = $('ntList');
    if (!list) return;
    var KINDS = ['해커톤', '메이커톤', '아이디어톤', '경진대회', '창업 프로그램'];
    var PAGE = 12;
    var st = { all: [], kind: 'all', local: false, q: '', shown: PAGE, meta: null, failed: false };
    var kindsBox = $('ntKinds'), moreBtn = $('ntMore'), status = $('ntStatus');

    function dday(end, today) {
      if (!end) return { text: '상시', soon: false };
      var n = Math.round((Date.parse(end) - Date.parse(today)) / 86400000);
      if (n <= 0) return { text: '오늘 마감', soon: true };
      return { text: 'D-' + n, soon: n <= 7 };
    }
    function isLocal(it) { return !it.region || /광주|전남|전라남도|전국|온라인/.test(it.region); }
    function pool() {   // 종류를 뺀 나머지 조건(지역, 검색)을 적용한 목록
      var q = st.q.trim().toLowerCase();
      return st.all.filter(function (it) {
        if (st.local && !isLocal(it)) return false;
        if (q && (it.title + ' ' + (it.org || '') + ' ' + (it.note || '') + ' ' + (it.region || '')).toLowerCase().indexOf(q) < 0) return false;
        return true;
      });
    }
    function chip(key, label, count) {
      return el('button', { class: 'tf-btn', type: 'button', 'data-kind': key, 'aria-pressed': st.kind === key ? 'true' : 'false' },
        label, el('span', { class: 'tf-cnt', text: String(count) }));
    }
    function row(it, today) {
      var d = dday(it.end, today);
      var meta = el('span', { class: 'nt-meta' },
        it.org ? el('span', { text: it.org }) : null,
        it.region ? el('span', { text: it.region }) : null,
        (it.start || it.end) ? el('span', { text: (it.start ? md(it.start) + ' ~ ' : '') + (it.end ? md(it.end) + ' 마감' : '상시 접수') }) : null,
        it.target ? el('span', { text: it.target }) : null);
      var main = el('span', { class: 'nt-main' },
        el('strong', { class: 'nt-title', text: it.title }), meta,
        it.note ? el('span', { class: 'nt-note', text: it.note }) : null);
      var tags = el('span', { class: 'nt-tags' },
        el('span', { class: 'nt-kind', text: it.kind }),
        el('span', { class: 'nt-src', text: it.source === 'team' ? '팀원 등록' + (it.by ? ' ' + it.by : '') : 'K-Startup' }));
      var href = httpUrl(it.url);
      var inner = [el('span', { class: 'nt-dday' + (d.soon ? ' soon' : ''), text: d.text }), main, tags];
      return el('li', null, href
        ? el('a', { class: 'nt-row', href: href, target: '_blank', rel: 'noopener' }, inner)
        : el('div', { class: 'nt-row' }, inner));
    }
    function render() {
      var today = kstToday();
      var base = pool();
      kindsBox.replaceChildren(chip('all', '전체', base.length));
      KINDS.forEach(function (k) {
        var n = base.filter(function (it) { return it.kind === k; }).length;
        if (n || st.kind === k) kindsBox.append(chip(k, k, n));
      });
      var items = st.kind === 'all' ? base : base.filter(function (it) { return it.kind === st.kind; });
      list.replaceChildren();
      if (st.failed) {
        list.append(el('li', { class: 'nt-empty', text: '공고를 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.' }));
      } else if (!items.length) {
        list.append(el('li', { class: 'nt-empty', text: st.all.length
          ? '조건에 맞는 공고가 없습니다. 종류나 검색어를 바꿔 보세요.'
          : '지금 올라온 공고가 없습니다. 찾은 공고가 있으면 위의 "공고 올리기"로 팀에 알려 주세요.' }));
      } else {
        items.slice(0, st.shown).forEach(function (it) { list.append(row(it, today)); });
      }
      var left = items.length - st.shown;
      moreBtn.hidden = left <= 0;
      moreBtn.textContent = '더 보기 (' + Math.max(0, left) + '건 남음)';

      var m = st.meta, parts = [];
      if (m && m.sources) {
        var k = m.sources.kstartup || {}, t = m.sources.team || {};
        if (k.ok) parts.push(stamp(m.generatedAt) + '에 받아왔습니다. K-Startup ' + (k.count || 0) + '건, 팀원 등록 ' + (t.count || 0) + '건.');
        else if (k.count) parts.push('K-Startup 공고는 ' + stamp(k.fetchedAt) + '에 받아온 내용입니다. 팀원 등록 ' + (t.count || 0) + '건.');
        else if (k.reason === 'no-key') parts.push('K-Startup 자동 수집은 아직 연결 전입니다. 지금은 팀원이 올린 공고만 보입니다.');
        else parts.push('K-Startup에서 공고를 받아오지 못했습니다. 지금은 팀원이 올린 공고만 보입니다.');
      }
      status.textContent = parts.join(' ');
    }

    kindsBox.addEventListener('click', function (ev) {
      var b = ev.target.closest('.tf-btn');
      if (!b) return;
      st.kind = b.dataset.kind; st.shown = PAGE; render();
    });
    $('ntLocal').addEventListener('change', function (ev) { st.local = ev.target.checked; st.shown = PAGE; render(); });
    $('ntSearch').addEventListener('input', function (ev) { st.q = ev.target.value; st.shown = PAGE; render(); });
    moreBtn.addEventListener('click', function () { st.shown += PAGE * 2; render(); });

    fetch(CONFIG.noticesUrl, { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) {
        var today = kstToday();
        st.meta = data;
        st.all = (Array.isArray(data.items) ? data.items : []).filter(function (it) {
          return it && typeof it.title === 'string' && (!it.end || it.end >= today);
        });
      })
      .catch(function () { st.failed = true; })
      .then(render);
  })();

  /* ════════════════════════════ 아이디어 ════════════════════════════ */
  (function ideas() {
    var gate = $('idGate'), app = $('idApp');
    if (!gate || !app) return;
    var KEY = 'init.ideas.token';
    var S = { token: '', me: null, ideas: [], topic: null, sort: 'hot', timer: 0, loading: false };
    var graph = null;

    /* ── GitHub API ── */
    function api(path, opt) {
      opt = opt || {};
      var headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + S.token, 'X-GitHub-Api-Version': '2022-11-28' };
      if (opt.body) headers['Content-Type'] = 'application/json';
      return fetch(CONFIG.api + path, { method: opt.method || 'GET', headers: headers, body: opt.body ? JSON.stringify(opt.body) : undefined, cache: 'no-store' })
        .then(function (res) {
          if (res.status === 204) return null;
          return res.json().catch(function () { return null; }).then(function (data) {
            if (res.ok) return data;
            var e = new Error((data && data.message) || ('HTTP ' + res.status));
            e.status = res.status;
            e.limited = res.headers.get('x-ratelimit-remaining') === '0';
            throw e;
          });
        });
    }
    function repoPath(rest) { return '/repos/' + CONFIG.ideaRepo + (rest || ''); }
    function explain(e) {
      if (!e || !e.status) return 'GitHub에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.';
      if (e.status === 401) return '토큰이 만료됐거나 잘못됐습니다. 토큰을 다시 넣어 주세요.';
      if (e.status === 403 && e.limited) return 'GitHub 요청 한도를 넘었습니다. 잠시 뒤 다시 시도해 주세요.';
      if (e.status === 403) return '이 토큰에는 필요한 권한이 없습니다. 토큰 권한을 확인해 주세요.';
      if (e.status === 404) return '아이디어 저장소에 접근할 수 없습니다. 저장소에 초대됐는지, 토큰에 저장소 권한이 있는지 확인해 주세요.';
      if (e.status === 410) return '아이디어 저장소의 이슈 기능이 꺼져 있습니다.';
      if (e.status === 422) return '저장할 수 없는 내용입니다. 제목이 비어 있거나 너무 깁니다.';
      return '요청을 처리하지 못했습니다 (' + e.status + '). 잠시 뒤 다시 시도해 주세요.';
    }

    /* ── 글 읽기: #주제 와 [[연결]] ── */
    var TAG_RE = /(^|[\s(,])#([\p{L}\p{N}_-]{1,30})/gu;
    var REF_RE = /\[\[([^\[\]\n]{1,80})\]\]/g;
    function parseTags(text) {
      var out = [], seen = {}, m;
      TAG_RE.lastIndex = 0;
      while ((m = TAG_RE.exec(text))) {
        if (/^\d+$/.test(m[2])) continue;          // #12 같은 번호는 주제가 아니다
        var key = m[2].toLowerCase();
        if (!seen[key]) { seen[key] = 1; out.push(m[2]); }
      }
      return out;
    }
    function parseRefs(text) {
      var out = [], m;
      REF_RE.lastIndex = 0;
      while ((m = REF_RE.exec(text))) out.push(m[1].trim());
      return out;
    }
    function norm(t) { return String(t).trim().toLowerCase().replace(/\s+/g, ' '); }
    function toIdea(is) {
      var title = is.title || '', body = is.body || '';
      var likes = is.reactions ? (is.reactions['+1'] || 0) : 0, comments = is.comments || 0;
      return {
        n: is.number, title: title, body: body,
        by: is.user ? is.user.login : '', avatar: is.user ? is.user.avatar_url : '',
        at: is.created_at, up: is.updated_at,
        likes: likes, comments: comments, score: likes * 2 + comments + 1,
        tags: parseTags(title + '\n' + body), refs: parseRefs(body)
      };
    }
    function tagLine(raw) {   // "헬스케어, AI 스피커" → "#헬스케어 #AI_스피커"
      return String(raw || '').split(/[,\n]/).map(function (t) {
        return t.trim().replace(/^#+/, '').replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 30);
      }).filter(function (t) { return t && !/^\d+$/.test(t); }).map(function (t) { return '#' + t; }).join(' ');
    }
    function topics() {   // 주제별 관심도 합계, 큰 순
      var map = {};
      S.ideas.forEach(function (it) {
        it.tags.forEach(function (t) {
          var k = t.toLowerCase();
          if (!map[k]) map[k] = { key: k, label: t, score: 0, count: 0 };
          map[k].score += it.score; map[k].count++;
        });
      });
      return Object.keys(map).map(function (k) { return map[k]; })
        .sort(function (a, b) { return b.score - a.score || b.count - a.count || a.label.localeCompare(b.label, 'ko'); });
    }
    function findByTitle(title) {
      var k = norm(title);
      for (var i = 0; i < S.ideas.length; i++) if (norm(S.ideas[i].title) === k) return S.ideas[i];
      return null;
    }

    /* ── 들어가기 / 나가기 ── */
    var gateForm = $('idGateForm'), gateMsg = $('idGateMsg'), tokenInput = $('idToken');
    function say(node, text, bad) { node.textContent = text || ''; node.classList.toggle('bad', !!bad); }
    function saved() {
      try { return sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || ''; } catch (e) { return ''; }
    }
    function forget() { try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); } catch (e) { /* 저장소를 못 쓰는 브라우저 */ } }
    function signOut(message) {
      S.token = ''; S.me = null; S.ideas = []; S.topic = null;
      clearInterval(S.timer);
      forget();
      app.hidden = true; $('idMe').hidden = true; gate.hidden = false;
      say(gateMsg, message || '', !!message);
    }
    function enter(token, remember, quiet) {
      S.token = token;
      var btn = gateForm.querySelector('.id-btn');
      btn.disabled = true;
      if (!quiet) say(gateMsg, '확인하는 중입니다…');
      return api('/user').then(function (me) {
        S.me = me;
        return api(repoPath());
      }).then(function (repo) {
        if (repo && repo.has_issues === false) { var e = new Error('issues off'); e.status = 410; throw e; }
        try {
          forget();
          (remember ? localStorage : sessionStorage).setItem(KEY, token);
        } catch (e) { /* 저장하지 못해도 이번 접속은 계속한다 */ }
        tokenInput.value = '';
        say(gateMsg, '');
        gate.hidden = true; app.hidden = false;
        $('idWho').textContent = S.me.login;
        $('idMe').hidden = false;
        if (!graph) graph = makeGraph($('idSvg'));
        clearInterval(S.timer);
        S.timer = setInterval(function () { if (!document.hidden && !$('ideaDialog').open) load(true); }, 120000);
        return load(false);
      }).catch(function (e) {
        S.token = ''; S.me = null;
        if (quiet && e && e.status === 401) { forget(); say(gateMsg, '저장해 둔 토큰이 만료됐습니다. 새 토큰을 넣어 주세요.', true); }
        else say(gateMsg, explain(e), true);   // 연결 문제일 때는 저장해 둔 토큰을 지우지 않는다
      }).then(function () { btn.disabled = false; });
    }
    gateForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var t = tokenInput.value.trim();
      if (!t) { say(gateMsg, '토큰을 넣어 주세요.', true); return; }
      enter(t, $('idRemember').checked, false);
    });
    $('idOut').addEventListener('click', function () { signOut(''); });
    $('idRefresh').addEventListener('click', function () { load(false); });

    /* ── 목록 불러오기 ── */
    var newMsg = $('idNewMsg');
    function load(silent) {
      if (S.loading) return Promise.resolve();
      S.loading = true;
      var all = [];
      function page(p) {
        return api(repoPath('/issues?state=open&sort=created&direction=desc&per_page=100&page=' + p)).then(function (rows) {
          all = all.concat(rows.filter(function (r) { return !r.pull_request; }));
          return rows.length === 100 && p < 3 ? page(p + 1) : null;
        });
      }
      return page(1).then(function () {
        S.ideas = all.map(toIdea);
        if (S.topic && !topics().some(function (t) { return t.key === S.topic; })) S.topic = null;
        render();
        if (!silent) say(newMsg, '');
      }).catch(function (e) {
        if (e && e.status === 401) { signOut(explain(e)); return; }
        if (!silent) say(newMsg, explain(e), true);
      }).then(function () { S.loading = false; });
    }

    /* ── 화면 그리기 ── */
    function visible() {
      var items = S.topic ? S.ideas.filter(function (it) { return it.tags.some(function (t) { return t.toLowerCase() === S.topic; }); }) : S.ideas.slice();
      items.sort(S.sort === 'hot'
        ? function (a, b) { return b.score - a.score || Date.parse(b.at) - Date.parse(a.at); }
        : function (a, b) { return Date.parse(b.at) - Date.parse(a.at); });
      return items;
    }
    function render() {
      var tp = topics(), top = tp.length ? tp[0].score : 1;
      // 주제 순위
      var tl = $('idTopics');
      tl.replaceChildren();
      tp.forEach(function (t) {
        var b = el('button', { class: 'id-topic', type: 'button', 'data-topic': t.key, 'aria-pressed': S.topic === t.key ? 'true' : 'false' },
          el('span', { text: '#' + t.label }), el('small', { text: '아이디어 ' + t.count + ' · 관심도 ' + t.score }), el('em'));
        b.querySelector('em').style.setProperty('--w', Math.max(6, Math.round(t.score / top * 100)) + '%');
        tl.append(el('li', null, b));
      });
      if (!tp.length) tl.append(el('li', { class: 'nt-empty', text: '아직 주제가 없습니다. 글에 #주제 를 붙이면 여기에 모입니다.' }));
      $('idTagList').replaceChildren.apply($('idTagList'), tp.map(function (t) { return el('option', { value: t.label }); }));
      // 아이디어 목록
      var items = visible(), ul = $('idList');
      $('idListLabel').textContent = S.topic ? '#' + (tp.filter(function (t) { return t.key === S.topic; })[0] || {}).label : '아이디어';
      $('idCount').textContent = String(items.length);
      ul.replaceChildren();
      items.forEach(function (it) {
        ul.append(el('li', null, el('button', { class: 'id-item', type: 'button', 'data-n': it.n },
          el('strong', { text: it.title }),
          el('span', null,
            el('b', { text: '관심 ' + it.likes }), el('span', { text: '댓글 ' + it.comments }),
            el('span', { text: it.by }), el('span', { text: ago(it.at) }),
            it.tags.length ? el('span', { text: it.tags.map(function (t) { return '#' + t; }).join(' ') }) : null))));
      });
      if (!items.length) ul.append(el('li', { class: 'nt-empty', text: S.ideas.length ? '이 주제의 아이디어가 없습니다.' : '아직 아이디어가 없습니다. 위 칸에 첫 생각을 적어 보세요.' }));
      // 그림
      $('idVoid').hidden = S.ideas.length > 0;
      if (graph) { graph.set(S.ideas, tp); graph.select(S.topic); }
    }
    $('idTopics').addEventListener('click', function (ev) {
      var b = ev.target.closest('.id-topic');
      if (!b) return;
      S.topic = S.topic === b.dataset.topic ? null : b.dataset.topic;
      render();
    });
    $('idSort').addEventListener('click', function (ev) {
      var b = ev.target.closest('.tf-btn');
      if (!b) return;
      S.sort = b.dataset.sort;
      Array.prototype.forEach.call($('idSort').querySelectorAll('.tf-btn'), function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      render();
    });
    $('idList').addEventListener('click', function (ev) {
      var b = ev.target.closest('.id-item');
      if (!b) return;
      if (ev.detail > 0) b.classList.add('quiet');   // 마우스로 눌렀을 때는 창을 닫은 뒤 테두리를 남기지 않는다
      openIdea(+b.dataset.n, ev.detail > 0);
    });

    /* ── 새 글 남기기 ── */
    var newForm = $('idNew'), newTitle = $('idNewTitle'), newTags = $('idNewTags'), newBody = $('idNewBody'), newMore = $('idNewMore');
    newMore.addEventListener('click', function () {
      var open = newBody.hidden;
      newBody.hidden = !open;
      newMore.setAttribute('aria-expanded', open ? 'true' : 'false');
      newMore.textContent = open ? '간단히 쓰기' : '자세히 쓰기';
      if (open) newBody.focus();
    });
    newForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var title = newTitle.value.trim();
      if (!title) { say(newMsg, '한 줄이라도 적어 주세요.', true); newTitle.focus(); return; }
      var tags = tagLine(newTags.value);
      var body = [newBody.hidden ? '' : newBody.value.trim(), tags].filter(Boolean).join('\n\n');
      var btn = newForm.querySelector('.id-btn');
      btn.disabled = true; say(newMsg, '남기는 중입니다…');
      api(repoPath('/issues'), { method: 'POST', body: { title: title.slice(0, 200), body: body } }).then(function (is) {
        S.ideas.unshift(toIdea(is));
        newTitle.value = ''; newTags.value = ''; newBody.value = '';
        say(newMsg, '남겼습니다.');
        render();
        newTitle.focus();
      }).catch(function (e) {
        if (e && e.status === 401) { signOut(explain(e)); return; }
        say(newMsg, explain(e), true);
      }).then(function () { btn.disabled = false; });
    });

    /* ── 상세 창 ── */
    var dlg = $('ideaDialog'), body = $('iddBody'), cur = null;
    function richText(text) {   // 글 속의 #주제, [[연결]], 주소를 누를 수 있게 만든다
      var frag = document.createDocumentFragment();
      var re = /\[\[([^\[\]\n]{1,80})\]\]|(https?:\/\/[^\s<>"')\]]+)|(^|[\s(,])#([\p{L}\p{N}_-]{1,30})/gu, last = 0, m;
      while ((m = re.exec(text))) {
        if (m[1] != null) {
          frag.append(text.slice(last, m.index));
          var target = findByTitle(m[1]);
          frag.append(target
            ? el('button', { class: 'idd-ref', type: 'button', 'data-n': target.n, text: m[1].trim() })
            : el('span', { class: 'idd-ref missing', title: '같은 제목의 아이디어가 아직 없습니다', text: m[1].trim() }));
        } else if (m[2] != null) {
          frag.append(text.slice(last, m.index));
          var href = httpUrl(m[2]);
          frag.append(href ? el('a', { href: href, target: '_blank', rel: 'noopener', text: m[2] }) : m[2]);
        } else {
          frag.append(text.slice(last, m.index) + m[3]);
          frag.append(/^\d+$/.test(m[4]) ? '#' + m[4] : el('button', { class: 'idd-tag', type: 'button', 'data-topic': m[4].toLowerCase(), text: '#' + m[4] }));
        }
        last = re.lastIndex;
      }
      frag.append(text.slice(last));
      return frag;
    }
    function avatar(url) {
      return /^https:\/\/avatars\.githubusercontent\.com\//.test(url || '') ? el('img', { src: url, alt: '', width: 24, height: 24, loading: 'lazy' }) : null;
    }
    function openIdea(n, byPointer) {
      var it = S.ideas.filter(function (x) { return x.n === n; })[0];
      if (!it) return;
      $('idClose').classList.toggle('quiet', !!byPointer);
      cur = { idea: it, mine: null, who: [], comments: null };
      drawIdea();
      if (!dlg.open) dlg.showModal();
      body.scrollTop = 0;
      var token = cur;
      api(repoPath('/issues/' + n + '/reactions?content=%2B1&per_page=100')).then(function (rows) {
        if (cur !== token) return;
        cur.who = rows.map(function (r) { return r.user ? r.user.login : ''; }).filter(Boolean);
        var mine = rows.filter(function (r) { return r.user && S.me && r.user.login === S.me.login; })[0];
        cur.mine = mine ? mine.id : 0;
        it.likes = rows.length; it.score = it.likes * 2 + it.comments + 1;
        drawIdea();
      }).catch(function () { if (cur === token) { cur.mine = 0; drawIdea(); } });
      api(repoPath('/issues/' + n + '/comments?per_page=100')).then(function (rows) {
        if (cur !== token) return;
        cur.comments = rows;
        it.comments = rows.length; it.score = it.likes * 2 + it.comments + 1;
        drawIdea();
      }).catch(function () { if (cur === token) { cur.comments = []; drawIdea(); } });
    }
    function drawIdea(editing) {
      var it = cur.idea, own = S.me && it.by === S.me.login;
      var keep = body.querySelector('.idd-form textarea'), draft = keep ? keep.value : '';
      body.replaceChildren();
      body.append(el('p', { class: 'idd-meta' }, avatar(it.avatar), el('b', { text: it.by }), el('span', { text: ago(it.at) })));
      if (editing) {
        var ti = el('input', { class: 'id-input', id: 'idTitle', value: it.title, maxlength: 200, 'aria-label': '제목' });
        var ta = el('textarea', { class: 'id-area', rows: 8, 'aria-label': '내용' });
        ta.value = it.body;
        var msg = el('p', { class: 'id-msg', role: 'status' });
        var form = el('form', { class: 'idd-edit' }, ti, ta,
          el('div', { class: 'idd-edit-row' }, el('button', { class: 'id-btn', type: 'submit', text: '저장' }),
            el('button', { class: 'more', type: 'button', text: '취소', onclick: function () { drawIdea(); } })), msg);
        form.addEventListener('submit', function (ev) {
          ev.preventDefault();
          var t = ti.value.trim();
          if (!t) { say(msg, '제목을 적어 주세요.', true); return; }
          say(msg, '저장하는 중입니다…');
          api(repoPath('/issues/' + it.n), { method: 'PATCH', body: { title: t, body: ta.value } }).then(function (is) {
            var fresh = toIdea(is);
            fresh.likes = it.likes; fresh.comments = it.comments; fresh.score = it.score;
            S.ideas[S.ideas.indexOf(it)] = fresh; cur.idea = fresh;
            render(); drawIdea();
          }).catch(function (e) { say(msg, explain(e), true); });
        });
        body.append(form);
        ti.focus();
        return;
      }
      body.append(el('h3', { id: 'idTitle', text: it.title }));
      var text = el('div', { class: 'idd-text' });
      text.append(richText(it.body));
      body.append(text);

      var like = el('button', { class: 'idd-like', type: 'button', 'aria-pressed': cur.mine ? 'true' : 'false', text: '관심 있어요 ' + it.likes });
      if (cur.mine === null) like.disabled = true;
      like.addEventListener('click', toggleLike);
      var acts = el('div', { class: 'idd-actions' }, like,
        cur.who.length ? el('span', { class: 'idd-who', text: cur.who.join(', ') }) : null,
        own ? el('span', { class: 'idd-own' },
          el('button', { class: 'more', type: 'button', text: '수정', onclick: function () { drawIdea(true); } }),
          el('button', { class: 'more', type: 'button', text: '보관', onclick: archive })) : null);
      body.append(acts, el('p', { class: 'id-msg', id: 'iddMsg', role: 'status' }));

      var cs = el('section', { class: 'idd-comments' }, el('h4', { text: '댓글 ' + (cur.comments ? cur.comments.length : it.comments) }));
      var ul = el('ul');
      (cur.comments || []).forEach(function (c) {
        ul.append(el('li', null, el('small', null, el('b', { text: c.user ? c.user.login : '' }), ago(c.created_at)), el('p', { text: c.body || '' })));
      });
      if (cur.comments === null) ul.append(el('li', null, el('small', { text: '댓글을 불러오는 중입니다…' })));
      var ta2 = el('textarea', { class: 'id-area', rows: 3, placeholder: '생각을 보태 주세요', 'aria-label': '댓글' });
      ta2.value = draft;
      var cform = el('form', { class: 'idd-form' }, ta2, el('button', { class: 'id-btn', type: 'submit', text: '댓글 남기기' }));
      cform.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var v = ta2.value.trim();
        if (!v) { ta2.focus(); return; }
        var b = cform.querySelector('.id-btn');
        b.disabled = true;
        api(repoPath('/issues/' + it.n + '/comments'), { method: 'POST', body: { body: v } }).then(function (c) {
          cur.comments = (cur.comments || []).concat([c]);
          it.comments = cur.comments.length; it.score = it.likes * 2 + it.comments + 1;
          ta2.value = '';
          render(); drawIdea();
        }).catch(function (e) { b.disabled = false; say($('iddMsg'), explain(e), true); });
      });
      cs.append(ul, cform);
      body.append(cs);
    }
    function toggleLike() {
      var it = cur.idea, token = cur, btn = body.querySelector('.idd-like');
      if (cur.mine === null) return;
      btn.disabled = true;
      var req = cur.mine
        ? api(repoPath('/issues/' + it.n + '/reactions/' + cur.mine), { method: 'DELETE' }).then(function () {
            token.mine = 0;
            token.who = token.who.filter(function (w) { return !S.me || w !== S.me.login; });
          })
        : api(repoPath('/issues/' + it.n + '/reactions'), { method: 'POST', body: { content: '+1' } }).then(function (r) {
            token.mine = r.id;
            if (S.me && token.who.indexOf(S.me.login) < 0) token.who.push(S.me.login);
          });
      req.then(function () {
        it.likes = token.who.length; it.score = it.likes * 2 + it.comments + 1;
        render();
        if (cur === token) drawIdea();
      }).catch(function (e) {
        if (cur === token) { drawIdea(); say($('iddMsg'), explain(e), true); }
      });
    }
    function archive() {
      var it = cur.idea;
      if (!confirm('이 아이디어를 보관할까요? 목록과 그림에서 내려가고, GitHub 저장소의 닫힌 이슈에는 남습니다.')) return;
      api(repoPath('/issues/' + it.n), { method: 'PATCH', body: { state: 'closed' } }).then(function () {
        S.ideas = S.ideas.filter(function (x) { return x !== it; });
        dlg.close(); render();
      }).catch(function (e) { say($('iddMsg'), explain(e), true); });
    }
    body.addEventListener('click', function (ev) {
      var ref = ev.target.closest('button.idd-ref'), tag = ev.target.closest('button.idd-tag');
      if (ref) openIdea(+ref.dataset.n, ev.detail > 0);
      if (tag) { S.topic = tag.dataset.topic; dlg.close(); render(); $('ideas').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); }
    });
    $('idClose').addEventListener('click', function () { dlg.close(); });
    dlg.addEventListener('click', function (ev) { if (ev.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { cur = null; $('idClose').classList.remove('quiet'); });

    /* ── 그래프: 주제와 아이디어를 잇는 그림 ── */
    function makeGraph(svg) {
      var root = svgEl('g'), gL = svgEl('g'), gN = svgEl('g');
      root.append(gL, gN); svg.append(root);
      var nodes = [], links = [], byId = {}, keep = {};
      var W = 0, H = 0, k = 1, tx = 0, ty = 0, alpha = 0, raf = 0, userView = false, hover = null, picked = null;
      var lastSig = '';
      var hint = $('idHint'), hintDefault = hint.innerHTML;

      function size() {
        var r = svg.getBoundingClientRect();
        W = r.width; H = r.height;
      }
      function radius(n) {
        return n.type === 'topic' ? Math.min(40, 11 + 3.3 * Math.sqrt(n.score)) : Math.min(20, 6 + 2.1 * Math.sqrt(n.score));
      }
      function short(t, max) { return t.length > max ? t.slice(0, max - 1) + '…' : t; }

      function set(ideas, tps) {
        nodes.forEach(function (n) { keep[n.id] = { x: n.x, y: n.y }; });
        var next = [], nextLinks = [], ids = {};
        tps.forEach(function (t) { next.push({ id: 't:' + t.key, type: 'topic', key: t.key, label: '#' + t.label, score: t.score, info: '아이디어 ' + t.count + '개, 관심도 ' + t.score }); });
        ideas.forEach(function (it) {
          next.push({ id: 'i:' + it.n, type: 'idea', n: it.n, label: it.title, score: it.score, hot: it.likes >= 2, info: '관심 ' + it.likes + ', 댓글 ' + it.comments + ', ' + it.by });
        });
        next.forEach(function (n) { ids[n.id] = n; n.r = radius(n); n.links = []; });
        ideas.forEach(function (it) {
          it.tags.forEach(function (t) { nextLinks.push({ s: ids['i:' + it.n], t: ids['t:' + t.toLowerCase()], ref: false }); });
          it.refs.forEach(function (title) {
            var other = findByTitle(title);
            if (other && other.n !== it.n) nextLinks.push({ s: ids['i:' + it.n], t: ids['i:' + other.n], ref: true });
          });
        });
        nextLinks = nextLinks.filter(function (l) { return l.s && l.t; });
        nextLinks.forEach(function (l) { l.s.links.push(l); l.t.links.push(l); });
        // 자리: 전에 있던 점은 그 자리, 새 점은 이어진 점 근처나 가운데 둘레
        var fresh = 0;
        next.forEach(function (n, i) {
          var old = keep[n.id];
          if (old) { n.x = old.x; n.y = old.y; return; }
          fresh++;
          var near = null;
          n.links.forEach(function (l) { var o = l.s === n ? l.t : l.s; if (keep[o.id]) near = keep[o.id]; });
          var a = i * 2.399963, d = near ? 40 : 60 + 14 * Math.sqrt(i);
          n.x = (near ? near.x : 0) + Math.cos(a) * d; n.y = (near ? near.y : 0) + Math.sin(a) * d;
        });
        next.forEach(function (n) { n.vx = 0; n.vy = 0; });
        nodes = next; links = nextLinks; byId = ids;
        build();
        var sig = next.map(function (n) { return n.id + ':' + n.r.toFixed(1); }).join('|') + '/' + nextLinks.length;
        if (sig !== lastSig) heat(fresh ? .9 : .3);   // 달라진 게 있을 때만 다시 자리를 잡는다
        else draw();
        lastSig = sig;
      }
      function build() {
        gL.replaceChildren(); gN.replaceChildren();
        links.forEach(function (l) { l.el = svgEl('line', { class: 'gl' + (l.ref ? ' ref' : '') }); gL.append(l.el); });
        var ideaCount = 0;
        nodes.forEach(function (n) {
          if (n.type === 'idea') ideaCount++;
          var g = svgEl('g', { class: 'gn ' + n.type + (n.hot ? ' hot' : ''), 'data-id': n.id });
          var c = svgEl('circle', { r: n.r.toFixed(1) });
          var t = svgEl('text', { y: (n.r + (n.type === 'topic' ? 18 : 15)).toFixed(1) });
          t.textContent = n.type === 'topic' ? short(n.label, 16) : short(n.label, 14);
          g.append(c, t);
          n.el = g; gN.append(g);
        });
        svg.classList.toggle('dense', ideaCount > (W && W < 420 ? 6 : 12));   // 아이디어가 많아지면 이름은 가리킬 때만 보인다
        paintHighlight();
      }
      function step() {
        var i, j, a, b, dx, dy, d2, d, f, n = nodes.length;
        for (i = 0; i < n; i++) {
          a = nodes[i];
          for (j = i + 1; j < n; j++) {
            b = nodes[j];
            dx = b.x - a.x; dy = b.y - a.y;
            d2 = dx * dx + dy * dy;
            if (d2 < .01) { dx = (i % 2 ? 1 : -1) * .5; dy = .5; d2 = .5; }
            d = Math.sqrt(d2);
            f = 9000 * alpha / d2;                         // 서로 밀어내기
            var minD = a.r + b.r + 44;
            if (d < minD) f += (minD - d) * .12;           // 겹치지 않게
            dx /= d; dy /= d;
            a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
          }
        }
        links.forEach(function (l) {
          var s = l.s, t = l.t, lx = t.x - s.x, ly = t.y - s.y, ld = Math.sqrt(lx * lx + ly * ly) || 1;
          var rest = s.r + t.r + (l.ref ? 104 : 80), pull = (ld - rest) / ld * .07 * alpha;
          s.vx += lx * pull; s.vy += ly * pull; t.vx -= lx * pull; t.vy -= ly * pull;
        });
        nodes.forEach(function (m) {
          var g = m.links.length ? .02 : .034;              // 가운데로 모으기. 혼자 있는 점은 더 세게
          m.vx -= m.x * g * alpha; m.vy -= m.y * g * alpha;
          if (m.fx != null) { m.x = m.fx; m.y = m.fy; m.vx = 0; m.vy = 0; return; }
          m.vx *= .84; m.vy *= .84;
          m.x += m.vx; m.y += m.vy;
        });
        alpha *= .986;
      }
      function fit(instant) {
        if (!nodes.length || !W) return;
        var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        nodes.forEach(function (n) {
          x0 = Math.min(x0, n.x - n.r - 46); x1 = Math.max(x1, n.x + n.r + 46);
          y0 = Math.min(y0, n.y - n.r - 20); y1 = Math.max(y1, n.y + n.r + 34);
        });
        var nk = Math.max(.35, Math.min(1.12, Math.min((W - 24) / (x1 - x0), (H - 70) / (y1 - y0))));
        var ntx = W / 2 - (x0 + x1) / 2 * nk, nty = (H - 26) / 2 - (y0 + y1) / 2 * nk;
        var e = instant ? 1 : .16;
        k += (nk - k) * e; tx += (ntx - tx) * e; ty += (nty - ty) * e;
      }
      function draw() {
        root.setAttribute('transform', 'translate(' + tx.toFixed(1) + ',' + ty.toFixed(1) + ') scale(' + k.toFixed(3) + ')');
        nodes.forEach(function (n) { n.el.setAttribute('transform', 'translate(' + n.x.toFixed(1) + ',' + n.y.toFixed(1) + ')'); });
        links.forEach(function (l) {
          l.el.setAttribute('x1', l.s.x.toFixed(1)); l.el.setAttribute('y1', l.s.y.toFixed(1));
          l.el.setAttribute('x2', l.t.x.toFixed(1)); l.el.setAttribute('y2', l.t.y.toFixed(1));
        });
      }
      function frame() {
        raf = 0;
        if (alpha > .02) { step(); step(); }
        if (!userView) fit(false);
        draw();
        if (alpha > .02 || dragNode) raf = requestAnimationFrame(frame);
        else if (!userView) { fit(true); draw(); }
      }
      function heat(v) {
        alpha = Math.max(alpha, v);
        if (!W) size();
        if (reduce || document.hidden) {       // 움직임을 줄인 환경: 한 번에 계산해서 바로 보여 준다
          for (var i = 0; i < 320 && alpha > .02; i++) step();
          alpha = 0;
          if (!userView) fit(true);
          draw();
          return;
        }
        if (!raf) raf = requestAnimationFrame(frame);
      }
      function neighbors(n) {
        var set = {}; set[n.id] = 1;
        n.links.forEach(function (l) { set[l.s.id] = 1; set[l.t.id] = 1; });
        return set;
      }
      function paintHighlight() {
        var focus = hover || (picked && byId['t:' + picked]) || null;
        svg.classList.toggle('hl', !!focus);
        var on = focus ? neighbors(focus) : {};
        nodes.forEach(function (n) { n.el.classList.toggle('on', !!on[n.id]); });
        links.forEach(function (l) { l.el.classList.toggle('on', !!focus && (l.s === focus || l.t === focus)); });
        if (hover) { hint.replaceChildren(el('b', { text: hover.label }), el('span', { text: hover.info })); }
        else hint.innerHTML = hintDefault;
      }
      function nodeAt(target) {
        var g = target.closest ? target.closest('.gn') : null;
        return g ? byId[g.getAttribute('data-id')] : null;
      }

      // 마우스: 점은 끌어 옮기고, 빈 곳은 끌어서 화면을 옮긴다. 터치는 누르기만 받는다(세로 스크롤을 막지 않는다).
      var dragNode = null, pan = null, moved = false, down = null;
      svg.addEventListener('pointerdown', function (ev) {
        if (ev.pointerType === 'touch' || ev.button !== 0) return;
        down = { x: ev.clientX, y: ev.clientY }; moved = false;
        dragNode = nodeAt(ev.target);
        if (!dragNode) pan = { tx: tx, ty: ty };
        svg.setPointerCapture(ev.pointerId);
      });
      svg.addEventListener('pointermove', function (ev) {
        if (!down) {
          if (ev.pointerType === 'touch') return;
          var h = nodeAt(ev.target);
          if (h !== hover) { hover = h; paintHighlight(); }
          return;
        }
        var dx = ev.clientX - down.x, dy = ev.clientY - down.y;
        if (!moved && dx * dx + dy * dy < 16) return;
        moved = true;
        if (dragNode) {
          var r = svg.getBoundingClientRect();
          dragNode.fx = (ev.clientX - r.left - tx) / k; dragNode.fy = (ev.clientY - r.top - ty) / k;
          userView = true;
          heat(.35);
        } else if (pan) {
          userView = true; tx = pan.tx + dx; ty = pan.ty + dy;
          svg.classList.add('panning');
          draw();
        }
      });
      function up(ev) {
        if (!down) return;
        if (dragNode) { dragNode.fx = null; dragNode.fy = null; }
        var target = dragNode;
        dragNode = null; pan = null; down = null;
        svg.classList.remove('panning');
        try { svg.releasePointerCapture(ev.pointerId); } catch (e) { /* 이미 풀림 */ }
        if (!moved && target && ev.type === 'pointerup') pick(target);
      }
      svg.addEventListener('pointerup', up);
      svg.addEventListener('pointercancel', up);
      svg.addEventListener('pointerleave', function () { if (!down && hover) { hover = null; paintHighlight(); } });
      svg.addEventListener('click', function (ev) {   // 터치로 누른 경우
        if (ev.pointerType && ev.pointerType !== 'touch') return;
        if (ev.pointerType === undefined && ev.detail !== 0 && !('ontouchstart' in window)) return;
        var n = nodeAt(ev.target);
        if (n) pick(n);
      });
      function pick(n) {
        if (n.type === 'idea') openIdea(n.n, true);
        else { S.topic = S.topic === n.key ? null : n.key; render(); }
      }
      function zoom(mult) {
        userView = true;
        var nk = Math.max(.3, Math.min(2.4, k * mult));
        tx = W / 2 - (W / 2 - tx) * nk / k; ty = H / 2 - (H / 2 - ty) * nk / k; k = nk;
        draw();
      }
      $('idZoomIn').addEventListener('click', function () { zoom(1.25); });
      $('idZoomOut').addEventListener('click', function () { zoom(.8); });
      $('idFit').addEventListener('click', function () { userView = false; fit(true); draw(); });
      if (window.ResizeObserver) new ResizeObserver(function () { size(); if (!userView) { fit(true); draw(); } }).observe(svg);
      size();

      return {
        set: set,
        select: function (key) { picked = key; paintHighlight(); }
      };
    }

    /* ── 시작: 저장해 둔 토큰이 있으면 바로 들어간다 ── */
    var kept = saved();
    if (kept) {
      var remembered = false;
      try { remembered = !!localStorage.getItem(KEY); } catch (e) { /* 무시 */ }
      enter(kept, remembered, true);
    }
  })();
})();
