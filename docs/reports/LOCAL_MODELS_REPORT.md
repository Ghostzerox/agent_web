# 本地模型接入实施与验收记录

源码基准：交接材料 `0fcb948f1c2c09f0f19784a4ad7230ce02c5be99`；实际实施起点 `541b5aa`。本报告区分实际部署、协议推理、合成自动测试和未验收项。操作说明见[本地模型指南](../LOCAL_MODELS_GUIDE.md)。

## 架构核验与实施范围

既有流程为Agent策略→分层Prompt→服务端Vault模型配置→measuredProvider→SSE→消息树；Persona、相关记忆、知识检索和分支摘要在原服务端装配，PostgreSQL持久化。后台生成与通知由常驻Worker承载。Plugin Gateway是受控能力调用，原项目没有通用自主工具循环。Web与APK复用React页面和API。

交接时建议的Image Provider、作业与资产模块此前不存在。此次才新增独立图片链路、六张表和共享客户端入口；文本侧复用既有Provider，未引入Ollama SDK、Python镜像或新的Agent框架。工作流从用户本机成功PNG提取并脱敏，节点映射不是推测值。

依赖顺序：网络与协议→保留云端的会话模型配置→跨进程GPU租约→固定图片工作流 / 作业 / 存储→共享UI→迁移、集成、Docker与APK验收。已完成代码修改；下列现场验收结果在实际执行后记录。

## 实际部署核验

| 项目 | 结果 |
|---|---|
| Windows / WSL | Ollama在Ubuntu systemd中运行；Windows localhost在启动WSL后可访问 |
| Ollama版本 / 模型 | 0.40.26；目录包含qwen3.5:4b-q4_K_M与9b-q4_K_M；本轮推理选择4B |
| 模型目录 | `/mnt/ollama-e/AI-Lab/models/ollama`，对应E盘；未修改挂载、目录或systemd |
| ComfyUI | 0.50.0，commit `908b255d84823bcd8449ce149bdd1ef3706a6490`；Windows Portable |
| 资源 | 实际object_info与磁盘均确认INT8扩散、FP8文本编码、ae VAE；无新增下载 / 节点 |
| Windows | localhost11434模型目录、8188system_stats均200 |
| Docker web / worker | 两个容器经host.docker.internal访问两个服务均200；实际图片执行器位于worker同一网络 |
| WSL→ComfyUI | localhost及动态读取Windows网关均不能访问；未改监听。生产执行器使用Docker，未依赖此路径 |
| Open WebUI | 未发现运行容器 / 服务 / 常用端口，界面验收未执行；原localhost监听未改变 |
| 网络调整 | 无需修改Ollama监听或重启；未关闭防火墙，未开放模型公网入口，未保存临时WSL IP |

GPU实际为RTX5070 Laptop，8151MiB总显存，驱动582.05。生成前的瞬时显存读数不是生成峰值。系统内存16GB为用户提供；未测系统峰值，不填零。

## 真实本地LLM协议测试

合成材料，不读取或发送私人聊天；无付费云端调用。首次流式连接：首Token20914ms，总20972ms，38输入Token / 5输出Token，正常stop、正文“本地连接成功。”。后续热启动测试，UTC `2026-12-31T19:07:36Z`：

| 场景 | 实测 |
|---|---|
| 两条system + user / SSE | 首字372ms，总453ms，36输入 / 5输出，stop |
| JSON模式 + thinking off | 合法JSON，首字387ms，总600ms，38输入 / 11输出，stop |
| 合成较长上下文 | 8030字符，1541输入 / 10输出，正确返回末尾标签；首字816ms，总934ms |
| 缓存字段 | 热调用返回cached_tokens；例如36输入中32命中，不代表长期平均命中率 |
| 取消 | 已看到delta后AbortController取消被客户端观察；上游计算是否瞬时停止未独立证明 |
| 思考与正文 | 实际兼容接口单独返回reasoning；Provider只采纳content。reasoning_effort=none的合成调用无思考正文混入 |
| 长度边界 | 更长合成输入曾收到400；不把“能处理8030字符”称为无限上下文，不静默截取历史 |

Tokens/s、峰值显存、系统内存峰值均未专门测量。9B推理、视觉输入、模型总体专业质量未验收。原云端回归使用既有契约与Mock，不冒充本轮真实云端推理。

## 测试与交付状态

