import { analyzeQuestion as analyzeQuestionMock, generatePracticeSet, type PracticeSeed } from './analysisMock.js';
import { getMaskedApiKey, loadLlmRuntimeConfig } from './llmConfigStore.js';
import { defaultStudentMemory } from './studentMemory.js';
import { DifficultyLevel } from './strategy-engine/types.js';
import { randomUUID } from 'node:crypto';
import { store, PracticeQuestionOption } from './dataStore.js';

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

function buildPrompt(questionText: string, studentComment?: string, studentCtx?: string): string {
  return [
    '你是一个初中英语陪练老师，要分析学生提交的一道题。',
    '请输出结构化 JSON，不要输出 Markdown。',
    '目标：判断题型、提取知识点、判断难度、总结学生可能卡住的位置，并生成讲解。',
    '学生长期画像如下，请始终纳入判断：',
    defaultStudentMemory.promptContext,
    studentCtx ? `\n当前学生具体情况与讲解深度要求：\n${studentCtx}` : '',
    '',
    `题目：${questionText || '（空）'}`,
    `学生补充：${studentComment || '（无）'}`,
  ].join('\n');
}

function buildRequestBody(model: string, prompt: string, depthInstruction?: string) {
  return {
    model,
    input: [
      {
        role: 'system',
        content: [
          {
            type: 'input_text',
            text:
              '你是一个中文初中英语教辅分析助手。你必须只返回合法 JSON。难度只能是 basic、medium、advanced。knowledgePoints、likelyStuckPoints、guidedQuestions、hints、fullSolutionSteps 都必须是字符串数组。\n' +
              'explanationContent.finalAnswer 必须是完整讲解长文，按五层用换行与标题写（完形填空逐空拆解，阅读/语法题逐题拆解）：一、文章整体概括；二、逐空/逐题精细拆解（答案X；词义区分；句意；选择理由）；三、重难点单独深挖（解题口诀或技巧）；四、通用做题方法总结；五、一句话考点总结。\n' +
              (depthInstruction ? `${depthInstruction}\n` : ''),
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

async function requestOpenAiResponses(apiKey: string, model: string, questionText: string, studentComment?: string, depthInstruction?: string, studentCtx?: string): Promise<AnalysisResult> {
  const url = 'https://api.openai.com/v1/responses';
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(buildRequestBody(model, buildPrompt(questionText, studentComment, studentCtx), depthInstruction)),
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

async function requestDeepSeekChat(apiKey: string, model: string, questionText: string, studentComment?: string, depthInstruction?: string, studentCtx?: string): Promise<AnalysisResult> {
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
    '    "finalAnswer": "完整讲解长文，按五层用换行与标题写（完形填空逐空拆解，阅读/语法题逐题拆解）：一、文章整体概括（主题/大意/题型/难度；语法题写考点背景）；二、逐空/逐题精细拆解（答案X；词义区分：A…B…C…；句意：…；选择理由：…）；三、重难点单独深挖（本题核心卡点的解题口诀或技巧）；四、通用做题方法总结（该类题型四步解题法）；五、一句话考点总结"\n' +
    '  }\n' +
    '}\n' +
    '请结合题目和学生补充给出有针对性的内容；finalAnswer 要直接讲清楚这道题的答案和理由，不要说空话。\n' +
    '注意：knowledgePoints、likelyStuckPoints、guidedQuestions、hints、fullSolutionSteps 都必须是 JSON 数组（用方括号），不要写成字符串。\n' +
    (depthInstruction ? `\n【讲解深度要求】${depthInstruction}` : '');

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
          { role: 'user', content: buildPrompt(questionText, studentComment, studentCtx) },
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

export async function analyzeQuestion(questionText: string, studentComment?: string, studentId?: string): Promise<AnalysisResult> {
  const config = getRuntimeConfig();

  // 读取该生弱项 + 策略画像，决定讲解深度（自适应陪练核心）
  let depthInstruction = '';
  let studentCtx = '';
  if (studentId) {
    const weak = store.getWeakPoints(studentId);
    const profile = store.getStrategyProfile(studentId);
    const totalWrong = weak.reduce((s, w) => s + (w.wrongCount || 0), 0);
    const masteryHigh = (profile.difficultyReadinessScore ?? 0) >= 2 && weak.length === 0;
    const depth = masteryHigh ? 'concise' : 'full';
    const weakKp = weak.slice(0, 5).map((w) => `${w.knowledgePoint}(错${w.wrongCount})`).join('、');
    studentCtx =
      `讲解风格偏好=${profile.preferredExplanationStyle ?? 'guided'}；` +
      `难度承受分=${profile.difficultyReadinessScore ?? 0}；` +
      `当前弱项=${weakKp || '暂无'}。`;
    depthInstruction =
      depth === 'full'
        ? '该生弱项较多或基础较弱，请给出【完整五层讲解】（文章概括→逐空/逐题拆解→重难点深挖→方法总结→考点总结），内容要具体有血肉，不要省略。'
        : '该生掌握较好，可给【精简讲解】（答案+关键理由+一句方法即可），但仍须具体，不要空话。';
  }

  try {
    if (config.provider && config.apiKey && config.model) {
      if (config.provider === 'deepseek') {
        return await requestDeepSeekChat(config.apiKey, config.model, questionText, studentComment, depthInstruction, studentCtx);
      }
      return await requestOpenAiResponses(config.apiKey, config.model, questionText, studentComment, depthInstruction, studentCtx);
    }
    throw new Error('LLM runtime config is missing');
  } catch (error) {
    console.warn('Falling back to mock analysis:', error);
    return analyzeQuestionMock(questionText, studentComment);
  }
}

export interface ExtractedOption {
  label: string;
  text: string;
}

export interface ExtractedItem {
  stem: string;
  options: ExtractedOption[];
  correctOption: string;
  explanation: string;
}

export interface ExtractedQuestion {
  title: string;
  questionType: string;
  difficulty: DifficultyLevel;
  knowledgePoints: string[];
  passage: string;
  items: ExtractedItem[];
}

function normalizeExtractedOption(raw: unknown): ExtractedOption {
  const s = String(raw ?? '').trim();
  const m = s.match(/^\s*([A-Da-d])[.\、\)]\s*([\s\S]*)$/);
  if (m) return { label: m[1].toUpperCase(), text: m[2].trim() };
  return { label: '', text: s };
}

function normalizeExtractedItem(raw: unknown): ExtractedItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const stem = String(r.stem ?? '').trim();
  if (!stem) return null;
  const rawOptions = Array.isArray(r.options) ? r.options : [];
  const options: ExtractedOption[] = rawOptions.map((o) => {
    if (typeof o === 'string') return normalizeExtractedOption(o);
    const ro = o as Record<string, unknown>;
    return { label: String(ro.label ?? '').toUpperCase(), text: String(ro.text ?? '').trim() };
  });
  return {
    stem,
    options,
    correctOption: String(r.correctOption ?? '').trim().toUpperCase(),
    explanation: String(r.explanation ?? '').trim(),
  };
}

function normalizeExtracted(payload: Record<string, unknown>): ExtractedQuestion {
  const rawItems = Array.isArray(payload.items) ? (payload.items as unknown[]) : [];
  const items = rawItems
    .map(normalizeExtractedItem)
    .filter((item): item is ExtractedItem => item !== null);
  return {
    title: String(payload.title ?? '').trim(),
    questionType: String(payload.questionType ?? '单项选择').trim(),
    difficulty: normalizeDifficulty(payload.difficulty),
    knowledgePoints: toStrArray(payload.knowledgePoints, []),
    passage: String(payload.passage ?? '').trim(),
    items,
  };
}

async function requestExtract(provider: string, apiKey: string, model: string, rawText: string): Promise<ExtractedQuestion> {
  const url =
    provider === 'deepseek'
      ? 'https://api.deepseek.com/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';
  const systemText =
    '你是中考英语题库结构化助手。用户会贴入一道或一组英语题（可能是单项选择、完形填空、阅读理解篇章带多道题）。\n' +
    '只返回合法 JSON，不要任何 Markdown 或多余文字。结构如下：\n' +
    '{\n' +
    '  "title": "这组题的简短标题，如 盘锦红海滩阅读理解；无则空字符串",\n' +
    '  "questionType": "题型，如 单项选择/阅读理解/完形填空",\n' +
    '  "difficulty": "basic 或 medium 或 advanced",\n' +
    '  "knowledgePoints": ["知识点1","知识点2"],\n' +
    '  "passage": "阅读理解正文（若不是阅读理解则填空字符串）",\n' +
    '  "items": [\n' +
    '    {\n' +
    '      "stem": "题干（不含选项文字）",\n' +
    '      "options": ["A. 选项文本","B. 选项文本","C. 选项文本","D. 选项文本"],\n' +
    '      "correctOption": "正确选项字母，如 B",\n' +
    '      "explanation": "这道题的答案与简要解析"\n' +
    '    }\n' +
    '  ]\n' +
    '}\n' +
    '要求：options 必须是含 A./B./C./D. 前缀的字符串数组；correctOption 只填字母；items 至少包含一题；内容不要省略。';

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
        { role: 'user', content: `题目原文：\n${rawText}` },
      ],
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    throw new Error(`extract request failed: ${response.status}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = payload.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('extract response did not include content');
  }
  return normalizeExtracted(JSON.parse(text) as Record<string, unknown>);
}

export async function extractQuestionBank(rawText: string): Promise<ExtractedQuestion> {
  const config = getRuntimeConfig();
  if (!config.provider || !config.apiKey || !config.model) {
    throw new Error('未配置大模型，无法智能采集题库。请先到「大模型配置」页填写 API Key。');
  }
  return requestExtract(config.provider, config.apiKey, config.model, rawText);
}

async function requestGenerate(provider: string, apiKey: string, model: string, rawText: string, targetCount: number): Promise<ExtractedQuestion> {
  const url =
    provider === 'deepseek'
      ? 'https://api.deepseek.com/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';
  const systemText =
    '你是中考英语题库出题助手。用户会提供一段材料（可能是一篇阅读理解、一个知识点说明、或一道例题）。\n' +
    '请基于这段材料，生成全新的练习题，返回与采集一致的 JSON 结构：\n' +
    '{\n' +
    '  "title": "生成题组的简短标题",\n' +
    '  "questionType": "题型，如 单项选择/阅读理解/完形填空",\n' +
    '  "difficulty": "basic 或 medium 或 advanced",\n' +
    '  "knowledgePoints": ["知识点1","知识点2"],\n' +
    '  "passage": "若生成的题需要依托短文则填之，否则填空字符串",\n' +
    '  "items": [\n' +
    '    {\n' +
    '      "stem": "题干（不含选项文字）",\n' +
    '      "options": ["A. 选项文本","B. 选项文本","C. 选项文本","D. 选项文本"],\n' +
    '      "correctOption": "正确选项字母，如 B",\n' +
    '      "explanation": "这道题的答案与简要解析"\n' +
    '    }\n' +
    '  ]\n' +
    '}\n' +
    '要求：\n' +
    `1) 生成 ${targetCount} 道题；\n` +
    '2) 新题必须是原创、与材料里原有的题目不重复（若是阅读理解，请出材料未直接问到的新角度：推断、词义、写作意图等）；\n' +
    '3) options 必须是含 A./B./C./D. 前缀的字符串数组；correctOption 只填字母；\n' +
    '4) 难度适中（中考），内容不要省略。';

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
        { role: 'user', content: `材料原文：\n${rawText}` },
      ],
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    throw new Error(`generate request failed: ${response.status}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = payload.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('generate response did not include content');
  }
  return normalizeExtracted(JSON.parse(text) as Record<string, unknown>);
}

export async function generateBankQuestions(rawText: string, targetCount = 5): Promise<ExtractedQuestion> {
  const config = getRuntimeConfig();
  if (!config.provider || !config.apiKey || !config.model) {
    throw new Error('未配置大模型，无法生成题目。请先到「大模型配置」页填写 API Key。');
  }
  return requestGenerate(config.provider, config.apiKey, config.model, rawText, targetCount);
}

export interface PracticeGenerationParams {
  questionType: string;
  knowledgePoints: string[];
  originalQuestionText: string;
  targetCount?: number;
  difficultyHint?: DifficultyLevel;
  weakPoints?: string[];
}

function normalizePracticeOption(raw: unknown): PracticeQuestionOption | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  let label = String(r.label ?? '').trim().toUpperCase();
  let text = String(r.text ?? '').trim();
  const m = text.match(/^\s*([A-Da-d])[.\、\)]\s*([\s\S]*)$/);
  if (!label && m) {
    label = m[1].toUpperCase();
    text = m[2].trim();
  }
  if (!['A', 'B', 'C', 'D'].includes(label)) return null;
  return { label: label as 'A' | 'B' | 'C' | 'D', text };
}

function normalizePracticeItem(raw: unknown): PracticeSeed | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const prompt = String(r.prompt ?? r.stem ?? '').trim();
  if (!prompt) return null;
  const rawOptions = Array.isArray(r.options) ? r.options : [];
  const options: PracticeQuestionOption[] = rawOptions
    .map(normalizePracticeOption)
    .filter((o): o is PracticeQuestionOption => o !== null);
  if (options.length < 2) return null;
  let correctOption = String(r.correctOption ?? '').trim().toUpperCase();
  if (!['A', 'B', 'C', 'D'].includes(correctOption)) {
    const ref = String(r.answerReference ?? r.explanation ?? '');
    const m = ref.match(/\b([A-D])\b/);
    correctOption = m ? m[1] : options[0].label;
  }
  return {
    prompt,
    options,
    correctOption: correctOption as 'A' | 'B' | 'C' | 'D',
    difficulty: normalizeDifficulty(r.difficulty),
    variantType: 'similar',
    answerReference: String(r.answerReference ?? `${correctOption}.`).trim(),
    explanation: String(r.explanation ?? '').trim(),
  };
}

function isCloze(questionType: string): boolean {
  return /完形|cloze/i.test(questionType || '');
}

function normalizeClozeSeeds(parsed: Record<string, unknown>, difficultyHint?: DifficultyLevel): PracticeSeed[] {
  const cloze = parsed?.cloze;
  if (!cloze || typeof cloze !== 'object') return [];
  const clozeObj = cloze as Record<string, unknown>;
  const passage = String(clozeObj.passage ?? '').trim();
  const rawBlanks = Array.isArray(clozeObj.blanks) ? (clozeObj.blanks as unknown[]) : [];
  const groupId = randomUUID();
  const seeds: PracticeSeed[] = [];
  rawBlanks.forEach((rb, i) => {
    const r = (rb ?? {}) as Record<string, unknown>;
    const options = (Array.isArray(r.options) ? (r.options as unknown[]) : [])
      .map(normalizePracticeOption)
      .filter((o): o is PracticeQuestionOption => o !== null);
    if (options.length < 2) return;
    let correct = String(r.correctOption ?? '').trim().toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(correct)) {
      const m = String(r.explanation ?? '').match(/\b([A-D])\b/);
      correct = m ? m[1] : options[0].label;
    }
    const blankIndex = Number(r.blankId ?? i + 1);
    seeds.push({
      prompt: `第${blankIndex}空`,
      options,
      correctOption: correct as 'A' | 'B' | 'C' | 'D',
      difficulty: normalizeDifficulty(difficultyHint),
      variantType: 'cloze',
      answerReference: `${correct}.`,
      explanation: String(r.explanation ?? '').trim(),
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex,
    });
  });
  return seeds;
}

