# 桌宠 Agent 运行时契约 v1

宿主在可信装配入口引入 [index.mjs](index.mjs)，TypeScript 类型见 [index.d.mts](index.d.mts)。这个包只协调会话事件、授权与用户输入。现有角色渲染插件和 Tuber Studio 各自保留原有协议。

```js
const runtime = createAgentRuntime([adapter]);
const session = runtime.bind({ petId: 1, agentId: adapter.id, sessionId: 'thread-1' }, {
  onStatus, onFinal, explain, onExplanation,
});

// 仅在用户给该来源的当前绑定授权后调用。
session.setAccess('final');
// 这两个方法仅由宿主处理用户明确点击的动作。
const receipt = await session.user.send(requestId, userText);
await session.user.open();

session.setAccess('status');
session.dispose();
await runtime.dispose();
```

桌面活动另用 [ActivityPlan](activity_presentation.d.mts) 描述当前生活修订可请求的姿态、支撑和手持物；[运行时校验](activity_presentation.mjs)不授予库存、阅读进度或窗口权限。

## 来源与授权

- 每个 Agent 实例注册唯一的 `id`、`domain: 'agent'`、`apiVersion: 1` 和 `capabilities`。必选 `status` 对应 `observe`，可选 `final`、`send`、`open`。宿主通过 `runtime.metadata` 获取冻结的能力清单。重复注册、未知能力、缺少对应方法会在装配时失败。
- 每个绑定独立管理一组宠物、Agent 和会话 ID。宿主仅为已接入的来源建立绑定。默认 `status` 只感知状态，`final` 另允许读取新产生的单轮最终正文，`off` 停止观察。切换来源或移除宠物时销毁旧绑定。读权限不授予也不代理用户发送。
- 适配器在 `observe({ scope, access, signal, publish })` 内建立订阅。信号取消时立即解除订阅。换档、撤权、关闭后旧回调失效。解释器和 UI 收到相同的取消信号，异步显示、播音或外部请求也须响应取消。已发送到服务的内容无法追回。
- 来源端只转交当前订阅后的新事件。禁止回放历史、透传原始通知、工具输出、用户提示、执行过程、凭据和路径。ID 使用稳定的不透明标识。来源无法确认最终性、归属或回合 ID 时只报告状态。

## 事件与用户动作

| 适配器交给 `publish` 的事件 | 含义 |
| --- | --- |
| `{ type: 'status', scope, turnId, state }` | 状态可为 `working`、`needs-input`、`needs-approval`、`replied`、`failed`、`interrupted`。只转发白名单字段。 |
| `{ type: 'status', scope, turnId, state: 'completed', taskId }` | 来源明确确认指定任务完成。一轮回复只能产生 `replied`。 |
| `{ type: 'final', scope, turnId, text }` | 当前回合的最终助手回复。只接受这四个字段。按授权交给 `onFinal`，再由可选的 `explain` 生成纯文本交给 `onExplanation`。 |

仅可信宿主持有 `session.user`。输入框必须显示目标会话，宿主核实用户操作后按原文发出。解释器只拿到冻结的回复数据和取消信号。把解释作为纯文本显示，不解析成命令。宿主不得向模型或通用 IPC 暴露会话句柄。这个进程内接口假定适配器可信，原生调用方仍须校验来源。

发送回执区分 `queued`、`accepted`、`rejected` 和 `unknown`。入队不表示已执行，结果不明时不自动重试、改投或新建会话。每次用户提交生成独立 `requestId`。绑定在内存中分别保留最近 256 条状态标识、最终回合 ID 和发送 ID，运行中请求另行防重。跨进程或重连的去重依赖来源回执。

单项故障只影响绑定内对应的 `health()` 状态。订阅失败可重新设置观察权限以重试。关闭绑定取消观察与用户请求，关闭运行时还会分别调用各适配器的可选 `dispose`。

## 验证

在仓库根目录用 Node 24 执行 `node --test packages/contracts/*.test.mjs`。[测试适配器](adapter.fixture.mts) 同时用作 TypeScript 消费样例。测试只使用合成数据。

## 睡前生活步骤

[bedtime.json](bedtime.json) v2 保留场景位置、邀请目标和步骤的身份、姿态与地点，由[生活库](../companion/src/life.rs)验证。步骤由实际完成回报推进。此文件与 Agent API 独立版本化。
