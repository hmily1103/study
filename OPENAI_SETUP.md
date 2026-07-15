# OpenAI 接入说明

这个项目现在已经支持“大模型优先、mock 兜底”的题目分析流程。

工作方式：

- 如果同时配置了 `OPENAI_API_KEY` 和 `OPENAI_MODEL`
  - `/api/v1/question-analyses` 会优先调用 OpenAI 接口分析题目
- 如果没有配置，或者接口调用失败
  - 会自动回退到原来的 `analysisMock.ts`

## 1. 配置环境变量

可参考：

- [.env.example](D:/workbuddy/study/.env.example)

Windows PowerShell 临时设置示例：

```powershell
$env:OPENAI_API_KEY="your_openai_api_key"
$env:OPENAI_MODEL="your_model_id"
npm start
```

## 2. 当前接入位置

- [src/analysisService.ts](D:/workbuddy/study/src/analysisService.ts)
- [src/server.ts](D:/workbuddy/study/src/server.ts)

其中：

- `analysisService.ts` 负责
  - 调 OpenAI
  - 校验和规范化返回结果
  - 失败时 fallback 到 mock
- `server.ts` 负责在题目分析接口里调用这个 service

## 3. 建议

为了避免把项目绑死在某个模型名上，这里没有把模型硬编码在代码里，而是通过 `OPENAI_MODEL` 配置。

这样后续你如果换模型，只需要改环境变量，不需要改代码。
