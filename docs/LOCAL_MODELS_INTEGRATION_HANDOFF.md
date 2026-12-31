# 本地 Chat / 生图模型对接材料与 Agent 目录说明

> 本文保留接入前的历史盘点。当前实际实现见[本地模型指南](LOCAL_MODELS_GUIDE.md)与[实施报告](reports/LOCAL_MODELS_REPORT.md)；下文“尚未接入”等描述属于旧基准。

## 0. 阅读结论与本次范围

这是供项目作者、模型部署者和后续开发者共用的**对接交接文档**，不是已经完成的模型接入。源码核对基线为 `0fcb948f1c2c09f0f19784a4ad7230ce02c5be99`；外部资料核对时间为 **2026-12-31 UTC / 2027-01-01 Asia/Shanghai**。第三方运行时后续可能变化，实施时以实际安装版本和探测结果为准。

关键结论：

1. **本地 Chat 可以优先复用现有链路**：运行时提供本项目所需的 Chat Completions 协议、地址可达，并通过业务输出检查后，不必重写 Agent、记忆或聊天 UI。
2. **目前只有单用户的一套当前文本模型配置**。在 `/api-key` 换成本地模型，会影响使用此配置的聊天、定时生成、学习插件、游戏创作与摘要；不是只切换聊天页。Provider 名称只是标识，不是多协议驱动选择器。
3. **看图不等于生图**：解题已有图片输入链路，但没有本地生图 Provider、图片作业 API、生成图持久化或图库关联。生图需要独立接入，不能把 ComfyUI 地址填到现有 Chat Base URL 中。
4. **手机继续访问项目服务端**。模型运行时由服务端访问，不让 APK 直接连电脑的模型端口，也不把模型密钥打进 APK。
5. 本次只做目录 / 材料梳理与方案交接：没有移动源码、安装依赖、下载权重、探测其他磁盘的模型目录、修改真实凭据、启动推理或重建 Docker / APK。

工作区为 `C:\Users\ghost\.codex\worktrees\c327\agent_web`。用户尚未提供本地模型工程目录、API 地址、模型 ID 和硬件规格；下文的端口、文件布局及待新增接口都是明确标注的示例或提案，不代表本机已有对应服务。

填表入口：[部署信息交接模板](templates/LOCAL_MODELS_INTAKE.example.yaml)。该 YAML **仅用于交接，当前应用不会读取它**；请复制到仓库外私有目录填写，不在模板中放真实 Key。

## 1. “Agent 目录”具体指什么

### 1.1 开发约定不等于运行中的 Agent

- 根目录 [AGENTS.md](../AGENTS.md)、[CLAUDE.md](../CLAUDE.md)：给编码助手的工作约定，不是 Chat 模型运行时的配置。
- [PROJECT.md](../PROJECT.md)：产品定位和固定边界；[产品主线](PRODUCT_MAINLINE_GUIDE.md)：唯一当前进度 / 排序入口。
- [web/AGENTS.md](../web/AGENTS.md)：Web 目录的开发指引，不会成为用户聊天的系统提示词。
- `web/lib/agent/`：本项目实际的模式 / 策略 / Prompt 装配模块。当前不是独立 Python Agent 服务，也没有任意模型工具调用的自主循环。

### 1.2 当前相关目录地图

```text
agent_web/
├─ AGENTS.md / CLAUDE.md / PROJECT.md   开发约定、产品边界
├─ docker-compose.yml                 web、worker、postgres、search
├─ .env.selfhost.example              自托管环境模板；不是模型 Key 配置文件
├─ docs/                              指南、方案、历史证据、本交接材料
├─ scripts/                           Docker运维 / 备份 / APK构建等入口
├─ searxng/                           当前搜索服务配置
└─ web/
   ├─ app/                            Next 页面和 /api/v1 Route Handler
   ├─ components/                     Web / 本地React共用业务UI
   ├─ lib/
   │  ├─ agent/                       modeRegistry、policyLayer、promptBuilder
   │  ├─ ai/                          消息、Envelope、聊天、校验、用量
   │  │  └─ server/                   Provider、凭据Vault、网络请求、参数策略
   │  ├─ api/                         业务API及共享Client
   │  ├─ conversation/                消息树与分支摘要
   │  ├─ persona/ / memory/            人格与确认记忆、作用域、用户控制
   │  ├─ knowledge/ / search/          资料检索 / 引用与SearXNG检索
   │  ├─ tasks/                       调度、Worker、新闻 / 书籍 / 反思生成
   │  ├─ plugins/                     第一方能力目录、授权、模型适配
   │  ├─ memorization/ / problemSolving/ 学习业务与图片题目
   │  ├─ game/                        游戏、世界 / 人物 / 道具 / 事件生成
   │  ├─ repositories/ / db/          持久化实现与数据库Schema
   │  └─ platform/                    路由、导出、TTS、本地通知等薄适配
   ├─ drizzle/                        正式迁移与回滚SQL
   ├─ mobile/ / android/              本地React入口 / Capacitor Android壳
   ├─ tests/ / e2e/ / evals/           单元SQL / 浏览器 / Prompt与质量评测
   └─ scripts/                        构建、迁移、Worker、评测命令
```

