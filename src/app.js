import { quizData, QUIZ_CATEGORIES } from './data.js';
import { initTouchInteractions } from './touchHandler.js';
import { SPEED_LIMIT_MS, SPEED_LIMIT_SEC, isSpeedRun, displaySeconds } from './speed.js';

const SHARE_BASE_URL = 'https://notopened.com/quiz/';
const STORAGE_KEY = 'notopened.quiz.progress.v1';
const DAILY_KEY = 'notopened.quiz.daily.v1';
const CHALLENGE_KEY = 'notopened.quiz.challenge.v1';
const ROUND_SIZE = 5;
const CYCLE_SIZE = quizData.length;
/* 도전장 링크의 출제일 형식 (KST YYYY-MM-DD) */
const CHALLENGE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const progress = loadProgress();
const activeCategory = resolveCategory();
const dailyMode = resolveDailyMode();
const dailyDate = kstDateKey();
const challenge = resolveChallenge();
let round = [];
let roundCycleReset = false;
let currentIdx = 0;
let score = 0;
let answered = false;
let wrongAnswers = [];
let combo = 0;
let maxCombo = 0;
let retryMode = false;
let roundLog = [];
/* 세트 소요 시간: 화면을 보고 있는 시간만 세어 30초 스피드 표시에 쓴다 (2026-12-10 7차). */
let elapsedMs = 0;
let timerSince = null;
let timerFinished = false;

/* ---------------------------------------------------------------- 상태 저장 */

function emptyProgress() {
  return {
    solved: [],
    bestTimeSec: 0,
    speedRounds: 0,
    cycle: 1,
    totalAnswered: 0,
    totalCorrect: 0,
    bestScore: 0,
    bestRound: 0,
    streakDays: 0,
    lastPlayDate: null,
    wrongByCat: {},
    catStats: {},
    bestCombo: 0,
    perfectRounds: 0,
    /* 누적 오답 문항 ID — 세트가 끝나도 남아 다음에 틀린 문제만 다시 풀 수 있다 (2026-12-10). */
    wrongBank: []
  };
}

/* 주제별 누적 정답/오답 수 — 메인 '내 약점 지도'용. 기존 저장값에는 없으므로 빈 값으로 시작한다. */
function sanitizeCatStats(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  QUIZ_CATEGORIES.forEach((c) => {
    const v = raw[c.slug];
    if (!v || typeof v !== 'object') return;
    const answered = Math.min(99999, Math.max(0, Math.floor(Number(v.answered) || 0)));
    const correct = Math.min(answered, Math.max(0, Math.floor(Number(v.correct) || 0)));
    if (answered > 0) out[c.slug] = { answered, correct };
  });
  return out;
}

function sanitizeWrongByCat(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  QUIZ_CATEGORIES.forEach((c) => {
    const n = Math.floor(Number(raw[c.slug]) || 0);
    if (n > 0) out[c.slug] = Math.min(n, 999);
  });
  return out;
}

function weakestCategory() {
  const entries = Object.entries(progress.wrongByCat || {});
  if (!entries.length) return null;
  entries.sort((a, b) => b[1] - a[1]);
  return { slug: entries[0][0], count: entries[0][1] };
}

function loadProgress() {
  const base = emptyProgress();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) || {};
    const validIds = new Set(quizData.map(q => q.id));
    return {
      solved: Array.isArray(saved.solved) ? [...new Set(saved.solved.filter(id => validIds.has(id)))] : [],
      cycle: Number(saved.cycle) >= 1 ? Math.floor(Number(saved.cycle)) : 1,
      totalAnswered: Math.max(0, Math.floor(Number(saved.totalAnswered) || 0)),
      totalCorrect: Math.max(0, Math.floor(Number(saved.totalCorrect) || 0)),
      bestScore: Math.max(0, Math.floor(Number(saved.bestScore) || 0)),
      bestRound: Math.max(0, Math.floor(Number(saved.bestRound) || 0)),
      streakDays: Math.max(0, Math.floor(Number(saved.streakDays) || 0)),
      lastPlayDate: typeof saved.lastPlayDate === 'string' ? saved.lastPlayDate : null,
      wrongByCat: sanitizeWrongByCat(saved.wrongByCat),
      catStats: sanitizeCatStats(saved.catStats),
      bestCombo: Math.max(0, Math.floor(Number(saved.bestCombo) || 0)),
      perfectRounds: Math.max(0, Math.floor(Number(saved.perfectRounds) || 0)),
      bestTimeSec: Math.min(3600, Math.max(0, Math.floor(Number(saved.bestTimeSec) || 0))),
      speedRounds: Math.max(0, Math.floor(Number(saved.speedRounds) || 0)),
      wrongBank: Array.isArray(saved.wrongBank)
        ? [...new Set(saved.wrongBank.map(id => String(id)).filter(id => validIds.has(id)))]
        : []
    };
  } catch (e) {
    return base;
  }
}

function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch (e) { /* 저장소를 쓸 수 없는 환경(사생활 보호 모드 등)에서도 퀴즈는 계속 진행 */ }
}

/* ------------------------------------------------------- 세트 소요 시간 (30초 스피드) */

function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

function resetTimer() {
  elapsedMs = 0;
  timerFinished = false;
  timerSince = (typeof document !== 'undefined' && document.visibilityState === 'hidden') ? null : nowMs();
  startSpeedMeter();
}

function pauseTimer() {
  if (timerSince === null) return;
  elapsedMs += nowMs() - timerSince;
  timerSince = null;
}

function resumeTimer() {
  if (timerFinished || timerSince !== null) return;
  timerSince = nowMs();
}

function finishTimer() {
  if (timerFinished) return;
  pauseTimer();
  timerFinished = true;
  updateSpeedMeter();
  stopSpeedMeter();
}

/* 화면을 보고 푼 실제 시간(ms). 탭을 벗어난 시간은 세지 않는다. */
function elapsedRawMs() {
  return elapsedMs + (timerSince !== null ? nowMs() - timerSince : 0);
}

function formatSeconds(sec) {
  return sec >= 60 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : `${sec}초`;
}

/* ------------------------------- 풀이 중 30초 스피드 미터 (2026-12-11 2차)
   30초가 얼마나 남았는지 풀면서 보여 준다. 세는 방식은 결과 판정과 같은 타이머(elapsedRawMs)를 쓴다. */
let speedMeterTimer = null;

function updateSpeedMeter() {
  const el = document.getElementById('speedLive');
  const txt = document.getElementById('speedLiveText');
  if (!el || !txt) return;
  const ms = elapsedRawMs();
  if (timerFinished || ms <= 0) {
    el.hidden = true;
    return;
  }
  const leftMs = SPEED_LIMIT_MS - ms;
  const over = leftMs < 0;
  el.hidden = false;
  el.classList.toggle('is-over', over);
  el.classList.toggle('is-hot', !over && leftMs <= 10000);
  txt.textContent = over ? `${SPEED_LIMIT_SEC}초 초과` : `${Math.max(1, Math.ceil(leftMs / 1000))}초 남음`;
}

function startSpeedMeter() {
  stopSpeedMeter();
  updateSpeedMeter();
  if (typeof setInterval !== 'function') return;
  speedMeterTimer = setInterval(updateSpeedMeter, 250);
}

function stopSpeedMeter() {
  if (speedMeterTimer !== null) {
    clearInterval(speedMeterTimer);
    speedMeterTimer = null;
  }
}

function hideSpeedMeter() {
  stopSpeedMeter();
  const el = document.getElementById('speedLive');
  if (el) el.hidden = true;
}

/* ------------------------------------------------------------ 날짜 · 연속 일수 */

