import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { attachSessionUser, createSessionMiddleware } from './src/auth/session.js';
import {
  LESSON_DONE_AGING_DAYS,
  areaProgressCounts,
  filterLessonNotesForViewer,
  formatLessonDoneAging,
  isLessonDoneAged,
  nextCompletedAt,
  normalizeLessonStatus
} from './src/lessonProgress.js';
import { registerGliderApi } from './src/routes.js';
import { createMemoryStore } from './src/store.js';

test('normalizeLessonStatus accepts aliases', () => {
  assert.equal(normalizeLessonStatus('Not started'), 'not_started');
  assert.equal(normalizeLessonStatus('in-progress'), 'in_progress');
  assert.equal(normalizeLessonStatus('Done'), 'done');
  assert.equal(normalizeLessonStatus('nope'), null);
});

test('done aging constant and labels', () => {
  assert.equal(LESSON_DONE_AGING_DAYS, 90);
  const now = new Date('2026-12-06T18:00:00Z');
  const fresh = {
    status: 'done',
    completed_at: '2026-11-20T18:00:00Z'
  };
  const aged = {
    status: 'done',
    completed_at: '2026-06-01T18:00:00Z'
  };
  assert.equal(isLessonDoneAged(fresh, { now }), false);
  assert.equal(isLessonDoneAged(aged, { now }), true);
  assert.match(formatLessonDoneAging(aged, { now }), /months ago/);
});

test('filterLessonNotesForViewer never leaks unshared instructor notes', () => {
  const notes = [
    {
      id: 1,
      author_role: 'instructor',
      body: 'private',
      shared_with_student: false
    },
    {
      id: 2,
      author_role: 'instructor',
      body: 'shared',
      shared_with_student: true
    },
    {
      id: 3,
      author_role: 'student',
      body: 'question',
      shared_with_student: true
    }
  ];
  const studentView = filterLessonNotesForViewer(notes, { isInstructor: false });
  assert.deepEqual(
    studentView.map((n) => n.id),
    [2, 3]
  );
  const instructorView = filterLessonNotesForViewer(notes, { isInstructor: true });
  assert.equal(instructorView.length, 3);
});

test('areaProgressCounts tallies done per PTS area', () => {
  const lessons = [
    { id: 'a1', area: 'VII' },
    { id: 'a2', area: 'VII' },
    { id: 'b1', area: 'VIII' }
  ];
  const progress = {
    a1: { status: 'done' },
    a2: { status: 'in_progress' }
  };
  const areas = areaProgressCounts(lessons, progress);
  const vii = areas.find((a) => a.area === 'VII');
  assert.equal(vii.done, 1);
  assert.equal(vii.in_progress, 1);
  assert.equal(vii.total, 2);
});

test('memory store sets completed_at and retains history on reopen', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  const doneAt = new Date('2026-01-15T12:00:00Z');
  const done = await store.setLessonProgressStatus(
    'g:student1',
    'vii-a-aerotow-before-takeoff-check',
    'done',
    { actorKey: 'g:inst1', actorName: 'Ron', now: doneAt }
  );
  assert.equal(done.status, 'done');
  assert.equal(done.completed_at, doneAt.toISOString());

  const reopenAt = new Date('2026-04-20T12:00:00Z');
  const reopened = await store.setLessonProgressStatus(
    'g:student1',
    'vii-a-aerotow-before-takeoff-check',
    'in_progress',
    { actorKey: 'g:inst1', actorName: 'Ron', now: reopenAt }
  );
  assert.equal(reopened.status, 'in_progress');
  assert.equal(reopened.completed_at, doneAt.toISOString());

  const detail = await store.getLessonProgress(
    'g:student1',
    'vii-a-aerotow-before-takeoff-check',
    { isInstructor: true }
  );
  assert.ok(detail.history.length >= 2);
  assert.equal(detail.history[0].status, 'in_progress');
  assert.equal(detail.history[0].previous_status, 'done');
  assert.equal(detail.history[0].completed_at, doneAt.toISOString());
  assert.equal(detail.history[0].changed_by_name, 'Ron');
});

test('student notes visible to instructors; unshared instructor notes hidden from students', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  const lessonId = 'viii-a-fundamentals-straight-glides';
  await store.addLessonNote('g:student1', lessonId, {
    authorKey: 'g:student1',
    authorName: 'Sam',
    authorRole: 'student',
    body: 'Why does pitch lag?'
  });
  await store.addLessonNote('g:student1', lessonId, {
    authorKey: 'g:inst1',
    authorName: 'Ron',
    authorRole: 'instructor',
    body: 'Private coaching note',
    sharedWithStudent: false
  });
  await store.addLessonNote('g:student1', lessonId, {
    authorKey: 'g:inst1',
    authorName: 'Ron',
    authorRole: 'instructor',
    body: 'Shared tip',
    sharedWithStudent: true
  });

  const studentView = await store.getLessonProgress('g:student1', lessonId, {
    isInstructor: false
  });
  assert.equal(studentView.notes.length, 2);
  assert.ok(studentView.notes.every((n) => n.body !== 'Private coaching note'));
  assert.ok(studentView.notes.some((n) => n.body === 'Shared tip'));
  assert.ok(studentView.notes.some((n) => n.body === 'Why does pitch lag?'));
  assert.equal(studentView.history.length, 0);

  const instructorView = await store.getLessonProgress('g:student1', lessonId, {
    isInstructor: true
  });
  assert.equal(instructorView.notes.length, 3);
  assert.ok(instructorView.notes.some((n) => n.author_role === 'student'));
});