这是与模型接入有关的职责地图，不是全仓文件逐条复制。`web/lib/agent` 之外的业务生成器同样属于对接范围；只修改这三个 Agent 文件并不能完成模型接入。

### 1.3 关键文件与本次对接责任

工具链按当前仓库声明核对：Docker镜像使用Node.js 22；`web/package.json`固定Next.js 16.3.4、React 19.2.4、Drizzle 0.45.2，TypeScript为5系列，Compose数据库为PostgreSQL 16，Android壳使用Capacitor 8系列。具体安装结果以`package-lock.json`、容器和SDK环境为准，不能从范围声明推断全部补丁版本。Python / PyTorch / CUDA属于模型部署侧的独立环境，版本尚待交付，不应为了对接直接装进Next运行镜像。

| 文件 / 目录 | 当前职责 | 对接时如何处理 |
|---|---|---|
| `web/lib/agent/modeRegistry.ts` | auto / professional / companion / reflection / entertainment 五种核心交互协议 | 模型替换不应自动改产品语义；不与七个导航入口混淆 |
| `web/lib/agent/policyLayer.ts` | 核心事实、来源、隐私与虚构边界 | 保留，不因本地模型而删除 |
| `web/lib/agent/promptBuilder.ts` | 策略→模式→Persona→参考记忆→当前活动分支 | 复用；不是所有业务生成器的总入口 |
| `web/lib/ai/chatService.ts` | 客户端调用本站 SSE、接收增量和元数据 | 不直接访问 Ollama / ComfyUI |
| `web/lib/api/modelApi.ts` | Persona / 记忆 / 摘要 / 检索装配、分支检查、Envelope与规则Verifier | 保留事实来源与分支边界 |
| `web/lib/ai/server/modelProvider.ts` | OpenAI-compatible HTTP / SSE 传输 | 本地 Chat 的主要协议核对点 |
| `web/lib/ai/server/modelCredentialService.ts` | 保存 / 解密配置、查询上游模型列表 | 当前唯一配置来源；未来多配置需显式设计 |
| `web/lib/repositories/modelCredentialRepository.ts` | 单用户当前凭据持久化 | `userId`唯一；目前没有 chat / image 两条配置 |
| `web/lib/ai/server/measuredProvider.ts`、`operationContext.ts` | 用量持久化与操作关联 | 复用文本用量；生图资源统计不能冒充Token |
| `web/lib/ai/server/tokenBudget.ts` | 输入字符护栏、显式输出配额参数 | 不新增默认输出Token配额 |
| `web/lib/tasks/agentPromptGenerator.ts` | 任务及学习生成的统一文本 / 图片输入 Port | 本地 Chat 要同时验证这些调用 |
| `web/lib/tasks/*Generator.ts` | 新闻、书籍、反思等独立输出契约 | 不因普通聊天成功就判定它们通过 |
| `web/lib/game/gameNarrativeGenerator.ts`、`game/*/generation.ts` | 世界、人物、道具、抽定物品与事件生成 | 共用文本Provider；另有严格JSON与世界约束 |
| `web/lib/game/exploration/prompt.ts`、`perception.ts`、`turn.ts` | 主持 / 人物隔离、来源感知、自由行动 | 不把整个世界和作者秘密喂给所有角色 |
| `web/lib/conversation/summary.ts`、`conversationSummaryRepository.ts` | 来源校验、分支摘要和模型键 | 切模型后核验摘要适用性，不强行复用旧投影 |
| `web/lib/knowledge/retrieval.ts` | 当前为有界词项检索，版本`lexical/r5.3-v1` | 不是Embedding；接本地Chat不会自动得到向量RAG |
| `web/lib/plugins/capabilityCatalog.ts` | `model.generate`、隔离存储、任务草稿能力 | 目前没有生图能力；未来不能给插件任意URL或工作流执行权 |
| `web/lib/api/clientRuntime.ts`、`web/mobile/main.tsx` | 客户端API Origin与共享传输 | 手机仍填项目API Origin，不能填模型Base URL |
| `web/lib/db/schema.ts`、`web/drizzle/` | PostgreSQL Schema与迁移 | 生图作业 / 媒体表需未来新增迁移；本轮无迁移 |

## 2. 对接前应阅读和交付的项目材料

