# 初三学习 Agent 技术规格说明

## 0. 设计前提：按“可用功能”建设，不按“展示能力”建设

本项目第一阶段的目标，不是做一个只会输出讲解文本的能力接口，也不是做一个可分享的题目页面，而是做成产品中一个能稳定被学生使用的功能模块。

因此技术设计必须服务以下目标：

1. 有清晰功能入口
2. 有完整状态流转
3. 有可持续记录的数据结构
4. 有可以重复进入的用户路径
5. 有前后端配合的交互闭环

研发上要避免两种误区：

1. 只做一个 `ask AI` 接口
2. 只返回一段讲题文本，不承接后续练习和追踪

## 1. 文档目标

本文档用于把 MVP 产品方案继续落地为可研发实现的技术规格，范围包括：

1. 核心数据表设计
2. API 接口设计
3. Agent 工作流定义
4. 状态流转与实现建议

适用范围：

`初三数学错题陪练 Agent` 第一阶段 MVP

## 2. MVP 核心能力边界

当前版本只覆盖以下闭环：

1. 学生录入基础信息
2. 学生上传题目文本或题目图片
3. 系统识别题目并输出知识点、难度、讲解内容
4. 系统生成同类题
5. 学生反馈是否掌握
6. 系统记录错题与薄弱点

这 6 步必须构成一个真正可执行的产品功能链路，而不是分散在多个无关联页面里。

不在本期范围：

1. 全学科支持
2. 复杂班级管理
3. 家长端和老师端
4. 长周期排课系统

## 3. 功能模块定义

第一版建议把前台功能名直接定义为：

`错题陪练`

它在系统中的功能定位：

1. 一个独立入口模块
2. 一个完整陪练流程容器
3. 一个薄弱点数据采集入口
4. 后续学习计划模块的数据来源

推荐前端模块拆分：

1. `上传题目模块`
2. `讲题互动模块`
3. `同类题练习模块`
4. `结果反馈模块`
5. `历史薄弱点模块`

## 4. 核心实体关系

```mermaid
erDiagram
    STUDENTS ||--o{ SESSIONS : has
    STUDENTS ||--o{ WRONG_QUESTIONS : has
    STUDENTS ||--o{ WEAK_POINTS : has
    STUDENTS ||--o{ DAILY_FEEDBACKS : has
    SESSIONS ||--o{ QUESTION_ANALYSES : contains
    QUESTION_ANALYSES ||--o{ PRACTICE_QUESTIONS : generates
    QUESTION_ANALYSES ||--o{ PRACTICE_ATTEMPTS : receives
```

## 5. 功能状态流转

作为“可用功能”，需要明确状态而不是只看接口调用。

建议定义一次错题陪练会话的状态机：

```text
created
-> question_uploaded
-> analyzed
-> guiding
-> full_explained
-> practice_generated
-> practicing
-> completed
```

说明：

- `created`：进入功能页，建立会话
- `question_uploaded`：题目已提交
- `analyzed`：知识点和难度已分析
- `guiding`：正在进行引导式讲解
- `full_explained`：已展示完整解析
- `practice_generated`：同类题已生成
- `practicing`：学生正在做巩固题
- `completed`：本轮陪练结束

建议允许中断恢复：

- 学生离开后再次进入，可恢复最近一个 `active session`
- 若停留在 `practice_generated` 或 `practicing`，优先回到练习环节

## 6. 数据表设计

以下设计以 PostgreSQL 为默认数据库。

### 4.1 students

用于存储学生画像。

