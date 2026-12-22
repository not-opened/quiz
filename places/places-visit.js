"use strict";
/* 2026-12-20 새벽 2차: 23곳 명소 해설 — 권역 필터 칩 + '가 본 곳' 체크리스트.
   체크 상태는 이 브라우저의 localStorage에만 저장하고 주소·공유 링크·서버로 보내지 않는다. */
(() => {
  const guide = document.getElementById('place-guide');
  if (!guide || typeof ITEMS === 'undefined') return;
  const AREAS = [
    {key:'all', label:'전체'},
    {key:'seoul', label:'서울'},
    {key:'yeongnam', label:'영남·부산'},
    {key:'honam', label:'호남·충청·제주'},
    {key:'overseas', label:'해외'}
  ];
  function areaOf(region) {
    if (!region || region.indexOf('대한민국') !== 0) return 'overseas';
    const city = region.split('·').pop().trim();
    if (city === '서울') return 'seoul';
    if (city === '부산' || city === '경주' || city === '영주' || city === '진주') return 'yeongnam';
    return 'honam'; // 부여·목포·제주
  }
  const rows = [];
  guide.querySelectorAll('ol.pg-list > li').forEach(li => {
    const strong = li.querySelector('strong');
    const answer = strong ? strong.textContent.trim() : '';
    const item = ITEMS.find(q => q.answer === answer);
    if (!item) return;
    const area = areaOf(item.region);
    li.dataset.id = item.id;
    li.dataset.area = area;
    rows.push({li, id:item.id, answer:item.answer, area});
  });
  if (!rows.length) return;

  const STORE_KEY = 'notopened.places.visited.v1';
  const validIds = new Set(rows.map(r => r.id));
  function readVisited() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
      return new Set(Array.isArray(raw) ? raw.filter(id => validIds.has(id)) : []);
    } catch { return new Set(); }
  }
  function saveVisited(set) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify([...set])); } catch {}
  }
  let visited = readVisited();

  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  };

  /* 2026-12-20 새벽 4차: 상단 명소 기록 요약 · 정복 배지 — 도장(localStorage)과 '가 본 곳' 체크 수를 읽기만 한다. */
  const stampStore = window.notopenedPlaceStamps;
  function readStamps() {
    try {
      if (stampStore && typeof stampStore.list === 'function') {
        return new Set(stampStore.list().filter(id => validIds.has(id)));
      }
    } catch {}
    return new Set();
  }
  function rankFor(n, total) {
    if (n >= total) return {key:'complete', label:'🏆 완주', next:null};
    if (n >= 10) return {key:'traveler', label:'✈️ 여행자', next:{n:total, label:'완주'}};
    if (n >= 5) return {key:'explorer', label:'🧭 탐험가', next:{n:10, label:'여행자'}};
    return {key:'start', label:'🌱 시작', next:{n:5, label:'탐험가'}};
  }

  /* 도구 상자: 권역 필터 칩 + 가 본 곳 체크리스트 진행 막대 */
  const tools = make('div', 'pg-tools');
  const filterBox = make('div', 'pg-filter');
  filterBox.setAttribute('role', 'group');
  filterBox.setAttribute('aria-label', '권역으로 명소 거르기');
  const counts = {};
  AREAS.forEach(a => { counts[a.key] = a.key === 'all' ? rows.length : rows.filter(r => r.area === a.key).length; });
  const chips = [];
  /* 2026-12-23 새벽 5차: ?area= 딥링크(권역 카드 링크·공유 주소) 복원 */
  const areaParam = new URLSearchParams(location.search).get('area');
  let activeArea = AREAS.some(a => a.key === areaParam) ? areaParam : 'all';
  const note = make('p', 'pg-visible-note');
  note.id = 'pgVisibleNote';
  note.setAttribute('role', 'status');

  const progressBox = make('div', 'pg-visit-box');
  const head = make('div', 'pg-visit-head');
  const title = make('strong', '', '가 본 곳 체크리스트');
  const countEl = make('span', 'pg-visit-count', '0 / ' + rows.length + '곳');
  countEl.id = 'pgVisitCount';
  head.append(title, countEl);
  const bar = make('div', 'pg-visit-bar');
  bar.id = 'pgVisitBar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', '가 본 곳 진행');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', String(rows.length));
  bar.setAttribute('aria-valuenow', '0');
  const fill = make('span');
  bar.append(fill);
  const pnote = make('p', 'pg-visit-note', '가 봤거나 맞힌 곳을 눌러 체크해 보세요. 체크한 곳은 이 브라우저에만 저장되고 서버·공유 링크로 보내지 않아요.');
  progressBox.append(head, bar, pnote);

  function applyFilter() {
    let shown = 0;
    rows.forEach(r => {
      const on = activeArea === 'all' || r.area === activeArea;
      r.li.hidden = !on;
      if (on) shown++;
    });
    guide.querySelectorAll('ol.pg-list').forEach(ol => {
      const visible = [...ol.children].some(li => !li.hidden);
      ol.hidden = !visible;
      const h = ol.previousElementSibling;
      if (h && h.tagName === 'H3') h.hidden = !visible;
    });
    chips.forEach(c => c.setAttribute('aria-pressed', String(c.dataset.area === activeArea)));
    const label = (AREAS.find(a => a.key === activeArea) || AREAS[0]).label;
    note.textContent = activeArea === 'all' ? rows.length + '곳 모두 보기' : label + ' · ' + shown + '곳 보는 중';
  }

  /* 권역 카드의 '이 권역만 해설에서 보기' 링크: 필터를 적용하고 해설 제목으로 이동, 주소에 ?area= 남김 */
  document.addEventListener('click', ev => {
    const link = ev.target.closest ? ev.target.closest('a[data-region-filter]') : null;
    if (!link) return;
    const key = link.dataset.regionFilter;
    if (!AREAS.some(a => a.key === key)) return;
    ev.preventDefault();
    activeArea = key;
    applyFilter();
    const heading = document.getElementById('place-guide-title');
    if (heading && heading.scrollIntoView) heading.scrollIntoView({behavior:'smooth', block:'start'});
    const chip = chips.find(c => c.dataset.area === key);
    if (chip) chip.focus({preventScroll:true});
    if (window.history && history.replaceState) {
      const u = new URL(location.href);
      u.searchParams.set('area', key);
      history.replaceState(null, '', u.pathname + u.search + '#place-guide');
    }
  });

  AREAS.forEach(a => {
    if (!counts[a.key]) return;
    const b = make('button', 'pg-chip');
    b.type = 'button';
    b.dataset.area = a.key;
    b.setAttribute('aria-pressed', 'false');
    b.append(document.createTextNode(a.label + ' '), make('span', 'pg-cnt', String(counts[a.key])));
    b.setAttribute('aria-label', a.label + ' ' + counts[a.key] + '곳');
    b.addEventListener('click', () => { activeArea = a.key; applyFilter(); });
    filterBox.append(b);
    chips.push(b);
  });

  rows.forEach(r => {
    const btn = make('button', 'pg-visit');
    btn.type = 'button';
    btn.dataset.visit = r.id;
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', r.answer + ' 가 본 곳으로 체크');
    const mark = make('span', 'pg-visit-boxmark', '✓');
    mark.setAttribute('aria-hidden', 'true');
    btn.append(mark, document.createTextNode('가 봤어요'));
    btn.addEventListener('click', () => {
      if (visited.has(r.id)) visited.delete(r.id); else visited.add(r.id);
      saveVisited(visited);
      render();
    });
    r.li.insertBefore(btn, r.li.firstChild);
    r.btn = btn;
  });

  /* 상단 요약 박스: 가 본 곳 + 모은 도장 + 정복 배지 */
  const total = rows.length;
  const summary = make('section', 'pg-summary');
  summary.id = 'pg-summary';
  summary.setAttribute('aria-labelledby', 'pgSummaryTitle');
  const sHead = make('div', 'pg-summary-head');
  const sTitle = make('strong', '', '나의 명소 기록');
  sTitle.id = 'pgSummaryTitle';
  const sRank = make('span', 'pg-rank', '');
  sRank.id = 'pgRank';
  sHead.append(sTitle, sRank);
  const sStats = make('div', 'pg-summary-stats');
  const sVisitStat = make('span', '', '가 본 곳 ');
  const sVisited = make('strong', '', '0 / ' + total + '곳');
  sVisited.id = 'pgSumVisited';
  sVisitStat.append(sVisited);
  const sStampStat = make('span', '', '모은 도장 ');
  const sStamps = make('strong', '', '0 / ' + total + '개');
  sStamps.id = 'pgSumStamps';
  sStampStat.append(sStamps);
  sStats.append(sVisitStat, sStampStat);
  const sBar = make('div', 'pg-summary-bar');
  sBar.id = 'pgSumBar';
  sBar.setAttribute('role', 'progressbar');
  sBar.setAttribute('aria-label', '가 본 곳 정복 진행');
  sBar.setAttribute('aria-valuemin', '0');
  sBar.setAttribute('aria-valuemax', String(total));
  sBar.setAttribute('aria-valuenow', '0');
  const sFill = make('span');
  sFill.id = 'pgSumFill';
  sBar.append(sFill);
  const sNext = make('p', 'pg-summary-next', '');
  sNext.id = 'pgSumNext';
  sNext.setAttribute('role', 'status');
  const sNote = make('p', 'pg-summary-note', '도장과 가 본 곳 기록은 이 브라우저에만 저장돼요. 체크가 쌓이면 위 배지가 올라가요.');
  /* 2026-12-20 새벽 5차: '내 기록 문구 복사' + 친구에게 문제 내기 버튼 — 문구에는 개인정보·URL 파라미터 0 */
  const sActions = make('div', 'pg-summary-actions');
  const sCopy = make('button', 'pg-copy-btn', '📋 내 기록 문구 복사');
  sCopy.type = 'button';
  sCopy.id = 'pgCopyRecord';
  const sFriend = make('a', 'pg-friend-btn', '👥 친구에게 문제 내기 →');
  sFriend.href = './friend/';
  sFriend.id = 'pgFriendLink';
  const sStatus = make('p', 'pg-summary-status');
  sStatus.id = 'pgCopyStatus';
  sStatus.setAttribute('role', 'status');
  sStatus.setAttribute('aria-live', 'polite');
  sActions.append(sCopy, sFriend);
  summary.append(sHead, sStats, sBar, sNext, sActions, sStatus, sNote);

  function recordCopyText() {
    const v = visited.size;
    const r = rankFor(v, total);
    return 'notopened.com 한국 명소 체크: 가 본 곳 ' + v + '/' + total + '곳 (' + r.label + ')';
  }
  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    document.body.removeChild(ta);
    if (!ok) throw new Error('copy failed');
  }
  function copyPlain(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
    }
    return Promise.resolve().then(() => legacyCopy(text));
  }
  sCopy.addEventListener('click', () => {
    const text = recordCopyText();
    Promise.resolve().then(() => copyPlain(text)).then(() => {
      sStatus.textContent = '복사했어요: ' + text + ' — 친구에게 붙여넣어 보내 보세요.';
    }).catch(() => {
      sStatus.textContent = '복사하지 못했어요. 기록 문구: ' + text;
    });
  });

  function renderSummary() {
    const v = visited.size;
    const st = readStamps().size;
    sVisited.textContent = v + ' / ' + total + '곳';
    sStamps.textContent = st + ' / ' + total + '개';
    sFill.style.width = (total ? Math.round(v / total * 100) : 0) + '%';
    sBar.setAttribute('aria-valuenow', String(v));
    sBar.setAttribute('aria-valuetext', total + '곳 중 ' + v + '곳 가 봄');
    const r = rankFor(v, total);
    sRank.textContent = r.label;
    sRank.dataset.rank = r.key;
    sRank.setAttribute('aria-label', '정복 배지: ' + r.label + ' (' + total + '곳 중 ' + v + '곳)');
    if (!r.next) sNext.textContent = total + '곳 모두 완주! 아래 도장 지도에서 다른 지역 퀴즈도 마저 모아 보세요.';
    else sNext.textContent = r.next.label + '까지 ' + (r.next.n - v) + '곳 남았어요 — 아래 ' + total + '곳 목록에서 ‘가 봤어요’를 체크하면 배지가 올라가요.';
  }

  function render() {
    rows.forEach(r => r.btn.setAttribute('aria-pressed', String(visited.has(r.id))));
    const n = visited.size;
    countEl.textContent = n + ' / ' + rows.length + '곳';
    fill.style.width = (rows.length ? (n / rows.length * 100) : 0) + '%';
    bar.setAttribute('aria-valuenow', String(n));
    bar.setAttribute('aria-valuetext', rows.length + '곳 중 ' + n + '곳');
    renderSummary();
  }

  document.addEventListener('notopened:stamp-change', renderSummary);
  window.addEventListener('storage', event => {
    if (event.key === STORE_KEY || event.key === null) { visited = readVisited(); render(); }
    else if ((stampStore && event.key === stampStore.key) || event.key === null) renderSummary();
  });

  const choose = document.getElementById('choose');
  const quickLinks = choose ? choose.querySelector('.place-quick-links') : null;
  if (quickLinks) quickLinks.after(summary);
  else if (choose) choose.prepend(summary);

  tools.append(filterBox, note, progressBox);
  const lede = guide.querySelector('.place-guide-lede');
  if (lede) lede.after(tools); else guide.insertBefore(tools, guide.firstChild);
  applyFilter();
  render();
})();
