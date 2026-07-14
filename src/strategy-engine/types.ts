export type ExplanationStyle = 'guided' | 'stepwise' | 'direct';
export type DifficultyLevel = 'basic' | 'medium' | 'advanced';
export type HintToleranceLevel = 'low' | 'medium' | 'high';
export type PracticeResult = 'correct' | 'incorrect' | 'partial';

export type ExplanationEventType =
  | 'clicked_hint'
  | 'clicked_full_solution'
  | 'marked_understood'
  | 'marked_still_confused'
  | 'abandoned_session';

export interface StudentStrategyProfile {
  studentId: string;
  preferredExplanationStyle: ExplanationStyle;
  preferredDifficultyStart: DifficultyLevel;
  hintToleranceLevel: HintToleranceLevel;
  fullSolutionDependencyScore: number;
  hintAbsorptionScore: number;
  difficultyReadinessScore: number;
  practiceConfidenceLevel: 'low' | 'medium' | 'high';
}

export interface ExplanationEvent {
  eventType: ExplanationEventType;
  eventValue?: string;
  createdAt?: string;
}

export interface PracticeAttemptSummary {
  result: PracticeResult;
  difficulty: DifficultyLevel;
}

export interface WeakPointSnapshot {
  knowledgePoint: string;
  wrongCount: number;
  practiceCount: number;
  correctCount: number;
}

export interface StrategyUpdateInput {
  profile: StudentStrategyProfile;
  events: ExplanationEvent[];
  attempts: PracticeAttemptSummary[];
  weakPoint?: WeakPointSnapshot;
}

export interface StrategyDecision {
  preferredExplanationStyle: ExplanationStyle;
  preferredDifficultyStart: DifficultyLevel;
  hintToleranceLevel: HintToleranceLevel;
  fullSolutionDependencyScore: number;
  hintAbsorptionScore: number;
  difficultyReadinessScore: number;
  reasons: string[];
}