function localDateKey(d) {
  const t = d || new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

function daysBetween(fromKey, toKey) {
  const [fy, fm, fd] = fromKey.split('-').map(Number);
  const [ty, tm, td] = toKey.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

function touchStreak() {
  const today = localDateKey();
  if (progress.lastPlayDate === today) return;
  if (progress.lastPlayDate && daysBetween(progress.lastPlayDate, today) === 1) {
    progress.streakDays = Math.max(1, progress.streakDays) + 1;
  } else {
    progress.streakDays = 1;
  }
  progress.lastPlayDate = today;
}

/* --------------------------------------------- 오늘의 챌린지 (날짜 시드 고정 출제) */

function kstDateKey() {
  const now = new Date();
  const kst = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 9 * 3600000);
  return localDateKey(kst);
}

function kstDateLabel(key) {
  const parts = String(key).split('-').map(Number);
  const weekday = ['일', '월', '화', '수', '목', '금', '토'][new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay()];
  return `${parts[1]}월 ${parts[2]}일 (${weekday})`;
}

function resolveDailyMode() {
  try {
    const raw = (new URLSearchParams(window.location.search).get('daily') || '').trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'today';
  } catch (e) {
    return false;
  }
}

/* 친구가 보낸 도전장: ?daily=1&ch=점수&t=문항수&d=출제일(KST YYYY-MM-DD). d가 없는 예전 링크도 받는다. */
/* 링크에 적힌 출제일이 실제 달력 날짜인지 확인한다. */
function validChallengeDate(value) {
  if (!CHALLENGE_DATE_RE.test(String(value || ''))) return null;
  const parts = String(value).split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const real = d.getUTCFullYear() === parts[0] && d.getUTCMonth() === parts[1] - 1 && d.getUTCDate() === parts[2];
  return real ? String(value) : null;
}

function resolveChallenge() {
  let fromUrl = null;
  try {
    const params = new URLSearchParams(window.location.search);
    const rawScore = params.get('ch');
    if (rawScore !== null && rawScore !== '') {
      const s = Number(rawScore);
      const t = Number(params.get('t'));
      const total = Number.isFinite(t) && t >= 1 && t <= 20 ? Math.floor(t) : ROUND_SIZE;
      if (Number.isFinite(s) && s >= 0 && Math.floor(s) <= total) {
        // 출제일이 없는 예전 링크는 date=null로 두고 오늘 챌린지로만 안내한다.
        fromUrl = { score: Math.floor(s), total, date: validChallengeDate(params.get('d')) };
      }
    }
  } catch (e) { /* URL 파싱 실패는 도전장 없음으로 처리 */ }

  try {
    if (fromUrl) {
      const record = { score: fromUrl.score, total: fromUrl.total, date: fromUrl.date };
      sessionStorage.setItem(CHALLENGE_KEY, JSON.stringify(record));
      return record;
    }
    const saved = JSON.parse(sessionStorage.getItem(CHALLENGE_KEY) || 'null');
    if (saved && typeof saved.score === 'number') {
      const total = Number.isFinite(Number(saved.total)) && Number(saved.total) >= 1 ? Number(saved.total) : ROUND_SIZE;
      return { score: saved.score, total, date: validChallengeDate(saved.date) };
    }
  } catch (e) { /* 사생활 보호 모드에서는 URL 값만 사용 */ }

  return fromUrl;
}

function challengeCompareLine(friendScore, myScore) {
  if (myScore > friendScore) return '내가 이겼어요! 🏅';
  if (myScore === friendScore) return '동점이에요 🤝';
  return '한 번 더 도전해 볼까요?';
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* 같은 KST 날짜에는 모든 방문자에게 같은 5문항이 나온다. */
function dailyQuestionList(key) {
  const rnd = mulberry32(hashString(`notopened.quiz.daily.${key}`));
  const pool = quizData.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.min(ROUND_SIZE, pool.length));
}

function loadDailyRecord() {
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function todayDailyEntry() {
  const entry = loadDailyRecord()[dailyDate];
  return entry && typeof entry === 'object' ? entry : null;
}

function dateKeyFromUtc(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function shiftDateKey(key, days) {
  const parts = String(key).split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  d.setUTCDate(d.getUTCDate() + days);
  return dateKeyFromUtc(d);
}

/* 오늘(아직 안 풀었으면 어제)부터 거슬러 올라가며 연속 참여 일수를 센다. */
function dailyParticipationStreak() {
  const map = loadDailyRecord();
  let key = (map[dailyDate] && typeof map[dailyDate].score === 'number') ? dailyDate : shiftDateKey(dailyDate, -1);
  let days = 0;
  while (days < 400) {
    const entry = map[key];
    if (!entry || typeof entry.score !== 'number') break;
    days++;
    key = shiftDateKey(key, -1);
  }
  return days;
}

/* 최근 7일 오늘의 챌린지 기록 — 저장해 두고도 화면에 보이지 않던 날짜별 점수를 꺼내 쓴다.
   localStorage의 daily 기록을 읽기만 하고 새로 저장하지 않는다 (2026-12-14 CBDO 18시). */
function recentDailyRows(days) {
  const span = Math.max(1, Math.min(31, Math.floor(Number(days) || 7)));
  const map = loadDailyRecord();
  const weekdayNames = ['일', '월', '화', '수', '목', '금', '토'];
  const rows = [];
  for (let back = span - 1; back >= 0; back--) {
    const key = shiftDateKey(dailyDate, -back);
    const entry = map[key];
    const has = !!(entry && typeof entry.score === 'number' && Number.isFinite(entry.score));
    const total = has && Number(entry.total) >= 1 ? Math.floor(Number(entry.total)) : ROUND_SIZE;
    const parts = key.split('-').map(Number);
    rows.push({
      key,
      dow: weekdayNames[new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay()],
      score: has ? Math.min(total, Math.max(0, Math.floor(entry.score))) : null,
      total,
      today: back === 0
    });
  }
  const played = rows.filter(r => r.score !== null);
  const sum = played.reduce((acc, r) => acc + r.score, 0);
  return {
    rows,
    days: played.length,
    avg: played.length ? Math.round((sum / played.length) * 10) / 10 : 0,
    perfect: played.filter(r => r.score === r.total).length
  };
}

/* 최근 7일 기록 한 줄 요약 — 메인 카드와 오늘의 챌린지 결과가 같은 문구를 쓴다. */
function recentDailySummaryText(week) {
  if (!week || week.days < 2) return '';
  return `최근 7일 중 ${week.days}일 참여 · 평균 ${week.avg}점`
    + (week.perfect > 0 ? ` · 🏅 만점 ${week.perfect}일` : '');
}

function renderDailyWeek() {
  const box = document.getElementById('dailyWeek');
  if (!box) return;
  const week = recentDailyRows(7);
  if (week.days === 0) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const cells = week.rows.map((r) => {
    const cls = ['dw-day'];
    if (r.today) cls.push('is-today');
    if (r.score === null) cls.push('is-empty');
    else if (r.score === r.total) cls.push('is-perfect');
    else cls.push('is-done');
    const label = r.today ? '오늘' : r.dow;
    const value = r.score === null ? '·' : `${r.score}/${r.total}`;
    const spoken = `${kstDateLabel(r.key)} ${r.score === null ? '참여 기록 없음' : `${r.total}문항 중 ${r.score}점`}`;
    return `<li class="${cls.join(' ')}"${r.today ? ' aria-current="date"' : ''}>`
      + `<span class="dw-dow">${label}</span>`
      + `<span class="dw-score" aria-label="${spoken}">${value}</span>`
      + '</li>';
  }).join('');
  const summary = recentDailySummaryText(week);
  box.hidden = false;
  box.innerHTML = `${summary ? `<p class="dw-summary">${summary}</p>` : ''}
    <ol class="dw-grid" aria-label="최근 7일 오늘의 챌린지 기록">${cells}</ol>`;
}

function saveDailyResult() {
  try {
    const map = loadDailyRecord();
    /* 하루 기록은 그날의 최고 점수로 남긴다 — 다시 풀어 낮은 점수를 받아도 오늘 최고·연속 참여가 깎이지 않게. */
    const prev = map[dailyDate];
    const prevScore = prev && typeof prev.score === 'number' && Number.isFinite(prev.score) ? Math.floor(prev.score) : -1;
    map[dailyDate] = {
      score: Math.max(prevScore, score),
      total: round.length,
      last: score,
      at: new Date().toISOString()
    };
    const keys = Object.keys(map).sort();
    while (keys.length > 120) delete map[keys.shift()];
    localStorage.setItem(DAILY_KEY, JSON.stringify(map));
  } catch (e) { /* 사생활 보호 모드에서는 기록만 건너뜀 */ }
}

function renderDailyCard() {
  const card = document.getElementById('dailyCard');
  if (!card) return;
  if (dailyMode) { card.hidden = true; return; }
  card.hidden = false;
  const dateEl = document.getElementById('dailyDate');
  const descEl = document.getElementById('dailyDesc');
  const startEl = document.getElementById('dailyStart');
  const rec = todayDailyEntry();
  if (dateEl) dateEl.textContent = kstDateLabel(dailyDate);
  const done = !!(rec && typeof rec.score === 'number');
  card.classList.toggle('done', done);
  if (descEl) {
    descEl.textContent = done
      ? `오늘 기록 ${rec.score} / ${rec.total}점. 다시 풀어 기록을 갱신할 수 있습니다.`
      : '매일 자정에 바뀌는 5문항. 같은 날에는 누구에게나 같은 문제가 나옵니다.';
  }
  if (startEl) startEl.textContent = done ? '오늘의 5문항 다시 풀기 →' : '오늘의 5문항 시작 →';
  const streakEl = document.getElementById('dailyStreak');
  if (streakEl) {
    const streak = dailyParticipationStreak();
    const tomorrow = kstDateLabel(shiftDateKey(dailyDate, 1));
    streakEl.hidden = false;
    streakEl.innerHTML = streak > 0
      ? `<span class="streak-line"><img class="streak-badge-img" src="./assets/badge-streak-glass-128.png" width="28" height="28" alt="연속 도전 유리 배지" decoding="async"><span>🔥 오늘의 챌린지 <strong>${streak}일 연속</strong> 참여 중 · 내일(${tomorrow}) 0시에 새 5문항</span></span>`
      : `내일(${tomorrow}) 0시에 새 5문항이 열립니다`;
  }
  renderDailyWeek();
}

/* 친구 도전장 카드: 같은 출제일일 때만 점수를 비교하고, 지난 링크는 오늘 챌린지로 안내한다. */
function renderChallengeCard() {
  const card = document.getElementById('challengeCard');
  if (!card) return;
  if (!challenge) {
    card.hidden = true;
    return;
  }
  const badgeEl = document.getElementById('challengeBadge');
  const dateEl = document.getElementById('challengeDate');
  const desc = document.getElementById('challengeDesc');
  const start = document.getElementById('challengeStart');

  if (challenge.date !== dailyDate) {
    // 출제일이 다른(또는 없는) 도전장: 다른 5문항의 점수를 비교하지 않는다.
    card.hidden = false;
    card.classList.add('stale');
    card.classList.remove('done');
    if (badgeEl) badgeEl.textContent = challenge.date ? '💌 지난 챌린지 도전장' : '💌 예전 도전장 (출제일 없음)';
    if (dateEl) dateEl.textContent = challenge.date ? kstDateLabel(challenge.date) : '';
    if (desc) {
      desc.textContent = challenge.date
        ? `친구가 ${kstDateLabel(challenge.date)} 챌린지에서 ${challenge.total}문항 중 ${challenge.score}점을 받았어요. 그날의 문항은 지나서 점수를 나란히 볼 수 없으니, 오늘의 새 5문항으로 같은 방식으로 겨뤄 보세요.`
        : '출제일이 적히지 않은 예전 도전장이라 오늘 챌린지와 점수를 비교할 수 없어요. 오늘의 새 5문항으로 겨뤄 보세요.';
    }
    if (start) {
      start.hidden = false;
      start.textContent = '오늘의 5문항 도전 →';
      start.href = '?daily=1';
    }
    return;
  }

  card.hidden = false;
  card.classList.remove('stale');
  if (badgeEl) badgeEl.textContent = '💌 친구가 보낸 오늘의 챌린지';
  if (dateEl) dateEl.textContent = kstDateLabel(dailyDate);
  const mine = todayDailyEntry();
  const myScore = mine && typeof mine.score === 'number' ? mine.score : null;
  const href = `?daily=1&ch=${challenge.score}&t=${challenge.total}&d=${challenge.date}`;

  if (myScore !== null) {
    if (desc) desc.textContent = `친구 ${challenge.score}점 · 나 ${myScore}점 — ${challengeCompareLine(challenge.score, myScore)}`;
    if (start) {
      start.hidden = false;
      start.textContent = '같은 5문항 다시 풀기 →';
      start.href = href;
    }
    card.classList.add('done');
    return;
  }

  card.classList.remove('done');
  if (start) {
    start.hidden = false;
    start.href = href;
  }
  if (dailyMode) {
    if (desc) desc.textContent = `친구 기록 ${challenge.score} / ${challenge.total}점 · 지금 같은 5문항을 푸는 중이에요`;
    if (start) start.hidden = true;
  } else if (desc) {
    desc.textContent = `친구가 오늘의 ${challenge.total}문항에서 ${challenge.score}점을 받았어요. 같은 문제로 너도 도전해 보세요.`;
  }
}

function setupDailyMode() {
  if (!dailyMode) return;
  const nav = document.querySelector('.cat-nav');
  const notice = document.getElementById('filterNotice');
  if (notice) notice.hidden = true;
  const sub = document.querySelector('header[role="banner"] p');
  if (sub) sub.textContent = `${kstDateLabel(dailyDate)} · 오늘의 5문항 챌린지 (매일 자정 갱신)`;
  document.title = `${kstDateLabel(dailyDate)} 오늘의 챌린지 · notopened 1일 1상식 두뇌 퀴즈`;
}

/* ------------------------------------------------------------------ 주제 · 풀 */

function resolveCategory() {
  try {
    const cat = (new URLSearchParams(window.location.search).get('cat') || '').trim().toLowerCase();
    return QUIZ_CATEGORIES.some(c => c.slug === cat) ? cat : null;
  } catch (e) {
    return null;
  }
}

function categoryLabel(slug) {
  const found = QUIZ_CATEGORIES.find(c => c.slug === slug);
  return found ? found.label : '';
}

/* 2026-12-16 새벽 5차: 결과 화면에서 방금 푼·틀린 주제의 해설 가이드(/quiz/guides/{slug}/)로 잇는다.
   두 주제가 한 편을 함께 쓰는 경우(과학·IT, 건강·자연, 생활·경제)는 같은 가이드로 보낸다. */
const GUIDE_BY_SLUG = Object.freeze({
  science: 'science-tech',
  tech: 'science-tech',
  history: 'history',
  world: 'world-geo',
  health: 'health-nature',
  nature: 'health-nature',
  life: 'life-economy',
  proverb: 'proverb-idioms'
});

function guideHref(slug) {
  const guide = GUIDE_BY_SLUG[slug];
  return guide ? `/quiz/guides/${guide}/` : '';
}

function currentPool() {
  return activeCategory ? quizData.filter(q => q.slug === activeCategory) : quizData.slice();
}

function solvedCountInPool() {
  const pool = currentPool();
  const solved = new Set(progress.solved);
  return pool.filter(q => solved.has(q.id)).length;
}

function unsolvedInPool() {
  const solved = new Set(progress.solved);
  return currentPool().filter(q => !solved.has(q.id));
}

function shuffle(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function startRound() {
  retryMode = false;
  roundCycleReset = false;
  resetTimer();
  wrongAnswers = [];
  roundLog = [];
  combo = 0;
  maxCombo = 0;
  if (dailyMode) {
    snapshotConquered();
    round = dailyQuestionList(dailyDate);
    currentIdx = 0;
    score = 0;
    answered = false;
    return;
  }
  const pool = currentPool();
  if (pool.length === 0) {
    round = [];
    currentIdx = 0;
    score = 0;
    answered = false;
    return;
  }
  let unsolved = unsolvedInPool();

  if (unsolved.length === 0) {
    // 풀을 모두 소진 → 푼 기록을 초기화하고 새 순환 시작
    if (activeCategory) {
      const ids = new Set(pool.map(q => q.id));
      progress.solved = progress.solved.filter(id => !ids.has(id));
    } else {
      progress.solved = [];
      progress.cycle += 1;
    }
    unsolved = pool.slice();
    roundCycleReset = true;
  }
  snapshotConquered();

  round = shuffle(unsolved).slice(0, Math.min(ROUND_SIZE, unsolved.length));
  currentIdx = 0;
  score = 0;
  answered = false;
  saveProgress();
}

/* 오답 복습: 이번 세트에서 틀린 문항만 모아 그 자리에서 다시 푼다. */
function startRetryRound(ids) {
  const wanted = [...new Set((ids || []).map(String).filter(Boolean))];
  const pool = wanted.map(id => quizData.find(q => q.id === id)).filter(Boolean);
  if (pool.length === 0) {
    showToast('복습할 문항을 찾지 못했습니다.');
    return;
  }
  retryMode = true;
  roundCycleReset = false;
  resetTimer();
  snapshotConquered();
  round = pool.slice(0, ROUND_SIZE);
  currentIdx = 0;
  score = 0;
  answered = false;
  combo = 0;
  maxCombo = 0;
  wrongAnswers = [];
  roundLog = [];
  const resultCard = document.getElementById('resultCard');
  const quizCard = document.getElementById('quizCard');
  if (resultCard) resultCard.classList.remove('show');
  if (quizCard) {
    quizCard.style.display = 'block';
    try { quizCard.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* 구버전 브라우저는 무시 */ }
  }
  renderQuestion();
  focusQuestionHeading();
  renderStats();
  renderFilterNotice();
  showToast(`🔁 오답 복습 — 틀린 ${round.length}문항을 다시 풉니다`);
}

function cycleResetMessage() {
  return activeCategory
    ? `‘${categoryLabel(activeCategory)}’ 문항을 모두 완주! 이 주제의 새 순환을 시작합니다`
    : `모든 ${CYCLE_SIZE}문항 완주! 새 순환을 시작합니다`;
}

/* -------------------------------------------------------------------- 화면 */

export function initApp() {
  initTouchInteractions();
  setCategoryMeta();
  setupDailyMode();
  startRound();
  renderQuestion();
  renderStats();
  renderFilterNotice();
  /* 새 순환이 시작되면 푼 문항이 비워지므로, 칩 진행률은 순환 처리 뒤에 그린다 (2026-12-15 2차). */
  renderCatChips();
  renderDailyCard();
  renderChallengeCard();
  setupEventListeners();

  /* 2026-12-22 CBDO: '오늘의 5문항 시작'·주제 칩을 눌러 '?daily=1'·'?cat=' 주소로 들어오면
     화면이 맨 위에 남아 문제 카드가 모바일 화면 아래에 묻혔다. 문제 카드로 스크롤하고
     문제 제목에 초점을 둬 바로 풀 수 있게 한다. 도전장(ch=)으로 들어온 경우는
     친구 점수 안내를 먼저 보여 주도록 건드리지 않는다. */
  if ((dailyMode && !challenge) || activeCategory) {
    const qCard = document.getElementById('quizCard');
    if (qCard && qCard.scrollIntoView) {
      try { qCard.scrollIntoView({ block: 'start' }); } catch (e) { /* 구버전 브라우저는 무시 */ }
    }
    focusQuestionHeading();
  }

  if (roundCycleReset) {
    setTimeout(() => showToast(cycleResetMessage()), 400);
  }
}

function setCategoryMeta() {
  if (!activeCategory) return;
  const label = categoryLabel(activeCategory);
  document.title = `${label} · notopened 1일 1상식 두뇌 퀴즈`;
}

function catSolvedStats() {
  const solved = new Set(Array.isArray(progress.solved) ? progress.solved : []);
  const stats = new Map();
  let doneAll = 0;
  for (const c of QUIZ_CATEGORIES) {
    const items = quizData.filter(q => q.slug === c.slug);
    const done = items.filter(q => solved.has(q.id)).length;
    stats.set(c.slug, { total: items.length, done });
    doneAll += done;
  }
  return { stats, doneAll, totalAll: quizData.length };
}

function renderCatChips() {
  const wrap = document.getElementById('catChips');
  if (!wrap) return;
  /* 2026-12-15 새벽 2차: 주제 칩에 '푼 수/전체'와 얇은 진행 선을 붙여, 어느 주제가 남았는지
     허브에서 바로 보이게 한다(예전에는 그 주제의 전체 문항 수만 보였다). */
  const { stats, doneAll, totalAll } = catSolvedStats();
  const chips = QUIZ_CATEGORIES.map(c => {
    const active = c.slug === activeCategory;
    const { total, done } = stats.get(c.slug);
    const finished = total > 0 && done === total;
    const pct = total ? Math.round(done / total * 100) : 0;
    const label = `${c.label}, ${total}문항 중 ${done}문항 풀음${finished ? ' (완주)' : ''}`;
    return `<a class="cat-chip${active ? ' active' : ''}${finished ? ' is-done' : ''}" href="?cat=${c.slug}"${active ? ' aria-current="true"' : ''}`
      + ` aria-label="${label}" title="${label}" style="--cat-pct:${pct}%">`
      + `${c.label}<span class="cat-chip-count">${done}/${total}</span></a>`;
  });
  if (activeCategory) {
    chips.unshift('<a class="cat-chip cat-chip-all" href="./" aria-label="전체 주제로 돌아가기">전체</a>');
  }
  wrap.innerHTML = chips.join('');
  const summary = document.getElementById('catProgressSummary');
  if (summary) {
    summary.textContent = totalAll ? `· ${totalAll}문항 중 ${doneAll}문항` : '';
  }
  renderMastery();
}

/* ------------------------------------------------- 주제별 정복도 (2026-12-19 새벽 3차) */
/* 8개 주제의 이번 순환 풀이(진행 막대·정복 배지)와 누적 정답률(catStats), 해설 가이드 링크를
   한 카드에 모은다. 새 저장 항목 없이 기존 progress만 읽는다. */
function masteryRows() {
  const solved = new Set(Array.isArray(progress.solved) ? progress.solved : []);
  return QUIZ_CATEGORIES.map((c) => {
    const items = quizData.filter((q) => q.slug === c.slug);
    const total = items.length;
    const done = items.filter((q) => solved.has(q.id)).length;
    const s = (progress.catStats && progress.catStats[c.slug]) || { answered: 0, correct: 0 };
    const rate = s.answered ? s.correct / s.answered : null;
    let state = 'new';
    if (total > 0 && done >= total && (rate === null || rate >= 0.8)) state = 'conquered';
    else if (total > 0 && done >= total) state = 'complete';
    else if (done > 0) state = 'progress';
    return {
      slug: c.slug, label: c.label, total, done,
      answered: s.answered, correct: s.correct, rate, state, guide: guideHref(c.slug)
    };
  });
}

function renderMastery() {
  const box = document.getElementById('masteryCard');
  if (!box) return;
  const rows = masteryRows();
  const solvedAll = rows.reduce((a, r) => a + r.done, 0);
  const totalAll = rows.reduce((a, r) => a + r.total, 0);
  const answeredAll = rows.reduce((a, r) => a + r.answered, 0);
  const correctAll = rows.reduce((a, r) => a + r.correct, 0);
  const conquered = rows.filter((r) => r.state === 'conquered').length;
  const started = rows.some((r) => r.answered > 0 || r.done > 0);

  const basis = document.getElementById('masteryBasis');
  if (basis) {
    basis.textContent = answeredAll > 0
      ? `정복 ${conquered}/${rows.length} 주제 · 누적 정답률 ${Math.round((correctAll / answeredAll) * 100)}%`
      : `이번 순환 ${solvedAll}/${totalAll}문항`;
  }
  const lede = document.getElementById('masteryLede');
  if (lede) {
    lede.textContent = started
      ? '주제마다 이번 순환에서 푼 문항과 누적 정답률을 한눈에 봅니다. 이번 순환 문항을 모두 풀고 정답률 80% 이상이면 정복, 다 풀었지만 정답률이 낮으면 완주로 표시됩니다. 줄을 누르면 그 주제 5문항으로, 해설을 누르면 그 주제 가이드로 바로 갑니다.'
      : '첫 세트를 풀면 여기에 8개 주제의 정복도가 쌓입니다. 줄을 누르면 그 주제 5문항으로, 해설을 누르면 그 주제 해설 가이드로 바로 갑니다.';
  }

  const grid = document.getElementById('masteryGrid');
  if (grid) {
    grid.innerHTML = rows.map((r) => {
      const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
      const rateTxt = r.rate === null ? '정답률 —' : `정답률 ${Math.round(r.rate * 100)}%`;
      const badge = r.state === 'conquered' ? '<span class="mastery-state is-conquered">🏅 정복</span>'
        : r.state === 'complete' ? '<span class="mastery-state is-complete">✅ 완주</span>'
          : r.state === 'progress' ? '<span class="mastery-state is-progress">🚶 도전 중</span>'
            : '<span class="mastery-state is-new">시작 전</span>';
      const guide = r.guide
        ? `<a class="mastery-guide" href="${r.guide}" aria-label="${escapeHtml(r.label)} 해설 가이드 읽기">📖 해설</a>`
        : '';
      const label = `${r.label}, ${r.total}문항 중 ${r.done}문항 풀음, ${rateTxt}${r.answered ? ` (${r.correct}/${r.answered})` : ''}`;
      return `<div class="mastery-row is-${r.state}">`
        + `<a class="mastery-play" href="?cat=${r.slug}" aria-label="${escapeHtml(label)}">`
        + '<span class="mastery-top">'
        + `<span class="mastery-name">${escapeHtml(r.label)}</span>`
        + `<span class="mastery-score">${r.done}/${r.total} · ${rateTxt}</span>`
        + badge
        + '</span>'
        + `<span class="mastery-track${pct >= 100 ? ' is-full' : ''}" aria-hidden="true"><i style="width:${pct}%"></i></span>`
        + '</a>' + guide + '</div>';
    }).join('');
  }

  const foot = document.getElementById('masteryFoot');
  if (foot) {
    foot.innerHTML = started
      ? '<a class="mastery-cta" href="#weakMap">🧭 약점 지도에서 틀린 주제 보기 →</a><a class="mastery-side" href="./guides/">📖 해설 가이드 10편 →</a>'
      : '<a class="mastery-cta" href="#dailyCard">📅 오늘의 5문항으로 시작 →</a><a class="mastery-side" href="./guides/">📖 해설 가이드 10편 →</a>';
  }
}

/* --------------------------------------------- 정복 현황 한 줄 (2026-12-19 새벽 4차) */
/* 결과 화면·결과 이미지(PNG)·공유 문구에 '정복 N/8 주제' 한 줄을 넣고, 이번 세트로
   새 주제를 정복했거나 8개 주제를 모두 정복했을 때는 축하 문구를 함께 보여 준다.
   새 저장 항목 없이 기존 progress만 읽는다. */
let conqueredBeforeRound = null;
function conqueredSlugSet() {
  return new Set(masteryRows().filter((r) => r.state === 'conquered').map((r) => r.slug));
}
function snapshotConquered() {
  conqueredBeforeRound = conqueredSlugSet();
}
function masteryResultInfo() {
  const rows = masteryRows();
  const conquered = rows.filter((r) => r.state === 'conquered');
  const before = conqueredBeforeRound || new Set();
  const fresh = conqueredBeforeRound ? conquered.filter((r) => !before.has(r.slug)) : [];
  const total = rows.length;
  const count = conquered.length;
  const all = total > 0 && count === total;
  return { rows, total, count, all, fresh };
}
/* 결과 이미지(PNG)에 그리는 한 줄 — 이모지 없이 글자만 쓴다. */
function masteryIsCelebrating() {
  const info = masteryResultInfo();
  return info.all || info.fresh.length > 0;
}
function masteryImageLabel() {
  const info = masteryResultInfo();
  if (info.all) return info.fresh.length ? `8/${info.total} 주제 모두 정복!` : `정복 ${info.count}/${info.total} 주제 · 모두 정복`;
  if (info.fresh.length) return `${info.fresh.map((r) => r.label).join('·')} 정복! · 정복 ${info.count}/${info.total} 주제`;
  return info.count ? `정복 ${info.count}/${info.total} 주제` : `정복 0/${info.total} 주제 — 첫 주제에 도전`;
}
/* 공유 문구에 붙이는 짧은 한 줄 */
function masteryShareLine() {
  const info = masteryResultInfo();
  if (info.all) return `🏅 정복 ${info.count}/${info.total} 주제 — 모두 정복!`;
  if (info.fresh.length) return `🎉 ${info.fresh.map((r) => r.label).join('·')} 정복! (정복 ${info.count}/${info.total} 주제)`;
  return info.count ? `🏅 정복 ${info.count}/${info.total} 주제` : '';
}
function renderMasteryResultLine() {
  const el = document.getElementById('masteryResultLine');
  if (!el) return;
  const info = masteryResultInfo();
  const freshNames = info.fresh.map((r) => r.label).join('·');
  let text;
  let tone = 'is-plain';
  if (info.all) {
    text = info.fresh.length
      ? `🎉 ${freshNames} 정복! 모두 정복 — 정복 ${info.count}/${info.total} 주제`
      : `🏅 정복 ${info.count}/${info.total} 주제 — 모든 주제 정복 완료!`;
    tone = 'is-all';
  } else if (info.fresh.length) {
    text = `🎉 ${freshNames} 정복! 정복 ${info.count}/${info.total} 주제`;
    tone = 'is-fresh';
  } else if (info.count) {
    text = `🏅 정복 ${info.count}/${info.total} 주제`;
  } else {
    text = `🏅 정복 0/${info.total} 주제 — 주제별 정복도에서 다음 목표를 보세요`;
  }
  el.className = `mastery-line ${tone}`;
  el.textContent = text;
  el.hidden = false;
}

/* 2026-12-20 새벽 7차: 주제별 정복도 카드의 '내 상식 기록 복사' — 기존 progress만 읽어 정복 주제 수를
   문구로 만든다. 새 저장 키·URL 파라미터 없음, 클립보드 실패 시 textarea 대체. */
function masteryRecordText() {
  const info = masteryResultInfo();
  return `notopened.com 상식 퀴즈 체크: 정복 ${info.count}/${info.total} 주제`;
}
function fallbackTextareaCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '0';
  ta.style.left = '0';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  document.body.removeChild(ta);
  if (!ok) throw new Error('copy failed');
  return true;
}
function copyMasteryRecordText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(text).catch(() => fallbackTextareaCopy(text));
  }
  return Promise.resolve().then(() => fallbackTextareaCopy(text));
}
function setupMasteryCopy() {
  const btn = document.getElementById('copyMasteryBtn');
  const status = document.getElementById('copyMasteryStatus');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const text = masteryRecordText();
    Promise.resolve().then(() => copyMasteryRecordText(text)).then(() => {
      if (status) status.textContent = `복사했어요: ${text} — 친구에게 붙여넣어 보내 보세요.`;
      showToast('내 상식 기록 문구를 복사했어요');
    }).catch(() => {
      if (status) status.textContent = `복사하지 못했어요. 기록 문구: ${text}`;
      showToast('클립보드 복사에 실패했어요');
    });
  });
}

