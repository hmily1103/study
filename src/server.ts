import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import cors from 'cors';
import express from 'express';

import { analyzeQuestion, extractQuestionBank, generateBankQuestions, generatePracticeQuestions, getAnalysisRuntimeStatus, classifyPracticeType, defaultCountForKind } from './analysisService.js';
import { store } from './dataStore.js';
import { clearLlmRuntimeConfig, loadLlmRuntimeConfig, saveLlmRuntimeConfig } from './llmConfigStore.js';
import { defaultStudentMemory } from './studentMemory.js';
import { deleteStudent, loadStudents, upsertStudent } from './localStudentStore.js';
import type { PersistedStudent } from './localStudentStore.js';
import { deleteBankEntry, loadBank, upsertBankEntry, type BankOption, type QuestionBankEntry } from './questionBankStore.js';
import { buildAgentPlan, evaluateStrategyUpdate } from './strategy-engine/strategyEngine.js';
import { DifficultyLevel, StudentStrategyProfile } from './strategy-engine/types.js';

const app = express();
const port = Number(process.env.PORT ?? 3010);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, '..', 'public');

app.use(cors());
app.use(express.json());
app.use(
  express.static(publicDir, {
    setHeaders(res, servedPath) {
      if (servedPath.endsWith('.html')) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
      }
    },
  }),
);

function ok(data: unknown) {
  return { code: 0, message: 'ok', data };
}

function notFound(message: string) {
  return { code: 404, message, data: null };
}

function createAgentPlan(studentId: string, summary?: { totalAttempts?: number; accuracy?: number }) {
  const student = store.getStudent(studentId);
  const profile = store.getStrategyProfile(studentId);
  const weakPoints = store.getWeakPoints(studentId);
  const plan = buildAgentPlan({
    profile,
    weakPoints,
    accuracy: summary?.accuracy ?? 0,
    totalAttempts: summary?.totalAttempts ?? 0,
    dailyStudyMinutes: student?.dailyStudyMinutes,
    questionBankCount: loadBank().length,
  });
  const progress = store.getStudyPlanProgress(studentId);
  const completedSet = new Set(progress.completedTaskKeys);
  return {
    ...plan,
    threeDayPlan: (plan.threeDayPlan || []).map((day) => ({
      ...day,
      tasks: (day.tasks || []).map((task) => ({
        ...task,
        completed: completedSet.has(`${day.dayKey}::${task.actionId}`),
      })),
    })),
  };
}

type BankPoolItem = {
  entryId: string;
  entryTitle: string;
  difficulty: 'basic' | 'medium' | 'advanced';
  knowledgePoints: string[];
  item: {
    id: string;
    stem: string;
    options: BankOption[];
  };
};

function buildWeakScoreMap(studentId: string) {
  const weakPoints = store.getWeakPoints(studentId);
  const weakScore = new Map<string, number>();
  for (const w of weakPoints) {
    const pc = w.practiceCount || 0;
    let score = 0.4;
    if (pc > 0) {
      const rate = w.correctCount / pc;
      score = 1 - rate;
      score += Math.min(pc, 10) * 0.03;
    }
    weakScore.set(w.knowledgePoint, score);
  }
  return weakScore;
}

function buildBankPool(entries: QuestionBankEntry[]): BankPoolItem[] {
  const pool: BankPoolItem[] = [];
  for (const e of entries) {
    const kps = e.knowledgePoints.length ? e.knowledgePoints : ['未分类'];
    for (const it of e.items || []) {
      pool.push({
        entryId: e.id,
        entryTitle: e.title || e.questionType || '未命名',
        difficulty: e.difficulty || 'basic',
        knowledgePoints: kps,
        item: { id: it.id, stem: it.stem, options: it.options },
      });
    }
  }
  return pool;
}

function preferredAgentDifficulty(studentId: string) {
  const plan = createAgentPlan(studentId);
  const profile = store.getStrategyProfile(studentId);
  if (plan.focusMode === 'foundation_repair') return 'basic' as const;
  if (plan.focusMode === 'stabilize_accuracy') return 'medium' as const;
  if (plan.focusMode === 'difficulty_upgrade') {
    return profile.difficultyReadinessScore >= 8 ? ('advanced' as const) : ('medium' as const);
  }
  return profile.difficultyReadinessScore >= 4 ? ('medium' as const) : ('basic' as const);
}

function defaultAgentPracticeCount(studentId: string) {
  const plan = createAgentPlan(studentId);
  if (plan.focusMode === 'foundation_repair') return 5;
  if (plan.focusMode === 'difficulty_upgrade') return 8;
  return 6;
}

function selectAgentPracticeItems(studentId: string, requestedCount?: unknown) {
  const entries = loadBank();
  const pool = buildBankPool(entries);
  const weakPoints = store.getWeakPoints(studentId);
  const plan = createAgentPlan(studentId);
  const weakScore = buildWeakScoreMap(studentId);
  const focusKnowledgePoints = new Set((plan.focusKnowledgePoints || []).filter(Boolean));
  const targetDifficulty = preferredAgentDifficulty(studentId);

  if (!pool.length) {
    return {
      selected: [] as BankPoolItem[],
      weakPoints,
      agentPlan: plan,
      reason: '题库为空，先去采集或生成一些题目。',
    };
  }

  const scored = pool.map((p) => {
    let score = 0;

    for (const kp of p.knowledgePoints) {
      if (weakScore.has(kp)) score += weakScore.get(kp)!;
      if (focusKnowledgePoints.has(kp)) score += 1.2;
    }

    if (score === 0) score = 0.08;

    if (p.difficulty === targetDifficulty) score += 0.9;
    else if (targetDifficulty === 'basic' && p.difficulty !== 'basic') score -= 0.6;
    else if (targetDifficulty === 'medium' && p.difficulty === 'advanced') score -= 0.35;
    else if (targetDifficulty === 'advanced' && p.difficulty === 'basic') score -= 0.2;

    return { ...p, score: score + Math.random() * 0.001 };
  });

  scored.sort((a, b) => b.score - a.score);
  const take = Math.max(1, Math.min(Number(requestedCount) || defaultAgentPracticeCount(studentId), scored.length));

  return {
    selected: scored.slice(0, take).map((p) => ({
      entryId: p.entryId,
      entryTitle: p.entryTitle,
      difficulty: p.difficulty,
      knowledgePoints: p.knowledgePoints,
      item: p.item,
    })),
    weakPoints,
    agentPlan: plan,
    reason: `已按 Agent 当前模式「${plan.summary}」自动挑出下一轮更值得练的题。`,
  };
}

app.get('/health', (_req, res) => {
  res.json(ok({ status: 'healthy' }));
});

app.get('/api/v1/runtime-status', (_req, res) => {
  res.json(
    ok({
      analysis: getAnalysisRuntimeStatus(),
      studentMemory: defaultStudentMemory,
    }),
  );
});

