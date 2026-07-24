import { PracticeQuestionOption, OptionLabel, PracticeVariantType, PracticeAnswerMode } from './dataStore.js';
import type { AnalysisResult } from './analysisService.js';
import { DifficultyLevel } from './strategy-engine/types.js';

export interface PracticeSeed {
  prompt: string;
  options: PracticeQuestionOption[];
  correctOption: OptionLabel | '';
  difficulty: DifficultyLevel;
  variantType: PracticeVariantType;
  answerReference: string;
  explanation: string;
  clozeGroupId?: string;
  clozePassage?: string;
  blankIndex?: number;
  answerMode?: PracticeAnswerMode;
  correctAnswer?: string;
  acceptableAnswers?: string[];
  referenceAnswer?: string;
  hintWord?: string;
}

export interface PracticeSelectionOptions {
  preferredStart?: DifficultyLevel;
  seenPrompts?: string[];
  targetCount?: number;
  prioritizeBasics?: boolean;
}

function buildWeaknessAnalysis(text: string): AnalysisResult | null {
  if (
    text.includes('时态') ||
    text.includes('一般过去时') ||
    text.includes('一般现在时') ||
    text.includes('过去时') ||
    text.includes('past tense')
  ) {
    return {
      questionType: '时态专项训练',
      knowledgePoints: ['一般过去时', '时间状语识别'],
      difficulty: 'basic',
      likelyStuckPoints: ['先看到动词就猜答案，没有先找时间提示词', '分不清动词原形、三单和过去式'],
      explanationContent: {
        guidedQuestions: ['你会不会先圈出 yesterday / last / ago 这类时间词？', '这道题更像在考“时间判断”还是“动词变形”？'],
        hints: ['时态题先找时间标志词，再决定动词形式。'],
        fullSolutionSteps: ['先找时间词', '判断动作发生在过去/现在/将来', '再选对应的动词形式', '最后把句子代回去通读'],
        finalAnswer: '如果你是“时态总错”，先不要急着刷很多题。先把“时间词 -> 时态 -> 动词形式”这条判断链练顺，再做题会稳很多。',
        keyTrap: '很多学生不是不会语法，而是做题时没有先判断时间线，直接靠语感选。',
        mnemonic: '先圈时间词，再看动词形。',
      },
    };
  }

  if (text.includes('完形') || text.includes('cloze')) {
    return {
      questionType: '完形填空题',
      knowledgePoints: ['完形填空', '上下文逻辑', '词义辨析'],
      difficulty: 'medium',
      likelyStuckPoints: ['只盯空格本身，不看前后句逻辑', '词义差不多的选项分不清，要么靠感觉，要么逐个乱试'],
      explanationContent: {
        guidedQuestions: ['你做完形时，会先通读文章大意，还是一上来就逐空选？', '你更常错在词义辨析、固定搭配，还是上下文逻辑？'],
        hints: ['完形先看整段意思，再回到每个空判断“这句话想表达什么”。'],
        fullSolutionSteps: ['先快速读全文，知道大意', '逐空判断这空缺的是哪类词', '看前后句逻辑、代词指代、固定搭配', '最后把答案带回全文顺读一遍'],
        finalAnswer: '完形填空不是单词题堆起来，而是“词汇 + 语法 + 语篇逻辑”的综合题。你现在更需要练的是上下文判断顺序，而不是只背选项。',
        keyTrap: '最常见的问题是没有先建立文章主线，做题时每一空都像“第一次见”。',
        mnemonic: '先通读，后逐空；先语境，后选项。',
      },
    };
  }

  if (text.includes('阅读') || text.includes('阅读理解') || text.includes('read')) {
    return {
      questionType: '阅读理解题',
      knowledgePoints: ['阅读细节定位', '主旨判断'],
      difficulty: 'medium',
      likelyStuckPoints: ['题干关键词不会回文定位', '主旨题容易只看开头，不看全文中心'],
      explanationContent: {
        guidedQuestions: ['你是找不到原文定位句，还是能定位但总被干扰项骗？', '主旨题时，你会不会先总结每段都在说什么？'],
        hints: ['阅读题先划题干关键词，再回原文找对应句。'],
        fullSolutionSteps: ['先读题干', '划关键词', '回原文定位', '逐项比对，排除偷换概念的选项'],
        finalAnswer: '如果你觉得阅读总错，先别急着刷整套卷。先把“题干关键词定位”和“主旨句判断”两个动作练熟，阅读会明显稳下来。',
        keyTrap: '很多错题不是单词不会，而是没有按“题干 -> 定位 -> 比对”的顺序做。',
        mnemonic: '先题后文，定位再选。',
      },
    };
  }

  return null;
}

