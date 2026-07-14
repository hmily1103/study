import { DifficultyLevel } from './strategy-engine/types.js';

interface MockAnalysisResult {
  questionType: string;
  knowledgePoints: string[];
  difficulty: DifficultyLevel;
  likelyStuckPoints: string[];
  explanationContent: {
    guidedQuestions: string[];
    hints: string[];
    fullSolutionSteps: string[];
    finalAnswer: string;
  };
}

export function analyzeQuestion(questionText: string, studentComment?: string): MockAnalysisResult {
  const text = `${questionText} ${studentComment ?? ''}`;

  if (text.includes('二次函数') || text.includes('抛物线')) {
    return {
      questionType: '二次函数应用题',
      knowledgePoints: ['二次函数', '顶点式'],
      difficulty: 'medium',
      likelyStuckPoints: ['不会列函数关系式'],
      explanationContent: {
        guidedQuestions: ['你能先把函数式整理成顶点式吗？', '顶点坐标从哪里可以直接看出来？'],
        hints: ['先配方，再从顶点式读出顶点坐标。'],
        fullSolutionSteps: ['整理函数式', '配方化成顶点式', '读取顶点并结合条件求解'],
        finalAnswer: '示例答案：先化成顶点式，再根据顶点性质求值。',
      },
    };
  }

  return {
    questionType: '基础代数题',
    knowledgePoints: ['整式运算'],
    difficulty: 'basic',
    likelyStuckPoints: ['运算顺序不清'],
    explanationContent: {
      guidedQuestions: ['先看题目里有没有可以先合并的同类项？'],
      hints: ['按运算顺序一步一步整理。'],
      fullSolutionSteps: ['先去括号', '再合并同类项', '最后代入或求值'],
      finalAnswer: '示例答案：按照整式运算规则逐步化简。',
    },
  };
}

export function generatePracticeSet(knowledgePoints: string[]): Array<{
  questionText: string;
  difficulty: DifficultyLevel;
  variantType: 'basic' | 'similar' | 'advanced';
  answerReference: string;
  explanation: string;
}> {
  if (knowledgePoints.includes('二次函数')) {
    return [
      {
        questionText: '已知抛物线 y=x^2-4x+3，求顶点坐标。',
        difficulty: 'basic',
        variantType: 'basic',
        answerReference: '(2,-1)',
        explanation: '先配方成 y=(x-2)^2-1。',
      },
      {
        questionText: '已知抛物线 y=-x^2+6x-5，求其最大值。',
        difficulty: 'medium',
        variantType: 'similar',
        answerReference: '4',
        explanation: '先配方，再读顶点纵坐标。',
      },
      {
        questionText: '某商品利润与销量满足二次函数关系，求最大利润。',
        difficulty: 'advanced',
        variantType: 'advanced',
        answerReference: '示例：先列函数再求最值。',
        explanation: '先找变量关系，再列二次函数。',
      },
    ];
  }

  return [
    {
      questionText: '化简：2a+3a-4。',
      difficulty: 'basic',
      variantType: 'basic',
      answerReference: '5a-4',
      explanation: '合并同类项即可。',
    },
    {
      questionText: '化简：3(x+2)-2(x-1)。',
      difficulty: 'medium',
      variantType: 'similar',
      answerReference: 'x+8',
      explanation: '先去括号，再合并同类项。',
    },
    {
      questionText: '若 2x+3=11，求 x。',
      difficulty: 'basic',
      variantType: 'basic',
      answerReference: '4',
      explanation: '移项后求解。',
    },
  ];
}
