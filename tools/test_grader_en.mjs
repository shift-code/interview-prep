// Fairness tests of the offline grader (js/grader.js + js/text.js) for ENGLISH answers.
//
// The questions are embedded (hand-written, with `k` keys in the style of the English bank), so this test does not
// depend on how far the translation of data/en/*.json has got. Good answers are paraphrased, with typos, mixed case
// and loose punctuation; vague / off-topic / copied-question / «I don't know» / keyword-stuffing answers must score low.
// Plus unit checks of the English stemmer, stemMatch (positive and negative pairs), stop words and the tokenizer.
//
// Run: node tools/test_grader_en.mjs   (exit code 1 on failures)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'InterviewPrep', 'web');
const imp = f => import(pathToFileURL(path.join(web, 'js', f)).href);
const { gradeOffline, isGiveUp } = await imp('grader.js');
const { stem, stemMatch, tokenize, stems, isStop } = await imp('text.js');

let failures = 0, passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failures++; console.log(`FAIL  ${name}${detail ? `\n      ${detail}` : ''}`); }
}

const QS = {
  gil: {
    q: 'What is the GIL and how does it affect multithreading in Python?',
    a: 'The GIL (Global Interpreter Lock) is a mutex in CPython: only one thread can execute Python bytecode at a time. Threads therefore do not speed up CPU-bound code (use multiprocessing instead), but they work fine for I/O-bound tasks.',
    k: ['gil|global interpreter lock', 'mutex|lock', 'one thread|single thread', 'bytecode', 'cpu|cpu-bound', 'multiprocessing|processes', 'io|i/o'],
  },
  tuple: {
    q: 'How does a list differ from a tuple in Python?',
    a: 'A list is mutable, a tuple is immutable. A tuple can be a dictionary key (if its items are hashable), is slightly faster and uses less memory.',
    k: ['mutable|changeable', 'immutable|unchangeable', 'dict key|dictionary key|hashable', 'memory|faster'],
  },
  closure: {
    q: 'What is a closure in JavaScript?',
    a: 'A closure is a function that remembers the variables of its outer (lexical) scope and can still access them after the outer function has returned.',
    k: ['function', 'outer scope|lexical scope|lexical|outer function', 'variables|remember|capture', 'after|returned|finished'],
  },
  index: {
    q: 'What is a database index and when can it hurt?',
    a: 'An index is a separate data structure, usually a B-tree, that speeds up lookups and reads on a column. It hurts when the table is written often: every insert and update has to maintain the index, and it takes disk space.',
    k: ['b-tree|btree|tree', 'speed|fast|lookup|search', 'insert|update|write', 'disk|space|memory'],
  },
  rebase: {
    q: 'Merge vs rebase: what is the difference?',
    a: 'Merge creates a merge commit and keeps the history as it was. Rebase rewrites your commits on top of another branch, so the history becomes linear. Never rebase branches that others have already pulled.',
    k: ['merge commit|merge', 'rebase', 'rewrite|replay|on top', 'linear', 'shared|public|published|pushed|pulled'],
  },
  tcp: {
    q: 'TCP vs UDP: what are the differences?',
    a: 'TCP is connection-oriented: it guarantees delivery and ordering and has flow and congestion control. UDP is connectionless with no guarantees, but it is faster, which suits video, games and DNS.',
    k: ['connection', 'delivery|reliable|guarantee', 'order', 'congestion|flow control', 'udp', 'faster|fast|low latency|latency'],
  },
  https: {
    q: 'How does HTTPS differ from HTTP?',
    a: 'HTTPS is HTTP over TLS: the traffic is encrypted, the server proves its identity with a certificate, and it uses port 443. Plain HTTP sends everything in clear text, so passwords can be intercepted.',
    k: ['tls|ssl', 'encrypt', 'certificate', '443', 'clear text|plaintext|plain text|intercept'],
  },
  docker: {
    q: 'How is a Docker container different from a virtual machine?',
    a: 'A container shares the host kernel and is isolated with namespaces and cgroups, so it is lighter and starts faster. A virtual machine runs a whole guest OS on top of a hypervisor.',
    k: ['kernel|host kernel', 'namespaces|cgroups|isolat', 'lighter|light|faster|fast|lightweight', 'hypervisor', 'guest os|whole os|operating system'],
  },
  xss: {
    q: 'What is XSS and how do you defend against it?',
    a: 'XSS (cross-site scripting) is injecting a malicious script into a page, which then runs in other users\' browsers and steals cookies and sessions. Types: stored, reflected, DOM-based. Defence: output escaping, HTML sanitization, CSP and HttpOnly cookies.',
    k: ['xss|cross-site scripting', 'script|javascript', 'stored|reflected|dom', 'escap|sanitiz|encod', 'csp|content security policy', 'httponly|cookie'],
  },
  poly: {
    q: 'What is polymorphism?',
    a: 'Polymorphism is the ability to work with objects of different types through one common interface. For example, overriding a method in subclasses, overloading and generics.',
    k: ['interface|common interface|base type', 'override|overriding', 'different types|many forms|types', 'subclass|inheritance|derived'],
  },
  bsearch: {
    q: 'How does binary search work and what is its complexity?',
    a: 'Take a sorted array, compare the target with the middle element and discard the half where it cannot be. The complexity is O(log n).',
    k: ['sorted', 'middle|mid', 'half', 'o(log n)|logarithmic|log n'],
  },
  proc: {
    q: 'What is the difference between a process and a thread?',
    a: 'A process is an isolated program instance with its own address space. Threads live inside a process and share its memory, so they are cheaper to create but need synchronization to avoid data races.',
    k: ['process', 'thread', 'own memory|address space|isolated', 'share|shared memory', 'synchroniz|lock|race'],
  },
  async: {
    q: 'What is the difference between synchronous and asynchronous code?',
    a: 'Synchronous code runs step by step and each call blocks until it finishes. Asynchronous code starts an operation and continues without waiting; the result arrives later through a callback, promise or await.',
    k: ['synchronous', 'asynchronous', 'block', 'callback|promise|await|future'],
  },
  gc: {
    q: 'How does garbage collection work?',
    a: 'A garbage collector finds objects that are no longer reachable from the roots (stack variables, globals) and frees their memory automatically. Common approaches: reference counting and tracing (mark and sweep), often generational.',
    k: ['reachable|unreachable|no longer used', 'root', 'reference counting|refcount', 'mark and sweep|mark-and-sweep|tracing', 'generation'],
  },
  rest: {
    q: 'What are the principles of REST?',
    a: 'REST treats everything as a resource with its own URL; the HTTP verbs GET, POST, PUT and DELETE describe the action. The server is stateless: each request carries all the information it needs. Responses can be cached.',
    k: ['resource', 'get|post|put|delete|verb|method', 'stateless', 'cache|cacheable', 'url|uri'],
  },
  acid: {
    q: 'What does ACID mean?',
    a: 'Atomicity: a transaction is all or nothing. Consistency: data stays valid and constraints hold. Isolation: concurrent transactions do not interfere. Durability: once committed, data survives a crash.',
    k: ['atomic', 'consisten', 'isolat', 'durab', 'transaction'],
  },
  node: {
    q: 'What is Node.js and how does it handle many connections?',
    a: 'Node.js runs JavaScript on the V8 engine outside the browser. It is single-threaded with a non-blocking event loop and libuv, so one process can serve many connections with async I/O.',
    k: ['node.js|node', 'v8|engine', 'event loop', 'non-blocking|nonblocking|asynchronous|async', 'single-threaded|single thread'],
  },
  hash: {
    q: 'What is the complexity of lookup in a hash table?',
    a: 'On average O(1): the key is hashed to a bucket index. In the worst case, with many collisions, it degrades to O(n).',
    k: ['o(1)|constant', 'hash|bucket', 'collision', 'o(n)|worst case'],
  },
  cicd: {
    q: 'What is CI/CD?',
    a: 'Continuous integration automatically builds and tests every commit; continuous delivery or deployment automatically ships the verified build to staging or production.',
    k: ['continuous integration|ci', 'build|test', 'continuous delivery|continuous deployment|cd', 'automat', 'production|staging|deploy'],
  },
};