function renderFilterNotice() {
  const box = document.getElementById('filterNotice');
  if (!box) return;
  if (retryMode) {
    box.hidden = false;
    box.innerHTML = '<span class="filter-tag">🔁 오답 복습</span>'
      + `<span class="filter-sub">틀린 ${round.length}문항 다시 풀기</span>`
      + '<a class="filter-link" href="./">복습 그만두기 →</a>';
    return;
  }
  if (!activeCategory) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const remaining = unsolvedInPool().length;
  box.hidden = false;
  box.innerHTML = `<span class="filter-tag">주제 · ${categoryLabel(activeCategory)}</span>`
    + `<span class="filter-sub">이 주제 ${currentPool().length}문항 · 미풀이 ${remaining}문항</span>`
    + '<a class="filter-link" href="./">전체 주제로 보기 →</a>';
}

function renderStats() {
  const bar = document.getElementById('statsBar');
  if (!bar) return;
  const pool = currentPool();
  const solved = solvedCountInPool();
  const pills = [];

  if (progress.streakDays > 0) {
    pills.push(`<span class="stat-pill">🔥 연속 <strong>${progress.streakDays}일</strong></span>`);
  }
  if (progress.totalAnswered > 0) {
    pills.push(`<span class="stat-pill">📚 누적 <strong>${progress.totalAnswered}문제</strong></span>`);
  }
  if (progress.bestRound > 0) {
    pills.push(`<span class="stat-pill">🏆 최고 <strong>${progress.bestScore}/${progress.bestRound}</strong></span>`);
  }
  if (progress.bestCombo > 1) {
    pills.push(`<span class="stat-pill">🔥 최고 <strong>${progress.bestCombo}연속</strong></span>`);
  }
  if (progress.perfectRounds > 0) {
    pills.push(`<span class="stat-pill stat-pill-badge">🏅 만점 배지 <strong>${progress.perfectRounds}</strong></span>`);
  }
  if (progress.bestTimeSec > 0) {
    const speedCount = progress.speedRounds || 0;
    pills.push(speedCount > 0
      ? `<span class="stat-pill stat-pill-speed">⚡ 스피드 <strong>${speedCount}회</strong> · 최고 <strong>${progress.bestTimeSec}초</strong></span>`
      : `<span class="stat-pill">⏱️ 최고 <strong>${progress.bestTimeSec}초</strong></span>`);
  }
  pills.push(`<span class="stat-pill">🎯 ${activeCategory ? '이 주제' : '이번 순환'} <strong>${solved}/${pool.length}</strong></span>`);

  const weak = weakestCategory();
  if (weak) {
    pills.push(`<a class="stat-pill stat-pill-weak" href="?cat=${weak.slug}">🎯 약점 ${escapeHtml(categoryLabel(weak.slug))} <strong>${weak.count}</strong></a>`);
  }

  bar.innerHTML = pills.join('');
  bar.hidden = false;
  renderWeakMap();
}

/* ------------------------------------------------------ 내 약점 지도 (누적 기록) */
function cumulativeCategoryRows() {
  return QUIZ_CATEGORIES.map((c) => {
    const s = (progress.catStats && progress.catStats[c.slug]) || { answered: 0, correct: 0 };
    return {
      slug: c.slug,
      label: c.label,
      answered: s.answered,
      correct: s.correct,
      rate: s.answered ? s.correct / s.answered : null,
      wrong: progress.wrongByCat[c.slug] || 0
    };
  });
}

/* ------------------------------------------------------ 사진 퀴즈 기록 연동 (2026-12-08 5차) */
const PLACES_BEST_KEY = 'notopened.places.best.v1';
const PLACE_DECKS = [
  { key: 'first', name: '1탄 · 국내외 명소', size: 5 },
  { key: 'second', name: '2탄 · 항구에서 경기장까지', size: 5 },
  { key: 'third', name: '3탄 · 오래된 건축', size: 5 },
  { key: 'fourth', name: '4탄 · 궁과 성문', size: 4 },
  { key: 'fifth', name: '5탄 · 돌로 쌓은 명소', size: 4 }
];

function readPlacesBests() {
  try {
    const raw = JSON.parse(localStorage.getItem(PLACES_BEST_KEY));
    return raw && typeof raw === 'object' ? raw : {};
  } catch (e) {
    return {};
  }
}

function readPlacesBestsHasRecord() {
  const bests = readPlacesBests();
  return PLACE_DECKS.some((d) => {
    const rec = bests[d.key];
    return !!(rec && (rec.done || Number(rec.best) > 0));
  });
}

function placesBridgeHtml() {
  const bests = readPlacesBests();
  const rows = PLACE_DECKS.map((d) => {
    const rec = bests[d.key];
    return {
      key: d.key,
      name: d.name,
      best: rec ? Number(rec.best) || 0 : 0,
      total: rec && Number(rec.total) > 0 ? Number(rec.total) : d.size,
      done: !!(rec && rec.done)
    };
  });
  const done = rows.filter((r) => r.done);
  const bestRow = rows.slice().sort((a, b) => (b.best - a.best) || ((b.done ? 1 : 0) - (a.done ? 1 : 0)))[0];
  const hasRecord = done.length > 0 || rows.some((r) => r.best > 0);
  const next = rows.find((r) => !r.done);

  const head = '<div class="weak-places-head"><h3>📍 사진 퀴즈 기록</h3>'
    + `<span class="weak-places-basis">끝까지 푼 묶음 ${done.length}/5</span></div>`;
  const line = hasRecord
    ? `<p class="weak-places-line">최고 기록 <strong>${bestRow.best}/${bestRow.total}</strong> · ${escapeHtml(bestRow.name)}`
      + (done.length ? ` · 완주 ${done.length}묶음` : '') + '</p>'
    : '<p class="weak-places-line">아직 사진 퀴즈 기록이 없어요. 사진 한 장의 단서로 명소 23곳을 맞혀 보세요.</p>';
  const cta = next
    ? `<a class="weak-places-cta" href="./places/?set=${next.key}">▶ 안 푼 ${escapeHtml(next.name)} 풀기 →</a>`
    : '<a class="weak-places-cta" href="./places/">📍 사진 퀴즈 5묶음 다시 보기 →</a>';
  const side = '<a class="weak-places-side" href="./places/">도장 지도 · 친구 도전 →</a>';
  return `<div class="weak-places">${head}${line}<div class="weak-places-foot">${cta}${side}</div></div>`;
}