function shuffleArray<T>(items: T[]): T[] {
  const copied = [...items];
  for (let index = copied.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copied[index], copied[swapIndex]] = [copied[swapIndex], copied[index]];
  }
  return copied;
}

function buildDifficultyOrder(preferredStart: DifficultyLevel, prioritizeBasics: boolean): DifficultyLevel[] {
  if (prioritizeBasics || preferredStart === 'basic') {
    return ['basic', 'medium', 'advanced'];
  }

  if (preferredStart === 'medium') {
    return ['medium', 'basic', 'advanced'];
  }

  return ['advanced', 'medium', 'basic'];
}

function buildTrainingPlan(options: PracticeSelectionOptions): DifficultyLevel[] {
  const preferredStart = options.preferredStart ?? 'basic';
  const prioritizeBasics = Boolean(options.prioritizeBasics);
  const targetCount = options.targetCount ?? 3;

  if (targetCount <= 1) {
    return [prioritizeBasics ? 'basic' : preferredStart] as DifficultyLevel[];
  }

  if (prioritizeBasics) {
    return ['basic', 'basic', 'medium'].slice(0, targetCount) as DifficultyLevel[];
  }

  if (preferredStart === 'medium') {
    return ['basic', 'medium', 'medium'].slice(0, targetCount) as DifficultyLevel[];
  }

  if (preferredStart === 'advanced') {
    return ['medium', 'advanced', 'advanced'].slice(0, targetCount) as DifficultyLevel[];
  }

  return ['basic', 'medium', 'advanced'].slice(0, targetCount) as DifficultyLevel[];
}

function selectFromPool(pool: PracticeSeed[], options: PracticeSelectionOptions = {}): PracticeSeed[] {
  const targetCount = options.targetCount ?? 3;
  const seenPrompts = new Set(options.seenPrompts ?? []);
  const unseenPool = pool.filter((item) => !seenPrompts.has(item.prompt));
  const fallbackPool = unseenPool.length >= targetCount ? unseenPool : pool;
  const difficultyOrder = buildDifficultyOrder(options.preferredStart ?? 'basic', Boolean(options.prioritizeBasics));
  const trainingPlan = buildTrainingPlan(options);

  const picked: PracticeSeed[] = [];
  const usedPrompts = new Set<string>();

  for (const plannedDifficulty of trainingPlan) {
    const matches = shuffleArray(
      fallbackPool.filter((item) => item.difficulty === plannedDifficulty && !usedPrompts.has(item.prompt)),
    );

    for (const item of matches) {
      picked.push(item);
      usedPrompts.add(item.prompt);
      break;
    }
  }

  if (picked.length < targetCount) {
    for (const difficulty of difficultyOrder) {
      const remaining = shuffleArray(
        fallbackPool.filter((item) => item.difficulty === difficulty && !usedPrompts.has(item.prompt)),
      );
      for (const item of remaining) {
        if (picked.length >= targetCount) {
          break;
        }
        picked.push(item);
        usedPrompts.add(item.prompt);
      }
    }
  }

  return picked;
}

