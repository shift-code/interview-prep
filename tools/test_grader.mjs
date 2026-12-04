// Fairness tests for the offline grader (js/grader.js + js/text.js) on real questions from the bank.
//
// Good answers written the way people actually answer — paraphrased, in Russian with English terms,
// with typos, terse — must score well. Vague, off-topic, copied-question, «не знаю» and bare
// keyword lists must score low. Plus unit checks of stemming/matching and edge-case inputs.
//
// Run: node tools/test_grader.mjs   (exit code 1 on failures)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setupLocale } from './test_i18n_setup.mjs';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'InterviewPrep', 'web');
await setupLocale('ru'); // grader texts come from locales/<lang>/grader.json
const imp = f => import(pathToFileURL(path.join(web, 'js', f)).href);
const { gradeOffline, verdictFor, isGiveUp } = await imp('grader.js');
const { stem, stemMatch, tokenize } = await imp('text.js');

const cache = new Map();
function Q(cat, re) {
  if (!cache.has(cat)) cache.set(cat, JSON.parse(fs.readFileSync(path.join(web, 'data', `${cat}.json`), 'utf8')).questions);
  const q = cache.get(cat).find(x => re.test(x.q));
  if (!q) throw new Error(`question not found: ${cat} ${re}`);
  return q;
}

let failures = 0, passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failures++; console.log(`FAIL  ${name}${detail ? `\n      ${detail}` : ''}`); }
}