/* 누적 오답 노트: 세트가 바뀌어도 남는 틀린 문항 (2026-12-10 새벽 1차) */
function wrongBankHtml() {
  const bank = Array.isArray(progress.wrongBank) ? progress.wrongBank : [];
  if (!bank.length) return '';
  const byCat = wrongBankByCat(bank);
  const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
  const topCat = top ? QUIZ_CATEGORIES.find((c) => c.slug === top[0]) : null;
  const topIds = top ? bank.filter((id) => {
    const q = quizData.find((x) => x.id === id);
    return q && q.slug === top[0];
  }) : [];
  const total = Math.min(bank.length, ROUND_SIZE);
  const topicBtn = topCat && topIds.length
    ? `<button type="button" class="weak-bank-btn weak-bank-topic" id="weakBankCatBtn" data-slug="${topCat.slug}">🎯 가장 많이 틀린 ‘${escapeHtml(topCat.label)}’ ${topIds.length}문항만 다시 풀기 →</button>`
    : '';
  return '<div class="weak-bank" id="weakBank">'
    + `<div class="weak-bank-head"><strong>🧺 누적 오답 노트</strong><span>${bank.length}문항</span></div>`
    + `<p class="weak-bank-line">${topCat ? `오답이 가장 많은 주제는 <strong>‘${escapeHtml(topCat.label)}’ ${topIds.length}문항</strong>입니다. ` : ''}지난 세트까지 틀린 문항이 남아 있고, 다시 맞히면 하나씩 지워집니다.</p>`
    + topicBtn
    + `<button type="button" class="weak-bank-btn weak-bank-all" id="weakBankBtn">🔁 누적 오답 ${total}문항 다시 풀기 →</button>`
    + (bank.length > total ? `<span class="weak-bank-more">한 번에 ${ROUND_SIZE}문항씩, ${Math.ceil(bank.length / ROUND_SIZE)}번에 걸쳐 정리</span>` : '')
    + '</div>';
}

/* 주제별 누적 오답 문항 수 (slug → 문항 수) */
function wrongBankByCat(bank) {
  const map = {};
  (Array.isArray(bank) ? bank : []).forEach((id) => {
    const q = quizData.find((x) => x.id === id);
    if (q) map[q.slug] = (map[q.slug] || 0) + 1;
  });
  return map;
}

function renderWeakMap() {
  const box = document.getElementById('weakMap');
  if (!box) return;
  const rows = cumulativeCategoryRows();
  const hasRates = rows.some((r) => r.answered > 0);
  const wrongRows = rows.filter((r) => r.wrong > 0);
  const placesHtml = placesBridgeHtml();
  const placesHasRecord = readPlacesBestsHasRecord();
  const focusPlaces = location.hash === '#weakMap' || location.hash === '#places';
  if (!progress.totalAnswered && !wrongRows.length && !placesHasRecord && !focusPlaces) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }

  const bankByCat = wrongBankByCat(progress.wrongBank);
  const byWeak = wrongRows.slice().sort((a, b) => {
    const ra = a.rate === null ? 1 : a.rate;
    const rb = b.rate === null ? 1 : b.rate;
    return ((bankByCat[b.slug] || 0) - (bankByCat[a.slug] || 0))
      || (b.wrong - a.wrong) || (ra - rb) || (b.answered - a.answered);
  });
  const strong = rows.filter((r) => r.answered >= 2 && r.rate !== null && r.rate >= 0.6 && !r.wrong)
    .sort((a, b) => (b.rate - a.rate) || (b.answered - a.answered));

  const header = '<div class="weak-map-head"><h2 id="weakMapTitle">🧭 내 약점 지도</h2>'
    + (progress.totalAnswered
      ? `<span class="weak-map-basis">누적 ${progress.totalAnswered}문항 · 정답률 ${Math.round((progress.totalCorrect / progress.totalAnswered) * 100)}%</span>`
      : '<span class="weak-map-basis">상식 퀴즈 기록 없음</span>')
    + (progress.perfectRounds
      ? `<span class="weak-map-badge"><img src="./assets/badge-perfect-glass-128.png" width="18" height="18" alt="" decoding="async" aria-hidden="true"><span>만점 배지 <strong>${progress.perfectRounds}</strong></span></span>`
      : '')
    + '</div>';

  let body = '';
  const maxWrong = byWeak.length ? Math.max(byWeak[0].wrong, 1) : 1;
  const shown = byWeak.slice(0, 4);
  if (shown.length) {
    const focus = shown[0];
    const focusBank = bankByCat[focus.slug] || 0;
    const focusBits = [];
    if (focusBank) focusBits.push(`오답 노트 ${focusBank}문항`);
    if (focus.wrong) focusBits.push(`누적 오답 ${focus.wrong}회`);
    if (focus.rate !== null) focusBits.push(`정답률 ${Math.round(focus.rate * 100)}% (${focus.correct}/${focus.answered})`);
    body += '<p class="weak-focus" id="weakFocus"><span class="weak-focus-k">가장 취약한 영역</span>'
      + `<strong>${escapeHtml(focus.label)}</strong>`
      + (focusBits.length ? `<span class="weak-focus-v">${focusBits.join(' · ')}</span>` : '')
      + '</p>';
    body += '<div class="weak-map-rows" aria-label="주제별 누적 기록">'
      + shown.map((r) => {
        const pct = r.rate === null ? 0 : Math.round(r.rate * 100);
        const width = r.rate === null ? Math.round((r.wrong / maxWrong) * 100) : pct;
        const bankN = bankByCat[r.slug] || 0;
        const score = r.rate === null ? `오답 ${r.wrong}개` : `${r.correct}/${r.answered} · ${pct}%`;
        const inner = `<span class="weak-name">${escapeHtml(r.label)}</span>`
          + `<span class="weak-track${r.rate === null ? ' is-count' : ''}"><i style="width:${Math.max(6, width)}%"></i></span>`
          + `<span class="weak-score">${score}${bankN ? `<span class="weak-bankcount" title="누적 오답 노트에 남은 ${bankN}문항 다시 풀기">노트 ${bankN} ↻</span>` : ''}</span>`;
        /* 2026-12-18 CBDO 18시: 오답 노트가 남은 주제는 행 전체를 눌러 그 주제 틀린 문항만 바로 다시 푼다. */
        if (bankN > 0) {
          const rowLabel = `${r.label} 오답 노트 ${bankN}문항 다시 풀기`;
          return `<button type="button" class="weak-row weak-row-retry is-banked" data-slug="${r.slug}" aria-label="${escapeHtml(rowLabel)}" title="${escapeHtml(rowLabel)}">${inner}</button>`;
        }
        return `<div class="weak-row">${inner}</div>`;
      }).join('')
      + (byWeak.length > shown.length
        ? `<p class="weak-more">오답이 있는 주제가 ${byWeak.length - shown.length}개 더 있습니다. 누적 오답 노트에서 한 번에 정리할 수 있어요.</p>`
        : '')
      + '</div>';
  } else if (progress.totalAnswered > 0) {
    body += '<p class="weak-clear">🎉 지금은 남은 오답이 없습니다. 이 흐름을 이어 가 보세요.</p>';
  }
  if (strong.length) {
    const top = strong[0];
    body += `<p class="weak-strong">💪 잘 맞히는 주제 <strong>${escapeHtml(top.label)}</strong>`
      + `<span>${top.correct}/${top.answered} · ${Math.round(top.rate * 100)}%</span></p>`;
  }
  const lede = shown.length
    ? (shown.some((r) => (bankByCat[r.slug] || 0) > 0)
      ? '가장 많이 틀린 주제부터 모았습니다. 오답 노트가 남은 주제(점선 칸 · 노트 ↻)는 눌러서 그 주제 틀린 문항만 바로 다시 풀 수 있어요. 다시 맞히면 하나씩 줄어듭니다.'
      : '가장 많이 틀린 주제부터 모았습니다. 틀린 문항은 다시 맞히면 하나씩 줄어듭니다.')
    : (progress.totalAnswered
      ? '푼 주제가 쌓이면 약점 지도가 채워집니다.'
      : '상식 퀴즈를 풀면 주제별 약점이 채워집니다. 사진 퀴즈 기록은 아래에 이어집니다.');
  const cta = shown.length
    ? `<a class="weak-map-cta" id="weakMapCta" href="?cat=${shown[0].slug}">🎯 ‘${escapeHtml(shown[0].label)}’ 새 5문항 풀기 →</a>`
    : '<a class="weak-map-cta" id="weakMapCta" href="./">⚡ 다음 5문항 도전 →</a>';

  box.innerHTML = header
    + `<p class="weak-map-lede" id="weakMapLede">${lede}</p>`
    + body
    + wrongBankHtml()
    + placesHtml
    + `<div class="weak-map-foot">${cta}<a class="weak-map-side" href="./places/">📍 사진 퀴즈 23문제 →</a></div>`;
  box.hidden = false;
  if (!box.dataset.bankWired) {
    box.dataset.bankWired = '1';
    box.addEventListener('click', (event) => {
      const rowBtn = event.target.closest('.weak-row-retry');
      if (rowBtn) {
        event.preventDefault();
        const slug = rowBtn.dataset.slug;
        const ids = (progress.wrongBank || []).filter((id) => {
          const q = quizData.find((x) => x.id === id);
          return q && q.slug === slug;
        });
        if (ids.length) startRetryRound(ids);
        return;
      }
      const catBtn = event.target.closest('#weakBankCatBtn');
      if (catBtn) {
        event.preventDefault();
        const slug = catBtn.dataset.slug;
        const ids = (progress.wrongBank || []).filter((id) => {
          const q = quizData.find((x) => x.id === id);
          return q && q.slug === slug;
        });
        if (ids.length) startRetryRound(ids);
        return;
      }
      const btn = event.target.closest('#weakBankBtn');
      if (!btn) return;
      event.preventDefault();
      startRetryRound(progress.wrongBank || []);
    });
  }
  if ((location.hash === '#weakMap' || location.hash === '#places') && !box.dataset.hashScrolled) {
    box.dataset.hashScrolled = '1';
    if (box.scrollIntoView) setTimeout(() => box.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }
}

function renderEmptyRound() {
  const categoryElem = document.getElementById('categoryText');
  const counterElem = document.getElementById('counterText');
  const questionElem = document.getElementById('questionText');
  const grid = document.getElementById('optionsGrid');
  const progressFill = document.getElementById('progressFill');
  const progressBar = document.getElementById('progressBar');
  const expBox = document.getElementById('explanationBox');
  const nextBtn = document.getElementById('nextBtn');

  if (categoryElem) categoryElem.textContent = '안내';
  if (counterElem) counterElem.textContent = '0 / 0';
  if (questionElem) questionElem.textContent = '지금 풀 수 있는 문항이 없습니다. 위에서 다른 주제를 골라 주세요.';
  if (grid) grid.innerHTML = '';
  if (progressFill) progressFill.style.width = '0%';
  if (progressBar) {
    progressBar.innerHTML = '';
    progressBar.setAttribute('aria-valuenow', '0');
  }
  if (expBox) expBox.className = 'explanation-box';
  if (nextBtn) nextBtn.className = 'next-btn';
}


/* 데스크톱 사이드 패널: 이번 세트 진행·정답·콤보와 5문항 주제 현황 */
function renderDeskSide() {
  const side = document.getElementById('deskSide');
  if (!side) return;
  const total = round.length || ROUND_SIZE;
  const done = roundLog.length;
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set('deskProgress', `${done} / ${total}`);
  set('deskScore', `${score}`);
  set('deskCombo', `${combo}`);
  set('deskMaxCombo', `${maxCombo}`);
  const meter = document.getElementById('deskMeter');
  if (meter) meter.style.width = `${Math.round((done / total) * 100)}%`;
  const queue = document.getElementById('deskQueue');
  if (!queue) return;
  queue.innerHTML = round.map((q, i) => {
    const rec = roundLog[i];
    const cls = rec ? (rec.correct ? 'ok' : 'no') : (i === currentIdx ? 'now' : '');
    return `<li class="${cls}"><span>${escapeHtml(q.category || '')}</span></li>`;
  }).join('');
}

/* 진행 바: 문항 수만큼 칸을 나누고, 푼 문항은 정답(초록)·오답(빨강)으로 채운다. */
function renderProgress() {
  const bar = document.getElementById('progressBar');
  if (!bar) return;
  const total = round.length || ROUND_SIZE;
  const cells = [];
  for (let i = 0; i < total; i++) {
    let cls = 'seg';
    const rec = roundLog[i];
    if (rec) cls += rec.correct ? ' seg-correct' : ' seg-wrong';
    else if (i === currentIdx) cls += ' seg-current';
    cells.push(`<span class="${cls}"></span>`);
  }
  bar.innerHTML = cells.join('');
  const done = roundLog.length;
  bar.setAttribute('aria-valuenow', String(Math.round((done / total) * 100)));
  bar.setAttribute('aria-valuetext', `${total}문항 중 ${done}문항 완료`);
}

function renderQuestion() {
  answered = false;
  const q = round[currentIdx];
  if (!q) {
    renderEmptyRound();
    return;
  }

  const categoryElem = document.getElementById('categoryText');
  const counterElem = document.getElementById('counterText');
  const questionElem = document.getElementById('questionText');

  if (categoryElem) categoryElem.textContent = q.category;
  if (counterElem) counterElem.textContent = `${currentIdx + 1} / ${round.length}`;
  if (questionElem) {
    questionElem.textContent = q.question;
    questionElem.classList.remove('q-enter');
    void questionElem.offsetWidth;
    questionElem.classList.add('q-enter');
  }
  renderProgress();
  renderDeskSide();

  const comboPop = document.getElementById('comboPop');
  if (comboPop) {
    comboPop.classList.remove('show');
    comboPop.classList.remove('combo-hot');
  }

  const expBox = document.getElementById('explanationBox');
  const expHead = document.getElementById('expHead');
  const nextBtn = document.getElementById('nextBtn');
  if (expBox) expBox.className = 'explanation-box';
  if (expHead) expHead.className = 'exp-head';
  if (nextBtn) nextBtn.className = 'next-btn';

  const grid = document.getElementById('optionsGrid');
  if (grid) {
    grid.innerHTML = '';
    grid.dataset.count = String((q.options || []).length);
    (q.options || []).forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.className = 'option-btn';
      btn.setAttribute('type', 'button');
      btn.setAttribute('aria-label', `선택지 ${idx + 1}: ${opt}`);
      btn.setAttribute('aria-keyshortcuts', String(idx + 1));
      const key = document.createElement('span');
      key.className = 'opt-key';
      key.setAttribute('aria-hidden', 'true');
      key.textContent = String.fromCharCode(65 + idx);
      const text = document.createElement('span');
      text.className = 'opt-text';
      text.textContent = opt;
      const mark = document.createElement('span');
      mark.className = 'opt-mark';
      mark.setAttribute('aria-hidden', 'true');
      btn.append(key, text, mark);
      btn.onclick = () => selectOption(idx);
      grid.appendChild(btn);
    });
  }

  const quizCard = document.getElementById('quizCard');
  if (quizCard) quizCard.style.display = 'block';
  renderDeskSide();
}

