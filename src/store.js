import { randomUUID } from 'node:crypto';
import { collectSessionSeedContent } from './classroom/packages.js';
import {
  createMemoryLessonProgressMethods,
  createPgLessonProgressMethods
} from './lessonProgressStore.js';
import {
  createMemoryPreSoloExamMethods,
  createPgPreSoloExamMethods
} from './preSoloExamStore.js';
import {
  loadCardDetails,
  loadCardFigures,
  loadSeedFile,
  normalizeCardDetails,
  normalizeCardFigure
} from './seed.js';
import { loadLessonQuizContent } from './lessonQuizzes.js';

const ACTIVITY_TZ = 'America/Chicago';

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
}

/** Calendar date YYYY-MM-DD in America/Chicago. */
export function activityDateKey(when = new Date(), timeZone = ACTIVITY_TZ) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(when instanceof Date ? when : new Date(when));
}

/** Tracks that feed the club weekly quiz. */
export const WEEKLY_QUIZ_TRACKS = Object.freeze([
  'commercial',
  'cfi_g',
  'foi',
  'aircraft_233'
]);

/** Default number of questions locked in for each daily quiz. */
export const WEEKLY_QUIZ_SIZE = 20;

export const WEEKLY_QUIZ_SIZE_KEY = 'weekly_quiz_size';

/** Clamp admin-configured daily quiz length (1–100). */
export function normalizeWeeklyQuizSize(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return WEEKLY_QUIZ_SIZE;
  return Math.max(1, Math.min(100, Math.floor(n)));
}

/**
 * Monday (YYYY-MM-DD) of the America/Chicago week containing `when`.
 * Weeks run Monday–Sunday.
 */
export function weekStartMonday(when = new Date(), timeZone = ACTIVITY_TZ) {
  const today = activityDateKey(when, timeZone);
  const [y, m, d] = today.split('-').map(Number);
  // Noon UTC on the CT calendar date; weekday in CT.
  const anchor = new Date(Date.UTC(y, m - 1, d, 17, 0, 0));
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short'
  }).format(anchor);
  const offset = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[weekday] ?? 0;
  const monday = new Date(Date.UTC(y, m - 1, d - offset, 17, 0, 0));
  return activityDateKey(monday, timeZone);
}

/** Seven CT calendar dates Mon→Sun for a week_start Monday. */
export function weekDateKeys(weekStart) {
  const start = String(weekStart || weekStartMonday());
  const [y, m, d] = start.split('-').map(Number);
  const out = [];
  for (let i = 0; i < 7; i += 1) {
    const anchor = new Date(Date.UTC(y, m - 1, d + i, 17, 0, 0));
    out.push(activityDateKey(anchor));
  }
  return out;
}

/** Monday of the week before `weekStart` (also a Monday YYYY-MM-DD). */
export function previousWeekStartMonday(weekStart) {
  const start = String(weekStart || weekStartMonday());
  const [y, m, d] = start.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 7, 17, 0, 0));
  return activityDateKey(prev);
}

