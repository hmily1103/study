import { randomUUID } from 'node:crypto';

import cors from 'cors';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyzeQuestion, generatePracticeSet } from './analysisMock.js';
import { store } from './dataStore.js';
import { evaluateStrategyUpdate } from './strategy-engine/strategyEngine.js';
import { DifficultyLevel, StudentStrategyProfile } from './strategy-engine/types.js';

const app = express();
const port = Number(process.env.PORT ?? 3000);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, '..', 'public');

app.use(cors());
app.use(express.json());
app.use(express.static(publicDir));

function ok(data: unknown) {
  return { code: 0, message: 'ok', data };
}

function notFound(message: string) {
  return { code: 404, message, data: null };
}

app.get('/health', (_req, res) => {
  res.json(ok({ status: 'healthy' }));
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.post('/api/v1/students', (req, res) => {
  const student = store.createStudent(req.body ?? {});
  res.json(ok({ studentId: student.id, student }));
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
    }),
  );
});

app.get('/api/v1/students/:studentId/active-session', (req, res) => {
  const session = store.getActiveSession(req.params.studentId);
  if (!session) {
    res.json(ok({ canResume: false }));
    return;
  }

  res.json(
    ok({
      sessionId: session.id,
      currentStage: session.currentStage,
      canResume: true,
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
    }),
  );
});

app.get('/api/v1/students/:studentId/dashboard', (req, res) => {
  const student = store.getStudent(req.params.studentId);
  if (!student) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  res.json(
    ok({
      weakPoints: store.getWeakPoints(student.id),
      strategyProfile: store.getStrategyProfile(student.id),
      latestLogs: store.getStrategyLogs(student.id).slice(0, 5),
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
    sessionType: sessionType ?? 'wrong_question_tutoring',
    sourceType: sourceType ?? 'text',
  });

  res.json(ok({ sessionId: session.id, status: session.status, currentStage: session.currentStage }));
});

app.post('/api/v1/question-analyses', (req, res) => {
  const { studentId, sessionId, questionText, imageUrl, studentComment } = req.body ?? {};
  if (!store.getStudent(studentId)) {
    res.status(404).json(notFound('student not found'));
    return;
  }

  const session = store.sessions.get(sessionId);
  if (!session) {
    res.status(404).json(notFound('session not found'));
    return;
  }

  const analysisResult = analyzeQuestion(String(questionText ?? ''), studentComment);
  const analysis = store.createAnalysis({
    sessionId,
    studentId,
    subject: '数学',
    originalQuestionText: questionText,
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
      nextAction: 'ask_where_stuck',
      actionOptions: ['ask_where_stuck', 'show_hint', 'show_full_solution'],
      explanation: analysis.explanationContent,
    }),
  );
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

app.post('/api/v1/practice-questions/generate', (req, res) => {
  const { analysisId, studentId } = req.body ?? {};
  const analysis = store.getAnalysis(analysisId);
  if (!analysis || analysis.studentId !== studentId) {
    res.status(404).json(notFound('analysis not found'));
    return;
  }

  const strategy = store.getStrategyProfile(studentId);
  const preferredStart = strategy.preferredDifficultyStart;
  const allQuestions = generatePracticeSet(analysis.knowledgePoints);
  const filteredQuestions = allQuestions.filter((question) => {
    if (preferredStart === 'basic') {
      return question.difficulty !== 'advanced';
    }

    return true;
  });

  const created = store.createPracticeQuestions({
    analysisId,
    studentId,
    questions: filteredQuestions,
  });

  res.json(
    ok({
      sessionStage: 'practice_generated',
      strategyUsed: strategy,
      questions: created.map((question) => ({
        practiceQuestionId: question.id,
        questionText: question.questionText,
        difficulty: question.difficulty,
        variantType: question.variantType,
      })),
    }),
  );
});

app.post('/api/v1/practice-attempts', (req, res) => {
  const { practiceQuestionId, studentId, answerText, result, confidenceLevel } = req.body ?? {};
  const practiceQuestion = store.getPracticeQuestion(practiceQuestionId);
  if (!practiceQuestion || practiceQuestion.studentId !== studentId) {
    res.status(404).json(notFound('practice question not found'));
    return;
  }

  const attempt = store.addPracticeAttempt({
    practiceQuestionId,
    studentId,
    answerText,
    result,
    confidenceLevel,
  });

  const primaryKnowledgePoint = store.getAnalysis(practiceQuestion.analysisId)?.knowledgePoints[0];
  if (primaryKnowledgePoint) {
    store.updateWeakPoint(studentId, primaryKnowledgePoint, result === 'correct');
  }

  res.json(ok({ recorded: true, sessionStage: 'practicing', attempt }));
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
  const attempts = store.getAttemptsForAnalysis(analysisId).map((attempt) => {
    const question = store.getPracticeQuestion(attempt.practiceQuestionId);
    return {
      result: attempt.result,
      difficulty: (question?.difficulty ?? 'basic') as DifficultyLevel,
    };
  });
  const weakPoint = store.getWeakPoints(studentId).find((item) => item.knowledgePoint === analysis.knowledgePoints[0]);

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
    }),
  );
});

app.listen(port, () => {
  console.log(`junior3-agent demo server running at http://localhost:${port}`);
});
