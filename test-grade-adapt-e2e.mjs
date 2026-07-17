// 确定性测试：验证「内容适龄」——生成新题时把学生年级/水平/教材注入 prompt，
// 且 system 提示不再写死"中考英语"。
// 运行：node --import tsx test-grade-adapt-e2e.mjs
import { generatePracticeQuestions } from './src/analysisService.ts';

let captured = null;
globalThis.fetch = async (url, opts) => {
  captured = { url, body: JSON.parse(opts.body) };
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              practiceQuestions: [
                {
                  prompt: 'Sample question',
                  options: [
                    { label: 'A', text: 'a' },
                    { label: 'B', text: 'b' },
                    { label: 'C', text: 'c' },
                    { label: 'D', text: 'd' },
                  ],
                  correctOption: 'B',
                  explanation: 'x',
                },
              ],
            }),
          },
        },
      ],
    }),
  };
};

process.env.LLM_PROVIDER = 'openai';
process.env.OPENAI_API_KEY = 'test-key';
process.env.OPENAI_MODEL = 'gpt-test';

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    console.error('captured body:', JSON.stringify(captured?.body?.messages ?? null, null, 2));
    process.exit(1);
  }
  console.log('  ok -', msg);
}

// 用例1：小学五年级 + 基础 + 人教版
captured = null;
const seeds1 = await generatePracticeQuestions({
  questionType: 'single_choice',
  knowledgePoints: ['时态'],
  originalQuestionText: '原文材料',
  studentGrade: '小学五年级',
  studentLevel: '基础',
  textbookVersion: '人教版',
});
assert(seeds1.length === 1, '用例1 返回 1 道题');
const sys1 = captured.body.messages.find((m) => m.role === 'system').content;
const user1 = captured.body.messages.find((m) => m.role === 'user').content;
assert(!sys1.includes('中考英语'), '用例1 system 提示不含"中考英语"');
assert(user1.includes('【年级适配要求】'), '用例1 user prompt 含年级适配约束');
assert(user1.includes('学生年级：小学五年级'), '用例1 注入年级=小学五年级');
assert(user1.includes('英语水平：基础'), '用例1 注入水平=基础');
assert(user1.includes('教材版本：人教版'), '用例1 注入教材=人教版');

// 用例2：不传年级 →  fallback 到"未指定（按初中处理）"
captured = null;
await generatePracticeQuestions({
  questionType: 'single_choice',
  knowledgePoints: ['时态'],
  originalQuestionText: '原文材料',
});
const user2 = captured.body.messages.find((m) => m.role === 'user').content;
assert(user2.includes('未指定（按初中处理）'), '用例2 缺省年级 fallback 到初中');

// 用例3：高考 + 较强
captured = null;
await generatePracticeQuestions({
  questionType: 'single_choice',
  knowledgePoints: ['虚拟语气'],
  originalQuestionText: '原文材料',
  studentGrade: '高考',
  studentLevel: '较强',
  textbookVersion: '外研版',
});
const user3 = captured.body.messages.find((m) => m.role === 'user').content;
assert(user3.includes('学生年级：高考'), '用例3 注入年级=高考');
assert(user3.includes('英语水平：较强'), '用例3 注入水平=较强');
assert(user3.includes('教材版本：外研版'), '用例3 注入教材=外研版');

console.log('PASS: 内容适龄 —— 年级/水平/教材 已注入生成 prompt，system 不再写死中考');
