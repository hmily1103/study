import { analyzeQuestion as analyzeQuestionMock } from './analysisMock.js';
import { getMaskedApiKey, loadLlmRuntimeConfig } from './llmConfigStore.js';
import { defaultStudentMemory } from './studentMemory.js';
import { DifficultyLevel } from './strategy-engine/types.js';

export interface AnalysisResult {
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

interface LlmAnalysisPayload {
  questionType?: unknown;
  knowledgePoints?: unknown;
  difficulty?: unknown;
  likelyStuckPoints?: unknown;
  explanationContent?: {
    guidedQuestions?: unknown;
    hints?: unknown;
    fullSolutionSteps?: unknown;
    finalAnswer?: unknown;
  };
}

type Provider = 'openai' | 'deepseek';

function getRuntimeConfig() {
  const fileConfig = loadLlmRuntimeConfig();
  const envProvider = process.env.LLM_PROVIDER as Provider | undefined;
  const envApiKey = process.env.OPENAI_API_KEY;
  const envModel = process.env.OPENAI_MODEL;

  const provider = envProvider ?? fileConfig?.provider ?? null;
  const apiKey = envApiKey ?? fileConfig?.apiKey ?? null;
  const model = envModel ?? fileConfig?.model ?? null;

  return { provider, apiKey, model };
}

export function getAnalysisRuntimeStatus() {
  const config = getRuntimeConfig();
  const configured = Boolean(config.provider && config.apiKey && config.model);
  return {
    openaiConfigured: configured,
    preferredProvider: configured ? config.provider : 'mock',
    provider: config.provider,
    model: config.model,
    apiKeyMasked: getMaskedApiKey(config.apiKey),
  };
}

function normalizeStringList(value: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(value)) return fallback;
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function normalizeDifficulty(value: unknown): DifficultyLevel {
  if (value === 'basic' || value === 'medium' || value === 'advanced') return value;
  return 'basic';
}

function normalizeAnalysisResult(payload: LlmAnalysisPayload): AnalysisResult {
  return {
    questionType: String(payload.questionType ?? '基础语法题'),
    knowledgePoints: normalizeStringList(payload.knowledgePoints, ['基础语法']),
    difficulty: normalizeDifficulty(payload.difficulty),
    likelyStuckPoints: normalizeStringList(payload.likelyStuckPoints, ['暂未识别到明显卡点']),
    explanationContent: {
      guidedQuestions: normalizeStringList(payload.explanationContent?.guidedQuestions, ['先判断这道题主要在考什么。']),
      hints: normalizeStringList(payload.explanationContent?.hints, ['先抓题干关键词，再判断考点。']),
      fullSolutionSteps: normalizeStringList(payload.explanationContent?.fullSolutionSteps, ['先读题', '找关键词', '判断考点', '验证选项']),
      finalAnswer: String(payload.explanationContent?.finalAnswer ?? '先判断考点，再根据题目上下文完成作答。'),
    },
  };
}

function buildPrompt(questionText: string, studentComment?: string): string {
  return [
    '你是一个初中英语陪练老师，要分析学生提交的一道题。',
    '请输出结构化 JSON，不要输出 Markdown。',
    '目标：判断题型、提取知识点、判断难度、总结学生可能卡住的位置，并生成讲解。',
    '学生长期画像如下，请始终纳入判断：',
    defaultStudentMemory.promptContext,
    '',
    `题目：${questionText || '（空）'}`,
    `学生补充：${studentComment || '（无）'}`,
  ].join('\n');
}

function buildRequestBody(model: string, prompt: string) {
  return {
    model,
    input: [
      {
        role: 'system',
        content: [
          {
            type: 'input_text',
            text:
              '你是一个中文初中英语教辅分析助手。你必须只返回合法 JSON。难度只能是 basic、medium、advanced。knowledgePoints、likelyStuckPoints、guidedQuestions、hints、fullSolutionSteps 都必须是字符串数组。',
          },
        ],
      },
      {
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: prompt,
          },
        ],
      },
    ],
    text: {
      format: {
        type: 'json_schema',
        name: 'question_analysis',
        strict: true,
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            questionType: { type: 'string' },
            knowledgePoints: { type: 'array', items: { type: 'string' } },
            difficulty: { type: 'string', enum: ['basic', 'medium', 'advanced'] },
            likelyStuckPoints: { type: 'array', items: { type: 'string' } },
            explanationContent: {
              type: 'object',
              additionalProperties: false,
              properties: {
                guidedQuestions: { type: 'array', items: { type: 'string' } },
                hints: { type: 'array', items: { type: 'string' } },
                fullSolutionSteps: { type: 'array', items: { type: 'string' } },
                finalAnswer: { type: 'string' },
              },
              required: ['guidedQuestions', 'hints', 'fullSolutionSteps', 'finalAnswer'],
            },
          },
          required: ['questionType', 'knowledgePoints', 'difficulty', 'likelyStuckPoints', 'explanationContent'],
        },
      },
    },
  };
}

async function requestAnalysis(provider: Provider, apiKey: string, model: string, prompt: string): Promise<AnalysisResult> {
  const url =
    provider === 'deepseek'
      ? 'https://api.deepseek.com/v1/responses'
      : 'https://api.openai.com/v1/responses';

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(buildRequestBody(model, prompt)),
  });

  if (!response.ok) {
    throw new Error(`${provider} request failed: ${response.status}`);
  }

  const payload = (await response.json()) as { output_text?: string };
  if (!payload.output_text) {
    throw new Error(`${provider} response did not include output_text`);
  }

  return normalizeAnalysisResult(JSON.parse(payload.output_text) as LlmAnalysisPayload);
}

export async function analyzeQuestion(questionText: string, studentComment?: string): Promise<AnalysisResult> {
  const config = getRuntimeConfig();

  try {
    if (config.provider && config.apiKey && config.model) {
      return await requestAnalysis(config.provider, config.apiKey, config.model, buildPrompt(questionText, studentComment));
    }
    throw new Error('LLM runtime config is missing');
  } catch (error) {
    console.warn('Falling back to mock analysis:', error);
    return analyzeQuestionMock(questionText, studentComment);
  }
}
