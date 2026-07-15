# 自我进步型 Agent 落地实施 PRD

## 0. 文档定位

本文档不是重新设计产品，而是回答一个问题：

`从当前 mock 代码到真正能自我进步的 Agent，每一步具体改什么？`

当前项目已经有完整的设计文档（MVP 方案、自我进步设计、技术规格、策略分数规则），也有可运行的 demo 代码。但代码里 5 个核心环节都是占位实现：

| 环节 | 当前实现 | 问题 |
|------|---------|------|
| 题目分析 | 关键词匹配 (`includes('yesterday')`) | 不是真正理解题目 |
| 练习题生成 | 3 个硬编码题池共 18 道题 | 做几轮就重复了 |
| 策略调整 | 固定 if-else 规则 | 规则本身不会进化 |
| 数据存储 | 内存 Map | 重启即丢失 |
| 效果验证 | 无 | 不知道调整有没有用 |

本文档按 4 个阶段给出具体实施方案，每个阶段都能独立交付价值。

---

## 1. 目标定义

### 1.1 什么叫"真正自我进步"

当前代码的"进步"是：根据学生行为调整 3 个分数，再根据分数选策略。

真正的自我进步需要多两层：

- **效果回溯**：调完策略后，要能回答"这个调整到底有没有让学生学得更好"
- **策略进化**：如果发现某种策略对某类学生效果差，系统要能自动调整规则本身，而不只是调参数

### 1.2 分阶段目标

| 阶段 | 目标 | 完成标志 |
|------|------|---------|
| Phase 1 | 把 mock 换成真实能力 | 题目分析和出题由 LLM 驱动，不再是关键词匹配 |
| Phase 2 | 数据持久化 | 接 PostgreSQL，重启不丢数据 |
| Phase 3 | 策略效果追踪 | 能回答"上次调策略有没有效果" |
| Phase 4 | 策略自进化 | 系统能自动发现并修正低效规则 |

---

## 2. Phase 1：用 LLM 替换 mock 能力

### 2.1 要解决什么

当前 `analysisMock.ts` 的 `analyzeQuestion` 是关键词匹配，`generatePracticeSet` 是从固定池子抽题。这两个是"陪练 Agent"最核心的能力，必须换成真实的。

### 2.2 题目分析：替换 analyzeQuestion

#### 当前代码

```ts
// analysisMock.ts
export function analyzeQuestion(questionText: string, studentComment?: string): MockAnalysisResult {
  const text = `${questionText} ${studentComment ?? ''}`.toLowerCase();
  if (text.includes('yesterday') || text.includes('last ')) {
    return { questionType: '时态选择题', knowledgePoints: ['一般过去时', ...], ... };
  }
  // ...更多关键词匹配
}
```

#### 改成什么

新建 `src/llm/questionAnalyzer.ts`，用 LLM 做题目分析：

```ts
import { StudentStrategyProfile } from '../strategy-engine/types.js';

export interface AnalysisRequest {
  questionText: string;
  imageUrl?: string;
  studentComment?: string;
  studentProfile: StudentStrategyProfile;  // 关键：把学生画像传进去
  recentWeakPoints: string[];              // 关键：把薄弱点传进去
}

export interface AnalysisResult {
  questionType: string;
  knowledgePoints: string[];
  difficulty: 'basic' | 'medium' | 'advanced';
  likelyStuckPoints: string[];
  explanationContent: {
    guidedQuestions: string[];
    hints: string[];
    fullSolutionSteps: string[];
    finalAnswer: string;
  };
}

export async function analyzeQuestionWithLLM(req: AnalysisRequest): Promise<AnalysisResult> {
  const prompt = buildAnalysisPrompt(req);
  const raw = await callLLM(prompt);
  return parseAnalysisResult(raw);
}
```

#### Prompt 设计要点

```
你是一个初三英语错题陪练老师。请分析以下题目：

【题目】{questionText}
【学生补充】{studentComment}
【学生最近薄弱点】{recentWeakPoints}
【学生当前适合的讲解风格】{preferredExplanationStyle}

请输出 JSON，包含：
1. questionType: 题型分类
2. knowledgePoints: 涉及的知识点（数组）
3. difficulty: basic / medium / advanced
4. likelyStuckPoints: 这个学生可能在哪卡住（数组）
5. explanationContent:
   - guidedQuestions: 2-3 个启发式提问（如果学生适合 guided 风格）
   - hints: 1-2 个关键提示
   - fullSolutionSteps: 完整解题步骤
   - finalAnswer: 一句话总结

约束：
- guidedQuestions 的数量根据 preferredExplanationStyle 调整
  - guided: 3 个提问
  - stepwise: 1 个提问 + 更详细的步骤
  - direct: 0 个提问，直接给步骤
- likelyStuckPoints 要结合学生的薄弱点，优先标注他可能卡的地方
```

