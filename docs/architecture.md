# 旧档案兼容架构与安全边界

旧版独立页面与专属样式已删（2026-11-06 用户定，阶段 11b）。本文保留旧 IndexedDB 档案链的结构与恢复约束；不是当前页面清单。新 App 使用 `src/v3` 和 learn 文件记录，见 [v4 总纲](architecture-v4.md)。旧宿主未接入当前入口，迁移、备份、镜像、草稿与恢复依赖仍保留。

## 保留的运行结构

- React + Vite + TypeScript 负责界面。
- Dexie / IndexedDB 保存 macOS App 内的单用户学习记录。
- SwiftUI + WKWebView 是唯一产品入口。App 内置的 Node 服务只监听 `127.0.0.1` 并提供编译后的 `dist`；Vite 地址只用于开发和自动化测试。
- 本地服务通过本机 Codex App Server 使用 ChatGPT 订阅，固定 `gpt-6-astra`，推理强度由用户选择；另读取 RFI 官方 RSS/转录、白名单开放文章和固定映射的 Édito B2 本机副本。macOS 系统音频转换与 `transcribe.cpp` 完成本地语音转写；内嵌界面不能传入任意文件路径。
- Codex 管理登录凭据，Parcours 不读取凭据值。旧 DeepSeek 凭据与历史记录保留，但产品 AI 路径不再使用旧密钥；服务端状态接口不返回凭据。
- macOS SwiftUI 容器启动两个职责分离的 loopback 服务：完整功能服务与只处理学习档案修订和耐久镜像的档案服务各用固定端口（正式版 `43782`/`43781`，试用版与 QA 副本另有固定端口，规则见 `AppPorts.swift`）。端口被占用时容器报错并提供重试，不改用其他端口，以免页面 origin 变化使本机存储分叉；同步端口和授权令牌通过只存在于本次进程 URL 的参数配置内部界面。包内界面、Node 服务和 `Info.plist` 均由同一个 `package.json` 版本构建。

```mermaid
flowchart LR
  Mac["旧档案接口：SwiftUI + WKWebView"] <--> MacDB["App IndexedDB"]
  Mac <--> Feature["动态 loopback 完整功能服务"]
  MacDB <--> Sync["动态 loopback 本机档案修订"]
  Sync <--> Mirror["Application Support / sync-state.json"]
  Feature --> Local["白名单内容与本机能力"]
  Local --> Codex["本机 Codex App Server：gpt-6-astra"]
  Codex --> Subscription["已登录的 ChatGPT 订阅"]
  Local --> RFI["RFI 官方 RSS、音频页与转录"]
  Local --> OER["白名单开放 HTML 资料"]
  Local --> PrivateMedia["本机 Édito B2 私人媒体与忽略目录转录索引"]
  Local --> LocalSTT["macOS Audio File Convert + transcribe.cpp + 本机 GGUF 模型"]
  Mac <--> Backup["原生保存/打开面板 + Zod 校验的 JSON 备份"]
```

## 学习真相

课程与资源目录是只读源码种子。任务实际分钟与状态不接受表单写入；`LearningSession` 在页面可见且学习已经开始时累计秒数，结束后聚合到任务。题目答案、听写差异、写作定稿或复测结果决定完成状态。

新增用户实体：

- `sessions`：学习类型、起止时间、有效秒数、结果与任务关联。
- `exerciseSets` / `exerciseAttempts`：模型生成题组与逐题答案。
- `listeningAttempts`：节目引用、用户听写和差异统计，不保存官方全文。
- `localTranscripts`：本机模型生成的文本、分段、模型来源和人工确认状态；机器初稿不能作为评分参考。
- `aiAnalyses`：写作或听写分析结果，不保存 API Key。
- `preferences`：保存用户选择的推理强度、出题恢复记录等非敏感偏好。

## 外部内容边界

- RFI 只允许 `francaisfacile.rfi.fr` 官方节目 URL；音频由 App 内嵌媒体引擎直接播放官方 enclosure 地址。
- 公开文章读取只允许源码列出的 HTTPS 主机，并在重定向后再次验证主机，防止把接口变成任意 URL 抓取器。
- 私人 Drive 不由运行时服务抓取。Édito B2 是明确的本机例外：服务只从 `PARCOURS_LIBRARY_ROOT`、`~/Library/Application Support/Parcours/library/Edito B2` 或兼容用的 Downloads 固定目录发现已知文件名，通过 collection/track/document 枚举映射提供媒体，URL 不能传入任意文件路径。当前 Mac 使用 App Support 下的同卷硬链接镜像，避免依赖 Downloads TCC 权限，同时不复制第二份商业内容。
- 学生用书完整官方转录只存在于 `.gitignore` 覆盖的项目 `private-data/` 或用户的 `~/Library/Application Support/Parcours/private-data/`，不装入 DMG、不返回目录路径、不进入 IndexedDB/备份。练习册可由本机 Whisper 生成带来源信息的机器初稿；用户校订并确认后，确认文本才进入 IndexedDB 并可用于下一次听写。
- Codex 输入由服务端固定系统提示组装，用户正文按资料处理；只有主动触发相应 AI 功能时才发送关联文本。模型 JSON 经过结构、范围和题位检查；B1 叙事与 B2 单课题组另有逐题审核。审核结果与最终候选绑定，备份校验对应的课程等级和审核规则，不能把 B2 题组按旧 B1 限制误拒。

## 本地转写边界

- 服务只接受预定义的 Édito collection + track 编号，不接受界面提交的文件路径；macOS 音频由系统 Audio File Convert 转为 16 kHz 单声道 float32 PCM，并统一设有 30 分钟上限。
- 模型只能从代码中固定的 HTTPS 地址下载，或经用户选择后以原始字节导入；固定下载同时校验发布文件的 SHA-256，导入限制 2.5 GB 并校验 GGUF 文件头。模型存放在权限收紧的本机应用数据目录，`*.gguf` 也被 Git 忽略。
- 推理请求固定为法语转写与分段时间戳，不传 `initial_prompt`；单进程串行推理并复用一个已加载模型，关闭服务时释放模型。
- 模型输出永远是 `machine-draft`。只有显式人工确认才转为 `verified`；听写记录同时保存参考来源和模型 ID，避免把机器文本冒充官方转录。

## 数据恢复

导出覆盖旧实体和新增的会话、练习、听写、本地转录与 AI 分析。旧备份会迁移到当前 schema，并为空缺的新数组补默认值；导入先做结构、ID、人工确认状态和引用校验，再在一个 Dexie 事务中替换。

危险重置是一个有顺序的提交：原生保存面板先回传“已保存”，用户完成两步应用内确认后，档案服务以空 schema 覆盖 `sync-state.json`，最后才事务式清空 IndexedDB。镜像不可达时不清空；本地事务失败时尝试恢复原镜像。

### 0.8.1 阅读与写作流程

五个主分区复用既有路由，保留快捷键及旧听力入口。资料入口将完整筛选 URL 放入路由 state，教材重定向继续传递该上下文。

直接定稿在同一 IndexedDB 事务中保留 initial 与 final，原有修改版本不覆盖；备份仍验证原稿、可选修改步骤的顺序及最新定稿。课程诊断原稿的冻结保护保留。

没有可靠时间码的听力材料默认连续听读；参考句练习不计入独立听辨门槛。有时间码时只使用来源给出的片段边界，不按词数推算新的精确切点。持续播放器展示本节目各次播放的累计学习时间。
