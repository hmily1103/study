# 策略引擎说明

这个目录提供的是“自我进步型错题陪练 Agent”的最小策略引擎骨架。

## 目标

它不是训练模型，而是根据学生行为和练习结果，动态调整：

1. 讲解方式
2. 起始练习难度
3. 提示容忍度

## 当前已落的规则

1. 连续查看完整解析，提高完整解析依赖分
2. 看提示后做对题，提高提示吸收分
3. 进阶题错误过多，降低难度承受分
4. 重复薄弱点优先回到基础题

## 推荐接入方式

在每次一次会话完成后：

1. 收集 `explanation_events`
2. 收集本轮 `practice_attempts`
3. 查询当前 `student_strategy_profiles`
4. 调用 `evaluateStrategyUpdate`
5. 保存新的画像和 `strategy_adjustment_logs`

## 典型伪流程

```ts
const decision = evaluateStrategyUpdate({
  profile,
  events,
  attempts,
  weakPoint,
});

await saveStudentStrategyProfile(studentId, decision);
await saveStrategyAdjustmentLog(studentId, oldProfile, decision);
```

## 下一步建议

1. 把这套逻辑封成后端 service
2. 接到 `POST /practice-attempts` 后自动触发
3. 下一次 `question-analyses` 生成前读取画像参与 Prompt
