import fs from 'node:fs';

const BASE = 'http://localhost:3010';

async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return r.json();
}

const students = await api('/api/v1/students');
const sid = students.data.students[0].id;

// 复用 store 里已有的练习题（确定性，绕开 LLM 生成偶发空题）
const store = JSON.parse(fs.readFileSync('.local/store.json', 'utf8'));
const pqs = (store.practiceQuestions || []).filter((q) => q.studentId === sid && q.answerMode !== 'reference' && (q.correctOption || q.correctAnswer));
const pq = pqs.find((q) => {
  const a = (store.analyses || []).find((x) => x.id === q.analysisId);
  return a && (a.knowledgePoints || []).length > 0;
}) || pqs[0];

if (!pq) {
  console.log('FAIL: store 里没有可复用的练习题');
  process.exit(1);
}
console.log('复用题 id:', pq.id, 'answerMode:', pq.answerMode, 'correctOption:', pq.correctOption);

// 先清掉该题在错题本里的残留，保证自动收录断言干净
const wb0 = await api(`/api/v1/students/${sid}/wrong-book`);
const ex0 = (wb0.data.entries || []).find((e) => e.practiceQuestionId === pq.id);
if (ex0) await api(`/api/v1/students/${sid}/wrong-book/${ex0.id}`, 'DELETE');

// 故意答错
let wrongSel;
if (pq.answerMode === 'text') wrongSel = 'zzz_wrong_xyz';
else wrongSel = (pq.options || []).find((o) => o.label !== pq.correctOption)?.label || 'Z';
const att = await api('/api/v1/practice-attempts', 'POST', {
  practiceQuestionId: pq.id,
  studentId: sid,
  selectedOption: pq.answerMode === 'text' ? undefined : wrongSel,
  answerText: pq.answerMode === 'text' ? wrongSel : undefined,
});
console.log('提交 isCorrect:', att.data.isCorrect);
const assert1 = att.data.isCorrect === false;

// 查错题本（应自动收录）
const wb = await api(`/api/v1/students/${sid}/wrong-book`);
const entry = (wb.data.entries || []).find((e) => e.practiceQuestionId === pq.id);
console.log('自动入本:', !!entry, 'status:', entry && entry.status);
const assert2 = !!entry && entry.status === 'wrong';

// 收藏
await api(`/api/v1/students/${sid}/wrong-book/collect`, 'POST', { practiceQuestionId: pq.id });
const wb2 = await api(`/api/v1/students/${sid}/wrong-book`);
const entry2 = (wb2.data.entries || []).find((e) => e.practiceQuestionId === pq.id);
console.log('收藏 collected:', entry2 && entry2.collected);
const assert3 = !!entry2 && entry2.collected === true;

// 标记掌握
const mas = await api(`/api/v1/students/${sid}/wrong-book/${entry2.id}`, 'PATCH', { action: 'master' });
console.log('标记掌握 status:', mas.data.entry.status);
const assert4 = mas.data.entry.status === 'mastered';

// 取消掌握
const unm = await api(`/api/v1/students/${sid}/wrong-book/${entry2.id}`, 'PATCH', { action: 'unmaster' });
console.log('取消掌握 status:', unm.data.entry.status);
const assert5 = unm.data.entry.status === 'wrong';

console.log('summary:', JSON.stringify(wb2.data.summary));

const ok = assert1 && assert2 && assert3 && assert4 && assert5;
console.log(ok ? 'PASS: 错题本 自动收集/查询/收藏/掌握/取消 全通过' : 'FAIL');
process.exit(ok ? 0 : 1);
