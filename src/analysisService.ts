import { analyzeQuestion as analyzeQuestionMock, generatePracticeSet, type PracticeSeed } from './analysisMock.js';
import { getMaskedApiKey, loadLlmRuntimeConfig } from './llmConfigStore.js';
import { defaultStudentMemory } from './studentMemory.js';
import { DifficultyLevel } from './strategy-engine/types.js';
import { randomUUID } from 'node:crypto';
import { store, PracticeQuestionOption, OptionLabel } from './dataStore.js';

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
    keyTrap: string;
    mnemonic: string;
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
      keyTrap: typeof ec.keyTrap === 'string' && ec.keyTrap.trim() ? ec.keyTrap.trim() : '注意题目里最容易让人看走眼的地方，先想清楚再下笔。',
      mnemonic: typeof ec.mnemonic === 'string' && ec.mnemonic.trim() ? ec.mnemonic.trim() : '先读题、找关键、再判断，慢一步反而更快。',
    },
  };
}

function buildPrompt(questionText: string, studentComment?: string, studentCtx?: string): string {
  return [
    '你是一个英语陪练老师，要分析学生提交的一道题。',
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
              'explanationContent.keyTrap 必须是一句话点出学生最易踩的坑或常见错误；explanationContent.mnemonic 必须是一句好记的解题口诀或技巧。\n' +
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
                keyTrap: { type: 'string' },
                mnemonic: { type: 'string' },
              },
              required: ['guidedQuestions', 'hints', 'fullSolutionSteps', 'finalAnswer', 'keyTrap', 'mnemonic'],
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
    '    "finalAnswer": "完整讲解长文，按五层用换行与标题写（完形填空逐空拆解，阅读/语法题逐题拆解）：一、文章整体概括（主题/大意/题型/难度；语法题写考点背景）；二、逐空/逐题精细拆解（答案X；词义区分：A…B…C…；句意：…；选择理由：…）；三、重难点单独深挖（本题核心卡点的解题口诀或技巧）；四、通用做题方法总结（该类题型四步解题法）；五、一句话考点总结",\n' +
    '    "keyTrap": "一句话点出学生最容易踩的坑，如 把一般过去时误当成现在完成时、被意思相近的干扰项带偏、没注意题干的否定词",\n' +
    '    "mnemonic": "一句顺口好记的解题口诀或判断技巧，如 看到 ago/yesterday 动词立刻退到过去式"\n' +
    '  }\n' +
    '}\n' +
    '请结合题目和学生补充给出有针对性的内容；finalAnswer 要直接讲清楚这道题的答案和理由，不要说空话。\n' +
    'keyTrap 要戳中这道题最典型的易错点（如时态混淆、词义相近、偷换概念、忽略否定词）；mnemonic 给一句顺口好记的解题口诀或判断技巧，不要写成空泛口号。\n' +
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
  const guidedQuestions = Array.isArray((ec as Record<string, unknown>).guidedQuestions)
    ? ((ec as Record<string, unknown>).guidedQuestions as unknown[])
    : [];
  const ecFilled =
    guidedQuestions.length > 0 &&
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
    '你是英语题库结构化助手。用户会贴入一道或一组英语题（可能是单项选择、完形填空、阅读理解篇章带多道题）。\n' +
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
    '你是英语题库出题助手。用户会提供一段材料（可能是一篇阅读理解、一个知识点说明、或一道例题）。\n' +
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
  /** 学生年级（如 初三/小学五年级/高考），用于出题贴合学段 */
  studentGrade?: string;
  /** 学生英语水平（基础/一般/较强） */
  studentLevel?: string;
  /** 教材版本（如 人教版/辽师大版），用于话题与词汇贴合 */
  textbookVersion?: string;
}

function normalizePracticeOption(raw: unknown): PracticeQuestionOption | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  let label = String(r.label ?? '').trim().toUpperCase();
  let text = String(r.text ?? '').trim();
  const m = text.match(/^\s*([A-Ea-e])[.\、\)]\s*([\s\S]*)$/);
  if (!label && m) {
    label = m[1].toUpperCase();
    text = m[2].trim();
  }
  if (!['A', 'B', 'C', 'D', 'E'].includes(label)) return null;
  return { label: label as OptionLabel, text };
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

export type PracticeKind = 'cloze' | 'reading' | 'sentence' | 'gapfill' | 'task' | 'writing' | 'generic';