#### 关键变化

- 学生画像直接影响讲解输出（不只是影响练习题难度）
- 薄弱点参与分析，让讲解更有针对性
- 讲解风格不是后续才选的，而是在分析阶段就内化进输出

### 2.3 练习题生成：替换 generatePracticeSet

#### 当前代码

```ts
// analysisMock.ts
function buildPastTensePool(): PracticeSeed[] {
  return [ /* 6 道硬编码题 */ ];
}
function buildVocabularyPool(): PracticeSeed[] { /* 6 道 */ }
function buildGrammarPool(): PracticeSeed[] { /* 6 道 */ }
```

#### 改成什么

新建 `src/llm/questionGenerator.ts`：

```ts
export interface GenerationRequest {
  knowledgePoints: string[];
  difficultyPlan: DifficultyLevel[];    // 例如 ['basic', 'medium', 'advanced']
  studentWeakPoints: string[];
  seenPrompts: string[];                // 去重：已经做过的题
  studentLevel: string;
}

export interface GeneratedQuestion {
  prompt: string;
  options: { label: 'A'|'B'|'C'|'D'; text: string }[];
  correctOption: 'A'|'B'|'C'|'D';
  difficulty: DifficultyLevel;
  variantType: 'basic' | 'similar' | 'advanced';
  answerReference: string;
  explanation: string;
}

export async function generateQuestionsWithLLM(req: GenerationRequest): Promise<GeneratedQuestion[]> {
  // 一次生成 3 道，按 difficultyPlan 排列
}
```

#### Prompt 设计要点

```
请根据以下要求生成 3 道英语练习题：

【知识点】{knowledgePoints}
【难度序列】第1题 basic，第2题 medium，第3题 advanced
【学生薄弱点】{studentWeakPoints}
【已做过的题】{seenPrompts}（不要重复）

每道题输出 JSON：
- prompt: 题干
- options: 4 个选项
- correctOption: 正确答案
- difficulty: 难度
- explanation: 为什么选这个答案

约束：
- 第1题必须是基础题，考查核心知识点
- 第2题是同类变式，换一个语境
- 第3题是进阶题，可以结合两个知识点
- 如果学生薄弱点错题率高（wrongCount >= 3），第1题和第2题都给 basic
- 不要生成和"已做过的题"重复的题干
```

### 2.4 质量校验层

LLM 生成的题可能出错（答案标错、选项重复等），需要一个校验层：

```ts
// src/llm/questionValidator.ts
export function validateQuestion(q: GeneratedQuestion): { valid: boolean; issues: string[] } {
  const issues: string[] = [];

  // 1. 4 个选项不重复
  const texts = q.options.map(o => o.text);
  if (new Set(texts).size !== 4) issues.push('选项有重复');

  // 2. 正确答案在选项中
  if (!q.options.find(o => o.label === q.correctOption)) issues.push('正确答案不在选项中');

  // 3. 题干不为空
  if (!q.prompt || q.prompt.length < 5) issues.push('题干过短');

  // 4. 解析不为空
  if (!q.explanation || q.explanation.length < 5) issues.push('解析缺失');

  return { valid: issues.length === 0, issues };
}
```

如果校验不通过，自动重试一次（在 prompt 里附加修正指令）。

### 2.5 server.ts 改动

```ts
// Before
import { analyzeQuestion, generatePracticeSet } from './analysisMock.js';

// After
import { analyzeQuestionWithLLM } from './llm/questionAnalyzer.js';
import { generateQuestionsWithLLM } from './llm/questionGenerator.js';

// 路由里改成 async
app.post('/api/v1/question-analyses', async (req, res) => {
  // ...
  const strategy = store.getStrategyProfile(studentId);
  const weakPoints = store.getWeakPoints(studentId).map(w => w.knowledgePoint);

  const analysisResult = await analyzeQuestionWithLLM({
    questionText,
    studentComment,
    studentProfile: strategy,
    recentWeakPoints: weakPoints,
  });
  // ...
});
```

### 2.6 兼容策略：保留 mock 作为 fallback

如果 LLM 调用失败（超时、额度用完），降级回当前的 mock 逻辑：

