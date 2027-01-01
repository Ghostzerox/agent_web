# 本地文本与图片模型使用及维护

本指南对应新增的本地模型接入实现。早期[交接文档](LOCAL_MODELS_INTEGRATION_HANDOFF.md)是 `0fcb948` 时的盘点，不应把当时建议的模块当作已有代码。部署核验与一次性交付证据见[接入报告](reports/LOCAL_MODELS_REPORT.md)；当前优先级仍只维护在[产品主线](PRODUCT_MAINLINE_GUIDE.md)。

## 架构与既有能力的关系

```text
共享 Next / React / Capacitor 聊天页面
  ├─ 本会话模型 → 服务端模型选择 → 原有 Prompt / Persona / Memory / RAG / Summary
  │                                 ├─ 原业务默认云端 Provider
  │                                 └─ OpenAI兼容 Ollama → 数据库GPU租约 → SSE
  └─ 生成图片 → PostgreSQL image_jobs → 原常驻Worker中的独立生图循环
                                       └─ GPU租约 → 固定ComfyUI工作流
                                                      → 下载校验 / 持久卷
                                                      → image_assets → 本站媒体API
```

原 Agent 策略、模式边界、游戏世界事实与现实记忆继续由原业务控制。没有第二套 Agent、记忆、客户端或自主 Tool Calling 循环；`defaultTools` 不是生图执行器。Python / CUDA / 权重留在独立模型服务，不进入 Node 镜像。

后台新闻、书籍、学习、游戏等继续使用 `model_credentials` 中原来的默认模型。新增 `model_profiles` 只用于明确选择的本地会话和该会话的显式摘要操作。本地失败不会自动调用付费云端。模型可连通不代表其专业知识或推理质量达到云端。

## 启动与地址

1. 启动 Docker Desktop。按用户要求，**Ollama和ComfyUI均不配置开机自启**，需要使用本地能力时才手动启动。
2. 在PowerShell执行 `wsl -d Ubuntu -u root -- systemctl start ollama.service` 启动本地LLM；用 `wsl -d Ubuntu -- systemctl is-active ollama.service` 检查，应为 `active`。仅启动WSL不会再自动启动Ollama。需要生图时，手动运行 `E:\AI-Lab\ComfyUI_windows_portable\run_nvidia_gpu.bat`，保持窗口或进程运行。
3. 运行 `docker compose --env-file '<已有私有环境文件>' up -d`。不要覆盖已有 `.env.selfhost` 或重置 `CREDENTIAL_MASTER_KEY`。
4. 手机继续使用同一 Tailscale 项目地址或本地 APK。手机不连接 Ollama / ComfyUI 的端口。

Ollama已执行`systemctl disable ollama.service`，保留服务文件、`OLLAMA_MODELS`、E盘挂载依赖与localhost监听。手动`start`不重新启用开机自启；需要停止时执行 `wsl -d Ubuntu -u root -- systemctl stop ollama.service`。ComfyUI未发现Windows启动项、计划任务或服务，继续手动打开 / 关闭。关闭自启不代表立刻停止当前进程；本次没有为此中断正在运行的服务。