export function analyzeQuestion(questionText: string, studentComment?: string): AnalysisResult {
  const text = `${questionText} ${studentComment ?? ''}`.toLowerCase();
  const weaknessResult = buildWeaknessAnalysis(text);
  if (weaknessResult) {
    return weaknessResult;
  }

  if (text.includes('yesterday') || text.includes('last ') || text.includes('ago') || text.includes('went')) {
    return {
      questionType: '时态选择题',
      knowledgePoints: ['一般过去时', '时间状语识别'],
      difficulty: 'basic',
      likelyStuckPoints: ['没有先找时间提示词', '动词过去式不熟'],
      explanationContent: {
        guidedQuestions: [
          '先看句子里有没有表示时间的词，比如 yesterday、last week、two days ago。',
          '动作已经发生了吗？如果已经发生，通常该考虑什么时态？',
        ],
        hints: ['先找时间提示词，再判断动作发生的时间。'],
        fullSolutionSteps: ['圈出时间提示词', '判断动作发生在过去/现在/将来', '选择对应时态', '检查动词形式是否正确'],
        finalAnswer: '如果句子出现 yesterday、last night、two days ago 这类词，通常优先考虑一般过去时。',
        keyTrap: '忽略了句子里的时间状语，凭语感误选了现在时或现在完成时。',
        mnemonic: '先圈时间词：yesterday / ago / last 一出现，动词立刻退到过去式。',
      },
    };
  }

  if (text.includes('mean') || text.includes('vocabulary') || text.includes('word') || text.includes('news')) {
    return {
      questionType: '词义辨析题',
      knowledgePoints: ['词义辨析', '语境判断'],
      difficulty: 'medium',
      likelyStuckPoints: ['只记单词中文意思', '不会根据上下文选词'],
      explanationContent: {
        guidedQuestions: ['先别急着选词，句子表达的是动作、感受还是结果？', '四个选项里，哪个最符合整个句子的语境？'],
        hints: ['先看上下文，再排除语义不合的词。'],
        fullSolutionSteps: ['先看空格所在句的意思', '判断这里需要哪一类词', '对比选项细微差别', '代回句子检查是否通顺'],
        finalAnswer: '词汇题不只靠背中文，更要看具体语境。',
        keyTrap: '只盯中文释义，没看空格在句子里到底充当什么成分、和谁搭配。',
        mnemonic: '先定词性再看搭配：名词看主宾、动词看主谓宾、形容词看修饰谁。',
      },
    };
  }

  if (text.includes('read') || text.includes('passage') || text.includes('liaoning') || text.includes('beach')) {
    return {
      questionType: '阅读理解题',
      knowledgePoints: ['阅读细节定位', '主旨判断'],
      difficulty: 'medium',
      likelyStuckPoints: ['不会定位关键词', '主旨题容易只看开头'],
      explanationContent: {
        guidedQuestions: ['先看题干里的关键词，再回文章中定位相关句子。', '主旨题不要只看第一段，要看全文围绕什么展开。'],
        hints: ['细节题先定位，主旨题看全文中心。'],
        fullSolutionSteps: ['先读题干', '划关键词', '回原文定位', '排除无关或偷换概念的选项'],
        finalAnswer: '阅读题先找定位，再判断信息是否与原文一致。',
        keyTrap: '凭自己印象选，没有回原文定位，被"看起来对"的干扰项骗到。',
        mnemonic: '题干划关键词→原文找原句→选项逐词比对，偷换概念的立刻排除。',
      },
    };
  }

  return {
    questionType: '基础语法题',
    knowledgePoints: ['基础语法', '句子结构识别'],
    difficulty: 'basic',
    likelyStuckPoints: ['不会先看句子结构', '看到选项就直接猜'],
    explanationContent: {
      guidedQuestions: ['先判断空格缺的是动词、名词还是形容词。', '这句话主语是谁？谓语动词应该用什么形式？'],
      hints: ['先看句子成分，再决定词性和形式。'],
      fullSolutionSteps: ['先判断空格成分', '再确定词性', '最后检查时态、单复数或固定搭配'],
      finalAnswer: '英语题先看句子结构，再看选项，通常会更稳。',
      keyTrap: '一上来就翻译，没先判断空格缺什么成分，导致词性选错。',
      mnemonic: '先骨架后血肉：主谓宾先理清，再决定空格填名词、动词还是形容词。',
    },
  };
}