function selectOption(selectedIdx) {
  if (answered) return;
  answered = true;

  const q = round[currentIdx];
  if (!q) return;
  const buttons = document.querySelectorAll('.option-btn');
  const isCorrect = (selectedIdx === q.answer);

  buttons.forEach((btn, idx) => {
    btn.disabled = true;
    const mark = btn.querySelector('.opt-mark');
    if (idx === q.answer) {
      btn.classList.add('correct');
      if (mark) mark.textContent = '✓';
    } else if (idx === selectedIdx) {
      btn.classList.add('wrong');
      if (mark) mark.textContent = '✕';
    }
  });

  if (isCorrect) score++;
  combo = isCorrect ? combo + 1 : 0;
  if (combo > maxCombo) maxCombo = combo;
  if (maxCombo > (progress.bestCombo || 0)) progress.bestCombo = maxCombo;
  // 누적 오답 노트: 틀리면 남기고, 다시 맞히면 지운다.
  // 주제별 오답 수는 그 문항이 노트에서 빠질 때만 줄여, 한 번도 틀리지 않은 정답에 숫자가 깎이지 않게 한다.
  if (Array.isArray(progress.wrongBank)) {
    if (isCorrect) {
      const at = progress.wrongBank.indexOf(q.id);
      if (at !== -1) {
        progress.wrongBank.splice(at, 1);
        if (progress.wrongByCat[q.slug]) {
          progress.wrongByCat[q.slug] = Math.max(0, progress.wrongByCat[q.slug] - 1);
          if (!progress.wrongByCat[q.slug]) delete progress.wrongByCat[q.slug];
        }
      }
    } else if (!progress.wrongBank.includes(q.id)) {
      progress.wrongBank.push(q.id);
    }
  }
  if (!isCorrect) {
    progress.wrongByCat[q.slug] = Math.min(999, (progress.wrongByCat[q.slug] || 0) + 1);
    wrongAnswers.push({
      id: q.id,
      slug: q.slug,
      category: q.category,
      question: q.question,
      chosen: (q.options || [])[selectedIdx] || '',
      answer: (q.options || [])[q.answer] || '',
      explanation: q.explanation,
      source: q.source
    });
  }

  roundLog.push({ slug: q.slug, correct: isCorrect });
  if (roundLog.length >= round.length) finishTimer();
  const catStat = progress.catStats[q.slug] || { answered: 0, correct: 0 };
  catStat.answered += 1;
  if (isCorrect) catStat.correct += 1;
  progress.catStats[q.slug] = catStat;

  // 재방문 기록: 푼 문항 ID · 누적 풀이 · 연속 도전 일수
  if (!progress.solved.includes(q.id)) progress.solved.push(q.id);
  progress.totalAnswered += 1;
  if (isCorrect) progress.totalCorrect += 1;
  touchStreak();
  saveProgress();
  renderStats();
  renderFilterNotice();
  renderCatChips();

  renderProgress();
  renderDeskSide();

  const comboPop = document.getElementById('comboPop');
  if (comboPop && isCorrect && combo >= 2) {
    const comboText = combo >= 5
      ? '🏅 5연속 만점 페이스! 만점 배지가 바로 앞이에요'
      : combo === 4
        ? '🔥🔥 4연속! 만점 배지까지 딱 1문제'
        : combo === 3
          ? '🔥🔥 3연속 정답! 이 기세로 쭉 가 볼까요'
          : `🔥 ${combo}연속 정답!`;
    comboPop.textContent = comboText;
    comboPop.classList.toggle('combo-hot', combo >= 3);
    comboPop.classList.add('show');
    clearTimeout(window._comboPopTimer);
    window._comboPopTimer = setTimeout(() => comboPop.classList.remove('show'), 1800);
  }

  const expBox = document.getElementById('explanationBox');
  const expHead = document.getElementById('expHead');
  const expResult = document.getElementById('expResult');
  const expText = document.getElementById('expText');
  const expSource = document.getElementById('expSource');
  const expIcon = document.getElementById('expIcon');

  if (expIcon) expIcon.textContent = isCorrect ? '✓' : '✕';
  if (expResult) {
    expResult.textContent = isCorrect
      ? (combo >= 2 ? `정답 · ${combo}연속` : '정답')
      : '오답';
  }
  if (expHead) expHead.className = `exp-head ${isCorrect ? 'exp-correct' : 'exp-wrong'}`;
  if (expText) expText.textContent = q.explanation;
  if (expSource) expSource.textContent = `출처: ${q.source}`;
  if (expBox) expBox.classList.add('show');

  const nextBtn = document.getElementById('nextBtn');
  if (nextBtn) {
    nextBtn.textContent = (currentIdx === round.length - 1) ? '결과 보기' : '다음 문제로';
    nextBtn.classList.add('show');
    setTimeout(() => {
      try {
        nextBtn.focus();
      } catch (e) { /* 포커스 실패는 무시 */ }
    }, 200);
  }
}

/* 2026-12-22 CBDO: 사진 퀴즈(/quiz/places/)처럼 허브 퀴즈도 다음 문제·결과·재시작으로 넘어갈 때
   제목으로 초점을 옮긴다. 예전에는 누르던 버튼이 숨겨지며 초점이 BODY로 떨어져,
   키보드 사용자는 Tab을 다시 처음부터 눌러야 했고 스크린리더에는 새 화면의 시작점이 없었다. */
function focusQuizHeading(el) {
  if (!el) return;
  try {
    el.focus({ preventScroll: true });
  } catch (e) {
    try { el.focus(); } catch (e2) { /* 포커스 실패는 무시 */ }
  }
}

function focusQuestionHeading() {
  focusQuizHeading(document.getElementById('questionText'));
}

export function nextQuestion() {
  if (currentIdx < round.length - 1) {
    currentIdx++;
    renderQuestion();
    focusQuestionHeading();
  } else {
    showResults();
  }
}

/* ------------------------------------------------------- 두뇌 타입 결과 카드 */

const BRAIN_TYPES = {
  science: { name: '과학 탐구형', emoji: '🔬' },
  history: { name: '역사 탐정형', emoji: '🏛️' },
  world: { name: '지리 탐험형', emoji: '🌍' },
  health: { name: '건강 지킴형', emoji: '💪' },
  nature: { name: '자연 관찰형', emoji: '🌿' },
  life: { name: '생활 지혜형', emoji: '🧰' },
  tech: { name: '디지털 탐구형', emoji: '💻' },
  proverb: { name: '속담 지혜형', emoji: '📜' }
};

const BRAIN_LEVELS = [
  { min: 1, label: 'Lv.5 마스터', note: '이번 세트 전부 정답입니다. 오늘의 두뇌는 최상위권이에요.' },
  { min: 0.8, label: 'Lv.4 에이스', note: '한 문제만 아쉬웠습니다. 다음 세트에서 만점에 도전해 보세요.' },
  { min: 0.6, label: 'Lv.3 탐험가', note: '기본기는 충분합니다. 약한 주제 하나만 보완하면 크게 올라갑니다.' },
  { min: 0.4, label: 'Lv.2 루키', note: '새로 알게 된 것이 많네요. 오답 노트부터 다시 읽어 보세요.' },
  { min: 0, label: 'Lv.1 스타터', note: '첫걸음이면 충분합니다. 한 세트 더 풀면 감이 잡힙니다.' }
];

/* 이번 세트에서 가장 많이 틀린 주제(동률이면 정답률이 낮은 쪽) — 결과 카드와 오답 노트가 같은 주제를 가리키게 한다. */
function weakestSetCategory() {
  const bySlug = {};
  roundLog.forEach((r) => {
    if (!bySlug[r.slug]) bySlug[r.slug] = { total: 0, correct: 0 };
    bySlug[r.slug].total += 1;
    if (r.correct) bySlug[r.slug].correct += 1;
  });
  const entries = Object.keys(bySlug).map((slug) => {
    const v = bySlug[slug];
    return { slug, total: v.total, correct: v.correct, wrong: v.total - v.correct, rate: v.correct / v.total };
  });
  entries.sort((a, b) => (b.wrong - a.wrong) || (a.rate - b.rate) || (b.total - a.total) || a.slug.localeCompare(b.slug));
  return entries[0] && entries[0].wrong > 0 ? entries[0] : null;
}

function brainSummary() {
  if (!roundLog.length) return null;
  const bySlug = {};
  roundLog.forEach((r) => {
    if (!bySlug[r.slug]) bySlug[r.slug] = { total: 0, correct: 0 };
    bySlug[r.slug].total += 1;
    if (r.correct) bySlug[r.slug].correct += 1;
  });
  const entries = Object.keys(bySlug).map((slug) => {
    const v = bySlug[slug];
    return { slug, total: v.total, correct: v.correct, rate: v.correct / v.total };
  });
  entries.sort((a, b) => (b.correct - a.correct) || (b.rate - a.rate) || (a.total - b.total));
  const weakest = weakestSetCategory();
  const top = entries[0];
  const type = BRAIN_TYPES[top.slug] || { name: '상식 탐구형', emoji: '🧠' };
  const rate = round.length ? score / round.length : 0;
  const level = BRAIN_LEVELS.find((l) => rate >= l.min) || BRAIN_LEVELS[BRAIN_LEVELS.length - 1];
  return { entries, top, weakest, type, level };
}

function renderBrainCard() {
  const box = document.getElementById('brainCard');
  if (!box) return;
  const brain = brainSummary();
  if (!brain) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const rows = brain.entries.map((e) => {
    const pct = Math.round((e.correct / e.total) * 100);
    return `<div class="brain-cat"><span class="brain-cat-name">${escapeHtml(categoryLabel(e.slug))}</span>`
      + `<span class="brain-cat-track"><i style="width:${pct}%"></i></span>`
      + `<span class="brain-cat-score">${e.correct}/${e.total} · ${pct}%</span></div>`;
  }).join('');
  const bestPct = Math.round((brain.top.correct / brain.top.total) * 100);
  const bestLine = brain.top.correct > 0
    ? `<p class="brain-best">💪 가장 잘 맞힌 영역 <strong>${escapeHtml(categoryLabel(brain.top.slug))}</strong>`
      + `<span class="brain-sum-pct">${brain.top.correct}/${brain.top.total} · ${bestPct}%</span></p>`
    : '<p class="brain-best brain-best-none">💪 가장 잘 맞힌 영역 <strong>아직 없음</strong>'
      + '<span class="brain-sum-pct">다음 판에서 첫 정답을 노려 보세요</span></p>';
  const weak = brain.weakest;
  const weakPct = weak ? Math.round((weak.correct / weak.total) * 100) : 0;
  const weakLine = weak && weak.rate < 1
    ? `<p class="brain-miss">🧩 보완할 영역 <strong>${escapeHtml(categoryLabel(weak.slug))}</strong>`
      + `<span class="brain-sum-pct">${weak.correct}/${weak.total} · ${weakPct}%</span></p>`
    : '<p class="brain-miss brain-miss-done">🧩 보완할 영역 <strong>없음</strong> — 이번 세트의 모든 주제를 맞혔습니다 🎉</p>';
  const retryLine = weak && weak.rate < 1
    ? `<a class="brain-weak" href="?cat=${weak.slug}">🎯 약점 ‘${escapeHtml(categoryLabel(weak.slug))}’ 문제 더 풀기 →</a>`
    : '<span class="brain-weak brain-weak-done">이번 세트의 모든 주제를 맞혔습니다 🎉</span>';
  /* 2026-12-16 새벽 5차: 방금 푼 주제의 해설 가이드 — 틀린 주제가 있으면 그 주제부터 보여 준다. */
  const guideSlug = (weak && weak.rate < 1) ? weak.slug : brain.top.slug;
  const guideLink = guideHref(guideSlug)
    ? `<a class="brain-guide" href="${guideHref(guideSlug)}">📖 ‘${escapeHtml(categoryLabel(guideSlug))}’ 주제 해설 가이드 읽기 →</a>`
    : '';
  box.hidden = false;
  box.innerHTML = `<div class="brain-head">`
    + `<span class="brain-emoji" aria-hidden="true">${brain.type.emoji}</span>`
    + `<div class="brain-title"><span class="brain-kicker">이번 세트 두뇌 타입</span>`
    + `<strong class="brain-name">${escapeHtml(brain.type.name)}</strong></div>`
    + `<span class="brain-level">${escapeHtml(brain.level.label)}</span></div>`
    + `<div class="brain-summary">${bestLine}${weakLine}</div>`
    + `<div class="brain-cats" aria-label="주제별 정답률">${rows}</div>`
    + `<p class="brain-note">${escapeHtml(brain.level.note)}</p>`
    + retryLine
    + guideLink;
  box.style.setProperty('--brain-color', '#38bdf8');
}

/* 결과 → 이어서 하기: 누적 오답 → 약점 지도 → 사진 퀴즈 (2026-12-10 6차) */
/* 2026-12-13 새벽 2차: '다음 한 걸음' 추천 — 이번 세트에서 틀린 문항·아직 안 푼 주제를 보고
   네 갈래(누적 오답 / 약점 주제 / 사진 퀴즈 / 다음 5문항) 중 하나를 이유와 함께 먼저 권한다.
   추천을 눌러도 아래 목록의 다른 길은 그대로 남는다. */
function renderNextPick() {
  const box = document.getElementById('resultNextPick');
  if (!box) return;
  const bank = Array.isArray(progress.wrongBank) ? progress.wrongBank.length : 0;
  const solved = new Set(Array.isArray(progress.solved) ? progress.solved : []);
  const rows = QUIZ_CATEGORIES.map((c) => {
    const items = quizData.filter((q) => q.slug === c.slug);
    const done = items.filter((q) => solved.has(q.id)).length;
    return { slug: c.slug, label: c.label, total: items.length, remaining: items.length - done };
  }).filter((r) => r.total > 0 && r.remaining > 0);
  const weak = weakestCategory();
  const weakRow = weak ? rows.find((r) => r.slug === weak.slug) : null;
  const wrongHere = Array.isArray(wrongAnswers) ? wrongAnswers.length : 0;
  const pick = {};
  /* 2026-12-13 새벽 5차: 오답 복습을 마친 결과에서는 '다음 한 걸음'이 복습의 남은 몫을 먼저 가리킨다.
     아직 남은 오답이 있으면 한 번 더, 다 비웠으면 새 5문항으로 끊김 없이 이어진다. */
  if (retryMode) {
    if (bank > 0) {
      Object.assign(pick, {
        kind: 'bank',
        ico: '🔁',
        title: '남은 오답 ' + bank + '문항 한 번 더',
        why: (wrongHere ? '이번 복습에서 ' + wrongHere + '문항은 아직 헷갈렸어요. ' : '')
          + '오답 노트에 ' + bank + '문항이 남아 있고, 다시 맞히면 하나씩 지워집니다.',
        cta: '남은 오답 이어서 풀기'
      });
    } else {
      Object.assign(pick, {
        kind: 'fresh',
        ico: '🎉',
        title: '오답 노트를 다 비웠어요 — 새 5문항',
        why: '틀렸던 ' + round.length + '문항을 이번 복습에서 모두 맞혔습니다. 오답 노트가 비었으니 새 5문항으로 이어 가세요.',
        cta: '새 5문항 도전'
      });
    }
  } else if (!retryMode && bank > 0) {
    Object.assign(pick, {
      kind: 'bank',
      ico: '🧺',
      title: '누적 오답 ' + bank + '문항 정리하기',
      why: (wrongHere && bank > wrongHere)
        ? '이번 세트에서 ' + wrongHere + '문항, 지난 세트에서 ' + (bank - wrongHere) + '문항 — 오답 노트에 ' + bank + '문항이 남아 있어요. 다시 맞히면 하나씩 지워집니다.'
        : '이번 세트에서 틀린 ' + bank + '문항이 오답 노트에 남아 있어요. 다시 맞히면 하나씩 지워집니다.',
      cta: '오답 다시 풀기'
    });
  } else if (weakRow) {
    Object.assign(pick, {
      kind: 'cat',
      slug: weakRow.slug,
      ico: '🎯',
      title: '약점 ‘' + weakRow.label + '’ ' + Math.min(5, weakRow.remaining) + '문항',
      why: '누적 오답이 가장 많은 주제예요. 아직 안 푼 ' + weakRow.remaining + '문항이 남아 있어 오늘 한 번 더 풀면 기록이 바뀝니다.',
      cta: '약점 주제로 바로 가기'
    });
  } else if (rows.length) {
    const most = rows.slice().sort((a, b) => b.remaining - a.remaining)[0];
    Object.assign(pick, {
      kind: 'cat',
      slug: most.slug,
      ico: '🧩',
      title: '아직 안 푼 ‘' + most.label + '’ ' + Math.min(5, most.remaining) + '문항',
      why: '이번 세트에서는 약점 기록이 남지 않았어요. 남은 문항이 가장 많은 주제(' + most.remaining + '문항)로 새 5문항을 이어 가면 좋습니다.',
      cta: '그 주제로 바로 가기'
    });
  } else {
    Object.assign(pick, {
      kind: 'places',
      ico: '📍',
      title: '사진 퀴즈 — 여기 어디게?',
      why: '98문항을 모두 한 번씩 풀었어요. 같은 상식을 사진 한 장으로 확인하는 23문제는 빈칸 없이 이어집니다.',
      cta: '사진 퀴즈로 넘어가기'
    });
  }
  const kicker = retryMode ? '복습을 마친 지금' : '오늘의 다음 한 걸음';
  const action = pick.kind === 'bank'
    ? `<button type="button" class="rn-pick-btn" id="rnPickBank">${pick.ico} ${pick.cta} <span aria-hidden="true">→</span></button>`
    : pick.kind === 'fresh'
      ? `<button type="button" class="rn-pick-btn" id="rnPickFresh">${pick.ico} ${pick.cta} <span aria-hidden="true">→</span></button>`
      : pick.kind === 'cat'
        ? `<a class="rn-pick-btn" href="?cat=${pick.slug}">${pick.ico} ${pick.cta} <span aria-hidden="true">→</span></a>`
        : `<a class="rn-pick-btn" href="https://notopened.com/quiz/places/" rel="noopener noreferrer">${pick.ico} ${pick.cta} <span aria-hidden="true">→</span></a>`;
  box.innerHTML = `<p class="rn-pick-kicker">${kicker}</p>`
    + `<p class="rn-pick-title"><strong>${escapeHtml(pick.title)}</strong></p>`
    + `<p class="rn-pick-why">${escapeHtml(pick.why)}</p>`
    + action;
  box.hidden = false;
  const pickBtn = document.getElementById('rnPickBank');
  if (pickBtn) pickBtn.addEventListener('click', () => startRetryRound(progress.wrongBank || []));
  const freshBtn = document.getElementById('rnPickFresh');
  if (freshBtn) freshBtn.addEventListener('click', () => {
    const next = document.getElementById('nextSetBtn');
    if (next) next.click();
  });
  return pick.kind;
}