```sql
CREATE TABLE students (
  id UUID PRIMARY KEY,
  name VARCHAR(50),
  grade VARCHAR(20) NOT NULL DEFAULT '初三',
  region VARCHAR(50),
  textbook_version VARCHAR(50),
  math_level VARCHAR(20),
  target_score INT,
  daily_study_minutes INT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

字段说明：

- `name`：学生昵称，可为空
- `textbook_version`：教材版本，如人教版、北师大版
- `math_level`：基础水平，如基础、一般、较强

### 4.2 student_subject_profiles

用于按学科记录学生能力情况。虽然 MVP 主打数学，但保留后续扩展空间。

```sql
CREATE TABLE student_subject_profiles (
  id UUID PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES students(id),
  subject VARCHAR(20) NOT NULL,
  level VARCHAR(20),
  recent_score DECIMAL(5,2),
  target_score DECIMAL(5,2),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

### 6.3 sessions

用于记录一次完整的陪练会话。

```sql
CREATE TABLE sessions (
  id UUID PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES students(id),
  session_type VARCHAR(30) NOT NULL,
  source_type VARCHAR(20) NOT NULL,
  current_stage VARCHAR(30) NOT NULL DEFAULT 'created',
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

建议枚举：

- `session_type`：`wrong_question_tutoring`
- `source_type`：`text` / `image`
- `current_stage`：功能当前执行阶段
- `status`：`active` / `completed`

### 6.4 question_analyses

用于保存单道题目的分析结果。

```sql
CREATE TABLE question_analyses (
  id UUID PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES sessions(id),
  student_id UUID NOT NULL REFERENCES students(id),
  subject VARCHAR(20) NOT NULL DEFAULT '数学',
  original_question_text TEXT,
  original_image_url TEXT,
  normalized_question_text TEXT,
  question_type VARCHAR(50),
  knowledge_points JSONB NOT NULL DEFAULT '[]',
  difficulty VARCHAR(20),
  likely_stuck_points JSONB NOT NULL DEFAULT '[]',
  explanation_stage VARCHAR(20) NOT NULL DEFAULT 'guided',
  explanation_content JSONB NOT NULL,
  answer_reference JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

字段说明：

- `knowledge_points`：数组，如 `["二次函数", "待定系数法"]`
- `likely_stuck_points`：数组，如 `["不会列函数关系式", "图像性质不熟"]`
- `explanation_content`：结构化讲解内容
- `answer_reference`：标准答案、步骤答案、关键结论

### 6.5 practice_questions

用于保存系统生成的同类练习题。

```sql
CREATE TABLE practice_questions (
  id UUID PRIMARY KEY,
  analysis_id UUID NOT NULL REFERENCES question_analyses(id),
  student_id UUID NOT NULL REFERENCES students(id),
  question_text TEXT NOT NULL,
  difficulty VARCHAR(20),
  variant_type VARCHAR(30),
  answer_reference JSONB,
  explanation JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

建议枚举：

- `variant_type`：`basic` / `similar` / `advanced`

### 6.6 practice_attempts

用于记录学生对同类题的作答情况。

```sql
CREATE TABLE practice_attempts (
  id UUID PRIMARY KEY,
  practice_question_id UUID NOT NULL REFERENCES practice_questions(id),
  student_id UUID NOT NULL REFERENCES students(id),
  answer_text TEXT,
  result VARCHAR(20) NOT NULL,
  confidence_level VARCHAR(20),
  submitted_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

建议枚举：

- `result`：`correct` / `incorrect` / `partial`
- `confidence_level`：`low` / `medium` / `high`

### 6.7 wrong_questions

用于错题归档与后续复盘。

```sql
CREATE TABLE wrong_questions (
  id UUID PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES students(id),
  analysis_id UUID NOT NULL REFERENCES question_analyses(id),
  primary_knowledge_point VARCHAR(100) NOT NULL,
  error_reason VARCHAR(100),
  retry_result VARCHAR(20),
  is_repeated BOOLEAN NOT NULL DEFAULT FALSE,
  mastery_status VARCHAR(20) NOT NULL DEFAULT 'weak',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

建议枚举：

- `error_reason`：`审题不清` / `公式不熟` / `计算失误` / `思路中断`
- `mastery_status`：`weak` / `improving` / `mastered`

### 6.8 weak_points

用于聚合学生长期薄弱点。

```sql
CREATE TABLE weak_points (
  id UUID PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES students(id),
  knowledge_point VARCHAR(100) NOT NULL,
  subject VARCHAR(20) NOT NULL DEFAULT '数学',
  wrong_count INT NOT NULL DEFAULT 0,
  practice_count INT NOT NULL DEFAULT 0,
  correct_count INT NOT NULL DEFAULT 0,
  mastery_level VARCHAR(20) NOT NULL DEFAULT 'low',
  last_wrong_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(student_id, subject, knowledge_point)
);
```

### 6.9 daily_feedbacks

用于记录学生每日完成状态。

```sql
CREATE TABLE daily_feedbacks (
  id UUID PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES students(id),
  study_date DATE NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  completed_question_count INT NOT NULL DEFAULT 0,
  unresolved_question_count INT NOT NULL DEFAULT 0,
  note TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(student_id, study_date)
);
```

## 7. 前端功能需要的额外结构

如果这是一个产品功能，后端返回值要支持前端直接渲染状态，而不只是吐文本。

建议接口增加这些字段：

1. `sessionStage`
2. `nextAction`
3. `actionOptions`
4. `progressPercent`
5. `canResume`

示例：

```json
{
  "sessionStage": "guiding",
  "nextAction": "show_hint",
  "actionOptions": [
    "ask_where_stuck",
    "show_hint",
    "show_full_solution"
  ],
  "progressPercent": 40,
  "canResume": true
}
```

## 8. 结构化 JSON 设计

### 8.1 explanation_content

```json
{
  "knowledgePointSummary": "这道题主要考查二次函数图像与顶点性质",
  "studentFriendlySummary": "关键是先看函数图像开口方向，再找顶点和对称轴",
  "guidedQuestions": [
    "你能先判断这个函数图像是开口向上还是向下吗？",
    "题目里哪个条件可以帮你找到顶点坐标？"
  ],
  "hints": [
    "先把函数式整理成顶点式",
    "顶点式能直接看出顶点坐标"
  ],
  "fullSolutionSteps": [
    "先将原式配方，化成顶点式",
    "根据顶点式读出顶点坐标",
    "结合题目条件完成求解"
  ],
  "finalAnswer": "x=2"
}
```

### 8.2 answer_reference

```json
{
  "finalAnswer": "x=2",
  "keySteps": [
    "配方",
    "读取顶点",
    "代入条件"
  ],
  "standardExplanation": "先化为顶点式，再利用顶点性质求解。"
}
```

## 9. API 设计

接口风格建议：

- Base URL：`/api/v1`
- 返回格式统一 JSON
- 鉴权方式：MVP 可先用简单 token 或测试用户态

统一返回结构：

```json
{
  "code": 0,
  "message": "ok",
  "data": {}
}
```

### 6.1 创建学生档案

`POST /api/v1/students`

请求体：

```json
{
  "name": "小林",
  "grade": "初三",
  "region": "上海",
  "textbookVersion": "人教版",
  "mathLevel": "一般",
  "targetScore": 110,
  "dailyStudyMinutes": 60
}
```

响应体：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "studentId": "uuid"
  }
}
```

### 6.2 获取学生画像

`GET /api/v1/students/{studentId}`

返回学生基础信息、科目情况、薄弱点概览。

### 6.3 更新学生画像

`PATCH /api/v1/students/{studentId}`

用于修改目标分数、教材版本、可学习时长等。

### 9.4 创建陪练会话

`POST /api/v1/sessions`

请求体：

```json
{
  "studentId": "uuid",
  "sessionType": "wrong_question_tutoring",
  "sourceType": "image"
}
```

响应体：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "sessionId": "uuid",
    "status": "active",
    "currentStage": "created"
  }
}
```

### 9.5 提交题目并分析

`POST /api/v1/question-analyses`

请求体：

```json
{
  "studentId": "uuid",
  "sessionId": "uuid",
  "questionText": "已知二次函数...",
  "imageUrl": "https://example.com/question.png",
  "studentComment": "我不会列式"
}
```

响应体：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "analysisId": "uuid",
    "sessionStage": "guiding",
    "subject": "数学",
    "questionType": "二次函数应用题",
    "knowledgePoints": ["二次函数", "顶点式"],
    "difficulty": "medium",
    "likelyStuckPoints": ["不会列函数关系式"],
    "nextAction": "ask_where_stuck",
    "actionOptions": [
      "ask_where_stuck",
      "show_hint",
      "show_full_solution"
    ],
    "explanation": {
      "guidedQuestions": [
        "题目中的哪两个量存在函数关系？"
      ],
      "hints": [
        "先设出自变量，再找因变量和它的关系"
      ],
      "fullSolutionSteps": [
        "设自变量",
        "列函数式",
        "化简求最值"
      ]
    }
  }
}
```

### 9.6 获取题目分析详情

`GET /api/v1/question-analyses/{analysisId}`

用于前端回显完整讲解内容。

### 9.7 生成同类题

`POST /api/v1/practice-questions/generate`

请求体：

```json
{
  "studentId": "uuid",
  "analysisId": "uuid",
  "count": 3
}
```

响应体：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "questions": [
      {
        "practiceQuestionId": "uuid-1",
        "difficulty": "basic",
        "variantType": "basic",
        "questionText": "抛物线 y=x2-4x+3 的顶点坐标是？"
      },
      {
        "practiceQuestionId": "uuid-2",
        "difficulty": "basic",
        "variantType": "similar",
        "questionText": "已知..."
      }
    ]
  }
}
```

### 9.8 提交同类题作答结果

`POST /api/v1/practice-attempts`

请求体：

```json
{
  "practiceQuestionId": "uuid",
  "studentId": "uuid",
  "answerText": "顶点是(2,-1)",
  "result": "correct",
  "confidenceLevel": "medium"
}
```

响应体：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "recorded": true,
    "sessionStage": "practicing"
  }
}
```