// [question, answer, expectation]  expectation: '>=N' | '<=N' | 'N..M'
const CASES = [
  // ---------- good answers: strong (>= 75) ----------
  ['gil', 'The GIL is a global lock inside CPython, so only a single thread runs bytecode at any moment. For CPU-bound work threads dont help, you should use multiprocessing; for I/O threads are okay.', '>=75'],
  ['gil', 'gil = global interpreter lock. its a mutex, one thread executes bytecode at a time. threads are useless for cpu bound stuff (use processes / multiprocessing) but fine for io', '>=75'],
  ['gil', 'GIL — Global Interpreter Lock; CPython lets only one thread execute bytecode at once. Multithreading is good for I/O-bound tasks, but for CPU-bound ones use multiprocessing.', '>=75'],
  ['tuple', 'Lists are mutable and tuples are immutable. Because of that a tuple is hashable and can be used as a dictionary key, and it takes less memory.', '>=75'],
  ['tuple', 'list can be changed (mutable) but tuple cant (immutable), thats why tuples are hashable, can be dict keys and are a bit faster / smaller in memory', '>=75'],
  ['closure', 'A closure is when a function captures variables from its outer lexical scope and keeps access to them even after the outer function has finished executing.', '>=75'],
  ['closure', 'closure: function which remembers variables from the outer scope, even after the outer function returned', '>=75'],
  ['index', 'An index is a separate structure (usually a B-Tree) which makes searching and reading by a column much faster. The downside: inserts and updates get slower since the index must be updated as well, plus it eats disk space.', '>=75'],
  ['index', 'index = b-tree on a column, speeds up lookups. bad when there are many writes - every insert/update touches the index too - and it uses extra space on disk', '>=75'],
  ['rebase', 'Merge makes a merge commit and preserves the history exactly as it happened, while rebase rewrites your commits on top of the other branch so the history stays linear. You should not rebase a branch that was already pushed and pulled by others.', '>=75'],
  ['rebase', 'rebase replays my commits on top of master => linear history, merge just adds a merge commit. never rebase published/shared branches', '>=75'],
  ['tcp', 'TCP is connection-oriented, guarantees delivery and the order of packets, has congestion control and flow control. UDP is connectionless and has no guarantees but its faster, good for video, games, DNS.', '>=75'],
  ['tcp', 'TCP: establishes a connection (handshake), reliable delivery, ordering, congestion/flow control. UDP: fire and forget, no guarantees, lower latency - used for streaming and DNS', '>=75'],
  ['https', 'In HTTPS everything is encrypted by TLS, the server shows a certificate to prove who it is, and the port is 443. With HTTP the data goes in plain text and somebody can intercept passwords.', '>=75'],
  ['docker', 'Containers share the host kernel and are isolated using namespaces and cgroups, so they are lightweight and start fast. A VM needs a full guest operating system running on a hypervisor.', '>=75'],
  ['xss', 'XSS means cross-site scripting: an attacker injects JavaScript into a page and it runs in the browsers of other users, stealing cookies and sessions. There are stored, reflected and DOM based variants. Protection: escaping of the output, sanitizing HTML, a CSP header and HttpOnly cookies.', '>=75'],
  ['poly', 'Polymorphism lets you work with objects of different types via a common interface. E.g. subclasses override a method, and there are overloading and generics too.', '>=75'],
  ['bsearch', 'It works on a sorted array: compare the value with the middle element, throw away the half that cannot contain it, repeat. Complexity is O(log n).', '>=75'],
  ['proc', 'A process is isolated and has its own address space; threads run inside a process and share its memory. Threads are cheaper, but you need locks / synchronization because of race conditions.', '>=75'],
  ['proc', 'Processes = separate memory, isolated. Threads = share the memory of one process, lighter, but need synchronisation (mutex) to avoid races.', '>=75'], // British spelling
  ['async', 'Synchronous code executes sequentially and every call blocks until it is done. Asynchronous code kicks off an operation and moves on without waiting, and you get the result later with a callback, a promise or await.', '>=75'],
  ['gc', 'The garbage collector looks for objects that are not reachable from the roots any more and frees them. Main strategies are reference counting and tracing (mark and sweep), usually with generations.', '>=75'],
  ['rest', 'In REST everything is a resource identified by a URL, the HTTP methods (GET, POST, PUT, DELETE) say what to do with it, the server is stateless and the responses may be cached.', '>=75'],
  ['acid', 'Atomicity - a transaction is all or nothing; Consistency - the data remains valid; Isolation - parallel transactions dont affect each other; Durability - committed data survives a crash.', '>=75'],
  ['node', 'Node.js is a JavaScript runtime built on the V8 engine. It is single-threaded but uses a non-blocking event loop (libuv), so one process handles lots of connections asynchronously.', '>=75'],
  ['hash', 'Average O(1) because the key is hashed and we jump straight to the bucket. When there are lots of collisions it can degrade to O(n) in the worst case.', '>=75'],
  ['cicd', 'CI automatically builds and tests each commit. CD (continuous delivery/deployment) then automatically ships the checked build to staging and production.', '>=75'],
  ['bsearch', 'binary search: sorted array, look at mid, drop half, O(log n)', '>=75'],

  // ---------- decent but incomplete: partial band ----------
  ['index', 'An index helps to find rows faster, like the table of contents in a book. It is bad if the table is changed all the time.', '10..70'],
  ['poly', 'Polymorphism is when one interface is used for objects of different classes and each of them behaves in its own way.', '10..75'],
  ['https', 'HTTPS is the secure version of HTTP, the data is encrypted with TLS so nobody can read it on the way.', '10..80'],

  // ---------- weak: vague, off-topic, copy of the question, give-ups ----------
  ['gil', "I don't know", '<=0'],
  ['gil', 'idk', '<=0'],
  ['gil', 'What is the GIL and how does it affect multithreading in Python?', '<=10'],
  ['gil', 'The GIL affects multithreading in Python. What is the GIL? It is the thing that affects multithreading.', '<=20'],
  ['gil', 'It is some kind of thing in Python which makes threads work somehow differently, you should probably avoid it in general.', '<=20'],
  ['https', 'HTTPS is better and safer than HTTP, every site should use it these days.', '<=20'],
  ['closure', 'This is a very important concept in JavaScript that is often asked at interviews. It is used everywhere.', '<=20'],
  ['index', 'Polymorphism is the ability to work with objects of different types through one common interface, for example overriding a method.', '<=15'], // off-topic
  ['docker', 'The GIL is a global lock in CPython: one thread runs bytecode at a time, use multiprocessing for CPU-bound work.', '<=20'], // off-topic
  ['xss', 'Some kind of attack on websites, hackers do something and everything breaks.', '<=25'],
  ['tcp', 'TCP', '<=10'],
  ['async', 'Synchronous and asynchronous are two different approaches that are used in programming a lot.', '<=25'],
  ['proc', 'A process and a thread are both things in an operating system and they are different from each other in many ways.', '<=25'],

  // ---------- keyword stuffing: capped below strong ----------
  ['gil', 'GIL lock mutex one thread bytecode cpu multiprocessing io interpreter', '<=60'],
  ['https', 'tls ssl encrypt certificate identity intercept 443 plaintext', '<=60'],
  ['xss', 'javascript script injection browser users stored reflected dom escaping sanitization csp httponly cookies', '<=60'],
  ['docker', 'kernel namespaces cgroups isolation lighter faster hypervisor guest os', '<=60'],
];