```ts
export async function analyzeQuestionSafely(req: AnalysisRequest): Promise<AnalysisResult> {
  try {
    return await analyzeQuestionWithLLM(req);
  } catch (error) {
    console.warn('LLM 分析失败，降级到 mock:', error);
    return analyzeQuestion(req.questionText, req.studentComment); // 保留原 mock
  }
}
```

---

## 3. Phase 2：数据持久化

### 3.1 要解决什么

当前 `InMemoryDataStore` 是内存 Map，服务重启后所有学生数据、策略画像、练习记录全部丢失。SQL schema 已经写好了（`sql/junior3_agent_schema.sql`），但没有接。

### 3.2 实施方案

#### 新建 src/repo/ 目录，按实体拆分数据访问层

```
src/repo/
├── client.ts           → PostgreSQL 连接池
├── studentRepo.ts      → students + student_strategy_profiles
├── sessionRepo.ts      → sessions
├── analysisRepo.ts     → question_analyses
├── practiceRepo.ts     → practice_questions + practice_attempts
├── weakPointRepo.ts    → weak_points
├── eventRepo.ts        → explanation_events
└── strategyRepo.ts     → strategy_profiles + strategy_adjustment_logs
```

#### 关键：保持 store 接口不变

当前 `server.ts` 里所有调用都是 `store.xxx()` 形式。只需要把 `InMemoryDataStore` 换成 `PgDataStore`，实现相同的接口，路由代码不用改：

```ts
// src/dataStore.ts 新增接口定义
export interface DataStore {
  createStudent(input: ...): Student;
  getStudent(studentId: string): Student | undefined;
  createSession(input: ...): Session;
  // ... 所有当前 InMemoryDataStore 的方法
}

// 当前
export const store = new InMemoryDataStore();

// 改成（通过环境变量切换）
export const store: DataStore = process.env.DATABASE_URL
  ? new PgDataStore(process.env.DATABASE_URL)
  : new InMemoryDataStore();
```

这样开发时还能用内存模式快速调试，部署时接 PostgreSQL。

### 3.3 数据库迁移

```bash
# 初始化
psql $DATABASE_URL -f sql/junior3_agent_schema.sql

# 如果需要种子数据
psql $DATABASE_URL -f sql/question_bank_seed.sql
```

### 3.4 注意事项

- `practice_attempts` 表需要加一个 `processed` boolean 字段，对应当前内存版的 `processedAttemptIds` Set
- `weak_points` 表的 SQL schema 里已经有 `subject` 字段，但当前代码没用到（因为只有英语），迁移时注意兼容

---

## 4. Phase 3：策略效果追踪

### 4.1 要解决什么

当前策略引擎能调参数（3 个分数），但调完就完了——不知道这个调整到底有没有让学生学得更好。

设计文档里说的第 4 步"复盘原因"只是给了调整理由（reasons），不是效果验证。

### 4.2 新增数据结构

```sql
-- 策略效果追踪表
CREATE TABLE strategy_outcome_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  strategy_log_id UUID NOT NULL REFERENCES strategy_adjustment_logs(id),
  -- 调整前的表现
  before_correct_rate DECIMAL(5,2),
  before_avg_confidence VARCHAR(20),
  before_abandon_rate DECIMAL(5,2),
  -- 调整后下一轮的表现
  after_correct_rate DECIMAL(5,2),
  after_avg_confidence VARCHAR(20),
  after_abandon_rate DECIMAL(5,2),
  -- 判定
  outcome VARCHAR(20) NOT NULL DEFAULT 'pending',  -- improved / neutral / declined / pending
  measured_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

### 4.3 效果判定逻辑

在每次 `POST /api/v1/strategy/evaluate` 时，自动回填上一轮的 outcome：

```ts
// 在 evaluateStrategyUpdate 之前，先回填上一轮效果
function measureOutcome(previousLog: StrategyAdjustmentLog, currentAttempts: PracticeAttempt[]): StrategyOutcome {
  const beforeCorrectRate = previousLog.beforeStats?.correctRate ?? 0;
  const afterCorrectRate = calculateCorrectRate(currentAttempts);

  if (afterCorrectRate > beforeCorrectRate + 0.1) return 'improved';
  if (afterCorrectRate < beforeCorrectRate - 0.1) return 'declined';
  return 'neutral';
}
```

### 4.4 新增 API：策略效果看板

```
GET /api/v1/strategy/outcomes?studentId=xxx
```

返回该学生所有策略调整的效果追踪，让前端能展示"上次把难度降到 basic 后，你的正确率从 33% 提升到了 67%"。

### 4.5 产品感知

前端在策略画像区域新增一段：

```
上次调整：把起始难度从 medium 降回 basic
效果：本轮正确率 67%（上轮 33%）↑
```

这让学生真正感知到"系统在根据我的表现调整，而且调整是有依据的"。

---

## 5. Phase 4：策略自进化

### 5.1 要解决什么

当前规则是写死的：

```ts
// strategyEngine.ts
if (fullSolutionClicks >= 2) {
  score += 2;  // 这个 2 是人定的
}
```

问题是：这个阈值对不对？加 2 分合不合适？如果某个学生看 2 次完整解析后其实学得更好了，这个规则就是在帮倒忙。

### 5.2 方案 A：规则参数自动调优（推荐先做）

不改规则结构，只让阈值和分值能根据效果数据自动微调：

```ts
interface RuleParameter {
  name: string;           // 例如 'fullSolutionDependencyIncrement'
  currentValue: number;   // 当前是 2
  history: {
    value: number;
    outcome: 'improved' | 'neutral' | 'declined';
    timestamp: string;
  }[];
}