app.post('/api/v1/runtime-config', (req, res) => {
  const { provider, apiKey, model } = req.body ?? {};
  const existing = loadLlmRuntimeConfig();
  const nextProvider = provider || existing?.provider;
  const nextApiKey = apiKey || existing?.apiKey;
  const nextModel = model || existing?.model;

  if (!nextProvider || !nextApiKey || !nextModel) {
    res.status(400).json({ code: 400, message: 'provider, apiKey and model are required', data: null });
    return;
  }

  saveLlmRuntimeConfig({
    provider: nextProvider === 'deepseek' ? 'deepseek' : 'openai',
    apiKey: String(nextApiKey).trim(),
    model: String(nextModel).trim(),
  });

  res.json(
    ok({
      saved: true,
      analysis: getAnalysisRuntimeStatus(),
    }),
  );
});

app.delete('/api/v1/runtime-config', (_req, res) => {
  clearLlmRuntimeConfig();
  res.json(
    ok({
      cleared: true,
      analysis: getAnalysisRuntimeStatus(),
    }),
  );
});

app.get('/', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.get('/api/v1/students', (_req, res) => {
  const students = loadStudents().map((s) => ({
    ...s,
    dataCounts: store.getStudentDataCounts(s.id),
  }));
  res.json(ok({ students }));
});

app.post('/api/v1/students', (req, res) => {
  const input = req.body ?? {};
  const id = randomUUID();
  const ts = new Date().toISOString();
  const persisted: PersistedStudent = {
    id,
    name: String(input.name || defaultStudentMemory.name),
    region: String(input.region || defaultStudentMemory.region),
    city: String(input.city || defaultStudentMemory.city),
    grade: String(input.grade || defaultStudentMemory.gradeStage),
    gradeStage: String(input.gradeStage || defaultStudentMemory.gradeStage),
    examGoal: String(input.examGoal || defaultStudentMemory.examGoal),
    englishLevel: (input.englishLevel || defaultStudentMemory.englishLevel) as PersistedStudent['englishLevel'],
    targetScore: Number.isFinite(Number(input.targetScore)) ? Number(input.targetScore) : defaultStudentMemory.targetScore,
    dailyStudyMinutes: Number.isFinite(Number(input.dailyStudyMinutes))
      ? Number(input.dailyStudyMinutes)
      : defaultStudentMemory.dailyStudyMinutes,
    textbookVersion: String(input.textbookVersion || defaultStudentMemory.textbookVersion),
    createdAt: ts,
  };
  upsertStudent(persisted);
  store.loadStudent({
    id: persisted.id,
    name: persisted.name,
    grade: persisted.grade,
    region: persisted.region,
    textbookVersion: persisted.textbookVersion,
    englishLevel: persisted.englishLevel,
    targetScore: persisted.targetScore,
    dailyStudyMinutes: persisted.dailyStudyMinutes,
    createdAt: persisted.createdAt,
    updatedAt: ts,
  });
  res.json(ok({ studentId: id, student: persisted }));
});

app.put('/api/v1/students/:studentId', (req, res) => {
  const id = req.params.studentId;
  const existing = loadStudents().find((s) => s.id === id);
  if (!existing) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  const input = req.body ?? {};
  const updated: PersistedStudent = {
    ...existing,
    name: input.name !== undefined ? String(input.name) : existing.name,
    grade: input.grade !== undefined ? String(input.grade) : existing.grade,
    gradeStage: input.gradeStage !== undefined ? String(input.gradeStage) : existing.gradeStage,
    textbookVersion: input.textbookVersion !== undefined ? String(input.textbookVersion) : existing.textbookVersion,
    englishLevel: input.englishLevel !== undefined ? (input.englishLevel as PersistedStudent['englishLevel']) : existing.englishLevel,
    targetScore:
      input.targetScore !== undefined && Number.isFinite(Number(input.targetScore))
        ? Number(input.targetScore)
        : existing.targetScore,
    dailyStudyMinutes:
      input.dailyStudyMinutes !== undefined && Number.isFinite(Number(input.dailyStudyMinutes))
        ? Number(input.dailyStudyMinutes)
        : existing.dailyStudyMinutes,
  };
  upsertStudent(updated);
  store.loadStudent({
    id: updated.id,
    name: updated.name,
    grade: updated.grade,
    region: updated.region,
    textbookVersion: updated.textbookVersion,
    englishLevel: updated.englishLevel,
    targetScore: updated.targetScore,
    dailyStudyMinutes: updated.dailyStudyMinutes,
    createdAt: updated.createdAt,
    updatedAt: updated.createdAt,
  });
  res.json(ok({ studentId: id, student: updated }));
});

app.delete('/api/v1/students/:studentId', (req, res) => {
  const id = req.params.studentId;
  deleteStudent(id);
  store.removeStudent(id);
  res.json(ok({ deleted: true }));
});

app.get('/api/v1/students/:studentId', (req, res) => {
  const student = store.getStudent(req.params.studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  res.json(
    ok({
      student,
      strategyProfile: store.getStrategyProfile(student.id),
      weakPoints: store.getWeakPoints(student.id),
      agentPlan: createAgentPlan(student.id),
    }),
  );
});

app.get('/api/v1/students/:studentId/strategy-profile', (req, res) => {
  const student = store.getStudent(req.params.studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  res.json(
    ok({
      strategyProfile: store.getStrategyProfile(student.id),
      logs: store.getStrategyLogs(student.id),
      agentPlan: createAgentPlan(student.id),
    }),
  );
});

// 杩涘害鍙鍖栫湅鏉匡細鑱氬悎鏌愬鐢熺殑缁冧範绉疮涓庡急椤?
app.get('/api/v1/students/:studentId/progress', (req, res) => {
  const student = store.getStudent(req.params.studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  const questions = store.getQuestionsForStudent(student.id);
  const byType = new Map<string, { attempted: number; correct: number }>();
  let totalAttempts = 0;
  let correct = 0;
  let incorrect = 0;
  let partial = 0;
  const recent: Array<{
    attemptId: string;
    practiceQuestionId: string;
    variantType: string;
    snippet: string;
    result: string;
    submittedAt: string;
  }> = [];

  for (const q of questions) {
    const attempts = store.getAttemptsForQuestion(q.id);
    for (const a of attempts) {
      totalAttempts += 1;
      if (a.result === 'correct') correct += 1;
      else if (a.result === 'incorrect') incorrect += 1;
      else partial += 1;
      const bucket = byType.get(q.variantType) ?? { attempted: 0, correct: 0 };
      bucket.attempted += 1;
      if (a.result === 'correct') bucket.correct += 1;
      byType.set(q.variantType, bucket);
      recent.push({
        attemptId: a.id,
        practiceQuestionId: q.id,
        variantType: q.variantType,
        snippet: (q.prompt ?? q.questionText ?? '').slice(0, 80),
        result: a.result,
        submittedAt: a.submittedAt,
      });
    }
  }

  recent.sort((x, y) => y.submittedAt.localeCompare(x.submittedAt));

  const typeStats = [...byType.entries()]
    .map(([variantType, b]) => ({
      variantType,
      attempted: b.attempted,
      correct: b.correct,
      accuracy: b.attempted ? Number((b.correct / b.attempted).toFixed(2)) : 0,
    }))
    .sort((x, y) => y.attempted - x.attempted);

  const summary = {
    totalQuestions: questions.length,
    totalAttempts,
    correct,
    incorrect,
    partial,
    accuracy: totalAttempts ? Number((correct / totalAttempts).toFixed(2)) : 0,
  };

  res.json(
    ok({
      studentId: student.id,
      summary,
      byType: typeStats,
      weakPoints: store.getWeakPoints(student.id),
      recent: recent.slice(0, 15),
      agentPlan: createAgentPlan(student.id, summary),
    }),
  );
});

app.get('/api/v1/students/:studentId/weekly-review', (req, res) => {
  const student = store.getStudent(req.params.studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  const now = new Date();
  const periodEnd = now.toISOString();
  const startDate = new Date(now);
  startDate.setDate(now.getDate() - 6);
  startDate.setHours(0, 0, 0, 0);
  const periodStart = startDate.toISOString();

  const questions = store.getQuestionsForStudent(student.id);
  const questionMap = new Map(questions.map((q) => [q.id, q]));
  const attempts = questions
    .flatMap((q) => store.getAttemptsForQuestion(q.id))
    .filter((attempt) => attempt.submittedAt >= periodStart && attempt.submittedAt <= periodEnd);

  const totalAttempts = attempts.length;
  const correctAttempts = attempts.filter((attempt) => attempt.result === 'correct').length;
  const accuracy = totalAttempts ? Number((correctAttempts / totalAttempts).toFixed(2)) : 0;

  const strategyLogs = store
    .getStrategyLogs(student.id)
    .filter((log) => log.createdAt >= periodStart && log.createdAt <= periodEnd)
    .slice(0, 6);

  const sessionIds = [...store.sessions.values()]
    .filter((session) => session.studentId === student.id)
    .map((session) => session.id);
  const explanationEvents = sessionIds
    .flatMap((sessionId) => store.getExplanationEvents(sessionId))
    .filter((event) => (event.createdAt || '') >= periodStart && (event.createdAt || '') <= periodEnd);

  const signalCounts = {
    hintUsed: explanationEvents.filter((event) => event.eventType === 'clicked_hint').length,
    fullSolutionViewed: explanationEvents.filter((event) => event.eventType === 'clicked_full_solution').length,
    understood: explanationEvents.filter((event) => event.eventType === 'marked_understood').length,
    stillConfused: explanationEvents.filter((event) => event.eventType === 'marked_still_confused').length,
    abandoned: explanationEvents.filter((event) => event.eventType === 'abandoned_session').length,
  };

  const plan = createAgentPlan(student.id, { totalAttempts, accuracy });
  const totalPlanTasks = (plan.threeDayPlan || []).reduce((sum, day) => sum + (day.tasks || []).length, 0);
  const completedPlanTasks = (plan.threeDayPlan || []).reduce(
    (sum, day) => sum + (day.tasks || []).filter((task) => task.completed).length,
    0,
  );

  const dateKeys = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + index);
    return date.toISOString().slice(0, 10);
  });

  const attemptsByDay = new Map<string, { attempts: number; correct: number }>();
  for (const attempt of attempts) {
    const dayKey = attempt.submittedAt.slice(0, 10);
    const bucket = attemptsByDay.get(dayKey) ?? { attempts: 0, correct: 0 };
    bucket.attempts += 1;
    if (attempt.result === 'correct') bucket.correct += 1;
    attemptsByDay.set(dayKey, bucket);
  }

  const completedTaskKeys = new Set(store.getStudyPlanProgress(student.id).completedTaskKeys);
  const completedTasksByDay = new Map<string, number>();
  for (const key of completedTaskKeys) {
    const [dayKey] = key.split('::');
    if (dayKey >= periodStart.slice(0, 10) && dayKey <= periodEnd.slice(0, 10)) {
      completedTasksByDay.set(dayKey, (completedTasksByDay.get(dayKey) ?? 0) + 1);
    }
  }

  const dailyReview = dateKeys.map((dayKey) => {
    const bucket = attemptsByDay.get(dayKey) ?? { attempts: 0, correct: 0 };
    return {
      dayKey,
      label: `${dayKey.slice(5, 7)}-${dayKey.slice(8, 10)}`,
      attempts: bucket.attempts,
      correct: bucket.correct,
      accuracy: bucket.attempts ? Number((bucket.correct / bucket.attempts).toFixed(2)) : 0,
      completedTasks: completedTasksByDay.get(dayKey) ?? 0,
    };
  });

  const wrongBook = store.getWrongBook(student.id);
  const newWrongCount = wrongBook.filter((entry) => entry.firstWrongAt >= periodStart && entry.firstWrongAt <= periodEnd).length;
  const reviewedWrongCount = wrongBook.filter((entry) => (entry.lastReviewedAt || '') >= periodStart && (entry.lastReviewedAt || '') <= periodEnd).length;

  const knowledgePointStats = new Map<string, { attempts: number; wrong: number; correct: number }>();
  for (const attempt of attempts) {
    const question = questionMap.get(attempt.practiceQuestionId);
    if (!question) continue;
    const wrongEntry = store.getWrongBookEntryByQuestion(student.id, question.id);
    const knowledgePoint = wrongEntry?.knowledgePoint || question.prompt || question.questionText.slice(0, 16);
    const bucket = knowledgePointStats.get(knowledgePoint) ?? { attempts: 0, wrong: 0, correct: 0 };
    bucket.attempts += 1;
    if (attempt.result === 'correct') bucket.correct += 1;
    else if (attempt.result === 'incorrect') bucket.wrong += 1;
    knowledgePointStats.set(knowledgePoint, bucket);
  }
  const weeklyWeakPoints = [...knowledgePointStats.entries()]
    .map(([knowledgePoint, value]) => ({ knowledgePoint, ...value }))
    .sort((a, b) => b.wrong - a.wrong || b.attempts - a.attempts)
    .slice(0, 5);

  const highlights: string[] = [];
  if (totalAttempts >= 12) highlights.push(`本周完成了 ${totalAttempts} 次作答，练习节奏已经建立起来。`);
  if (accuracy >= 0.75 && totalAttempts > 0) highlights.push(`本周整体正确率约 ${Math.round(accuracy * 100)}%，说明当前训练有明显吸收。`);
  if (completedPlanTasks >= 4) highlights.push(`三天计划已完成 ${completedPlanTasks} 项，执行力不错。`);
  if (signalCounts.understood > signalCounts.stillConfused) highlights.push('“我看懂了”的次数多于“我还不会”，说明理解反馈在变积极。');
  if (!highlights.length) highlights.push('本周数据还在积累中，继续保持练习，复盘会越来越有参考价值。');

  const nextWeekAdvice: string[] = [];
  const topWeakPoint = weeklyWeakPoints[0]?.knowledgePoint || store.getWeakPoints(student.id)[0]?.knowledgePoint;
  if (topWeakPoint) {
    nextWeekAdvice.push(`下周优先围绕「${topWeakPoint}」安排 2 到 3 轮短练，先把最容易反复出错的点压下去。`);
  }
  if (totalAttempts < 8) {
    nextWeekAdvice.push('下周先把训练频率提起来，建议至少练 4 天，每天完成 1 轮短练，先稳住节奏。');
  }
  if (accuracy > 0 && accuracy < 0.65) {
    nextWeekAdvice.push('正确率还不够稳，下周先做基础难度和提示式讲解，做完马上复盘错因，不急着提难度。');
  } else if (accuracy >= 0.8 && totalAttempts >= 8) {
    nextWeekAdvice.push('如果下周前两轮仍保持较高正确率，可以把更多题目切到 medium，开始尝试提难度。');
  }
  if (signalCounts.stillConfused >= signalCounts.understood + 2 || signalCounts.abandoned >= 2) {
    nextWeekAdvice.push('下周讲解策略要更短更直接，每次先做 1 题再反馈“看懂了/还不会”，避免一口气堆太多信息。');
  }
  if (totalPlanTasks > 0 && completedPlanTasks / totalPlanTasks < 0.5) {
    nextWeekAdvice.push('三天计划完成率偏低，下周建议把单次任务拆小，优先完成每天最关键的前 1 到 2 项。');
  }
  if (!nextWeekAdvice.length) {
    nextWeekAdvice.push('下周继续按当前节奏推进，保持每日练习、即时反馈和错题回看，这条上升曲线先不要打断。');
  }

  res.json(
    ok({
      studentId: student.id,
      periodStart,
      periodEnd,
      overview: {
        totalAttempts,
        accuracy,
        completedPlanTasks,
        totalPlanTasks,
        newWrongCount,
        reviewedWrongCount,
      },
      dailyReview,
      currentWeakPoints: store.getWeakPoints(student.id).slice(0, 5),
      weeklyWeakPoints,
      strategyChanges: strategyLogs,
      explanationSignals: signalCounts,
      highlights,
      nextWeekAdvice,
      agentPlan: plan,
    }),
  );
});

app.post('/api/v1/sessions', (req, res) => {
  const { studentId, sessionType, sourceType } = req.body ?? {};
  if (!store.getStudent(studentId)) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  const session = store.createSession({
    studentId,
    sessionType: sessionType ?? 'english_practice',
    sourceType: sourceType ?? 'text',
  });

  res.json(ok({ sessionId: session.id, status: session.status, currentStage: session.currentStage }));
});

app.post('/api/v1/question-analyses', async (req, res) => {
  const { studentId, sessionId, questionText, imageUrl, studentComment, inputMode } = req.body ?? {};
  if (!store.getStudent(studentId)) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  const session = store.sessions.get(sessionId);
  if (!session) {
    res.status(404).json(notFound('session not found'));
    return;
  }

  const rawQuestionText = String(questionText ?? '').trim();
  const rawStudentComment = String(studentComment ?? '').trim();
  const effectiveQuestionText =
    rawQuestionText ||
    (rawStudentComment ? `[学生薄弱点描述] ${rawStudentComment}` : '');

  if (!effectiveQuestionText) {
    res.status(400).json({ code: 400, message: '请先输入题目或描述薄弱点', data: null });
    return;
  }

  const analysisResult = await analyzeQuestion(effectiveQuestionText, rawStudentComment, studentId);
  const analysis = store.createAnalysis({
    sessionId,
    studentId,
    subject: '英语',
    originalQuestionText: effectiveQuestionText,
    originalImageUrl: imageUrl,
    questionType: analysisResult.questionType,
    knowledgePoints: analysisResult.knowledgePoints,
    difficulty: analysisResult.difficulty,
    likelyStuckPoints: analysisResult.likelyStuckPoints,
    explanationContent: analysisResult.explanationContent,
  });

  res.json(
    ok({
      analysisId: analysis.id,
      sessionStage: 'guiding',
      subject: analysis.subject,
      questionType: analysis.questionType,
      knowledgePoints: analysis.knowledgePoints,
      difficulty: analysis.difficulty,
      likelyStuckPoints: analysis.likelyStuckPoints,
      inputMode: inputMode === 'weakness' ? 'weakness' : 'question',
      nextAction: 'ask_where_stuck',
      actionOptions: ['ask_where_stuck', 'show_hint', 'show_full_solution'],
      explanation: analysis.explanationContent,
    }),
  );
});

/* ---------- 棰樺簱閲囬泦 ---------- */
app.post('/api/v1/question-bank/extract', async (req, res) => {
  try {
    const { rawText } = req.body ?? {};
    if (!rawText || !String(rawText).trim()) {
      res.status(400).json({ code: 400, message: '请提供题目原文', data: null });
      return;
    }
    const extracted = await extractQuestionBank(String(rawText));
    res.json(ok({ extracted }));
  } catch (error) {
    res.status(500).json({ code: 1, message: error instanceof Error ? error.message : '采集失败', data: null });
  }
});

app.post('/api/v1/question-bank/generate', async (req, res) => {
  try {
    const { rawText, targetCount } = req.body ?? {};
    if (!rawText || !String(rawText).trim()) {
      res.status(400).json({ code: 400, message: '请提供材料原文', data: null });
      return;
    }
    const extracted = await generateBankQuestions(String(rawText), Number(targetCount) || 5);
    res.json(ok({ extracted }));
  } catch (error) {
    res.status(500).json({ code: 1, message: error instanceof Error ? error.message : '生成失败', data: null });
  }
});

app.get('/api/v1/question-bank', (_req, res) => {
  res.json(ok({ entries: loadBank() }));
});

app.post('/api/v1/question-bank', (req, res) => {
  try {
    const body = req.body ?? {};
    const entry: QuestionBankEntry = {
      id: randomUUID(),
      title: String(body.title ?? '').trim(),
      questionType: String(body.questionType ?? '').trim(),
      difficulty: body.difficulty === 'medium' || body.difficulty === 'advanced' ? body.difficulty : 'basic',
      knowledgePoints: Array.isArray(body.knowledgePoints) ? body.knowledgePoints.map(String) : [],
      passage: String(body.passage ?? '').trim(),
      items: Array.isArray(body.items)
        ? body.items.map((it: Record<string, unknown>) => ({
            id: randomUUID(),
            stem: String(it.stem ?? '').trim(),
            options: Array.isArray(it.options)
              ? it.options.map((o: unknown) => {
                  if (typeof o === 'string') {
                    const m = o.match(/^\s*([A-Da-d])[.\銆乗)]\s*([\s\S]*)$/);
                    return m ? { label: m[1].toUpperCase(), text: m[2].trim() } : { label: '', text: String(o).trim() };
                  }
                  const ro = o as Record<string, unknown>;
                  return { label: String(ro.label ?? '').toUpperCase(), text: String(ro.text ?? '').trim() };
                })
              : [],
            correctOption: String(it.correctOption ?? '').trim().toUpperCase(),
            explanation: String(it.explanation ?? '').trim(),
          }))
        : [],
      rawText: String(body.rawText ?? '').trim(),
      createdAt: new Date().toISOString(),
    };
    const list = upsertBankEntry(entry);
    res.json(ok({ entry, count: list.length }));
  } catch (error) {
    res.status(500).json({ code: 1, message: error instanceof Error ? error.message : '保存失败', data: null });
  }
});

app.delete('/api/v1/question-bank/:id', (req, res) => {
  const list = deleteBankEntry(req.params.id);
  res.json(ok({ count: list.length }));
});

app.put('/api/v1/question-bank/:id', (req, res) => {
  try {
    const body = req.body ?? {};
    const existing = loadBank().find((e) => e.id === req.params.id);
    if (!existing) {
      return res.status(404).json({ code: 1, message: '题库条目不存在', data: null });
    }
    const parseOptions = (opts: unknown): BankOption[] =>
      Array.isArray(opts)
        ? opts.map((o: unknown) => {
            if (typeof o === 'string') {
              const m = o.match(/^\s*([A-Da-d])[.\銆乗)]\s*([\s\S]*)$/);
              return m ? { label: m[1].toUpperCase(), text: m[2].trim() } : { label: '', text: String(o).trim() };
            }
            const ro = o as Record<string, unknown>;
            return { label: String(ro.label ?? '').toUpperCase(), text: String(ro.text ?? '').trim() };
          })
        : [];
    const entry: QuestionBankEntry = {
      id: req.params.id,
      title: String(body.title ?? existing.title ?? '').trim(),
      questionType: String(body.questionType ?? existing.questionType ?? '').trim(),
      difficulty:
        body.difficulty === 'medium' || body.difficulty === 'advanced'
          ? (body.difficulty as 'medium' | 'advanced')
          : (existing.difficulty ?? 'basic'),
      knowledgePoints: Array.isArray(body.knowledgePoints)
        ? body.knowledgePoints.map(String)
        : existing.knowledgePoints ?? [],
      passage: body.passage !== undefined ? String(body.passage).trim() : existing.passage ?? '',
      items: Array.isArray(body.items)
        ? body.items.map((it: Record<string, unknown>) => ({
            id: String(it.id ?? '').trim() || randomUUID(),
            stem: String(it.stem ?? '').trim(),
            options: parseOptions(it.options),
            correctOption: String(it.correctOption ?? '').trim().toUpperCase(),
            explanation: String(it.explanation ?? '').trim(),
            verified: !!it.verified,
          }))
        : existing.items,
      rawText: body.rawText !== undefined ? String(body.rawText).trim() : existing.rawText ?? '',
      createdAt: existing.createdAt,
    };
    const list = upsertBankEntry(entry);
    res.json(ok({ entry, count: list.length }));
  } catch (error) {
    res.status(500).json({ code: 1, message: error instanceof Error ? error.message : '保存失败', data: null });
  }
});

