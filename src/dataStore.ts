import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DifficultyLevel,
  ExplanationEvent,
  StudentStrategyProfile,
  WeakPointSnapshot,
} from './strategy-engine/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const storeDataDir = path.join(__dirname, '..', '.local');
const storePath = path.join(storeDataDir, 'store.json');
function ensureStoreDir(): void {
  if (!fs.existsSync(storeDataDir)) fs.mkdirSync(storeDataDir, { recursive: true });
}

export interface Student {
  id: string;
  name?: string;
  grade: string;
  region?: string;
  textbookVersion?: string;
  englishLevel?: string;
  targetScore?: number;
  dailyStudyMinutes?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string;
  studentId: string;
  sessionType: string;
  sourceType: string;
  currentStage: string;
  status: 'active' | 'completed';
  createdAt: string;
  updatedAt: string;
}

export interface QuestionAnalysis {
  id: string;
  sessionId: string;
  studentId: string;
  subject: string;
  originalQuestionText?: string;
  originalImageUrl?: string;
  questionType: string;
  knowledgePoints: string[];
  difficulty: DifficultyLevel;
  likelyStuckPoints: string[];
  explanationContent: {
    guidedQuestions: string[];
    hints: string[];
    fullSolutionSteps: string[];
    finalAnswer: string;
    keyTrap: string;
    mnemonic: string;
  };
  createdAt: string;
}

export type OptionLabel = 'A' | 'B' | 'C' | 'D' | 'E';

export interface PracticeQuestionOption {
  label: OptionLabel;
  text: string;
}

export type PracticeVariantType =
  | 'basic'
  | 'similar'
  | 'advanced'
  | 'cloze'
  | 'reading'
  | 'sentence'
  | 'gapfill'
  | 'task'
  | 'writing';

export type PracticeAnswerMode = 'choice' | 'text' | 'reference';

export interface PracticeQuestion {
  id: string;
  analysisId: string;
  studentId: string;
  questionText: string;
  prompt?: string;
  options: PracticeQuestionOption[];
  correctOption: OptionLabel | '';
  difficulty: DifficultyLevel;
  variantType: PracticeVariantType;
  answerReference: string;
  explanation: string;
  // 閫氱敤绡囩珷鍒嗙粍鏈哄埗锛堝畬褰?闃呰/浜旈€夊洓/璇瘒濉┖/浠诲姟鍨嬪叡鐢級
  clozeGroupId?: string;
  clozePassage?: string;
  blankIndex?: number;
  // 浣滅瓟鏂瑰紡涓庢枃鏈瀛楁
  answerMode?: PracticeAnswerMode;
  correctAnswer?: string;
  acceptableAnswers?: string[];
  referenceAnswer?: string;
  hintWord?: string;
  createdAt: string;
}

export interface PracticeAttempt {
  id: string;
  practiceQuestionId: string;
  studentId: string;
  answerText?: string;
  result: 'correct' | 'incorrect' | 'partial';
  confidenceLevel?: 'low' | 'medium' | 'high';
  selectedOption?: OptionLabel;
  submittedAt: string;
}

export interface WrongBookEntry {
  id: string;
  studentId: string;
  practiceQuestionId: string;
  questionText: string;
  prompt?: string;
  variantType: PracticeVariantType;
  knowledgePoint: string;
  options: PracticeQuestionOption[];
  answerMode: PracticeAnswerMode;
  correctOption: OptionLabel | '';
  correctAnswer?: string;
  referenceAnswer?: string;
  explanation: string;
  clozeGroupId?: string;
  blankIndex?: number;
  collected: boolean;
  status: 'wrong' | 'mastered';
  reviewCount: number;
  firstWrongAt: string;
  lastReviewedAt?: string;
  createdAt: string;
}

export interface StrategyAdjustmentLog {
  id: string;
  studentId: string;
  previousStrategy: StudentStrategyProfile;
  newStrategy: StudentStrategyProfile;
  triggerReason: string;
  createdAt: string;
}

export interface StudyPlanTaskProgress {
  studentId: string;
  completedTaskKeys: string[];
  updatedAt: string;
}

const now = (): string => new Date().toISOString();

function createDefaultStrategyProfile(studentId: string): StudentStrategyProfile {
  return {
    studentId,
    preferredExplanationStyle: 'guided',
    preferredDifficultyStart: 'basic',
    hintToleranceLevel: 'medium',
    fullSolutionDependencyScore: 0,
    hintAbsorptionScore: 0,
    difficultyReadinessScore: 0,
    practiceConfidenceLevel: 'medium',
  };
}

