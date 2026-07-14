# 本地运行说明

## 1. 安装依赖

```powershell
npm install
```

## 2. 启动服务

开发模式：

```powershell
npm run dev
```

普通启动：

```powershell
npm start
```

默认端口：

`http://localhost:3000`

健康检查：

`GET http://localhost:3000/health`

## 3. 这是个什么服务

这是一个可运行的最小后端 Demo，已经包含：

1. 创建学生
2. 创建陪练会话
3. 提交题目分析
4. 生成同类题
5. 记录讲解事件
6. 提交做题结果
7. 触发策略更新
8. 查看学生策略画像变化

当前使用的是：

- `内存数据存储`
- `模拟题目分析`
- `规则型自我进步策略引擎`

所以它适合做演示、联调、验证思路，还不是生产版本。

## 4. 最短演示流程

### 第一步：创建学生

```powershell
curl -Method POST http://localhost:3000/api/v1/students `
  -Headers @{ "Content-Type" = "application/json" } `
  -Body '{"name":"小林","targetScore":110,"dailyStudyMinutes":60}'
```

记下返回的 `studentId`。

### 第二步：创建会话

```powershell
curl -Method POST http://localhost:3000/api/v1/sessions `
  -Headers @{ "Content-Type" = "application/json" } `
  -Body '{"studentId":"替换成studentId","sessionType":"wrong_question_tutoring","sourceType":"text"}'
```

记下返回的 `sessionId`。

### 第三步：提交题目

```powershell
curl -Method POST http://localhost:3000/api/v1/question-analyses `
  -Headers @{ "Content-Type" = "application/json" } `
  -Body '{"studentId":"替换成studentId","sessionId":"替换成sessionId","questionText":"已知二次函数 y=x^2-4x+3，求顶点坐标","studentComment":"我不会列式"}'
```

记下返回的 `analysisId`。

### 第四步：记录“看了完整解析”

```powershell
curl -Method POST http://localhost:3000/api/v1/explanation-events `
  -Headers @{ "Content-Type" = "application/json" } `
  -Body '{"studentId":"替换成studentId","sessionId":"替换成sessionId","analysisId":"替换成analysisId","eventType":"clicked_full_solution"}'
```

### 第五步：生成同类题

```powershell
curl -Method POST http://localhost:3000/api/v1/practice-questions/generate `
  -Headers @{ "Content-Type" = "application/json" } `
  -Body '{"studentId":"替换成studentId","analysisId":"替换成analysisId"}'
```

记下返回的 `practiceQuestionId`。

### 第六步：提交练习结果

```powershell
curl -Method POST http://localhost:3000/api/v1/practice-attempts `
  -Headers @{ "Content-Type" = "application/json" } `
  -Body '{"studentId":"替换成studentId","practiceQuestionId":"替换成practiceQuestionId","answerText":"不会","result":"incorrect","confidenceLevel":"low"}'
```

### 第七步：触发策略更新

```powershell
curl -Method POST http://localhost:3000/api/v1/strategy/evaluate `
  -Headers @{ "Content-Type" = "application/json" } `
  -Body '{"studentId":"替换成studentId","analysisId":"替换成analysisId"}'
```

### 第八步：查看策略画像

```powershell
curl http://localhost:3000/api/v1/students/替换成studentId/strategy-profile
```

## 5. 怎么证明它在“自我进步”

你可以连续做两轮不同操作，然后对比策略画像：

### 情况 A：连续看完整解析且做题错误

预期变化：

- `fullSolutionDependencyScore` 上升
- `preferredExplanationStyle` 更偏 `stepwise` 或 `direct`
- `preferredDifficultyStart` 更偏 `basic`

### 情况 B：只看提示就做对题

预期变化：

- `hintAbsorptionScore` 上升
- `preferredExplanationStyle` 更偏 `guided`
- `preferredDifficultyStart` 可能提升到 `medium`

这就能证明：

它不是固定回答，而是在根据历史结果调整下一次策略。