/* ---------- 浠庡簱閫夐缁冧範 ---------- */
app.post('/api/v1/bank-practice/attempt', (req, res) => {
  const { studentId, entryId, itemId, selectedOption, confidenceLevel } = req.body ?? {};
  if (!store.getStudent(studentId)) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  const entry = loadBank().find((e) => e.id === entryId);
  if (!entry) {
    res.status(404).json(notFound('题库条目不存在'));
    return;
  }
  const item = entry.items.find((it) => it.id === itemId);
  if (!item) {
    res.status(404).json(notFound('题目不存在'));
    return;
  }

  const selected = String(selectedOption ?? '').toUpperCase() as 'A' | 'B' | 'C' | 'D';
  const isCorrect = selected === item.correctOption;
  const knowledgePoints = entry.knowledgePoints.length ? entry.knowledgePoints : ['未分类'];
  for (const kp of knowledgePoints) {
    store.updateWeakPoint(studentId, kp, isCorrect);
  }

  res.json(
    ok({
      recorded: true,
      isCorrect,
      selectedOption: selected,
      correctOption: item.correctOption,
      explanation: item.explanation,
      weakPoints: store.getWeakPoints(studentId),
      agentPlan: createAgentPlan(studentId),
    }),
  );
});

app.post('/api/v1/bank-practice/evaluate', (req, res) => {
  const { studentId, entryId, results } = req.body ?? {};
  const student = store.getStudent(studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  const entry = loadBank().find((e) => e.id === entryId);
  if (!entry) {
    res.status(404).json(notFound('题库条目不存在'));
    return;
  }

  const attempts = Array.isArray(results)
    ? results
        .filter((r) => r && typeof r.isCorrect === 'boolean')
        .map((r) => ({
          result: r.isCorrect ? ('correct' as const) : ('incorrect' as const),
          difficulty: (r.difficulty === 'medium' || r.difficulty === 'advanced' ? r.difficulty : 'basic') as DifficultyLevel,
        }))
    : [];

  if (!attempts.length) {
    res.status(400).json({ code: 400, message: '还没有作答记录，无法评估策略', data: null });
    return;
  }

  const previous = store.getStrategyProfile(studentId);
  const weakPoint = store.getWeakPoints(studentId).find((item) => item.knowledgePoint === (entry.knowledgePoints[0] || '未分类'));
  const decision = evaluateStrategyUpdate({ profile: previous, events: [], attempts, weakPoint });

  const nextProfile: StudentStrategyProfile = {
    studentId,
    preferredExplanationStyle: decision.preferredExplanationStyle,
    preferredDifficultyStart: decision.preferredDifficultyStart,
    hintToleranceLevel: decision.hintToleranceLevel,
    fullSolutionDependencyScore: decision.fullSolutionDependencyScore,
    hintAbsorptionScore: decision.hintAbsorptionScore,
    difficultyReadinessScore: decision.difficultyReadinessScore,
    practiceConfidenceLevel: previous.practiceConfidenceLevel,
  };

  store.saveStrategyProfile(nextProfile);
  store.addStrategyLog({
    id: randomUUID(),
    studentId,
    previousStrategy: previous,
    newStrategy: nextProfile,
    triggerReason: decision.reasons.join('；') || '根据题库练习表现保持原策略',
    createdAt: new Date().toISOString(),
  });

  res.json(
    ok({
      previousStrategy: previous,
      updatedStrategy: nextProfile,
      reasons: decision.reasons,
      weakPoints: store.getWeakPoints(studentId),
      agentPlan: createAgentPlan(studentId),
    }),
  );
});

/* ---------- 鏅鸿兘閫夐锛堟寜寮遍」鎶介锛?---------- */
app.post('/api/v1/bank-practice/smart-select', (req, res) => {
  const { studentId, count } = req.body ?? {};
  if (!store.getStudent(studentId)) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  const entries = loadBank();
  const weakPoints = store.getWeakPoints(studentId);

  // 鐭ヨ瘑鐐瑰急搴﹁瘎鍒嗭細姝ｇ‘鐜囪秺浣庛€佺粌寰楄秺澶氾紝鏉冮噸瓒婇珮
  const weakScore = new Map<string, number>();
  for (const w of weakPoints) {
    const pc = w.practiceCount || 0;
    let s = 0.4;
    if (pc > 0) {
      const rate = w.correctCount / pc;
      s = 1 - rate;
      s += Math.min(pc, 10) * 0.03;
    }
    weakScore.set(w.knowledgePoint, s);
  }

  // 灞曞紑鍏ㄥ簱鎵€鏈夐鐩?
  const pool: Array<{ entryId: string; entryTitle: string; difficulty: string; knowledgePoints: string[]; item: any }> = [];
  for (const e of entries) {
    const kps = e.knowledgePoints.length ? e.knowledgePoints : ['未分类'];
    for (const it of e.items || []) {
      pool.push({ entryId: e.id, entryTitle: e.title || e.questionType || '未命名', difficulty: e.difficulty || 'basic', knowledgePoints: kps, item: it });
    }
  }

  if (!pool.length) {
    res.json(ok({ selected: [], reason: '题库为空，先去采集或生成一些题目。' }));
    return;
  }

  // 姣忛鎵撳垎锛氬懡涓急椤圭煡璇嗙偣鍒欑疮鍔犲急搴﹀垎锛涙棤寮遍」鍛戒腑缁欎綆鍩虹鍒?
  const scored = pool.map((p) => {
    let score = 0;
    for (const kp of p.knowledgePoints) {
      if (weakScore.has(kp)) score += weakScore.get(kp)!;
    }
    if (score === 0) score = 0.08;
    return { ...p, score: score + Math.random() * 0.001 };
  });
  scored.sort((a, b) => b.score - a.score);

  const take = Math.max(1, Math.min(Number(count) || 10, scored.length));
  const selected = scored.slice(0, take).map((p) => ({
    entryId: p.entryId,
    entryTitle: p.entryTitle,
    difficulty: p.difficulty,
    knowledgePoints: p.knowledgePoints,
    item: { id: p.item.id, stem: p.item.stem, options: p.item.options },
  }));

  res.json(ok({ selected, reason: '已优先抽取当前弱项知识点对应的题目。', weakPoints }));
});

app.post('/api/v1/agent/next-practice', (req, res) => {
  const { studentId, count } = req.body ?? {};
  if (!store.getStudent(studentId)) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  const result = selectAgentPracticeItems(studentId, count);
  res.json(ok(result));
});

app.post('/api/v1/bank-practice/smart-evaluate', (req, res) => {
  const { studentId, results } = req.body ?? {};
  const student = store.getStudent(studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  const attempts = Array.isArray(results)
    ? results
        .filter((r) => r && typeof r.isCorrect === 'boolean')
        .map((r) => ({
          result: r.isCorrect ? ('correct' as const) : ('incorrect' as const),
          difficulty: (r.difficulty === 'medium' || r.difficulty === 'advanced' ? r.difficulty : 'basic') as DifficultyLevel,
        }))
    : [];
  if (!attempts.length) {
    res.status(400).json({ code: 400, message: '还没有作答记录，无法评估策略', data: null });
    return;
  }
  const previous = store.getStrategyProfile(studentId);
  const allWeak = store.getWeakPoints(studentId);
  const weakPoint = allWeak.slice().sort((a, b) => (b.wrongCount || 0) - (a.wrongCount || 0))[0];
  const decision = evaluateStrategyUpdate({ profile: previous, events: [], attempts, weakPoint });
  const nextProfile: StudentStrategyProfile = {
    studentId,
    preferredExplanationStyle: decision.preferredExplanationStyle,
    preferredDifficultyStart: decision.preferredDifficultyStart,
    hintToleranceLevel: decision.hintToleranceLevel,
    fullSolutionDependencyScore: decision.fullSolutionDependencyScore,
    hintAbsorptionScore: decision.hintAbsorptionScore,
    difficultyReadinessScore: decision.difficultyReadinessScore,
    practiceConfidenceLevel: previous.practiceConfidenceLevel,
  };
  store.saveStrategyProfile(nextProfile);
  store.addStrategyLog({
    id: randomUUID(),
    studentId,
    previousStrategy: previous,
    newStrategy: nextProfile,
    triggerReason: decision.reasons.join('；') || '根据智能选题练习表现保持原策略',
    createdAt: new Date().toISOString(),
  });
  res.json(
    ok({
      previousStrategy: previous,
      updatedStrategy: nextProfile,
      reasons: decision.reasons,
      weakPoints: store.getWeakPoints(studentId),
      agentPlan: createAgentPlan(studentId),
    }),
  );
});

app.get('/api/v1/students/:studentId/agent-plan', (req, res) => {
  const student = store.getStudent(req.params.studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  const questions = store.getQuestionsForStudent(student.id);
  let totalAttempts = 0;
  let correct = 0;

  for (const q of questions) {
    const attempts = store.getAttemptsForQuestion(q.id);
    totalAttempts += attempts.length;
    correct += attempts.filter((attempt) => attempt.result === 'correct').length;
  }

  const summary = {
    totalAttempts,
    accuracy: totalAttempts ? Number((correct / totalAttempts).toFixed(2)) : 0,
  };

  res.json(ok({ studentId: student.id, agentPlan: createAgentPlan(student.id, summary) }));
});

app.patch('/api/v1/students/:studentId/study-plan/tasks', (req, res) => {
  const { studentId } = req.params;
  const { dayKey, actionId, completed } = req.body ?? {};
  const student = store.getStudent(studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  if (!dayKey || !actionId) {
    res.status(400).json({ code: 400, message: 'dayKey and actionId are required', data: null });
    return;
  }
  const taskKey = `${String(dayKey)}::${String(actionId)}`;
  const progress = store.setStudyPlanTaskCompleted(studentId, taskKey, Boolean(completed));
  res.json(ok({ studentId, progress, agentPlan: createAgentPlan(studentId) }));
});

app.post('/api/v1/explanation-events', (req, res) => {
  const { sessionId, analysisId, studentId, eventType, eventValue } = req.body ?? {};
  const analysis = store.getAnalysis(analysisId);

  if (!analysis || analysis.sessionId !== sessionId || analysis.studentId !== studentId) {
    res.status(404).json(notFound('analysis not found'));
    return;
  }

  store.addExplanationEvent(sessionId, {
    analysisId,
    studentId,
    eventType,
    eventValue,
    createdAt: new Date().toISOString(),
  });

  if (eventType === 'clicked_full_solution') {
    store.updateSession(sessionId, { currentStage: 'full_explained' });
  }

  res.json(ok({ recorded: true }));
});

app.post('/api/v1/practice-questions/generate', async (req, res) => {
  try {
    const { analysisId, studentId } = req.body ?? {};
    const analysis = store.getAnalysis(analysisId);

    if (!analysis || analysis.studentId !== studentId) {
      res.status(404).json(notFound('analysis not found'));
      return;
    }

    const strategy = store.getStrategyProfile(studentId);
    const weakPoint = store.getWeakPoints(studentId).find((item) => item.knowledgePoint === analysis.knowledgePoints[0]);
    const seenPrompts = store.getSeenQuestionPrompts(studentId, analysisId);
    const prioritizeBasics = Boolean(weakPoint && weakPoint.wrongCount >= weakPoint.correctCount && weakPoint.practiceCount >= 2);

    const readiness = strategy?.difficultyReadinessScore ?? 0;
    const difficultyHint = readiness >= 2 ? 'advanced' : readiness >= 1 ? 'medium' : 'basic';
    const kind = classifyPracticeType(analysis.questionType || '');
    const weakPoints = store.getWeakPoints(studentId)
      .filter((w) => w.wrongCount > w.correctCount)
      .map((w) => w.knowledgePoint)
      .slice(0, 6);

    const student = store.getStudent(studentId);

    const selectedQuestions = await generatePracticeQuestions({
      questionType: analysis.questionType,
      knowledgePoints: analysis.knowledgePoints,
      originalQuestionText: analysis.originalQuestionText ?? '',
      targetCount: defaultCountForKind(kind),
      difficultyHint,
      weakPoints,
      studentGrade: student?.grade,
      studentLevel: student?.englishLevel,
      textbookVersion: student?.textbookVersion,
    });

    const created = store.createPracticeQuestions({
      analysisId,
      studentId,
      questions: selectedQuestions.map((question) => ({
        questionText: question.prompt,
        prompt: question.prompt,
        options: question.options,
        correctOption: question.correctOption,
        difficulty: question.difficulty,
        variantType: question.variantType,
        answerReference: question.answerReference,
        explanation: question.explanation,
        answerMode: question.answerMode,
        ...(question.correctAnswer !== undefined ? { correctAnswer: question.correctAnswer } : {}),
        ...(question.acceptableAnswers ? { acceptableAnswers: question.acceptableAnswers } : {}),
        ...(question.referenceAnswer !== undefined ? { referenceAnswer: question.referenceAnswer } : {}),
        ...(question.hintWord ? { hintWord: question.hintWord } : {}),
        ...(question.clozeGroupId
          ? { clozeGroupId: question.clozeGroupId, clozePassage: question.clozePassage, blankIndex: question.blankIndex }
          : {}),
      })),
    });

    res.json(
      ok({
        sessionStage: 'practice_generated',
        practiceKind: kind,
        strategyUsed: strategy,
        selectionMeta: {
          prioritizeBasics,
          seenPromptCount: seenPrompts.length,
          generatedBy: 'llm',
        },
        // 娉ㄦ剰锛歝orrectOption / correctAnswer 浣滅瓟鍓嶄竴寰嬩笉涓嬪彂锛堥槻鍋风湅锛夛紱
        // 涔﹂潰琛ㄨ揪/寮€鏀鹃鐨?referenceAnswer 涔熶笉棰勫彂锛屼綔绛旀彁浜ゅ悗鍐嶈繑鍥炪€?
        questions: created.map((question) => ({
          practiceQuestionId: question.id,
          prompt: question.prompt,
          questionText: question.questionText,
          options: question.options,
          difficulty: question.difficulty,
          variantType: question.variantType,
          answerMode: question.answerMode ?? 'choice',
          ...(question.hintWord ? { hintWord: question.hintWord } : {}),
          ...(question.clozeGroupId
            ? { clozeGroupId: question.clozeGroupId, clozePassage: question.clozePassage, blankIndex: question.blankIndex }
            : {}),
        })),
      }),
    );
  } catch (error) {
    res.status(500).json({ code: 1, message: error instanceof Error ? error.message : '生成练习失败', data: null });
  }
});

// 鏂囨湰浣滅瓟瀹芥澗褰掍竴锛氬幓棣栧熬绌虹櫧銆佽浆灏忓啓銆佸幓涓ょ鏍囩偣銆佸帇缂╁唴閮ㄧ┖鐧姐€?
function normalizeTextAnswer(s: string): string {
  return String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[\s"'.,!?;:()\[\]锛屻€傦紒锛熴€侊紱锛?"''锛堬級]+|[\s"'.,!?;:()\[\]锛屻€傦紒锛熴€侊紱锛?"''锛堬級]+$/g, '')
    .replace(/\s+/g, ' ');
}

app.post('/api/v1/practice-attempts', (req, res) => {
  const { practiceQuestionId, studentId, selectedOption, answerText, confidenceLevel } = req.body ?? {};
  const practiceQuestion = store.getPracticeQuestion(practiceQuestionId);

  if (!practiceQuestion || practiceQuestion.studentId !== studentId) {
    res.status(404).json(notFound('practice question not found'));
    return;
  }

  const mode = practiceQuestion.answerMode ?? 'choice';
  let result: 'correct' | 'incorrect' | 'partial';
  let isCorrect: boolean;
  let selected: 'A' | 'B' | 'C' | 'D' | 'E' | undefined;
  let storedAnswerText: string;

  if (mode === 'reference') {
    // 寮€鏀鹃/涔﹂潰琛ㄨ揪锛氫笉鍒ゅ閿欙紝璁颁负 partial锛岃繑鍥炲弬鑰冪瓟妗堜緵瀵圭収銆?
    result = 'partial';
    isCorrect = false;
    storedAnswerText = String(answerText ?? '');
  } else if (mode === 'text') {
    // 濉┖/绠€绛旓細涓庢纭瓟妗堝仛瀹芥澗鍖归厤銆?
    const got = normalizeTextAnswer(String(answerText ?? ''));
    const candidates = [practiceQuestion.correctAnswer, ...(practiceQuestion.acceptableAnswers ?? [])]
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map(normalizeTextAnswer);
    isCorrect = got.length > 0 && candidates.some((c) => c === got);
    result = isCorrect ? 'correct' : 'incorrect';
    storedAnswerText = String(answerText ?? '');
  } else {
    // 閫夋嫨棰?
    selected = String(selectedOption ?? '').toUpperCase() as 'A' | 'B' | 'C' | 'D' | 'E';
    isCorrect = selected === practiceQuestion.correctOption;
    result = isCorrect ? 'correct' : 'incorrect';
    storedAnswerText = selected;
  }

  const attempt = store.addPracticeAttempt({
    practiceQuestionId,
    studentId,
    selectedOption: selected,
    answerText: storedAnswerText,
    result,
    confidenceLevel,
  });

  // 鍙傝€冮涓嶈鍏ュ急椤圭粺璁★紙鏃犳硶瀹㈣鍒ゅ垎锛岄伩鍏嶆薄鏌撶敾鍍忥級銆?
  const primaryKnowledgePoint = store.getAnalysis(practiceQuestion.analysisId)?.knowledgePoints[0];
  if (primaryKnowledgePoint && mode !== 'reference') {
    store.updateWeakPoint(studentId, primaryKnowledgePoint, isCorrect);
  }
  // 绛旈敊鐨勯鑷姩杩涘叆閿欓鏈紙鍙傝€冮涓嶆敹褰曪級銆?
  if (!isCorrect && mode !== 'reference' && primaryKnowledgePoint) {
    store.addWrongBookEntry(studentId, practiceQuestion, primaryKnowledgePoint);
  }

  res.json(
    ok({
      recorded: true,
      sessionStage: 'practicing',
      attempt,
      answerMode: mode,
      result,
      isCorrect,
      correctOption: practiceQuestion.correctOption,
      correctAnswer: practiceQuestion.correctAnswer ?? '',
      referenceAnswer: practiceQuestion.referenceAnswer ?? '',
      answerReference: practiceQuestion.answerReference,
      explanation: practiceQuestion.explanation,
    }),
  );
});

app.get('/api/v1/students/:studentId/wrong-book', (req, res) => {
  const student = store.getStudent(req.params.studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  const entries = store.getWrongBook(student.id);
  const summary = {
    total: entries.length,
    wrong: entries.filter((e) => e.status === 'wrong').length,
    mastered: entries.filter((e) => e.status === 'mastered').length,
    collected: entries.filter((e) => e.collected).length,
  };
  res.json(ok({ entries, summary }));
});

app.post('/api/v1/students/:studentId/wrong-book/collect', (req, res) => {
  const { studentId } = req.params;
  const { practiceQuestionId } = req.body ?? {};
  const student = store.getStudent(studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  const question = store.getPracticeQuestion(practiceQuestionId);
  if (!question || question.studentId !== studentId) {
    res.status(404).json(notFound('practice question not found'));
    return;
  }
  if (!store.getWrongBookEntryByQuestion(studentId, practiceQuestionId)) {
    store.addWrongBookEntry(studentId, question, store.getAnalysis(question.analysisId)?.knowledgePoints[0] ?? '未分类');
  }
  const result = store.toggleCollect(studentId, practiceQuestionId);
  if (!result) {
    res.status(404).json(notFound('entry not found'));
    return;
  }
  res.json(ok({ entryId: result.entryId, collected: result.collected }));
});

app.patch('/api/v1/students/:studentId/wrong-book/:entryId', (req, res) => {
  const { studentId, entryId } = req.params;
  const { action } = req.body ?? {};
  const student = store.getStudent(studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }
  const allowedAction = ['master', 'review', 'unmaster'].includes(action) ? action : 'master';
  const entry = store.updateWrongBook(entryId, allowedAction);
  if (!entry || entry.studentId !== studentId) {
    res.status(404).json(notFound('entry not found'));
    return;
  }
  res.json(ok({ entry }));
});

app.delete('/api/v1/students/:studentId/wrong-book/:entryId', (req, res) => {
  const { studentId, entryId } = req.params;
  const deleted = store.removeWrongBookEntry(studentId, entryId);
  res.json(ok({ deleted }));
});

app.post('/api/v1/strategy/evaluate', (req, res) => {
  const { studentId, analysisId } = req.body ?? {};
  const student = store.getStudent(studentId);
  const analysis = store.getAnalysis(analysisId);

  if (!student || !analysis || analysis.studentId !== studentId) {
    res.status(404).json(notFound('student or analysis not found'));
    return;
  }

  const previous = store.getStrategyProfile(studentId);
  const events = store.getExplanationEvents(analysis.sessionId);
  const rawAttempts = store.getUnevaluatedAttemptsForAnalysis(analysisId);
  const attempts = rawAttempts.map((attempt) => {
    const question = store.getPracticeQuestion(attempt.practiceQuestionId);
    return {
      result: attempt.result,
      difficulty: (question?.difficulty ?? 'basic') as DifficultyLevel,
    };
  });
  const weakPoint = store.getWeakPoints(studentId).find((item) => item.knowledgePoint === analysis.knowledgePoints[0]);

  if (!attempts.length) {
    res.json(
      ok({
        previousStrategy: previous,
        updatedStrategy: previous,
        reasons: ['没有新的作答记录，本次不重复累计分数'],
        weakPoints: store.getWeakPoints(studentId),
        agentPlan: createAgentPlan(studentId),
      }),
    );
    return;
  }

  const decision = evaluateStrategyUpdate({
    profile: previous,
    events,
    attempts,
    weakPoint,
  });

  const nextProfile: StudentStrategyProfile = {
    studentId,
    preferredExplanationStyle: decision.preferredExplanationStyle,
    preferredDifficultyStart: decision.preferredDifficultyStart,
    hintToleranceLevel: decision.hintToleranceLevel,
    fullSolutionDependencyScore: decision.fullSolutionDependencyScore,
    hintAbsorptionScore: decision.hintAbsorptionScore,
    difficultyReadinessScore: decision.difficultyReadinessScore,
    practiceConfidenceLevel: previous.practiceConfidenceLevel,
  };

  store.saveStrategyProfile(nextProfile);
  store.markAttemptsProcessed(rawAttempts.map((attempt) => attempt.id));
  store.addStrategyLog({
    id: randomUUID(),
    studentId,
    previousStrategy: previous,
    newStrategy: nextProfile,
    triggerReason: decision.reasons.join('；') || '根据本轮表现保持原策略',
    createdAt: new Date().toISOString(),
  });
  store.updateSession(analysis.sessionId, { currentStage: 'completed', status: 'completed' });

  res.json(
    ok({
      previousStrategy: previous,
      updatedStrategy: nextProfile,
      reasons: decision.reasons,
      weakPoints: store.getWeakPoints(studentId),
      agentPlan: createAgentPlan(studentId),
    }),
  );
});

for (const persisted of loadStudents()) {
  store.loadStudent({
    id: persisted.id,
    name: persisted.name,
    grade: persisted.grade,
    region: persisted.region,
    textbookVersion: persisted.textbookVersion,
    englishLevel: persisted.englishLevel,
    targetScore: persisted.targetScore,
    dailyStudyMinutes: persisted.dailyStudyMinutes,
    createdAt: persisted.createdAt,
    updatedAt: persisted.createdAt,
  });
}

app.listen(port, () => {
  console.log(`junior3-agent demo server running at http://localhost:${port}`);
});


