import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { attachSessionUser, createSessionMiddleware } from './src/auth/session.js';
import {
  PRE_SOLO_LESSON_ID,
  PRE_SOLO_PASS_PERCENT,
  gradePreSoloExam,
  loadPreSoloExamBank,
  questionsForTake
} from './src/preSoloExam.js';
import {
  preSoloMustShowPrimaryControl,
  preSoloPrimaryAction,
  preSoloPrimaryControlMarkers
} from './src/preSoloExamUi.js';
import { registerGliderApi } from './src/routes.js';
import { createMemoryStore } from './src/store.js';
import { getLessonPlan, loadLessonPlanIndex } from './src/lessonPlans.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        base: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((res, rej) => server.close((err) => (err ? rej(err) : res())))
      });
    });
  });
}

async function jsonRequest(base, path, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'Sec-Fetch-Site': 'same-origin',
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

function buildTestApp({ store, asAdmin = false, userKey = 'g:student1', name = 'Sam' } = {}) {
  const app = express();
  const authConfig = {
    enabled: true,
    sessionSecret: 'test-secret-pre-solo',
    sessionMaxAgeMs: 60 * 60 * 1000,
    isProduction: false,
    allowTestSessionHeader: false
  };
  app.use(createSessionMiddleware(authConfig));
  app.use((req, _res, next) => {
    const sub = String(userKey).replace(/^g:/, '');
    attachSessionUser(
      req,
      { sub, email: `${sub}@example.com`, name },
      { isAdmin: asAdmin }
    );
    next();
  });
  app.use(express.json());
  registerGliderApi(app, {
    store,
    config: { auth: authConfig, defaultUserKey: 'ron' }
  });
  return app;
}

function allCorrectAnswers(bank) {
  const answers = {};
  for (const q of bank.questions) answers[q.n] = q.answer;
  return answers;
}

function answersWithWrongCount(bank, wrongCount) {
  const answers = allCorrectAnswers(bank);
  let flipped = 0;
  for (const q of bank.questions) {
    if (flipped >= wrongCount) break;
    const other = ['A', 'B', 'C', 'D'].find((letter) => letter !== q.answer);
    answers[q.n] = other;
    flipped += 1;
  }
  return answers;
}

test('pre-solo lesson page always exposes Start exam or Review results control', () => {
  assert.equal(preSoloPrimaryAction({ hasAttempt: false }), 'start');
  assert.equal(preSoloPrimaryAction({ hasAttempt: true }), 'review');
  assert.equal(preSoloMustShowPrimaryControl({ metaLoaded: true }), true);
  assert.deepEqual(preSoloPrimaryControlMarkers('start'), {
    buttonAttr: 'data-pre-solo-start',
    label: 'Start exam'
  });
  assert.deepEqual(preSoloPrimaryControlMarkers('review'), {
    buttonAttr: 'data-pre-solo-review',
    label: 'Review results'
  });

  const html = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'public/index.html'),
    'utf8'
  );
  assert.match(html, /function renderPreSoloExamPanel/);
  assert.match(html, /data-pre-solo-start>Start exam/);
  assert.match(html, /data-pre-solo-review>Review results/);
  assert.match(html, /id="preSoloLearnerPicker"/);
  assert.match(html, /primary-exam/);
  assert.doesNotMatch(html, /Select yourself in the learner picker/);
  // Learner-facing pre-solo UI must not say "one-shot" (admin Easy-reset copy elsewhere may still use that phrase).
  const panelStart = html.indexOf('function renderPreSoloExamPanel');
  const takeStart = html.indexOf('function renderPreSoloExamTake');
  const reviewStart = html.indexOf('function renderPreSoloExamReview');
  assert.ok(panelStart > 0 && takeStart > panelStart && reviewStart > takeStart);
  const preSoloUiChunk = html.slice(panelStart, reviewStart + 2500);
  assert.match(preSoloUiChunk, /Start exam/);
  assert.doesNotMatch(preSoloUiChunk, /one-shot/i);
  assert.doesNotMatch(html.match(/Submit the pre-solo exam now\?[^']*/)?.[0] || '', /one-shot/i);
  assert.match(html, /pre-solo-sticky-submit/);
  assert.match(html, /data-pre-solo-progress/);
  assert.match(html, /pre-solo-score-hero/);
  // Choice rows: radio width:auto so global input{width:100%} does not squeeze text.
  assert.match(html, /\.pre-solo-choice input\[type="radio"\]\s*\{[^}]*width:\s*auto/s);
  assert.match(html, /\.pre-solo-choice span\s*\{[^}]*flex:\s*1 1 auto/s);
});

test('pre-solo bank has 50 questions, pass 70%, and Ron corrections', async () => {
  const bank = await loadPreSoloExamBank({ force: true });
  assert.equal(bank.question_count, 50);
  assert.equal(bank.pass_percent, PRE_SOLO_PASS_PERCENT);
  assert.equal(bank.pass_percent, 70);
  const q19 = bank.questions.find((q) => q.n === 19);
  const q20 = bank.questions.find((q) => q.n === 20);
  const q33 = bank.questions.find((q) => q.n === 33);
  assert.equal(q19.answer, 'A');
  assert.equal(q20.answer, 'C');
  assert.equal(q33.answer, 'B');
  assert.match(q33.choices.B, /30 feet/i);
  const take = questionsForTake(bank);
  assert.equal(take.length, 50);
  assert.equal(take[0].correct_answer, undefined);
  assert.equal(take[0].teaching, undefined);
  assert.ok(take[0].choices.A);
});

test('gradePreSoloExam pass threshold is 70%', async () => {
  const bank = await loadPreSoloExamBank({ force: true });
  const pass = gradePreSoloExam(bank, answersWithWrongCount(bank, 15)); // 35/50 = 70%
  assert.equal(pass.correct, 35);
  assert.equal(pass.percent, 70);
  assert.equal(pass.passed, true);
  const fail = gradePreSoloExam(bank, answersWithWrongCount(bank, 16)); // 34/50 = 68%
  assert.equal(fail.correct, 34);
  assert.equal(fail.passed, false);
  assert.match(pass.review[0].teaching, /\S/);
  assert.doesNotMatch(pass.review[0].teaching, /\bis correct\b|\bis wrong\b/i);
});

test('pre-solo lesson lives in FLF practice fold', async () => {
  const index = await loadLessonPlanIndex({ force: true });
  const flf = index.areas.find((a) => a.area === 'FLF');
  assert.ok(flf.lesson_ids.includes(PRE_SOLO_LESSON_ID));
  assert.equal(flf.lesson_ids[0], PRE_SOLO_LESSON_ID);
  const lesson = await getLessonPlan(PRE_SOLO_LESSON_ID, { force: true });
  assert.equal(lesson.display_code, 'PS');
  assert.equal(lesson.pre_solo_exam, true);
  assert.match(lesson.objective, /70%/);
  assert.match(lesson.objective, /one attempt|One attempt|one-attempt/i);
  assert.doesNotMatch(JSON.stringify(lesson), /one-shot/i);
  assert.match(lesson.affirmation || '', /pre-solo exam/i);
});

test('API: one-attempt submit, score display, lock, admin reset', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  const bank = await loadPreSoloExamBank({ force: true });

  const studentApp = buildTestApp({ store, asAdmin: false, userKey: 'g:student1', name: 'Sam' });
  const studentSrv = await listen(studentApp);
  try {
    const status1 = await jsonRequest(studentSrv.base, '/api/pre-solo-exam');
    assert.equal(status1.status, 200);
    assert.equal(status1.data.can_take, true);
    assert.equal(status1.data.attempt, null);
    assert.equal(status1.data.pass_percent, 70);

    const questions = await jsonRequest(studentSrv.base, '/api/pre-solo-exam/questions');
    assert.equal(questions.status, 200);
    assert.equal(questions.data.questions.length, 50);

    const submit = await jsonRequest(studentSrv.base, '/api/pre-solo-exam/submit', {
      method: 'POST',
      body: { answers: allCorrectAnswers(bank) }
    });
    assert.equal(submit.status, 201);
    assert.equal(submit.data.attempt.correct, 50);
    assert.equal(submit.data.attempt.total, 50);
    assert.equal(submit.data.attempt.percent, 100);
    assert.equal(submit.data.attempt.passed, true);
    assert.equal(submit.data.attempt.score_label, '50/50 (100%)');
    assert.equal(submit.data.review.review.length, 50);

    const again = await jsonRequest(studentSrv.base, '/api/pre-solo-exam/submit', {
      method: 'POST',
      body: { answers: allCorrectAnswers(bank) }
    });
    assert.equal(again.status, 409);

    const lockedQuestions = await jsonRequest(studentSrv.base, '/api/pre-solo-exam/questions');
    assert.equal(lockedQuestions.status, 409);

    const status2 = await jsonRequest(studentSrv.base, '/api/pre-solo-exam');
    assert.equal(status2.data.can_take, false);
    assert.equal(status2.data.score_label, '50/50 (100%)');
    assert.equal(status2.data.attempt.passed, true);

    const review = await jsonRequest(studentSrv.base, '/api/pre-solo-exam/review');
    assert.equal(review.status, 200);
    assert.equal(review.data.review.score_label, '50/50 (100%)');
    assert.ok(review.data.review.review[0].teaching);

    const studentReset = await jsonRequest(studentSrv.base, '/api/pre-solo-exam/reset', {
      method: 'POST',
      body: {}
    });
    assert.equal(studentReset.status, 403);
  } finally {
    await studentSrv.close();
  }

  const instructorApp = buildTestApp({
    store,
    asAdmin: true,
    userKey: 'g:inst1',
    name: 'Ron'
  });
  const instructorSrv = await listen(instructorApp);
  try {
    const viewed = await jsonRequest(
      instructorSrv.base,
      '/api/pre-solo-exam?user_key=g:student1'
    );
    assert.equal(viewed.status, 200);
    assert.equal(viewed.data.attempt.score_label, '50/50 (100%)');

    const reset = await jsonRequest(
      instructorSrv.base,
      '/api/pre-solo-exam/reset?user_key=g:student1',
      { method: 'POST', body: {} }
    );
    assert.equal(reset.status, 200);
    assert.equal(reset.data.cleared, true);
    assert.equal(reset.data.previous.score_label, '50/50 (100%)');
  } finally {
    await instructorSrv.close();
  }

  const studentApp2 = buildTestApp({ store, asAdmin: false, userKey: 'g:student1', name: 'Sam' });
  const studentSrv2 = await listen(studentApp2);
  try {
    const status3 = await jsonRequest(studentSrv2.base, '/api/pre-solo-exam');
    assert.equal(status3.data.can_take, true);
    assert.equal(status3.data.attempt, null);

    const failSubmit = await jsonRequest(studentSrv2.base, '/api/pre-solo-exam/submit', {
      method: 'POST',
      body: { answers: answersWithWrongCount(bank, 20) }
    });
    assert.equal(failSubmit.status, 201);
    assert.equal(failSubmit.data.attempt.passed, false);
    assert.equal(failSubmit.data.attempt.correct, 30);
    assert.match(failSubmit.data.attempt.score_label, /30\/50/);
  } finally {
    await studentSrv2.close();
  }
});

test('API: instructor can start and submit exam for a selected learner', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  const bank = await loadPreSoloExamBank({ force: true });
  const instructorApp = buildTestApp({
    store,
    asAdmin: true,
    userKey: 'g:inst1',
    name: 'Ron'
  });
  const srv = await listen(instructorApp);
  try {
    const questions = await jsonRequest(
      srv.base,
      '/api/pre-solo-exam/questions?user_key=g:student1'
    );
    assert.equal(questions.status, 200);
    assert.equal(questions.data.questions.length, 50);

    const submit = await jsonRequest(
      srv.base,
      '/api/pre-solo-exam/submit?user_key=g:student1',
      { method: 'POST', body: { answers: allCorrectAnswers(bank), user_key: 'g:student1' } }
    );
    assert.equal(submit.status, 201);
    assert.equal(submit.data.attempt.score_label, '50/50 (100%)');

    const status = await jsonRequest(srv.base, '/api/pre-solo-exam?user_key=g:student1');
    assert.equal(status.data.can_take, false);
    assert.equal(status.data.acting_for_other, true);
  } finally {
    await srv.close();
  }
});

test('API refuses cross-site pre-solo submit', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false }
    }
  });
  const bank = await loadPreSoloExamBank({ force: true });
  const app = buildTestApp({ store, asAdmin: false, userKey: 'g:student1', name: 'Sam' });
  const srv = await listen(app);
  try {
    const denied = await jsonRequest(srv.base, '/api/pre-solo-exam/submit', {
      method: 'POST',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
      body: { answers: allCorrectAnswers(bank) }
    });
    assert.equal(denied.status, 403);
  } finally {
    await srv.close();
  }
});
