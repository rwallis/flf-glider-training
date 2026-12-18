import assert from 'node:assert/strict';
import test from 'node:test';
import {
  nextProgress,
  normalizeCardPatch,
  normalizeStudySchedule,
  parseImportPayload,
  createMemoryStore,
  activityDateKey,
  displayNameFromProfile,
  resolveStudyCorrect,
  progressLooksMissed,
  progressLooksWeak,
  progressLooksDifficult,
  easyProgressDuePatch,
  isEasyLastProgress,
  xpForCorrectness,
  correctPercent,
  computeCourseReadiness,
  weekStartMonday,
  weekDateKeys,
  previousWeekStartMonday,
  resolvePlayableQuizDate,
  normalizeQuizDate,
  buildWeeklyQuizDayPicker,
  rankWeeklyQuizPodium,
  pickWeeklyQuizCardIds,
  isMultipleChoiceCard,
  normalizeWeeklyQuizSize,
  WEEKLY_QUIZ_TRACKS,
  DEFAULT_STUDY_SCHEDULE
} from './src/store.js';
import { loadCardDetails, normalizeCardDetails, planCardSeedWrites } from './src/seed.js';

test('nextProgress again schedules soon and lowers ease', () => {
  const prev = { ease: 2.5, interval_days: 5, reps: 3, lapses: 0 };
  const out = nextProgress(prev, 'again');
  assert.equal(out.reps, 0);
  assert.equal(out.lapses, 1);
  assert.ok(out.ease < 2.5);
  assert.ok(new Date(out.due_at) - Date.now() < 15 * 60 * 1000);
});

test('nextProgress uses grade schedule defaults', () => {
  const hard = nextProgress(null, 'hard');
  assert.equal(hard.reps, 1);
  assert.ok(Math.abs(hard.interval_days - 1) < 0.001);
  const dueHard = new Date(hard.due_at) - Date.now();
  assert.ok(dueHard > 20 * 60 * 60 * 1000 && dueHard < 26 * 60 * 60 * 1000);

  const good = nextProgress(null, 'good');
  assert.ok(Math.abs(good.interval_days - 7) < 0.001);

  const easy = nextProgress(null, 'easy');
  assert.equal(new Date(easy.due_at).getUTCFullYear(), 9999);

  const custom = nextProgress(null, 'good', {
    ...DEFAULT_STUDY_SCHEDULE,
    good: { value: 2, unit: 'hours' }
  });
  const dueCustom = new Date(custom.due_at) - Date.now();
  assert.ok(dueCustom > 90 * 60 * 1000 && dueCustom < 150 * 60 * 1000);
});

test('normalizeStudySchedule fills defaults and accepts never', () => {
  const s = normalizeStudySchedule({ easy: { unit: 'never' }, hard: { value: 3, unit: 'days' } });
  assert.equal(s.again.unit, 'minutes');
  assert.equal(s.again.value, 10);
  assert.equal(s.hard.value, 3);
  assert.equal(s.easy.unit, 'never');
});

test('memory store persists study schedule', async () => {
  const store = createMemoryStore({ tracks: [], topics: [], cards: [] });
  const saved = await store.setStudySchedule({
    again: { value: 5, unit: 'minutes' },
    hard: { value: 2, unit: 'days' },
    good: { value: 14, unit: 'days' },
    easy: { value: 0, unit: 'never' }
  });
  assert.equal(saved.again.value, 5);
  const got = await store.getStudySchedule();
  assert.equal(got.good.value, 14);
});

test('flagCard stores open flags for review', async () => {
  const store = createMemoryStore({
    tracks: [{ id: 'private', title: 'Private', sort_order: 1, status: 'ready' }],
    topics: [{ id: 't1', track_id: 'private', title: 'T', sort_order: 1 }],
    cards: [
      {
        id: 'c1',
        track_id: 'private',
        topic_id: 't1',
        question: 'Q?',
        answer: 'A',
        choices: ['A', 'B', 'C']
      }
    ]
  });
  const flag = await store.flagCard('g:newuser', 'c1', 'wrong answer');
  assert.equal(flag.card_id, 'c1');
  assert.equal(flag.note, 'wrong answer');
  const flags = await store.listCardFlags({ status: 'open' });
  assert.equal(flags.length, 1);
  const dismissed = await store.unflagCard(flag.id);
  assert.equal(dismissed.status, 'dismissed');
  const stillOpen = await store.listCardFlags({ status: 'open' });
  assert.equal(stillOpen.length, 0);
  assert.equal(await store.unflagCard(flag.id), null);
});

test('parseImportPayload accepts csv', () => {
  const parsed = parseImportPayload({
    track_id: 'cfi_g',
    topic_title: 'FOI',
    csv: 'question,answer\nWhat is rote?,Memorizing facts\n'
  });
  assert.equal(parsed.trackId, 'cfi_g');
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].question, 'What is rote?');
});

test('parseImportPayload accepts commercial written MC csv', () => {
  const parsed = parseImportPayload({
    track_id: 'commercial',
    topic_title: 'Written',
    csv:
      'Question,Choice A,Choice B,Choice C,Answer Key,Correct Answer\n' +
      'When is NTSB notice required?,landing gear,engine fail,structure strength,C,structure strength\n'
  });
  assert.equal(parsed.rows.length, 1);
  assert.deepEqual(parsed.rows[0].choices, ['landing gear', 'engine fail', 'structure strength']);
  assert.equal(parsed.rows[0].answer, 'structure strength');
});

test('parseImportPayload rejects bad track', () => {
  assert.throws(() => parseImportPayload({ track_id: 'nope', cards: [{ question: 'q', answer: 'a' }] }));
});

test('normalizeCardPatch requires non-empty question/answer when provided', () => {
  assert.throws(() => normalizeCardPatch({ question: '  ' }));
  const patch = normalizeCardPatch({
    question: ' Updated Q ',
    answer: ' Updated A ',
    choices: ['A', 'B', '']
  });
  assert.equal(patch.question, 'Updated Q');
  assert.equal(patch.answer, 'Updated A');
  assert.deepEqual(patch.choices, ['A', 'B']);
});

test('memory store updateCard edits question answer and choices', async () => {
  const store = createMemoryStore({
    tracks: [{ id: 'cfi_g', title: 'CFI-G', sort_order: 1, status: 'ready' }],
    topics: [],
    cards: [{
      id: 'c1',
      track_id: 'cfi_g',
      topic_id: 't1',
      question: 'Old Q',
      answer: 'Old A',
      choices: ['Old A', 'Wrong'],
      source: 'stub'
    }]
  });
  const updated = await store.updateCard('c1', {
    question: 'New Q',
    answer: 'New A',
    choices: ['New A', 'Wrong']
  });
  assert.equal(updated.question, 'New Q');
  assert.equal(updated.answer, 'New A');
  assert.deepEqual(updated.choices, ['New A', 'Wrong']);
  const got = await store.getCard('c1');
  assert.equal(got.question, 'New Q');
});