function inRange(score, exp) {
  if (exp.startsWith('>=')) return score >= Number(exp.slice(2));
  if (exp.startsWith('<=')) return score <= Number(exp.slice(2));
  const [lo, hi] = exp.split('..').map(Number);
  return score >= lo && score <= hi;
}

for (const [id, answer, exp] of CASES) {
  const r = gradeOffline(QS[id], answer);
  check(`${id} «${answer.slice(0, 50)}…» ${exp}`, inRange(r.score, exp),
    `score ${r.score}, missing: ${r.missing.join(', ')}`);
}

// each reference answer is a strong answer to its own question
for (const [id, q] of Object.entries(QS)) {
  const r = gradeOffline(q, q.a);
  check(`reference answer of «${id}» is strong`, r.score >= 75, `score ${r.score}, missing: ${r.missing.join(', ')}`);
}

// answers to the *other* questions must not be strong
{
  const ids = Object.keys(QS);
  let strong = 0, total = 0;
  for (const a of ids) for (const b of ids) if (a !== b) { total++; if (gradeOffline(QS[a], QS[b].a).score >= 75) strong++; }
  check(`off-topic reference answers are not strong (${strong}/${total})`, strong <= Math.ceil(total * 0.01));
}

// ---------- give-up detection in English ----------
check('isGiveUp variants', ["I don't know", 'i dont know', 'I do not know.', 'dunno', 'no idea', 'I have no idea', 'idk', 'skip', 'pass', 'IDK!!!'].every(isGiveUp));
check('isGiveUp: real answers are not give-ups', !isGiveUp("I don't know exactly, but I think it is a lock in the interpreter") && !isGiveUp('passive mode in FTP'));