| 阅读目的 | 当前入口 | 特别说明 |
|---|---|---|
| 产品边界与下一步 | [产品主线](PRODUCT_MAINLINE_GUIDE.md)、[技术地图](PRODUCT_TECHNICAL_ROADMAP.md) | 不另外建立重复的全项目路线图 |
| 当前启动 / 运维 | [开发手册](DEVELOPMENT.md)、[自托管](SELF_HOSTING.md) | 本机Docker / Tailscale是既有部署方式 |
| 模型配置与本站SSE | [Provider指南](SERVER_MODEL_PROVIDER.md) | 实际上游行为以本交接表和源码为准 |
| 提示词 / 全部调用归属 | [Prompt清单与基线](PROMPT_INVENTORY_AND_BASELINE.md)、`web/evals/r3/promptInventory.ts` | 普通聊天之外还有辅助生成器；80例不覆盖所有新增能力 |
| Token / 费用 | [Token指南](TOKEN_COST_GUIDE.md)、[共享账本](PAID_TEST_BUDGET.md) | 本地不是无限资源，也不自动等于零成本 |
| 记忆 / 资料 / 摘要 | [记忆域](MEMORY_DOMAIN_AND_SOURCE_GUIDE.md)、[资料库](KNOWLEDGE_LIBRARY_GUIDE.md)、[检索](KNOWLEDGE_RETRIEVAL_GUIDE.md)、[摘要](BRANCH_SUMMARY_GUIDE.md) | 保留来源 / 版本 / 作用域，不因模型更换混域 |
| 世界与人物 | [世界创作](WORLD_CREATION_GUIDE.md)、[人物隔离](R10_ACTOR_ISOLATION_GUIDE.md)、[道具人物设计](ITEM_CHARACTER_DESIGN_GUIDE.md) | 生图只能先作为候选视觉资产，不能自动改世界事实 |
| 扩展与移动端 | [插件API](PLUGIN_API_V1.md)、[Android](MOBILE_ANDROID.md)、[真机待办](DEVICE_ACCEPTANCE_BACKLOG.md) | 第一方授权边界不变，真机仍待统一验收 |
| 开源参考与兼容评估 | [R11报告](reports/R11_REPORT.md)、本文第10节 | 本轮调研不代表安装或正式选型 |

部署者向应用开发者交付：运行时 / 模型ID、只读模型列表、合成请求与响应、网络位置、能力 / 超时约定；生图另交API格式工作流、节点依赖、模型资源清单及一份合成输出。应用开发者向部署者交付：本文、已填信息模板、协议样例、验收清单、最小需要的源码路径和可复现的失败条件。

不交付真实`.env*`、API Key、`CREDENTIAL_MASTER_KEY`、数据库备份、私人聊天 / 世界导出、`.r3-eval`私有结果、原始服务日志或浏览器存储。Prompt导出即便移除了记忆，也可能含对话与业务资料，不能默认当成可公开样例。默认重新制作合成样例，不打包整个`backups/`、`.git/`、`node_modules/`、`.next/`或模型权重。

## 3. 当前调用链与可复用部分

```text
浏览器 / APK共享React
    │ 本站API，非模型密钥
    ├─ 聊天 → /api/v1/model/stream → modelApi
    │             └─ Persona / 分支 / 记忆 / 检索 / Envelope / Verifier
    ├─ 学习 / 游戏API → 对应业务服务 → 文本生成器
    └─ 定时任务API → PostgreSQL → Worker → 任务生成器
                                      │
                    Vault中当前文本配置 + createMeasuredProvider
                                      │
                     OpenAICompatibleProvider → /chat/completions
                                      │
                           本地Chat运行时（待接）

未来生图：共享React → 本站图片作业API → 持久作业 / 执行器
                                      │
                           独立Image Provider（待实现）
                                      │
                         本地生图运行时 → 媒体持久化
                                      │
                      本站资产读取接口 → Web / APK显示
```

`web / worker`是两个进程，需要分别访问模型；浏览器或Windows终端能访问不代表它们能访问。当前Compose没有Ollama、llama.cpp、vLLM或ComfyUI服务，也没有GPU调度或生成图片卷。

本地Chat接入应复用既有策略、业务校验和持久化。不需要为本地模型再搭一个聊天应用、复制现有记忆库或引入多Agent平台。当前`defaultTools`是模式元数据，不代表模型可以返回`tool_calls`后执行任意工具；Provider把非文本完成原因视为失败，尚无原生工具调用循环。

## 4. 本地 Chat 的实际协议要求

### 4.1 当前配置与接口

| 项目 | 当前实现要求 |
|---|---|
| 页面 | `/api-key`填写Provider、Base URL、Model、API Key |
| 保存 / 查询 | `PUT / GET / DELETE /api/v1/model/credentials`；Key加密，其他三个配置字段明文 |
| 连接测试 | `POST /api/v1/model/credentials/test`，服务端对`${baseUrl}/models`执行GET，超时10秒，不保存 |
| 模型列表 | 至少返回`{"data":[{"id":"实际模型ID"}]}`；能连接但ID不在列表时报告`modelAvailable: false` |
| 推理路径 | `${baseUrl}/chat/completions`；应用不会自动替普通地址补`/v1` |
| 请求主体 | `model`、`messages`、`stream: true`；所有请求带`Authorization: Bearer ...` |
| 消息角色 | 支持`system / user / assistant`，并核验连续多条system消息；必要时服务端薄适配，不由客户端绕过策略 |
| 返回正文 | SSE的`choices[0].delta.content`，或JSON的`choices[0].message.content`，必须是文本 |
| SSE结束 | 正常流返回`[DONE]`，或识别到正常`finish_reason`；不能无完成标记直接断流 |
| 完成原因 | `stop`为正常；`length`明确报告截断，其他如`tool_calls`不视为成功文本 |
| 思考输出 | 当前只提取content，不把独立`reasoning_content`当正文；只有思考没有最终content仍会失败 |
| 模型配置来源 | PostgreSQL Vault；无`AI_API_KEY / AI_MODEL / AI_BASE_URL`兜底 |