test('memory store updateCard can move course and topic', async () => {
  const store = createMemoryStore({
    tracks: [
      { id: 'cfi_g', title: 'CFI-G', sort_order: 1, status: 'ready' },
      { id: 'foi', title: 'FOI', sort_order: 2, status: 'ready' }
    ],
    topics: [
      { id: 'cfi_t1', track_id: 'cfi_g', title: 'Old topic' },
      { id: 'foi_1', track_id: 'foi', title: 'Learning' }
    ],
    cards: [{
      id: 'c1',
      track_id: 'cfi_g',
      topic_id: 'cfi_t1',
      question: 'Q',
      answer: 'A'
    }]
  });
  const updated = await store.updateCard('c1', { track_id: 'foi', topic_id: 'foi_1' });
  assert.equal(updated.track_id, 'foi');
  assert.equal(updated.topic_id, 'foi_1');
  await assert.rejects(
    () => store.updateCard('c1', { track_id: 'foi', topic_id: 'cfi_t1' }),
    /not in course/
  );
});

test('normalizeCardPatch and updateCard persist manual details', async () => {
  const patch = normalizeCardPatch({
    details: {
      summary: ' Teach rollout aileron drag. ',
      links: [{ label: 'PHAK', url: 'https://www.faa.gov/phak' }, { label: 'bad', url: 'ftp://x' }]
    }
  });
  assert.equal(patch.details.summary, 'Teach rollout aileron drag.');
  assert.equal(patch.details.source, 'manual');
  assert.equal(patch.details.links.length, 1);
  assert.throws(() => normalizeCardPatch({ details: { summary: '', links: [] } }));

  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [{
      id: 'c1',
      track_id: 'cfi_g',
      topic_id: 't1',
      question: 'Q',
      answer: 'A',
      details: null
    }]
  });
  const updated = await store.updateCard('c1', {
    details: {
      summary: 'Manual note',
      links: [{ label: 'AIM', url: 'https://www.faa.gov/aim' }]
    }
  });
  assert.equal(updated.details.summary, 'Manual note');
  assert.equal(updated.details.source, 'manual');
  assert.equal(updated.details.links[0].label, 'AIM');
});

test('memory store listCards supports q hasFigure track and limit', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [
      {
        id: 'a',
        track_id: 'cfi_g',
        topic_id: 'stalls',
        question: 'What causes a stall?',
        answer: 'Critical AOA',
        figure: { number: 1, url: '/figures/cfi-g/01.png' }
      },
      {
        id: 'b',
        track_id: 'cfi_g',
        topic_id: 'weather',
        question: 'What is virga?',
        answer: 'Precip that evaporates',
        figure: null
      },
      {
        id: 'c',
        track_id: 'commercial',
        topic_id: 'regs',
        question: 'NTSB notification?',
        answer: 'Substantial damage',
        figure: { number: 2, url: '/figures/commercial/02.png' }
      }
    ]
  });
  const byQ = await store.listCards({ q: 'stall' });
  assert.equal(byQ.length, 1);
  assert.equal(byQ[0].id, 'a');
  const figs = await store.listCards({ hasFigure: true, trackId: 'cfi_g' });
  assert.equal(figs.length, 1);
  assert.equal(figs[0].id, 'a');
  const limited = await store.listCards({ limit: 1 });
  assert.equal(limited.length, 1);
});

test('activityDateKey returns YYYY-MM-DD', () => {
  assert.match(activityDateKey(new Date('2026-10-14T12:00:00Z')), /^\d{4}-\d{2}-\d{2}$/);
});

test('displayNameFromProfile prefers first name', () => {
  assert.equal(displayNameFromProfile({ name: 'Ron Wallis', email: 'ron@example.com' }), 'Ron');
});