此调整遵循[Ollama官方systemd说明](https://github.com/ollama/ollama/blob/main/docs/linux.mdx)，只取消启动关联，不删除服务或模型。以后更新 / 重装Ollama后，应复查 `wsl -d Ubuntu -- systemctl is-enabled ollama.service` 是否仍为`disabled`。重新启用自启必须由用户明确要求，不随应用启动、Docker启动或模型连接测试自动执行。

| 访问位置 | Ollama | ComfyUI |
|---|---|---|
| Windows宿主机 | `http://127.0.0.1:11434/v1` | `http://127.0.0.1:8188` |
| 本项目Docker web / worker | `http://host.docker.internal:11434/v1` | `http://host.docker.internal:8188` |
| WSL Ubuntu | Ollama原监听 `127.0.0.1:11434` | 当前Windows回环服务不能由WSL直接访问；不作为本项目执行路径 |

接入核验时Windows localhost与两个应用容器均已连通Ollama，无需修改 `OLLAMA_HOST`。现已按用户要求关闭Ollama自启，保留原 localhost、`OLLAMA_MODELS`、E盘挂载与systemd单元，不登记临时WSL IP、不关闭防火墙、不开放模型公网端口。若重启后不通，先检查WSL和Ollama是否已手动启动，再从Windows和两个容器分别只读探测；不要先改成 `0.0.0.0`。Open WebUI本轮没有发现运行实例，因此只能说明原监听未变，不能宣称它的界面已验收。

容器探测示例：

```powershell
docker compose --env-file '<已有私有环境文件>' exec -T web node -e "fetch('http://host.docker.internal:11434/v1/models',{signal:AbortSignal.timeout(5000)}).then(r=>console.log(r.status))"
docker compose --env-file '<已有私有环境文件>' exec -T worker node -e "fetch('http://host.docker.internal:8188/system_stats',{signal:AbortSignal.timeout(5000)}).then(r=>console.log(r.status))"
```

## 增加与选择本地聊天模型

打开“模型服务配置”→“本地文本模型”。不要把上方现有云端配置覆盖为本地模型。

- 配置名称自定，Provider填 `ollama`。
- Docker的服务端Base URL填上表地址，Model ID填 `qwen3.5:4b-q4_K_M`。9B也可单独登记，但8GB显存下尚未完成本项目质量与资源验收。
- 本机服务选择“无鉴权”。不要求虚构API Key；有鉴权时仍复用现有Vault加密。
- 本机已核验JSON模式、返回Token用量、关闭thinking；普通本地对话建议关闭thinking。
- “检查连接与模型目录”只执行GET，不产生推理。保存后在聊天顶部“本会话模型”中选择。
- 选择“现有云端 / 业务默认模型”才会明确切回原配置。多端同时修改会通过版本冲突提醒刷新。

聊天历史继续读取原消息树；新助手消息记录实际Model ID。服务端Prompt记录使用带版本的模型配置引用，不将本地推理地址写入Chat SSE或Prompt导出。修改配置版本、切换模型会使不适用摘要失效；原消息不删除。删除仍被会话选择的配置会被拒绝，须先明确切换这些会话，避免静默付费回退。

本地服务使用明确私网HTTP规则，不开启全局 `AI_ALLOW_INSECURE_HTTP`。模型连接与密钥只由服务端发起 / 使用；模型配置页可读取编辑非敏感地址。客户端没有可直接调用推理服务的路径。

## 生成、查看和保存图片

1. 在现有聊天中点击“生成图片”，手动填写描述。无需先调用云端优化Prompt。
2. 默认1024×1024，可选常用横竖比例；高级参数仅Seed。2048×2048接近8GB显存容量，可能很慢或OOM。
3. 点击“确认生成一张图片”，返回对话查看真实状态；没有已知进度时只显示排队 / 生成 / 保存，不编造百分比。
4. 刷新页面可恢复最近50个会话作业；只展示当前分支祖先消息所关联的图片及根级图片。
5. “保存 / 下载图片”在浏览器触发文件下载，在APK使用原平台导出Adapter写入缓存并打开系统分享 / 保存面板。打开分享面板不代表用户已真正保存到相册。

只在PNG完成下载、校验、原子写入持久目录和数据库提交后报告“已保存”。图片不写成聊天正文Base64，也不会自动成为世界事实、人物设定或长期记忆。当前不包含娱乐素材自动绑定、图像编辑、LoRA或ControlNet；后续应新增受控工作流版本与资源映射，继续复用作业和媒体资产，不能开放任意节点图。

## 工作流来源与固定参数

`web/lib/images/workflows/z-image-turbo-int8.json` 来自本机已成功生成PNG中的API图，已移除原私人描述并用合成描述替换。真实节点映射：

| 用途 | 节点与字段 |
|---|---|
| 描述 | `57:27.inputs.text` |
| 分辨率 / 单张 | `57:13.inputs.width / height / batch_size=1` |
| Seed / 采样 | `57:3.inputs.seed`；8步 / CFG 1 / res_multistep / simple |
| 扩散模型 | `57:28` → z_image_turbo_int8_convrot.safetensors |
| 文本编码 / VAE | `57:30` → qwen_3_4b_fp8_mixed.safetensors；`57:29` → ae.safetensors |
| 输出 | `9` SaveImage，固定本任务前缀，禁止其他路径 |

保存ComfyUI连接后，可检查 `/object_info` 的节点、模型和采样器资源。运行时固定模板按本任务参数替换；浏览器与普通插件不能提交工作流、服务器文件路径或下载URL。未自动安装第三方节点或重复下载模型。

## 排队、失败与恢复

作业编号同时是幂等请求编号。相同编号和内容返回原作业，内容不一致返回409。POST前先登记提交意图，使用本机版本支持的调用者 `prompt_id` 并持久保存返回ID。恢复时只读查询 `/history/{id}` 与 `/queue`。

| 状态 | 含义与操作 |
|---|---|
| queued | 尚未提交，可取消排队；可能等待GPU、Ollama自然释放或外部ComfyUI作业结束 |
| submitting / running | 已登记意图或远端执行；没有全局interrupt按钮 |
| submission_unknown / attention_required | 网络 / 回执 / 历史结果不能确认，继续核对，不自动POST；会保守阻止新的本地推理 |
| storing | 已有远端结果，正在下载和持久保存 |
| failed，阶段download / save | 可仅重试保存，不重新生图、不换Seed |
| succeeded | 文件与数据库资产均保存；可显示 / 下载 |

结果未知时可在ComfyUI人工检查后选择“我已核对后端空闲，结束跟踪”。服务端仍会核对队列空闲与本任务记录；该操作不取消远端任务，不保证远端清除历史后还能恢复图片。不要把“结束跟踪”当成精确取消。长时间仍运行的任务保持实际执行状态；未知任务超过30分钟进入需核对状态，不推断成功或盲目重提。

GPU租约保存在PostgreSQL，由本地Chat、显式本地摘要、生图Worker共同遵守；进程崩溃后活动图片作业仍形成屏障，避免仅靠租约超时重复占用。云端生成不经过此锁。外部Open WebUI、CLI与ComfyUI手动操作不受数据库锁控制；租约不是驱动级显存隔离。提交图片前只读检查已登记Ollama服务驻留模型，等待自然过期，不调用卸载、停止或全局清理。ComfyUI保留显存、外部应用再次加载等情况仍需实测，不能承诺零OOM。

## 数据、接口与代码归属

迁移0038仅新增六表：`model_profiles`、`conversation_model_choices`、`local_gpu_leases`、`image_backend_settings`、`image_jobs`、`image_assets`；已有表和凭据保留。API Key仍加密，Provider / URL / Model不加密。

- `lib/ai/server/modelProvider.ts` 复用OpenAI协议，`modelProfileService.ts` 解析显式会话选择，`localGpu.ts` 协调租约，`measuredProvider.ts` 记录既有用量。
- `lib/repositories/modelProfileRepository.ts` 配置 / CAS；`imageJobRepository.ts` 作业 / 资产 / 认领；`localGpuRepository.ts` 跨进程互斥。
- `lib/images/providers/comfyui.ts` 固定图 / 提交 / 真实状态 / 下载；`worker.ts` 单步恢复循环；`assetStorage.ts` 文件校验与原子存储。
- `components/chat/ChatModelSelector.tsx`、`ChatImages.tsx` 及配置组件由Web与APK共享。
- `/api/v1/model/profiles`：列举 / 创建；`/:id`读取编辑删除；`/selection`会话选择；`/test`只读目录。
- `/api/v1/images/settings`读取 / 保存；`/test`检查已保存工作流；`/jobs`创建 / 列举；`/jobs/:id`查询 / 明确操作；`/assets/:id`按当前用户读取PNG。

图片二进制存于Compose的 `image-assets` 命名卷，web / worker挂同一目录 `/app/image-assets`；开发Node可用服务端 `IMAGE_ASSET_DIRECTORY` 指定，默认忽略目录 `web/.data/image-assets`。数据库通过job关联保存描述、Seed、模型、参数、工作流哈希、尺寸、字节数、SHA-256、MIME与状态，不存大图Base64。

## 备份与回退

新增迁移前先用既有 `scripts/selfhost-backup.ps1 -EnvFile '<已有私有环境文件>'` 备份。之后备份必须同时覆盖PostgreSQL、现有Vault主密钥和图片卷；SQL备份脚本本身不包含图片文件。可另用 `docker compose --env-file '<已有私有环境文件>' cp web:/app/image-assets '<专用图片备份目录>'` 复制图片。恢复时先停写入、恢复数据库 / 同一主密钥与对应图片卷，再核对资产哈希。

日常回退：会话明确切回原默认模型、停用本地模型 / 新图片提交。已有历史与图片可保留。代码降级保留新增表和图片卷，不执行 `docker compose down -v`。0038的SQL回滚仅允许新功能无数据且GPU无持有者时运行；有数据会主动拒绝破坏性回滚。恢复备份应在独立库预演，不能为迁移失败覆盖真实库。

## 验证与后续接口

`npm run check` 不调用真实模型。`npx tsx scripts/local-model-probe.ts <本机私网Base URL> <Model ID>` 使用明确合成材料进行真实本地协议验证，会消耗本机GPU；不读取应用聊天、云端凭据，不自动卸载模型。网络断开、截断 / reasoning-only、幂等 / 重启 / 存储失败 / GPU屏障均有自动测试。实测性能、Mock覆盖与未测试项分开记录在交付报告。

后续模型切换继续扩展配置能力声明；新图片能力通过服务端受控工作流版本、参数Schema和输出映射扩展。多模态、LoRA许可 / 资源检查、编辑输入资产、娱乐素材确认绑定及更多模型质量评测尚未实现，不假装当前已有。手机真机统一暂缓，新增检查归入[统一待办](DEVICE_ACCEPTANCE_BACKLOG.md)。

维护者可手动运行 `npx tsx scripts/local-integration-smoke.ts --run`：登记尚不存在的独立本地配置、创建合成会话和一张图片，验证幂等、资产读取与原Agent聊天。它会实际占用本机GPU、写入明确标注的测试数据，不读取云端Key，不替换已有设置。`--resume=<合成会话ID>`仅复用已保存图片检查聊天，不重新生图。现场合成证据输出到Git与Docker均忽略的 `.data/local-model-evidence`；普通check或启动流程不执行真实推理。