### 9.9 记录错题复盘结果

`POST /api/v1/wrong-questions`

请求体：

```json
{
  "studentId": "uuid",
  "analysisId": "uuid",
  "primaryKnowledgePoint": "二次函数",
  "errorReason": "不会列式",
  "retryResult": "correct"
}
```

### 9.10 获取学生薄弱点列表

`GET /api/v1/students/{studentId}/weak-points`

响应示例：

```json
{
  "code": 0,
  "message": "ok",
  "data": [
    {
      "knowledgePoint": "二次函数",
      "wrongCount": 6,
      "practiceCount": 8,
      "correctCount": 4,
      "masteryLevel": "low"
    }
  ]
}
```

### 9.11 提交每日学习反馈

`POST /api/v1/daily-feedbacks`

请求体：

```json
{
  "studentId": "uuid",
  "studyDate": "2026-07-14",
  "completed": true,
  "completedQuestionCount": 4,
  "unresolvedQuestionCount": 1,
  "note": "二次函数还是容易错"
}
```

### 9.12 获取学习概览

`GET /api/v1/students/{studentId}/dashboard`

返回内容建议包含：

1. 最近 7 天练习次数
2. 最近 7 天错题数量
3. 当前 Top 5 薄弱点
4. 最近一次练习主题
5. 下一步建议

