# English Practice Agent Demo

一个英语陪跑 Agent Demo，当前聚焦在：

`出题 -> 作答 -> 反馈 -> 策略调整`

这版把方向从数学切到英语，目的是先做一个更容易快速验证的学习功能。英语题可以直接生成，学生可以马上作答，系统也能更快给出反馈并更新策略。

## 当前能做什么

- 创建学生画像
- 发起一轮英语陪练
- 输入一道英语题或一个薄弱点
- 生成讲解和同类练习题
- 记录学生是“先看提示”还是“直接看完整解析”
- 记录练习做对或做错
- 更新策略画像
- 在页面中查看 Agent 如何调整下次讲解方式

## 本地运行

```bash
npm install
npm run dev
```

打开：

```text
http://localhost:3000/
```

健康检查：

```text
http://localhost:3000/health
```

## 当前页面体验

页面里可以直接操作：

1. 创建学生
2. 创建陪练会话
3. 输入英语题或薄弱点
4. 点击分析并讲解
5. 记录“看提示”或“看完整解析”
6. 生成练习题
7. 模拟做对或做错
8. 查看策略画像变化

## 核心文件

- [src/server.ts](src/server.ts)
- [src/analysisMock.ts](src/analysisMock.ts)
- [src/strategy-engine/strategyEngine.ts](src/strategy-engine/strategyEngine.ts)
- [public/index.html](public/index.html)

## 自我进步是怎么实现的

当前不是训练模型，而是通过规则更新策略画像：

- `fullSolutionDependencyScore`
- `hintAbsorptionScore`
- `difficultyReadinessScore`

然后根据这些分数，调整：

- 下次更偏提示式讲解，还是更偏直接讲解
- 下次练习从基础题开始，还是可以提高一点难度

## 当前技术方案

- Node.js
- Express
- TypeScript
- In-memory store
- Rule-based strategy engine

## 适合继续扩展的方向

1. 接入真实英语题库
2. 增加词汇、语法、阅读三个独立模块
3. 把当前 mock 讲解替换成真实模型调用
4. 增加学生历史记录和回顾练习

## 说明

这个仓库现在更像一个可以演示和验证方向的本地原型，不是最终生产版本，但已经具备了一个完整的英语陪练最小闭环。