Base URL示例，**按实际部署填写**：

| 应用运行处 | 模型运行处 | 示例Chat Base URL |
|---|---|---|
| Windows直接运行Next | 同Windows宿主机Ollama | `http://127.0.0.1:11434/v1` |
| Docker Desktop中的web / worker | Windows宿主机Ollama | `http://host.docker.internal:11434/v1` |
| 同一Compose网络 | 新增的`local-chat`模型服务 | `http://local-chat:11434/v1`，服务尚未定义 |
| Docker / Windows | 独立推理机 | `http://<可路由的推理机地址>:<端口>/v1`或可信HTTPS入口 |

llama.cpp、vLLM或自建服务也按其实际地址填写`.../v1`，不要套用Ollama端口。`http://.../v1/chat/completions`是完整调用URL，**不是**应填到页面的Base URL。Provider可填`ollama-local`、`llamacpp-local`等合法标识；换名字不会自动切换适配器。

### 4.2 无鉴权服务与HTTP的现有约束

当前保存API要求API Key长度为8–10000字符，不能留空；这是一条当前表单契约，不证明本地模型一定需要鉴权。若明确确认服务端忽略Authorization、且只在可信本地网络访问，可暂填`local-placeholder-key`；不要使用不足8字符的`ollama`作为此项目表单值，也不要向陌生服务发送现有云端真Key。此占位值不提供访问保护。启用鉴权的本地服务必须填真实匹配的密钥，不能用占位值冒充。

Base URL默认要求HTTPS。接可信HTTP本地运行时前，需要在**实际使用的**自托管环境文件设置`AI_ALLOW_INSECURE_HTTP=true`，并使web和worker配置生效；Compose已为两个服务转发该变量。它是全局HTTP放行开关，不是精细域名白名单，不应向公网运行时放开。

保留原`CREDENTIAL_MASTER_KEY`和数据库配置，不能为换模型重新生成主密钥。更改环境后的示例操作如下，**本轮未执行**：

```powershell
# 在仓库根目录执行；替换成既有私有环境文件路径，不复制仓库模板覆盖它。
$selfhostEnvPath = 'C:\private\agent-web\.env.selfhost'
docker compose --env-file $selfhostEnvPath up -d web worker
```

修改Compose环境需要重新创建相应容器；只在Docker Desktop点restart通常不会读入新的Compose值。仅更换网页保存的模型配置通常不需要重建镜像；未来修改适配器代码才需要相应构建 / 部署。

### 4.3 三个容易漏掉的兼容缺口

1. **JSON模式未普遍发送。** 当前只有特定业务且hostname为`api.deepseek.com`时自动发送`response_format: json_object`。本地模型即使支持JSON Schema，也不会自动获得该请求参数。世界生成Prompt仍提供Schema，但提示词不等于受约束解码，业务校验不能取消。接入时按运行时版本确认参数，再增加最小能力配置及测试，不假扮DeepSeek域名绕过条件。
2. **用量请求也有域名条件。** 当前只对上述官方域名自动发送`stream_options.include_usage`；本地流即使支持用量，也可能默认不返回。现有解析器能读标准`prompt_tokens / completion_tokens / cached_tokens`等字段，缺失时保持未知，不伪造0或缓存命中率。未来以显式能力支持开启，不全局向所有兼容服务硬发额外字段。
3. **没有模型级能力路由。** 当前一条配置无法同时选择云端专业问答、本地陪伴和独立视觉模型。先验证单一本地Chat作为当前模型；确有混用需求时再做配置档案 / 用途绑定，不先引入通用路由平台。已执行中的请求不因网页换配置而自动迁移，定时任务可能在下一次执行使用新配置。

### 4.4 看图、记忆与专业性验收

解题通过`generateWithImage`把图片作为`image_url`内容块发给同一文本Provider；本地运行时和所选模型都需要相应视觉能力。这不是生图API，也不表示普通聊天已有完整通用图片附件协议。若所选模型只支持文本，应保留清晰的不可用提示，而非让它假装看过题图。

现有记忆、资料词项检索、Persona和分支摘要可以继续由应用装配，不需要将全部私人资料拿去微调。接入本地Chat不会自动实现Embedding检索；若以后加Embedding，另行确定模型、维度、索引版本和重建流程，不能混入本轮聊天 / 生图首接。

本地模型的专业性要用真实题目验证：结构合规不等于数学正确、引用可信或人物自然。优先使用合成题和公开资料做小样本对照；不得把“API连接成功”作为所有业务模型质量通过。

