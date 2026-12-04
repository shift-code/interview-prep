// Sanity checks for the offline grader against the whole question bank.
//
//  1. Every reference answer must score as «strong» against its own key concepts —
//     otherwise the keys are written badly (typo, wrong stem, word not in the answer).
//  2. Answers to *other* questions of the same category must not pass as strong —
//     otherwise the keys are too generic.
//
// Run: node tools/check_grader.mjs   (exit code 1 on failures)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'InterviewPrep', 'web');
const { gradeOffline } = await import(pathToFileURL(path.join(web, 'js', 'grader.js')).href);
const rootDir = path.join(web, 'data');
const ids = JSON.parse(fs.readFileSync(path.join(rootDir, 'index.json'), 'utf8'));
// Content languages: the Russian originals in data/, translations in data/<lang>/. `--lang en` checks one.
const only = process.argv.includes('--lang') ? process.argv[process.argv.indexOf('--lang') + 1] : null;
const langs = ['ru', ...fs.readdirSync(rootDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)]
  .filter(l => !only || l === only);

const weakKeys = [];
let offTopic = 0, offTopicStrong = 0, offTopicSum = 0;
for (const lang of langs) for (const id of ids) {
  const dir = lang === 'ru' ? rootDir : path.join(rootDir, lang);
  if (!fs.existsSync(path.join(dir, `${id}.json`))) continue; // translation in progress
  const qs = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')).questions;
  qs.forEach((q, i) => {
    const own = gradeOffline(q, q.a);
    if (own.score < 75) weakKeys.push(`${lang}/${id} ${own.score} «${q.q}» — не найдено: ${own.missing.join(', ')}`);
    for (const shift of [1, 7, 13]) {
      const other = qs[(i + shift) % qs.length];
      if (other === q) continue;
      const r = gradeOffline(q, other.a);
      offTopic++; offTopicSum += r.score;
      if (r.score >= 75) offTopicStrong++;
    }
  });
}

const strongShare = offTopicStrong / offTopic;
console.log(`own answers below 75: ${weakKeys.length}`);
console.log(`off-topic answers: ${offTopic}, mean score ${(offTopicSum / offTopic).toFixed(1)}, rated strong ${offTopicStrong}`);
weakKeys.forEach(l => console.log('  ' + l));
// A few strong off-topic hits are expected between genuinely overlapping questions.
const failed = weakKeys.length > 0 || strongShare > 0.005;
if (failed) console.log('FAILED');
process.exit(failed ? 1 : 0);