function buildPastTensePool(): PracticeSeed[] {
  return [
    {
      prompt: 'Lucy ____ to school yesterday.',
      options: [
        { label: 'A', text: 'go' },
        { label: 'B', text: 'goes' },
        { label: 'C', text: 'went' },
        { label: 'D', text: 'going' },
      ],
      correctOption: 'C',
      difficulty: 'basic',
      variantType: 'basic',
      answerReference: 'C. went',
      explanation: 'yesterday 是过去时间提示词，所以动词要用过去式 went。',
    },
    {
      prompt: 'My father ____ TV last night.',
      options: [
        { label: 'A', text: 'watches' },
        { label: 'B', text: 'watched' },
        { label: 'C', text: 'is watching' },
        { label: 'D', text: 'watch' },
      ],
      correctOption: 'B',
      difficulty: 'basic',
      variantType: 'similar',
      answerReference: 'B. watched',
      explanation: 'last night 表示过去，动词要用一般过去时 watched。',
    },
    {
      prompt: 'They ____ the museum two days ago.',
      options: [
        { label: 'A', text: 'visit' },
        { label: 'B', text: 'visited' },
        { label: 'C', text: 'are visiting' },
        { label: 'D', text: 'visits' },
      ],
      correctOption: 'B',
      difficulty: 'medium',
      variantType: 'advanced',
      answerReference: 'B. visited',
      explanation: 'two days ago 明确表示过去时间，所以选 visited。',
    },
    {
      prompt: 'We ____ our grandparents last Sunday.',
      options: [
        { label: 'A', text: 'visit' },
        { label: 'B', text: 'visited' },
        { label: 'C', text: 'visiting' },
        { label: 'D', text: 'visits' },
      ],
      correctOption: 'B',
      difficulty: 'basic',
      variantType: 'basic',
      answerReference: 'B. visited',
      explanation: 'last Sunday 表示过去时间，所以动词用过去式 visited。',
    },
    {
      prompt: 'She ____ her homework an hour ago.',
      options: [
        { label: 'A', text: 'finishes' },
        { label: 'B', text: 'finish' },
        { label: 'C', text: 'finished' },
        { label: 'D', text: 'finishing' },
      ],
      correctOption: 'C',
      difficulty: 'medium',
      variantType: 'similar',
      answerReference: 'C. finished',
      explanation: 'an hour ago 是过去时间提示词，所以选 finished。',
    },
    {
      prompt: 'Last month, my brother ____ a model plane by himself.',
      options: [
        { label: 'A', text: 'makes' },
        { label: 'B', text: 'made' },
        { label: 'C', text: 'is making' },
        { label: 'D', text: 'make' },
      ],
      correctOption: 'B',
      difficulty: 'medium',
      variantType: 'advanced',
      answerReference: 'B. made',
      explanation: 'Last month 提示一般过去时，动词用 made。',
    },
  ];
}