## 5. 网络与运行资源：先分清三种地址

| 地址种类 | 使用者 | 应指向什么 |
|---|---|---|
| 项目API Origin | 浏览器 / APK的共享Client | 本站，如现有Tailscale HTTPS入口，不带`/v1`等路径 |
| Chat Provider Base URL | web / worker | 兼容模型服务的API根，通常带`/v1` |
| Image Provider地址 | 未来生图执行器 | ComfyUI或自建生图服务根；不能复用Chat凭据槽 |

手机上的`127.0.0.1`是手机自身；容器里的`127.0.0.1`是该容器；二者都不是Windows推理服务。Docker Desktop官方给出的宿主机服务入口是`host.docker.internal`，见[网络说明](https://docs.docker.com/desktop/features/networking/networking-how-tos/)。使用同一Compose网络时优先用服务名；Linux原生Docker和WSL中部署的服务需按实际网络重新核验，不能承诺此名字在所有环境自动可用。

建议先只读验证：

1. Windows端检查模型目录接口是否可达、返回的模型ID是否正确。
2. 从**web容器内部**检查同一地址；再从worker容器验证。
3. 通过项目网页执行连接测试，再明确发起一条合成生成请求。
4. 手机只验证本站API与结果展示，不暴露11434 / 8188等模型端口。

无鉴权服务的网络检查示例，只打印HTTP状态，不启动生成；已启用鉴权时401可证明网络到达，但不表示配置通过：

```powershell
# $selfhostEnvPath同上，实际地址按部署修改；GET不读取项目Vault。
docker compose --env-file $selfhostEnvPath exec -T web node -e "fetch('http://host.docker.internal:11434/v1/models', {signal: AbortSignal.timeout(5000)}).then(r => {console.log('HTTP', r.status); if (!r.ok) process.exitCode = 1}).catch(e => {console.error(e.message); process.exitCode = 1})"
# 对worker执行同一命令，把上面的服务名web替换为worker。
```

若宿主机可访问而容器不通，检查监听地址、Windows防火墙、Docker / WSL路由、代理和VPN，而不是直接关闭全部防火墙。以Ollama为例，官方说明默认监听127.0.0.1，可通过`OLLAMA_HOST`调整；具体是否需要调整取决于实际网络。若确需绑定非回环地址，只开放必要来源并确认鉴权，不盲目绑定所有网卡。见[Ollama本地FAQ](https://docs.ollama.com/faq)。

浏览器不直连推理服务，因此通常不必给模型服务设置允许所有来源的CORS。不要设置`NODE_TLS_REJECT_UNAUTHORIZED=0`绕过证书；若使用自签HTTPS，需要把证书信任链作为单独部署材料交付。Tailscale私网也不替代应用鉴权，当前项目仍不应通过Funnel或公网端口直接公开。

### 5.1 笔记本资源需要单独核验

请提供GPU型号 / 显存、RAM、磁盘余量、驱动与运行方式、模型参数量 / 量化 / 实际上下文、冷启动耗时、稳定并发数。未取得这些材料前，不承诺某尺寸Chat模型和某分辨率生图能同时运行。

建议先测单Chat和单图，再测同机并行；记录首字延迟、tokens/s、图片耗时和峰值显存。若资源冲突，先采用用户可见的排队 / 手动错峰，不自动卸载模型或停止用户在其他软件中的推理。后续如需共享GPU租约，应覆盖web、worker和图片执行器，不能只放一个进程内锁。后台新闻 / 游戏生成也会与聊天争用资源；ComfyUI自己的队列不等于跨Chat运行时的全局GPU调度。

本地推理没有云API账单不等于无成本：用量未知保持未知，设备耗时 / 能源另记。缓存的前缀复用、KV复用和持久记忆不是一回事；是否命中及是否节省计算以具体运行时反馈为准。继续遵守不以默认输出Token配额省费的项目约定；本地运行时自身的上下文和输出默认值也必须在交接表中说明。

## 6. 生图：当前缺口与最小接入方案（全部待实现）

### 6.1 首期只做一条可恢复的闭环

建议从“娱乐内明确选择生成一张角色 / 场景 / 道具参考图”开始：用户选择对象和已审阅的公开描述→确认生成→排队→图片落盘→预览→用户确认关联。先不做全局自动生图、每回合生成、视频、任意节点编辑器或多运行时热切换。

首期选择用户**已经部署且可运行**的一种后端：若是ComfyUI，使用其API工作流；若是已有自建HTTP服务，就先核对其实际协议，不要求为了本项目重新部署ComfyUI。已有生图服务使用所谓兼容图片API，也不意味着现有文本Provider已经支持。

### 6.2 建议的职责与文件落点

下表是未来新增位置建议，**这些模块和URL当前不存在，不应直接调用**。正式实现时遵循现有开发约定，不把空目录 / 空类当成已交付扩展。

| 建议模块 | 最小职责 |
|---|---|
| `web/lib/images/contracts.ts` | 图片请求、状态、错误、资产DTO与Schema |
| `web/lib/images/imageService.ts` | 用户确认、作业创建、来源版本、状态迁移与关联 |
| `web/lib/images/providers/comfyui.ts`或实际后端适配器 | 把受控请求映射到固定工作流；提交 / 查询 / 下载 / 有界取消 |
| `web/lib/images/worker.ts` | 可恢复执行 / 租约 / 远端状态核对，复用现有Worker工程方式而非强塞为普通提醒 |
| `web/lib/repositories/imageJobRepository.ts` | 作业幂等、版本、上游ID、状态与错误摘要 |
| `web/lib/images/assetStorage.ts` | MIME / 尺寸 / 体积核验，原子保存，受控读取 |
| `web/lib/api/imageJobClient.ts`及相应API | Web / React共用创建与状态查询，不把上游地址传给浏览器 |
| 娱乐对象所属子页的生成面板 | 生成前说明用途，失败可恢复，预览与确认关联分开 |

不新增独立聊天客户端或第二套APK业务。只有图片闭环稳定后，再按真实需要开放第一方生图插件能力；当前`model.generate`是学习文本生成能力，不能直接改为允许任意工作流。

### 6.3 建议内部请求契约

以下TypeScript仅表达计划中的DTO，不是现有导出类型或可执行实现：

```ts
type ImageGenerationRequest = {
  requestId: string;                 // 客户端重放键；不能等同于上游一定幂等
  source: {
    kind: "character" | "scene" | "item" | "standalone";
    id: string | null;
    version: number | null;          // 后端核验来源是否仍是用户确认的版本
    worldId?: string;
    sessionId?: string;
    parentTurnId?: string | null;    // 运行中世界必须绑定分支
  };
  workflowPresetId: string;          // 服务端登记的模板，不接受任意工作流JSON执行
  prompt: string;
  negativePrompt?: string;           // 模型支持才映射，不假设所有模型都支持
  width: number;
  height: number;
  seed?: number;                     // 省略时选定并持久记录实际使用值
};
```

模型 / LoRA、采样器、步数、批量数等由已核验的模板决定；首期默认单图，后续若暴露参数再做Schema和容量校验。固定seed并不保证跨模型 / 版本 / 硬件完全复现，需同时记录工作流与节点版本、模型资源指纹和实际参数。只给图像后端发送生成所需的公开描述，不默认发送整段聊天、作者秘密或NPC未获知的设定。

### 6.4 建议本站API，不是现有端点

| 计划端点 | 说明 |
|---|---|
| `POST /api/v1/image-jobs` | 验证请求 / 当前用户 / 来源版本，返回作业ID；不挂住浏览器等整张图 |
| `GET /api/v1/image-jobs/:id` | 返回持久状态、可得进度与资产ID；断线 / APK重开后仍能查询 |
| `POST /api/v1/image-jobs/:id/cancel` | 发起取消请求，确认远端停止后才报告已取消 |
| `GET /api/v1/media/:assetId` | 检查归属后返回本站图片，隐藏上游路径和凭据 |
| 对象所属的关联操作 | 预览后明确确认，带对象版本；图片生成成功不自动改人物 / 世界 |

未来图片后端配置应单独保存，不能覆盖现有Chat配置。新增凭据时继续复用Vault的加密机制、只读提示和HTTP边界；不在YAML交接文件或`NEXT_PUBLIC_*`放真密钥。若所选后端没有鉴权，也应明确记录而非伪造安全性。

### 6.5 作业状态、重试与存储底线

建议状态表达排队、提交中、运行中、存储中、成功、失败、取消请求中、已取消；对“提交后丢失回执”保留**提交结果未知**状态。状态名和表结构在实施时冻结，不把这些文字当成现有Schema。

- 提交前持久化本地请求ID与请求指纹，相同ID不同请求拒绝；`(userId, requestId)`做唯一约束，并发认领有租约。
- 接到上游作业ID后及时落库，重启先查询远端 / 本地已保存资产，不能重开一个推理任务冒充恢复。
- 网络在POST提交后断开时，不能判定远端没收到；按实际后端能力找回回执，无法核实时显示未知并让用户决定，不自动重复生图。相同seed也不构成幂等保障。
- WebSocket / SSE只用于即时进度，断线后重查作业 / 历史；历史暂缺也可能是仍在排队，不能直接写失败。未知进度显示阶段，不捏造百分比。
- 用户关闭页面不应自动销毁持久图片作业；显式取消也不是“点了即成功”。取消不能波及其他窗口或外部软件的作业，不盲调全局`/interrupt`。
- 只有图片下载、格式 / 体积校验及本地持久保存完成，才报告最终成功；远端发完执行事件不等于项目已经保存图片。
- 图片内容放独立持久卷或对象存储，PostgreSQL保存元数据和来源引用；不把大幅PNG Base64塞进聊天正文或日志，不写到容器临时层或构建期`public/`。
- 资产用不透明ID寻址，记录MIME、尺寸、字节数、哈希、作业与来源；不能让客户端传Windows任意路径，也不能把上游下载URL当成任意服务端抓取入口。
- 图片卷需同时考虑web读取、执行器写入、备份和引用生命周期。已有数据库卷不包含未来图片文件；回滚代码不能顺手删除图片卷或用户旧资产。

这些是首期可靠闭环所需边界，不是新建通用工作流平台。业务是否复用现有常驻Worker或增加独立执行进程，等实际耗时 / 依赖和资源测试后确定；不能在普通提醒的`TaskKind`中悄悄新增一个未经迁移 / 校验的字符串。

## 7. ComfyUI部署者具体交什么

若实际采用ComfyUI，请提供下列**可脱敏材料**：

1. 运行版本 / Git提交、启动方式、运行在Windows / WSL / Docker哪一层、可达地址和鉴权方式。
2. 一份已在该版本本地跑通的**API格式工作流JSON**，不是只有节点布局 / 连线的UI保存文件。节点ID来自这份实际导出，应用不能写死网上示例的`6`、`7`等ID。
3. 模型 / VAE / 文本编码器 / LoRA等文件的标识与指纹、必需自定义节点及其固定版本；检查能否离线运行、有无外部付费或下载节点。
4. 参数映射表：正面词、负面词（如支持）、宽高、seed、输出节点分别对应哪些字段；哪些值只能从已登记选项选择。
5. 一次合成提交、回执、查询 / 完成与失败响应，及最终图片。记录排队 / 生成 / 下载耗时，不提供私人角色图或日志。
6. 取消是否可精确指定作业、历史保留 / 清理规则、并发能力与显存策略。

经典自托管工作流链路为：`POST /prompt`提交，`/ws`观察执行，`GET /history/{prompt_id}`核对结果，`GET /view`读取输出。参考[官方示例源码](https://github.com/Comfy-Org/ComfyUI/blob/master/script_examples/websockets_api_example.py)与[服务端路由](https://github.com/Comfy-Org/docs/blob/main/development/comfyui-server/comms_routes.mdx)。实际鉴权、取消与参数按目标版本确认；不要混用Comfy Cloud / 新API代理的路径假定它们在本地都存在。

应用侧建议以服务端固定模板＋受控参数驱动，不接受LLM或浏览器提交任意节点图。尤其安装自定义节点可能引入Python代码执行、网络请求和供应链风险；本轮没有安装或执行任何节点。

## 8. 建议的后续实施次序与退出条件

这是本次接入建议，不自动更改产品主线编号或授权下载 / 安装。

| 阶段 | 实施范围 | 完成依据 |
|---|---|---|
| L0 信息冻结 | 填交接表；确定运行时版本、模型ID、硬件、网络、工作流 | 无关键未知项，不需要为了填表先改项目 |
| L1 本地Chat首接 | 先保留单套配置，打通宿主 / 容器 / 页面；必要时做最小协议适配 | 流式 / 取消 / JSON / 学习 / 游戏 / Worker合成旅程通过；真实模型质量另审 |
| L2 本地Chat能力补齐 | 仅按实际需要开启JSON / 用量；如确需双模型才做配置档案 | 不靠域名伪装或空Key漏洞；旧数据不迁成重复实现 |
| L3 生图最小闭环 | 一种后端、一份工作流、一张图、独立配置、持久作业和资产 | 刷新 / 重启找回、失败不重生、文件不丢、关联需确认 |
| L4 娱乐视觉关联 | 角色 / 道具 / 场景参考图；公开描述与来源版本隔离 | 不泄露作者秘密，不把图片或模型建议当成自动世界编辑 |
| L5 同机 / 移动验收 | 资源并行、Web与本地React；阶段收尾新Debug APK | 不因本地Chat或生图抢显存损害提醒；真机仍进入统一待办 |

退出 / 回退：文本首接不删云端数据，原配置的Key无法从读取接口取回，切换前由用户确保可重新填写；回退需用户恢复原Provider / URL / Model / Key，而非依赖环境兜底。生图服务暂不可用时不应影响既有聊天、学习、任务或已存图片。正式接入第三方实现前记录固定版本、许可、模型权重 / 节点许可和最小退出方式；API协议兼容不自动代表任意模型许可适用。

## 9. 验收清单：连接成功只是第一步

### Chat：逐项记录，不以单句“你好”替代

- 宿主、web、worker三个访问位置分别验证；模型ID取真实`data[].id`。
- 多system消息、中文 / 数学公式、长上下文、SSE增量、JSON返回、取消、冷启动与空content / 截断错误。
- 专业 / 陪伴 / 反思模式、树形重生成、资料引用、模型切换后的摘要适用性。
- 定时任务生成与用量回写；新闻 / 书籍 / 反思严格格式；背书 / 解题 / 复习卡JSON。
- 世界创作、道具 / 事件、自由行动、单人物请求隔离；不存在的人物或作者秘密不能凭空进入人物上下文。
- 图片解题只在模型有视觉能力时验证；普通Chat的成功不能替代这项。
- 标准Token字段、缓存缺失和成本未知显示；本地不返回时不填0，不默认套云厂商价格。
- 网络断开不把部分结构化结果写成成功；不自动重复生成，真实模型测试使用合成材料并单独记账。

### 生图：不仅要显示一张图

- 实际API格式工作流、模型资源和自定义节点版本齐全；没有默默访问云端的节点。
- 同请求重放不重复生成，不同内容复用同请求ID被拒；提交回执未知可见且不会盲重试。
- 排队 / 失败 / OOM / 超时 / 断网 / 执行器重启 / 图片下载失败均保留正确状态。
- 页面刷新 / APK重开可找回；取消只作用于本作业，不影响外部推理。
- 图片从本站资产API读取，不包含宿主机文件路径或远端Key；容器重建后仍可读。
- 对象版本变化或切换分支时，不把旧生成图误关联到新的对象；关联前显式确认。
- 并发Chat、后台任务和生图时测显存 / 延迟；普通提醒不依赖模型服务存活。
- Web / 本地React共享实现；阶段末重新打包APK，真机检查仍按现有暂缓约定集中执行。

自动检查入口：现有`modelProvider.test.ts`、`modelCredentialService.test.ts`、`modelCredentialApi.test.ts`、`promptBaseline.test.ts`、`worldGenerationValidation.test.ts`、`worldAuthoring.test.ts`、`worldSandbox.test.ts`、`r10SemanticBaseline.test.ts`、`r10CreationJourney.test.ts`。生图需要未来补充适配器契约、作业状态 / 幂等 / 冷恢复SQL、资产存储和双端浏览器测试，不能把不存在的生图测试计入当前通过数量。命令统一见[开发手册](DEVELOPMENT.md)。

## 10. 本轮GitHub / 官方资料参考与兼容结论

优先查看经典项目的协议文档与实际示例；没有以未核验的Star数作为选型依据。**下列均为学习候选，不代表本机已安装、正式采用或已做真实推理测试。**

| 参考 | 本轮学习点 | 对本项目的结论 |
|---|---|---|
| [Ollama仓库](https://github.com/ollama/ollama)、[兼容接口文档](https://docs.ollama.com/api/openai-compatibility) | 本地Chat接口、模型列表、占位认证、可选用量字段 | 可先核对现有文本Adapter，不用接入原生`/api/chat`或新SDK；实际模型能力另验 |
| [llama.cpp仓库](https://github.com/ggml-org/llama.cpp)、[服务端说明](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) | Chat Completions、模型信息、模板与约束输出 | 适合作为另一兼容后端；GGUF路径不是Model字段，需交付实际服务ID与模板 |
| [vLLM仓库](https://github.com/vllm-project/vllm)、[兼容服务文档](https://github.com/vllm-project/vllm/blob/main/docs/serving/online_serving/openai_compatible_server.md) | 已部署推理服务的HTTP兼容层与运行配置 | 若用户已有GPU / WSL / Linux部署可复用；不为接入而默认迁移操作系统或安装它 |
| [ComfyUI仓库](https://github.com/Comfy-Org/ComfyUI)、[官方API示例](https://github.com/Comfy-Org/ComfyUI/blob/master/script_examples/websockets_api_example.py) | 图工作流、异步执行、按回执获取产物 | 图片必须独立Provider / 作业 / 资产链路；不是替换现有文本模型协议 |
| [Docker Desktop网络](https://docs.docker.com/desktop/features/networking/networking-how-tos/)、[Ollama本地FAQ](https://docs.ollama.com/faq) | 容器到宿主机、服务监听配置 | 按访问位置分别核验，不能把Tailscale或CORS当作所有网络问题的解决办法 |

保留Next.js / React / TypeScript / PostgreSQL / Capacitor，不引入第二个Agent框架。本轮没有取得安装、付费推理、数据迁移或公网开放的新授权；后续按已填交接表冻结具体版本，再实施最小接口适配。

## 11. 交接时最少需要补齐的材料

可以先提供下面这六组信息，不必先搬运整个模型工程：

1. Chat部署工具 / 版本、实际模型ID、API Base URL、是否鉴权，以及模型列表样例。
2. 生图部署工具 / 版本、API根地址；若为ComfyUI，提供已跑通的API格式工作流和模型 / 节点清单。
3. 两者分别运行在Windows、WSL、Docker还是另一台机器，应用容器是否已经能访问。
4. GPU / 显存、RAM、可用磁盘，单独运行和同时运行的观测结果；不确定项明确写未知。
5. 希望本地Chat替代全部文本调用，还是未来与云端按用途并存；是否需要图片解题能力。
6. 首个生图入口和期望图类型，例如人物立绘、场景参考或道具图；是否需要LoRA / 参考图等额外条件。

如果模型项目也需要源码对接，再补提供其明确目录 / 仓库和入口文件。本交接没有读取工作区之外未指定的部署工程，也没有把任何模型能力或端口标成“已验证可用”。