// 按中考真实题型把 questionType 归到对应生成分支。顺序敏感：任务型/语篇填空要在"阅读"之前判断。
export function classifyPracticeType(questionType: string): PracticeKind {
  const t = questionType || '';
  if (/完形|cloze/i.test(t)) return 'cloze';
  if (/还原句子|五选四|七选五|选句|句子还原|补全短文|补全对话/.test(t)) return 'sentence';
  if (/语篇填空|语法填空|短文填空|词形|所给词|括号内|首字母填空/.test(t)) return 'gapfill';
  if (/任务型/.test(t)) return 'task';
  if (/书面表达|作文|写作|writing/i.test(t)) return 'writing';
  if (/阅读|reading/i.test(t)) return 'reading';
  return 'generic';
}

// 每种题型默认生成多少小题/空。
export function defaultCountForKind(kind: PracticeKind): number {
  switch (kind) {
    case 'cloze': return 8;
    case 'reading': return 4;
    case 'sentence': return 4;
    case 'gapfill': return 8;
    case 'task': return 4;
    case 'writing': return 1;
    default: return 3;
  }
}

function isCloze(questionType: string): boolean {
  return classifyPracticeType(questionType) === 'cloze';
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
      correctOption: correct as OptionLabel,
      difficulty: normalizeDifficulty(difficultyHint),
      variantType: 'cloze',
      answerMode: 'choice',
      answerReference: `${correct}.`,
      explanation: String(r.explanation ?? '').trim(),
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex,
    });
  });
  return seeds;
}

function pickCorrectLabel(raw: unknown, options: PracticeQuestionOption[], explanation: string, allow: string[]): OptionLabel {
  let correct = String(raw ?? '').trim().toUpperCase();
  if (!allow.includes(correct)) {
    const m = explanation.match(new RegExp(`\\b([${allow.join('')}])\\b`));
    correct = m ? m[1] : (options[0]?.label ?? 'A');
  }
  return correct as OptionLabel;
}

// 阅读理解：新阅读篇章 + 若干四选一小题（同形态练习）。
function normalizeReadingSeeds(parsed: Record<string, unknown>, difficultyHint?: DifficultyLevel): PracticeSeed[] {
  const obj = (parsed?.reading ?? {}) as Record<string, unknown>;
  const passage = String(obj.passage ?? '').trim();
  const rawQs = Array.isArray(obj.questions) ? (obj.questions as unknown[]) : [];
  const groupId = randomUUID();
  const seeds: PracticeSeed[] = [];
  rawQs.forEach((rq, i) => {
    const r = (rq ?? {}) as Record<string, unknown>;
    const stem = String(r.stem ?? r.prompt ?? '').trim();
    if (!stem) return;
    const options = (Array.isArray(r.options) ? (r.options as unknown[]) : [])
      .map(normalizePracticeOption)
      .filter((o): o is PracticeQuestionOption => o !== null);
    if (options.length < 2) return;
    const correct = pickCorrectLabel(r.correctOption, options, String(r.explanation ?? ''), ['A', 'B', 'C', 'D']);
    seeds.push({
      prompt: stem,
      options,
      correctOption: correct,
      difficulty: normalizeDifficulty(difficultyHint),
      variantType: 'reading',
      answerMode: 'choice',
      answerReference: `${correct}.`,
      explanation: String(r.explanation ?? '').trim(),
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex: i + 1,
    });
  });
  return seeds;
}

// 还原句子 / 五选四：篇章挖空，共享一组句子选项（A-E），每空选一句。
function normalizeSentenceSeeds(parsed: Record<string, unknown>, difficultyHint?: DifficultyLevel): PracticeSeed[] {
  const obj = (parsed?.sentence ?? {}) as Record<string, unknown>;
  const passage = String(obj.passage ?? '').trim();
  const sharedOptions = (Array.isArray(obj.options) ? (obj.options as unknown[]) : [])
    .map(normalizePracticeOption)
    .filter((o): o is PracticeQuestionOption => o !== null);
  const rawBlanks = Array.isArray(obj.blanks) ? (obj.blanks as unknown[]) : [];
  if (sharedOptions.length < 2 || rawBlanks.length === 0) return [];
  const groupId = randomUUID();
  const allow = sharedOptions.map((o) => o.label);
  const seeds: PracticeSeed[] = [];
  rawBlanks.forEach((rb, i) => {
    const r = (rb ?? {}) as Record<string, unknown>;
    const blankIndex = Number(r.blankId ?? i + 1);
    const correct = pickCorrectLabel(r.correctOption, sharedOptions, String(r.explanation ?? ''), allow);
    seeds.push({
      prompt: `第${blankIndex}空`,
      options: sharedOptions,
      correctOption: correct,
      difficulty: normalizeDifficulty(difficultyHint),
      variantType: 'sentence',
      answerMode: 'choice',
      answerReference: `${correct}.`,
      explanation: String(r.explanation ?? '').trim(),
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex,
    });
  });
  return seeds;
}