// 每周跑一次调优任务
function optimizeRuleParameters(): void {
  // 对于每个规则参数：
  // 1. 收集最近 N 次使用该参数值的策略调整及其 outcome
  // 2. 如果 outcome=declined 的比例超过 60%，尝试微调参数值
  // 3. 记录调整前后的效果对比
}
```

#### 具体例子

当前规则："连续看完整解析 >= 2 次 → 依赖分 +2"

如果数据发现：
- 触发这条规则的 100 次调整中，40 次 outcome=improved，55 次 neutral，5 次 declined
- 说明这条规则整体有效，保持

但如果发现：
- 30 次 improved，30 次 neutral，40 次 declined
- 说明阈值可能太高，尝试把 `>= 2` 改成 `>= 3`，观察下一周效果

### 5.3 方案 B：跨学生策略迁移

当积累了足够多学生数据后：

```ts
// 找出相似学生群体
function findSimilarStudents(studentId: string): string[] {
  const profile = store.getStrategyProfile(studentId);
  // 按分数特征聚类：
  // - 高依赖分 + 低提示吸收分 → "依赖型"群体
  // - 低依赖分 + 高提示吸收分 → "自主型"群体
  // - 高难度承受分 → "挑战型"群体
}

// 对相似群体，应用群体内效果最好的策略
function recommendStrategyFromPeers(studentId: string): StrategyDecision {
  const peers = findSimilarStudents(studentId);
  // 查找这群学生中 outcome=improved 比例最高的策略配置
  // 推荐给当前学生
}
```

### 5.4 方案 C：A/B 测试框架

对不确定的策略调整，随机分桶：

```ts
interface StrategyExperiment {
  id: string;
  name: string;                    // "依赖分阈值 2 vs 3"
  controlValue: any;               // 当前值
  experimentValue: any;            // 实验值
  trafficSplit: number;            // 0.5 表示 50/50
  studentIds: string[];            // 参与实验的学生
  status: 'running' | 'completed';
}
```

跑 2 周后对比两组的正确率、留存率，决定是否全量切换。

---

## 6. 技术架构变更总览

### 6.1 当前架构

```
前端 (index.html)
    ↓ fetch
Express 路由 (server.ts)
    ↓
内存存储 (dataStore.ts)
    ↓
Mock 分析 (analysisMock.ts) + 规则引擎 (strategyEngine.ts)
```

### 6.2 目标架构

```
前端 (index.html)
    ↓ fetch
Express 路由 (server.ts)
    ↓
数据访问层接口 (DataStore interface)
    ├── 内存实现 (InMemoryDataStore)     ← 开发用
    └── PostgreSQL 实现 (PgDataStore)    ← 部署用
    ↓
能力层
    ├── LLM 题目分析 (questionAnalyzer.ts)   ← Phase 1
    ├── LLM 出题 (questionGenerator.ts)       ← Phase 1
    ├── 质量校验 (questionValidator.ts)        ← Phase 1
    └── 规则引擎 (strategyEngine.ts)           ← 已有
    ↓
进化层
    ├── 效果追踪 (outcomeTracker.ts)           ← Phase 3
    ├── 参数调优 (parameterOptimizer.ts)       ← Phase 4
    └── 跨学生迁移 (peerStrategy.ts)           ← Phase 4