### 9.13 获取当前可恢复会话

`GET /api/v1/students/{studentId}/active-session`

用途：

- 学生再次进入功能页时恢复上次未完成流程

响应示例：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "sessionId": "uuid",
    "currentStage": "practice_generated",
    "canResume": true,
    "lastAnalysisId": "uuid"
  }
}
```

### 9.14 推进会话动作

`POST /api/v1/sessions/{sessionId}/actions`

这个接口用于处理前端按钮动作，而不是每次都重新自由输入。

请求体：

```json
{
  "action": "show_full_solution"
}
```

建议动作枚举：

- `ask_where_stuck`
- `show_hint`
- `show_full_solution`
- `generate_practice`
- `complete_session`

这样做的好处是前端功能更稳定，状态更容易控。

## 10. Agent 工作流设计

### 10.1 题目讲解工作流

```mermaid
flowchart TD
    A["接收题目文本或图片"] --> B["OCR/文本清洗"]
    B --> C["题目分类"]
    C --> D["知识点识别"]
    D --> E["结合学生历史薄弱点做归因"]
    E --> F["生成引导式讲解"]
    F --> G["生成完整解析"]
    G --> H["生成同类题"]
    H --> I["记录错题与学习结果"]
```

### 10.2 决策逻辑

讲题 Agent 可采用以下简单规则：

1. 若学生明确说“完全不会”，先给 2 个启发式问题 + 1 个思路提示
2. 若学生说明“卡在某一步”，优先围绕该步骤解释
3. 若学生两轮后仍无法推进，输出完整解析
4. 完整解析后必须生成同类题
5. 若同类题继续错误，则提升该知识点的薄弱等级

## 11. 前端页面建议

如果按“功能”来做，前端最少需要 3 个页面或视图态：

1. `错题陪练首页`
   - 上传题目
   - 展示最近一次未完成学习

2. `陪练过程页`
   - 讲题分步展示
   - 提示按钮
   - 完整解析
   - 同类题切换

3. `学习结果页`
   - 本次掌握情况
   - 错题已记录提示
   - 继续练相同知识点入口
   - 返回首页入口

## 12. 服务拆分建议

MVP 阶段可先做单体服务，模块内聚：

1. `student-service`
   - 学生画像
   - 薄弱点统计

2. `analysis-service`
   - OCR 结果接收
   - 题目识别
   - 知识点判断

3. `agent-service`
   - Prompt 编排
   - 讲题生成
   - 同类题生成

4. `tracking-service`
   - 错题记录
   - 练习结果入库
   - 仪表盘统计

如果团队人少，可以都先放在一个后端项目内，用模块划分代替微服务拆分。

## 13. 后端目录建议

如果用 Next.js API 或 NestJS，推荐先按领域组织：

```text
src/
  modules/
    students/
    sessions/
    analyses/
    practice/
    wrong-questions/
    weak-points/
    dashboard/
  shared/
    llm/
    ocr/
    db/
    utils/
```

## 14. 风险与校验建议

教育场景要重点控制以下风险：

1. 知识点分类错误
2. 题目解析步骤不严谨
3. 同类题生成难度失控
4. 错因归纳过于武断

建议增加以下校验策略：

1. 题目分析结果结构化输出
2. 关键答案字段和标准答案字段分离
3. 重要数学题型接入规则模板校验
4. 对高频题型进行人工抽样验收

## 15. 第一版研发顺序

建议按这个顺序实施：

1. 建表：`students`、`sessions`、`question_analyses`、`practice_questions`
2. 完成功能状态机与可恢复会话
3. 打通题目提交和讲题接口
4. 接入同类题生成
5. 落库 `wrong_questions` 与 `weak_points`
6. 补仪表盘接口

## 16. 下一步可直接进入开发的内容

基于本规格，下一步最适合继续产出的内容有：

1. `PostgreSQL 建表 SQL 文件`
2. `OpenAPI / Swagger 草案`
3. `前端页面流程图`
4. `NestJS 或 Next.js API 项目骨架`

如果要尽快开始写代码，建议先产出第 1 和第 4 项。
