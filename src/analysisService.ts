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
  explanationContent?: unknown;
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

function toStrArray(value: unknown, fallback: string[] = []): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return fallback;
    if (s.includes('\n')) {
      return s.split('\n').map((line) => line.trim()).filter(Boolean);
    }
    return [s];
  }
  return fallback;
}

function normalizeDifficulty(value: unknown): DifficultyLevel {
  if (value === 'basic' || value === 'medium' || value === 'advanced') return value;
  return 'basic';
}

function normalizeAnalysisResult(payload: LlmAnalysisPayload): AnalysisResult {
  // DeepSeek 偶尔把整个讲解作为字符串返回，这里兜底成一个对象
  let ec: Record<string, unknown> = {};
  if (payload.explanationContent && typeof payload.explanationContent === 'object') {
    ec = payload.explanationContent as Record<string, unknown>;
  } else if (typeof payload.explanationContent === 'string' && payload.explanationContent.trim()) {
    ec = { finalAnswer: payload.explanationContent };
  }

  const finalAnswerRaw = ec.finalAnswer;
  const finalAnswer =
    typeof finalAnswerRaw === 'string' && finalAnswerRaw.trim()
      ? finalAnswerRaw.trim()
      : toStrArray(finalAnswerRaw, ['先判断考点，再根据题目上下文完成作答。']).join('');

  return {
    questionType: String(payload.questionType ?? '基础语法题'),
    knowledgePoints: toStrArray(payload.knowledgePoints, ['基础语法']),
    difficulty: normalizeDifficulty(payload.difficulty),
    likelyStuckPoints: toStrArray(payload.likelyStuckPoints, ['暂未识别到明显卡点']),
    explanationContent: {
      guidedQuestions: toStrArray(ec.guidedQuestions, ['先判断这道题主要在考什么。']),
      hints: toStrArray(ec.hints, ['先抓题干关键词，再判断考点。']),
      fullSolutionSteps: toStrArray(ec.fullSolutionSteps, ['先读题', '找关键词', '判断考点', '验证选项']),
      finalAnswer,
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

async function requestOpenAiResponses(apiKey: string, model: string, questionText: string, studentComment?: string): Promise<AnalysisResult> {
  const url = 'https://api.openai.com/v1/responses';
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(buildRequestBody(model, buildPrompt(questionText, studentComment))),
  });

  if (!response.ok) {
    throw new Error(`openai request failed: ${response.status}`);
  }

  const payload = (await response.json()) as { output_text?: string };
  if (!payload.output_text) {
    throw new Error('openai response did not include output_text');
  }

  return normalizeAnalysisResult(JSON.parse(payload.output_text) as LlmAnalysisPayload);
}

async function requestDeepSeekChat(apiKey: string, model: string, questionText: string, studentComment?: string): Promise<AnalysisResult> {
  const url = 'https://api.deepseek.com/v1/chat/completions';
  const systemText =
    '你是一个中文初中英语教辅分析助手。只返回合法 JSON，不要任何 Markdown 或多余文字。\n' +
    'JSON 结构必须如下，所有数组字段都要给出具体内容，不要为空：\n' +
    '{\n' +
    '  "questionType": "题型，如 阅读理解/单项选择/完形填空",\n' +
    '  "knowledgePoints": ["知识点1","知识点2"],\n' +
    '  "difficulty": "basic 或 medium 或 advanced",\n' +
    '  "likelyStuckPoints": ["学生可能卡住的地方1","地方2"],\n' +
    '  "explanationContent": {\n' +
    '    "guidedQuestions": ["引导学生思考的具体问题1","问题2","问题3"],\n' +
    '    "hints": ["提示1","提示2"],\n' +
    '    "fullSolutionSteps": ["解题步骤1","步骤2","步骤3"],\n' +
    '    "finalAnswer": "针对该题的、具体的讲解与答案说明"\n' +
    '  }\n' +
    '}\n' +
    '请结合题目和学生补充给出有针对性的内容；finalAnswer 要直接讲清楚这道题的答案和理由，不要说空话。\n' +
    '注意：knowledgePoints、likelyStuckPoints、guidedQuestions、hints、fullSolutionSteps 都必须是 JSON 数组（用方括号），不要写成字符串。';

  const callOnce = async (): Promise<LlmAnalysisPayload> => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: systemText },
          { role: 'user', content: buildPrompt(questionText, studentComment) },
        ],
        response_format: { type: 'json_object' },
      }),
    });
    if (!response.ok) {
      throw new Error(`deepseek request failed: ${response.status}`);
    }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = payload.choices?.[0]?.message?.content;
    if (!text) {
      throw new Error('deepseek response did not include content');
    }
    return JSON.parse(text) as LlmAnalysisPayload;
  };

  let payload = await callOnce();
  // DeepSeek 的 json_object 偶发漏填 explanationContent，重试一次兜底
  const ec = payload.explanationContent && typeof payload.explanationContent === 'object' ? payload.explanationContent : {};
  const ecFilled =
    Array.isArray((ec as Record<string, unknown>).guidedQuestions) &&
    (ec as Record<string, unknown>).guidedQuestions.length > 0 &&
    typeof (ec as Record<string, unknown>).finalAnswer === 'string' &&
    String((ec as Record<string, unknown>).finalAnswer).trim().length > 0;
  if (!ecFilled) {
    payload = await callOnce();
  }

  return normalizeAnalysisResult(payload);
}

export async function analyzeQuestion(questionText: string, studentComment?: string): Promise<AnalysisResult> {
  const config = getRuntimeConfig();

  try {
    if (config.provider && config.apiKey && config.model) {
      if (config.provider === 'deepseek') {
        return await requestDeepSeekChat(config.apiKey, config.model, questionText, studentComment);
      }
      return await requestOpenAiResponses(config.apiKey, config.model, questionText, studentComment);
    }
    throw new Error('LLM runtime config is missing');
  } catch (error) {
    console.warn('Falling back to mock analysis:', error);
    return analyzeQuestionMock(questionText, studentComment);
  }
}