function buildPracticePrompt(
  originalQuestionText: string,
  questionType: string,
  knowledgePoints: string[],
  targetCount: number,
  difficultyHint?: DifficultyLevel,
  weakPoints?: string[],
): string {
  const isC = isCloze(questionType);
  if (isC) {
    const weakText = weakPoints && weakPoints.length ? weakPoints.join('、') : '（无特定薄弱点，正常分布）';
    return [
      '你是初中英语陪练老师。学生刚做了一篇完形填空，现在你要基于同样的主题和难度，原创一篇【新的完形填空】练习题（不要照抄原文，内容不同但主题/难度相近）。',
      '要求：',
      '1. 题型：完形填空（语篇，每个空从 A/B/C/D 四个选项中选一个最佳答案，不要把答案直接写进文章）。',
      '2. 文章长度适中（约 150-220 词），用 ___N___ 标记第 N 个空（N 从 1 开始连续编号）。',
      `3. 共设置 ${targetCount} 个空。`,
      '4. 每个空给出 4 个选项（A/B/C/D），其中只有一个正确；干扰项必须在本题语境下明显错误，不得出现第二个也说得通的答案。',
      `5. 难度：${difficultyHint || 'basic'}（basic=基础 / medium=中等 / advanced=较难）。`,
      `6. 尽量把空设置在学生薄弱知识点上：${weakText}（若没有则正常分布）。`,
      '7. 每个空附简短讲解（为什么选它、为什么排除其他）。',
      '',
      '只返回合法 JSON，不要任何 Markdown 或多余文字。结构如下：',
      '{',
      '  "cloze": {',
      '    "title": "完形填空练习",',
      '    "passage": "文章正文，空用 ___1___ ___2___ 这样标记……",',
      '    "blanks": [',
      '      { "blankId": "1", "options": [{"label":"A","text":"选项文本"},{"label":"B","text":"选项文本"},{"label":"C","text":"选项文本"},{"label":"D","text":"选项文本"}], "correctOption": "正确选项字母", "explanation": "这个空的答案与解析" }',
      '    ]',
      '  }',
      '}',
      '',
      '学生原题/材料（仅作主题与难度参考，不要照抄）：',
      originalQuestionText || '（无原文）',
    ].join('\n');
  }
  const weakText = weakPoints && weakPoints.length ? weakPoints.join('、') : '相关基础知识点';
  return [
    '你是初中英语陪练老师，要基于学生刚做过的题，现场出一组同类型、同主题的配套练习题。',
    '要求：',
    `1. 题型必须与学生原题一致（本次题型：${questionType}）。`,
    `2. 知识点围绕：${knowledgePoints.join('、') || '相关基础知识点'}。`,
    '3. 如果是阅读理解，请基于下面的原文材料，再出几道紧扣原文细节/主旨的单选题（不要重复原文已给的题目）。',
    '4. 如果是语法/词汇题，请出同知识点的新题。',
    `5. 共出 ${targetCount} 道，每题 4 个选项（A/B/C/D），并给出正确选项字母与解析。`,
    `6. 难度：${difficultyHint || 'basic'}（basic=基础 / medium=中等 / advanced=较难）；尽量覆盖学生薄弱知识点：${weakText}。`,
    '',
    '只返回合法 JSON，不要任何 Markdown 或多余文字。结构如下：',
    '{',
    '  "practiceQuestions": [',
    '    {',
    '      "prompt": "题干（不含选项文字）",',
    '      "options": [{"label":"A","text":"选项文本"},{"label":"B","text":"选项文本"},{"label":"C","text":"选项文本"},{"label":"D","text":"选项文本"}],',
    '      "correctOption": "正确选项字母，如 B",',
    '      "difficulty": "basic 或 medium 或 advanced",',
    '      "explanation": "这道题的答案与解析"',
    '    }',
    '  ]',
    '}',
    '',
    '学生原题/材料如下：',
    originalQuestionText || '（无原文）',
  ].join('\n');
}