- 最后一次完整check通过172文件 / 762项；随后补充工作流指纹保护与模型切换摘要刷新，定向4文件 / 34项通过（本地模型与图片14项），并重做静态检查。80例Prompt请求与fixture快照未变，只更新经审查的源码指纹。
- 新增持久化合成测试覆盖模型配置 / Vault / CAS、无隐式付费切换、请求幂等、提交回执丢失、执行器重启、GPU屏障、保存失败与仅保存重试、输出路径校验、迁移拒绝有数据降级；这些不是实际生图成功证据。
- 数据库迁移前已生成现有库备份；未覆盖私有环境文件或云端配置。接入前后原凭据行数、密文指纹与Provider / URL / Model指纹完全一致。新增0038及配套受保护回滚，历史迁移校验保持。
- Docker生产构建 / 部署通过，web健康，worker运行，原PostgreSQL / 搜索卷保留，新增图片卷已挂载两进程。真实postgres-js续租首次暴露Date裸插值错误，已改为Drizzle列类型编码并补充驱动参数回归；部署后acquire / renew实测均true。
- 真实Agent生图：任务`9eddf165-3bfe-435b-91df-57cfb772be2b`，1024×1024、Seed20270101；排队2284ms，生成及轮询20636ms，下载保存140ms。PNG1195691字节，SHA-256 `8bde3084988d6af1ac11e4a74daaf402d952f13b20ab11d8b9863ff66e529407`。重复请求返回同一作业；容器重建后重读哈希一致，不重新生成。
- 真实Agent聊天：UTC `2026-12-31T19:20:41Z`，完整原有Agent装配→显式本地模型→SSE→持久消息，回复“本地 Agent 连接成功。”，实际模型qwen3.5:4b-q4_K_M；生图后加载首字32247ms，总32437ms，没有自动卸载ComfyUI。随后只读ps显示context_length4096、Qwen显存3160062032字节；瞬时总显存7087MiB，不当成峰值。Chat envelope不含本地服务地址。
- Web生产浏览器16项通过，覆盖原消息树 / 停止 / 模式 / Prompt导出 / 公式 / 用量，以及新增显式模型选择、生图幂等交互、刷新恢复和390px无横向溢出。这些点击测试使用Mock；实际推理证据是上面的独立现场闭环。
- 本地React实际Bundle使用同一浏览器用例2项通过；最初受限沙箱预览端口不可达，换到与Edge相同权限环境、仅回环监听后通过，没有修改产品代码绕过网络。生产真实页面还只读确认PNG实际加载为1024像素，小屏无横向溢出。
- Debug APK已由既有脚本重新构建，Gradle成功、包内本地客户端 / API Origin校验通过、apksigner v2签名通过。产物：`web/android/app/build/outputs/apk/debug/app-debug.apk`，5741168字节，SHA-256 `0b0ca7ff729ffdf36f0df37ea712d9560d402ca45c65bf5c02c9dbc6ab5da4a8`。API Origin继续为原Tailscale地址，不含模型服务直连或remote-shell。源代码为本报告同一交付提交；未安装真机。
- 无真实付费云端调用，共享付费测试余额未重置、未支出。真实本地协议、图片 / 会话读写和Mock回归结果均按上面范围区分，未将Open WebUI或华为真机列为通过。

## 文件清单与未交付边界

主要新增：`modelProfiles.ts`、`modelProfileService.ts`、`localEndpoint.ts`、`localGpu.ts`、配置 / GPU / 图片Repository、`images/contracts.ts`、ComfyUI Provider / 工作流 / Worker / 存储、两个API路由、模型与图片UI、0038迁移及回滚、合成测试、浏览器测试、本地协议探测脚本。主要修改：原Chat / Provider / Summary / measuredProvider、消息model持久化、平台PNG导出、原Worker入口、Compose图片卷与Docker目录权限、源码基线和迁移回归。完整文件以提交diff为准。

仍保留：Open WebUI实际界面测试、断电级灾备、9B与持续并发性能、统一华为真机、娱乐素材自动绑定、LoRA / ControlNet / 编辑和多模态。外部程序不受应用GPU租约控制，不能承诺永不OOM。回退优先停用新服务并切回原默认模型，保留新表 / 图片卷；有数据时不强制执行0038的破坏性回滚。

## GitHub与官方协议参考

- [Ollama](https://github.com/ollama/ollama)、[OpenAI兼容说明](https://docs.ollama.com/api/openai-compatibility)：复用兼容接口，能力通过本机实际请求核验，不复制完整推理框架。
- [ComfyUI](https://github.com/Comfy-Org/ComfyUI)、[服务端API实现](https://github.com/Comfy-Org/ComfyUI/blob/master/server.py)、[官方API示例](https://github.com/Comfy-Org/ComfyUI/blob/master/script_examples/basic_api_example.py)：学习prompt / history / queue / view，与本机版本源码交叉核对。未用全局interrupt冒充单任务取消。
- [Open WebUI](https://github.com/open-webui/open-webui)、[图像功能说明](https://docs.openwebui.com/features/image-generation/)：学习独立图像后端与模板映射，不整体引入客户端或重复Agent系统。

当前源码与已安装运行时优先于上游滚动文档，不根据高Star就安装或替换依赖。
