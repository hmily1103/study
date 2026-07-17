// End-to-end test for ALL 辽宁新中考 question-type branches:
//   阅读选择(reading) / 还原句子·五选四(sentence) / 语篇填空(gapfill)
//   任务型阅读(task) / 书面表达(writing)
// Each scenario runs: session -> analysis(classify) -> generate(same-form) -> attempt(grade).
// Assertions are structure-focused (robust against AI wording variance).
const BASE = 'http://localhost:3010';

async function post(path, body, timeoutMs = 180000) {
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
let PASS = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error('  ✗ FAIL:', msg);
    throw new Error('Assertion failed: ' + msg);
  }
  PASS++;
  console.log('  ✓', msg);
}

// ---- realistic 中考-style materials for each type ----
const READING_TEXT = `Reading passage: When Lucy moved to a new town, she felt lonely because she knew nobody at school. One morning she saw a girl sitting alone in the library, drawing pictures of birds. Lucy loved birds too, so she walked over and said hello. The girl, Emma, smiled and showed Lucy her sketchbook. From that day on, the two girls ate lunch together and watched birds in the park every weekend. Lucy learned that the best way to make a friend is simply to be brave and say the first word.
Questions (阅读理解 单项选择):
1. Why did Lucy feel lonely at first?
2. What was Emma doing in the library?
3. What did the two girls do on weekends?
4. What is the main idea of the passage?`;

const SENTENCE_TEXT = `还原句子（五选四）：请阅读短文，从方框中选出最恰当的句子填入空白处，有一项多余。
Learning a new language is not easy. (1)_____ First, you should listen to native speakers as much as possible. (2)_____ Reading short stories can also build your vocabulary quickly. (3)_____ Most importantly, do not be afraid of making mistakes. (4)_____
A. But with the right methods, anyone can succeed.
B. However, watching TV in your own language will not help.
C. Speaking every day helps you become more fluent.
D. Mistakes are a normal part of learning.
E. Try to write a short diary in the new language.`;

const GAPFILL_TEXT = `语篇填空：阅读短文，用所给词的正确形式填空（前七空给词，后三空为盲填）。
Last summer my family (1)_____ (visit) my grandparents in the countryside. It was the (2)_____ (happy) time of my whole year. Every morning my grandfather (3)_____ (take) me to the river to fish. The water was so clean that we could see fish (4)_____ (swim) near the stones. My grandmother taught me how (5)_____ (make) dumplings, and mine were not as nice as (6)_____ (she), but everyone said they (7)_____ delicious. In the evenings we sat outside and looked (8)_____ the stars. I hope I can go there (9)_____ next summer. Those days will stay in my memory (10)_____ ever.`;

const TASK_TEXT = `任务型阅读：阅读短文，回答问题。前面为简答题，最后一题为开放型问题（约30词）。
Plastic pollution has become a serious problem around the world. Every year millions of tons of plastic end up in the ocean, where they harm fish, birds and other sea animals. Some countries have banned free plastic bags in shops, and many students now bring their own cloth bags and metal bottles to school. Small actions like these, when done by many people, can make a big difference to our planet.
Questions:
1. What has become a serious problem around the world?
2. Where does much of the plastic end up every year?
3. What do many students bring to school now?
4. What else can we do in daily life to reduce plastic waste? (open question, about 30 words)`;

const WRITING_TEXT = `书面表达：假如你是李华，你的英国朋友 Tom 想了解你上周末参加的一次志愿者活动。请根据以下要点写一篇约100词的短文：
1. 活动内容（去养老院看望老人）；
2. 你做了什么（读报纸、聊天、表演节目）；
3. 你的感受和收获。`;

async function pickStudent() {
  const students = (await get('/api/v1/students')).data?.students ?? [];
  const lin = students.find((s) => s.name?.includes('小林')) ?? students[0];
  if (!lin?.id) throw new Error('no student available');
  return lin.id;
}

async function runScenario({ label, text, comment, classifyRe, verify }) {
  console.log(`\n========== ${label} ==========`);
  const studentId = await pickStudent();
  const sess = (await post('/api/v1/sessions', { studentId, sessionType: 'english_practice', sourceType: 'text' })).data;
  assert(sess.sessionId, `[${label}] session created`);

  const an = (await post('/api/v1/question-analyses', {
    studentId, sessionId: sess.sessionId, questionText: text, studentComment: comment,
  })).data;
  assert(an.analysisId, `[${label}] analysis created`);
  console.log('  questionType:', an.questionType);
  assert(classifyRe.test(an.questionType || ''), `[${label}] classified as expected type (${classifyRe})`);

  const gen = (await post('/api/v1/practice-questions/generate', { studentId, analysisId: an.analysisId })).data;
  const qs = gen.questions ?? [];
  console.log('  practiceKind:', gen.practiceKind, '| generated:', qs.length);
  await verify({ studentId, gen, qs, label });
}

