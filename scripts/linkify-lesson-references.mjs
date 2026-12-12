#!/usr/bin/env node
/**
 * Rewrite every lesson reference to "Label — URL" when a public source exists.
 * Updates content/cfi-g-lessons/*.json and matching ### 10. References blocks in source/*.md
 */
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatStoredReference, resolveLessonReference } from '../src/lessonReferenceLinks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const LESSONS = path.join(ROOT, 'content', 'cfi-g-lessons');
const SOURCE = path.join(LESSONS, 'source');

function rewriteMarkdownReferences(md) {
  return md.replace(
    /(###\s+10\.\s+References\s*\n)([\s\S]*?)(?=\n###\s+11\.\s+Notes Log)/g,
    (full, head, body) => {
      const lines = body.split('\n');
      const out = lines.map((line) => {
        const m = line.match(/^(\s*-\s+)(.+)$/);
        if (!m) return line;
        return m[1] + formatStoredReference(m[2].trim());
      });
      return head + out.join('\n');
    }
  );
}

async function main() {
  const stats = {
    lessons: 0,
    refs: 0,
    linked: 0,
    plain: 0,
    plainList: []
  };

  const names = (await readdir(LESSONS)).filter(
    (n) => n.endsWith('.json') && n !== 'index.json' && n !== 'area-intros.json'
  );

  for (const name of names) {
    const file = path.join(LESSONS, name);
    const lesson = JSON.parse(await readFile(file, 'utf8'));
    if (!Array.isArray(lesson.references)) continue;
    stats.lessons += 1;
    const next = [];
    for (const raw of lesson.references) {
      stats.refs += 1;
      const resolved = resolveLessonReference(raw);
      const stored = formatStoredReference(raw);
      next.push(stored);
      if (resolved.linked) stats.linked += 1;
      else {
        stats.plain += 1;
        stats.plainList.push({ id: lesson.id, text: resolved.label });
      }
    }
    lesson.references = next;
    await writeFile(file, JSON.stringify(lesson, null, 2) + '\n');
  }

  const mdNames = (await readdir(SOURCE)).filter((n) => n.endsWith('.md') && !n.startsWith('_'));
  for (const name of mdNames) {
    const file = path.join(SOURCE, name);
    const md = await readFile(file, 'utf8');
    const updated = rewriteMarkdownReferences(md);
    if (updated !== md) await writeFile(file, updated);
  }

  console.log(
    JSON.stringify(
      {
        lessons: stats.lessons,
        references: stats.refs,
        linked: stats.linked,
        plain: stats.plain,
        plain_examples: stats.plainList.slice(0, 40)
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