function renderResultNext() {
  const list = document.getElementById('resultNextList');
  if (!list) return;
  /* 2026-12-14 3차: '다음 한 걸음'이 이미 누적 오답을 권했으면 아래 목록에서 같은 버튼을 빼
     바로 밑에 같은 CTA가 두 번 서지 않게 한다. 목록의 다른 길은 그대로 둔다. */
  const pickKind = renderNextPick();
  const bank = Array.isArray(progress.wrongBank) ? progress.wrongBank : [];
  const extra = Math.max(0, bank.length - wrongAnswers.length);
  const weak = weakestCategory();
  const rows = [];
  if (extra > 0 && pickKind !== 'bank') {
    rows.push('<button type="button" class="rn-row rn-primary" id="rnBankBtn">'
      + '<span class="rn-ico" aria-hidden="true">🧺</span>'
      + '<span class="rn-body"><strong>누적 오답 노트 ' + bank.length + '문항 다시 풀기</strong>'
      + '<span>' + (retryMode ? '이번 복습에서 남은 ' + extra + '문항 포함' : '지난 세트에서 남은 ' + extra + '문항 포함') + '</span></span>'
      + '<span class="rn-go" aria-hidden="true">→</span></button>');
  }
  rows.push('<a class="rn-row" href="#weakMap">'
    + '<span class="rn-ico" aria-hidden="true">🧭</span>'
    + '<span class="rn-body"><strong>내 약점 지도 보기</strong><span>'
    + (weak ? '가장 취약한 주제 ‘' + escapeHtml(categoryLabel(weak.slug)) + '’' : '주제별 누적 정답률과 잘 맞히는 주제')
    + '</span></span><span class="rn-go" aria-hidden="true">↑</span></a>');
  rows.push('<a class="rn-row" href="https://notopened.com/quiz/places/" rel="noopener noreferrer">'
    + '<span class="rn-ico" aria-hidden="true">📍</span>'
    + '<span class="rn-body"><strong>사진 퀴즈 — 여기 어디게?</strong><span>사진 한 장의 단서로 명소 23곳 맞히기</span></span>'
    + '<span class="rn-go" aria-hidden="true">→</span></a>');
  /* 2026-12-17 새벽 5차: 틀린 주제를 해설로 먼저 읽는 길 — 여섯 갈래 가이드 허브로 바로 */
  rows.push('<a class="rn-row" href="/quiz/guides/">'
    + '<span class="rn-ico" aria-hidden="true">📖</span>'
    + '<span class="rn-body"><strong>주제별 상식 해설 가이드 10편</strong><span>역사·과학·세계·건강·생활·속담·세계사·경제·생활법·한국 문화유산·전통 생활 상식</span></span>'
    + '<span class="rn-go" aria-hidden="true">→</span></a>');
  /* 2026-12-14 5차: 네 번째 코너(바둑·체스·장기)로도 바로 넘어가게 — 결과 화면의 다음 동선 보완 */
  rows.push('<a class="rn-row" href="https://notopened.com/go-chess/" rel="noopener noreferrer">'
    + '<span class="rn-ico" aria-hidden="true">♟</span>'
    + '<span class="rn-body"><strong>바둑·체스·장기 한 수</strong><span>하루 한 문제, 힌트와 해설로 두는 법 익히기</span></span>'
    + '<span class="rn-go" aria-hidden="true">→</span></a>');
  /* 2026-12-12 새벽 6차: 퀴즈를 닫고 생활 정보로 넘어가는 길 — 기한 있는 지원금·축제 요약 */
  rows.push('<a class="rn-row" href="https://notopened.com/today/" rel="noopener noreferrer">'
    + '<span class="rn-ico" aria-hidden="true">📰</span>'
    + '<span class="rn-body"><strong>오늘의 카드 — 지금 확인할 생활·여행 소식</strong>'
    + '<span>기한이 있는 지원금·축제를 하루 한 장으로 정리</span></span>'
    + '<span class="rn-go" aria-hidden="true">→</span></a>');
  list.innerHTML = rows.join('');
  const bankBtn = document.getElementById('rnBankBtn');
  if (bankBtn) bankBtn.addEventListener('click', () => startRetryRound(progress.wrongBank || []));
  renderResultTopics();
}

/* 결과 → 아직 안 푼 주제: 주제별 남은 문항을 세어 칩으로 보여 준다.
   남은 문항이 많은 주제를 앞에 두고, 아직 한 문항도 안 푼 주제는 노란 테두리로 표시한다.
   칩은 ?cat= 링크라서 누르면 그 주제 5문항으로 바로 넘어간다. (2026-12-12 새벽 6차) */
function renderResultTopics() {
  const box = document.getElementById('resultNextTopics');
  const chips = document.getElementById('resultNextChips');
  const label = document.getElementById('resultNextTopicsLabel');
  if (!box || !chips) return;
  const solved = new Set(Array.isArray(progress.solved) ? progress.solved : []);
  const rows = QUIZ_CATEGORIES.map((c) => {
    const items = quizData.filter((q) => q.slug === c.slug);
    const done = items.filter((q) => solved.has(q.id)).length;
    return { slug: c.slug, label: c.label, total: items.length, remaining: items.length - done, fresh: items.length > 0 && done === 0 };
  }).filter((r) => r.total > 0);
  if (!rows.length) {
    box.hidden = true;
    chips.innerHTML = '';
    return;
  }
  rows.sort((a, b) => (b.remaining - a.remaining) || a.label.localeCompare(b.label, 'ko'));
  chips.innerHTML = rows.map((r) => {
    const cls = 'rn-chip' + (r.remaining ? '' : ' rn-chip-done') + (r.fresh ? ' rn-chip-fresh' : '');
    const count = r.remaining ? `${r.remaining}문항 남음` : '다 풀었어요 ✓';
    return `<a class="${cls}" href="?cat=${r.slug}">${escapeHtml(r.label)}<span class="rn-chip-count">${count}</span></a>`;
  }).join('');
  const left = rows.filter((r) => r.remaining);
  const leftTotal = left.reduce((n, r) => n + r.remaining, 0);
  if (label) {
    label.textContent = left.length
      ? `아직 안 푼 주제 ${left.length}개 · ${leftTotal}문항 — 누르면 그 주제 5문항`
      : '모든 주제를 한 번씩 풀었어요 — 주제를 누르면 새 5문항이 열립니다';
  }
  box.hidden = false;
}

function brainShareLine() {
  const brain = brainSummary();
  return brain ? `${brain.type.name} ${brain.level.label}` : '';
}

/* 결과 화면·공유 텍스트·결과 이미지가 같은 판정(speedSummary.speed)을 쓰도록 한 곳에서 만든다. */
function speedBadgeLabel() {
  return speedSummary && speedSummary.speed ? `⚡ ${speedSummary.sec}초 스피드` : '';
}

