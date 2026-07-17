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
console.log('studentId:', sid);

const sess = await api('/api/v1/sessions', 'POST', { studentId: sid, subject: '英语' });
const sessionId = sess.data.sessionId;
console.log('sessionId:', sessionId);

const q =
  'Last summer, we ___ (go) to Beijing and visited the Great Wall. ' +
  'He insisted that he ___ (be) right. 这两空分别填什么？';
const res = await api('/api/v1/question-analyses', 'POST', {
  studentId: sid,
  sessionId,
  questionText: q,
  studentComment: '我总是分不清时态',
});

const ec = res.data && res.data.explanation;
console.log('questionType:', res.data && res.data.questionType);
console.log('keyTrap   :', JSON.stringify(ec && ec.keyTrap));
console.log('mnemonic  :', JSON.stringify(ec && ec.mnemonic));
console.log('finalAnswer len:', ec && (ec.finalAnswer || '').length);

const ok =
  ec &&
  typeof ec.keyTrap === 'string' &&
  ec.keyTrap.trim().length > 0 &&
  typeof ec.mnemonic === 'string' &&
  ec.mnemonic.trim().length > 0;

console.log(ok ? 'PASS: keyTrap/mnemonic 均已返回且非空' : 'FAIL: 新字段缺失或为空');
process.exit(ok ? 0 : 1);
