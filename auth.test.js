import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isPublicPath,
  resolveCanSeeClasses,
  resolveIsAdmin,
  resolveUserKey
} from './src/auth/middleware.js';
import { attachSessionUser, userKeyFromProfile } from './src/auth/session.js';
import { isWeeklyQuizReturn, renderLoginPage } from './src/auth/loginPage.js';

test('userKeyFromProfile prefers google sub', () => {
  assert.equal(userKeyFromProfile({ sub: 'abc123', email: 'a@b.com' }), 'g:abc123');
});

test('resolveUserKey uses session when auth enabled', () => {
  const req = { session: {}, header: () => null };
  attachSessionUser(req, { sub: '99', email: 'pilot@example.com', name: 'Pilot' });
  const uk = resolveUserKey(req, { auth: { enabled: true }, defaultUserKey: 'ron' });
  assert.equal(uk, 'g:99');
});

test('resolveUserKey falls back to default when auth off', () => {
  const req = { header: () => null };
  const uk = resolveUserKey(req, { auth: { enabled: false }, defaultUserKey: 'ron' });
  assert.equal(uk, 'ron');
});

test('login and health paths are public', () => {
  assert.equal(isPublicPath('/login'), true);
  assert.equal(isPublicPath('/healthz'), true);
  assert.equal(isPublicPath('/auth/google/callback'), true);
  assert.equal(isPublicPath('/api/study'), false);
});

test('login page includes new-user instructions and Google CTA', () => {
  const html = renderLoginPage({ returnUrl: '/' });
  assert.match(html, /Sign in with Google/);
  assert.match(html, /New here/);
  assert.match(html, /your account/i);
  assert.match(html, /Commercial/);
  assert.doesNotMatch(html, /Club weekly quiz/);
});

test('isWeeklyQuizReturn detects quiz return paths', () => {
  assert.equal(isWeeklyQuizReturn('/weekly-quiz'), true);
  assert.equal(isWeeklyQuizReturn('/weekly-quiz/'), true);
  assert.equal(isWeeklyQuizReturn('/weekly-quiz?x=1'), true);
  assert.equal(isWeeklyQuizReturn('/'), false);
  assert.equal(isWeeklyQuizReturn('/study'), false);
});

test('login page shows weekly quiz instructions for quiz return', () => {
  const html = renderLoginPage({ returnUrl: '/weekly-quiz' });
  assert.match(html, /Sign in with Google/);
  assert.match(html, /Club weekly quiz/);
  assert.match(html, /new shared quiz each day/i);
  assert.match(html, /Figure/);
  assert.match(html, /return=%2Fweekly-quiz/);
  assert.doesNotMatch(html, /New here\? Start with this/);
});

test('login page keeps a section hash on the sign-in return link', () => {
  const html = renderLoginPage({ returnUrl: '/lessons/vii-assembly' });
  assert.match(html, /location\.hash/);
  assert.match(html, /return/);
});

test('resolveIsAdmin is true when auth is off', () => {
  const req = { session: {} };
  assert.equal(resolveIsAdmin(req, { auth: { enabled: false } }), true);
});

test('resolveIsAdmin reads session isAdmin flag', () => {
  const req = { session: {} };
  attachSessionUser(req, { sub: '1', email: 'a@b.com', name: 'A' }, { isAdmin: true });
  assert.equal(resolveIsAdmin(req, { auth: { enabled: true } }), true);
  attachSessionUser(req, { sub: '2', email: 'b@c.com', name: 'B' }, { isAdmin: false });
  assert.equal(resolveIsAdmin(req, { auth: { enabled: true } }), false);
});

test('resolveCanSeeClasses is Ron-only when auth is on', () => {
  const cfg = {
    auth: { enabled: true },
    classesVisibleEmails: ['ron.wallis@gmail.com']
  };
  const req = { session: {} };
  attachSessionUser(req, { sub: '1', email: 'ron.wallis@gmail.com', name: 'Ron' });
  assert.equal(resolveCanSeeClasses(req, cfg), true);
  attachSessionUser(req, { sub: '2', email: 'other@example.com', name: 'Other' }, { isAdmin: true });
  assert.equal(resolveCanSeeClasses(req, cfg), false);
});

test('resolveCanSeeClasses is true when auth is off', () => {
  assert.equal(
    resolveCanSeeClasses({ session: {} }, { auth: { enabled: false }, classesVisibleEmails: [] }),
    true
  );
});
