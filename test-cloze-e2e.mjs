// End-to-end test for the cloze (完形填空) generation branch.
// Verifies: session -> analysis(classifies as 完形) -> practice generation returns same-form cloze.
const BASE = 'http://localhost:3010';

async function post(path, body, timeoutMs = 120000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}: ${JSON.stringify(json)}`);
    return json;
  } finally {
    clearTimeout(t);
  }
}

async function get(path) {
  const res = await fetch(BASE + path);
  return res.json();
}

function assert(cond, msg) {
  if (!cond) {
    console.error('  ✗ FAIL:', msg);
    throw new Error('Assertion failed: ' + msg);
  }
  console.log('  ✓', msg);
}

// A realistic 中考-style cloze passage (blanks marked inline).
const CLOZE_TEXT = `Last Sunday, my class went to a farm for a study trip. It was a (1)_____ day and everyone felt excited. When we arrived, the farmer (2)_____ us around his orchard. He told us how apples (3)_____ from flowers to fruit. Some students helped pick the apples, (4)_____ others learned to make fresh juice. At noon we had a picnic under a big tree. The food (5)_____ delicious because we were so hungry. Before leaving, the farmer gave each of us an apple as a (6)_____. On the way back, I thought about how much I (7)_____ this trip. It taught me that hard work (8)_____ sweet results.`;

(async () => {
  console.log('\n=== Step 0: find student 小林 ===');
  const students = (await get('/api/v1/students')).data?.students ?? [];
  const lin = students.find((s) => s.name?.includes('小林')) ?? students[0];
  assert(lin && lin.id, 'found a student to use');
  const studentId = lin.id;
  console.log('  using student:', lin.name, studentId);

  console.log('\n=== Step 1: create session ===');
  const sess = (await post('/api/v1/sessions', { studentId, sessionType: 'english_practice', sourceType: 'text' })).data;
  assert(sess.sessionId, 'session created');
  const sessionId = sess.sessionId;
  console.log('  sessionId:', sessionId);

  console.log('\n=== Step 2: analyze the cloze (expect questionType ~ 完形) ===');
  const an = (await post('/api/v1/question-analyses', {
    studentId,
    sessionId,
    questionText: CLOZE_TEXT,
    studentComment: '这一篇完形我总错动词时态，帮我看看',
  })).data;
  assert(an.analysisId, 'analysis created');
  console.log('  questionType returned by AI:', an.questionType);
  assert(/完形|cloze/i.test(an.questionType || ''), 'AI classified it as 完形填空 (triggers cloze branch)');
  const analysisId = an.analysisId;

  console.log('\n=== Step 3: generate practice (expect same-form cloze, 8 blanks) ===');
  const gen = (await post('/api/v1/practice-questions/generate', { studentId, analysisId })).data;
  const questions = gen.questions ?? [];
  console.log('  returned question count:', questions.length);
  assert(questions.length === 8, 'returns exactly 8 blanks for a cloze');

  const clozeQs = questions.filter((q) => q.variantType === 'cloze');
  assert(clozeQs.length === 8, 'all 8 are variantType="cloze"');

  const groupIds = new Set(questions.map((q) => q.clozeGroupId));
  assert(groupIds.size === 1, 'all blanks share a single clozeGroupId');
  const groupId = [...groupIds][0];
  assert(!!groupId, 'clozeGroupId is present');

  assert(!!questions[0].clozePassage, 'clozePassage is present');
  const hasMarkers = /___\s*\d+\s*___/.test(questions[0].clozePassage);
  assert(hasMarkers, 'clozePassage contains ___N___ blank markers');

  // blank indices should be 1..8 in order
  const idxs = questions.map((q) => q.blankIndex).sort((a, b) => a - b);
  assert(JSON.stringify(idxs) === JSON.stringify([1,2,3,4,5,6,7,8]), 'blankIndex runs 1..8');

  // each blank must have 4 options. correctOption is intentionally hidden from the
  // generation response (anti-cheat) and only revealed after the student attempts.
  const first = questions[0];
  assert(Array.isArray(first.options) && first.options.length === 4, 'blank 1 has 4 options');
  assert(first.correctOption === undefined, 'correctOption hidden in generation response (anti-cheat, by design)');

  console.log('\n=== Step 4: submit one practice attempt (verifies attempt/weak-point chain) ===');
  const attempt = (await post('/api/v1/practice-attempts', {
    practiceQuestionId: first.practiceQuestionId,
    studentId,
    selectedOption: 'A',
    confidenceLevel: 'sure',
  })).data;
  assert(attempt.recorded === true, 'practice attempt recorded');
  assert(typeof attempt.isCorrect === 'boolean', 'attempt returns isCorrect boolean');
  assert(['A','B','C','D'].includes(attempt.correctOption), 'attempt reveals a valid correctOption (proves stored value is valid)');
  assert(!!attempt.explanation, 'attempt returns explanation (feedback/weak-point chain works)');

  console.log('\n=== Step 5: confirm frontend bundle serves the cloze renderer ===');
  const html = await (await fetch(BASE + '/')).text();
  assert(/renderClozeGroup/.test(html), 'frontend HTML includes renderClozeGroup');
  assert(/cloze-passage/.test(html), 'frontend HTML includes .cloze-passage styling');

  console.log('\n✅ ALL CHECKS PASSED — cloze branch works end-to-end.');
  console.log('   groupId:', groupId);
  console.log('   sample passage head:', questions[0].clozePassage.slice(0, 80).replace(/\n/g, ' '), '...');
})().catch((e) => {
  console.error('\n❌ TEST FAILED:', e.message);
  process.exit(1);
});