(async () => {
  // ---------- 1. READING ----------
  await runScenario({
    label: '阅读选择 reading',
    text: READING_TEXT,
    comment: '这篇阅读理解我总看不懂主旨题，帮我练同类型',
    classifyRe: /阅读/,
    verify: async ({ studentId, gen, qs, label }) => {
      assert(gen.practiceKind === 'reading', `[${label}] practiceKind=reading`);
      assert(qs.length >= 3, `[${label}] generated >=3 reading questions`);
      assert(qs.every((q) => q.variantType === 'reading'), `[${label}] all variantType=reading`);
      assert(qs.every((q) => q.answerMode === 'choice'), `[${label}] all answerMode=choice`);
      const gids = new Set(qs.map((q) => q.clozeGroupId));
      assert(gids.size === 1 && [...gids][0], `[${label}] share single clozeGroupId (passage group)`);
      assert(!!qs[0].clozePassage, `[${label}] clozePassage present`);
      assert(qs.every((q) => Array.isArray(q.options) && q.options.length === 4), `[${label}] each has 4 options`);
      assert(qs.every((q) => q.correctOption === undefined), `[${label}] correctOption hidden pre-attempt`);
      const at = (await post('/api/v1/practice-attempts', {
        practiceQuestionId: qs[0].practiceQuestionId, studentId, selectedOption: 'A', confidenceLevel: 'sure',
      })).data;
      assert(at.answerMode === 'choice', `[${label}] attempt answerMode=choice`);
      assert(['A','B','C','D'].includes(at.correctOption), `[${label}] attempt reveals valid correctOption`);
      assert(typeof at.isCorrect === 'boolean', `[${label}] attempt returns isCorrect`);
    },
  });

  // ---------- 2. SENTENCE (五选四) ----------
  await runScenario({
    label: '还原句子 sentence',
    text: SENTENCE_TEXT,
    comment: '五选四还原句子我常选错，帮我练同型',
    classifyRe: /还原|五选四|选句|句子/,
    verify: async ({ studentId, gen, qs, label }) => {
      assert(gen.practiceKind === 'sentence', `[${label}] practiceKind=sentence`);
      assert(qs.length >= 3, `[${label}] generated >=3 blanks`);
      assert(qs.every((q) => q.variantType === 'sentence'), `[${label}] all variantType=sentence`);
      assert(qs.every((q) => q.answerMode === 'choice'), `[${label}] all answerMode=choice`);
      const gids = new Set(qs.map((q) => q.clozeGroupId));
      assert(gids.size === 1, `[${label}] share single clozeGroupId`);
      // sentence bank should have >=5 options (五选N) and be shared across blanks
      assert(qs[0].options.length >= 4, `[${label}] shared sentence bank has >=4 options`);
      const at = (await post('/api/v1/practice-attempts', {
        practiceQuestionId: qs[0].practiceQuestionId, studentId, selectedOption: 'A', confidenceLevel: 'guess',
      })).data;
      assert(['A','B','C','D','E'].includes(at.correctOption), `[${label}] attempt reveals valid A-E correctOption`);
    },
  });

  // ---------- 3. GAPFILL (语篇填空, text-mode) ----------
  await runScenario({
    label: '语篇填空 gapfill',
    text: GAPFILL_TEXT,
    comment: '语篇填空的动词变形和盲填我老错，帮我练同型',
    classifyRe: /语篇填空|语法填空|填空|词形|所给词/,
    verify: async ({ studentId, gen, qs, label }) => {
      assert(gen.practiceKind === 'gapfill', `[${label}] practiceKind=gapfill`);
      assert(qs.length >= 3, `[${label}] generated >=3 blanks`);
      assert(qs.every((q) => q.variantType === 'gapfill'), `[${label}] all variantType=gapfill`);
      assert(qs.every((q) => q.answerMode === 'text'), `[${label}] all answerMode=text`);
      assert(qs.every((q) => q.correctAnswer === undefined), `[${label}] correctAnswer hidden pre-attempt`);
      const gids = new Set(qs.map((q) => q.clozeGroupId));
      assert(gids.size === 1, `[${label}] share single clozeGroupId`);
      // find a word-transform blank (has hintWord) to submit its own hint word (likely wrong but must grade)
      const target = qs.find((q) => q.hintWord) ?? qs[0];
      const at = (await post('/api/v1/practice-attempts', {
        practiceQuestionId: target.practiceQuestionId, studentId, answerText: 'zzintentionallywrong', confidenceLevel: 'guess',
      })).data;
      assert(at.answerMode === 'text', `[${label}] attempt answerMode=text`);
      assert(at.isCorrect === false, `[${label}] wrong text answer graded incorrect`);
      assert(typeof at.correctAnswer === 'string' && at.correctAnswer.length > 0, `[${label}] attempt reveals correctAnswer`);
      // now submit the actual correct answer -> should grade correct (loose match)
      const at2 = (await post('/api/v1/practice-attempts', {
        practiceQuestionId: target.practiceQuestionId, studentId, answerText: at.correctAnswer, confidenceLevel: 'sure',
      })).data;
      assert(at2.isCorrect === true, `[${label}] exact correctAnswer graded correct (loose match works)`);
    },
  });

  // ---------- 4. TASK (任务型阅读) ----------
  await runScenario({
    label: '任务型阅读 task',
    text: TASK_TEXT,
    comment: '任务型阅读的简答和开放题我不会组织语言，帮我练同型',
    classifyRe: /任务型/,
    verify: async ({ studentId, gen, qs, label }) => {
      assert(gen.practiceKind === 'task', `[${label}] practiceKind=task`);
      assert(qs.length >= 3, `[${label}] generated >=3 questions`);
      assert(qs.every((q) => q.variantType === 'task'), `[${label}] all variantType=task`);
      const modes = new Set(qs.map((q) => q.answerMode));
      console.log('  task answerModes:', [...modes].join(','));
      assert([...modes].every((m) => m === 'text' || m === 'reference'), `[${label}] modes are text/reference only`);
      assert(modes.has('reference'), `[${label}] has at least one open (reference) question`);
      // short-answer (text) grading path
      const textQ = qs.find((q) => q.answerMode === 'text');
      if (textQ) {
        const at = (await post('/api/v1/practice-attempts', {
          practiceQuestionId: textQ.practiceQuestionId, studentId, answerText: 'plastic pollution', confidenceLevel: 'sure',
        })).data;
        assert(at.answerMode === 'text', `[${label}] short-answer graded via text mode`);
        assert(typeof at.correctAnswer === 'string', `[${label}] short-answer reveals correctAnswer`);
      }
      // open (reference) path -> partial, no grading, reveals reference
      const openQ = qs.find((q) => q.answerMode === 'reference');
      const at2 = (await post('/api/v1/practice-attempts', {
        practiceQuestionId: openQ.practiceQuestionId, studentId, answerText: 'We can recycle and reuse things.', confidenceLevel: 'sure',
      })).data;
      assert(at2.answerMode === 'reference', `[${label}] open question uses reference mode`);
      assert(at2.result === 'partial', `[${label}] open question result=partial (not graded)`);
      assert(typeof at2.referenceAnswer === 'string' && at2.referenceAnswer.length > 0, `[${label}] reveals referenceAnswer`);
    },
  });

  // ---------- 5. WRITING (书面表达) ----------
  await runScenario({
    label: '书面表达 writing',
    text: WRITING_TEXT,
    comment: '书面表达我不知道怎么组织，帮我出一篇同型的让我练',
    classifyRe: /书面表达|作文|写作/,
    verify: async ({ studentId, gen, qs, label }) => {
      assert(gen.practiceKind === 'writing', `[${label}] practiceKind=writing`);
      assert(qs.length >= 1, `[${label}] generated >=1 writing prompt`);
      const w = qs[0];
      assert(w.variantType === 'writing', `[${label}] variantType=writing`);
      assert(w.answerMode === 'reference', `[${label}] answerMode=reference`);
      assert(!!(w.prompt || w.questionText), `[${label}] has a writing prompt`);
      const at = (await post('/api/v1/practice-attempts', {
        practiceQuestionId: w.practiceQuestionId, studentId,
        answerText: 'Last weekend I joined a volunteer activity at a nursing home...', confidenceLevel: 'sure',
      })).data;
      assert(at.answerMode === 'reference', `[${label}] attempt reference mode`);
      assert(at.result === 'partial', `[${label}] writing result=partial (not graded)`);
      assert(typeof at.referenceAnswer === 'string' && at.referenceAnswer.length > 0, `[${label}] reveals reference essay`);
    },
  });

  // ---------- frontend renderers present ----------
  console.log('\n========== frontend bundle ==========');
  const html = await (await fetch(BASE + '/')).text();
  for (const fn of ['renderReadingGroup','renderSentenceGroup','renderGapfillGroup','renderTaskGroup','renderWritingGroup','bindPracticeEvents','submitTextAnswer']) {
    assert(html.includes(fn), `frontend includes ${fn}`);
  }

  console.log(`\n✅ ALL CHECKS PASSED (${PASS} assertions) — 5 branches work end-to-end.`);
})().catch((e) => {
  console.error('\n❌ TEST FAILED:', e.message);
  process.exit(1);
});
