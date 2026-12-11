#!/usr/bin/env node
/**
 * One-time conversion of the six-section lesson markdown in
 * content/cfi-g-lessons/source into the eleven-section layout.
 * Legacy lessons are read from the JSON built from the current sources, mapped
 * with src/lessonPlanFormat.js, and written back as markdown that
 * scripts/build-cfi-g-lesson-plans.mjs parses.
 *
 * Usage: node scripts/restructure-lesson-sources.mjs
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanObjectiveText, toRestructuredLesson } from '../src/lessonPlanFormat.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const LESSONS_DIR = path.join(ROOT, 'content', 'cfi-g-lessons');
const SRC_DIR = path.join(LESSONS_DIR, 'source');

const AREA_FILES = {
  VII: 'area-vii-launches-and-landings.md',
  VIII: 'area-viii-fundamentals-of-flight.md',
  IX: 'area-ix-performance-airspeeds.md',
  X: 'area-x-soaring-techniques.md',
  XI: 'area-xi-performance-maneuvers.md',
  XII: 'area-xii-slow-flight-stalls-spins.md'
};

function slugAnchor(title) {
  return String(title)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

function scheduleMarkdown(lesson) {
  const lines = lesson.schedule.map((s) => {
    const detail = s.detail ? ` — ${s.detail}` : '';
    return `- ${s.item} ${s.minutes} minute${s.minutes === 1 ? '' : 's'}${detail}`;
  });
  lines.push(
    '',
    `**Total:** ${lesson.schedule_total_minutes} minutes (flight lesson ${lesson.planned_flight_minutes} minutes).`
  );
  return lines.join('\n');
}

function errorsTable(errors) {
  const rows = errors.map((e) => `| ${e.cue} | ${e.cause} | ${e.correction} |`);
  return ['| Cue you notice | Likely cause | Correction you coach |', '| --- | --- | --- |', ...rows].join('\n');
}

function lessonMarkdown(legacy, lesson) {
  return [
    `## ${lesson.title}`,
    '',
    `> **Affirmation:** ${lesson.affirmation}`,
    '',
    `**Student objective:** ${legacy.student_objective}`,
    '',
    '### 1. Affirmation',
    '',
    lesson.affirmation,
    '',
    '### 2. Objective',
    '',
    cleanObjectiveText(lesson.objective),
    '',
    '### 3. Schedule',
    '',
    scheduleMarkdown(lesson),
    '',
    '### 4. Equipment, Setup and Safety',
    '',
    lesson.equipment_setup_safety,
    '',
    '### 5. Instructor Actions',
    '',
    lesson.instructor_actions,
    '',
    '### 6. Student Actions',
    '',
    lesson.student_actions,
    '',
    '### 7. Completion Standards',
    '',
    lesson.completion_standards,
    '',
    '### 8. Common Errors',
    '',
    errorsTable(lesson.common_errors || []),
    '',
    '### 9. Teaching Aid and Understanding Check',
    '',
    `**Aid:** ${lesson.teaching_aid}`,
    '',
    `**Check:** ${lesson.understanding_check}`,
    '',
    '### 10. References',
    '',
    (lesson.references || []).map((r) => `- ${r}`).join('\n'),
    '',
    '### 11. Notes Log',
    '',
    lesson.notes_log,
    '',
    '---',
    `*PTS task: ${lesson.pts_task}*`,
    ''
  ].join('\n');
}

async function main() {
  const index = JSON.parse(await readFile(path.join(LESSONS_DIR, 'index.json'), 'utf8'));
  const names = (await readdir(SRC_DIR)).filter((n) => n.endsWith('.md'));
  let converted = 0;
  const perArea = {};

  for (const area of index.areas) {
    const file = AREA_FILES[area.area];
    if (!file || !names.includes(file)) throw new Error(`No source file for area ${area.area}`);
    const current = await readFile(path.join(SRC_DIR, file), 'utf8');
    if (/^### 1\. Affirmation$/m.test(current)) {
      console.log(`${file}: already restructured, skipped`);
      continue;
    }
    const head = current.split(/\n## Lessons in this file/)[0].trimEnd();
    const blocks = [];
    const toc = ['## Lessons in this file'];
    for (const id of area.lesson_ids) {
      const legacy = JSON.parse(await readFile(path.join(LESSONS_DIR, `${id}.json`), 'utf8'));
      if (legacy.schedule_version === 2) throw new Error(`${id} is already restructured`);
      const lesson = toRestructuredLesson(legacy);
      blocks.push(lessonMarkdown(legacy, lesson));
      toc.push(`- [${lesson.title}](#${slugAnchor(lesson.title)})`);
      converted += 1;
      perArea[area.area] = (perArea[area.area] || 0) + 1;
    }
    const out = `${head}\n\n${toc.join('\n')}\n\n---\n${blocks.join('\n\n')}`;
    await writeFile(path.join(SRC_DIR, file), out.endsWith('\n') ? out : `${out}\n`);
    console.log(`${file}: ${area.lesson_ids.length} lessons`);
  }
  console.log(`Converted ${converted} lessons`, perArea);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