function buildClozePool(): PracticeSeed[] {
  const groupId = 'mock-cloze-logic';
  const passage =
    'Tom used to dislike English, especially cloze tests. One day his teacher told him not to look at only one sentence. She asked him to read the whole passage first, because the answers often depend on the __1__ around the blank. Tom tried this way and found that some words could be chosen only after he understood the main __2__ of the passage. After a few weeks, he became more careful and his scores began to __3__.';
  return [
    {
      prompt: '完形填空第 1 空',
      options: [
        { label: 'A', text: 'pictures' },
        { label: 'B', text: 'sentences' },
        { label: 'C', text: 'desks' },
        { label: 'D', text: 'games' },
      ],
      correctOption: 'B',
      difficulty: 'basic',
      variantType: 'cloze',
      answerReference: 'B. sentences',
      explanation: '前文说不要只看一句，而要看空格前后的内容，所以这里是 surrounding sentences。',
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex: 1,
    },
    {
      prompt: '完形填空第 2 空',
      options: [
        { label: 'A', text: 'idea' },
        { label: 'B', text: 'price' },
        { label: 'C', text: 'color' },
        { label: 'D', text: 'shape' },
      ],
      correctOption: 'A',
      difficulty: 'medium',
      variantType: 'cloze',
      answerReference: 'A. idea',
      explanation: 'main idea 是固定搭配，表示“主旨大意”。',
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex: 2,
    },
    {
      prompt: '完形填空第 3 空',
      options: [
        { label: 'A', text: 'hide' },
        { label: 'B', text: 'fall' },
        { label: 'C', text: 'improve' },
        { label: 'D', text: 'stop' },
      ],
      correctOption: 'C',
      difficulty: 'medium',
      variantType: 'cloze',
      answerReference: 'C. improve',
      explanation: '前文说他变得更认真，所以分数开始提高，用 improve 最符合语境。',
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex: 3,
    },
  ];
}

function buildVocabularyPool(): PracticeSeed[] {
  return [
    {
      prompt: 'The room is very ____ , so we need to clean it.',
      options: [
        { label: 'A', text: 'dirty' },
        { label: 'B', text: 'easy' },
        { label: 'C', text: 'kind' },
        { label: 'D', text: 'busy' },
      ],
      correctOption: 'A',
      difficulty: 'basic',
      variantType: 'basic',
      answerReference: 'A. dirty',
      explanation: '后半句说“需要打扫”，说明房间很脏。',
    },
    {
      prompt: 'I was very ____ when I heard the good news.',
      options: [
        { label: 'A', text: 'angry' },
        { label: 'B', text: 'happy' },
        { label: 'C', text: 'tired' },
        { label: 'D', text: 'early' },
      ],
      correctOption: 'B',
      difficulty: 'basic',
      variantType: 'similar',
      answerReference: 'B. happy',
      explanation: 'good news 通常对应积极情绪，所以选 happy。',
    },
    {
      prompt: 'Please speak ____ . The baby is sleeping.',
      options: [
        { label: 'A', text: 'loudly' },
        { label: 'B', text: 'quietly' },
        { label: 'C', text: 'quickly' },
        { label: 'D', text: 'happily' },
      ],
      correctOption: 'B',
      difficulty: 'medium',
      variantType: 'advanced',
      answerReference: 'B. quietly',
      explanation: '宝宝在睡觉，所以应小声说话，选 quietly。',
    },
    {
      prompt: 'The soup is too ____ . Please add some water.',
      options: [
        { label: 'A', text: 'salty' },
        { label: 'B', text: 'cute' },
        { label: 'C', text: 'brave' },
        { label: 'D', text: 'cheap' },
      ],
      correctOption: 'A',
      difficulty: 'basic',
      variantType: 'basic',
      answerReference: 'A. salty',
      explanation: '加水通常是因为汤太咸了，所以选 salty。',
    },
    {
      prompt: 'My sister felt very ____ before the English speech contest.',
      options: [
        { label: 'A', text: 'nervous' },
        { label: 'B', text: 'empty' },
        { label: 'C', text: 'lazy' },
        { label: 'D', text: 'round' },
      ],
      correctOption: 'A',
      difficulty: 'medium',
      variantType: 'similar',
      answerReference: 'A. nervous',
      explanation: '比赛前通常会紧张，所以选 nervous。',
    },
    {
      prompt: 'The road was very ____ after the rain, so we walked slowly.',
      options: [
        { label: 'A', text: 'dry' },
        { label: 'B', text: 'slippery' },
        { label: 'C', text: 'friendly' },
        { label: 'D', text: 'quietly' },
      ],
      correctOption: 'B',
      difficulty: 'medium',
      variantType: 'advanced',
      answerReference: 'B. slippery',
      explanation: '下雨后路面很滑，所以选 slippery。',
    },
  ];
}