export class InMemoryDataStore {
  constructor() {
    this.hydrate();
  }

  students = new Map<string, Student>();
  sessions = new Map<string, Session>();
  analyses = new Map<string, QuestionAnalysis>();
  practiceQuestions = new Map<string, PracticeQuestion>();
  practiceAttempts = new Map<string, PracticeAttempt[]>();
  explanationEvents = new Map<string, ExplanationEvent[]>();
  weakPoints = new Map<string, WeakPointSnapshot[]>();
  strategyProfiles = new Map<string, StudentStrategyProfile>();
  strategyLogs = new Map<string, StrategyAdjustmentLog[]>();
  processedAttemptIds = new Set<string>();
  wrongBookEntries = new Map<string, WrongBookEntry>();
  studyPlanProgress = new Map<string, StudyPlanTaskProgress>();

  createStudent(input: Omit<Student, 'id' | 'createdAt' | 'updatedAt' | 'grade'> & { grade?: string }): Student {
    const timestamp = now();
    const student: Student = {
      id: randomUUID(),
      grade: input.grade ?? '鍒濅笁',
      createdAt: timestamp,
      updatedAt: timestamp,
      ...input,
    };

    this.students.set(student.id, student);
    this.strategyProfiles.set(student.id, createDefaultStrategyProfile(student.id));
    this.weakPoints.set(student.id, []);
    this.strategyLogs.set(student.id, []);
    this.studyPlanProgress.set(student.id, { studentId: student.id, completedTaskKeys: [], updatedAt: timestamp });
    return student;
  }

  loadStudent(input: Student): void {
    this.students.set(input.id, input);
    if (!this.strategyProfiles.has(input.id)) {
      this.strategyProfiles.set(input.id, createDefaultStrategyProfile(input.id));
    }
    if (!this.weakPoints.has(input.id)) {
      this.weakPoints.set(input.id, []);
    }
    if (!this.strategyLogs.has(input.id)) {
      this.strategyLogs.set(input.id, []);
    }
    if (!this.studyPlanProgress.has(input.id)) {
      this.studyPlanProgress.set(input.id, { studentId: input.id, completedTaskKeys: [], updatedAt: now() });
    }
  }

  removeStudent(studentId: string): void {
    // 涓昏褰曚笌鐢诲儚
    this.students.delete(studentId);
    this.strategyProfiles.delete(studentId);
    this.weakPoints.delete(studentId);
    this.strategyLogs.delete(studentId);
    this.studyPlanProgress.delete(studentId);

    // 浼氳瘽鍙婂叾璁茶В浜嬩欢锛坋xplanationEvents 鎸?sessionId 绱㈠紩锛?
    const sessionIds = [...this.sessions.values()]
      .filter((s) => s.studentId === studentId)
      .map((s) => s.id);
    sessionIds.forEach((id) => this.explanationEvents.delete(id));
    sessionIds.forEach((id) => this.sessions.delete(id));

    // 鍒嗘瀽锛堟寜 studentId锛?
    [...this.analyses.values()]
      .filter((a) => a.studentId === studentId)
      .forEach((a) => this.analyses.delete(a.id));

    // 缁冧範棰樺強鍏朵綔绛旇褰曘€佸凡澶勭悊鏍囪锛坧racticeAttempts 鎸?practiceQuestionId 绱㈠紩锛?
    const questionIds = [...this.practiceQuestions.values()]
      .filter((q) => q.studentId === studentId)
      .map((q) => q.id);
    for (const [qid, attempts] of this.practiceAttempts) {
      if (questionIds.includes(qid) || attempts.some((a) => a.studentId === studentId)) {
        attempts.forEach((a) => this.processedAttemptIds.delete(a.id));
        this.practiceAttempts.delete(qid);
      }
    }
    questionIds.forEach((id) => this.practiceQuestions.delete(id));

    // 閿欓鏈紙鎸?studentId锛?
    [...this.wrongBookEntries.values()]
      .filter((e) => e.studentId === studentId)
      .forEach((e) => this.wrongBookEntries.delete(e.id));
  }