// ---------- stemmer: same word, different form ----------
{
  const same = [
    ['thread', 'threads'], ['thread', 'threading'], ['thread', 'threaded'], ['process', 'processes'], ['process', 'processing'],
    ['process', 'processed'], ['process', 'processor'], ['query', 'queries'], ['cache', 'cached'], ['cache', 'caching'], ['cache', 'caches'],
    ['type', 'typed'], ['type', 'types'], ['run', 'running'], ['map', 'mapping'], ['map', 'mapped'], ['stop', 'stopped'],
    ['commit', 'committed'], ['refer', 'referred'], ['embed', 'embedded'], ['class', 'classes'], ['index', 'indexes'], ['index', 'indices'],
    ['child', 'children'], ['dependency', 'dependencies'], ['library', 'libraries'], ['connect', 'connection'], ['connect', 'connected'],
    ['migrate', 'migration'], ['create', 'creation'], ['validate', 'validation'], ['encrypt', 'encryption'], ['configure', 'configuration'],
    ['deploy', 'deployment'], ['manage', 'management'], ['develop', 'development'], ['robust', 'robustness'], ['quick', 'quickly'],
    ['automatic', 'automatically'], ['logic', 'logical'], ['function', 'functional'], ['scale', 'scalable'], ['scalable', 'scalability'],
    ['mutable', 'mutability'], ['immutable', 'immutability'], ['available', 'availability'], ['stable', 'stability'],
    ['optimize', 'optimise'], ['optimize', 'optimization'], ['optimize', 'optimisation'], ['optimize', 'optimizer'], ['serialize', 'serialization'],
    ['serialize', 'serialise'], ['behavior', 'behaviour'], ['behavior', 'behaviours'], ['center', 'centre'], ['analyze', 'analyse'],
    ['canceled', 'cancelled'], ['catalog', 'catalogue'], ['license', 'licence'], ['synchronize', 'synchronise'], ['organize', 'organisation'],
    ['write', 'written'], ['build', 'built'], ['choose', 'chosen'], ['database', 'db'], ['configuration', 'config'], ['repository', 'repo'],
    ['environment', 'env'], ['function', 'func'], ['parameter', 'params'], ['argument', 'args'], ['library', 'lib'], ['kubernetes', 'k8s'],
    ['javascript', 'js'], ['work', 'worker'], ['inherit', 'inheritance'], ['secure', 'security'], ['collect', 'collector'],
    ['integer', 'integers'], ['hash', 'hashing'], ['hash', 'hashes'], ['quick', 'quicksort'], ['heap', 'heapsort'],
  ];
  for (const [a, b] of same) check(`stemMatch ${a} ~ ${b}`, stemMatch(stem(a), stem(b)), `${stem(a)} / ${stem(b)}`);

  // typos (single edit / swap) of longer words
  const typos = [['interpreter', 'interpretor'], ['multiprocessing', 'multiprosessing'], ['polymorphism', 'polymorpism'], ['inheritance', 'inheritence'],
    ['encapsulation', 'incapsulation'], ['synchronization', 'syncronization'], ['asynchronous', 'asynchronus'], ['certificate', 'certifcate'],
    ['garbage', 'garbadge'], ['abstraction', 'abstaction'], ['algorithm', 'algoritm'], ['recursion', 'recurson'],
    ['receive', 'recieve']];
  for (const [a, b] of typos) check(`typo ${a} ~ ${b}`, stemMatch(stem(a), stem(b)), `${stem(a)} / ${stem(b)}`);

  // different words: must NOT match (antonyms, look-alikes, related-but-distinct tech terms)
  const diff = [
    ['sync', 'async'], ['synchronous', 'asynchronous'], ['mutable', 'immutable'], ['public', 'private'], ['encode', 'decode'],
    ['encrypt', 'decrypt'], ['inline', 'online'], ['include', 'exclude'], ['increase', 'decrease'], ['input', 'output'],
    ['upload', 'download'], ['push', 'pull'], ['stack', 'queue'], ['static', 'dynamic'], ['client', 'server'], ['compress', 'decompress'],
    ['thread', 'threat'], ['string', 'strong'], ['class', 'classic'], ['data', 'database'], ['state', 'static'], ['pass', 'password'],
    ['module', 'modulo'], ['access', 'accept'], ['except', 'accept'], ['lock', 'block'], ['import', 'export'], ['open', 'close'],
    ['read', 'write'], ['stable', 'unstable'], ['valid', 'invalid'], ['array', 'arrow'], ['pointer', 'printer'],
    ['integer', 'interface'], ['object', 'subject'], ['select', 'reject'], ['insert', 'inset'],
    ['hash', 'hashtag'], ['port', 'support'], ['list', 'listen'], ['test', 'text'],
    ['null', 'nil'], ['public', 'publish'], ['secure', 'insecure'], ['local', 'global'], ['true', 'false'],
  ];
  for (const [a, b] of diff) check(`stemMatch ${a} !~ ${b}`, !stemMatch(stem(a), stem(b)), `${stem(a)} / ${stem(b)}`);

  check('stem leaves short words and symbols alone', ['a', 'go', 'is', 'c++', 'c#', 'http2', 'o1', 'ologn'].every(w => stem(w) === w));
  check('stem leaves non-words alone', stem('snake_case') === 'snake_case' && stem('x86') === 'x86');
  check('Russian stems unchanged by the English rules', stem('потоков') === stem('потоки') && stem('сборщика') === stem('сборщик'));
}

