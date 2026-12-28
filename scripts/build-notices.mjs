#!/usr/bin/env node
// 공지사항 데이터(site/data/notices.json)를 만든다. 배포할 때마다, 그리고 매일 아침 자동으로 실행된다.
//
// 두 곳에서 공고를 모은다.
//   1) K-Startup 공식 오픈API (공공데이터포털 15125364) : 지금 접수 중인 창업 지원사업 공고
//   2) 이 저장소의 '공고' 라벨 이슈 : 팀원이 직접 올린 해커톤·메이커톤·경진대회 등
//
// 환경 변수
//   DATA_GO_KR_KEY     공공데이터포털 인증키. 없으면 K-Startup 수집을 건너뛴다.
//   GITHUB_TOKEN       이슈를 읽을 토큰. 없으면 로그인 없이 읽는다(공개 저장소라 가능).
//   GITHUB_REPOSITORY  '소유자/저장소'. 기본값 Mino0531/INIT
//   PREV_NOTICES_URL   지난번에 배포된 notices.json 주소. K-Startup 수집이 실패하면 여기서 이어 쓴다.
//   KSTARTUP_BASE      (시험용) K-Startup 주소를 바꿔 끼운다.
//   GITHUB_API         (시험용) GitHub API 주소를 바꿔 끼운다.
//
// 어떤 경우에도 실패로 끝나지 않는다. 한쪽이 실패해도 나머지로 파일을 만들어 배포가 멈추지 않게 한다.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'data', 'notices.json');
const KEY = (process.env.DATA_GO_KR_KEY || '').trim();
const REPO = process.env.GITHUB_REPOSITORY || 'Mino0531/INIT';
const GH_API = process.env.GITHUB_API || 'https://api.github.com';
const KSTARTUP_BASES = process.env.KSTARTUP_BASE
  ? [process.env.KSTARTUP_BASE]
  : ['https://apis.data.go.kr/B552735/kisedKstartupService02', 'https://apis.data.go.kr/B552735/kisedKstartupService01'];
const NOTICE_LABEL = '공고';
const TEAM_ROLES = ['OWNER', 'MEMBER', 'COLLABORATOR'];   // 팀원이 올린 이슈만 공지로 쓴다

// 한국 시간 기준 오늘 (YYYY-MM-DD)
const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

const KINDS = ['해커톤', '메이커톤', '아이디어톤', '경진대회', '창업 프로그램'];
export function classify(text) {
  const t = String(text || '');
  if (/해커톤|hackathon/i.test(t)) return '해커톤';
  if (/메이커톤|메이커 톤|make-?a-?thon|makerthon/i.test(t)) return '메이커톤';
  if (/아이디어톤|ideathon/i.test(t)) return '아이디어톤';
  if (/경진대회|공모전|챌린지|콘테스트|경연|오디션|contest|competition|challenge/i.test(t)) return '경진대회';
  return '창업 프로그램';
}

// '20261231', '2026-12-31', '2026.12.31', '2026-12-31 18:00:00' → '2026-12-31'. 알 수 없으면 ''
export function toDate(v) {
  const m = String(v == null ? '' : v).match(/(20\d{2})\D?(\d{1,2})\D?(\d{1,2})/);
  if (!m) return '';
  const mo = m[2].padStart(2, '0'), d = m[3].padStart(2, '0');
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) return '';
  return `${m[1]}-${mo}-${d}`;
}

export function safeUrl(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const u = /^https?:\/\//i.test(s) ? s : (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(s) ? 'https://' + s : '');
  try { return u ? new URL(u).href : ''; } catch { return ''; }
}

const clean = (v, max = 200) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const pick = (row, names) => { for (const n of names) { if (row[n] != null && String(row[n]).trim() !== '') return row[n]; } return ''; };

async function getJson(url, headers = {}, timeoutMs = 20000) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* XML이나 HTML 오류 응답 */ }
  return { ok: res.ok, status: res.status, body, text };
}