  /** 缁熻鏌愬鐢熺殑杩愯鏈熸暟鎹噺锛屼緵澶氬鐢熺鐞?UI 灞曠ず缁冧範閲?*/
  getStudentDataCounts(studentId: string): {
    sessions: number;
    analyses: number;
    questions: number;
    attempts: number;
    wrongBook: number;
  } {
    const sessions = [...this.sessions.values()].filter((s) => s.studentId === studentId).length;
    const analyses = [...this.analyses.values()].filter((a) => a.studentId === studentId).length;
    const questions = [...this.practiceQuestions.values()].filter((q) => q.studentId === studentId);
    const attempts = questions.reduce((sum, q) => sum + (this.practiceAttempts.get(q.id)?.length ?? 0), 0);
    const wrongBook = [...this.wrongBookEntries.values()].filter((e) => e.studentId === studentId).length;
    return { sessions, analyses, questions: questions.length, attempts, wrongBook };
  }

  getStudent(studentId: string): Student | undefined {
    return this.students.get(studentId);
  }

  createSession(input: { studentId: string; sessionType: string; sourceType: string }): Session {
    const timestamp = now();
    const session: Session = {
      id: randomUUID(),
      currentStage: 'created',
      status: 'active',
      createdAt: timestamp,
      updatedAt: timestamp,
      ...input,
    };

    this.sessions.set(session.id, session);
    return session;
  }

  updateSession(sessionId: string, patch: Partial<Session>): Session | undefined {
    const current = this.sessions.get(sessionId);
    if (!current) {
      return undefined;
    }

    const next = { ...current, ...patch, updatedAt: now() };
    this.sessions.set(sessionId, next);
    return next;
  }

  getActiveSession(studentId: string): Session | undefined {
    return [...this.sessions.values()]
      .filter((session) => session.studentId === studentId && session.status === 'active')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  }

  createAnalysis(input: Omit<QuestionAnalysis, 'id' | 'createdAt'>): QuestionAnalysis {
    const analysis: QuestionAnalysis = {
      id: randomUUID(),
      createdAt: now(),
      ...input,
    };

    this.analyses.set(analysis.id, analysis);
    this.updateSession(analysis.sessionId, { currentStage: 'guiding' });
    return analysis;
  }

  getAnalysis(analysisId: string): QuestionAnalysis | undefined {
    return this.analyses.get(analysisId);
  }

  addExplanationEvent(sessionId: string, event: ExplanationEvent & { analysisId: string; studentId: string }): void {
    const events = this.explanationEvents.get(sessionId) ?? [];
    events.push(event);
    this.explanationEvents.set(sessionId, events);
  }

  getExplanationEvents(sessionId: string): ExplanationEvent[] {
    return this.explanationEvents.get(sessionId) ?? [];
  }

  createPracticeQuestions(input: {
    analysisId: string;
    studentId: string;
    questions: Array<Omit<PracticeQuestion, 'id' | 'analysisId' | 'studentId' | 'createdAt'>>;
  }): PracticeQuestion[] {
    const created = input.questions.map((question) => {
      const item: PracticeQuestion = {
        id: randomUUID(),
        analysisId: input.analysisId,
        studentId: input.studentId,
        createdAt: now(),
        ...question,
      };

      this.practiceQuestions.set(item.id, item);
      return item;
    });

    const analysis = this.getAnalysis(input.analysisId);
    if (analysis) {
      this.updateSession(analysis.sessionId, { currentStage: 'practice_generated' });
    }

    return created;
  }

  getPracticeQuestion(practiceQuestionId: string): PracticeQuestion | undefined {
    return this.practiceQuestions.get(practiceQuestionId);
  }

  getSeenQuestionPrompts(studentId: string, analysisId?: string): string[] {
    return [...this.practiceQuestions.values()]
      .filter((question) => question.studentId === studentId && (!analysisId || question.analysisId !== analysisId))
      .map((question) => question.prompt ?? question.questionText);
  }

  /** 鏌愬鐢熺殑鍏ㄩ儴缁冧範棰橈紙鐢ㄤ簬杩涘害鑱氬悎锛?*/
  getQuestionsForStudent(studentId: string): PracticeQuestion[] {
    return [...this.practiceQuestions.values()].filter((q) => q.studentId === studentId);
  }

  /** 鏌愰亾棰樼殑鍏ㄩ儴浣滅瓟璁板綍锛堢敤浜庤繘搴﹁仛鍚堬級 */
  getAttemptsForQuestion(practiceQuestionId: string): PracticeAttempt[] {
    return this.practiceAttempts.get(practiceQuestionId) ?? [];
  }

