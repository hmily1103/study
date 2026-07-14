import {
  ExplanationEvent,
  PracticeAttemptSummary,
  StrategyDecision,
  StrategyUpdateInput,
  StudentStrategyProfile,
  WeakPointSnapshot,
} from './types.js';

function clampScore(value: number, min = -10, max = 10): number {
  return Math.max(min, Math.min(max, value));
}

function countEvent(events: ExplanationEvent[], eventType: ExplanationEvent['eventType']): number {
  return events.filter((event) => event.eventType === eventType).length;
}

function countCorrectAttempts(attempts: PracticeAttemptSummary[]): number {
  return attempts.filter((attempt) => attempt.result === 'correct').length;
}

function countIncorrectAttempts(attempts: PracticeAttemptSummary[]): number {
  return attempts.filter((attempt) => attempt.result === 'incorrect').length;
}

function updateFullSolutionDependencyScore(
  currentScore: number,
  events: ExplanationEvent[],
  attempts: PracticeAttemptSummary[],
): { score: number; reasons: string[] } {
  let score = currentScore;
  const reasons: string[] = [];

  const fullSolutionClicks = countEvent(events, 'clicked_full_solution');
  const understoodClicks = countEvent(events, 'marked_understood');

  if (fullSolutionClicks >= 2) {
    score += 2;
    reasons.push('连续多次查看完整解析，提升完整解析依赖分');
  }

  if (understoodClicks > 0 && countCorrectAttempts(attempts) > 0) {
    score -= 1;
    reasons.push('提示后能够理解并做对，降低完整解析依赖分');
  }

  return { score: clampScore(score), reasons };
}

function updateHintAbsorptionScore(
  currentScore: number,
  events: ExplanationEvent[],
  attempts: PracticeAttemptSummary[],
): { score: number; reasons: string[] } {
  let score = currentScore;
  const reasons: string[] = [];

  const hintClicks = countEvent(events, 'clicked_hint');
  const fullSolutionClicks = countEvent(events, 'clicked_full_solution');
  const correctCount = countCorrectAttempts(attempts);
  const incorrectCount = countIncorrectAttempts(attempts);

  if (hintClicks > 0 && correctCount > 0) {
    score += 2;
    reasons.push('查看提示后做对同类题，提升提示吸收分');
  }

  if (hintClicks > 0 && incorrectCount > 0) {
    score -= 1;
    reasons.push('查看提示后仍做错，降低提示吸收分');
  }

  if (fullSolutionClicks > 0 && correctCount === 0) {
    score -= 1;
    reasons.push('查看完整解析后仍未完成迁移，降低提示吸收分');
  }

  return { score: clampScore(score), reasons };
}

function updateDifficultyReadinessScore(
  currentScore: number,
  attempts: PracticeAttemptSummary[],
): { score: number; reasons: string[] } {
  let score = currentScore;
  const reasons: string[] = [];

  for (const attempt of attempts) {
    if (attempt.result === 'correct' && attempt.difficulty === 'basic') {
      score += 1;
      reasons.push('基础题完成良好，提升难度承受分');
    }

    if (attempt.result === 'correct' && attempt.difficulty === 'medium') {
      score += 2;
      reasons.push('中等题完成良好，提升难度承受分');
    }

    if (attempt.result === 'incorrect' && attempt.difficulty === 'advanced') {
      score -= 2;
      reasons.push('进阶题连续失败风险高，降低难度承受分');
    }
  }

  return { score: clampScore(score), reasons };
}

function chooseExplanationStyle(
  profile: StudentStrategyProfile,
  events: ExplanationEvent[],
): StrategyDecision['preferredExplanationStyle'] {
  const fullSolutionClicks = countEvent(events, 'clicked_full_solution');
  const abandonCount = countEvent(events, 'abandoned_session');

  if (profile.fullSolutionDependencyScore >= 4 || fullSolutionClicks >= 2) {
    return 'stepwise';
  }

  if (abandonCount > 0) {
    return 'direct';
  }

  if (profile.hintAbsorptionScore >= 3) {
    return 'guided';
  }

  return profile.preferredExplanationStyle;
}

function chooseDifficultyStart(
  profile: StudentStrategyProfile,
  weakPoint?: WeakPointSnapshot,
): StrategyDecision['preferredDifficultyStart'] {
  if (weakPoint && weakPoint.wrongCount >= 3) {
    return 'basic';
  }

  if (profile.difficultyReadinessScore >= 4) {
    return 'medium';
  }

  if (profile.difficultyReadinessScore <= -1) {
    return 'basic';
  }

  return profile.preferredDifficultyStart;
}

function chooseHintToleranceLevel(profile: StudentStrategyProfile): StrategyDecision['hintToleranceLevel'] {
  if (profile.fullSolutionDependencyScore >= 4) {
    return 'low';
  }

  if (profile.hintAbsorptionScore >= 3) {
    return 'high';
  }

  return 'medium';
}

export function evaluateStrategyUpdate(input: StrategyUpdateInput): StrategyDecision {
  const dependencyResult = updateFullSolutionDependencyScore(
    input.profile.fullSolutionDependencyScore,
    input.events,
    input.attempts,
  );
  const hintResult = updateHintAbsorptionScore(
    input.profile.hintAbsorptionScore,
    input.events,
    input.attempts,
  );
  const readinessResult = updateDifficultyReadinessScore(
    input.profile.difficultyReadinessScore,
    input.attempts,
  );

  const nextProfile: StudentStrategyProfile = {
    ...input.profile,
    fullSolutionDependencyScore: dependencyResult.score,
    hintAbsorptionScore: hintResult.score,
    difficultyReadinessScore: readinessResult.score,
  };

  return {
    preferredExplanationStyle: chooseExplanationStyle(nextProfile, input.events),
    preferredDifficultyStart: chooseDifficultyStart(nextProfile, input.weakPoint),
    hintToleranceLevel: chooseHintToleranceLevel(nextProfile),
    fullSolutionDependencyScore: dependencyResult.score,
    hintAbsorptionScore: hintResult.score,
    difficultyReadinessScore: readinessResult.score,
    reasons: [
      ...dependencyResult.reasons,
      ...hintResult.reasons,
      ...readinessResult.reasons,
    ],
  };
}