// 语篇填空：篇章挖空，给词变形 + 盲填，作答为文本输入。
function normalizeGapfillSeeds(parsed: Record<string, unknown>, difficultyHint?: DifficultyLevel): PracticeSeed[] {
  const obj = (parsed?.gapfill ?? {}) as Record<string, unknown>;
  const passage = String(obj.passage ?? '').trim();
  const rawBlanks = Array.isArray(obj.blanks) ? (obj.blanks as unknown[]) : [];
  const groupId = randomUUID();
  const seeds: PracticeSeed[] = [];
  rawBlanks.forEach((rb, i) => {
    const r = (rb ?? {}) as Record<string, unknown>;
    const blankIndex = Number(r.blankId ?? i + 1);
    const correctAnswer = String(r.correctAnswer ?? r.answer ?? '').trim();
    if (!correctAnswer) return;
    const hintWord = String(r.hintWord ?? r.hint ?? '').trim();
    const acceptable = toStrArray(r.acceptableAnswers, []).map((s) => s.trim()).filter(Boolean);
    seeds.push({
      prompt: hintWord ? `第${blankIndex}空（提示词：${hintWord}）` : `第${blankIndex}空（盲填）`,
      options: [],
      correctOption: '',
      difficulty: normalizeDifficulty(difficultyHint),
      variantType: 'gapfill',
      answerMode: 'text',
      answerReference: correctAnswer,
      explanation: String(r.explanation ?? '').trim(),
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex,
      correctAnswer,
      acceptableAnswers: acceptable.length ? acceptable : undefined,
      hintWord: hintWord || undefined,
    });
  });
  return seeds;
}

// 任务型阅读：篇章 + WH 细节简答（可判分）+ 开放题（给参考答案，仅对照）。
function normalizeTaskSeeds(parsed: Record<string, unknown>, difficultyHint?: DifficultyLevel): PracticeSeed[] {
  const obj = (parsed?.task ?? {}) as Record<string, unknown>;
  const passage = String(obj.passage ?? '').trim();
  const rawQs = Array.isArray(obj.questions) ? (obj.questions as unknown[]) : [];
  const groupId = randomUUID();
  const seeds: PracticeSeed[] = [];
  rawQs.forEach((rq, i) => {
    const r = (rq ?? {}) as Record<string, unknown>;
    const stem = String(r.stem ?? r.prompt ?? '').trim();
    if (!stem) return;
    const isOpen = Boolean(r.isOpen);
    const refAnswer = String(r.referenceAnswer ?? r.answer ?? '').trim();
    const acceptable = toStrArray(r.acceptableAnswers, []).map((s) => s.trim()).filter(Boolean);
    seeds.push({
      prompt: stem,
      options: [],
      correctOption: '',
      difficulty: normalizeDifficulty(difficultyHint),
      variantType: 'task',
      answerMode: isOpen ? 'reference' : 'text',
      answerReference: refAnswer,
      explanation: String(r.explanation ?? '').trim(),
      clozeGroupId: groupId,
      clozePassage: passage,
      blankIndex: i + 1,
      correctAnswer: isOpen ? undefined : refAnswer,
      acceptableAnswers: acceptable.length ? acceptable : undefined,
      referenceAnswer: refAnswer,
    });
  });
  return seeds;
}

// 书面表达：命题 + 要求 + 参考范文（作答为长文本，对照范文，不判对错）。
function normalizeWritingSeeds(parsed: Record<string, unknown>, difficultyHint?: DifficultyLevel): PracticeSeed[] {
  const obj = (parsed?.writing ?? {}) as Record<string, unknown>;
  const promptText = String(obj.prompt ?? obj.title ?? '').trim();
  if (!promptText) return [];
  const requirements = toStrArray(obj.requirements, []);
  const sample = String(obj.sampleEssay ?? obj.sample ?? '').trim();
  const groupId = randomUUID();
  const fullPrompt = requirements.length
    ? `${promptText}\n\n写作要求：\n${requirements.map((x, i) => `${i + 1}. ${x}`).join('\n')}`
    : promptText;
  return [{
    prompt: fullPrompt,
    options: [],
    correctOption: '',
    difficulty: normalizeDifficulty(difficultyHint),
    variantType: 'writing',
    answerMode: 'reference',
    answerReference: sample,
    explanation: String(obj.tips ?? obj.explanation ?? '').trim(),
    clozeGroupId: groupId,
    blankIndex: 1,
    referenceAnswer: sample,
  }];
}