  addPracticeAttempt(input: Omit<PracticeAttempt, 'id' | 'submittedAt'>): PracticeAttempt {
    const attempt: PracticeAttempt = {
      id: randomUUID(),
      submittedAt: now(),
      ...input,
    };

    const list = this.practiceAttempts.get(input.practiceQuestionId) ?? [];
    list.push(attempt);
    this.practiceAttempts.set(input.practiceQuestionId, list);
    return attempt;
  }

  getAttemptsForAnalysis(analysisId: string): PracticeAttempt[] {
    const questionIds = [...this.practiceQuestions.values()]
      .filter((question) => question.analysisId === analysisId)
      .map((question) => question.id);

    return questionIds.flatMap((questionId) => this.practiceAttempts.get(questionId) ?? []);
  }

  getUnevaluatedAttemptsForAnalysis(analysisId: string): PracticeAttempt[] {
    return this.getAttemptsForAnalysis(analysisId).filter((attempt) => !this.processedAttemptIds.has(attempt.id));
  }

  markAttemptsProcessed(attemptIds: string[]): void {
    for (const attemptId of attemptIds) {
      this.processedAttemptIds.add(attemptId);
    }
  }

  getStrategyProfile(studentId: string): StudentStrategyProfile {
    return this.strategyProfiles.get(studentId) ?? createDefaultStrategyProfile(studentId);
  }

  saveStrategyProfile(profile: StudentStrategyProfile): void {
    this.strategyProfiles.set(profile.studentId, profile);
  }

  addStrategyLog(log: StrategyAdjustmentLog): void {
    const logs = this.strategyLogs.get(log.studentId) ?? [];
    logs.unshift(log);
    this.strategyLogs.set(log.studentId, logs);
  }

  getStrategyLogs(studentId: string): StrategyAdjustmentLog[] {
    return this.strategyLogs.get(studentId) ?? [];
  }

  getStudyPlanProgress(studentId: string): StudyPlanTaskProgress {
    return this.studyPlanProgress.get(studentId) ?? {
      studentId,
      completedTaskKeys: [],
      updatedAt: now(),
    };
  }

  setStudyPlanTaskCompleted(studentId: string, taskKey: string, completed: boolean): StudyPlanTaskProgress {
    const current = this.getStudyPlanProgress(studentId);
    const set = new Set(current.completedTaskKeys);
    if (completed) set.add(taskKey);
    else set.delete(taskKey);
    const next: StudyPlanTaskProgress = {
      studentId,
      completedTaskKeys: [...set],
      updatedAt: now(),
    };
    this.studyPlanProgress.set(studentId, next);
    return next;
  }

  updateWeakPoint(studentId: string, knowledgePoint: string, wasCorrect: boolean): WeakPointSnapshot {
    const points = this.weakPoints.get(studentId) ?? [];
    const existing = points.find((item) => item.knowledgePoint === knowledgePoint);

    if (!existing) {
      const created: WeakPointSnapshot = {
        knowledgePoint,
        wrongCount: wasCorrect ? 0 : 1,
        practiceCount: 1,
        correctCount: wasCorrect ? 1 : 0,
      };
      points.push(created);
      this.weakPoints.set(studentId, points);
      return created;
    }

    existing.practiceCount += 1;
    if (wasCorrect) {
      existing.correctCount += 1;
    } else {
      existing.wrongCount += 1;
    }

    return existing;
  }

  getWeakPoints(studentId: string): WeakPointSnapshot[] {
    return (this.weakPoints.get(studentId) ?? []).sort((a, b) => b.wrongCount - a.wrongCount);
  }

  /** 閿欓鏈細鑷姩鏀跺綍绛旈敊鐨勯锛堝悓棰樺幓閲嶏紱鑻ュ凡鎺屾彙鍙堥敊鍒欓噸鏂拌繘鍏ュ緟宸╁浐锛?*/
  addWrongBookEntry(studentId: string, question: PracticeQuestion, knowledgePoint: string): WrongBookEntry {
    const existing = [...this.wrongBookEntries.values()].find(
      (e) => e.studentId === studentId && e.practiceQuestionId === question.id,
    );
    if (existing) {
      if (existing.status === 'mastered') {
        existing.status = 'wrong';
        existing.firstWrongAt = now();
      }
      return existing;
    }
    const entry: WrongBookEntry = {
      id: randomUUID(),
      studentId,
      practiceQuestionId: question.id,
      questionText: question.questionText,
      prompt: question.prompt,
      variantType: question.variantType,
      knowledgePoint: knowledgePoint || '未分类',
      options: question.options,
      answerMode: question.answerMode ?? 'choice',
      correctOption: question.correctOption,
      correctAnswer: question.correctAnswer,
      referenceAnswer: question.referenceAnswer,
      explanation: question.explanation,
      clozeGroupId: question.clozeGroupId,
      blankIndex: question.blankIndex,
      collected: false,
      status: 'wrong',
      reviewCount: 0,
      firstWrongAt: now(),
      createdAt: now(),
    };
    this.wrongBookEntries.set(entry.id, entry);
    return entry;
  }