```

---

## 7. 实施优先级和时间规划

### 7.1 推荐顺序

```
Phase 1 (LLM 替换)  →  Phase 2 (持久化)  →  Phase 3 (效果追踪)  →  Phase 4 (自进化)
```

理由：
- Phase 1 是基础：没有真实分析和出题，后面的追踪和进化都没有意义
- Phase 2 是前提：没有持久化，Phase 3 的效果追踪数据攒不起来
- Phase 3 是桥梁：没有效果数据，Phase 4 的自进化无从谈起
- Phase 4 是目标：前 3 个阶段都做好了，自进化才有数据支撑

### 7.2 各阶段工作量估算

| 阶段 | 核心交付物 | 改动范围 |
|------|-----------|---------|
| Phase 1 | LLM 分析 + LLM 出题 + 校验 + 降级 | 新建 3 个文件，改 server.ts 2 个路由 |
| Phase 2 | PostgreSQL 数据访问层 | 新建 repo/ 目录 7 个文件，改 dataStore.ts |
| Phase 3 | 效果追踪表 + 判定逻辑 + API | 新建 1 张表，新建 1 个文件，改 1 个路由 |
| Phase 4 | 参数调优 + 跨学生迁移 | 新建 2-3 个文件，定时任务 |

### 7.3 可以并行的工作

- Phase 1 和 Phase 2 可以并行：LLM 替换和数据库接入互不依赖
- Phase 3 的数据结构设计可以提前到 Phase 2 一起做
- 前端改造（展示效果追踪、策略实验结果）可以跟 Phase 3/4 并行

---

## 8. 成功指标

### 8.1 Phase 1 验收标准

- [ ] 输入任意英语题（不限于含 yesterday 的），LLM 能正确识别题型和知识点
- [ ] 生成的练习题不重复（连续 5 轮不出现相同题干）
- [ ] 生成的题目通过质量校验（选项不重复、答案在选项中、有解析）
- [ ] LLM 失败时能自动降级到 mock，不影响用户使用

### 8.2 Phase 2 验收标准

- [ ] 服务重启后，学生数据和策略画像不丢失
- [ ] 开发环境仍可用内存模式（不连数据库也能跑）
- [ ] 所有现有 API 行为不变

### 8.3 Phase 3 验收标准

- [ ] 每次策略调整后，能记录"调整前正确率"和"调整后正确率"
- [ ] 能展示"上次调整的效果"（improved / neutral / declined）
- [ ] 前端能看到效果追踪信息

### 8.4 Phase 4 验收标准

- [ ] 系统能识别"低效规则"（触发后 declined 比例高的规则）
- [ ] 参数调优后，整体策略调整的 improved 比例有提升
- [ ] 跨学生策略推荐覆盖率 > 50%（至少一半学生能匹配到相似群体）

---

## 9. 风险和应对

### 9.1 LLM 成本和延迟

**风险**：每道题分析 + 生成 3 道练习题，需要 2 次 LLM 调用，成本和延迟可能较高。

**应对**：
- 分析和出题可以并行调用
- 出题一次生成 3 道，不分 3 次调用
- 对常见题型做缓存（同一知识点 + 同一难度的题，缓存 LLM 输出）
- 设置超时（5 秒），超时降级到 mock

### 9.2 LLM 输出不稳定

**风险**：LLM 生成的题可能格式不对、答案错误、难度不准。

**应对**：
- 用 structured output / function calling 强制 JSON 格式
- 质量校验层（Phase 1.4）拦截明显错误
- 对难度不准的问题：生成后用第二个轻量 LLM call 做难度评估

### 9.3 自进化的冷启动

**风险**：Phase 4 需要足够多的学生数据才能做策略迁移和参数调优，早期数据不够。

**应对**：
- Phase 4 的参数调优可以先在单个学生维度做（不需要跨学生）
- 跨学生迁移设置最低样本量门槛（相似群体 >= 5 人才开始推荐）
- 冷启动期间用当前固定规则兜底

---

## 10. 总结

当前项目的自我进步骨架是好的——5 步闭环、3 个分数、策略调整日志都有了。缺的是：

1. **真实能力**：把关键词匹配和硬编码题库换成 LLM（Phase 1）
2. **记忆**：把内存存储换成 PostgreSQL（Phase 2）
3. **反馈**：加上效果追踪，知道调整有没有用（Phase 3）
4. **进化**：让规则本身根据效果数据自调整（Phase 4）

前两个阶段是工程活，后两个阶段是算法活。建议先把前两个阶段做完，拿到真实使用数据后，再决定 Phase 3 和 4 用规则还是用 ML。