/** 根据学生年级/水平/教材拼出"出题需贴合学段"的强约束，注入到每一类题型的 prompt 末尾 */
function buildStudentProfileClause(params: PracticeGenerationParams): string {
  const grade = params.studentGrade?.trim();
  const level = params.studentLevel?.trim();
  const tb = params.textbookVersion?.trim();
  return [
    '【年级适配要求】本次出题必须贴合学生实际学段，不要默认按中考难度：',
    `- 学生年级：${grade || '未指定（按初中处理）'}`,
    `- 英语水平：${level || '一般'}`,
    `- 教材版本：${tb || '通用'}`,
    '请据此把控词汇量、语法复杂度、话题熟悉度、文章篇幅与句子长度，使其符合该年级课标：',
    '  小学阶段用词简单、句式短、话题贴近校园与生活；初中循序渐进；高中/备考可适当提升深度与篇幅。',
    '难度标签(difficulty)仍按 basic / medium / advanced 给出，与该年级学段匹配。',
  ].join('\n');
}

function buildPracticePrompt(
  kind: PracticeKind,
  originalQuestionText: string,
  questionType: string,
  knowledgePoints: string[],
  targetCount: number,
  difficultyHint?: DifficultyLevel,
  weakPoints?: string[],
  profileClause?: string,
): string {
  const diff = difficultyHint || 'basic';
  const weakText = weakPoints && weakPoints.length ? weakPoints.join('、') : '（无特定薄弱点，正常分布）';
  const kpText = knowledgePoints.join('、') || '相关基础知识点';
  const material = originalQuestionText || '（无原文）';
  const tail = [
    '',
    '学生原题/材料（仅作主题与难度参考，不要照抄）：',
    material,
    '',
    profileClause || '【年级适配要求】本次出题按初中/中考学段难度处理。',
  ].join('\n');

  if (kind === 'cloze') {
    return [
      '你是英语陪练老师。学生刚做了一篇完形填空，请基于同样的主题与难度，原创一篇【新的完形填空】（不要照抄原文）。',
      '要求：',
      '1. 完形填空语篇，每空从 A/B/C/D 四个选项中选一个最佳答案，不要把答案写进文章。',
      '2. 文章约 150-220 词，用 ___N___ 标记第 N 个空（N 从 1 连续编号）。',
      `3. 共设置 ${targetCount} 个空。`,
      '4. 每空 4 个选项，只有一个正确；干扰项必须在语境下明显错误，不得出现第二个也说得通的答案。',
      `5. 难度：${diff}。`,
      `6. 尽量把空设在学生薄弱点上：${weakText}。`,
      '7. 每空附简短讲解。',
      '',
      '只返回合法 JSON，不要 Markdown。结构：',
      '{ "cloze": { "title": "完形填空练习", "passage": "文章正文，空用 ___1___ ___2___ 标记", "blanks": [ { "blankId": "1", "options": [{"label":"A","text":"…"},{"label":"B","text":"…"},{"label":"C","text":"…"},{"label":"D","text":"…"}], "correctOption": "A", "explanation": "该空答案与解析" } ] } }',
      tail,
    ].join('\n');
  }

  if (kind === 'reading') {
    return [
      '你是英语陪练老师。学生刚做了一篇阅读理解，请原创一篇【新的阅读理解】（新短文 + 配套四选一小题），主题与难度相近，不要照抄原文。',
      '要求：',
      '1. 写一篇约 180-260 词的新短文。',
      `2. 基于短文出 ${targetCount} 道四选一小题（细节理解、推理判断、词义猜测、主旨大意等，覆盖不同层次，不要都是细节题）。`,
      '3. 每题 4 个选项（A/B/C/D），只有一个正确，附解析。',
      `4. 难度：${diff}。尽量覆盖学生薄弱点：${weakText}。`,
      '',
      '只返回合法 JSON，不要 Markdown。结构：',
      '{ "reading": { "title": "阅读理解练习", "passage": "新短文正文", "questions": [ { "stem": "题干", "options": [{"label":"A","text":"…"},{"label":"B","text":"…"},{"label":"C","text":"…"},{"label":"D","text":"…"}], "correctOption": "B", "explanation": "答案与解析" } ] } }',
      tail,
    ].join('\n');
  }

  if (kind === 'sentence') {
    return [
      '你是英语陪练老师。学生刚做了"还原句子/五选四"题，请原创一篇【新的还原句子题】：一篇短文挖掉几处句子，给一组句子选项，让学生把正确句子还原到对应空。',
      '要求：',
      '1. 写一篇约 150-220 词的新短文，用 ___1___ ___2___ 标记要还原的位置。',
      `2. 共挖 ${targetCount} 个空。`,
      `3. 给出 ${targetCount + 1} 个句子选项（label 用 A/B/C/D/E…，比空多一个作干扰项），每个空对应其中一个正确选项，选项不重复使用。`,
      '4. 每空附解析（为什么填这句，靠什么上下文线索）。',
      `5. 难度：${diff}。尽量覆盖学生薄弱点：${weakText}。`,
      '',
      '只返回合法 JSON，不要 Markdown。结构：',
      '{ "sentence": { "title": "还原句子练习", "passage": "短文，空用 ___1___ 标记", "options": [{"label":"A","text":"整句"},{"label":"B","text":"整句"},{"label":"C","text":"整句"},{"label":"D","text":"整句"},{"label":"E","text":"整句(干扰)"}], "blanks": [ { "blankId": "1", "correctOption": "C", "explanation": "解析" } ] } }',
      tail,
    ].join('\n');
  }

  if (kind === 'gapfill') {
    return [
      '你是英语陪练老师。学生刚做了"语篇填空/语法填空"题，请原创一篇【新的语篇填空】：一篇短文挖空，部分空给出括号提示词需变形，部分空为盲填。作答为学生手写单词/短语（不是选择题）。',
      '要求：',
      '1. 写一篇约 130-200 词的新短文，用 ___1___ ___2___ 标记空。',
      `2. 共挖 ${targetCount} 个空；其中约一半给提示词（需变形：时态/词性/单复数/比较级等），另一半盲填（填冠词/介词/连词/代词等）。`,
      '3. 每空给出唯一正确答案；若有其他可接受形式放进 acceptableAnswers。',
      '4. 每空附解析（考点+为什么这样变形/填这个词）。',
      `5. 难度：${diff}。尽量覆盖学生薄弱点：${weakText}。`,
      '',
      '只返回合法 JSON，不要 Markdown。结构：',
      '{ "gapfill": { "title": "语篇填空练习", "passage": "短文，空用 ___1___ 标记", "blanks": [ { "blankId": "1", "hintWord": "go(若盲填则留空字符串)", "correctAnswer": "went", "acceptableAnswers": ["went"], "explanation": "考点与解析" } ] } }',
      tail,
    ].join('\n');
  }

  if (kind === 'task') {
    return [
      '你是英语陪练老师。学生刚做了"任务型阅读"，请原创一篇【新的任务型阅读】：一篇短文 + 若干问答题（前几题为可依据原文简答的 WH 细节题，最后一题为结合生活的开放性表达题，约 30 词）。作答为学生手写文字。',
      '要求：',
      '1. 写一篇约 180-260 词的新短文。',
      `2. 出 ${targetCount} 道题：前 ${Math.max(1, targetCount - 1)} 题为细节简答题（isOpen=false，给参考答案），最后 1 题为开放表达题（isOpen=true，给一个参考范例）。`,
      '3. 细节题的参考答案尽量给简短标准答案；可接受的其他说法放进 acceptableAnswers。',
      '4. 每题附解析或作答提示。',
      `5. 难度：${diff}。尽量覆盖学生薄弱点：${weakText}。`,
      '',
      '只返回合法 JSON，不要 Markdown。结构：',
      '{ "task": { "title": "任务型阅读练习", "passage": "新短文正文", "questions": [ { "stem": "Wh- 问题", "isOpen": false, "referenceAnswer": "标准简答", "acceptableAnswers": ["其它说法"], "explanation": "定位/提示" }, { "stem": "开放题", "isOpen": true, "referenceAnswer": "参考范例约30词", "explanation": "作答思路" } ] } }',
      tail,
    ].join('\n');
  }

  if (kind === 'writing') {
    return [
      '你是英语陪练老师。学生刚做了"书面表达/作文"，请原创一道【新的书面表达题】：给出中文情境+写作要求，并附一篇优秀参考范文。',
      '要求：',
      '1. 给出一个贴近初中生活的写作情境（中文说明）。',
      '2. 列出 3-4 条明确的写作要求（要点提示）。',
      '3. 写一篇约 90-110 词的英文参考范文（符合该年级常见评分标准：要点齐全、语法准确、有连接词、有高级句式；小学段可相应缩短篇幅、降低句式难度）。',
      '4. 给出简短写作提示（结构/常用句型/易错点）。',
      `5. 难度：${diff}。`,
      '',
      '只返回合法 JSON，不要 Markdown。结构：',
      '{ "writing": { "prompt": "中文情境说明", "requirements": ["要求1","要求2","要求3"], "sampleEssay": "英文参考范文", "tips": "写作提示" } }',
      tail,
    ].join('\n');
  }

  // generic：同知识点新题（四选一）
  return [
    '你是英语陪练老师，要基于学生刚做过的题，现场出一组同类型、同主题的配套练习题。',
    '要求：',
    `1. 题型必须与学生原题一致（本次题型：${questionType}）。`,
    `2. 知识点围绕：${kpText}。`,
    `3. 共出 ${targetCount} 道，每题 4 个选项（A/B/C/D），并给出正确选项字母与解析。`,
    `4. 难度：${diff}；尽量覆盖学生薄弱知识点：${weakText}。`,
    '',
    '只返回合法 JSON，不要 Markdown。结构：',
    '{ "practiceQuestions": [ { "prompt": "题干", "options": [{"label":"A","text":"…"},{"label":"B","text":"…"},{"label":"C","text":"…"},{"label":"D","text":"…"}], "correctOption": "B", "difficulty": "basic", "explanation": "答案与解析" } ] }',
    tail,
  ].join('\n');
}