  getWrongBook(studentId: string): WrongBookEntry[] {
    return [...this.wrongBookEntries.values()]
      .filter((e) => e.studentId === studentId)
      .sort((a, b) => (b.firstWrongAt || '').localeCompare(a.firstWrongAt || ''));
  }

  getWrongBookEntryByQuestion(studentId: string, practiceQuestionId: string): WrongBookEntry | undefined {
    return [...this.wrongBookEntries.values()].find(
      (e) => e.studentId === studentId && e.practiceQuestionId === practiceQuestionId,
    );
  }

  toggleCollect(studentId: string, practiceQuestionId: string): { entryId: string; collected: boolean } | undefined {
    const entry = this.getWrongBookEntryByQuestion(studentId, practiceQuestionId);
    if (!entry) return undefined;
    entry.collected = !entry.collected;
    return { entryId: entry.id, collected: entry.collected };
  }

  updateWrongBook(entryId: string, action: 'master' | 'review' | 'unmaster'): WrongBookEntry | undefined {
    const entry = this.wrongBookEntries.get(entryId);
    if (!entry) return undefined;
    if (action === 'master') entry.status = 'mastered';
    else if (action === 'unmaster') entry.status = 'wrong';
    else {
      entry.reviewCount += 1;
      entry.lastReviewedAt = now();
    }
    return entry;
  }

  removeWrongBookEntry(studentId: string, entryId: string): boolean {
    const entry = this.wrongBookEntries.get(entryId);
    if (!entry || entry.studentId !== studentId) return false;
    return this.wrongBookEntries.delete(entryId);
  }

  persist(): void {
    ensureStoreDir();
    const snapshot = {
      sessions: [...this.sessions.values()],
      analyses: [...this.analyses.values()],
      practiceQuestions: [...this.practiceQuestions.values()],
      practiceAttempts: [...this.practiceAttempts.entries()],
      explanationEvents: [...this.explanationEvents.entries()],
      weakPoints: [...this.weakPoints.entries()],
      strategyProfiles: [...this.strategyProfiles.entries()],
      strategyLogs: [...this.strategyLogs.entries()],
      processedAttemptIds: [...this.processedAttemptIds],
      wrongBookEntries: [...this.wrongBookEntries.values()],
      studyPlanProgress: [...this.studyPlanProgress.entries()],
    };
    try {
      fs.writeFileSync(storePath, JSON.stringify(snapshot, null, 2), 'utf8');
    } catch {
      /* ignore write errors */
    }
  }

  private hydrate(): void {
    try {
      if (!fs.existsSync(storePath)) return;
      const snap = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      this.sessions = new Map((snap.sessions ?? []).map((s: Session) => [s.id, s]));
      this.analyses = new Map((snap.analyses ?? []).map((a: QuestionAnalysis) => [a.id, a]));
      this.practiceQuestions = new Map((snap.practiceQuestions ?? []).map((q: PracticeQuestion) => [q.id, q]));
      this.practiceAttempts = new Map(snap.practiceAttempts ?? []);
      this.explanationEvents = new Map(snap.explanationEvents ?? []);
      this.weakPoints = new Map(snap.weakPoints ?? []);
      this.strategyProfiles = new Map(snap.strategyProfiles ?? []);
      this.strategyLogs = new Map(snap.strategyLogs ?? []);
      this.processedAttemptIds = new Set(snap.processedAttemptIds ?? []);
      this.wrongBookEntries = new Map((snap.wrongBookEntries ?? []).map((e: WrongBookEntry) => [e.id, e]));
      this.studyPlanProgress = new Map(snap.studyPlanProgress ?? []);
    } catch {
      /* ignore corrupt file */
    }
  }
}

export const store: InMemoryDataStore = new Proxy(new InMemoryDataStore(), {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof value === 'function') {
      return (...args: unknown[]) => {
        const result = (value as (...a: unknown[]) => unknown).apply(target, args);
        target.persist();
        return result;
      };
    }
    return value;
  },
}) as unknown as InMemoryDataStore;