function buildGrammarPool(): PracticeSeed[] {
  return [
    {
      prompt: 'She ____ a student.',
      options: [
        { label: 'A', text: 'am' },
        { label: 'B', text: 'is' },
        { label: 'C', text: 'are' },
        { label: 'D', text: 'be' },
      ],
      correctOption: 'B',
      difficulty: 'basic',
      variantType: 'basic',
      answerReference: 'B. is',
      explanation: '主语是 she，be 动词用 is。',
    },
    {
      prompt: 'They ____ playing football now.',
      options: [
        { label: 'A', text: 'is' },
        { label: 'B', text: 'am' },
        { label: 'C', text: 'are' },
        { label: 'D', text: 'be' },
      ],
      correctOption: 'C',
      difficulty: 'basic',
      variantType: 'similar',
      answerReference: 'C. are',
      explanation: '主语是 they，且 now 提示现在进行时，be 动词用 are。',
    },
    {
      prompt: 'Tom and Jack ____ good friends.',
      options: [
        { label: 'A', text: 'is' },
        { label: 'B', text: 'am' },
        { label: 'C', text: 'are' },
        { label: 'D', text: 'was' },
      ],
      correctOption: 'C',
      difficulty: 'medium',
      variantType: 'advanced',
      answerReference: 'C. are',
      explanation: 'Tom and Jack 是复数主语，所以用 are。',
    },
    {
      prompt: 'My mother ____ a teacher.',
      options: [
        { label: 'A', text: 'am' },
        { label: 'B', text: 'is' },
        { label: 'C', text: 'are' },
        { label: 'D', text: 'be' },
      ],
      correctOption: 'B',
      difficulty: 'basic',
      variantType: 'basic',
      answerReference: 'B. is',
      explanation: '主语是 my mother，be 动词用 is。',
    },
    {
      prompt: 'The books on the desk ____ mine.',
      options: [
        { label: 'A', text: 'is' },
        { label: 'B', text: 'am' },
        { label: 'C', text: 'are' },
        { label: 'D', text: 'was' },
      ],
      correctOption: 'C',
      difficulty: 'medium',
      variantType: 'similar',
      answerReference: 'C. are',
      explanation: '主语是 books，复数，所以用 are。',
    },
    {
      prompt: 'There ____ a pen and two rulers in the box.',
      options: [
        { label: 'A', text: 'is' },
        { label: 'B', text: 'are' },
        { label: 'C', text: 'am' },
        { label: 'D', text: 'be' },
      ],
      correctOption: 'A',
      difficulty: 'medium',
      variantType: 'advanced',
      answerReference: 'A. is',
      explanation: 'there be 句型遵循就近原则，a pen 是单数，所以用 is。',
    },
  ];
}

export function generatePracticeSet(
  knowledgePoints: string[],
  options: PracticeSelectionOptions = {},
): PracticeSeed[] {
  if (knowledgePoints.includes('完形填空')) {
    return selectFromPool(buildClozePool(), options);
  }

  if (knowledgePoints.includes('一般过去时')) {
    return selectFromPool(buildPastTensePool(), options);
  }

  if (knowledgePoints.includes('一般过去时')) {
    return selectFromPool(buildPastTensePool(), options);
  }

  if (knowledgePoints.includes('词义辨析')) {
    return selectFromPool(buildVocabularyPool(), options);
  }

  return selectFromPool(buildGrammarPool(), options);
}
