# 压缩包打包清单

在打包给别人之前，建议按下面清单检查。

## 必带文件

- `public`
- `src`
- `sql`
- `package.json`
- `package-lock.json`
- `tsconfig.json`
- `README.md`
- `RUN.md`
- `DELIVERY.md`
- `PACKING_CHECKLIST.md`
- `start.bat`

## 不建议带的内容

- `.git`
- `node_modules`

## 打包前检查

1. 本地是否能正常运行
2. 浏览器是否能打开 `http://localhost:3000/`
3. `start.bat` 是否存在
4. `package.json` 是否存在
5. 压缩包里是否没有 `node_modules`

## 推荐压缩包命名

可以命名为：

```text
english-agent-demo-v1.zip
```

或者：

```text
英语陪跑-Agent-可运行版.zip
```

## 对方使用时的最短说明

你可以直接告诉对方：

1. 先解压
2. 双击 `start.bat`
3. 浏览器打开 `http://localhost:3000/`