const QUIZ_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Normalize a YYYY-MM-DD quiz day, or null if invalid. */
export function normalizeQuizDate(raw) {
  const day = String(raw || '').trim();
  if (!QUIZ_DATE_RE.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  const anchor = new Date(Date.UTC(y, m - 1, d, 17, 0, 0));
  if (
    anchor.getUTCFullYear() !== y ||
    anchor.getUTCMonth() !== m - 1 ||
    anchor.getUTCDate() !== d
  ) {
    return null;
  }
  return day;
}

/**
 * Resolve a requested quiz day for the current Mon–Sun America/Chicago week.
 * Future days and days outside this week are rejected.
 */
export function resolvePlayableQuizDate(raw, when = new Date(), timeZone = ACTIVITY_TZ) {
  const today = activityDateKey(when, timeZone);
  const week = weekStartMonday(when, timeZone);
  const dates = weekDateKeys(week);
  const requested = raw == null || String(raw).trim() === '' ? today : normalizeQuizDate(raw);
  if (!requested) {
    throw new Error('invalid quiz date');
  }
  if (!dates.includes(requested)) {
    throw new Error('quiz date is outside the current week');
  }
  if (requested > today) {
    throw new Error('quiz not available until that day');
  }
  return requested;
}

/** Build Mon–Sun day picker rows for the weekly quiz UI. */
export function buildWeeklyQuizDayPicker({
  weekStart,
  selectedDate,
  today = activityDateKey(),
  progressByDate = new Map()
} = {}) {
  const week = String(weekStart || weekStartMonday());
  const selected = normalizeQuizDate(selectedDate) || today;
  return weekDateKeys(week).map((date) => {
    const progress = progressByDate.get(date) || {};
    const available = date <= today;
    return {
      date,
      available,
      locked: !available,
      is_today: date === today,
      selected: date === selected,
      question_count: Number(progress.question_count) || 0,
      answered_count: Number(progress.answered_count) || 0
    };
  });
}

const PODIUM_MEDALS = Object.freeze([
  { place: 1, medal: 'gold', label: '1st Place' },
  { place: 2, medal: 'silver', label: '2nd Place' },
  { place: 3, medal: 'bronze', label: '3rd Place' }
]);

/**
 * Rank quiz XP totals into gold/silver/bronze podium entries.
 * @param {Array<{ user_key: string, week_total: number }>} rows
 */
export function rankWeeklyQuizPodium(rows, { profilesByKey = new Map(), viewerKey = null, limit = 3 } = {}) {
  const sorted = (rows || [])
    .map((r) => ({
      user_key: String(r.user_key || ''),
      week_total: Math.max(0, Number(r.week_total) || 0)
    }))
    .filter((r) => r.user_key && r.week_total > 0)
    .sort((a, b) => {
      if (b.week_total !== a.week_total) return b.week_total - a.week_total;
      const an = displayNameFromProfile(profilesByKey.get(a.user_key) || { userKey: a.user_key });
      const bn = displayNameFromProfile(profilesByKey.get(b.user_key) || { userKey: b.user_key });
      return an.localeCompare(bn);
    })
    .slice(0, Math.max(0, Math.min(3, Number(limit) || 3)));

  return sorted.map((row, i) => {
    const medal = PODIUM_MEDALS[i];
    const profile = profilesByKey.get(row.user_key) || { userKey: row.user_key };
    const isYou = Boolean(viewerKey) && row.user_key === viewerKey;
    return {
      place: medal.place,
      medal: medal.medal,
      label: medal.label,
      user_key: row.user_key,
      display_name: isYou ? 'You' : displayNameFromProfile(profile),
      picture: profile.picture || null,
      is_you: isYou,
      week_total: row.week_total
    };
  });
}

function shuffleInPlace(arr, random = Math.random) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Daily quiz cards must be multiple choice: at least two non-empty choice strings.
 * Open-ended / free-text cards (null, empty, or single choice) are excluded.
 */
export function isMultipleChoiceCard(card) {
  if (!card) return false;
  const choices = Array.isArray(card.choices)
    ? card.choices.map((c) => String(c ?? '').trim()).filter(Boolean)
    : [];
  return choices.length >= 2;
}

/**
 * Pick quiz card ids spread across topics in WEEKLY_QUIZ_TRACKS.
 * Round-robin through shuffled topics so one category cannot dominate.
 * Only multiple-choice cards are eligible; if fewer MC cards exist than
 * `count`, returns every available MC id (short deck) rather than padding
 * with open-ended items.
 */
export function pickWeeklyQuizCardIds(
  cards,
  { count = WEEKLY_QUIZ_SIZE, tracks = WEEKLY_QUIZ_TRACKS, random = Math.random } = {}
) {
  const trackSet = new Set(tracks);
  const pool = (cards || []).filter(
    (c) => c?.id && trackSet.has(c.track_id) && !c.hidden && isMultipleChoiceCard(c)
  );
  if (!pool.length) return [];
  const byTopic = new Map();
  for (const card of pool) {
    const tid = card.topic_id || '_none';
    const list = byTopic.get(tid) || [];
    list.push(card);
    byTopic.set(tid, list);
  }
  for (const [tid, list] of byTopic) {
    byTopic.set(tid, shuffleInPlace(list.slice(), random));
  }
  const topicIds = shuffleInPlace([...byTopic.keys()], random);
  const target = Math.max(1, Math.min(Number(count) || WEEKLY_QUIZ_SIZE, pool.length));
  const picked = [];
  const used = new Set();
  let guard = 0;
  while (picked.length < target && guard < target * Math.max(topicIds.length, 1) + 20) {
    guard += 1;
    let added = false;
    for (const tid of topicIds) {
      if (picked.length >= target) break;
      const list = byTopic.get(tid) || [];
      while (list.length) {
        const card = list.shift();
        if (used.has(card.id)) continue;
        used.add(card.id);
        picked.push(card.id);
        added = true;
        break;
      }
    }
    if (!added) break;
  }
  return picked;
}

function buildWeeklyQuizLeagueSummary({
  userKey,
  weekStart,
  profilesByKey,
  countsByUserDate
}) {
  const dates = weekDateKeys(weekStart);
  const todayKey = activityDateKey();
  const seriesFor = (uk) => dates.map((date) => Number(countsByUserDate.get(`${uk}::${date}`) || 0));
  const allKeys = new Set([userKey, ...[...countsByUserDate.keys()].map((k) => k.split('::')[0])]);
  const people = [...allKeys].map((uk) => {
    const series = seriesFor(uk);
    const weekTotal = series.reduce((a, b) => a + b, 0);
    const profile = profilesByKey.get(uk) || { userKey: uk };
    const todayIdx = dates.indexOf(todayKey);
    return {
      user_key: uk,
      display_name: uk === userKey ? 'You' : displayNameFromProfile(profile),
      picture: profile.picture || null,
      is_you: uk === userKey,
      today: todayIdx >= 0 ? series[todayIdx] || 0 : 0,
      week_total: weekTotal,
      series
    };
  });
  people.sort(
    (a, b) =>
      b.week_total - a.week_total ||
      b.today - a.today ||
      a.display_name.localeCompare(b.display_name)
  );
  const you = people.find((p) => p.is_you) || {
    user_key: userKey,
    display_name: 'You',
    picture: null,
    is_you: true,
    today: 0,
    week_total: 0,
    series: dates.map(() => 0)
  };
  const peers = people.filter((p) => !p.is_you && p.week_total > 0).slice(0, 5);
  const chart = [you, ...peers];
  const leaderboard = [...people]
    .filter((p) => p.is_you || p.week_total > 0)
    .sort((a, b) => b.week_total - a.week_total || b.today - a.today)
    .slice(0, 12)
    .map((p, i) => ({ rank: i + 1, ...p }));
  return {
    timezone: ACTIVITY_TZ,
    week_start: dates[0],
    week_end: dates[6],
    days: dates.length,
    dates,
    today: todayKey,
    you,
    chart,
    leaderboard
  };
}

export function normalizeAnswerText(value) {
  return String(value ?? '')
    .trim()
    .replace(/[.?!,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** 2 XP correct, 1 XP answered wrong. */
export function xpForCorrectness(correct) {
  return correct ? 2 : 1;
}

/** Percent correct from cumulative answer counts (null when no answers). */
export function correctPercent(answersCorrect, answersTotal) {
  const total = Number(answersTotal) || 0;
  if (total <= 0) return null;
  const correct = Math.max(0, Number(answersCorrect) || 0);
  return Math.round((100 * correct) / total);
}

/**
 * Course readiness: 100% only when every card has been answered at least once
 * and last-answer accuracy is at least `accuracyTarget` (default 80).
 * Formula: coverage × clamp(accuracy / target) so high accuracy with half
 * the deck seen still reads ~50% ready — not "almost there."
 */
export function computeCourseReadiness({
  cardCount = 0,
  studied = 0,
  cardsCorrect = 0,
  accuracyTarget = 80
} = {}) {
  const cards = Math.max(0, Number(cardCount) || 0);
  const seen = Math.max(0, Math.min(cards, Number(studied) || 0));
  const correct = Math.max(0, Math.min(seen, Number(cardsCorrect) || 0));
  const target = Math.max(1, Number(accuracyTarget) || 80);
  const coveragePct = cards > 0 ? Math.round((100 * seen) / cards) : 0;
  const accuracyPct = seen > 0 ? Math.round((100 * correct) / seen) : null;
  const coverageFactor = cards > 0 ? seen / cards : 0;
  const accuracyFactor =
    accuracyPct == null ? 0 : Math.min(1, accuracyPct / target);
  const raw = Math.round(100 * coverageFactor * accuracyFactor);
  const ready = cards > 0 && seen >= cards && accuracyPct != null && accuracyPct >= target;
  const readinessPct = ready ? 100 : Math.min(99, raw);
  let blocker = null;
  if (!ready) {
    const needCoverage = !(cards > 0 && seen >= cards);
    const needAccuracy = accuracyPct == null || accuracyPct < target;
    if (needCoverage && needAccuracy) blocker = 'both';
    else if (needCoverage) blocker = 'coverage';
    else blocker = 'accuracy';
  }
  return {
    coverage_pct: coveragePct,
    accuracy_pct: accuracyPct,
    accuracy_target: target,
    cards_correct: correct,
    readiness_pct: readinessPct,
    ready,
    blocker,
    remaining: Math.max(0, cards - seen)
  };
}

function progressLooksCorrect(p) {
  if (!p) return false;
  if (typeof p.last_correct === 'boolean') return p.last_correct;
  const g = String(p.last_result || '').toLowerCase();
  return g === 'hard' || g === 'good' || g === 'easy';
}

/** Last selected answer was wrong (or legacy Again with no last_correct flag). */
export function progressLooksMissed(p) {
  if (!p) return false;
  if (typeof p.last_correct === 'boolean') return p.last_correct === false;
  return String(p.last_result || '').toLowerCase() === 'again';
}

/** Weak: missed more often than correct (requires progress row). */
export function progressLooksWeak(p) {
  if (!p) return false;
  return (Number(p.missed_count) || 0) > (Number(p.correct_count) || 0);
}

/** Difficult: missed more than twice. */
export function progressLooksDifficult(p) {
  if (!p) return false;
  return (Number(p.missed_count) || 0) > 2;
}

function topicAccuracyRows(topics, cards, progressByCard) {
  return topics.map((topic) => {
    const topicCards = cards.filter((c) => c.topic_id === topic.id);
    let answersCorrect = 0;
    let answersTotal = 0;
    let studied = 0;
    let lastCorrect = 0;
    for (const card of topicCards) {
      const p = progressByCard.get(card.id);
      if (!p) continue;
      studied += 1;
      if (progressLooksCorrect(p)) lastCorrect += 1;
      const total = Number(p.answers_total) || 0;
      if (total > 0) {
        answersTotal += total;
        answersCorrect += Number(p.answers_correct) || 0;
      } else {
        const g = String(p.last_result || '').toLowerCase();
        if (!g) continue;
        answersTotal += 1;
        if (g === 'hard' || g === 'good' || g === 'easy') answersCorrect += 1;
      }
    }
    return {
      id: topic.id,
      title: topic.title,
      sort_order: topic.sort_order ?? 0,
      card_count: topicCards.length,
      studied,
      // Historical totals kept for hover tooltips.
      answers_correct: answersCorrect,
      answers_total: answersTotal,
      // Displayed % = readiness: last answer per card only.
      correct_pct: correctPercent(lastCorrect, studied)
    };
  });
}

/**
 * Resolve whether the learner got the card right.
 * Prefer explicit correct / choice match; flashcards without a choice treat "again" as wrong.
 */
export function resolveStudyCorrect({ card, choice, correct, grade } = {}) {
  if (typeof correct === 'boolean') return correct;
  if (choice != null && String(choice).trim() !== '') {
    return normalizeAnswerText(choice) === normalizeAnswerText(card?.answer);
  }
  const g = String(grade || '').toLowerCase();
  if (g === 'again') return false;
  if (['hard', 'good', 'easy'].includes(g)) return true;
  return false;
}

export function displayNameFromProfile({ name, email, userKey } = {}) {
  const raw = String(name || '').trim();
  if (raw) {
    const first = raw.split(/\s+/)[0];
    return first.slice(0, 24);
  }
  const local = String(email || '').split('@')[0];
  if (local) return local.slice(0, 24);
  const key = String(userKey || '');
  if (!key || key.startsWith('g:') || key.startsWith('e:')) return 'Learner';
  return key.slice(0, 24);
}

function listRecentDateKeys(days, when = new Date()) {
  const n = Math.max(1, Math.min(30, Number(days) || 7));
  const today = activityDateKey(when);
  const [y, m, d] = today.split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    // Noon UTC on the CT calendar date avoids most DST edge cases when formatting back to CT.
    const anchor = new Date(Date.UTC(y, m - 1, d - i, 17, 0, 0));
    out.push(activityDateKey(anchor));
  }
  return out;
}

function buildLeagueSummary({ userKey, days, profilesByKey, countsByUserDate }) {
  const dates = listRecentDateKeys(days);
  const today = dates[dates.length - 1];
  const seriesFor = (uk) => dates.map((date) => Number(countsByUserDate.get(`${uk}::${date}`) || 0));
  const allKeys = new Set([userKey, ...[...countsByUserDate.keys()].map((k) => k.split('::')[0])]);
  const people = [...allKeys].map((uk) => {
    const series = seriesFor(uk);
    const weekTotal = series.reduce((a, b) => a + b, 0);
    const profile = profilesByKey.get(uk) || { userKey: uk };
    return {
      user_key: uk,
      display_name: uk === userKey ? 'You' : displayNameFromProfile(profile),
      picture: profile.picture || null,
      is_you: uk === userKey,
      today: series[series.length - 1] || 0,
      week_total: weekTotal,
      series
    };
  });
  people.sort((a, b) => b.week_total - a.week_total || b.today - a.today || a.display_name.localeCompare(b.display_name));
  const you = people.find((p) => p.is_you) || {
    user_key: userKey,
    display_name: 'You',
    picture: null,
    is_you: true,
    today: 0,
    week_total: 0,
    series: dates.map(() => 0)
  };
  const peers = people.filter((p) => !p.is_you && p.week_total > 0).slice(0, 5);
  const chart = [you, ...peers];
  const leaderboard = [...people]
    .filter((p) => p.is_you || p.today > 0 || p.week_total > 0)
    .sort((a, b) => b.today - a.today || b.week_total - a.week_total)
    .slice(0, 12)
    .map((p, i) => ({ rank: i + 1, ...p }));
  return {
    timezone: ACTIVITY_TZ,
    days: dates.length,
    dates,
    today,
    you,
    chart,
    leaderboard
  };
}

/** Normalize a card edit payload (question / answer / choices / details / source). */
export function normalizeCardPatch(body = {}) {
  const patch = {};
  if (body.question !== undefined) {
    const question = String(body.question ?? '').trim();
    if (!question) throw new Error('question is required');
    patch.question = question;
  }
  if (body.answer !== undefined) {
    const answer = String(body.answer ?? '').trim();
    if (!answer) throw new Error('answer is required');
    patch.answer = answer;
  }
  if (body.source !== undefined) {
    patch.source = String(body.source ?? '').trim();
  }
  if (body.track_id !== undefined || body.track !== undefined) {
    const trackId = String(body.track_id ?? body.track ?? '').trim();
    if (!trackId) throw new Error('track_id is required when provided');
    patch.track_id = trackId;
  }
  if (body.topic_id !== undefined) {
    const topicId = String(body.topic_id ?? '').trim();
    if (!topicId) throw new Error('topic_id is required when provided');
    patch.topic_id = topicId;
  }
  if (body.choices !== undefined) {
    if (body.choices == null || body.choices === '') {
      patch.choices = null;
    } else if (!Array.isArray(body.choices)) {
      throw new Error('choices must be an array of strings');
    } else {
      const choices = body.choices.map((c) => String(c ?? '').trim()).filter(Boolean);
      patch.choices = choices.length ? choices : null;
    }
  }
  if (body.details !== undefined) {
    if (body.details == null || body.details === '') {
      patch.details = null;
    } else if (typeof body.details !== 'object' || Array.isArray(body.details)) {
      throw new Error('details must be an object with summary and links');
    } else {
      const details = normalizeCardDetails(body.details, { source: 'manual' });
      if (!details) {
        throw new Error('details need a summary and/or at least one https link');
      }
      patch.details = details;
    }
  }
  if (body.hidden !== undefined) {
    patch.hidden = Boolean(body.hidden);
  }
  if (!Object.keys(patch).length) throw new Error('no fields to update');
  return patch;
}

function normalizeNewCard(body = {}) {
  const trackId = String(body.track_id || body.track || '').trim();
  const topicId = String(body.topic_id || body.topic || '').trim();
  const question = String(body.question || '').trim();
  const answer = String(body.answer || '').trim();
  if (!trackId) throw new Error('track_id is required');
  if (!topicId) throw new Error('topic_id is required');
  if (!question) throw new Error('question is required');
  if (!answer) throw new Error('answer is required');
  let choices = null;
  if (Array.isArray(body.choices)) {
    const cleaned = body.choices.map((c) => String(c ?? '').trim()).filter(Boolean);
    choices = cleaned.length ? cleaned : null;
  }
  if (choices && !choices.includes(answer)) {
    throw new Error('answer must match one of the choices');
  }
  const id = String(body.id || '').trim() || `manual_${trackId}_${randomUUID().slice(0, 8)}`;
  return {
    id,
    track_id: trackId,
    topic_id: topicId,
    question,
    answer,
    choices,
    source: String(body.source || 'manual').trim() || 'manual',
    tags: Array.isArray(body.tags) ? body.tags.map(String) : ['manual'],
    details: null,
    figure: null,
    hidden: false
  };
}

export const STUDY_SCHEDULE_KEY = 'study_schedule';

/** Default due delays by grade (Admin can override). */
export const DEFAULT_STUDY_SCHEDULE = {
  again: { value: 10, unit: 'minutes' },
  hard: { value: 1, unit: 'days' },
  good: { value: 7, unit: 'days' },
  easy: { value: 0, unit: 'never' }
};

const SCHEDULE_UNITS = new Set(['minutes', 'hours', 'days', 'never']);
const NEVER_DUE_ISO = '9999-12-31T00:00:00.000Z';

export function normalizeStudySchedule(raw) {
  const out = {
    again: { ...DEFAULT_STUDY_SCHEDULE.again },
    hard: { ...DEFAULT_STUDY_SCHEDULE.hard },
    good: { ...DEFAULT_STUDY_SCHEDULE.good },
    easy: { ...DEFAULT_STUDY_SCHEDULE.easy }
  };
  for (const grade of ['again', 'hard', 'good', 'easy']) {
    const rule = raw?.[grade];
    if (!rule || typeof rule !== 'object') continue;
    const unit = String(rule.unit || '').toLowerCase();
    if (!SCHEDULE_UNITS.has(unit)) continue;
    if (unit === 'never') {
      out[grade] = { value: 0, unit: 'never' };
      continue;
    }
    const value = Number(rule.value);
    if (!Number.isFinite(value) || value < 0) continue;
    const max = unit === 'minutes' ? 525600 : unit === 'hours' ? 8760 : 3650;
    out[grade] = { value: Math.min(max, Math.floor(value)), unit };
  }
  return out;
}

export function dueAtFromSchedule(grade, schedule, now = new Date()) {
  const rule = normalizeStudySchedule(schedule)[grade] || DEFAULT_STUDY_SCHEDULE.again;
  if (rule.unit === 'never') return new Date(NEVER_DUE_ISO);
  let ms = 0;
  if (rule.unit === 'minutes') ms = rule.value * 60 * 1000;
  else if (rule.unit === 'hours') ms = rule.value * 60 * 60 * 1000;
  else ms = rule.value * 24 * 60 * 60 * 1000;
  return new Date(now.getTime() + ms);
}

export function intervalDaysFromSchedule(grade, schedule) {
  const rule = normalizeStudySchedule(schedule)[grade] || DEFAULT_STUDY_SCHEDULE.again;
  if (rule.unit === 'never') return 36500;
  if (rule.unit === 'minutes') return rule.value / 1440;
  if (rule.unit === 'hours') return rule.value / 24;
  return rule.value;
}

/**
 * Patch to make an Easy-graded card Due now without changing last_result.
 * Reversible in practice: grading Easy again re-applies the Easy schedule.
 */
export function easyProgressDuePatch(now = new Date()) {
  const when = now instanceof Date ? now : new Date(now);
  return {
    due_at: when.toISOString(),
    interval_days: 0
  };
}

export function isEasyLastProgress(row) {
  return String(row?.last_result || '').toLowerCase() === 'easy';
}

/** Update progress after a grade using the Admin study schedule. */
export function nextProgress(prev, grade, schedule = DEFAULT_STUDY_SCHEDULE) {
  // grade: again | hard | good | easy
  const now = new Date();
  let ease = prev?.ease ?? 2.5;
  let reps = prev?.reps ?? 0;
  let lapses = prev?.lapses ?? 0;

  if (grade === 'again') {
    reps = 0;
    lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
  } else {
    reps += 1;
    if (grade === 'hard') ease = Math.max(1.3, ease - 0.15);
    if (grade === 'easy') ease = ease + 0.15;
  }

  return {
    ease,
    interval_days: intervalDaysFromSchedule(grade, schedule),
    due_at: dueAtFromSchedule(grade, schedule, now).toISOString(),
    reps,
    lapses,
    last_result: grade,
    last_studied_at: now.toISOString()
  };
}

export function createMemoryStore(seed) {
  const profiles = new Map(); // userKey -> { name, email, picture, userKey }
  for (const [key, profile] of Object.entries(seed?.profiles || {})) {
    profiles.set(key, { userKey: key, ...(profile || {}) });
  }
  const weeklyQuizActivity = new Map(); // `${user}::${week}::${date}` -> xp
  for (const [key, xp] of Object.entries(seed?.weeklyQuizActivity || {})) {
    weeklyQuizActivity.set(key, Number(xp) || 0);
  }
  const state = {
    tracks: [...(seed.tracks || [])],
    topics: [...(seed.topics || [])],
    cards: [...(seed.cards || [])],
    progress: new Map(),
    imports: [],
    dailyActivity: new Map(), // `${userKey}::YYYY-MM-DD` -> answers
    profiles,
    flags: [],
    weeklyQuizFeedback: [],
    weeklyQuizzes: new Map( // quiz_date -> { quiz_date, card_ids, created_at }
      (seed?.weeklyQuizzes || []).map((q) => {
        const quizDate = String(q.quiz_date || '');
        return [
          quizDate,
          {
            quiz_date: quizDate,
            card_ids: [...(q.card_ids || [])].map(String),
            created_at: q.created_at || new Date().toISOString()
          }
        ];
      })
    ),
    weeklyQuizAnswers: new Map(), // `${quizDate}::${user}::${card}` -> row
    weeklyQuizActivity,
    settings: new Map([
      [STUDY_SCHEDULE_KEY, normalizeStudySchedule(seed.studySchedule || DEFAULT_STUDY_SCHEDULE)],
      [WEEKLY_QUIZ_SIZE_KEY, normalizeWeeklyQuizSize(seed.weeklyQuizSize ?? WEEKLY_QUIZ_SIZE)]
    ])
  };

  return {
    ...createMemoryLessonProgressMethods(state),
    ...createMemoryPreSoloExamMethods(state),
    async getStudySchedule() {
      return normalizeStudySchedule(state.settings.get(STUDY_SCHEDULE_KEY));
    },
    async setStudySchedule(schedule) {
      const next = normalizeStudySchedule(schedule);
      state.settings.set(STUDY_SCHEDULE_KEY, next);
      return next;
    },
    /**
     * Set due_at=now for progress rows whose last grade was Easy.
     * @param {{ userKey?: string|null, now?: Date }} [opts]
     *   userKey omitted/null → all users.
     */
    async resetEasyLastCardsToDue({ userKey = null, now = new Date() } = {}) {
      const patch = easyProgressDuePatch(now);
      const updated = [];
      for (const [key, row] of state.progress.entries()) {
        if (userKey && row.user_key !== userKey) continue;
        if (!isEasyLastProgress(row)) continue;
        const next = { ...row, ...patch };
        state.progress.set(key, next);
        updated.push({
          user_key: next.user_key,
          card_id: next.card_id,
          last_result: next.last_result,
          due_at: next.due_at
        });
      }
      return {
        ok: true,
        scope: userKey ? 'user' : 'all_users',
        user_key: userKey || null,
        updated: updated.length,
        rows: updated
      };
    },
    async getWeeklyQuizSize() {
      return normalizeWeeklyQuizSize(state.settings.get(WEEKLY_QUIZ_SIZE_KEY));
    },
    async setWeeklyQuizSize(size) {
      const next = normalizeWeeklyQuizSize(size);
      state.settings.set(WEEKLY_QUIZ_SIZE_KEY, next);
      return next;
    },
    async listTracks() {
      return state.tracks.sort((a, b) => a.sort_order - b.sort_order);
    },
    async listTopics(trackId) {
      return state.topics
        .filter((t) => !trackId || t.track_id === trackId)
        .sort((a, b) => a.sort_order - b.sort_order);
    },
    async listCards({ trackId, topicId, q, hasFigure, limit, includeHidden } = {}) {
      const needle = String(q || '').trim().toLowerCase();
      let rows = state.cards.filter((c) => {
        if (!includeHidden && c.hidden) return false;
        if (trackId && c.track_id !== trackId) return false;
        if (topicId && c.topic_id !== topicId) return false;
        if (needle && !String(c.question || '').toLowerCase().includes(needle)) return false;
        if (hasFigure === true && !c.figure) return false;
        if (hasFigure === false && c.figure) return false;
        return true;
      });
      const lim = Number(limit);
      if (Number.isFinite(lim) && lim > 0) rows = rows.slice(0, Math.floor(lim));
      return rows;
    },
    async getCard(id) {
      return state.cards.find((c) => c.id === id) || null;
    },
    async createCard(body) {
      const card = normalizeNewCard(body);
      if (!state.tracks.some((t) => t.id === card.track_id)) {
        throw new Error(`unknown track_id: ${card.track_id}`);
      }
      if (!state.topics.some((t) => t.id === card.topic_id && t.track_id === card.track_id)) {
        throw new Error(`unknown topic_id for track: ${card.topic_id}`);
      }
      if (state.cards.some((c) => c.id === card.id)) {
        throw new Error(`card id already exists: ${card.id}`);
      }
      const row = { ...card, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      state.cards.push(row);
      return { ...row };
    },
    async updateCard(id, body) {
      const card = state.cards.find((c) => c.id === id);
      if (!card) return null;
      const patch = normalizeCardPatch(body);
      const nextTrack = patch.track_id ?? card.track_id;
      const nextTopic = patch.topic_id ?? card.topic_id;
      if (patch.track_id !== undefined || patch.topic_id !== undefined) {
        if (!state.tracks.some((t) => t.id === nextTrack)) {
          throw new Error(`unknown track_id: ${nextTrack}`);
        }
        if (!state.topics.some((t) => t.id === nextTopic && t.track_id === nextTrack)) {
          throw new Error(`topic_id ${nextTopic} is not in course ${nextTrack}`);
        }
        // Keep track/topic pair consistent when only one side is patched.
        patch.track_id = nextTrack;
        patch.topic_id = nextTopic;
      }
      Object.assign(card, patch, { updated_at: new Date().toISOString() });
      return { ...card };
    },
    async getProgress(userKey) {
      const out = [];
      for (const [key, value] of state.progress.entries()) {
        if (key.startsWith(`${userKey}::`)) out.push(value);
      }
      return out;
    },
    async upsertProgress(userKey, cardId, patch, { correct } = {}) {
      const key = `${userKey}::${cardId}`;
      const prev = state.progress.get(key) || {};
      const answered = typeof correct === 'boolean';
      const row = {
        user_key: userKey,
        card_id: cardId,
        ...prev,
        ...patch,
        last_correct: answered ? correct : prev.last_correct ?? null,
        answers_correct:
          (Number(prev.answers_correct) || 0) + (answered && correct ? 1 : 0),
        answers_total: (Number(prev.answers_total) || 0) + (answered ? 1 : 0),
        missed_count:
          (Number(prev.missed_count) || 0) + (answered && !correct ? 1 : 0),
        correct_count:
          (Number(prev.correct_count) || 0) + (answered && correct ? 1 : 0)
      };
      state.progress.set(key, row);
      return row;
    },
    async getProgressOne(userKey, cardId) {
      return state.progress.get(`${userKey}::${cardId}`) || null;
    },
    async recordAnswer(userKey, pointsOrWhen = 1, maybeWhen) {
      const points = typeof pointsOrWhen === 'number'
        ? Math.max(0, Math.floor(pointsOrWhen))
        : 1;
      const when = typeof pointsOrWhen === 'number'
        ? (maybeWhen instanceof Date ? maybeWhen : new Date())
        : (pointsOrWhen instanceof Date ? pointsOrWhen : new Date());
      const date = activityDateKey(when);
      const key = `${userKey}::${date}`;
      const next = Number(state.dailyActivity.get(key) || 0) + points;
      state.dailyActivity.set(key, next);
      return { user_key: userKey, activity_date: date, answers: next, xp_awarded: points };
    },
    async setUserProfile(profile) {
      if (!profile?.userKey) return;
      const prev = state.profiles.get(profile.userKey) || {};
      state.profiles.set(profile.userKey, {
        userKey: profile.userKey,
        name: profile.name || '',
        email: profile.email || '',
        picture: profile.picture || null,
        // Preserve admin flag — overwriting it to undefined made Boolean checks flaky
        // and previously interacted badly with the learner-picker filter.
        is_admin: Boolean(profile.is_admin ?? prev.is_admin)
      });
    },
    async leagueSummary(userKey, { days = 7 } = {}) {
      return buildLeagueSummary({
        userKey,
        days,
        profilesByKey: state.profiles,
        countsByUserDate: state.dailyActivity
      });
    },
    async importCards({ trackId, topicTitle, rows, filename, note, topics }) {
      const topicId = `${trackId}_${slugify(topicTitle || 'imported')}_${Date.now().toString(36)}`;
      for (const t of topics || []) {
        if (!t?.id) continue;
        const existing = state.topics.find((x) => x.id === t.id);
        if (existing) {
          Object.assign(existing, {
            track_id: t.track_id || trackId,
            title: t.title || existing.title,
            description: t.description || existing.description || '',
            pts_ref: t.pts_ref || existing.pts_ref || '',
            sort_order: t.sort_order ?? existing.sort_order ?? 100
          });
        } else {
          state.topics.push({
            id: t.id,
            track_id: t.track_id || trackId,
            title: t.title || 'Imported',
            description: t.description || 'Uploaded study deck',
            pts_ref: t.pts_ref || '',
            sort_order: t.sort_order ?? 100
          });
        }
      }
      if (!state.topics.some((t) => t.id === topicId)) {
        state.topics.push({
          id: topicId,
          track_id: trackId,
          title: topicTitle || 'Imported',
          description: 'Uploaded study deck',
          pts_ref: '',
          sort_order: 100
        });
      }
      let count = 0;
      for (const row of rows) {
        const id = row.id || `imp_${randomUUID().slice(0, 8)}`;
        const next = {
          id,
          track_id: trackId,
          topic_id: row.topic_id || topicId,
          question: row.question,
          answer: row.answer,
          choices: row.choices || null,
          source: row.source || filename || 'import',
          tags: row.tags || ['imported'],
          hidden: false
        };
        if (row.topic_title && row.topic_id && !state.topics.some((t) => t.id === row.topic_id)) {
          state.topics.push({
            id: row.topic_id,
            track_id: trackId,
            title: row.topic_title,
            description: 'Uploaded',
            pts_ref: '',
            sort_order: 100
          });
        }
        const idx = state.cards.findIndex((c) => c.id === id);
        if (idx >= 0) state.cards[idx] = { ...state.cards[idx], ...next };
        else state.cards.push(next);
        count += 1;
      }
      const track = state.tracks.find((t) => t.id === trackId);
      if (track && track.status === 'upload_later') track.status = 'ready';
      state.imports.push({
        id: state.imports.length + 1,
        track_id: trackId,
        filename: filename || '',
        card_count: count,
        note: note || '',
        created_at: new Date().toISOString()
      });
      return { topicId, count };
    },
    async listImports() {
      return [...state.imports].reverse();
    },
    async stats(userKey) {
      const cards = state.cards.filter((c) => !c.hidden).length;
      const prog = await this.getProgress(userKey);
      const due = prog.filter((p) => new Date(p.due_at) <= new Date()).length;
      const todayKey = activityDateKey();
      const todayXp = Number(state.dailyActivity.get(`${userKey}::${todayKey}`) || 0);
      return {
        cards,
        studied: prog.length,
        due,
        tracks: state.tracks.length,
        courses: state.tracks.length,
        today_xp: todayXp
      };
    },
    async progressByTrack(userKey) {
      const prog = await this.getProgress(userKey);
      const byCard = new Map(prog.map((p) => [p.card_id, p]));
      const now = Date.now();
      return state.tracks
        .slice()
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((t) => {
          const cards = state.cards.filter((c) => c.track_id === t.id && !c.hidden);
          const topics = state.topics
            .filter((topic) => topic.track_id === t.id)
            .slice()
            .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.title.localeCompare(b.title));
          const grades = { again: 0, hard: 0, good: 0, easy: 0 };
          let studied = 0;
          let due = 0;
          let cardsCorrect = 0;
          for (const c of cards) {
            const p = byCard.get(c.id);
            if (!p) continue;
            studied += 1;
            if (new Date(p.due_at).getTime() <= now) due += 1;
            if (progressLooksCorrect(p)) cardsCorrect += 1;
            const g = String(p.last_result || '').toLowerCase();
            if (grades[g] != null) grades[g] += 1;
          }
          const readiness = computeCourseReadiness({
            cardCount: cards.length,
            studied,
            cardsCorrect
          });
          return {
            id: t.id,
            title: t.title,
            status: t.status,
            card_count: cards.length,
            studied,
            due,
            new: Math.max(0, cards.length - studied),
            ...grades,
            cards_correct: cardsCorrect,
            readiness,
            topics: topicAccuracyRows(topics, cards, byCard)
          };
        });
    },
    async listUsers() {
      return [...state.profiles.values()]
        .map((p) => ({
          google_sub: String(p.userKey || '').replace(/^g:/, ''),
          email: p.email || '',
          name: p.name || '',
          picture: p.picture || null,
          is_admin: Boolean(p.is_admin),
          created_at: p.created_at || null,
          last_login_at: p.last_login_at || null
        }))
        .sort((a, b) => String(a.email).localeCompare(String(b.email)));
    },
    async setUserAdmin(googleSub, isAdmin) {
      const key = `g:${googleSub}`;
      const prev = state.profiles.get(key) || { userKey: key, email: '', name: '' };
      const next = { ...prev, is_admin: Boolean(isAdmin) };
      state.profiles.set(key, next);
      return {
        google_sub: googleSub,
        email: next.email || '',
        name: next.name || '',
        picture: next.picture || null,
        is_admin: Boolean(next.is_admin),
        created_at: next.created_at || null,
        last_login_at: next.last_login_at || null
      };
    },
    async flagCard(userKey, cardId, note = '') {
      const card = state.cards.find((c) => c.id === cardId);
      if (!card) return null;
      const row = {
        id: state.flags.length + 1,
        card_id: cardId,
        user_key: String(userKey || '').trim(),
        note: String(note || '').trim().slice(0, 2000),
        status: 'open',
        created_at: new Date().toISOString(),
        question: card.question,
        track_id: card.track_id
      };
      state.flags.unshift(row);
      return row;
    },
    async unflagCard(flagId) {
      const id = String(flagId ?? '').trim();
      const row = state.flags.find((f) => String(f.id) === id && f.status === 'open');
      if (!row) return null;
      row.status = 'dismissed';
      return { ...row };
    },
    async listCardFlags({ status = 'open', limit = 100 } = {}) {
      const lim = Math.max(1, Math.min(500, Number(limit) || 100));
      return state.flags
        .filter((f) => !status || f.status === status)
        .slice(0, lim);
    },
    async getUserAdminBySub(googleSub) {
      if (!googleSub) return false;
      const p = state.profiles.get(`g:${googleSub}`);
      return Boolean(p?.is_admin);
    },
    async getUserAdminByEmail(email) {
      const needle = String(email || '').trim().toLowerCase();
      if (!needle) return false;
      for (const p of state.profiles.values()) {
        if (String(p.email || '').toLowerCase() === needle) return Boolean(p.is_admin);
      }
      return false;
    },
    async getProfileByUserKey(userKey) {
      const key = String(userKey || '').trim();
      if (!key) return null;
      const p = state.profiles.get(key);
      if (!p) return null;
      return {
        userKey: key,
        email: p.email || '',
        name: p.name || '',
        picture: p.picture || null
      };
    },
    async cardIdsUsedInWeek(weekStart, exceptQuizDate = null) {
      const used = new Set();
      const except = exceptQuizDate ? String(exceptQuizDate) : null;
      for (const date of weekDateKeys(weekStart)) {
        if (except && date === except) continue;
        const quiz = state.weeklyQuizzes.get(date);
        if (!quiz) continue;
        for (const id of quiz.card_ids || []) used.add(String(id));
      }
      return used;
    },
    async ensureWeeklyQuiz(quizDate = activityDateKey()) {
      const day = resolvePlayableQuizDate(quizDate);
      const existing = state.weeklyQuizzes.get(day);
      if (existing) {
        const cardsById = new Map(state.cards.map((c) => [String(c.id), c]));
        const hasOpenEnded = (existing.card_ids || []).some(
          (id) => !isMultipleChoiceCard(cardsById.get(String(id)))
        );
        if (!hasOpenEnded) {
          return {
            quiz_date: existing.quiz_date,
            card_ids: existing.card_ids.slice(),
            created_at: existing.created_at
          };
        }
        // Drop non-MC decks so learners only see multiple-choice questions.
        state.weeklyQuizzes.delete(day);
      }
      const week = weekStartMonday(new Date(`${day}T17:00:00Z`));
      const used = await this.cardIdsUsedInWeek(week, day);
      const pool = state.cards.filter((c) => c?.id && !used.has(String(c.id)));
      const count = await this.getWeeklyQuizSize();
      const cardIds = pickWeeklyQuizCardIds(pool.length ? pool : state.cards, {
        count,
        tracks: WEEKLY_QUIZ_TRACKS
      });
      const row = {
        quiz_date: day,
        card_ids: cardIds,
        created_at: new Date().toISOString()
      };
      state.weeklyQuizzes.set(day, row);
      return { quiz_date: row.quiz_date, card_ids: row.card_ids.slice(), created_at: row.created_at };
    },
    async weeklyQuizDayProgress(userKey, weekStart) {
      const progressByDate = new Map();
      for (const date of weekDateKeys(weekStart)) {
        const quiz = state.weeklyQuizzes.get(date);
        if (!quiz) {
          progressByDate.set(date, { question_count: 0, answered_count: 0 });
          continue;
        }
        let answered = 0;
        for (const cardId of quiz.card_ids) {
          if (state.weeklyQuizAnswers.has(`${date}::${userKey}::${cardId}`)) answered += 1;
        }
        progressByDate.set(date, {
          question_count: quiz.card_ids.length,
          answered_count: answered
        });
      }
      return progressByDate;
    },
    async getWeeklyQuizForUser(userKey, quizDate) {
      const day = resolvePlayableQuizDate(quizDate);
      const week = weekStartMonday(new Date(`${day}T17:00:00Z`));
      const quiz = await this.ensureWeeklyQuiz(day);
      const topicById = new Map(state.topics.map((t) => [t.id, t]));
      const trackById = new Map(state.tracks.map((t) => [t.id, t]));
      const answers = [];
      for (const cardId of quiz.card_ids) {
        const row = state.weeklyQuizAnswers.get(`${day}::${userKey}::${cardId}`);
        if (row) answers.push(row);
      }
      const answerByCard = new Map(answers.map((a) => [a.card_id, a]));
      const cards = quiz.card_ids
        .map((id) => state.cards.find((c) => c.id === id))
        .filter(Boolean)
        .map((card) => {
          const answered = answerByCard.get(card.id) || null;
          const topic = topicById.get(card.topic_id);
          const track = trackById.get(card.track_id);
          const base = {
            id: card.id,
            track_id: card.track_id,
            track_title: track?.title || card.track_id,
            topic_id: card.topic_id,
            topic_title: topic?.title || card.topic_id,
            question: card.question,
            choices: Array.isArray(card.choices) ? card.choices : null,
            figure: card.figure || null,
            has_details: Boolean(
              card.details &&
                (String(card.details.summary || '').trim() ||
                  (Array.isArray(card.details.links) && card.details.links.length))
            ),
            answered: answered
              ? {
                  correct: Boolean(answered.correct),
                  xp: Number(answered.xp) || 0,
                  choice: answered.choice || '',
                  answered_at: answered.answered_at
                }
              : null
          };
          if (answered) {
            base.answer = card.answer;
            base.details = card.details || null;
          }
          return base;
        });
      const yourXp = answers.reduce((sum, a) => sum + (Number(a.xp) || 0), 0);
      const league = await this.weeklyQuizLeagueSummary(userKey, week);
      const previous_winners = await this.listWeeklyQuizWinners(previousWeekStartMonday(week), userKey);
      const progressByDate = await this.weeklyQuizDayProgress(userKey, week);
      const days = buildWeeklyQuizDayPicker({
        weekStart: week,
        selectedDate: day,
        progressByDate
      });
      return {
        quiz_date: day,
        week_start: week,
        week_end: weekDateKeys(week)[6],
        question_count: quiz.card_ids.length,
        answered_count: answers.length,
        your_xp: yourXp,
        tracks: WEEKLY_QUIZ_TRACKS.slice(),
        cards,
        days,
        league,
        previous_winners
      };
    },
    async listWeeklyQuizWinners(weekStart = previousWeekStartMonday(weekStartMonday()), viewerKey = null) {
      const week = String(weekStart || previousWeekStartMonday(weekStartMonday()));
      const totals = new Map();
      for (const [key, xp] of state.weeklyQuizActivity.entries()) {
        const [uk, wk] = key.split('::');
        if (wk !== week) continue;
        totals.set(uk, (totals.get(uk) || 0) + (Number(xp) || 0));
      }
      const rows = [...totals.entries()].map(([user_key, week_total]) => ({ user_key, week_total }));
      const podium = rankWeeklyQuizPodium(rows, {
        profilesByKey: state.profiles,
        viewerKey,
        limit: 3
      });
      const dates = weekDateKeys(week);
      return {
        week_start: week,
        week_end: dates[6],
        podium
      };
    },
    async listWeeklyQuizAdmin(quizDate) {
      const day = resolvePlayableQuizDate(quizDate);
      const week = weekStartMonday(new Date(`${day}T17:00:00Z`));
      const quiz = await this.ensureWeeklyQuiz(day);
      const topicById = new Map(state.topics.map((t) => [t.id, t]));
      const trackById = new Map(state.tracks.map((t) => [t.id, t]));
      const cards = quiz.card_ids
        .map((id) => state.cards.find((c) => c.id === id))
        .filter(Boolean)
        .map((card, index) => {
          const topic = topicById.get(card.topic_id);
          const track = trackById.get(card.track_id);
          const details = card.details || null;
          const hasDetails = Boolean(
            details &&
              (String(details.summary || '').trim() ||
                (Array.isArray(details.links) && details.links.length))
          );
          return {
            id: card.id,
            quiz_index: index + 1,
            track_id: card.track_id,
            track_title: track?.title || card.track_id,
            topic_id: card.topic_id,
            topic_title: topic?.title || card.topic_id,
            question: card.question,
            answer: card.answer,
            choices: Array.isArray(card.choices) ? card.choices.slice() : null,
            figure: card.figure || null,
            details,
            has_details: hasDetails
          };
        });
      const dates = weekDateKeys(week);
      return {
        quiz_date: day,
        week_start: week,
        week_end: dates[6],
        question_count: cards.length,
        cards
      };
    },
    async submitWeeklyQuizFeedback(userKey, { cardId, note = '', quizDate, weekStart } = {}) {
      const day = resolvePlayableQuizDate(quizDate || weekStart);
      const quiz = await this.ensureWeeklyQuiz(day);
      const id = String(cardId || '').trim();
      if (!id) throw new Error('cardId required');
      if (!quiz.card_ids.includes(id)) {
        throw new Error('card is not in this day’s quiz');
      }
      const answered = state.weeklyQuizAnswers.get(`${day}::${userKey}::${id}`);
      if (!answered) {
        throw new Error('answer this question before sending feedback');
      }
      const card = state.cards.find((c) => c.id === id);
      if (!card) throw new Error('card not found');
      const row = {
        id: state.weeklyQuizFeedback.length + 1,
        quiz_date: day,
        week_start: weekStartMonday(new Date(`${day}T17:00:00Z`)),
        card_id: id,
        user_key: String(userKey || '').trim(),
        note: String(note || '').trim().slice(0, 2000),
        status: 'open',
        created_at: new Date().toISOString(),
        question: card.question,
        track_id: card.track_id,
        topic_id: card.topic_id
      };
      state.weeklyQuizFeedback.unshift(row);
      return row;
    },
    async listWeeklyQuizFeedback({ status = 'open', limit = 100 } = {}) {
      const lim = Math.max(1, Math.min(500, Number(limit) || 100));
      return state.weeklyQuizFeedback
        .filter((f) => !status || f.status === status)
        .slice(0, lim);
    },
    async resolveWeeklyQuizFeedback(feedbackId) {
      const id = Number(feedbackId);
      if (!Number.isFinite(id) || id <= 0) return null;
      const row = state.weeklyQuizFeedback.find((f) => Number(f.id) === id);
      if (!row) return null;
      row.status = 'resolved';
      return { ...row };
    },
    async submitWeeklyQuizAnswer(userKey, { cardId, choice, correct, quizDate } = {}) {
      const day = resolvePlayableQuizDate(quizDate);
      const week = weekStartMonday(new Date(`${day}T17:00:00Z`));
      const quiz = await this.ensureWeeklyQuiz(day);
      const id = String(cardId || '').trim();
      if (!quiz.card_ids.includes(id)) {
        throw new Error('card is not in this day’s quiz');
      }
      const existingKey = `${day}::${userKey}::${id}`;
      if (state.weeklyQuizAnswers.has(existingKey)) {
        throw new Error('already answered');
      }
      const card = state.cards.find((c) => c.id === id);
      if (!card) throw new Error('card not found');
      const isCorrect =
        typeof correct === 'boolean'
          ? correct
          : resolveStudyCorrect({ card, choice, correct });
      const xp = xpForCorrectness(isCorrect);
      const answeredAt = new Date().toISOString();
      const row = {
        quiz_date: day,
        user_key: userKey,
        card_id: id,
        correct: isCorrect,
        xp,
        choice: String(choice ?? '').trim(),
        answered_at: answeredAt
      };
      state.weeklyQuizAnswers.set(existingKey, row);
      // Attribute XP to the quiz day so catch-up still fills that day's chart bar.
      const activityKey = `${userKey}::${week}::${day}`;
      state.weeklyQuizActivity.set(
        activityKey,
        Number(state.weeklyQuizActivity.get(activityKey) || 0) + xp
      );
      const payload = await this.getWeeklyQuizForUser(userKey, day);
      return {
        correct: isCorrect,
        xp,
        answer: card.answer,
        quiz_date: day,
        your_xp: payload.your_xp,
        answered_count: payload.answered_count,
        question_count: payload.question_count,
        league: payload.league
      };
    },
    async weeklyQuizLeagueSummary(userKey, weekStart = weekStartMonday()) {
      const week = String(weekStart || weekStartMonday());
      const countsByUserDate = new Map();
      for (const [key, xp] of state.weeklyQuizActivity.entries()) {
        const [uk, wk, date] = key.split('::');
        if (wk !== week) continue;
        countsByUserDate.set(`${uk}::${date}`, Number(xp) || 0);
      }
      return buildWeeklyQuizLeagueSummary({
        userKey,
        weekStart: week,
        profilesByKey: state.profiles,
        countsByUserDate
      });
    },
    async resetWeeklyQuizScores(weekStart = weekStartMonday()) {
      const week = String(weekStart || weekStartMonday());
      const dates = new Set(weekDateKeys(week));
      let answersCleared = 0;
      const users = new Set();
      for (const key of [...state.weeklyQuizAnswers.keys()]) {
        const [quizDate, uk] = key.split('::');
        if (!dates.has(quizDate)) continue;
        users.add(uk);
        state.weeklyQuizAnswers.delete(key);
        answersCleared += 1;
      }
      let activityRowsCleared = 0;
      for (const key of [...state.weeklyQuizActivity.keys()]) {
        const parts = key.split('::');
        if (parts[1] !== week) continue;
        state.weeklyQuizActivity.delete(key);
        activityRowsCleared += 1;
      }
      for (const date of dates) state.weeklyQuizzes.delete(date);
      const today = activityDateKey();
      const regenerateDate = dates.has(today) ? today : week;
      const quiz = await this.ensureWeeklyQuiz(regenerateDate);
      return {
        week_start: week,
        quiz_date: quiz.quiz_date,
        answers_cleared: answersCleared,
        members_cleared: users.size,
        activity_rows_cleared: activityRowsCleared,
        question_count: quiz.card_ids.length,
        regenerated: true
      };
    }
  };
}

export function createPgStore(db) {
  return {
    ...createPgLessonProgressMethods(db),
    ...createPgPreSoloExamMethods(db),
    async getStudySchedule() {
      const { rows } = await db.query(
        'SELECT value FROM glider_settings WHERE key = $1',
        [STUDY_SCHEDULE_KEY]
      );
      return normalizeStudySchedule(rows[0]?.value);
    },
    async setStudySchedule(schedule) {
      const next = normalizeStudySchedule(schedule);
      await db.query(
        `INSERT INTO glider_settings (key, value, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [STUDY_SCHEDULE_KEY, JSON.stringify(next)]
      );
      return next;
    },
    async resetEasyLastCardsToDue({ userKey = null, now = new Date() } = {}) {
      const patch = easyProgressDuePatch(now);
      const params = [patch.due_at, patch.interval_days];
      let userFilter = '';
      if (userKey) {
        params.push(String(userKey));
        userFilter = ` AND user_key = $${params.length}`;
      }
      const { rows } = await db.query(
        `UPDATE glider_progress
         SET due_at = $1::timestamptz,
             interval_days = $2
         WHERE lower(coalesce(last_result, '')) = 'easy'${userFilter}
         RETURNING user_key, card_id, last_result, due_at`,
        params
      );
      return {
        ok: true,
        scope: userKey ? 'user' : 'all_users',
        user_key: userKey || null,
        updated: rows.length,
        rows: rows.map((r) => ({
          user_key: r.user_key,
          card_id: r.card_id,
          last_result: r.last_result,
          due_at: r.due_at?.toISOString?.() || String(r.due_at)
        }))
      };
    },
    async getWeeklyQuizSize() {
      const { rows } = await db.query(
        'SELECT value FROM glider_settings WHERE key = $1',
        [WEEKLY_QUIZ_SIZE_KEY]
      );
      const raw = rows[0]?.value;
      const n = raw && typeof raw === 'object' && raw.size != null ? raw.size : raw;
      return normalizeWeeklyQuizSize(n);
    },
    async setWeeklyQuizSize(size) {
      const next = normalizeWeeklyQuizSize(size);
      await db.query(
        `INSERT INTO glider_settings (key, value, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [WEEKLY_QUIZ_SIZE_KEY, JSON.stringify(next)]
      );
      return next;
    },
    async listTracks() {
      const { rows } = await db.query(
        'SELECT * FROM glider_tracks ORDER BY sort_order, title'
      );
      return rows;
    },
    async listTopics(trackId) {
      const { rows } = trackId
        ? await db.query(
            'SELECT * FROM glider_topics WHERE track_id = $1 ORDER BY sort_order, title',
            [trackId]
          )
        : await db.query('SELECT * FROM glider_topics ORDER BY sort_order, title');
      return rows;
    },
    async listCards({ trackId, topicId, q, hasFigure, limit, includeHidden } = {}) {
      const clauses = [];
      const params = [];
      if (!includeHidden) {
        clauses.push(`COALESCE(hidden, FALSE) = FALSE`);
      }
      if (trackId) {
        params.push(trackId);
        clauses.push(`track_id = $${params.length}`);
      }
      if (topicId) {
        params.push(topicId);
        clauses.push(`topic_id = $${params.length}`);
      }
      const needle = String(q || '').trim();
      if (needle) {
        params.push(`%${needle}%`);
        clauses.push(`question ILIKE $${params.length}`);
      }
      if (hasFigure === true) {
        clauses.push(`figure IS NOT NULL`);
      } else if (hasFigure === false) {
        clauses.push(`figure IS NULL`);
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const lim = Number(limit);
      const limitSql = Number.isFinite(lim) && lim > 0
        ? ` LIMIT ${Math.min(500, Math.floor(lim))}`
        : '';
      const { rows } = await db.query(
        `SELECT * FROM glider_cards ${where} ORDER BY topic_id, id${limitSql}`,
        params
      );
      return rows.map((r) => ({
        ...r,
        choices: r.choices || null,
        details: r.details || null,
        figure: r.figure || null,
        hidden: Boolean(r.hidden)
      }));
    },
    async getCard(id) {
      const { rows } = await db.query('SELECT * FROM glider_cards WHERE id = $1', [id]);
      if (!rows[0]) return null;
      return {
        ...rows[0],
        choices: rows[0].choices || null,
        details: rows[0].details || null,
        figure: rows[0].figure || null,
        hidden: Boolean(rows[0].hidden)
      };
    },
    async createCard(body) {
      const card = normalizeNewCard(body);
      const track = await db.query('SELECT id FROM glider_tracks WHERE id = $1', [card.track_id]);
      if (!track.rows[0]) throw new Error(`unknown track_id: ${card.track_id}`);
      const topic = await db.query(
        'SELECT id FROM glider_topics WHERE id = $1 AND track_id = $2',
        [card.topic_id, card.track_id]
      );
      if (!topic.rows[0]) throw new Error(`unknown topic_id for track: ${card.topic_id}`);
      const { rows } = await db.query(
        `INSERT INTO glider_cards
          (id, track_id, topic_id, question, answer, choices, source, tags, hidden, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,FALSE,NOW())
         RETURNING *`,
        [
          card.id,
          card.track_id,
          card.topic_id,
          card.question,
          card.answer,
          card.choices ? JSON.stringify(card.choices) : null,
          card.source,
          card.tags
        ]
      );
      return {
        ...rows[0],
        choices: rows[0].choices || null,
        details: rows[0].details || null,
        figure: rows[0].figure || null,
        hidden: Boolean(rows[0].hidden)
      };
    },
    async updateCard(id, body) {
      const existing = await this.getCard(id);
      if (!existing) return null;
      const patch = normalizeCardPatch(body);
      const nextTrack = patch.track_id ?? existing.track_id;
      const nextTopic = patch.topic_id ?? existing.topic_id;
      if (patch.track_id !== undefined || patch.topic_id !== undefined) {
        const track = await db.query('SELECT id FROM glider_tracks WHERE id = $1', [nextTrack]);
        if (!track.rows[0]) throw new Error(`unknown track_id: ${nextTrack}`);
        const topic = await db.query(
          'SELECT id FROM glider_topics WHERE id = $1 AND track_id = $2',
          [nextTopic, nextTrack]
        );
        if (!topic.rows[0]) {
          throw new Error(`topic_id ${nextTopic} is not in course ${nextTrack}`);
        }
        // Keep track/topic pair consistent when only one side is patched.
        patch.track_id = nextTrack;
        patch.topic_id = nextTopic;
      }
      const fields = [];
      const params = [];
      for (const key of ['question', 'answer', 'source', 'topic_id', 'track_id']) {
        if (patch[key] !== undefined) {
          params.push(patch[key]);
          fields.push(`${key} = $${params.length}`);
        }
      }
      if (patch.choices !== undefined) {
        params.push(patch.choices ? JSON.stringify(patch.choices) : null);
        fields.push(`choices = $${params.length}::jsonb`);
      }
      if (patch.details !== undefined) {
        params.push(patch.details ? JSON.stringify(patch.details) : null);
        fields.push(`details = $${params.length}::jsonb`);
      }
      if (patch.hidden !== undefined) {
        params.push(Boolean(patch.hidden));
        fields.push(`hidden = $${params.length}`);
      }
      if (!fields.length) throw new Error('no fields to update');
      params.push(id);
      const { rows } = await db.query(
        `UPDATE glider_cards SET ${fields.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length}
         RETURNING *`,
        params
      );
      if (!rows[0]) return null;
      return {
        ...rows[0],
        choices: rows[0].choices || null,
        details: rows[0].details || null,
        figure: rows[0].figure || null,
        hidden: Boolean(rows[0].hidden)
      };
    },
    async getProgress(userKey) {
      const { rows } = await db.query(
        'SELECT * FROM glider_progress WHERE user_key = $1',
        [userKey]
      );
      return rows;
    },
    async getProgressOne(userKey, cardId) {
      const { rows } = await db.query(
        'SELECT * FROM glider_progress WHERE user_key = $1 AND card_id = $2',
        [userKey, cardId]
      );
      return rows[0] || null;
    },
    async upsertProgress(userKey, cardId, patch, { correct } = {}) {
      const answered = typeof correct === 'boolean';
      const correctInc = answered && correct ? 1 : 0;
      const totalInc = answered ? 1 : 0;
      const missedInc = answered && !correct ? 1 : 0;
      const correctCountInc = answered && correct ? 1 : 0;
      const { rows } = await db.query(
        `INSERT INTO glider_progress
          (user_key, card_id, ease, interval_days, due_at, reps, lapses, last_result, last_studied_at,
           last_correct, answers_correct, answers_total, missed_count, correct_count)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (user_key, card_id) DO UPDATE SET
           ease = EXCLUDED.ease,
           interval_days = EXCLUDED.interval_days,
           due_at = EXCLUDED.due_at,
           reps = EXCLUDED.reps,
           lapses = EXCLUDED.lapses,
           last_result = EXCLUDED.last_result,
           last_studied_at = EXCLUDED.last_studied_at,
           last_correct = COALESCE(EXCLUDED.last_correct, glider_progress.last_correct),
           answers_correct = glider_progress.answers_correct + EXCLUDED.answers_correct,
           answers_total = glider_progress.answers_total + EXCLUDED.answers_total,
           missed_count = glider_progress.missed_count + EXCLUDED.missed_count,
           correct_count = glider_progress.correct_count + EXCLUDED.correct_count
         RETURNING *`,
        [
          userKey,
          cardId,
          patch.ease,
          patch.interval_days,
          patch.due_at,
          patch.reps,
          patch.lapses,
          patch.last_result,
          patch.last_studied_at,
          answered ? correct : null,
          correctInc,
          totalInc,
          missedInc,
          correctCountInc
        ]
      );
      return rows[0];
    },
    async recordAnswer(userKey, pointsOrWhen = 1, maybeWhen) {
      const points = typeof pointsOrWhen === 'number'
        ? Math.max(0, Math.floor(pointsOrWhen))
        : 1;
      const when = typeof pointsOrWhen === 'number'
        ? (maybeWhen instanceof Date ? maybeWhen : new Date())
        : (pointsOrWhen instanceof Date ? pointsOrWhen : new Date());
      const date = activityDateKey(when);
      const { rows } = await db.query(
        `INSERT INTO glider_daily_activity (user_key, activity_date, answers)
         VALUES ($1, $2::date, $3)
         ON CONFLICT (user_key, activity_date) DO UPDATE SET
           answers = glider_daily_activity.answers + EXCLUDED.answers
         RETURNING user_key, activity_date::text AS activity_date, answers`,
        [userKey, date, points]
      );
      return { ...rows[0], xp_awarded: points };
    },
    async leagueSummary(userKey, { days = 7 } = {}) {
      const n = Math.max(1, Math.min(30, Number(days) || 7));
      const dates = listRecentDateKeys(n);
      const start = dates[0];
      const { rows } = await db.query(
        `SELECT user_key, activity_date::text AS activity_date, answers
         FROM glider_daily_activity
         WHERE activity_date >= $1::date`,
        [start]
      );
      const countsByUserDate = new Map();
      for (const row of rows) {
        countsByUserDate.set(`${row.user_key}::${row.activity_date}`, Number(row.answers) || 0);
      }
      const userKeys = [...new Set(rows.map((r) => r.user_key).concat(userKey))];
      const profilesByKey = new Map();
      if (userKeys.length) {
        const { rows: users } = await db.query(
          `SELECT google_sub, email, name, picture
           FROM glider_users
           WHERE ('g:' || google_sub) = ANY($1::text[])`,
          [userKeys]
        );
        for (const u of users) {
          const key = `g:${u.google_sub}`;
          profilesByKey.set(key, {
            userKey: key,
            email: u.email,
            name: u.name,
            picture: u.picture
          });
        }
      }
      return buildLeagueSummary({
        userKey,
        days: n,
        profilesByKey,
        countsByUserDate
      });
    },
    async importCards({ trackId, topicTitle, rows, filename, note, topics }) {
      const topicId = `${trackId}_${slugify(topicTitle || 'imported')}_${Date.now().toString(36)}`;
      for (const t of topics || []) {
        if (!t?.id) continue;
        await db.query(
          `INSERT INTO glider_topics (id, track_id, title, description, pts_ref, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET
             track_id = EXCLUDED.track_id,
             title = EXCLUDED.title,
             description = EXCLUDED.description,
             pts_ref = EXCLUDED.pts_ref,
             sort_order = EXCLUDED.sort_order`,
          [
            t.id,
            t.track_id || trackId,
            t.title || 'Imported',
            t.description || 'Uploaded study deck',
            t.pts_ref || '',
            t.sort_order ?? 100
          ]
        );
      }
      await db.query(
        `INSERT INTO glider_topics (id, track_id, title, description, pts_ref, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [topicId, trackId, topicTitle || 'Imported', 'Uploaded study deck', '', 100]
      );
      let count = 0;
      for (const row of rows) {
        const id = row.id || `imp_${randomUUID().slice(0, 8)}`;
        const topic = row.topic_id || topicId;
        if (row.topic_title && row.topic_id) {
          await db.query(
            `INSERT INTO glider_topics (id, track_id, title, description, pts_ref, sort_order)
             VALUES ($1,$2,$3,'Uploaded','',100)
             ON CONFLICT (id) DO UPDATE SET
               title = COALESCE(NULLIF(EXCLUDED.title, ''), glider_topics.title)`,
            [row.topic_id, trackId, row.topic_title]
          );
        }
        await db.query(
          `INSERT INTO glider_cards (id, track_id, topic_id, question, answer, choices, source, tags, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,NOW())
           ON CONFLICT (id) DO UPDATE SET
             topic_id = EXCLUDED.topic_id,
             question = EXCLUDED.question,
             answer = EXCLUDED.answer,
             choices = EXCLUDED.choices,
             source = EXCLUDED.source,
             tags = EXCLUDED.tags,
             updated_at = NOW()`,
          [
            id,
            trackId,
            topic,
            row.question,
            row.answer,
            row.choices ? JSON.stringify(row.choices) : null,
            row.source || filename || 'import',
            row.tags || ['imported']
          ]
        );
        count += 1;
      }
      await db.query(
        `UPDATE glider_tracks SET status = 'ready' WHERE id = $1 AND status = 'upload_later'`,
        [trackId]
      );
      await db.query(
        `INSERT INTO glider_imports (track_id, filename, card_count, note)
         VALUES ($1,$2,$3,$4)`,
        [trackId, filename || '', count, note || '']
      );
      return { topicId, count };
    },
    async listImports() {
      const { rows } = await db.query(
        'SELECT * FROM glider_imports ORDER BY created_at DESC LIMIT 50'
      );
      return rows;
    },
    async stats(userKey) {
      const cards = await db.query(
        'SELECT COUNT(*)::int AS n FROM glider_cards WHERE COALESCE(hidden, FALSE) = FALSE'
      );
      const studied = await db.query(
        'SELECT COUNT(*)::int AS n FROM glider_progress WHERE user_key = $1',
        [userKey]
      );
      const due = await db.query(
        `SELECT COUNT(*)::int AS n FROM glider_progress
         WHERE user_key = $1 AND due_at <= NOW()`,
        [userKey]
      );
      const tracks = await db.query('SELECT COUNT(*)::int AS n FROM glider_tracks');
      const today = activityDateKey();
      const xp = await db.query(
        `SELECT COALESCE(answers, 0)::int AS n
         FROM glider_daily_activity
         WHERE user_key = $1 AND activity_date = $2::date`,
        [userKey, today]
      );
      return {
        cards: cards.rows[0].n,
        studied: studied.rows[0].n,
        due: due.rows[0].n,
        tracks: tracks.rows[0].n,
        courses: tracks.rows[0].n,
        today_xp: xp.rows[0]?.n || 0
      };
    },
    async progressByTrack(userKey) {
      const { rows } = await db.query(
        `SELECT
           t.id,
           t.title,
           t.status,
           t.sort_order,
           COUNT(c.id)::int AS card_count,
           COUNT(p.card_id)::int AS studied,
           COUNT(*) FILTER (WHERE p.card_id IS NOT NULL AND p.due_at <= NOW())::int AS due,
           COUNT(*) FILTER (WHERE p.last_result = 'again')::int AS again,
           COUNT(*) FILTER (WHERE p.last_result = 'hard')::int AS hard,
           COUNT(*) FILTER (WHERE p.last_result = 'good')::int AS good,
           COUNT(*) FILTER (WHERE p.last_result = 'easy')::int AS easy,
           COUNT(*) FILTER (
             WHERE p.card_id IS NOT NULL AND (
               p.last_correct IS TRUE
               OR (p.last_correct IS NULL AND p.last_result IN ('hard', 'good', 'easy'))
             )
           )::int AS cards_correct
         FROM glider_tracks t
         LEFT JOIN glider_cards c ON c.track_id = t.id AND COALESCE(c.hidden, FALSE) = FALSE
         LEFT JOIN glider_progress p ON p.card_id = c.id AND p.user_key = $1
         GROUP BY t.id, t.title, t.status, t.sort_order
         ORDER BY t.sort_order, t.title`,
        [userKey]
      );
      const { rows: topicRows } = await db.query(
        `SELECT
           tp.track_id,
           tp.id,
           tp.title,
           tp.sort_order,
           COUNT(c.id)::int AS card_count,
           COUNT(p.card_id)::int AS studied,
           COUNT(*) FILTER (
             WHERE p.card_id IS NOT NULL AND (
               p.last_correct IS TRUE
               OR (p.last_correct IS NULL AND p.last_result IN ('hard', 'good', 'easy'))
             )
           )::int AS last_correct,
           COALESCE(SUM(
             CASE
               WHEN COALESCE(p.answers_total, 0) > 0 THEN p.answers_total
               WHEN p.last_result IS NOT NULL THEN 1
               ELSE 0
             END
           ), 0)::int AS answers_total,
           COALESCE(SUM(
             CASE
               WHEN COALESCE(p.answers_total, 0) > 0 THEN p.answers_correct
               WHEN p.last_result IN ('hard', 'good', 'easy') THEN 1
               ELSE 0
             END
           ), 0)::int AS answers_correct
         FROM glider_topics tp
         LEFT JOIN glider_cards c ON c.topic_id = tp.id AND COALESCE(c.hidden, FALSE) = FALSE
         LEFT JOIN glider_progress p ON p.card_id = c.id AND p.user_key = $1
         GROUP BY tp.track_id, tp.id, tp.title, tp.sort_order
         ORDER BY tp.sort_order, tp.title`,
        [userKey]
      );
      const topicsByTrack = new Map();
      for (const row of topicRows) {
        const list = topicsByTrack.get(row.track_id) || [];
        list.push({
          id: row.id,
          title: row.title,
          sort_order: row.sort_order,
          card_count: row.card_count,
          studied: row.studied,
          // Historical totals kept for hover tooltips.
          answers_correct: row.answers_correct,
          answers_total: row.answers_total,
          // Displayed % = readiness: last answer per card only.
          correct_pct: correctPercent(row.last_correct, row.studied)
        });
        topicsByTrack.set(row.track_id, list);
      }
      return rows.map((r) => {
        const readiness = computeCourseReadiness({
          cardCount: r.card_count,
          studied: r.studied,
          cardsCorrect: r.cards_correct
        });
        return {
          id: r.id,
          title: r.title,
          status: r.status,
          card_count: r.card_count,
          studied: r.studied,
          due: r.due,
          new: Math.max(0, r.card_count - r.studied),
          again: r.again,
          hard: r.hard,
          good: r.good,
          easy: r.easy,
          cards_correct: r.cards_correct,
          readiness,
          topics: topicsByTrack.get(r.id) || []
        };
      });
    },
    async listUsers() {
      const { rows } = await db.query(
        `SELECT google_sub, email, name, picture, is_admin,
                created_at, last_login_at
         FROM glider_users
         ORDER BY lower(email), google_sub`
      );
      return rows.map((r) => ({
        google_sub: r.google_sub,
        email: r.email,
        name: r.name,
        picture: r.picture,
        is_admin: Boolean(r.is_admin),
        created_at: r.created_at,
        last_login_at: r.last_login_at
      }));
    },
    async setUserAdmin(googleSub, isAdmin) {
      const { rows } = await db.query(
        `UPDATE glider_users
         SET is_admin = $2
         WHERE google_sub = $1
         RETURNING google_sub, email, name, picture, is_admin, created_at, last_login_at`,
        [googleSub, Boolean(isAdmin)]
      );
      if (!rows[0]) return null;
      const r = rows[0];
      return {
        google_sub: r.google_sub,
        email: r.email,
        name: r.name,
        picture: r.picture,
        is_admin: Boolean(r.is_admin),
        created_at: r.created_at,
        last_login_at: r.last_login_at
      };
    },
    async getUserAdminBySub(googleSub) {
      if (!googleSub) return false;
      const { rows } = await db.query(
        `SELECT is_admin FROM glider_users WHERE google_sub = $1`,
        [googleSub]
      );
      return Boolean(rows[0]?.is_admin);
    },
    async getUserAdminByEmail(email) {
      const needle = String(email || '').trim().toLowerCase();
      if (!needle) return false;
      const { rows } = await db.query(
        `SELECT is_admin FROM glider_users WHERE lower(email) = $1 LIMIT 1`,
        [needle]
      );
      return Boolean(rows[0]?.is_admin);
    },
    async getProfileByUserKey(userKey) {
      const key = String(userKey || '').trim();
      if (!key.startsWith('g:')) return null;
      const sub = key.slice(2);
      if (!sub) return null;
      const { rows } = await db.query(
        `SELECT google_sub, email, name, picture
         FROM glider_users
         WHERE google_sub = $1`,
        [sub]
      );
      if (!rows[0]) return null;
      return {
        userKey: key,
        email: rows[0].email || '',
        name: rows[0].name || '',
        picture: rows[0].picture || null
      };
    },
    async flagCard(userKey, cardId, note = '') {
      const card = await this.getCard(cardId);
      if (!card) return null;
      const { rows } = await db.query(
        `INSERT INTO glider_card_flags (card_id, user_key, note, status)
         VALUES ($1, $2, $3, 'open')
         RETURNING id, card_id, user_key, note, status, created_at`,
        [cardId, String(userKey || '').trim(), String(note || '').trim().slice(0, 2000)]
      );
      const row = rows[0];
      return {
        ...row,
        question: card.question,
        track_id: card.track_id
      };
    },
    async unflagCard(flagId) {
      const id = String(flagId ?? '').trim();
      if (!/^\d+$/.test(id)) return null;
      const { rows } = await db.query(
        `UPDATE glider_card_flags
         SET status = 'dismissed'
         WHERE id = $1 AND status = 'open'
         RETURNING id, card_id, user_key, note, status, created_at`,
        [id]
      );
      return rows[0] || null;
    },
    async listCardFlags({ status = 'open', limit = 100 } = {}) {
      const lim = Math.max(1, Math.min(500, Number(limit) || 100));
      const params = [];
      let where = '';
      if (status) {
        params.push(String(status));
        where = `WHERE f.status = $${params.length}`;
      }
      params.push(lim);
      const { rows } = await db.query(
        `SELECT f.id, f.card_id, f.user_key, f.note, f.status, f.created_at,
                c.question, c.track_id
         FROM glider_card_flags f
         LEFT JOIN glider_cards c ON c.id = f.card_id
         ${where}
         ORDER BY f.created_at DESC
         LIMIT $${params.length}`,
        params
      );
      return rows;
    },
    async cardIdsUsedInWeek(weekStart, exceptQuizDate = null) {
      const dates = weekDateKeys(weekStart).filter((d) => d !== exceptQuizDate);
      if (!dates.length) return new Set();
      const { rows } = await db.query(
        `SELECT card_ids FROM glider_weekly_quizzes WHERE quiz_date = ANY($1::date[])`,
        [dates]
      );
      const used = new Set();
      for (const row of rows) {
        const ids = Array.isArray(row.card_ids) ? row.card_ids : [];
        for (const id of ids) used.add(String(id));
      }
      return used;
    },
    async ensureWeeklyQuiz(quizDate = activityDateKey()) {
      const day = resolvePlayableQuizDate(quizDate);
      const existing = await db.query(
        `SELECT quiz_date::text AS quiz_date, card_ids, created_at
         FROM glider_weekly_quizzes WHERE quiz_date = $1::date`,
        [day]
      );
      if (existing.rows[0]) {
        const row = existing.rows[0];
        const ids = Array.isArray(row.card_ids) ? row.card_ids.map(String) : [];
        let hasOpenEnded = false;
        if (ids.length) {
          const { rows: choiceRows } = await db.query(
            `SELECT id, choices FROM glider_cards WHERE id = ANY($1::text[])`,
            [ids]
          );
          const byId = new Map(choiceRows.map((c) => [String(c.id), c]));
          hasOpenEnded = ids.some((id) => !isMultipleChoiceCard(byId.get(id)));
        }
        if (!hasOpenEnded) {
          return {
            quiz_date: row.quiz_date,
            card_ids: ids,
            created_at: row.created_at
          };
        }
        // Non-MC deck already seeded — delete and rebuild MC-only below.
        await db.query(`DELETE FROM glider_weekly_quizzes WHERE quiz_date = $1::date`, [day]);
      }
      const week = weekStartMonday(new Date(`${day}T17:00:00Z`));
      const used = await this.cardIdsUsedInWeek(week, day);
      const { rows: cardRows } = await db.query(
        `SELECT id, track_id, topic_id, choices, COALESCE(hidden, FALSE) AS hidden
         FROM glider_cards
         WHERE track_id = ANY($1::text[])
           AND COALESCE(hidden, FALSE) = FALSE`,
        [WEEKLY_QUIZ_TRACKS.slice()]
      );
      const pool = used.size
        ? cardRows.filter((c) => !used.has(String(c.id)))
        : cardRows;
      const count = await this.getWeeklyQuizSize();
      const cardIds = pickWeeklyQuizCardIds(pool.length ? pool : cardRows, {
        count,
        tracks: WEEKLY_QUIZ_TRACKS
      });
      try {
        const inserted = await db.query(
          `INSERT INTO glider_weekly_quizzes (quiz_date, card_ids)
           VALUES ($1::date, $2::jsonb)
           ON CONFLICT (quiz_date) DO NOTHING
           RETURNING quiz_date::text AS quiz_date, card_ids, created_at`,
          [day, JSON.stringify(cardIds)]
        );
        if (inserted.rows[0]) {
          const row = inserted.rows[0];
          const ids = Array.isArray(row.card_ids) ? row.card_ids : [];
          return {
            quiz_date: row.quiz_date,
            card_ids: ids.map(String),
            created_at: row.created_at
          };
        }
      } catch (err) {
        // Race: another request inserted first — fall through to re-read.
        if (!String(err?.message || '').includes('duplicate') && err?.code !== '23505') {
          throw err;
        }
      }
      const again = await db.query(
        `SELECT quiz_date::text AS quiz_date, card_ids, created_at
         FROM glider_weekly_quizzes WHERE quiz_date = $1::date`,
        [day]
      );
      if (!again.rows[0]) throw new Error('could not create daily quiz');
      const row = again.rows[0];
      const ids = Array.isArray(row.card_ids) ? row.card_ids : [];
      return {
        quiz_date: row.quiz_date,
        card_ids: ids.map(String),
        created_at: row.created_at
      };
    },
    async weeklyQuizDayProgress(userKey, weekStart) {
      const dates = weekDateKeys(weekStart);
      const progressByDate = new Map(
        dates.map((date) => [date, { question_count: 0, answered_count: 0 }])
      );
      const { rows } = await db.query(
        `SELECT q.quiz_date::text AS quiz_date,
                COALESCE(jsonb_array_length(q.card_ids), 0)::int AS question_count,
                COUNT(a.card_id)::int AS answered_count
         FROM glider_weekly_quizzes q
         LEFT JOIN glider_weekly_quiz_answers a
           ON a.quiz_date = q.quiz_date AND a.user_key = $2
         WHERE q.quiz_date = ANY($1::date[])
         GROUP BY q.quiz_date, q.card_ids`,
        [dates, userKey]
      );
      for (const row of rows) {
        progressByDate.set(row.quiz_date, {
          question_count: Number(row.question_count) || 0,
          answered_count: Number(row.answered_count) || 0
        });
      }
      return progressByDate;
    },
    async getWeeklyQuizForUser(userKey, quizDate) {
      const day = resolvePlayableQuizDate(quizDate);
      const week = weekStartMonday(new Date(`${day}T17:00:00Z`));
      const quiz = await this.ensureWeeklyQuiz(day);
      const league = await this.weeklyQuizLeagueSummary(userKey, week);
      const previous_winners = await this.listWeeklyQuizWinners(
        previousWeekStartMonday(week),
        userKey
      );
      const progressByDate = await this.weeklyQuizDayProgress(userKey, week);
      const days = buildWeeklyQuizDayPicker({
        weekStart: week,
        selectedDate: day,
        progressByDate
      });
      if (!quiz.card_ids.length) {
        return {
          quiz_date: day,
          week_start: week,
          week_end: weekDateKeys(week)[6],
          question_count: 0,
          answered_count: 0,
          your_xp: 0,
          tracks: WEEKLY_QUIZ_TRACKS.slice(),
          cards: [],
          days,
          league,
          previous_winners
        };
      }
      const { rows: cardRows } = await db.query(
        `SELECT c.id, c.track_id, c.topic_id, c.question, c.answer, c.choices, c.figure, c.details,
                t.title AS track_title, tp.title AS topic_title
         FROM glider_cards c
         LEFT JOIN glider_tracks t ON t.id = c.track_id
         LEFT JOIN glider_topics tp ON tp.id = c.topic_id
         WHERE c.id = ANY($1::text[])`,
        [quiz.card_ids]
      );
      const byId = new Map(cardRows.map((c) => [c.id, c]));
      const { rows: answerRows } = await db.query(
        `SELECT card_id, correct, xp, choice, answered_at
         FROM glider_weekly_quiz_answers
         WHERE quiz_date = $1::date AND user_key = $2`,
        [day, userKey]
      );
      const answerByCard = new Map(answerRows.map((a) => [a.card_id, a]));
      const cards = quiz.card_ids
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((card) => {
          const answered = answerByCard.get(card.id) || null;
          const details = card.details || null;
          const hasDetails = Boolean(
            details &&
              (String(details.summary || '').trim() ||
                (Array.isArray(details.links) && details.links.length))
          );
          const base = {
            id: card.id,
            track_id: card.track_id,
            track_title: card.track_title || card.track_id,
            topic_id: card.topic_id,
            topic_title: card.topic_title || card.topic_id,
            question: card.question,
            choices: card.choices || null,
            figure: card.figure || null,
            has_details: hasDetails,
            answered: answered
              ? {
                  correct: Boolean(answered.correct),
                  xp: Number(answered.xp) || 0,
                  choice: answered.choice || '',
                  answered_at: answered.answered_at
                }
              : null
          };
          if (answered) {
            base.answer = card.answer;
            base.details = details;
          }
          return base;
        });
      const yourXp = answerRows.reduce((sum, a) => sum + (Number(a.xp) || 0), 0);
      return {
        quiz_date: day,
        week_start: week,
        week_end: weekDateKeys(week)[6],
        question_count: quiz.card_ids.length,
        answered_count: answerRows.length,
        your_xp: yourXp,
        tracks: WEEKLY_QUIZ_TRACKS.slice(),
        cards,
        days,
        league,
        previous_winners
      };
    },
    async listWeeklyQuizWinners(weekStart = previousWeekStartMonday(weekStartMonday()), viewerKey = null) {
      const week = String(weekStart || previousWeekStartMonday(weekStartMonday()));
      const { rows } = await db.query(
        `SELECT user_key, COALESCE(SUM(xp), 0)::int AS week_total
         FROM glider_weekly_quiz_activity
         WHERE week_start = $1::date
         GROUP BY user_key
         HAVING COALESCE(SUM(xp), 0) > 0
         ORDER BY week_total DESC, user_key ASC
         LIMIT 12`,
        [week]
      );
      const userKeys = rows.map((r) => r.user_key);
      const profilesByKey = new Map();
      const subs = userKeys.filter((k) => k.startsWith('g:')).map((k) => k.slice(2));
      if (subs.length) {
        const { rows: users } = await db.query(
          `SELECT google_sub, email, name, picture
           FROM glider_users
           WHERE google_sub = ANY($1::text[])`,
          [subs]
        );
        for (const u of users) {
          profilesByKey.set(`g:${u.google_sub}`, {
            userKey: `g:${u.google_sub}`,
            name: u.name,
            email: u.email,
            picture: u.picture
          });
        }
      }
      const podium = rankWeeklyQuizPodium(rows, {
        profilesByKey,
        viewerKey,
        limit: 3
      });
      const dates = weekDateKeys(week);
      return {
        week_start: week,
        week_end: dates[6],
        podium
      };
    },
    async listWeeklyQuizAdmin(quizDate) {
      const day = resolvePlayableQuizDate(quizDate);
      const week = weekStartMonday(new Date(`${day}T17:00:00Z`));
      const quiz = await this.ensureWeeklyQuiz(day);
      if (!quiz.card_ids.length) {
        const dates = weekDateKeys(week);
        return {
          quiz_date: day,
          week_start: week,
          week_end: dates[6],
          question_count: 0,
          cards: []
        };
      }
      const { rows: cardRows } = await db.query(
        `SELECT c.id, c.track_id, c.topic_id, c.question, c.answer, c.choices, c.figure, c.details,
                t.title AS track_title, tp.title AS topic_title
         FROM glider_cards c
         LEFT JOIN glider_tracks t ON t.id = c.track_id
         LEFT JOIN glider_topics tp ON tp.id = c.topic_id
         WHERE c.id = ANY($1::text[])`,
        [quiz.card_ids]
      );
      const byId = new Map(cardRows.map((c) => [c.id, c]));
      const cards = quiz.card_ids
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((card, index) => {
          const details = card.details || null;
          const hasDetails = Boolean(
            details &&
              (String(details.summary || '').trim() ||
                (Array.isArray(details.links) && details.links.length))
          );
          return {
            id: card.id,
            quiz_index: index + 1,
            track_id: card.track_id,
            track_title: card.track_title || card.track_id,
            topic_id: card.topic_id,
            topic_title: card.topic_title || card.topic_id,
            question: card.question,
            answer: card.answer,
            choices: card.choices || null,
            figure: card.figure || null,
            details,
            has_details: hasDetails
          };
        });
      const dates = weekDateKeys(week);
      return {
        quiz_date: day,
        week_start: week,
        week_end: dates[6],
        question_count: cards.length,
        cards
      };
    },
    async submitWeeklyQuizFeedback(userKey, { cardId, note = '', quizDate, weekStart } = {}) {
      const day = resolvePlayableQuizDate(quizDate || weekStart);
      const quiz = await this.ensureWeeklyQuiz(day);
      const id = String(cardId || '').trim();
      if (!id) throw new Error('cardId required');
      if (!quiz.card_ids.includes(id)) {
        throw new Error('card is not in this day’s quiz');
      }
      const answered = await db.query(
        `SELECT 1 FROM glider_weekly_quiz_answers
         WHERE quiz_date = $1::date AND user_key = $2 AND card_id = $3`,
        [day, userKey, id]
      );
      if (!answered.rows[0]) {
        throw new Error('answer this question before sending feedback');
      }
      const card = await this.getCard(id);
      if (!card) throw new Error('card not found');
      const { rows } = await db.query(
        `INSERT INTO glider_weekly_quiz_feedback
           (quiz_date, card_id, user_key, note, status)
         VALUES ($1::date, $2, $3, $4, 'open')
         RETURNING id, quiz_date::text AS quiz_date, card_id, user_key, note, status, created_at`,
        [day, id, String(userKey || '').trim(), String(note || '').trim().slice(0, 2000)]
      );
      const row = rows[0];
      return {
        ...row,
        week_start: weekStartMonday(new Date(`${day}T17:00:00Z`)),
        question: card.question,
        track_id: card.track_id,
        topic_id: card.topic_id
      };
    },
    async listWeeklyQuizFeedback({ status = 'open', limit = 100 } = {}) {
      const lim = Math.max(1, Math.min(500, Number(limit) || 100));
      const params = [];
      let where = '';
      if (status) {
        params.push(String(status));
        where = `WHERE f.status = $${params.length}`;
      }
      params.push(lim);
      const { rows } = await db.query(
        `SELECT f.id, f.quiz_date::text AS quiz_date, f.card_id, f.user_key, f.note, f.status, f.created_at,
                c.question, c.track_id, c.topic_id
         FROM glider_weekly_quiz_feedback f
         LEFT JOIN glider_cards c ON c.id = f.card_id
         ${where}
         ORDER BY f.created_at DESC
         LIMIT $${params.length}`,
        params
      );
      return rows.map((row) => ({
        ...row,
        week_start: weekStartMonday(new Date(`${row.quiz_date}T17:00:00Z`))
      }));
    },
    async resolveWeeklyQuizFeedback(feedbackId) {
      const id = Number(feedbackId);
      if (!Number.isFinite(id) || id <= 0) return null;
      const { rows } = await db.query(
        `UPDATE glider_weekly_quiz_feedback
         SET status = 'resolved'
         WHERE id = $1
         RETURNING id, quiz_date::text AS quiz_date, card_id, user_key, note, status, created_at`,
        [id]
      );
      if (!rows[0]) return null;
      const card = await this.getCard(rows[0].card_id);
      return {
        ...rows[0],
        week_start: weekStartMonday(new Date(`${rows[0].quiz_date}T17:00:00Z`)),
        question: card?.question || null,
        track_id: card?.track_id || null,
        topic_id: card?.topic_id || null
      };
    },
    async submitWeeklyQuizAnswer(userKey, { cardId, choice, correct, quizDate } = {}) {
      const day = resolvePlayableQuizDate(quizDate);
      const week = weekStartMonday(new Date(`${day}T17:00:00Z`));
      const quiz = await this.ensureWeeklyQuiz(day);
      const id = String(cardId || '').trim();
      if (!quiz.card_ids.includes(id)) {
        throw new Error('card is not in this day’s quiz');
      }
      const card = await this.getCard(id);
      if (!card) throw new Error('card not found');
      const isCorrect =
        typeof correct === 'boolean'
          ? correct
          : resolveStudyCorrect({ card, choice, correct });
      const xp = xpForCorrectness(isCorrect);
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const inserted = await client.query(
          `INSERT INTO glider_weekly_quiz_answers
             (quiz_date, user_key, card_id, correct, xp, choice)
           VALUES ($1::date, $2, $3, $4, $5, $6)
           ON CONFLICT (quiz_date, user_key, card_id) DO NOTHING
           RETURNING card_id`,
          [day, userKey, id, isCorrect, xp, String(choice ?? '').trim()]
        );
        if (!inserted.rows[0]) {
          await client.query('ROLLBACK');
          throw new Error('already answered');
        }
        await client.query(
          `INSERT INTO glider_weekly_quiz_activity (user_key, week_start, activity_date, xp)
           VALUES ($1, $2::date, $3::date, $4)
           ON CONFLICT (user_key, week_start, activity_date) DO UPDATE SET
             xp = glider_weekly_quiz_activity.xp + EXCLUDED.xp`,
          [userKey, week, day, xp]
        );
        await client.query('COMMIT');
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          /* ignore */
        }
        throw err;
      } finally {
        client.release();
      }
      const payload = await this.getWeeklyQuizForUser(userKey, day);
      return {
        correct: isCorrect,
        xp,
        answer: card.answer,
        quiz_date: day,
        your_xp: payload.your_xp,
        answered_count: payload.answered_count,
        question_count: payload.question_count,
        league: payload.league
      };
    },
    async resetWeeklyQuizScores(weekStart = weekStartMonday()) {
      const week = String(weekStart || weekStartMonday());
      const dates = weekDateKeys(week);
      const answers = await db.query(
        `WITH deleted AS (
           DELETE FROM glider_weekly_quiz_answers
           WHERE quiz_date = ANY($1::date[])
           RETURNING user_key
         )
         SELECT COUNT(*)::int AS answers_cleared,
                COUNT(DISTINCT user_key)::int AS members_cleared
         FROM deleted`,
        [dates]
      );
      const activity = await db.query(
        `WITH deleted AS (
           DELETE FROM glider_weekly_quiz_activity
           WHERE week_start = $1::date
           RETURNING 1
         )
         SELECT COUNT(*)::int AS activity_rows_cleared FROM deleted`,
        [week]
      );
      await db.query(`DELETE FROM glider_weekly_quiz_feedback WHERE quiz_date = ANY($1::date[])`, [
        dates
      ]);
      await db.query(`DELETE FROM glider_weekly_quizzes WHERE quiz_date = ANY($1::date[])`, [dates]);
      const today = activityDateKey();
      const regenerateDate = dates.includes(today) ? today : week;
      const quiz = await this.ensureWeeklyQuiz(regenerateDate);
      return {
        week_start: week,
        quiz_date: quiz.quiz_date,
        answers_cleared: answers.rows[0]?.answers_cleared || 0,
        members_cleared: answers.rows[0]?.members_cleared || 0,
        activity_rows_cleared: activity.rows[0]?.activity_rows_cleared || 0,
        question_count: quiz.card_ids.length,
        regenerated: true
      };
    },
    async weeklyQuizLeagueSummary(userKey, weekStart = weekStartMonday()) {
      const week = String(weekStart || weekStartMonday());
      const { rows } = await db.query(
        `SELECT user_key, activity_date::text AS activity_date, xp
         FROM glider_weekly_quiz_activity
         WHERE week_start = $1::date`,
        [week]
      );
      const countsByUserDate = new Map();
      for (const row of rows) {
        countsByUserDate.set(`${row.user_key}::${row.activity_date}`, Number(row.xp) || 0);
      }
      const userKeys = [...new Set(rows.map((r) => r.user_key).concat(userKey))];
      const profilesByKey = new Map();
      if (userKeys.length) {
        const subs = userKeys.filter((k) => k.startsWith('g:')).map((k) => k.slice(2));
        if (subs.length) {
          const { rows: users } = await db.query(
            `SELECT google_sub, email, name, picture
             FROM glider_users
             WHERE google_sub = ANY($1::text[])`,
            [subs]
          );
          for (const u of users) {
            profilesByKey.set(`g:${u.google_sub}`, {
              userKey: `g:${u.google_sub}`,
              name: u.name,
              email: u.email,
              picture: u.picture
            });
          }
        }
      }
      return buildWeeklyQuizLeagueSummary({
        userKey,
        weekStart: week,
        profilesByKey,
        countsByUserDate
      });
    }
  };
}

async function loadFoiBankForMemory() {
  try {
    const { readFile } = await import('node:fs/promises');
    const { fileURLToPath } = await import('node:url');
    const path = await import('node:path');
    const root = path.dirname(fileURLToPath(import.meta.url));
    const raw = await readFile(path.join(root, '..', 'content', 'foi-import', 'foi-import.json'), 'utf8');
    const data = JSON.parse(raw);
    return {
      topics: Array.isArray(data.topics) ? data.topics : [],
      cards: Array.isArray(data.cards)
        ? data.cards.map((c) => ({
            ...c,
            track_id: 'foi',
            tags: Array.isArray(c.tags) ? c.tags : ['imported', 'foi_written', 'foi']
          }))
        : []
    };
  } catch {
    return { topics: [], cards: [] };
  }
}

async function loadPrivateBankForMemory() {
  try {
    const { readFile } = await import('node:fs/promises');
    const { fileURLToPath } = await import('node:url');
    const path = await import('node:path');
    const root = path.dirname(fileURLToPath(import.meta.url));
    const raw = await readFile(
      path.join(root, '..', 'content', 'private-import', 'private-import.json'),
      'utf8'
    );
    const data = JSON.parse(raw);
    return {
      topics: Array.isArray(data.topics) ? data.topics : [],
      cards: Array.isArray(data.cards)
        ? data.cards
            .filter((c) => c?.id && c?.question && c?.answer && !String(c.answer).startsWith('[missing'))
            .map((c) => ({
              ...c,
              track_id: 'private',
              tags: Array.isArray(c.tags)
                ? c.tags
                : ['imported', 'private_written', 'private']
            }))
        : []
    };
  } catch {
    return { topics: [], cards: [] };
  }
}

export async function createStore(db) {
  if (db) return createPgStore(db);
  const seed = await loadSeedFile();
  const sessionSeed = await collectSessionSeedContent();
  for (const track of sessionSeed.tracks || []) {
    if (!track?.id) continue;
    if (!(seed.tracks || []).some((t) => t.id === track.id)) {
      seed.tracks = seed.tracks || [];
      seed.tracks.push(track);
    }
  }
  const foi = await loadFoiBankForMemory();
  const privateBank = await loadPrivateBankForMemory();
  const topicIds = new Set((seed.topics || []).map((t) => t.id));
  for (const topic of sessionSeed.topics || []) {
    if (!topic?.id || topicIds.has(topic.id)) continue;
    seed.topics.push(topic);
    topicIds.add(topic.id);
  }
  for (const topic of foi.topics) {
    if (!topic?.id || topicIds.has(topic.id)) continue;
    seed.topics.push({
      id: String(topic.id),
      track_id: 'foi',
      title: String(topic.title || topic.id),
      description: String(topic.description || ''),
      pts_ref: String(topic.pts_ref || ''),
      sort_order: Number.isFinite(Number(topic.sort_order)) ? Number(topic.sort_order) : 100
    });
    topicIds.add(topic.id);
  }
  for (const topic of privateBank.topics) {
    if (!topic?.id || topicIds.has(topic.id)) continue;
    seed.topics.push({
      id: String(topic.id),
      track_id: 'private',
      title: String(topic.title || topic.id),
      description: String(topic.description || ''),
      pts_ref: String(topic.pts_ref || ''),
      sort_order: Number.isFinite(Number(topic.sort_order)) ? Number(topic.sort_order) : 100
    });
    topicIds.add(topic.id);
  }
  const cardIds = new Set((seed.cards || []).map((c) => c.id));
  for (const card of sessionSeed.cards || []) {
    if (!card?.id || cardIds.has(card.id)) continue;
    seed.cards.push(card);
    cardIds.add(card.id);
  }
  for (const card of foi.cards) {
    if (!card?.id || cardIds.has(card.id)) continue;
    seed.cards.push(card);
    cardIds.add(card.id);
  }
  for (const card of privateBank.cards) {
    if (!card?.id || cardIds.has(card.id)) continue;
    seed.cards.push(card);
    cardIds.add(card.id);
  }
  const detailRows = await loadCardDetails();
  const byId = new Map(
    detailRows
      .map((row) => [String(row.card_id || ''), normalizeCardDetails(row)])
      .filter(([id, details]) => id && details)
  );
  const figureRows = await loadCardFigures();
  const figureById = new Map(
    figureRows
      .map((row) => [String(row.card_id || ''), normalizeCardFigure(row)])
      .filter(([id, figure]) => id && figure)
  );
  for (const card of seed.cards || []) {
    if (byId.has(card.id)) card.details = byId.get(card.id);
    if (figureById.has(card.id)) card.figure = figureById.get(card.id);
  }
  try {
    const quizzes = await loadLessonQuizContent();
    seed.tracks = seed.tracks || [];
    seed.topics = seed.topics || [];
    seed.cards = seed.cards || [];
    if (!seed.tracks.some((track) => track.id === quizzes.track.id)) seed.tracks.push(quizzes.track);
    const topicIdsNow = new Set(seed.topics.map((topic) => topic.id));
    for (const topic of quizzes.topics) {
      if (!topicIdsNow.has(topic.id)) seed.topics.push(topic);
    }
    const cardIdsNow = new Set(seed.cards.map((card) => card.id));
    for (const card of quizzes.cards) {
      if (!cardIdsNow.has(card.id)) seed.cards.push({ ...card });
    }
  } catch (error) {
    console.warn('[glider-training] lesson quizzes not loaded:', error?.message || error);
  }
  console.warn('[glider-training] using in-memory seed store (no DATABASE_URL)');
  return createMemoryStore(seed);
}

export function parseImportPayload(body) {
  const trackId = String(body.track_id || body.track || '').trim();
  if (!['private', 'cfi_g', 'commercial', 'common', 'aircraft_233', 'foi'].includes(trackId)) {
    throw new Error('track_id must be one of: private, cfi_g, commercial, common, aircraft_233, foi');
  }
  let rows = body.cards || body.rows || [];
  if (typeof body.csv === 'string' && body.csv.trim()) {
    rows = parseCsv(body.csv);
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Provide cards[] or csv with question,answer columns');
  }
  const normalized = rows.map((r, i) => {
    const question = String(r.question || r.q || '').trim();
    const answer = String(r.answer || r.a || '').trim();
    if (!question || !answer) {
      throw new Error(`Row ${i + 1} missing question or answer`);
    }
    return {
      id: r.id ? String(r.id) : undefined,
      topic_id: r.topic_id ? String(r.topic_id) : undefined,
      topic_title: r.topic || r.topic_title || undefined,
      question,
      answer,
      choices: Array.isArray(r.choices) ? r.choices : null,
      source: r.source || '',
      tags: Array.isArray(r.tags) ? r.tags : ['imported']
    };
  });
  const topics = Array.isArray(body.topics)
    ? body.topics
        .filter((t) => t && t.id)
        .map((t) => ({
          id: String(t.id),
          track_id: t.track_id ? String(t.track_id) : trackId,
          title: String(t.title || t.id),
          description: String(t.description || ''),
          pts_ref: String(t.pts_ref || ''),
          sort_order: Number.isFinite(Number(t.sort_order)) ? Number(t.sort_order) : 100
        }))
    : [];
  return {
    trackId,
    topicTitle: body.topic_title || body.topic || 'Imported deck',
    rows: normalized,
    filename: body.filename || '',
    note: body.note || '',
    topics
  };
}

function parseCsv(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim());
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const qIdx = headers.indexOf('question') >= 0 ? headers.indexOf('question') : headers.indexOf('q');
  const aIdx =
    headers.indexOf('answer') >= 0
      ? headers.indexOf('answer')
      : headers.indexOf('correct answer') >= 0
        ? headers.indexOf('correct answer')
        : headers.indexOf('a');
  const topicIdx = headers.indexOf('topic');
  const idIdx = headers.indexOf('id');
  const choiceA = headers.indexOf('choice a');
  const choiceB = headers.indexOf('choice b');
  const choiceC = headers.indexOf('choice c');
  const choiceD = headers.indexOf('choice d');
  const answerKeyIdx = headers.indexOf('answer key');
  const sourceIdx = headers.indexOf('source pdf') >= 0 ? headers.indexOf('source pdf') : headers.indexOf('source');
  if (qIdx < 0 || aIdx < 0) throw new Error('CSV needs question,answer headers');
  return lines.slice(1).map((line) => {
    const cols = splitCsvLine(line);
    const choices = [choiceA, choiceB, choiceC, choiceD]
      .filter((idx) => idx >= 0)
      .map((idx) => String(cols[idx] || '').trim())
      .filter(Boolean);
    let answer = cols[aIdx];
    if ((!answer || !String(answer).trim()) && answerKeyIdx >= 0 && choices.length) {
      const key = String(cols[answerKeyIdx] || '')
        .trim()
        .toUpperCase();
      const map = { A: 0, B: 1, C: 2, D: 3 };
      if (map[key] != null && choices[map[key]]) answer = choices[map[key]];
    }
    return {
      id: idIdx >= 0 ? cols[idIdx] : undefined,
      topic_title: topicIdx >= 0 ? cols[topicIdx] : undefined,
      question: cols[qIdx],
      answer,
      choices: choices.length ? choices : null,
      source: sourceIdx >= 0 ? cols[sourceIdx] : undefined
    };
  });
}

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