// ── 1) K-Startup ───────────────────────────────────────────────────────────
function normalizeKstartup(row) {
  const title = clean(pick(row, ['biz_pbanc_nm', 'intg_pbanc_biz_nm', 'supt_biz_titl_nm', 'titl_nm']));
  if (!title) return null;
  const sn = clean(pick(row, ['pbanc_sn', 'id']), 40);
  const url = safeUrl(pick(row, ['detl_pg_url', 'biz_gdnc_url', 'biz_aply_url']))
    || (sn ? `https://www.k-startup.go.kr/web/contents/bizpbanc-ongoing.do?schM=view&pbancSn=${encodeURIComponent(sn)}` : '');
  return {
    id: 'k-' + (sn || title),
    source: 'kstartup',
    kind: classify(title),
    title,
    org: clean(pick(row, ['pbanc_ntrp_nm', 'sprv_inst', 'biz_prch_dprt_nm']), 80),
    field: clean(pick(row, ['supt_biz_clsfc']), 40),
    region: clean(pick(row, ['supt_regin']), 40),
    target: clean(pick(row, ['aply_trgt']), 120),
    start: toDate(pick(row, ['pbanc_rcpt_bgng_dt'])),
    end: toDate(pick(row, ['pbanc_rcpt_end_dt'])),
    url
  };
}

async function fetchKstartup() {
  if (!KEY) return { ok: false, reason: 'no-key', items: [] };
  let lastError = '';
  for (const base of KSTARTUP_BASES) {
    try {
      const rows = [];
      let total = Infinity;
      for (let page = 1; page <= 15 && rows.length < total; page++) {
        const q = new URLSearchParams({ page: String(page), perPage: '100', returnType: 'json' });
        q.set('cond[rcrt_prgs_yn::EQ]', 'Y');
        // 인증키는 포털이 이미 인코딩해 준 형태(%2B 등)와 원문 형태가 섞여 쓰이므로, 원문으로 되돌린 뒤 한 번만 인코딩한다.
        let rawKey = KEY;
        try { if (/%[0-9a-f]{2}/i.test(KEY)) rawKey = decodeURIComponent(KEY); } catch { /* 그대로 쓴다 */ }
        const url = `${base}/getAnnouncementInformation01?serviceKey=${encodeURIComponent(rawKey)}&${q}`;
        const r = await getJson(url);
        if (!r.ok || !r.body || !Array.isArray(r.body.data)) {
          throw new Error(`HTTP ${r.status} ${clean(r.text, 160)}`);
        }
        if (page === 1 && r.body.data[0]) console.log('[k-startup] 응답 항목 이름:', Object.keys(r.body.data[0]).join(', '));
        rows.push(...r.body.data);
        total = Number(r.body.matchCount ?? r.body.totalCount ?? rows.length);
        if (r.body.data.length < 100) break;
      }
      const seen = new Set();
      const items = rows.map(normalizeKstartup).filter(Boolean)
        .filter(it => !it.end || it.end >= today)
        .filter(it => (seen.has(it.id) ? false : seen.add(it.id)));
      console.log(`[k-startup] ${base.split('/').pop()} : 받은 ${rows.length}건 → 접수 중 ${items.length}건`);
      return { ok: true, items };
    } catch (err) {
      lastError = String(err && err.message || err).replace(KEY, '***');
      console.warn(`[k-startup] ${base.split('/').pop()} 실패: ${lastError}`);
    }
  }
  return { ok: false, reason: 'error', error: lastError, items: [] };
}

// ── 2) 팀원이 올린 이슈 ────────────────────────────────────────────────────
// 이슈 양식은 본문이 "### 항목 이름\n\n값" 꼴로 저장된다.
export function parseForm(body) {
  const out = {};
  const parts = String(body || '').replace(/\r/g, '').split(/^###\s+/m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const name = (nl < 0 ? part : part.slice(0, nl)).trim();
    let value = (nl < 0 ? '' : part.slice(nl + 1)).trim();
    if (value === '_No response_' || value === 'None') value = '';
    out[name] = value;
  }
  return out;
}
const field = (form, word) => { for (const k of Object.keys(form)) { if (k.includes(word)) return form[k]; } return ''; };

