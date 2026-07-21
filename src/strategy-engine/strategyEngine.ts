import {
  AgentPlan,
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
    reasons.push('连续多次查看完整解析，提升完整解析依赖分。');
  }

  if (understoodClicks > 0 && countCorrectAttempts(attempts) > 0) {
    score -= 1;
    reasons.push('看过提示后能理解并做对，降低完整解析依赖分。');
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
    reasons.push('看过提示后能做对同类题，提升提示吸收分。');
  }

  if (hintClicks > 0 && incorrectCount > 0) {
    score -= 1;
    reasons.push('看过提示后仍然做错，降低提示吸收分。');
  }

  if (fullSolutionClicks > 0 && correctCount === 0) {
    score -= 1;
    reasons.push('看过完整解析后仍未完成迁移，降低提示吸收分。');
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
      reasons.push('基础题完成良好，提升难度承受分。');
    }

    if (attempt.result === 'correct' && attempt.difficulty === 'medium') {
      score += 2;
      reasons.push('中档题完成良好，提升难度承受分。');
    }

    if (attempt.result === 'incorrect' && attempt.difficulty === 'advanced') {
      score -= 2;
      reasons.push('进阶题失误偏多，先回退难度承受分。');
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
    reasons: [...dependencyResult.reasons, ...hintResult.reasons, ...readinessResult.reasons],
  };
}

interface AgentPlanInput {
  profile: StudentStrategyProfile;
  weakPoints: WeakPointSnapshot[];
  accuracy: number;
  totalAttempts: number;
  dailyStudyMinutes?: number;
  questionBankCount?: number;
}

function topWeakPoints(weakPoints: WeakPointSnapshot[]): WeakPointSnapshot[] {
  return weakPoints
    .slice()
    .sort((a, b) => {
      const aGap = (a.wrongCount || 0) - (a.correctCount || 0);
      const bGap = (b.wrongCount || 0) - (b.correctCount || 0);
      if (bGap !== aGap) return bGap - aGap;
      return (b.practiceCount || 0) - (a.practiceCount || 0);
    })
    .slice(0, 3);
}

export function buildAgentPlan(input: AgentPlanInput): AgentPlan {
  const weak = topWeakPoints(input.weakPoints);
  const focusKnowledgePoints = weak.map((item) => item.knowledgePoint).filter(Boolean);
  const minutes = input.dailyStudyMinutes ?? 30;
  const topWeak = weak[0];

  if (input.totalAttempts < 3) {
    return {
      focusMode: 'foundation_repair',
      summary: '当前作答数据还不够，先完成一轮基础练习，让系统看清真实薄弱点。',
      focusKnowledgePoints,
      nextActions: [
        { title: '先做 5 题基础题', detail: '优先从单项选择、短语辨析或基础语法题开始。', priority: 'high' },
        { title: '做完立刻提交', detail: '每题都提交结果，让系统记录正确率、错因和难度承受情况。', priority: 'high' },
        { title: '控制在可坚持时长内', detail: `今天先练 ${Math.min(minutes, 25)} 分钟，先完成一个闭环。`, priority: 'medium' },
      ],
      why: ['当前样本太少，Agent 还不能稳定判断你的强弱分布。'],
    };
  }

  if (topWeak && topWeak.wrongCount >= 3 && input.accuracy < 0.6) {
    return {
      focusMode: 'foundation_repair',
      summary: `先补基础。当前最需要处理的是「${topWeak.knowledgePoint}」这一类题。`,
      focusKnowledgePoints,
      nextActions: [
        { title: '围绕最弱点刷 3 题基础题', detail: `聚焦 ${topWeak.knowledgePoint}，先把核心规则做熟。`, priority: 'high' },
        { title: '每题先看提示再独立作答', detail: '减少直接看完整解析，优先训练提示吸收能力。', priority: 'high' },
        { title: '做完回看错题本', detail: '把同类错误归成一句话规则，方便下一轮快速复习。', priority: 'medium' },
      ],
      why: [
        `当前整体正确率约 ${Math.round(input.accuracy * 100)}%，先稳住基础更有效。`,
        `「${topWeak.knowledgePoint}」的错误次数明显更高，需要优先修补。`,
      ],
    };
  }

  if (input.profile.fullSolutionDependencyScore >= 4) {
    return {
      focusMode: 'stabilize_accuracy',
      summary: '你现在更需要减少对完整解析的依赖，训练“看提示后自己做出来”的能力。',
      focusKnowledgePoints,
      nextActions: [
        { title: '每题只拿一次提示', detail: '先用提示推一步，再独立完成，不要直接跳完整解析。', priority: 'high' },
        { title: '优先做中档题', detail: '中档题最适合验证你是否真的吸收了提示。', priority: 'medium' },
        { title: '练后复盘 1 条方法', detail: '每轮至少总结一句“下次遇到这种题先看哪里”。', priority: 'medium' },
      ],
      why: ['画像显示你对完整解析依赖偏高，继续直接给答案会削弱自主作答能力。'],
    };
  }

  if (input.profile.difficultyReadinessScore >= 6 && input.accuracy >= 0.8) {
    return {
      focusMode: 'difficulty_upgrade',
      summary: '基础已经比较稳，可以进入提难度阶段，开始做更接近中考中档阅读和综合题。',
      focusKnowledgePoints,
      nextActions: [
        { title: '下一轮提高到中档或进阶题', detail: '优先练阅读理解、完形或信息匹配，不再只做基础题。', priority: 'high' },
        { title: '保留 1 题基础题热身', detail: '先用 1 题快速进入状态，再做正式的中档题。', priority: 'medium' },
        { title: '留意是否开始掉正确率', detail: '如果连续两轮明显失误，再回退到中档稳定一轮。', priority: 'medium' },
      ],
      why: ['难度承受分和整体正确率都已经达到提难度条件。'],
    };
  }

  return {
    focusMode: 'weak_point_drill',
    summary: '下一轮建议继续做弱点定向练，边做边收紧错因，不要平均用力。',
    focusKnowledgePoints,
    nextActions: [
      {
        title: '锁定前 2 个薄弱点',
        detail: focusKnowledgePoints.length
          ? `优先练 ${focusKnowledgePoints.slice(0, 2).join('、')} 相关题型。`
          : '优先练最近做错最多的语法和阅读题型。',
        priority: 'high',
      },
      { title: '每轮控制在 4 到 6 题', detail: '题量不要过大，确保每题都有反馈和复盘。', priority: 'medium' },
      {
        title: '补充题库覆盖',
        detail:
          input.questionBankCount && input.questionBankCount < 10
            ? '当前本地题库还偏少，建议继续导入阅读或完形原题，增强训练变化度。'
            : '可以继续导入同类题，增强同知识点下的题型变化。',
        priority: 'low',
      },
    ],
    why: ['当前更适合围绕薄弱点做定向训练，而不是平均分配练习时间。'],
  };
}
