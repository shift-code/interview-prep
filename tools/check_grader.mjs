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
const dataDir = path.join(web, 'data');
const ids = JSON.parse(fs.readFileSync(path.join(dataDir, 'index.json'), 'utf8'));

const weakKeys = [];
let offTopic = 0, offTopicStrong = 0, offTopicSum = 0;
for (const id of ids) {
  const qs = JSON.parse(fs.readFileSync(path.join(dataDir, `${id}.json`), 'utf8')).questions;
  qs.forEach((q, i) => {
    const own = gradeOffline(q, q.a);
    if (own.score < 75) weakKeys.push(`${id} ${own.score} «${q.q}» — не найдено: ${own.missing.join(', ')}`);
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