export function normalizeIssue(issue) {
  if (issue.pull_request) return null;
  if (!TEAM_ROLES.includes(issue.author_association)) return null;
  const form = parseForm(issue.body);
  const title = clean(String(issue.title || '').replace(/^\s*\[공고\]\s*/, ''));
  if (!title) return null;
  const kindRaw = clean(field(form, '종류'), 20);
  return {
    id: 't-' + issue.number,
    source: 'team',
    kind: KINDS.includes(kindRaw) ? kindRaw : classify(title + ' ' + kindRaw),
    title,
    org: clean(field(form, '주최'), 80),
    field: '',
    region: clean(field(form, '지역'), 40),
    target: clean(field(form, '대상'), 120),
    start: toDate(field(form, '시작')),
    end: toDate(field(form, '마감')),
    url: safeUrl(field(form, '링크')) || safeUrl(issue.html_url),
    note: clean(field(form, '메모'), 300),
    by: clean(issue.user && issue.user.login, 40),
    issue: safeUrl(issue.html_url)
  };
}

async function fetchTeam() {
  try {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'init-notices' };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const rows = [];
    for (let page = 1; page <= 3; page++) {
      const r = await getJson(`${GH_API}/repos/${REPO}/issues?state=open&labels=${encodeURIComponent(NOTICE_LABEL)}&per_page=100&page=${page}`, headers);
      if (!r.ok || !Array.isArray(r.body)) throw new Error(`HTTP ${r.status} ${clean(r.text, 160)}`);
      rows.push(...r.body);
      if (r.body.length < 100) break;
    }
    const items = rows.map(normalizeIssue).filter(Boolean).filter(it => !it.end || it.end >= today);
    console.log(`[팀원 등록] 이슈 ${rows.length}건 → 공지 ${items.length}건`);
    return { ok: true, items };
  } catch (err) {
    const error = String(err && err.message || err);
    console.warn('[팀원 등록] 실패:', error);
    return { ok: false, error, items: [] };
  }
}

// ── 지난번 배포본에서 이어 쓰기 ────────────────────────────────────────────
async function previous() {
  const url = process.env.PREV_NOTICES_URL;
  if (!url) return null;
  try {
    const r = await getJson(url, {}, 10000);
    return r.ok && r.body && Array.isArray(r.body.items) ? r.body : null;
  } catch { return null; }
}

function sortItems(items) {
  return items.sort((a, b) => (a.end || '9999-99-99').localeCompare(b.end || '9999-99-99') || a.title.localeCompare(b.title, 'ko'));
}

async function main() {
  const [k, t] = await Promise.all([fetchKstartup(), fetchTeam()]);
  let kItems = k.items, kAt = k.ok ? new Date().toISOString() : null, tItems = t.items;
  if (!k.ok || !t.ok) {
    const prev = await previous();
    if (prev) {
      if (!k.ok) {
        kItems = prev.items.filter(it => it.source === 'kstartup' && (!it.end || it.end >= today));
        kAt = prev.sources && prev.sources.kstartup && prev.sources.kstartup.fetchedAt || null;
        if (kItems.length) console.log(`[k-startup] 지난 배포본에서 ${kItems.length}건을 이어 씁니다.`);
      }
      if (!t.ok) tItems = prev.items.filter(it => it.source === 'team' && (!it.end || it.end >= today));
    }
  }
  const out = {
    generatedAt: new Date().toISOString(),
    today,
    sources: {
      kstartup: { ok: k.ok, reason: k.ok ? '' : (k.reason || 'error'), count: kItems.length, fetchedAt: kAt },
      team: { ok: t.ok, count: tItems.length }
    },
    items: sortItems([...tItems, ...kItems])
  };
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(out));
  console.log(`notices.json: 모두 ${out.items.length}건 (K-Startup ${kItems.length}, 팀원 등록 ${tItems.length})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(async (err) => {
    // 여기까지 오는 일은 없어야 하지만, 오더라도 빈 파일을 남기고 배포는 계속한다.
    console.error('공지 데이터를 만들지 못했습니다:', err);
    try {
      await mkdir(dirname(OUT), { recursive: true });
      await writeFile(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), today, sources: { kstartup: { ok: false, reason: 'error', count: 0, fetchedAt: null }, team: { ok: false, count: 0 } }, items: [] }));
    } catch { /* 파일도 못 쓰면 사이트가 '불러오지 못했습니다'를 보여 준다 */ }
  });
}