function showResults() {
  if (!round.length) return;
  const quizCard = document.getElementById('quizCard');
  const resultCard = document.getElementById('resultCard');
  if (quizCard) quizCard.style.display = 'none';
  if (resultCard) {
    resultCard.classList.add('show');
    try {
      resultCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { /* 구버전 브라우저는 무시 */ }
  }

  const finalScoreElem = document.getElementById('finalScore');
  if (finalScoreElem) finalScoreElem.textContent = score;
  const finalTotalElem = document.getElementById('scoreTotal');
  if (finalTotalElem) finalTotalElem.textContent = `/ ${round.length} 점`;

  const rankTitle = document.getElementById('rankTitle');
  const rankDesc = document.getElementById('rankDesc');
  const full = round.length;

  if (score === full) {
    if (rankTitle) rankTitle.textContent = '🏆 0.1% 상식 브레인 마스터!';
    if (rankDesc) rankDesc.textContent = '이번 세트를 모두 완벽하게 맞추셨습니다. 상식 내공이 대단합니다!';
  } else if (score / full >= 0.6) {
    if (rankTitle) rankTitle.textContent = '🥈 스마트한 상식 탐험가!';
    if (rankDesc) rankDesc.textContent = '뛰어난 상식 감각을 가지고 계십니다. 다음 세트도 도전해보세요!';
  } else {
    if (rankTitle) rankTitle.textContent = '🥉 상식 호기심 가득한 루키!';
    if (rankDesc) rankDesc.textContent = '새로운 지식을 채우는 재미를 느껴보세요. 다음 세트도 도전!';
  }

  if (retryMode) {
    if (rankTitle) rankTitle.textContent = score === full ? '🔁 오답 복습 완료 — 모두 정답!' : '🔁 오답 복습 결과';
    if (rankDesc) rankDesc.textContent = score === full
      ? '틀렸던 문항을 이번에 모두 맞혔습니다. 이제 내 상식이 됐어요.'
      : `${full - score}문항이 아직 헷갈립니다. 해설을 다시 읽고 한 번 더 복습해 보세요.`;
  }

  const ring = document.querySelector('.score-circle');
  if (ring && full) ring.style.setProperty('--pct', `${Math.round((score / full) * 100)}%`);

  // 만점 배지: 이번 세트를 전부 맞혔을 때. 오답 복습은 배지 수에 넣지 않는다.
  const perfectRound = full > 0 && score === full;
  if (perfectRound && !retryMode) progress.perfectRounds = (progress.perfectRounds || 0) + 1;

  // 최고 점수 갱신 (세트 정답률 기준) — 오답 복습은 세트 구성이 달라 최고 점수에서 제외
  const rate = full ? score / full : 0;
  const bestRate = progress.bestRound ? progress.bestScore / progress.bestRound : -1;
  if (!retryMode && rate > bestRate) {
    progress.bestScore = score;
    progress.bestRound = full;
  }
  const prevDaily = dailyMode ? todayDailyEntry() : null;
  // 30초 스피드: 세트를 시작해 마지막 문항을 고르기까지 화면을 보고 푼 실제 시간(ms)으로 한 번만 정한다 (오답 복습은 시간만)
  const elapsed = elapsedRawMs();
  const withinSpeed = isSpeedRun(elapsed);
  const speedSet = !retryMode && full > 0 && withinSpeed;
  const sec = elapsed > 0 ? displaySeconds(elapsed, withinSpeed) : 0;
  const prevBestTime = progress.bestTimeSec || 0;
  if (!retryMode && full > 0 && elapsed > 0 && (!prevBestTime || sec < prevBestTime)) progress.bestTimeSec = sec;
  if (speedSet) progress.speedRounds = (progress.speedRounds || 0) + 1;
  speedSummary = { sec, speed: speedSet, prevBest: prevBestTime, ms: Math.round(elapsed) };
  hideSpeedMeter();
  renderSpeedLine();
  saveProgress();
  renderStats();
  renderPerfectBadge(perfectRound ? (retryMode ? 'review' : 'new') : '');
  renderResultStats();
  renderMasteryResultLine();
  renderBrainCard();
  renderResultNext();
  /* 도전장·공유 문구가 오늘 기록을 포함한 최근 7일 요약을 쓰도록 저장을 먼저 한다 (2026-12-14). */
  if (dailyMode && !retryMode) saveDailyResult();
  renderChallengeBox();
  renderDailyBox(prevDaily);
  renderWrongNotes();
  renderChallengeCard();
  renderDeskSide();
  /* 결과 화면으로 바뀌면 결과 제목(두뇌 등급)으로 초점을 옮긴다 — 스크롤은 위에서 이미 resultCard로 옮겼다. */
  focusQuizHeading(rankTitle);
}

let speedSummary = null;

function renderSpeedLine() {
  const el = document.getElementById('speedLine');
  if (!el) return;
  if (!speedSummary) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  const { sec, speed, prevBest } = speedSummary;
  el.hidden = false;
  el.className = 'speed-line' + (speed ? ' is-speed' : '');
  if (retryMode) {
    el.innerHTML = `<span class="speed-ico" aria-hidden="true">⏱️</span>오답 복습 ${formatSeconds(sec)} — 이번엔 ${score} / ${round.length}문항`;
    return;
  }
  const bestLine = prevBest && sec < prevBest ? ' · 내 최고 기록 갱신' : (prevBest && prevBest === sec ? ' · 내 최고 기록' : '');
  el.innerHTML = speed
    ? `<span class="speed-ico" aria-hidden="true">⚡</span><strong>${SPEED_LIMIT_SEC}초 스피드!</strong> 이번 세트 ${formatSeconds(sec)}${bestLine}`
    : `<span class="speed-ico" aria-hidden="true">⏱️</span>이번 세트 ${formatSeconds(sec)} · ${SPEED_LIMIT_SEC}초 안에 풀면 <strong>⚡ 스피드</strong> 표시${bestLine}`;
}

function renderPerfectBadge(kind) {
  const box = document.getElementById('perfectBadge');
  if (!box) return;
  if (!kind) {
    box.hidden = true;
    return;
  }
  const title = document.getElementById('perfectBadgeTitle');
  const sub = document.getElementById('perfectBadgeSub');
  box.hidden = false;
  if (kind === 'review') {
    if (title) title.textContent = '복습 만점!';
    if (sub) sub.textContent = `틀렸던 ${round.length}문항을 이번에 모두 맞혔습니다`;
    return;
  }
  const count = progress.perfectRounds || 1;
  const dailyNote = dailyMode ? ' · 오늘의 5문항 만점' : '';
  const streakNote = progress.streakDays > 1 ? ` · 🔥 ${progress.streakDays}일 연속 도전` : '';
  if (title) title.textContent = '만점 배지 획득!';
  if (sub) sub.textContent = `통산 ${count}번째 만점${dailyNote}${streakNote}`;
}

function renderDailyBox(prevEntry) {
  const box = document.getElementById('dailyResult');
  if (!box) return;
  if (!dailyMode || retryMode) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const prevScore = prevEntry && typeof prevEntry.score === 'number' ? prevEntry.score : null;
  const bestToday = prevScore === null ? score : Math.max(prevScore, score);
  const note = prevScore === null
    ? '오늘 첫 기록을 남겼습니다!'
    : (score > prevScore ? `오늘 기록 ${prevScore}점 → ${score}점 갱신!` : `오늘 최고 ${bestToday}점`);
  const streak = dailyParticipationStreak();
  box.hidden = false;
  box.innerHTML = `<span class="daily-result-label">📅 ${kstDateLabel(dailyDate)} 오늘의 챌린지</span>`
    + `<span class="daily-result-score">${score} / ${round.length}점</span>`
    + `<span class="daily-result-note">${note}${streak > 1 ? ` · 🔥 ${streak}일 연속 참여` : ''}</span>`
    + `<span class="daily-result-next">내일(${kstDateLabel(shiftDateKey(dailyDate, 1))}) 0시에 새 5문항이 열립니다</span>`;
  if (challenge && challenge.date === dailyDate) {
    box.innerHTML += `<span class="challenge-result">💌 친구 ${challenge.score}점 · 나 ${score}점 — ${challengeCompareLine(challenge.score, score)}</span>`;
  }
  const weekText = recentDailySummaryText(recentDailyRows(7));
  if (weekText) {
    box.innerHTML += `<span class="daily-result-week">📅 ${weekText}</span>`;
  }
}

function escapeHtml(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderWrongNotes() {
  const box = document.getElementById('wrongNotes');
  if (!box) return;
  box.hidden = false;
  if (!wrongAnswers.length) {
    box.innerHTML = '<div class="wrong-head"><strong>🗒️ 오답 노트</strong><span class="wrong-empty">이번 세트는 모두 정답! 틀린 문항이 없습니다 🎉</span></div>';
    return;
  }

  const byCat = {};
  wrongAnswers.forEach((w) => { byCat[w.slug] = (byCat[w.slug] || 0) + 1; });

  const items = wrongAnswers.map((w, i) => {
    return `<details class="wrong-item"><summary><span class="wrong-no">${i + 1}</span><span class="wrong-q">${escapeHtml(w.question)}</span><span class="wrong-toggle" aria-hidden="true">펼치기</span></summary>`
      + `<div class="wrong-body">`
      + `<p class="wrong-cat">${escapeHtml(w.category)}</p>`
      + `<p class="wrong-answer">내 선택: <span class="wrong-mine">${escapeHtml(w.chosen)}</span> · 정답: <strong>${escapeHtml(w.answer)}</strong></p>`
      + `<p class="wrong-exp">${escapeHtml(w.explanation)}</p>`
      + `<p class="wrong-source">[출처: ${escapeHtml(w.source)}]</p>`
      + (guideHref(w.slug)
        ? `<a class="wrong-guide" href="${guideHref(w.slug)}">📖 ‘${escapeHtml(categoryLabel(w.slug))}’ 주제 해설 더 읽기 →</a>`
        : '')
      + '</div></details>';
  }).join('');

  const retryIds = wrongAnswers.map(w => w.id).join(',');
  const reviewBtn = `<button class="wrong-retry wrong-retry-btn" id="wrongRetryBtn" type="button" data-ids="${escapeHtml(retryIds)}">🔁 틀린 ${wrongAnswers.length}문항만 다시 풀기</button>`;

  const bankLeft = Array.isArray(progress.wrongBank) ? progress.wrongBank.length : 0;
  const bankNote = bankLeft
    ? `<p class="wrong-bank-note">🧺 누적 오답 노트에 ${bankLeft}문항이 남아 있습니다. 맞히면 하나씩 지워집니다.</p>`
    : '';
  box.innerHTML = `<div class="wrong-head"><strong>🗒️ 오답 노트</strong><span class="wrong-sub">틀린 ${wrongAnswers.length}문항의 해설을 펼쳐 보세요</span></div>`
    + items + reviewBtn + bankNote;

  const reviewEl = document.getElementById('wrongRetryBtn');
  if (reviewEl) {
    reviewEl.addEventListener('click', () => startRetryRound((reviewEl.dataset.ids || '').split(',')));
  }
}

function renderResultStats() {
  const box = document.getElementById('resultStats');
  const pool = currentPool();
  const solved = solvedCountInPool();
  const remaining = pool.length - solved;
  const accuracy = progress.totalAnswered > 0
    ? Math.round((progress.totalCorrect / progress.totalAnswered) * 100)
    : 0;

  if (box) {
    const cycleLabel = retryMode ? '🔁 오답 복습' : dailyMode ? '📅 오늘의 챌린지' : `🎯 ${activeCategory ? '이 주제' : '이번 순환'}`;
    const cycleValue = retryMode ? `${score} / ${round.length}문항`
      : dailyMode ? `${score} / ${round.length}점` : `${solved} / ${pool.length}문항`;
    box.innerHTML = `
      <div class="result-stat"><span class="k">🔥 연속 도전</span><span class="v">${progress.streakDays}일</span></div>
      <div class="result-stat"><span class="k">📚 누적 풀이</span><span class="v">${progress.totalAnswered}문제 · ${accuracy}%</span></div>
      <div class="result-stat"><span class="k">🏆 최고 점수</span><span class="v">${progress.bestScore} / ${progress.bestRound}</span></div>
      <div class="result-stat"><span class="k">🔥 최대 연속 정답</span><span class="v">${maxCombo}연속${progress.bestCombo > maxCombo ? ` (최고 ${progress.bestCombo})` : ''}</span></div>
      <div class="result-stat"><span class="k">🏅 만점 배지</span><span class="v">${progress.perfectRounds || 0}개</span></div>
      <div class="result-stat"><span class="k">⏱️ 이번 세트</span><span class="v">${speedSummary ? `${formatSeconds(speedSummary.sec)}${speedSummary.speed ? ' · ⚡ 스피드' : ''}` : '-'}</span></div>
      <div class="result-stat"><span class="k">${cycleLabel}</span><span class="v">${cycleValue}</span></div>
    `;
  }

  const nextSetBtn = document.getElementById('nextSetBtn');
  const freeLink = document.getElementById('dailyFreeLink');
  if (freeLink) freeLink.style.display = dailyMode ? 'block' : 'none';
  if (nextSetBtn) {
    nextSetBtn.style.display = (dailyMode && !retryMode) ? 'none' : 'block';
    if (retryMode) {
      nextSetBtn.textContent = activeCategory
        ? `⚡ ‘${categoryLabel(activeCategory)}’ 다른 5문항 도전`
        : '⚡ 다음 5문항 도전';
    } else if (remaining === 0) {
      nextSetBtn.textContent = activeCategory
        ? `✨ ‘${categoryLabel(activeCategory)}’ 새 순환 시작하기`
        : `✨ 새 순환 시작하기 (${CYCLE_SIZE}문항)`;
    } else {
      nextSetBtn.textContent = `⚡ 다음 미풀이 ${Math.min(ROUND_SIZE, remaining)}문항 도전 (남은 ${remaining}문항)`;
    }
  }

  const banner = document.getElementById('completionBanner');
  if (banner) {
    if (dailyMode) {
      banner.hidden = true;
      banner.textContent = '';
    } else if (remaining === 0) {
      banner.hidden = false;
      banner.textContent = activeCategory
        ? `🎉 ‘${categoryLabel(activeCategory)}’ 문항을 모두 풀었습니다. 다음 세트에서 새 순환이 시작됩니다.`
        : `🎉 모든 ${CYCLE_SIZE}문항 완주! 다음 세트에서 새 순환이 시작됩니다.`;
    } else {
      banner.hidden = true;
      banner.textContent = '';
    }
  }
}

export function restartQuiz() {
  resetTimer();
  currentIdx = 0;
  score = 0;
  answered = false;
  combo = 0;
  maxCombo = 0;
  /* 2026-12-11 2차: 같은 세트를 다시 풀 때도 오답·진행 기록을 새로 시작한다.
     예전에는 roundLog가 남아 첫 문항에서 시간이 멈추고 스피드가 잘못 붙었다. */
  wrongAnswers = [];
  roundLog = [];
  speedSummary = null;
  const resultCard = document.getElementById('resultCard');
  const quizCard = document.getElementById('quizCard');
  if (resultCard) resultCard.classList.remove('show');
  if (quizCard) {
    quizCard.style.display = 'block';
    try {
      quizCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) { /* 구버전 브라우저는 무시 */ }
  }
  renderQuestion();
  focusQuestionHeading();
  renderStats();
}

export function nextRoundSet() {
  startRound();
  restartQuiz();
  renderFilterNotice();
  if (roundCycleReset) {
    showToast(cycleResetMessage());
  } else {
    showToast(`아직 풀지 않은 ${round.length}문항으로 새 세트를 시작합니다!`);
  }
}

/* -------------------------------------------------------------------- 공유 */

const RESULT_IMAGE_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif';
const PERFECT_BADGE_SRC = './assets/badge-perfect-glass-128.png';
let perfectBadgeImagePromise = null;

/* 만점 배지 이미지를 결과 이미지 캔버스에도 한 번만 불러 쓴다. 실패해도 이미지는 그대로 만든다. */
function loadPerfectBadgeImage() {
  if (perfectBadgeImagePromise) return perfectBadgeImagePromise;
  perfectBadgeImagePromise = new Promise((resolve) => {
    if (typeof Image !== 'function') { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = PERFECT_BADGE_SRC;
  });
  return perfectBadgeImagePromise;
}

function shareUrl() {
  return activeCategory ? `${SHARE_BASE_URL}?cat=${activeCategory}` : SHARE_BASE_URL;
}

/* 2026-12-13 새벽 2차: 공유 문구에 이번 세트 한 줄 평 — 점수만 있던 자리에 표정을 더한다. */
function scoreQuip() {
  const full = round.length || 0;
  if (!full || retryMode) return '';
  const missed = full - score;
  const lines = {
    perfect: '🎯 한 문제도 안 틀렸습니다 — 오늘 상식 온도 100℃',
    one: '😤 한 문제만 아쉽습니다 — 다음 판은 만점 가자',
    middle: `🙂 ${score}문제면 상위권 — 남은 ${missed}문제는 오늘의 숙제`, 
    low: '🌱 오늘은 워밍업 — 틀린 해설 한 줄만 읽고 내일 다시'
  };
  if (missed === 0) return lines.perfect;
  if (missed === 1) return lines.one;
  const rate = score / full;
  return rate >= 0.4 ? lines.middle : lines.low;
}

function resultComment() {
  const desc = document.getElementById('rankDesc');
  const title = document.getElementById('rankTitle');
  const text = (desc && desc.textContent.trim()) || (title && title.textContent.trim());
  return text || '오늘의 상식 한 판을 마쳤습니다.';
}

function sharePayload() {
  const rankTitleElem = document.getElementById('rankTitle');
  const rank = retryMode
    ? `오답 복습 ${score}/${round.length}`
    : (rankTitleElem ? rankTitleElem.textContent : '상식 퀴즈 도전자');
  const dailyShare = dailyMode && !retryMode;
  const url = dailyShare ? `${SHARE_BASE_URL}?daily=1&ch=${score}&t=${round.length}&d=${dailyDate}` : shareUrl();
  /* 오늘의 챌린지는 최근 7일 참여 일수를 연속 줄에 이어 붙여 습관을 보여 준다 (점수·날짜 외 개인정보 없음).
     따로 한 줄을 늘이지 않으려고 기존 연속 줄 뒤에 붙인다. */
  const weekDays = dailyShare ? recentDailyRows(7).days : 0;
  const weekTail = weekDays >= 2 ? ` · 📅 최근 7일 중 ${weekDays}일 참여` : '';
  /* 오늘의 챌린지 공유는 결과 상자와 같은 '오늘의 챌린지 연속 참여' 일수를 쓴다 (자유 모드는 전체 도전 연속). */
  const streakDays = dailyShare ? dailyParticipationStreak() : progress.streakDays;
  const streakLine = streakDays > 1
    ? `\n🔥 연속 ${streakDays}일째 도전 중!${weekTail}`
    : (weekTail ? `\n📅 최근 7일 중 ${weekDays}일 참여` : '');
  const brainLine = retryMode ? '' : brainShareLine();
  const perfectLine = (!retryMode && round.length > 0 && score === round.length) ? ' · 🏅 만점 배지' : '';
  const speedShareLine = (speedSummary && speedSummary.speed) ? ` · ⚡ ${speedSummary.sec}초 스피드` : '';
  const masteryShare = retryMode ? '' : masteryShareLine();
  const meLine = `나의 등급: ${rank}${brainLine ? ` · ${brainLine}` : ''}${perfectLine}${speedShareLine}${masteryShare ? ` · ${masteryShare}` : ''}${streakLine}`;
  const quipLine = scoreQuip();
  const quipBlock = quipLine ? `${quipLine}\n` : '';
  const head = dailyShare
    ? `[notopened 상식 퀴즈] ${kstDateLabel(dailyDate)} 오늘의 챌린지 — ${round.length}문제 중 ${score}문제를 맞췄습니다!`
    : `[notopened 상식 퀴즈] ${round.length}문제 중 ${score}문제를 맞췄습니다!`;
  const tag = dailyShare ? '#notopened #상식퀴즈 #오늘의챌린지' : '#notopened #상식퀴즈';
  return {
    title: dailyShare ? `${kstDateLabel(dailyDate)} 오늘의 상식 챌린지` : 'notopened 1일 1상식 두뇌 퀴즈',
    url,
    comment: resultComment(),
    dateLabel: dailyShare ? `${kstDateLabel(dailyDate)} 오늘의 챌린지` : '',
    brainLabel: brainLine,
    nativeShareText: `${head}\n${meLine}\n${quipBlock}${dailyShare ? '같은 5문항, 너는 몇 점일까? 👉' : '지금 바로 도전해보세요!'} ${tag}`,
    clipboardShareText: `${head}\n${meLine}\n${quipBlock}${dailyShare ? '같은 5문항, 너는 몇 점일까? 👉' : '도전하기 👉'} ${url}\n${tag}`
  };
}

/* 오늘의 챌린지 초대: 아직 풀지 않은 사람도 친구에게 같은 5문항을 먼저 보낼 수 있다. */function dailyInvitePayload() {
  const url = `${SHARE_BASE_URL}?daily=1`;
  return {
    title: `${kstDateLabel(dailyDate)} 오늘의 상식 챌린지`,
    url,
    nativeShareText: `[notopened 상식 퀴즈] 오늘의 5문항 같이 풀자!\n같은 날에는 누구에게나 같은 5문항이 나옵니다.\n15초면 끝나요 👉 #notopened #상식퀴즈 #오늘의챌린지`,
    clipboardShareText: `[notopened 상식 퀴즈] 오늘의 5문항 같이 풀자!\n같은 날에는 누구에게나 같은 5문항이 나옵니다.\n15초면 끝나요 👉 ${url}\n#notopened #상식퀴즈 #오늘의챌린지`
  };
}

/* 결과 화면 도전장 상자: 링크에 무엇이 담기는지 먼저 보여 주고 한 번에 보낸다. */
function challengeBoxPayload() {
  const payload = sharePayload();
  const dailyShare = dailyMode && !retryMode;
  const shown = payload.url.replace(/^https?:\/\//, '');
  const desc = dailyShare
    ? `친구는 ${kstDateLabel(dailyDate)} 오늘의 5문항을 같은 문제로 받고, 내 ${score}/${round.length}점과 나란히 비교합니다.`
    : activeCategory
      ? `친구는 ‘${categoryLabel(activeCategory)}’ 주제의 새 5문항으로 도전합니다. 내 점수는 링크에 담기지 않습니다.`
      : '친구는 자유 모드 5문항으로 도전합니다. 내 점수는 링크에 담기지 않습니다.';
  return { payload, shown, desc };
}

function renderChallengeBox() {
  const box = document.getElementById('challengeShareBox');
  if (!box) return;
  const { payload, shown, desc } = challengeBoxPayload();
  const urlEl = document.getElementById('challengeBoxUrl');
  const descEl = document.getElementById('challengeBoxDesc');
  const titleEl = document.getElementById('challengeBoxTitle');
  if (urlEl) urlEl.textContent = shown;
  if (descEl) descEl.textContent = desc;
  if (titleEl) {
    titleEl.textContent = (dailyMode && !retryMode) ? '💌 같은 5문항으로 친구에게 도전장' : '💌 친구에게 도전장 보내기';
  }
  box.dataset.url = payload.url;
  box.dataset.text = payload.nativeShareText;
  box.dataset.clipboard = payload.clipboardShareText;
}

async function copyChallengeText() {
  const box = document.getElementById('challengeShareBox');
  if (!box) return;
  const text = box.dataset.clipboard || '';
  if (!text) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('도전장 문구를 복사했어요. 카톡에 붙여넣기 해주세요');
      return;
    } catch (e) { /* 아래 fallback */ }
  }
  fallbackCopyText(text);
}

async function nativeShareChallenge() {
  const box = document.getElementById('challengeShareBox');
  if (!box) return;
  const url = box.dataset.url || '';
  const text = box.dataset.text || '';
  if (navigator.share) {
    try {
      await navigator.share({ title: 'notopened 상식 퀴즈 도전장', text, url });
      showToast('도전장을 보냈습니다!');
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  await copyChallengeText();
}

async function shareDailyInvite() {  const payload = dailyInvitePayload();
  if (navigator.share) {
    try {
      await navigator.share({ title: payload.title, text: payload.nativeShareText, url: payload.url });
      showToast('친구에게 초대 링크를 보냈습니다!');
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(payload.clipboardShareText).then(() => {
      showToast('초대 문구를 복사했어요. 카톡에 붙여넣기 해주세요');
    }).catch(() => {
      fallbackCopyText(payload.clipboardShareText);
    });
  } else {
    fallbackCopyText(payload.clipboardShareText);
  }
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawResultImage(ctx, scoreValue, total, comment, dateLabel, brainLabel, badgeImg, speedLabel, masteryLabel, masteryCelebrate) {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 1080, 1350);

  const glow = ctx.createRadialGradient(540, 80, 20, 540, 180, 640);
  glow.addColorStop(0, 'rgba(250, 204, 21, 0.18)');
  glow.addColorStop(1, 'rgba(250, 204, 21, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1080, 1350);

  roundRectPath(ctx, 72, 150, 936, 1050, 48);
  ctx.fillStyle = '#1e293b';
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.stroke();

  const logo = 84;
  ctx.font = `700 52px ${RESULT_IMAGE_FONT}`;
  const name = 'notopened';
  const nameWidth = ctx.measureText(name).width;
  const brandX = (1080 - (logo + 18 + nameWidth)) / 2;
  const brandY = 250;
  roundRectPath(ctx, brandX, brandY, logo, logo, 20);
  ctx.fillStyle = '#facc15';
  ctx.fill();
  const scale = logo / 32;
  ctx.beginPath();
  ctx.moveTo(brandX + 13 * scale, brandY + 9 * scale);
  ctx.lineTo(brandX + 13 * scale, brandY + 23 * scale);
  ctx.lineTo(brandX + 24 * scale, brandY + 16 * scale);
  ctx.closePath();
  ctx.fillStyle = '#0b1220';
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, brandX + logo + 18, brandY + logo / 2);

  ctx.textAlign = 'center';
  ctx.font = `800 52px ${RESULT_IMAGE_FONT}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('1일 1상식 두뇌 퀴즈', 540, 470);

  if (badgeImg) {
    const bw = 150;
    const bh = 150;
    const bx = 1008 - 28 - bw;
    const by = 150 + 28;
    try {
      ctx.drawImage(badgeImg, bx, by, bw, bh);
      ctx.font = `800 26px ${RESULT_IMAGE_FONT}`;
      ctx.fillStyle = '#facc15';
      ctx.fillText('PERFECT', bx + bw / 2, by + bh + 26);
    } catch (e) { /* 배지를 그리지 못해도 결과 이미지는 유지 */ }
  }

  if (dateLabel) {
    ctx.font = `700 34px ${RESULT_IMAGE_FONT}`;
    ctx.fillStyle = '#facc15';
    ctx.fillText(dateLabel, 540, 380);
  }

  ctx.font = `700 28px ${RESULT_IMAGE_FONT}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('맞춘 문제', 540, 580);

  ctx.font = `800 168px ${RESULT_IMAGE_FONT}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(`${scoreValue}/${total}`, 540, 720);

  let commentSize = 36;
  const maxCommentWidth = 820;
  while (commentSize > 26) {
    ctx.font = `600 ${commentSize}px ${RESULT_IMAGE_FONT}`;
    if (ctx.measureText(comment).width <= maxCommentWidth) break;
    commentSize -= 2;
  }
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(comment, 540, 900);

  /* 정복 현황 한 줄이 들어오면 위 두 줄을 조금 올려 알약 모양 한 줄을 카드 안에 넣는다. */
  const baseY = masteryLabel ? 992 : 1004;
  const stepY = masteryLabel ? 52 : 52;
  if (brainLabel) {
    ctx.font = `700 34px ${RESULT_IMAGE_FONT}`;
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(brainLabel, 540, baseY);
  }

  /* 결과 화면·공유 텍스트와 같은 배지 — 실제 30,000ms 이내일 때만 그린다. */
  if (speedLabel) {
    ctx.font = `800 32px ${RESULT_IMAGE_FONT}`;
    ctx.fillStyle = '#facc15';
    ctx.fillText(speedLabel, 540, brainLabel ? baseY + stepY : baseY);
  }

  /* 정복 N/8 주제 (또는 정복 축하) — 알약 테두리로 결과 카드와 구분한다. */
  if (masteryLabel) {
    const pillH = 46;
    const pillTop = 1070;
    let size = 30;
    ctx.font = `700 ${size}px ${RESULT_IMAGE_FONT}`;
    while (size > 21 && ctx.measureText(masteryLabel).width > 760) {
      size -= 2;
      ctx.font = `700 ${size}px ${RESULT_IMAGE_FONT}`;
    }
    const pillW = Math.min(820, ctx.measureText(masteryLabel).width + 60);
    roundRectPath(ctx, 540 - pillW / 2, pillTop, pillW, pillH, pillH / 2);
    ctx.fillStyle = masteryCelebrate ? 'rgba(250, 204, 21, 0.16)' : 'rgba(56, 189, 248, 0.14)';
    ctx.fill();
    ctx.strokeStyle = masteryCelebrate ? '#facc15' : '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = masteryCelebrate ? '#fde68a' : '#bae6fd';
    ctx.fillText(masteryLabel, 540, pillTop + pillH / 2 + 1);
  }

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(180, 1140);
  ctx.lineTo(900, 1140);
  ctx.stroke();

  ctx.font = `600 32px ${RESULT_IMAGE_FONT}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('notopened.com/quiz', 540, 1248);
}

export async function createResultImageFile(scoreValue, total, comment, dateLabel, brainLabel, perfect, speedLabel, masteryLabel, masteryCelebrate) {
  if (typeof document === 'undefined') return null;
  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch (e) { /* 폰트 대기 실패는 무시 */ }
  }
  const badgeImg = perfect && total > 0 && scoreValue === total ? await loadPerfectBadgeImage() : null;
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.toBlob !== 'function') return null;
  drawResultImage(ctx, scoreValue, total, comment || '오늘의 상식 한 판을 마쳤습니다.', dateLabel || '', brainLabel || '', badgeImg, speedLabel || '', masteryLabel || '', !!masteryCelebrate);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob || typeof File !== 'function') return null;
  return new File([blob], 'notopened-quiz-result.png', { type: 'image/png' });
}

function canShareResultFile(file) {
  if (!file || typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch (e) {
    return false;
  }
}

const LINK_COPIED_TOAST = '링크가 복사됐어요. 카톡에 붙여넣기 해주세요';

function shareTextWithUrl(payload) {
  return `${payload.nativeShareText}\n${payload.url}`;
}

async function copyShareTextAndUrl(payload) {
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return;
    await navigator.clipboard.writeText(shareTextWithUrl(payload));
  } catch (e) { /* 클립보드 거부는 조용히 무시 */ }
}

async function shareResultText(payload) {
  if (navigator.share) {
    try {
      await navigator.share({
        title: payload.title,
        text: payload.nativeShareText,
        url: payload.url
      });
      showToast('공유되었습니다!');
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(payload.clipboardShareText).then(() => {
      showToast('결과가 클립보드에 복사되었습니다!');
    }).catch(() => {
      fallbackCopyText(payload.clipboardShareText);
    });
  } else {
    fallbackCopyText(payload.clipboardShareText);
  }
}

export async function shareResultLink() {
  await shareResultText(sharePayload());
}

export async function shareResult() {
  const payload = sharePayload();
  const total = round.length || 5;
  const perfect = !retryMode && score === total;
  const file = await createResultImageFile(score, total, payload.comment, payload.dateLabel, payload.brainLabel, perfect, speedBadgeLabel(), masteryImageLabel(), masteryIsCelebrating());
  if (canShareResultFile(file)) {
    await copyShareTextAndUrl(payload);
    try {
      await navigator.share({
        files: [file],
        title: payload.title,
        text: payload.nativeShareText,
        url: payload.url
      });
      showToast(LINK_COPIED_TOAST);
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        showToast(LINK_COPIED_TOAST);
        return;
      }
    }
  }
  await shareResultText(payload);
}

export async function saveResultImage() {
  const total = round.length || 5;
  const perfect = !retryMode && score === total;
  const file = await createResultImageFile(score, total, resultComment(), (dailyMode && !retryMode) ? `${kstDateLabel(dailyDate)} 오늘의 챌린지` : '', retryMode ? '' : brainShareLine(), perfect, speedBadgeLabel(), masteryImageLabel(), masteryIsCelebrating());
  if (!file) {
    showToast('결과 이미지를 만들지 못했습니다.');
    return;
  }
  const objectUrl = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  showToast('결과 이미지를 저장했습니다.');
}

function fallbackCopyText(text) {
  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.style.position = 'fixed';
  textArea.style.top = '0';
  textArea.style.left = '0';
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  try {
    const successful = document.execCommand('copy');
    if (successful) {
      showToast('결과가 클립보드에 복사되었습니다!');
    } else {
      showToast('클립보드 복사에 실패했습니다. 주소창 URL을 직접 공유해주세요.');
    }
  } catch (err) {
    showToast('클립보드 복사 권한이 필요합니다.');
  }
  document.body.removeChild(textArea);
}

export function showToast(msg) {
  const toast = document.getElementById('toast');
  if (toast) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
  }
}

/* ------------------------------------------------------------------ 이벤트 */

/* 키보드: 1~4 선택지, Enter/스페이스 다음 (데스크톱 사용자) */
function setupKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const quizCard = document.getElementById('quizCard');
    if (!quizCard || quizCard.style.display === 'none') return;

    if (!answered && /^[1-9]$/.test(e.key)) {
      const btn = document.querySelectorAll('.option-btn')[Number(e.key) - 1];
      if (btn) {
        e.preventDefault();
        btn.click();
      }
      return;
    }
    if (answered && (e.key === 'Enter' || e.key === ' ')) {
      const btn = document.getElementById('nextBtn');
      if (btn && btn.classList.contains('show')) {
        e.preventDefault();
        btn.click();
      }
    }
  });
}