test('leagueSummary tracks daily answers across users', async () => {
  const store = createMemoryStore({
    tracks: [{ id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' }],
    topics: [],
    cards: []
  });
  await store.setUserProfile({ userKey: 'g:you', name: 'You Person', email: 'you@x.com' });
  await store.setUserProfile({ userKey: 'g:peer', name: 'Pat Pilot', email: 'pat@x.com' });
  await store.recordAnswer('g:you', 2);
  await store.recordAnswer('g:you', 1);
  await store.recordAnswer('g:peer', 2);
  const summary = await store.leagueSummary('g:you', { days: 7 });
  assert.equal(summary.you.today, 3);
  assert.equal(summary.you.week_total, 3);
  assert.equal(summary.you.display_name, 'You');
  assert.ok(summary.chart.some((p) => p.display_name === 'Pat'));
  assert.ok(summary.leaderboard[0].today >= 1);
});

test('xpForCorrectness awards 2 for correct and 1 for wrong', () => {
  assert.equal(xpForCorrectness(true), 2);
  assert.equal(xpForCorrectness(false), 1);
});

test('resolveStudyCorrect uses choice match then grade fallback', () => {
  const card = { answer: 'stability.' };
  assert.equal(resolveStudyCorrect({ card, choice: 'stability' }), true);
  assert.equal(resolveStudyCorrect({ card, choice: 'controllability' }), false);
  assert.equal(resolveStudyCorrect({ card, grade: 'again' }), false);
  assert.equal(resolveStudyCorrect({ card, grade: 'good' }), true);
});

test('progressLooksMissed uses last_correct then legacy Again', () => {
  assert.equal(progressLooksMissed(null), false);
  assert.equal(progressLooksMissed({}), false);
  assert.equal(progressLooksMissed({ last_correct: false }), true);
  assert.equal(progressLooksMissed({ last_correct: true }), false);
  assert.equal(progressLooksMissed({ last_correct: true, last_result: 'again' }), false);
  assert.equal(progressLooksMissed({ last_result: 'again' }), true);
  assert.equal(progressLooksMissed({ last_result: 'good' }), false);
});

test('progressLooksWeak is missed_count > correct_count', () => {
  assert.equal(progressLooksWeak(null), false);
  assert.equal(progressLooksWeak({}), false);
  assert.equal(progressLooksWeak({ missed_count: 0, correct_count: 0 }), false);
  assert.equal(progressLooksWeak({ missed_count: 1, correct_count: 0 }), true);
  assert.equal(progressLooksWeak({ missed_count: 2, correct_count: 2 }), false);
  assert.equal(progressLooksWeak({ missed_count: 3, correct_count: 1 }), true);
  assert.equal(progressLooksWeak({ lapses: 5, ease: 1.5 }), false);
});

test('progressLooksDifficult is missed_count > 2', () => {
  assert.equal(progressLooksDifficult(null), false);
  assert.equal(progressLooksDifficult({ missed_count: 2 }), false);
  assert.equal(progressLooksDifficult({ missed_count: 3 }), true);
  assert.equal(progressLooksDifficult({ missed_count: 0, correct_count: 10 }), false);
});

test('upsertProgress increments missed_count and correct_count from resolveStudyCorrect path', async () => {
  const store = createMemoryStore({
    tracks: [{ id: 'foi', title: 'FOI' }],
    topics: [{ id: 'foi_1', track_id: 'foi', title: 'Learning' }],
    cards: [
      { id: 'c1', track_id: 'foi', topic_id: 'foi_1', question: 'Q1', answer: 'A', choices: ['A', 'B'] }
    ]
  });
  const wrong = await store.upsertProgress('u1', 'c1', nextProgress(null, 'again'), { correct: false });
  assert.equal(wrong.missed_count, 1);
  assert.equal(wrong.correct_count, 0);
  const right = await store.upsertProgress('u1', 'c1', nextProgress(wrong, 'good'), { correct: true });
  assert.equal(right.missed_count, 1);
  assert.equal(right.correct_count, 1);
  const wrongAgain = await store.upsertProgress('u1', 'c1', nextProgress(right, 'again'), { correct: false });
  assert.equal(wrongAgain.missed_count, 2);
  assert.equal(wrongAgain.correct_count, 1);
  assert.equal(progressLooksWeak(wrongAgain), true);
  assert.equal(progressLooksDifficult(wrongAgain), false);
  const thirdMiss = await store.upsertProgress('u1', 'c1', nextProgress(wrongAgain, 'again'), { correct: false });
  assert.equal(thirdMiss.missed_count, 3);
  assert.equal(progressLooksDifficult(thirdMiss), true);
});

test('memory store Weak and Difficult decks use study counts', async () => {
  const store = createMemoryStore({
    tracks: [{ id: 'foi', title: 'FOI' }],
    topics: [{ id: 'foi_1', track_id: 'foi', title: 'Learning' }],
    cards: [
      { id: 'c1', track_id: 'foi', topic_id: 'foi_1', question: 'Q1', answer: 'A', choices: ['A', 'B'] },
      { id: 'c2', track_id: 'foi', topic_id: 'foi_1', question: 'Q2', answer: 'A', choices: ['A', 'B'] },
      { id: 'c3', track_id: 'foi', topic_id: 'foi_1', question: 'Q3', answer: 'A', choices: ['A', 'B'] },
      { id: 'c4', track_id: 'foi', topic_id: 'foi_1', question: 'Q4', answer: 'A', choices: ['A', 'B'] }
    ]
  });
  // c1: more misses than corrects → weak (not yet difficult)
  await store.upsertProgress('u1', 'c1', nextProgress(null, 'again'), { correct: false });
  await store.upsertProgress('u1', 'c1', nextProgress(null, 'again'), { correct: false });
  await store.upsertProgress('u1', 'c1', nextProgress(null, 'good'), { correct: true });
  // c2: three misses → weak + difficult
  await store.upsertProgress('u1', 'c2', nextProgress(null, 'again'), { correct: false });
  await store.upsertProgress('u1', 'c2', nextProgress(null, 'again'), { correct: false });
  await store.upsertProgress('u1', 'c2', nextProgress(null, 'again'), { correct: false });
  // c3: equal misses/corrects → neither; old weak rule (lapses) must not apply
  let p3 = await store.upsertProgress('u1', 'c3', nextProgress(null, 'again'), { correct: false });
  p3 = await store.upsertProgress('u1', 'c3', nextProgress(p3, 'good'), { correct: true });
  assert.ok(p3.lapses >= 1);
  // c4: unanswered
  const progress = await store.getProgress('u1');
  const byCard = new Map(progress.map((p) => [p.card_id, p]));
  const cards = await store.listCards({ trackId: 'foi' });
  const weak = cards.filter((c) => progressLooksWeak(byCard.get(c.id))).map((c) => c.id);
  const difficult = cards.filter((c) => progressLooksDifficult(byCard.get(c.id))).map((c) => c.id);
  assert.deepEqual(weak, ['c1', 'c2']);
  assert.deepEqual(difficult, ['c2']);
});

test('resetEasyLastCardsToDue makes Easy-last cards Due for all users', async () => {
  const far = '9999-12-31T00:00:00.000Z';
  const store = createMemoryStore({
    tracks: [{ id: 'foi', title: 'FOI' }],
    topics: [{ id: 'foi_1', track_id: 'foi', title: 'Learning' }],
    cards: [
      { id: 'c1', track_id: 'foi', topic_id: 'foi_1', question: 'Q1', answer: 'A' },
      { id: 'c2', track_id: 'foi', topic_id: 'foi_1', question: 'Q2', answer: 'A' },
      { id: 'c3', track_id: 'foi', topic_id: 'foi_1', question: 'Q3', answer: 'A' }
    ]
  });
  const now = new Date('2026-11-13T17:00:00.000Z');
  await store.upsertProgress('u1', 'c1', { ...nextProgress(null, 'easy'), due_at: far }, { correct: true });
  await store.upsertProgress('u2', 'c2', { ...nextProgress(null, 'easy'), due_at: far }, { correct: true });
  await store.upsertProgress('u1', 'c3', nextProgress(null, 'good'), { correct: true });

  assert.equal(isEasyLastProgress(await store.getProgressOne('u1', 'c1')), true);
  assert.equal(isEasyLastProgress(await store.getProgressOne('u1', 'c3')), false);

  const result = await store.resetEasyLastCardsToDue({ now });
  assert.equal(result.scope, 'all_users');
  assert.equal(result.updated, 2);
  assert.equal(easyProgressDuePatch(now).due_at, now.toISOString());

  const p1 = await store.getProgressOne('u1', 'c1');
  const p2 = await store.getProgressOne('u2', 'c2');
  const p3 = await store.getProgressOne('u1', 'c3');
  assert.equal(p1.last_result, 'easy');
  assert.equal(p1.due_at, now.toISOString());
  assert.equal(p2.due_at, now.toISOString());
  assert.notEqual(p3.due_at, now.toISOString());
  assert.ok(new Date(p1.due_at).getTime() <= now.getTime());
});

test('memory store Missed deck is last wrong answers only', async () => {
  const store = createMemoryStore({
    tracks: [{ id: 'foi', title: 'FOI' }],
    topics: [{ id: 'foi_1', track_id: 'foi', title: 'Learning' }],
    cards: [
      { id: 'c1', track_id: 'foi', topic_id: 'foi_1', question: 'Q1', answer: 'A', choices: ['A', 'B'] },
      { id: 'c2', track_id: 'foi', topic_id: 'foi_1', question: 'Q2', answer: 'A', choices: ['A', 'B'] },
      { id: 'c3', track_id: 'foi', topic_id: 'foi_1', question: 'Q3', answer: 'A', choices: ['A', 'B'] }
    ]
  });
  await store.upsertProgress('u1', 'c1', nextProgress(null, 'again'), { correct: false });
  await store.upsertProgress('u1', 'c2', nextProgress(null, 'good'), { correct: true });
  // unanswered c3
  const progress = await store.getProgress('u1');
  const byCard = new Map(progress.map((p) => [p.card_id, p]));
  const cards = await store.listCards({ trackId: 'foi' });
  const missed = cards.filter((c) => progressLooksMissed(byCard.get(c.id)));
  assert.deepEqual(missed.map((c) => c.id), ['c1']);
});

test('correctPercent rounds answer accuracy', () => {
  assert.equal(correctPercent(0, 0), null);
  assert.equal(correctPercent(1, 2), 50);
  assert.equal(correctPercent(2, 3), 67);
});

test('normalizeCardDetails keeps summary and https links only', () => {
  const details = normalizeCardDetails({
    summary: '  NTSB notification rules.  ',
    links: [
      { label: 'Part 830', url: 'https://www.ecfr.gov/current/title-49/subtitle-B/chapter-VIII/part-830' },
      { label: 'bad', url: 'javascript:alert(1)' },
      { title: 'NTSB report', url: 'https://www.ntsb.gov/Pages/Report.aspx' }
    ]
  });
  assert.equal(details.summary, 'NTSB notification rules.');
  assert.equal(details.links.length, 2);
  assert.equal(details.links[0].label, 'Part 830');
  assert.equal(details.links[1].label, 'NTSB report');
});

test('computeCourseReadiness requires full coverage and 80% score', () => {
  const halfDeck = computeCourseReadiness({
    cardCount: 100,
    studied: 50,
    cardsCorrect: 50
  });
  assert.equal(halfDeck.coverage_pct, 50);
  assert.equal(halfDeck.accuracy_pct, 100);
  assert.equal(halfDeck.readiness_pct, 50);
  assert.equal(halfDeck.ready, false);
  assert.equal(halfDeck.blocker, 'coverage');

  const weakFull = computeCourseReadiness({
    cardCount: 10,
    studied: 10,
    cardsCorrect: 7
  });
  assert.equal(weakFull.accuracy_pct, 70);
  assert.equal(weakFull.ready, false);
  assert.equal(weakFull.blocker, 'accuracy');
  assert.ok(weakFull.readiness_pct < 100);

  const ready = computeCourseReadiness({
    cardCount: 10,
    studied: 10,
    cardsCorrect: 8
  });
  assert.equal(ready.ready, true);
  assert.equal(ready.readiness_pct, 100);
  assert.equal(ready.blocker, null);
});

test('progressByTrack topic percent uses last answer; hover keeps history', async () => {
  const store = createMemoryStore({
    tracks: [{ id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' }],
    topics: [
      { id: 'comm_weather', track_id: 'commercial', title: 'Weather', sort_order: 10 },
      { id: 'comm_aero', track_id: 'commercial', title: 'Principles of flight', sort_order: 20 }
    ],
    cards: [
      { id: 'c1', track_id: 'commercial', topic_id: 'comm_weather', question: 'Q1', answer: 'A1' },
      { id: 'c2', track_id: 'commercial', topic_id: 'comm_weather', question: 'Q2', answer: 'A2' },
      { id: 'c3', track_id: 'commercial', topic_id: 'comm_aero', question: 'Q3', answer: 'A3' }
    ]
  });
  await store.upsertProgress('u1', 'c1', nextProgress(null, 'again'), { correct: false });
  await store.upsertProgress('u1', 'c1', nextProgress(null, 'good'), { correct: true });
  await store.upsertProgress('u1', 'c2', nextProgress(null, 'again'), { correct: false });
  await store.upsertProgress('u1', 'c3', nextProgress(null, 'easy'), { correct: true });
  const rows = await store.progressByTrack('u1');
  assert.equal(rows.length, 1);
  const weather = rows[0].topics.find((t) => t.id === 'comm_weather');
  const aero = rows[0].topics.find((t) => t.id === 'comm_aero');
  // Hover history still counts every graded attempt on the topic.
  assert.equal(weather.answers_total, 3);
  assert.equal(weather.answers_correct, 1);
  // Displayed % uses last answer per card only (c1 correct, c2 wrong → 50%).
  assert.equal(weather.correct_pct, 50);
  assert.equal(aero.correct_pct, 100);
  assert.equal(rows[0].readiness.coverage_pct, 100);
  assert.equal(rows[0].readiness.accuracy_pct, 67);
  assert.equal(rows[0].readiness.ready, false);
});

function storedCard(overrides) {
  return {
    id: 'card',
    track_id: 'foi',
    topic_id: 'foi_learning',
    question: 'Q',
    answer: 'A',
    choices: ['A', 'B'],
    source: '',
    tags: [],
    details: null,
    figure: null,
    ...overrides
  };
}

test('planCardSeedWrites leaves matching details and topics unread for update', async () => {
  const rows = await loadCardDetails();
  const sample = rows.filter((row) => String(row.summary || '').trim());
  const existing = sample.map((row) =>
    storedCard({
      id: row.card_id,
      details: normalizeCardDetails(row)
    })
  );
  const plan = planCardSeedWrites({
    existing,
    detailRows: sample,
    topicRemaps: [
      { id: sample[0].card_id, trackId: 'foi', topicId: 'foi_learning' },
      { id: sample[1].card_id, trackId: 'foi', topicId: 'foi_other' }
    ]
  });
  assert.equal(plan.detailUpdates.length, 0);
  assert.deepEqual(plan.topicUpdates, [{ id: sample[1].card_id, topic_id: 'foi_other' }]);

  existing[0] = storedCard({
    id: sample[0].card_id,
    details: { summary: 'Different note', links: [] }
  });
  const changed = planCardSeedWrites({ existing, detailRows: sample });
  assert.deepEqual(
    changed.detailUpdates.map((row) => row.id),
    [sample[0].card_id]
  );
});

test('planCardSeedWrites keeps manual details and skips unchanged cards', () => {
  const manual = planCardSeedWrites({
    existing: [
      storedCard({
        id: 'edited',
        details: { summary: 'Instructor edit', links: [], source: 'manual' }
      })
    ],
    detailRows: [{ card_id: 'edited', summary: 'File version' }]
  });
  assert.equal(manual.detailUpdates.length, 0);

  const same = planCardSeedWrites({
    existing: [
      storedCard({
        id: 'foi_written_1',
        question: 'Q',
        answer: 'A',
        choices: ['A'],
        source: 'FOI written · IMG_0002.pdf',
        tags: ['imported', 'foi_written', 'multiple_choice', 'foi']
      }),
      storedCard({
        id: 'a233_vs',
        track_id: 'common',
        topic_id: 'speeds',
        question: 'Vs',
        answer: '40',
        choices: ['40', '45'],
        source: '',
        tags: ['examiner']
      })
    ],
    foiCards: [
      {
        id: 'foi_written_1',
        topic_id: 'foi_learning',
        question: 'Q',
        answer: 'A',
        choices: ['A'],
        source: 'FOI written · IMG_0002.pdf',
        tags: ['imported', 'foi_written', 'multiple_choice', 'foi']
      },
      {
        id: 'foi_written_2',
        topic_id: 'foi_learning',
        question: 'Q2',
        answer: 'B',
        choices: ['B']
      }
    ],
    seedCards: [
      {
        id: 'a233_vs',
        track_id: 'common',
        topic_id: 'speeds',
        question: 'Vs',
        answer: '40',
        choices: ['40', '45'],
        source: '',
        tags: ['examiner']
      }
    ]
  });
  assert.deepEqual(
    same.inserts.map((row) => row.id),
    ['foi_written_2']
  );
  assert.equal(same.refreshes.length, 0);

  const refreshed = planCardSeedWrites({
    existing: [
      storedCard({
        id: 'a233_vs',
        track_id: 'common',
        topic_id: 'speeds',
        question: 'Vs',
        answer: '39',
        choices: ['40', '45'],
        source: '',
        tags: ['examiner']
      })
    ],
    seedCards: [
      {
        id: 'a233_vs',
        track_id: 'common',
        topic_id: 'speeds',
        question: 'Vs',
        answer: '40',
        choices: ['40', '45'],
        source: '',
        tags: ['examiner']
      }
    ]
  });
  assert.equal(refreshed.refreshes.length, 1);
  assert.equal(refreshed.inserts.length, 0);
});

test('normalizeWeeklyQuizSize clamps to 1–100', () => {
  assert.equal(normalizeWeeklyQuizSize(20), 20);
  assert.equal(normalizeWeeklyQuizSize(0), 1);
  assert.equal(normalizeWeeklyQuizSize(999), 100);
  assert.equal(normalizeWeeklyQuizSize('15'), 15);
  assert.equal(normalizeWeeklyQuizSize('nope'), 20);
});

test('memory store resetWeeklyQuizScores clears scores and regenerates today’s quiz', async () => {
  const store = createMemoryStore({
    tracks: [
      { id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' },
      { id: 'cfi_g', title: 'CFI-G', sort_order: 2, status: 'ready' }
    ],
    topics: [
      { id: 'comm_a', track_id: 'commercial', title: 'Weather' },
      { id: 'cfi_a', track_id: 'cfi_g', title: 'FOI' }
    ],
    cards: Array.from({ length: 8 }, (_, i) => ({
      id: `c${i}`,
      track_id: i % 2 === 0 ? 'commercial' : 'cfi_g',
      topic_id: i % 2 === 0 ? 'comm_a' : 'cfi_a',
      question: `Q${i}`,
      answer: 'A',
      choices: ['A', 'B']
    }))
  });
  await store.setWeeklyQuizSize(4);
  const quiz = await store.getWeeklyQuizForUser('u1');
  assert.equal(quiz.question_count, 4);
  assert.equal(quiz.quiz_date, activityDateKey());
  const beforeIds = quiz.cards.map((c) => c.id).join(',');
  await store.submitWeeklyQuizAnswer('u1', {
    cardId: quiz.cards[0].id,
    choice: 'A',
    quizDate: quiz.quiz_date
  });
  await store.submitWeeklyQuizAnswer('u2', {
    cardId: quiz.cards[0].id,
    choice: 'B',
    quizDate: quiz.quiz_date
  });
  assert.equal((await store.getWeeklyQuizForUser('u1')).answered_count, 1);
  assert.ok((await store.weeklyQuizLeagueSummary('u1')).you.week_total > 0);
  await store.setWeeklyQuizSize(2);
  const reset = await store.resetWeeklyQuizScores();
  assert.equal(reset.answers_cleared, 2);
  assert.equal(reset.members_cleared, 2);
  assert.equal(reset.question_count, 2);
  assert.equal(reset.regenerated, true);
  assert.equal(reset.quiz_date, activityDateKey());
  const after = await store.getWeeklyQuizForUser('u1');
  assert.equal(after.answered_count, 0);
  assert.equal((await store.weeklyQuizLeagueSummary('u1')).you.week_total, 0);
  assert.equal(after.question_count, 2);
  assert.notEqual(after.cards.map((c) => c.id).join(','), beforeIds);
});

test('memory store weekly quiz size setting drives newly generated daily quizzes', async () => {
  const store = createMemoryStore({
    tracks: [
      { id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' },
      { id: 'cfi_g', title: 'CFI-G', sort_order: 2, status: 'ready' }
    ],
    topics: [
      { id: 'comm_a', track_id: 'commercial', title: 'Weather' },
      { id: 'cfi_a', track_id: 'cfi_g', title: 'FOI' }
    ],
    cards: Array.from({ length: 12 }, (_, i) => ({
      id: `q${i}`,
      track_id: i % 2 === 0 ? 'commercial' : 'cfi_g',
      topic_id: i % 2 === 0 ? 'comm_a' : 'cfi_a',
      question: `Q${i}`,
      answer: 'A',
      choices: ['A', 'B']
    }))
  });
  assert.equal(await store.getWeeklyQuizSize(), 20);
  assert.equal(await store.setWeeklyQuizSize(5), 5);
  const quiz = await store.getWeeklyQuizForUser('u1');
  assert.equal(quiz.question_count, 5);
  assert.equal(quiz.quiz_date, activityDateKey());
});

test('weekStartMonday and weekDateKeys cover Mon–Sun in Chicago', () => {
  // Wednesday Nov 25, 2026 CT → week starts Monday Nov 23
  const week = weekStartMonday(new Date('2026-11-25T18:00:00Z'));
  assert.equal(week, '2026-11-23');
  const days = weekDateKeys(week);
  assert.deepEqual(days, [
    '2026-11-23',
    '2026-11-24',
    '2026-11-25',
    '2026-11-26',
    '2026-11-27',
    '2026-11-28',
    '2026-11-29'
  ]);
  assert.equal(previousWeekStartMonday(week), '2026-11-16');
});

test('resolvePlayableQuizDate locks future days and allows prior days this week', () => {
  const wed = new Date('2026-11-25T18:00:00Z'); // Wed Nov 25 CT
  assert.equal(normalizeQuizDate('2026-11-25'), '2026-11-25');
  assert.equal(resolvePlayableQuizDate(undefined, wed), '2026-11-25');
  assert.equal(resolvePlayableQuizDate('2026-11-24', wed), '2026-11-24');
  assert.throws(() => resolvePlayableQuizDate('2026-11-26', wed), /not available until that day/);
  assert.throws(() => resolvePlayableQuizDate('2026-11-16', wed), /outside the current week/);
  const picker = buildWeeklyQuizDayPicker({
    weekStart: '2026-11-23',
    selectedDate: '2026-11-25',
    today: '2026-11-25'
  });
  assert.equal(picker.length, 7);
  assert.equal(picker.find((d) => d.date === '2026-11-25')?.selected, true);
  assert.equal(picker.find((d) => d.date === '2026-11-26')?.locked, true);
  assert.equal(picker.find((d) => d.date === '2026-11-24')?.available, true);
});

test('rankWeeklyQuizPodium assigns gold silver bronze medals', () => {
  const profiles = new Map([
    ['u1', { userKey: 'u1', name: 'Alex Pilot' }],
    ['u2', { userKey: 'u2', name: 'Blake Soar' }],
    ['u3', { userKey: 'u3', name: 'Casey Lift' }]
  ]);
  const podium = rankWeeklyQuizPodium(
    [
      { user_key: 'u2', week_total: 8 },
      { user_key: 'u1', week_total: 12 },
      { user_key: 'u3', week_total: 5 },
      { user_key: 'u4', week_total: 1 }
    ],
    { profilesByKey: profiles, viewerKey: 'u1' }
  );
  assert.equal(podium.length, 3);
  assert.deepEqual(
    podium.map((p) => [p.place, p.medal, p.label, p.user_key, p.display_name]),
    [
      [1, 'gold', '1st Place', 'u1', 'You'],
      [2, 'silver', '2nd Place', 'u2', 'Blake'],
      [3, 'bronze', '3rd Place', 'u3', 'Casey']
    ]
  );
});

test('weekly quiz feedback requires an answered question and lists for admin', async () => {
  const store = createMemoryStore({
    tracks: [
      { id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' },
      { id: 'cfi_g', title: 'CFI-G', sort_order: 2, status: 'ready' }
    ],
    topics: [
      { id: 'comm_a', track_id: 'commercial', title: 'Weather' },
      { id: 'cfi_a', track_id: 'cfi_g', title: 'FOI' }
    ],
    cards: [
      { id: 'c1', track_id: 'commercial', topic_id: 'comm_a', question: 'Q1', answer: 'A', choices: ['A', 'B'] },
      { id: 'c2', track_id: 'cfi_g', topic_id: 'cfi_a', question: 'Q2', answer: 'A', choices: ['A', 'B'] }
    ]
  });
  await store.setWeeklyQuizSize(2);
  const quiz = await store.getWeeklyQuizForUser('u1');
  const cardId = quiz.cards[0].id;
  await assert.rejects(
    () => store.submitWeeklyQuizFeedback('u1', { cardId, note: 'too soon' }),
    /before sending feedback/
  );
  await store.submitWeeklyQuizAnswer('u1', { cardId, choice: 'A' });
  const row = await store.submitWeeklyQuizFeedback('u1', {
    cardId,
    note: 'Wording is unclear'
  });
  assert.equal(row.card_id, cardId);
  assert.equal(row.note, 'Wording is unclear');
  assert.equal(row.status, 'open');
  const listed = await store.listWeeklyQuizFeedback({ status: 'open' });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].question, quiz.cards[0].question);
  const resolved = await store.resolveWeeklyQuizFeedback(row.id);
  assert.equal(resolved.status, 'resolved');
  assert.equal((await store.listWeeklyQuizFeedback({ status: 'open' })).length, 0);
});

test('listWeeklyQuizAdmin returns today’s cards with details for editing', async () => {
  const store = createMemoryStore({
    tracks: [
      { id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' },
      { id: 'cfi_g', title: 'CFI-G', sort_order: 2, status: 'ready' }
    ],
    topics: [
      { id: 'comm_a', track_id: 'commercial', title: 'Weather' },
      { id: 'cfi_a', track_id: 'cfi_g', title: 'FOI' }
    ],
    cards: [
      {
        id: 'c1',
        track_id: 'commercial',
        topic_id: 'comm_a',
        question: 'Q1',
        answer: 'A',
        choices: ['A', 'B'],
        details: { summary: 'Teach weather mins.', links: [] }
      },
      { id: 'c2', track_id: 'cfi_g', topic_id: 'cfi_a', question: 'Q2', answer: 'A', choices: ['A', 'B'] }
    ]
  });
  await store.setWeeklyQuizSize(2);
  const adminQuiz = await store.listWeeklyQuizAdmin();
  assert.equal(adminQuiz.question_count, 2);
  assert.equal(adminQuiz.quiz_date, activityDateKey());
  assert.equal(adminQuiz.cards.length, 2);
  assert.equal(adminQuiz.cards[0].quiz_index, 1);
  const withDetails = adminQuiz.cards.find((c) => c.id === 'c1');
  assert.equal(withDetails.has_details, true);
  assert.equal(withDetails.details.summary, 'Teach weather mins.');
  assert.equal(withDetails.answer, 'A');
  const bare = adminQuiz.cards.find((c) => c.id === 'c2');
  assert.equal(bare.has_details, false);
  assert.equal(bare.details, null);
});

test('getWeeklyQuizForUser includes previous_winners from prior week XP', async () => {
  const thisWeek = weekStartMonday();
  const prevWeek = previousWeekStartMonday(thisWeek);
  const store = createMemoryStore({
    tracks: [
      { id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' },
      { id: 'cfi_g', title: 'CFI-G', sort_order: 2, status: 'ready' }
    ],
    topics: [
      { id: 'comm_a', track_id: 'commercial', title: 'Weather' },
      { id: 'cfi_a', track_id: 'cfi_g', title: 'FOI' }
    ],
    cards: [
      { id: 'c1', track_id: 'commercial', topic_id: 'comm_a', question: 'Q1', answer: 'A', choices: ['A', 'B'] },
      { id: 'c2', track_id: 'cfi_g', topic_id: 'cfi_a', question: 'Q2', answer: 'A', choices: ['A', 'B'] }
    ],
    profiles: {
      gold: { name: 'Gold Flyer' },
      silver: { name: 'Silver Wing' },
      bronze: { name: 'Bronze Lift' }
    },
    weeklyQuizActivity: {
      [`gold::${prevWeek}::${prevWeek}`]: 10,
      [`silver::${prevWeek}::${prevWeek}`]: 6,
      [`bronze::${prevWeek}::${prevWeek}`]: 4
    }
  });
  const quiz = await store.getWeeklyQuizForUser('gold');
  assert.equal(quiz.previous_winners.week_start, prevWeek);
  assert.deepEqual(
    quiz.previous_winners.podium.map((p) => [p.medal, p.display_name, p.week_total, p.is_you]),
    [
      ['gold', 'You', 10, true],
      ['silver', 'Silver', 6, false],
      ['bronze', 'Bronze', 4, false]
    ]
  );
});

test('isMultipleChoiceCard requires at least two non-empty choices', () => {
  assert.equal(isMultipleChoiceCard({ choices: ['A', 'B'] }), true);
  assert.equal(isMultipleChoiceCard({ choices: ['A', 'B', 'C', 'D'] }), true);
  assert.equal(isMultipleChoiceCard({ choices: null }), false);
  assert.equal(isMultipleChoiceCard({ choices: [] }), false);
  assert.equal(isMultipleChoiceCard({ choices: ['Only'] }), false);
  assert.equal(isMultipleChoiceCard({ choices: ['A', '  '] }), false);
  assert.equal(isMultipleChoiceCard(null), false);
});

test('pickWeeklyQuizCardIds spreads across topics and uses weekly quiz tracks only', () => {
  const mc = (id, track_id, topic_id) => ({
    id,
    track_id,
    topic_id,
    choices: ['A', 'B']
  });
  const cards = [
    mc('p1', 'private', 'priv_a'),
    mc('c1', 'commercial', 'comm_a'),
    mc('c2', 'commercial', 'comm_a'),
    mc('c3', 'commercial', 'comm_b'),
    mc('f1', 'cfi_g', 'cfi_a'),
    mc('f2', 'cfi_g', 'cfi_b'),
    mc('foi1', 'foi', 'foi_a'),
    mc('a1', 'aircraft_233', 'a233_a'),
    mc('common1', 'common', 'common_a')
  ];
  let i = 0;
  const seq = [0.1, 0.9, 0.2, 0.8, 0.3, 0.7, 0.4, 0.6, 0.15, 0.85, 0.25, 0.55];
  const random = () => seq[i++ % seq.length];
  const picked = pickWeeklyQuizCardIds(cards, { count: 5, random });
  assert.equal(picked.length, 5);
  assert.ok(picked.every((id) => !['p1', 'common1'].includes(id)));
  const byId = new Map(cards.map((c) => [c.id, c]));
  assert.ok(picked.every((id) => WEEKLY_QUIZ_TRACKS.includes(byId.get(id).track_id)));
  const topics = new Set(picked.map((id) => byId.get(id).topic_id));
  assert.ok(topics.size >= 3);
  assert.deepEqual(WEEKLY_QUIZ_TRACKS, ['commercial', 'cfi_g', 'foi', 'aircraft_233']);
});

test('pickWeeklyQuizCardIds excludes open-ended cards and shortens when MC bank is thin', () => {
  const cards = [
    { id: 'open1', track_id: 'commercial', topic_id: 'comm_a', question: 'Explain X', answer: 'Y', choices: null },
    { id: 'open2', track_id: 'cfi_g', topic_id: 'cfi_a', question: 'Describe Z', answer: 'W', choices: [] },
    { id: 'one', track_id: 'foi', topic_id: 'foi_a', question: 'Pick one', answer: 'A', choices: ['A'] },
    { id: 'mc1', track_id: 'commercial', topic_id: 'comm_a', question: 'Q1', answer: 'A', choices: ['A', 'B'] },
    { id: 'mc2', track_id: 'aircraft_233', topic_id: 'a233_a', question: 'Q2', answer: 'B', choices: ['A', 'B', 'C'] }
  ];
  const picked = pickWeeklyQuizCardIds(cards, { count: 20, random: () => 0.2 });
  assert.deepEqual(picked.sort(), ['mc1', 'mc2']);
  assert.equal(pickWeeklyQuizCardIds(cards.filter((c) => !c.id.startsWith('mc')), { count: 5 }).length, 0);
});

test('ensureWeeklyQuiz regenerates decks that already include open-ended cards', async () => {
  const today = activityDateKey();
  const store = createMemoryStore({
    tracks: [
      { id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' },
      { id: 'cfi_g', title: 'CFI-G', sort_order: 2, status: 'ready' },
      { id: 'foi', title: 'FOI', sort_order: 3, status: 'ready' },
      { id: 'aircraft_233', title: 'Schweizer 2-33', sort_order: 4, status: 'ready' }
    ],
    topics: [
      { id: 'comm_a', track_id: 'commercial', title: 'Weather' },
      { id: 'cfi_a', track_id: 'cfi_g', title: 'FOI basics' },
      { id: 'foi_a', track_id: 'foi', title: 'Learning' },
      { id: 'a233_a', track_id: 'aircraft_233', title: 'Systems' }
    ],
    cards: [
      { id: 'open1', track_id: 'commercial', topic_id: 'comm_a', question: 'Open?', answer: 'Yes', choices: null },
      { id: 'mc1', track_id: 'commercial', topic_id: 'comm_a', question: 'Q1', answer: 'A', choices: ['A', 'B'] },
      { id: 'mc2', track_id: 'cfi_g', topic_id: 'cfi_a', question: 'Q2', answer: 'A', choices: ['A', 'B'] },
      { id: 'mc3', track_id: 'foi', topic_id: 'foi_a', question: 'Q3', answer: 'A', choices: ['A', 'B'] },
      { id: 'mc4', track_id: 'aircraft_233', topic_id: 'a233_a', question: 'Q4', answer: 'A', choices: ['A', 'B'] }
    ],
    weeklyQuizSize: 4,
    // Previously seeded mixed deck (open-ended + MC).
    weeklyQuizzes: [{ quiz_date: today, card_ids: ['open1', 'mc1'] }]
  });
  const quiz = await store.getWeeklyQuizForUser('u1');
  assert.ok(quiz.cards.every((c) => Array.isArray(c.choices) && c.choices.length >= 2));
  assert.ok(!quiz.cards.some((c) => c.id === 'open1'));
  assert.equal(quiz.question_count, 4);
  assert.ok(quiz.cards.every((c) => ['mc1', 'mc2', 'mc3', 'mc4'].includes(c.id)));
});

test('memory daily quiz locks cards for the day and tracks quiz-only week XP', async () => {
  const store = createMemoryStore({
    tracks: [
      { id: 'commercial', title: 'Commercial', sort_order: 1, status: 'ready' },
      { id: 'cfi_g', title: 'CFI-G', sort_order: 2, status: 'ready' },
      { id: 'foi', title: 'FOI', sort_order: 3, status: 'ready' },
      { id: 'aircraft_233', title: 'Schweizer 2-33', sort_order: 4, status: 'ready' },
      { id: 'private', title: 'Private', sort_order: 5, status: 'ready' }
    ],
    topics: [
      { id: 'comm_a', track_id: 'commercial', title: 'Weather' },
      { id: 'comm_b', track_id: 'commercial', title: 'Aero' },
      { id: 'cfi_a', track_id: 'cfi_g', title: 'FOI basics' },
      { id: 'foi_a', track_id: 'foi', title: 'Learning process' },
      { id: 'a233_a', track_id: 'aircraft_233', title: 'Systems' },
      { id: 'priv_a', track_id: 'private', title: 'Private topic' }
    ],
    cards: [
      {
        id: 'c1',
        track_id: 'commercial',
        topic_id: 'comm_a',
        question: 'Q1',
        answer: 'A',
        choices: ['A', 'B'],
        figure: { number: 21, title: 'Sectional', url: 'https://example.com/fig21.png' },
        details: { summary: 'Teach sectional scale.', links: [{ label: 'PHAK', url: 'https://example.com/phak' }] }
      },
      { id: 'c2', track_id: 'commercial', topic_id: 'comm_b', question: 'Q2', answer: 'B', choices: ['A', 'B'] },
      { id: 'c3', track_id: 'cfi_g', topic_id: 'cfi_a', question: 'Q3', answer: 'A', choices: ['A', 'B'] },
      { id: 'foi1', track_id: 'foi', topic_id: 'foi_a', question: 'QFOI', answer: 'A', choices: ['A', 'B'] },
      { id: 'a1', track_id: 'aircraft_233', topic_id: 'a233_a', question: 'Q233', answer: 'A', choices: ['A', 'B'] },
      { id: 'c4', track_id: 'commercial', topic_id: 'comm_a', question: 'Q4', answer: 'A', choices: ['A', 'B'] },
      { id: 'c5', track_id: 'cfi_g', topic_id: 'cfi_a', question: 'Q5', answer: 'A', choices: ['A', 'B'] },
      { id: 'foi2', track_id: 'foi', topic_id: 'foi_a', question: 'QFOI2', answer: 'A', choices: ['A', 'B'] },
      { id: 'a2', track_id: 'aircraft_233', topic_id: 'a233_a', question: 'Q233b', answer: 'A', choices: ['A', 'B'] },
      { id: 'p1', track_id: 'private', topic_id: 'priv_a', question: 'QP', answer: 'A', choices: ['A', 'B'] }
    ],
    weeklyQuizSize: 4,
    // Fixed deck so figure/details assertions are not subject to Math.random.
    weeklyQuizzes: [
      {
        quiz_date: activityDateKey(),
        card_ids: ['c1', 'c2', 'foi1', 'a1']
      }
    ]
  });
  const quiz1 = await store.getWeeklyQuizForUser('u1');
  assert.equal(quiz1.question_count, 4);
  assert.equal(quiz1.quiz_date, activityDateKey());
  assert.ok(Array.isArray(quiz1.days));
  assert.equal(quiz1.days.length, 7);
  assert.ok(quiz1.days.some((d) => d.selected && d.date === quiz1.quiz_date));
  assert.ok(
    quiz1.cards.every((c) =>
      ['commercial', 'cfi_g', 'foi', 'aircraft_233'].includes(c.track_id)
    )
  );
  assert.ok(quiz1.cards.some((c) => c.track_id === 'foi' || c.track_id === 'aircraft_233'));
  assert.equal(quiz1.answered_count, 0);
  const figured = quiz1.cards.find((c) => c.id === 'c1');
  assert.equal(figured?.figure?.number, 21);
  assert.equal(figured?.figure?.url, 'https://example.com/fig21.png');
  assert.equal(figured?.has_details, true);
  assert.equal(figured?.details ?? null, null);
  assert.equal(quiz1.cards.find((c) => c.id === 'c2')?.figure ?? null, null);
  const quiz2 = await store.getWeeklyQuizForUser('u2');
  assert.deepEqual(
    quiz2.cards.map((c) => c.id),
    quiz1.cards.map((c) => c.id)
  );
  const first = quiz1.cards[0];
  const result = await store.submitWeeklyQuizAnswer('u1', {
    cardId: first.id,
    choice: first.choices[0],
    quizDate: quiz1.quiz_date
  });
  assert.equal(typeof result.correct, 'boolean');
  assert.ok(result.xp === 1 || result.xp === 2);
  assert.equal(result.answered_count, 1);
  assert.equal(result.quiz_date, quiz1.quiz_date);
  const again = await store.getWeeklyQuizForUser('u1');
  assert.equal(again.your_xp, result.xp);
  assert.ok(again.cards.find((c) => c.id === first.id)?.answered);
  assert.equal(again.league.you.week_total, result.xp);
  const answeredFirst = again.cards.find((c) => c.id === first.id);
  if (first.id === 'c1') {
    assert.equal(answeredFirst?.details?.summary, 'Teach sectional scale.');
  }
  await assert.rejects(
    () =>
      store.submitWeeklyQuizAnswer('u1', {
        cardId: first.id,
        choice: 'A',
        quizDate: quiz1.quiz_date
      }),
    /already answered/
  );
  // Study XP path must not feed weekly quiz league.
  await store.recordAnswer('u1', 50);
  const league = await store.weeklyQuizLeagueSummary('u1');
  assert.equal(league.you.week_total, result.xp);

  // Prior days in the current week remain playable with a distinct deck.
  const today = activityDateKey();
  const week = weekStartMonday();
  const prior = weekDateKeys(week).find((d) => d < today);
  if (prior) {
    const priorQuiz = await store.getWeeklyQuizForUser('u1', prior);
    assert.equal(priorQuiz.quiz_date, prior);
    assert.ok(priorQuiz.cards.length > 0);
    const overlap = priorQuiz.cards.filter((c) => quiz1.cards.some((t) => t.id === c.id));
    assert.equal(overlap.length, 0);
  }
});