// [category, question, answer, expectation]  expectation: '>=N' | '<=N' | 'N..M'
const CASES = [
  // ---------- good answers: should be strong (>= 75) ----------
  ['python', /GIL/, 'GIL это глобальная блокировка интерпретатора в CPython, из-за нее байткод в один момент выполняет только один поток. Поэтому для CPU-bound задач потоки не ускоряют, лучше multiprocessing, а для задач с вводом-выводом (сеть, файлы) потоки нормально работают.', '>=75'],
  ['python', /GIL/, 'гил это глобальный лок интерпритатора, тоесть одновременно байт-код может выполнять только один поток. для io задач потоки норм, для вычислений нужны процессы (multiprocessing)', '>=75'],
  ['python', /GIL/, 'Global Interpreter Lock — мьютекс в CPython: один поток исполняет байткод. Потоки годятся для I/O, CPU-задачи распараллеливают через multiprocessing.', '>=75'],
  ['javascript', /[Зз]амыкан/, 'Замыкание — это когда функция запоминает переменные из внешней (лексической) области видимости и имеет к ним доступ даже после того, как внешняя функция завершилась.', '>=75'],
  ['javascript', /[Зз]амыкан/, 'closure — функция которая захватывает переменные из внешнего скоупа и помнит их после завершения внешней функции', '>=75'],
  ['sql', /[Ии]ндекс/, 'Индекс это отдельная структура данных, обычно B-дерево (b-tree), которая ускоряет поиск и чтение по колонке. Вред: замедляет вставку и обновление (insert/update), занимает место на диске, бесполезен при низкой селективности.', '>=75'],
  ['git', /Merge vs rebase/, 'merge создает коммит слияния и сохраняет историю как есть, а rebase переписывает коммиты поверх другой ветки и история получается линейной. Ребейзить опубликованные ветки, с которыми работают другие, нельзя.', '>=75'],
  ['oop', /[Пп]олиморф/, 'Полиморфизм — возможность работать с объектами разных типов через один общий интерфейс. Например переопределение метода в наследниках, перегрузка и дженерики (generic).', '>=75'],
  ['network', /HTTPS/, 'в https данные шифруются через tls, есть сертификат сервера, работает на 443 порту. в http все идет открытым текстом и пароли можно перехватить', '>=75'],
  ['javascript', /Event Loop/i, 'Event loop берет задачи из очередей когда стек вызовов (call stack) пуст. Сначала выполняются все микрозадачи (promise.then), потом одна макрозадача (setTimeout, события), потом браузер может сделать рендер.', '>=75'],
  ['python', /декоратор/i, 'Декоратор — функция, которая принимает другую функцию и возвращает обертку (wrapper), добавляя поведение. Пример: def log(fn): @functools.wraps(fn) def wrapper(*a): print(1); return fn(*a); return wrapper', '>=75'],
  ['java', /принципы ООП/, 'инкапсуляция, наследование, полиморфизм, абстракция', '>=75'], // enumeration question: a list IS the answer
  ['java', /принципы ООП/, 'Инкапсуляция, наследованние, полиморфизм и абстракция', '>=75'], // typo
  ['python', /list.*tuple/, 'Список изменяемый (mutable), а кортеж неизменяемый. Поэтому tuple хешируемый и может быть ключом словаря, и он занимает меньше памяти.', '>=75'],
  ['algorithms', /бинарный поиск/, 'Берем отсортированный массив, сравниваем искомое со средним элементом (mid) и отбрасываем половину, где его точно нет. Сложность O(log n).', '>=75'],
  ['network', /TCP vs UDP/, 'TCP устанавливает соединение, гарантирует доставку и порядок пакетов, есть контроль перегрузки. UDP работает без соединения и без гарантий, зато быстрее — подходит для видео, игр, DNS.', '>=75'],
  ['devops', /Docker/, 'Docker упаковывает приложение со всеми зависимостями в образ. Контейнер использует ядро хоста и изолируется через namespaces и cgroups, поэтому он легче и быстрее виртуалки, где через гипервизор поднимается целая ОС.', '>=75'],
  ['javascript', /`==`/, '=== это строгое сравнение, без приведения типов, а == сначала приводит типы (coercion), поэтому \'1\' == 1 дает true.', '>=75'],
  ['security', /Что такое XSS/, 'XSS — внедрение вредоносного скрипта (JavaScript) на страницу, он выполняется в браузере других пользователей и крадет куки и сессии. Бывает stored, reflected и DOM-based. Защита — экранирование вывода, санитизация HTML, CSP и HttpOnly куки.', '>=75'],

  // ---------- decent but incomplete: partial range ----------
  ['sql', /[Ии]ндекс/, 'Индекс нужен чтобы быстрее искать данные в таблице, как оглавление в книге. Вреден когда таблица часто изменяется, потому что каждый insert и update должен обновить индекс, и он занимает дополнительное место.', '40..85'],
  ['oop', /[Пп]олиморф/, 'Полиморфизм это когда один и тот же код работает с разными типами объектов через общий интерфейс, например метод draw() вызывается у Circle и Square и каждый переопределяет его по своему.', '45..90'],
  ['git', /git fetch/, 'fetch скачивает изменения из удаленного репозитория, но не меняет мои локальные ветки, а pull это fetch плюс merge в текущую ветку.', '>=75'],

  // ---------- should be weak ----------
  ['python', /GIL/, 'не знаю', '<=0'],
  ['python', /GIL/, 'Не знаю, честно.', '<=0'],
  ['python', /GIL/, 'Что такое GIL и как он влияет на многопоточность?', '<=10'],
  ['python', /GIL/, 'GIL влияет на многопоточность. Что такое GIL? Это то, как он влияет на многопоточность.', '<=20'],
  ['python', /GIL/, 'Это такая штука в питоне, которая влияет на многопоточность, ну короче она как-то мешает, лучше так не делать.', '<=20'],
  ['network', /HTTPS/, 'HTTPS безопаснее чем HTTP, его надо использовать на всех сайтах.', '<=20'],
  ['javascript', /[Зз]амыкан/, 'Это очень важная концепция в JavaScript, которую часто спрашивают на собеседованиях. Она используется повсеместно.', '<=20'],
  ['sql', /[Ии]ндекс/, 'Полиморфизм — возможность работать с объектами разных типов через общий интерфейс. Например, переопределение метода в наследниках.', '<=15'], // off-topic
  ['devops', /Docker/, 'GIL это глобальная блокировка интерпретатора, один поток выполняет байткод, для I/O потоки, для CPU multiprocessing.', '<=20'], // off-topic
  ['security', /Что такое XSS/, 'Ну это какая-то атака на сайты, хакеры что-то делают и все ломается.', '<=25'],
  ['behavioral', /конфликт/, 'У меня не было конфликтов, я со всеми лажу.', '<=25'],
  ['python', /GIL/, 'GIL', '<=10'],

  // ---------- keyword stuffing: capped below strong ----------
  ['python', /GIL/, 'GIL блокировка lock один поток байткод интерпретатор io multiprocessing процесс', '<=60'],
  ['network', /HTTPS/, 'tls ssl шифр сертификат подлинность перехват 443', '<=60'],
  ['security', /Что такое XSS/, 'javascript скрипт внедрение браузер пользователи stored reflected dom экранирование санитизация csp httponly', '<=60'],
  ['devops', /Docker/, 'образ зависимости ядро хоста namespaces cgroups изоляция легче быстрее гипервизор ос', '<=60'],
];

function inRange(score, exp) {
  if (exp.startsWith('>=')) return score >= Number(exp.slice(2));
  if (exp.startsWith('<=')) return score <= Number(exp.slice(2));
  const [lo, hi] = exp.split('..').map(Number);
  return score >= lo && score <= hi;
}

for (const [cat, re, answer, exp] of CASES) {
  const r = gradeOffline(Q(cat, re), answer);
  check(`${cat} «${answer.slice(0, 50)}…» ${exp}`, inRange(r.score, exp),
    `score ${r.score}, missing: ${r.missing.join(', ')} — ${r.summary}`);
}

// ---------- result shape (views rely on it) ----------
{
  const r = gradeOffline(Q('python', /GIL/), 'GIL — блокировка, только один поток выполняет байткод');
  const keys = ['engine', 'score', 'verdict', 'covered', 'missing', 'mistakes', 'summary'];
  check('result shape', keys.every(k => k in r) && r.engine === 'offline' && Array.isArray(r.covered) &&
    Array.isArray(r.missing) && Array.isArray(r.mistakes) && typeof r.summary === 'string' && Number.isInteger(r.score));
  check('verdict matches score', r.verdict === verdictFor(r.score).id);
  check('keyword-list note explains the cap',
    /перечень терминов/.test(gradeOffline(Q('network', /HTTPS/), 'tls ssl шифр сертификат подлинность перехват 443').summary));
  check('verdict titles are localized (ru)', verdictFor(90).title === 'Сильный ответ' && verdictFor(50).title === 'Частично верно' && verdictFor(10).title === 'Нужно подтянуть');
}