async function requestPracticeGeneration(provider: string, apiKey: string, model: string, params: PracticeGenerationParams): Promise<PracticeSeed[]> {
  const url =
    provider === 'deepseek'
      ? 'https://api.deepseek.com/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';
  const isC = isCloze(params.questionType);
  const targetCount = params.targetCount ?? (isC ? 8 : 3);
  const systemText = isC
    ? '你是中考英语完形填空出题助手。根据学生原题的主题与难度，原创新的完形填空练习题。只返回合法 JSON，不要任何 Markdown 或多余文字。'
    : '你是中考英语题库出题助手。根据用户提供的原题和题型，生成同类型同主题的配套练习题。只返回合法 JSON，不要任何 Markdown 或多余文字。';

  const callOnce = async (): Promise<PracticeSeed[]> => {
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
          { role: 'user', content: buildPracticePrompt(params.originalQuestionText, params.questionType, params.knowledgePoints, targetCount, params.difficultyHint, params.weakPoints) },
        ],
        response_format: { type: 'json_object' },
      }),
    });
    if (!response.ok) {
      throw new Error(`practice generation request failed: ${response.status}`);
    }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = payload.choices?.[0]?.message?.content;
    if (!text) throw new Error('practice generation response did not include content');
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (isC) return normalizeClozeSeeds(parsed, params.difficultyHint);
    const items = Array.isArray(parsed.practiceQuestions) ? (parsed.practiceQuestions as unknown[]) : [];
    return items.map(normalizePracticeItem).filter((s): s is PracticeSeed => s !== null);
  };

  let seeds = await callOnce();
  if (seeds.length === 0) {
    seeds = await callOnce(); // DeepSeek 偶发漏填，重试一次兜底
  }
  return seeds;
}

export async function generatePracticeQuestions(params: PracticeGenerationParams): Promise<PracticeSeed[]> {
  const config = getRuntimeConfig();
  try {
    if (config.provider && config.apiKey && config.model) {
      const seeds = await requestPracticeGeneration(config.provider, config.apiKey, config.model, params);
      if (seeds.length > 0) return seeds;
      throw new Error('LLM returned no usable practice questions');
    }
    throw new Error('LLM runtime config is missing');
  } catch (error) {
    console.warn('Falling back to mock practice generation:', error);
    return generatePracticeSet(params.knowledgePoints, { targetCount: params.targetCount ?? 3 });
  }
}