test('listLessonStudents includes every signed-in member, including admins', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:lawrence': { name: 'Lawrence', email: 'lawrence@example.com', is_admin: true },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  const students = await store.listLessonStudents();
  assert.equal(students.length, 3);
  const byKey = new Map(students.map((s) => [s.user_key, s]));
  assert.ok(byKey.has('g:student1'));
  assert.ok(byKey.has('g:lawrence'), 'admin co-instructors must remain in the learner picker');
  assert.ok(byKey.has('g:inst1'));
  assert.equal(byKey.get('g:lawrence').is_admin, true);
  assert.equal(byKey.get('g:student1').is_admin, false);
  assert.deepEqual(
    students.map((s) => s.name),
    ['Lawrence', 'Ron', 'Sam']
  );
});

test('listLessonStudents keeps profiles after setUserProfile preserves admin', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:lawrence': { name: 'Lawrence', email: 'lawrence@example.com', is_admin: true }
    }
  });
  await store.setUserProfile({
    userKey: 'g:lawrence',
    name: 'Lawrence Updated',
    email: 'lawrence@example.com',
    picture: null
  });
  const students = await store.listLessonStudents();
  assert.equal(students.length, 1);
  assert.equal(students[0].name, 'Lawrence Updated');
  assert.equal(students[0].is_admin, true);
});

test('nextCompletedAt retains prior completion when reopening', () => {
  const kept = nextCompletedAt({
    previousStatus: 'done',
    nextStatus: 'not_started',
    previousCompletedAt: '2026-01-01T00:00:00.000Z',
    now: new Date('2026-05-01T00:00:00Z')
  });
  assert.equal(kept, '2026-01-01T00:00:00.000Z');
  const set = nextCompletedAt({
    previousStatus: 'in_progress',
    nextStatus: 'done',
    previousCompletedAt: null,
    now: new Date('2026-05-01T00:00:00Z')
  });
  assert.equal(set, '2026-05-01T00:00:00.000Z');
});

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
    sessionSecret: 'test-secret-lesson-progress',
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

test('API: student cannot set status; instructor can', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  const lessonId = 'vii-a-aerotow-before-takeoff-check';

  const studentApp = buildTestApp({ store, asAdmin: false, userKey: 'g:student1', name: 'Sam' });
  const studentSrv = await listen(studentApp);
  try {
    const denied = await jsonRequest(studentSrv.base, `/api/lesson-progress/${lessonId}`, {
      method: 'PUT',
      body: { status: 'done' }
    });
    assert.equal(denied.status, 403);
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
    const ok = await jsonRequest(
      instructorSrv.base,
      `/api/lesson-progress/${lessonId}?user_key=${encodeURIComponent('g:student1')}`,
      { method: 'PUT', body: { status: 'done', user_key: 'g:student1' } }
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.data.progress.status, 'done');
    assert.ok(ok.data.progress.completed_at);
  } finally {
    await instructorSrv.close();
  }
});

test('API: student response omits unshared instructor notes', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  const lessonId = 'viii-a-fundamentals-straight-glides';
  await store.addLessonNote('g:student1', lessonId, {
    authorKey: 'g:inst1',
    authorName: 'Ron',
    authorRole: 'instructor',
    body: 'secret',
    sharedWithStudent: false
  });
  await store.addLessonNote('g:student1', lessonId, {
    authorKey: 'g:inst1',
    authorName: 'Ron',
    authorRole: 'instructor',
    body: 'visible tip',
    sharedWithStudent: true
  });

  const studentApp = buildTestApp({ store, asAdmin: false, userKey: 'g:student1', name: 'Sam' });
  const studentSrv = await listen(studentApp);
  try {
    const res = await jsonRequest(studentSrv.base, `/api/lesson-progress/${lessonId}`);
    assert.equal(res.status, 200);
    assert.equal(res.data.notes.length, 1);
    assert.equal(res.data.notes[0].body, 'visible tip');
    assert.deepEqual(res.data.history, []);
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
    const res = await jsonRequest(
      instructorSrv.base,
      `/api/lesson-progress/${lessonId}?user_key=g:student1`
    );
    assert.equal(res.status, 200);
    assert.equal(res.data.notes.length, 2);
    assert.ok(res.data.notes.some((n) => n.body === 'secret'));
  } finally {
    await instructorSrv.close();
  }
});

test('API: lesson learner picker includes co-admins such as Lawrence', async () => {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:lawrence': { name: 'Lawrence', email: 'lawrence@example.com', is_admin: true },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  const instructorApp = buildTestApp({
    store,
    asAdmin: true,
    userKey: 'g:inst1',
    name: 'Ron'
  });
  const instructorSrv = await listen(instructorApp);
  try {
    const res = await jsonRequest(instructorSrv.base, '/api/lesson-progress/students');
    assert.equal(res.status, 200);
    const keys = (res.data.students || []).map((s) => s.user_key);
    assert.ok(keys.includes('g:student1'));
    assert.ok(keys.includes('g:lawrence'));
    assert.ok(keys.includes('g:inst1'));
    const lawrence = res.data.students.find((s) => s.user_key === 'g:lawrence');
    assert.equal(lawrence.name, 'Lawrence');
    assert.equal(lawrence.is_admin, true);
  } finally {
    await instructorSrv.close();
  }
});