// ---------- stop words ----------
{
  const stop = ['the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'of', 'to', 'in', 'on', 'for', 'with', 'and', 'or', 'it', 'they', 'we', 'you', 'what', 'which',
    'how', 'why', 'when', 'where', 'can', 'could', 'should', 'would', 'do', 'does', 'did', 'has', 'have', 'use', 'used', 'using', 'make', 'get', 'also', 'just', 'very',
    'not', 'no', 'as', 'from', 'by', 'at', 'than', 'then', 'that', 'this', 'there', 'their', 'eg', 'ie', 'etc'];
  for (const w of stop) check(`stop word «${w}»`, isStop(w));
  for (const w of ['null', 'new', 'none', 'true', 'false', 'type', 'set', 'sort', 'go', 'let', 'put', 'post', 'delete', 'thread', 'index', 'class', 'static', 'public', 'void', 'async', 'await'])
    check(`not a stop word «${w}»`, !isStop(w));
  check('stems() drops function words', JSON.stringify(stems('The threads are using the memory of the process')) === JSON.stringify(['thread', 'memori', 'process']));
}

// ---------- keywords that are stop words (raw-token fallback in matchConcept) ----------
{
  const q = { q: 'How do you check membership in SQL and Python?', a: 'Use IN in SQL and the in operator in Python; compare with is for identity.', k: ['in', 'is', 'sql', 'python'] };
  check('stop-word keys «in»/«is» are matched as raw tokens', gradeOffline(q, 'In SQL there is the IN predicate and in Python the in operator; is checks identity of two names in Python.').missing.length === 0);
  check('stop-word keys are still required', gradeOffline(q, 'SQL has a predicate and Python has an operator for membership testing of items.').missing.length >= 2);
  const q2 = { q: 'Which keyword compares identity?', a: 'The is operator compares object identity, == compares values.', k: ['is not|is', 'identity', 'operator'] };
  check('«is not» / «is» keys', gradeOffline(q2, "The 'is' operator checks identity of objects, unlike the equality operator, which compares values.").covered.length === 3);
}