function setupEventListeners() {
  // 탭을 벗어난 시간은 세트 소요 시간에서 뺐다가 돌아오면 다시 센다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') pauseTimer();
    else resumeTimer();
  });

  const nextBtn = document.getElementById('nextBtn');
  if (nextBtn) nextBtn.addEventListener('click', nextQuestion);

  setupKeyboardShortcuts();

  const restartBtn = document.getElementById('restartBtn');
  if (restartBtn) restartBtn.addEventListener('click', restartQuiz);

  const nextSetBtn = document.getElementById('nextSetBtn');
  if (nextSetBtn) nextSetBtn.addEventListener('click', nextRoundSet);

  const shareBtn = document.getElementById('shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', shareResult);

  const shareLinkBtn = document.getElementById('shareLinkBtn');
  if (shareLinkBtn) shareLinkBtn.addEventListener('click', shareResultLink);

  const saveResultBtn = document.getElementById('saveResultBtn');
  if (saveResultBtn) saveResultBtn.addEventListener('click', saveResultImage);

  const inviteBtn = document.getElementById('dailyInvite');
  if (inviteBtn) inviteBtn.addEventListener('click', shareDailyInvite);

  const copyChallengeBtn = document.getElementById('copyChallengeBtn');
  if (copyChallengeBtn) copyChallengeBtn.addEventListener('click', copyChallengeText);

  const nativeChallengeBtn = document.getElementById('nativeChallengeBtn');
  if (nativeChallengeBtn) nativeChallengeBtn.addEventListener('click', nativeShareChallenge);

  setupMasteryCopy();
}

if (typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
  window.nextQuestion = nextQuestion;
  window.restartQuiz = restartQuiz;
  window.nextRoundSet = nextRoundSet;
  window.shareResult = shareResult;
  window.shareResultLink = shareResultLink;
  window.saveResultImage = saveResultImage;
  window.createResultImageFile = createResultImageFile;
  window.showToast = showToast;
  window.startRetryRound = startRetryRound;
  window.shareDailyInvite = shareDailyInvite;
  // 사진 퀴즈 페이지에서 /quiz/#weakMap 으로 넘어올 때 약점 지도가 바로 보이게 한다.
  window.addEventListener('hashchange', () => {
    if (location.hash === '#weakMap' || location.hash === '#places') {
      renderWeakMap();
      const box = document.getElementById('weakMap');
      if (box && !box.hidden && box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}