// ---------- localization: the same logic, feedback in the interface language ----------
{
  const { t, missing } = await imp('i18n.js');
  const q = Q('network', /HTTPS/);
  const KW = 'tls ssl шифр сертификат подлинность перехват 443';
  const byLang = {};
  for (const lang of ['ru', 'en']) {
    await setupLocale(lang);
    const give = gradeOffline(q, 'не знаю'), list = gradeOffline(q, KW), short = gradeOffline(q, 'https безопаснее');
    byLang[lang] = [give.score, list.score, short.score, give.missing.join(), list.covered.join()];
    check(`${lang}: give-up summary is the grader.note.giveUp string`, give.summary === t('grader.note.giveUp'));
    check(`${lang}: keyword-list summary is the grader.note.keywordList string`, list.summary.includes(t('grader.note.keywordList')));
    check(`${lang}: short-answer summary is the grader.note.tooShort string`, short.summary.includes(t('grader.note.tooShort')));
    check(`${lang}: verdict title differs per verdict`, new Set([90, 50, 10].map(s => verdictFor(s).title)).size === 3);
  }
  check('en feedback is English, ru feedback is Russian', !/[А-Яа-я]/.test(gradeOffline(q, 'idk').summary) && /ответ/i.test(t('grader.note.giveUp')) === false);
  check('scores and concept lists do not depend on the interface language', JSON.stringify(byLang.ru) === JSON.stringify(byLang.en));
  check('no grader/common key is missing in ru or en', ![...missing].some(k => /^(grader|common)\./.test(k)), [...missing].join(', '));
  await setupLocale('ru');
}

// ---------- robustness ----------
{
  const q = Q('python', /GIL/);
  for (const bad of [undefined, null, '', '   ', 42, '?', '???', '-', 'хз', 'idk', "I don't know", 'не помню', 'Без понятия']) {
    const r = gradeOffline(q, bad);
    check(`degenerate answer ${JSON.stringify(bad)} → 0`, r.score === 0 && r.verdict === 'weak');
  }
  check('missing keys → derived concepts', gradeOffline({ q: 'Что такое X?', a: 'Мьютекс защищает разделяемые данные от гонок' }, 'мьютекс защищает разделяемые данные от гонок потоков').score >= 75);
  check('question without answer text does not throw', gradeOffline({ q: 'x' }, 'какой-то ответ из нескольких слов тут').score >= 0);
  check('verdictFor(NaN) is weak', verdictFor(NaN).id === 'weak' && verdictFor(undefined).id === 'weak');
  check('verdict thresholds', verdictFor(75).id === 'strong' && verdictFor(74).id === 'partial' && verdictFor(45).id === 'partial' && verdictFor(44).id === 'weak');
  check('isGiveUp: real answers are not give-ups', !isGiveUp('не знаю точно, но кажется это блокировка интерпретатора') && !isGiveUp('пасcивный режим FTP') &&
    !isGiveUp("I don't know exactly, but it is a lock") && !isGiveUp('skip list is a probabilistic structure') && !isGiveUp('pass by reference'));
  check('isGiveUp: variants', ['Не знаю.', 'не знаю!', 'я не знаю', 'незнаю', 'не уверен', 'забыл', 'dunno', 'no idea', 'idk', 'IDK.', "don't know", "I don't know", 'I do not know', 'Dunno...', 'skip', 'pass', 'Pass.'].every(isGiveUp));
}

// ---------- text.js: conservative stemming ----------
{
  const same = [['сборщик', 'сборщика'], ['потоки', 'потоков'], ['threads', 'thread'], ['завершения', 'завершилась'],
    ['сохраняет', 'сохранение'], ['исключение', 'исключения'], ['класс', 'клас'], ['изменяемый', 'изменяемые'], ['интерпретатора', 'интерпритатора']];
  for (const [a, b] of same) check(`stemMatch ${a} ~ ${b}`, stemMatch(stem(a), stem(b)));
  // (the older prefix rule already joins e.g. «конструктор»/«конструкция»; the new same-root rule must not add more)
  const diff = [['процесс', 'прогресс'], ['индекс', 'индукция'], ['перегрузка', 'переопределение'], ['mutable', 'immutable'],
    ['транзакция', 'трансляция'], ['синхронный', 'асинхронный'], ['параметр', 'параллельный'],
    ['asynchronous', 'synchronous'], ['атомарный', 'томарный']];
  for (const [a, b] of diff) check(`stemMatch ${a} ≁ ${b}`, !stemMatch(stem(a), stem(b)));
  check('tokenize keeps tech terms', JSON.stringify(tokenize('C++, C#, O(log n), __init__')) === JSON.stringify(['c++', 'c#', 'ologn', 'init']));
}

console.log(`grader: ${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