const SYSTEM_TEXT_BY_KIND: Record<PracticeKind, string> = {
  cloze: '你是英语完形填空出题助手。根据学生原题的主题与难度，原创新的完形填空。只返回合法 JSON，不要任何 Markdown。',
  reading: '你是英语阅读理解出题助手。原创新短文并配套四选一小题。只返回合法 JSON，不要任何 Markdown。',
  sentence: '你是英语"还原句子/五选四"出题助手。原创短文挖句并给出句子选项。只返回合法 JSON，不要任何 Markdown。',
  gapfill: '你是英语语篇填空出题助手。原创短文挖空（给词变形+盲填）。只返回合法 JSON，不要任何 Markdown。',
  task: '你是英语任务型阅读出题助手。原创短文并配套简答与开放题。只返回合法 JSON，不要任何 Markdown。',
  writing: '你是英语书面表达命题助手。给出写作情境、要求与参考范文。只返回合法 JSON，不要任何 Markdown。',
  generic: '你是英语题库出题助手。根据原题与题型生成同类型同主题练习。只返回合法 JSON，不要任何 Markdown。',
};

function normalizeSeedsByKind(kind: PracticeKind, parsed: Record<string, unknown>, difficultyHint?: DifficultyLevel): PracticeSeed[] {
  switch (kind) {
    case 'cloze': return normalizeClozeSeeds(parsed, difficultyHint);
    case 'reading': return normalizeReadingSeeds(parsed, difficultyHint);
    case 'sentence': return normalizeSentenceSeeds(parsed, difficultyHint);
    case 'gapfill': return normalizeGapfillSeeds(parsed, difficultyHint);
    case 'task': return normalizeTaskSeeds(parsed, difficultyHint);
    case 'writing': return normalizeWritingSeeds(parsed, difficultyHint);
    default: {
      const items = Array.isArray(parsed.practiceQuestions) ? (parsed.practiceQuestions as unknown[]) : [];
      return items.map(normalizePracticeItem).filter((s): s is PracticeSeed => s !== null);
    }
  }
}

async function requestPracticeGeneration(provider: string, apiKey: string, model: string, params: PracticeGenerationParams): Promise<PracticeSeed[]> {
  const url =
    provider === 'deepseek'
      ? 'https://api.deepseek.com/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';
  const kind = classifyPracticeType(params.questionType);
  const targetCount = params.targetCount ?? defaultCountForKind(kind);
  const systemText = SYSTEM_TEXT_BY_KIND[kind];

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
          { role: 'user', content: buildPracticePrompt(kind, params.originalQuestionText, params.questionType, params.knowledgePoints, targetCount, params.difficultyHint, params.weakPoints, buildStudentProfileClause(params)) },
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
    return normalizeSeedsByKind(kind, parsed, params.difficultyHint);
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