// ---------- tokenizer: tech terms ----------
{
  const T = s => JSON.stringify(tokenize(s));
  check('c++ / c# / f#', T('C++, C# and F#') === JSON.stringify(['c++', 'c#', 'and', 'f#']));
  check('.NET / ASP.NET', T('.NET and ASP.NET Core') === JSON.stringify(['dotnet', 'and', 'aspnet', 'core']));
  check('Node.js / Vue.js', T('Node.js, Vue.js') === JSON.stringify(['nodejs', 'vuejs']));
  check('big-O notation', T('O(n), O(1), O(log n), O(n^2), O(n²), O(n log n)') === JSON.stringify(['on', 'o1', 'ologn', 'on2', 'on2', 'onlogn']));
  check('hyphenated words split', T('key-value, built-in') === JSON.stringify(['key', 'value', 'built', 'in']));
  check('e.g. / i.e.', T('e.g. this, i.e. that') === JSON.stringify(['eg', 'this', 'ie', 'that']));
  check('I/O', T('I/O-bound') === JSON.stringify(['io', 'bound']));
  check('CI/CD, TCP/IP', T('CI/CD over TCP/IP') === JSON.stringify(['ci', 'cd', 'over', 'tcp', 'ip']));
  check('HTTP/2 = HTTP2', T('HTTP/2') === T('HTTP2'));
  check('contractions', T("don't, it's, can't, won't, isn't") === JSON.stringify(['do', 'not', 'it', 'can', 'not', 'will', 'not', 'is', 'not']));
  check('curly apostrophes', T('doesn’t, object’s') === JSON.stringify(['does', 'not', 'object']));
  check('dunder names', T('__init__ and __enter__') === JSON.stringify(['init', 'and', 'enter']));
  check('functions in brackets', T('MAX(salary)') === JSON.stringify(['max', 'salary']));
}

// ---------- robustness ----------
{
  const q = QS.gil;
  for (const bad of [undefined, null, '', '   ', 42, '?', '???', '-', "I don't know", 'dunno', 'no idea', 'skip']) {
    const r = gradeOffline(q, bad);
    check(`degenerate answer ${JSON.stringify(bad)} -> 0`, r.score === 0 && r.verdict === 'weak');
  }
  check('case and punctuation do not matter', gradeOffline(QS.rebase, 'MERGE MAKES A MERGE COMMIT!!! REBASE REWRITES COMMITS ON TOP OF ANOTHER BRANCH --> LINEAR HISTORY. DONT REBASE PUBLISHED BRANCHES.').score >= 75);
  check('extra whitespace/newlines do not matter', gradeOffline(QS.https, 'HTTPS =\n  HTTP over TLS,\n\n  traffic is encrypted;\tserver has a   certificate,\r\n port 443;  HTTP is plain text so it can be intercepted').score >= 75);
  check('very long answer does not throw', gradeOffline(QS.gil, 'word '.repeat(5000)).score >= 0);
}

console.log(`grader (en): ${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
