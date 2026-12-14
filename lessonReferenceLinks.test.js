import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLAIN_REFERENCE_PATTERNS,
  formatStoredReference,
  parseStoredReference,
  resolveLessonReference
} from './src/lessonReferenceLinks.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const lessonsDir = path.join(root, 'content', 'cfi-g-lessons');

function allLessonFiles() {
  return readdirSync(lessonsDir).filter(
    (n) => n.endsWith('.json') && n !== 'index.json' && n !== 'area-intros.json'
  );
}

test('every lesson reference is a URL link or an allowed plain-text leftover', () => {
  let linked = 0;
  let plain = 0;
  const unexpected = [];
  for (const name of allLessonFiles()) {
    const lesson = JSON.parse(readFileSync(path.join(lessonsDir, name), 'utf8'));
    for (const raw of lesson.references || []) {
      const parsed = parseStoredReference(raw);
      if (parsed.url) {
        linked += 1;
        assert.match(
          parsed.url,
          /^(https:\/\/|\/aircraft\/)/,
          `${lesson.id}: bad url ${parsed.url}`
        );
        assert.ok(parsed.label.length > 3, `${lesson.id}: empty label`);
        assert.doesNotMatch(parsed.label, /^https?:\/\//, `${lesson.id}: label should be citation text`);
        continue;
      }
      plain += 1;
      const ok = PLAIN_REFERENCE_PATTERNS.some((re) => re.test(parsed.label));
      if (!ok) unexpected.push(`${lesson.id}: ${parsed.label}`);
    }
  }
  assert.equal(unexpected.length, 0, unexpected.join('\n'));
  assert.ok(linked >= 200, `expected many linked refs, got ${linked}`);
  assert.ok(plain >= 1 && plain <= 40, `plain leftovers ${plain}`);
});

test('reference mapper hits eCFR, AIM, GFH, PTS, and AC patterns', () => {
  assert.equal(
    resolveLessonReference('14 CFR §91.113 Right-of-way rules').url,
    'https://www.ecfr.gov/current/title-14/section-91.113'
  );
  assert.equal(
    resolveLessonReference('AIM 4-3-13 Traffic Control Light Signals').url,
    'https://www.faa.gov/air_traffic/publications/atpubs/aim_html/chap4_section_3.html#4-3-13'
  );
  assert.match(
    resolveLessonReference('GFH Ch. 7 Slack Line (~7-14)').url,
    /gfh_chapter_7\.pdf$/
  );
  assert.match(
    resolveLessonReference('FAA-S-8081-22A Preflight Preparation — assembly').url,
    /private_glider_pts_22\.pdf$/
  );
  assert.match(resolveLessonReference('AC 90-66C Non-Towered Airport Flight Operations').url, /90-66C/i);
  assert.equal(
    resolveLessonReference('Club procedures for off-airport retrieves').url,
    null
  );
  const stored = formatStoredReference('AIM 4-3-3 Traffic Patterns');
  assert.match(stored, /AIM 4-3-3 Traffic Patterns — https:\/\//);
  const parsed = parseStoredReference(stored);
  assert.equal(parsed.label, 'AIM 4-3-3 Traffic Patterns');
  assert.match(parsed.url, /chap4_section_3\.html/);
});

test('PHAK and AIH chapter citations prefer official chapter PDFs', () => {
  assert.match(
    resolveLessonReference('PHAK (FAA-H-8083-25) Ch. 5 Aerodynamics of Flight').url,
    /07_phak_ch5\.pdf$/
  );
  assert.match(
    resolveLessonReference('PHAK Chapter 14 Airport Operations — airport signs').url,
    /16_phak_ch14\.pdf$/
  );
  assert.match(
    resolveLessonReference(
      'AIH (FAA-H-8083-9) Chapter 2 — Human Behavior (motivation and learner differences context)'
    ).url,
    /04_aih_chapter_2\.pdf$/
  );
  assert.match(
    resolveLessonReference('AIH (FAA-H-8083-9) Chapter 3 — The Learning Process').url,
    /05_aih_chapter_3\.pdf$/
  );
  assert.match(
    resolveLessonReference('Risk Management Handbook (FAA-H-8083-2)').url,
    /risk_management_handbook_2A\.pdf$/
  );
  assert.equal(
    resolveLessonReference('Schweizer 2-33 GFM / FLF notes').url,
    '/aircraft/sgs-233-flight-erection-maintenance-manual.pdf'
  );
});

test('index.html renders reference labels as new-tab links', () => {
  const html = readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.match(html, /function formatLessonReferenceHtml/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /formatLessonReferenceHtml\(r\)/);
  assert.match(html, /linkifyEscapedUrls/);
});
