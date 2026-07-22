import {
  AgentPlan,
  AgentPlanAction,
  AgentThreeDayPlanDay,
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
  currentDate?: Date;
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

function formatDateLabel(baseDate: Date, dayOffset: number): string {
  const date = new Date(baseDate);
  date.setDate(baseDate.getDate() + dayOffset);
  const prefix = dayOffset === 0 ? '今天' : dayOffset === 1 ? '明天' : '后天';
  return `${prefix}（${date.getMonth() + 1}月${date.getDate()}日）`;
}

function formatDayKey(baseDate: Date, dayOffset: number): string {
  const date = new Date(baseDate);
  date.setDate(baseDate.getDate() + dayOffset);
  return date.toISOString().slice(0, 10);
}

function action(actionId: string, title: string, detail: string, priority: 'high' | 'medium' | 'low'): AgentPlanAction {
  return { actionId, title, detail, priority };
}

function buildThreeDayPlan(input: AgentPlanInput, plan: Omit<AgentPlan, 'threeDayPlan'>): AgentThreeDayPlanDay[] {
  const baseDate = input.currentDate ?? new Date();
  const focusText = plan.focusKnowledgePoints.slice(0, 2).join('、') || '最近错误最多的语法与阅读点';
  const minutes = input.dailyStudyMinutes ?? 30;
  const shortMinutes = Math.min(minutes, 25);
  const midMinutes = Math.min(Math.max(minutes, 30), 40);
  const longMinutes = Math.min(Math.max(minutes + 5, 35), 50);

  if (plan.focusMode === 'foundation_repair') {
    return [
      {
        dayKey: formatDayKey(baseDate, 0),
        dateLabel: formatDateLabel(baseDate, 0),
        theme: '先稳基础',
        goal: '先把最薄弱的基础规则重新做熟，不急着拉高难度。',
        tasks: [
          action('day1-foundation-basic', '基础题热身 4 到 5 题', `围绕 ${focusText} 先做基础题，把正确率稳住。`, 'high'),
          action('day1-foundation-hint', '每题先看提示再作答', '优先训练“看提示后自己做出来”，不要直接跳完整解析。', 'high'),
          action('day1-foundation-time', `控制练习时长在 ${shortMinutes} 分钟内`, '今天只求做完整闭环，不求做太多。', 'medium'),
        ],
      },
      {
        dayKey: formatDayKey(baseDate, 1),
        dateLabel: formatDateLabel(baseDate, 1),
        theme: '巩固迁移',
        goal: '把昨天练过的规则迁移到同类新题里，确认不是只会原题。',
        tasks: [
          action('day2-foundation-same-kp', '同知识点再练 5 题', `继续围绕 ${focusText}，但题目要换新。`, 'high'),
          action('day2-foundation-wrongbook', '错题本复盘 2 条规则', '把重复错误总结成自己的提醒语。', 'medium'),
          action('day2-foundation-full-session', `安排 ${midMinutes} 分钟完整练习`, '做完后看正确率是否明显回升。', 'medium'),
        ],
      },
      {
        dayKey: formatDayKey(baseDate, 2),
        dateLabel: formatDateLabel(baseDate, 2),
        theme: '小测验',
        goal: '用一轮小测验验证基础有没有真正补上。',
        tasks: [
          action('day3-foundation-mix', '做 1 轮混合基础题', '把单项、阅读小题或完形基础题混着做。', 'high'),
          action('day3-foundation-single-hint', '只在卡住时拿一次提示', '尽量减少对完整解析的依赖。', 'medium'),
          action('day3-foundation-review', `复盘 ${longMinutes} 分钟内的练习结果`, '看是否可以从下一轮开始回到中档题。', 'medium'),
        ],
      },
    ];
  }

  if (plan.focusMode === 'stabilize_accuracy') {
    return [
      {
        dayKey: formatDayKey(baseDate, 0),
        dateLabel: formatDateLabel(baseDate, 0),
        theme: '减少依赖',
        goal: '优先减少对完整解析的依赖，让自己先独立走出关键一步。',
        tasks: [
          action('day1-stable-medium', '中档题 4 题', '每题只允许拿一次提示，然后独立完成。', 'high'),
          action('day1-stable-diagnose', '答完立刻判断卡点', '区分是词汇没懂、题干没读清，还是方法没想到。', 'high'),
          action('day1-stable-time', `练习控制在 ${midMinutes} 分钟`, '更关注“自己做出来”的比例。', 'medium'),
        ],
      },
      {
        dayKey: formatDayKey(baseDate, 1),
        dateLabel: formatDateLabel(baseDate, 1),
        theme: '提示吸收',
        goal: '检验提示是不是被真正吸收，而不是只在当时听懂。',
        tasks: [
          action('day2-stable-transfer', '做 1 轮同类题迁移', `继续练 ${focusText}，但换一批新题。`, 'high'),
          action('day2-stable-first-step', '每题写一句先看哪里', '把自己的解题起手式说清楚。', 'medium'),
          action('day2-stable-review-full', '做完再看完整解析', '只有独立完成后，才允许对照完整讲解。', 'medium'),
        ],
      },
      {
        dayKey: formatDayKey(baseDate, 2),
        dateLabel: formatDateLabel(baseDate, 2),
        theme: '稳定正确率',
        goal: '在不增加依赖的前提下，把正确率稳定在更高水平。',
        tasks: [
          action('day3-stable-mix', '混合题 5 到 6 题', '基础题和中档题混着做，观察波动。', 'high'),
          action('day3-stable-hint-rate', '统计提示后做对的比例', '这是判断是否真正进步的关键指标。', 'medium'),
          action('day3-stable-review', `预留 ${shortMinutes} 分钟复盘`, '保留一条最值得下轮继续保持的方法。', 'low'),
        ],
      },
    ];
  }

  if (plan.focusMode === 'difficulty_upgrade') {
    return [
      {
        dayKey: formatDayKey(baseDate, 0),
        dateLabel: formatDateLabel(baseDate, 0),
        theme: '平稳提难度',
        goal: '从稳态过渡到更有挑战的中档或进阶题，但不追求一口气冲太快。',
        tasks: [
          action('day1-upgrade-warmup', '1 题基础热身 + 4 题中档题', '先热身，再进入阅读、完形或综合题。', 'high'),
          action('day1-upgrade-drop-point', '记录哪类中档题最容易掉分', '找出提难度时最先暴露的薄弱点。', 'medium'),
          action('day1-upgrade-time', `总时长控制在 ${midMinutes} 到 ${longMinutes} 分钟`, '保证有足够时间做完并复盘。', 'medium'),
        ],
      },
      {
        dayKey: formatDayKey(baseDate, 1),
        dateLabel: formatDateLabel(baseDate, 1),
        theme: '拉开层次',
        goal: '尝试更完整的一轮综合练习，看看高一档难度是否能扛住。',
        tasks: [
          action('day2-upgrade-medium', '中档题 5 到 6 题', `优先练 ${focusText} 对应的阅读或综合题。`, 'high'),
          action('day2-upgrade-advanced', '允许 1 题挑战进阶题', '只放 1 题进阶题，重点看是否还能保持方法稳定。', 'medium'),
          action('day2-upgrade-reason', '掉分立刻记录原因', '区分是速度问题、词汇问题还是思路问题。', 'medium'),
        ],
      },
      {
        dayKey: formatDayKey(baseDate, 2),
        dateLabel: formatDateLabel(baseDate, 2),
        theme: '验证升级是否站稳',
        goal: '判断这次提难度是不是站稳了，而不是偶然发挥。',
        tasks: [
          action('day3-upgrade-test', '完成一轮中档小测', '尽量模拟正式练习，不中途打断。', 'high'),
          action('day3-upgrade-compare', '对照三天正确率变化', '如果明显下滑，下一轮先回退到中档稳定。', 'medium'),
          action('day3-upgrade-confidence', '保留 1 个强项自信点', '让自己知道哪些部分已经可以放心提难度。', 'low'),
        ],
      },
    ];
  }

  return [
    {
      dayKey: formatDayKey(baseDate, 0),
      dateLabel: formatDateLabel(baseDate, 0),
      theme: '锁定弱点',
      goal: '先把最该练的两个弱点锁定住，不平均分配时间。',
      tasks: [
        action('day1-weak-focus', '围绕前 2 个弱点练 4 到 6 题', `优先处理 ${focusText}。`, 'high'),
        action('day1-weak-cause', '每题做完就看错因', '立刻确认是知识点问题还是审题问题。', 'high'),
        action('day1-weak-time', `总时长控制在 ${shortMinutes} 到 ${midMinutes} 分钟`, '题量够用就停，不做疲劳战。', 'medium'),
      ],
    },
    {
      dayKey: formatDayKey(baseDate, 1),
      dateLabel: formatDateLabel(baseDate, 1),
      theme: '同类迁移',
      goal: '用同类新题检验昨天是不是只会原题，而不是真的掌握。',
      tasks: [
        action('day2-weak-transfer', '换一批同知识点题', '保持知识点不变，但换题型或语境。', 'high'),
        action('day2-weak-wrongbook', '错题本回顾 1 次', '找出昨天重复错的地方，避免再掉进同一个坑。', 'medium'),
        action('day2-weak-hint', '保留 1 条最有用的提示', '形成自己的“起手动作”。', 'medium'),
      ],
    },
    {
      dayKey: formatDayKey(baseDate, 2),
      dateLabel: formatDateLabel(baseDate, 2),
      theme: '整合收束',
      goal: '把这三天的变化收束成一轮更稳定的训练节奏。',
      tasks: [
        action('day3-weak-mix', '混合题小测 1 轮', '把弱点题和相对稳的题混起来做。', 'high'),
        action('day3-weak-change', '看正确率和依赖感是否变化', '判断下一轮该继续专练，还是可以提难度。', 'medium'),
        action('day3-weak-review', `用 ${shortMinutes} 分钟写一段复盘`, '至少写下“我现在最该继续练什么”。', 'low'),
      ],
    },
  ];
}

export function buildAgentPlan(input: AgentPlanInput): AgentPlan {
  const weak = topWeakPoints(input.weakPoints);
  const focusKnowledgePoints = weak.map((item) => item.knowledgePoint).filter(Boolean);
  const minutes = input.dailyStudyMinutes ?? 30;
  const topWeak = weak[0];

  if (input.totalAttempts < 3) {
    const plan: Omit<AgentPlan, 'threeDayPlan'> = {
      focusMode: 'foundation_repair',
      summary: '当前作答数据还不够，先完成一轮基础练习，让系统看清真实薄弱点。',
      focusKnowledgePoints,
      nextActions: [
        action('next-foundation-basic', '先做 5 题基础题', '优先从单项选择、短语辨析或基础语法题开始。', 'high'),
        action('next-foundation-submit', '做完立刻提交', '每题都提交结果，让系统记录正确率、错因和难度承受情况。', 'high'),
        action('next-foundation-time', '控制在可坚持时长内', `今天先练 ${Math.min(minutes, 25)} 分钟，先完成一个闭环。`, 'medium'),
      ],
      why: ['当前样本太少，Agent 还不能稳定判断你的强弱分布。'],
    };
    return { ...plan, threeDayPlan: buildThreeDayPlan(input, plan) };
  }

  if (topWeak && topWeak.wrongCount >= 3 && input.accuracy < 0.6) {
    const plan: Omit<AgentPlan, 'threeDayPlan'> = {
      focusMode: 'foundation_repair',
      summary: `先补基础。当前最需要处理的是「${topWeak.knowledgePoint}」这一类题。`,
      focusKnowledgePoints,
      nextActions: [
        action('next-repair-weak-basic', '围绕最弱点刷 3 题基础题', `聚焦 ${topWeak.knowledgePoint}，先把核心规则做熟。`, 'high'),
        action('next-repair-hint', '每题先看提示再独立作答', '减少直接看完整解析，优先训练提示吸收能力。', 'high'),
        action('next-repair-wrongbook', '做完回看错题本', '把同类错误归成一句话规则，方便下一轮快速复习。', 'medium'),
      ],
      why: [
        `当前整体正确率约 ${Math.round(input.accuracy * 100)}%，先稳住基础更有效。`,
        `「${topWeak.knowledgePoint}」的错误次数明显更高，需要优先修补。`,
      ],
    };
    return { ...plan, threeDayPlan: buildThreeDayPlan(input, plan) };
  }

  if (input.profile.fullSolutionDependencyScore >= 4) {
    const plan: Omit<AgentPlan, 'threeDayPlan'> = {
      focusMode: 'stabilize_accuracy',
      summary: '你现在更需要减少对完整解析的依赖，训练“看提示后自己做出来”的能力。',
      focusKnowledgePoints,
      nextActions: [
        action('next-stable-single-hint', '每题只拿一次提示', '先用提示推一步，再独立完成，不要直接跳完整解析。', 'high'),
        action('next-stable-medium', '优先做中档题', '中档题最适合验证你是否真的吸收了提示。', 'medium'),
        action('next-stable-method', '练后复盘 1 条方法', '每轮至少总结一句“下次遇到这种题先看哪里”。', 'medium'),
      ],
      why: ['画像显示你对完整解析依赖偏高，继续直接给答案会削弱自主作答能力。'],
    };
    return { ...plan, threeDayPlan: buildThreeDayPlan(input, plan) };
  }

  if (input.profile.difficultyReadinessScore >= 6 && input.accuracy >= 0.8) {
    const plan: Omit<AgentPlan, 'threeDayPlan'> = {
      focusMode: 'difficulty_upgrade',
      summary: '基础已经比较稳，可以进入提难度阶段，开始做更接近中考中档阅读和综合题。',
      focusKnowledgePoints,
      nextActions: [
        action('next-upgrade-raise', '下一轮提高到中档或进阶题', '优先练阅读理解、完形或信息匹配，不再只做基础题。', 'high'),
        action('next-upgrade-warmup', '保留 1 题基础题热身', '先用 1 题快速进入状态，再做正式的中档题。', 'medium'),
        action('next-upgrade-watch-rate', '留意是否开始掉正确率', '如果连续两轮明显失误，再回退到中档稳定一轮。', 'medium'),
      ],
      why: ['难度承受分和整体正确率都已经达到提难度条件。'],
    };
    return { ...plan, threeDayPlan: buildThreeDayPlan(input, plan) };
  }

  const plan: Omit<AgentPlan, 'threeDayPlan'> = {
    focusMode: 'weak_point_drill',
    summary: '下一轮建议继续做弱点定向练，边做边收紧错因，不要平均用力。',
    focusKnowledgePoints,
    nextActions: [
      {
        actionId: 'next-weak-focus',
        title: '锁定前 2 个薄弱点',
        detail: focusKnowledgePoints.length
          ? `优先练 ${focusKnowledgePoints.slice(0, 2).join('、')} 相关题型。`
          : '优先练最近做错最多的语法和阅读题型。',
        priority: 'high',
      },
      { actionId: 'next-weak-count', title: '每轮控制在 4 到 6 题', detail: '题量不要过大，确保每题都有反馈和复盘。', priority: 'medium' },
      {
        actionId: 'next-weak-bank',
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
  return { ...plan, threeDayPlan: buildThreeDayPlan(input, plan) };
}
