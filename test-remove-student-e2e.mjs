// 确定性测试：删除学生时，运行期所有关联数据必须一并清空，且不影响其他学生。
// 直接实例化 InMemoryDataStore（hydrate 只读 .local/store.json，不会写文件），不依赖 LLM / 运行中的服务。
import { InMemoryDataStore } from './src/dataStore.ts';

const ds = new InMemoryDataStore();

// 学生 A：带有全量关联数据
const a = ds.createStudent({
  name: '删除测试A',
  region: '辽宁', city: '大连', gradeStage: '初三', examGoal: '中考',
  englishLevel: '一般', targetScore: 100, dailyStudyMinutes: 30, textbookVersion: '人教版',
});
const sessA = ds.createSession({ studentId: a.id, sessionType: 'english_practice', sourceType: 'text' });
const anaA = ds.createAnalysis({
  sessionId: sessA.id, studentId: a.id, subject: '英语', questionType: 'single_choice',
  knowledgePoints: ['时态'], difficulty: 'basic', likelyStuckPoints: [],
  explanationContent: { guidedQuestions: [], hints: [], fullSolutionSteps: [], finalAnswer: 'x', keyTrap: '', mnemonic: '' },
});
ds.addExplanationEvent(sessA.id, { eventType: 'hint_shown', analysisId: anaA.id, studentId: a.id });
const [qA] = ds.createPracticeQuestions({
  analysisId: anaA.id, studentId: a.id,
  questions: [{ questionText: 'Q', options: [{ label: 'A', text: 'a' }], correctOption: 'A', difficulty: 'basic', variantType: 'basic', answerReference: 'A', explanation: 'e' }],
});
const attA = ds.addPracticeAttempt({ practiceQuestionId: qA.id, studentId: a.id, result: 'incorrect', selectedOption: 'B' });
ds.markAttemptsProcessed([attA.id]);
ds.addWrongBookEntry(a.id, qA, '时态');

// 学生 B：对照，删除 A 后 B 的数据必须保留
const b = ds.createStudent({
  name: '对照测试B',
  region: '辽宁', city: '大连', gradeStage: '高一', examGoal: '高考',
  englishLevel: '较强', targetScore: 120, dailyStudyMinutes: 45, textbookVersion: '',
});
const sessB = ds.createSession({ studentId: b.id, sessionType: 'english_practice', sourceType: 'text' });
const anaB = ds.createAnalysis({
  sessionId: sessB.id, studentId: b.id, subject: '英语', questionType: 'single_choice',
  knowledgePoints: ['从句'], difficulty: 'basic', likelyStuckPoints: [],
  explanationContent: { guidedQuestions: [], hints: [], fullSolutionSteps: [], finalAnswer: 'y', keyTrap: '', mnemonic: '' },
});
const [qB] = ds.createPracticeQuestions({
  analysisId: anaB.id, studentId: b.id,
  questions: [{ questionText: 'QB', options: [{ label: 'A', text: 'a' }], correctOption: 'A', difficulty: 'basic', variantType: 'basic', answerReference: 'A', explanation: 'e' }],
});

// 执行删除 A
ds.removeStudent(a.id);

const fails = [];
const check = (cond, msg) => { if (!cond) fails.push(msg); };

// 主记录与画像
check(ds.getStudent(a.id) === undefined, '学生主记录未删除');
check(ds.strategyProfiles.has(a.id) === false, 'strategyProfiles 未删除');
check(ds.weakPoints.has(a.id) === false, 'weakPoints 未删除');
check(ds.strategyLogs.has(a.id) === false, 'strategyLogs 未删除');

// 会话 + 讲解事件
check(![...ds.sessions.values()].some((s) => s.studentId === a.id), 'sessions 残留');
check(!ds.explanationEvents.has(sessA.id), 'explanationEvents 残留(sessA)');

// 分析
check(![...ds.analyses.values()].some((x) => x.studentId === a.id), 'analyses 残留');

// 练习题 + 作答 + 已处理标记
check(![...ds.practiceQuestions.values()].some((q) => q.studentId === a.id), 'practiceQuestions 残留');
check(!ds.practiceAttempts.has(qA.id), 'practiceAttempts 残留(qA)');
check(![...ds.practiceAttempts.values()].flat().some((x) => x.studentId === a.id), 'practiceAttempts 内有 A 的作答');
check(ds.processedAttemptIds.has(attA.id) === false, 'processedAttemptIds 残留(attA)');

// 错题本
check(![...ds.wrongBookEntries.values()].some((e) => e.studentId === a.id), 'wrongBookEntries 残留');

// 统计归零
const counts = ds.getStudentDataCounts(a.id);
check(counts.sessions === 0 && counts.analyses === 0 && counts.questions === 0 && counts.attempts === 0 && counts.wrongBook === 0,
  'getStudentDataCounts 未归零: ' + JSON.stringify(counts));

// 对照：B 的数据不受影响
check(ds.getStudent(b.id) !== undefined, '对照学生 B 被误删');
check([...ds.practiceQuestions.values()].some((q) => q.studentId === b.id), '对照学生 B 的练习题被误删');

if (fails.length) {
  console.error('FAIL:', fails.join(' | '));
  process.exit(1);
}
console.log('PASS: removeStudent 全量清理（会话/分析/练习题/作答/错题本/已处理标记）通过，且不影响其他学生');
