# Parcours

Parcours 是一个本地优先的法语学习应用，只以 macOS App 交付。`main` 分支就是正式版的源码，版本号以 `package.json` 为准；学习主线、阅读、练习与记录由 `src/v3` 提供。

只维护正式版（2026-12-10 起）：试用版和旧版独立页面都已删除，旧档案的兼容模块保留但没有界面入口。学习记录格式不变。

## 当前入口与旧档案兼容

- 当前侧栏为「今天、书架、盲听、练习、我的、AI」，设置是原地弹出的浮层（2026-12-06 界面重设计，以 Neon 样机为基础）；提供主线、阅读、词句、写作、口语、盲听与考试入口，路由以 `src/v3/App.tsx` 为准。
- 新 App 记录保存在 Application Support/Parcours/learn 的文件中；开发与测试使用隔离目录，不读写真实学习档案。
- 旧版课程、资源、听写、词汇、错误日志、作品集等独立页面已删（2026-11-06 用户定，阶段 11b），不再作为当前功能入口。
- 旧 IndexedDB schema 升级、1–6 版 JSON 备份、镜像恢复、草稿保存与写作版本恢复全部保留。`src/app` 和标记保留的 `src/features` 文件只作为未接入新 App 的兼容宿主；抽出的依赖位于 `src/legacy`。以后重新接入旧档案查阅需要独立任务。

## 安装与运行

Parcours 只提供 macOS 应用。打开发布的 DMG，把唯一的 `Parcours.app` 拖入“应用程序”后运行；产品不再提供独立 Web 入口或仓库双击启动器。小范围朋友测试包若尚未公证，需要按住 Control 点击 App 并选择“打开”。

源码开发需要 Node.js 22 和 pnpm 11。`pnpm install` 会安装 `transcribe-cpp@0.1.3` 的本机绑定；macOS 直接使用系统 Audio File Convert 解码音频，不要求 Homebrew 或 FFmpeg。以下 Vite 地址只用于开发和自动化测试，不是可交付的 Web 产品：

```bash
pnpm install
pnpm dev
```

`pnpm dev` 会同时启动 Vite 与仅监听 `127.0.0.1` 的开发服务。正式 App 会把编译后的界面、本地 Node 服务和当前架构的 Node 运行时一并封装。自用版的教材和音频从 App 内的内容库读取，见下文「数据与版权边界」。

## macOS 应用与本机档案

App 在同一次构建中嵌入当前 `dist`、完整 `server/`、production 依赖和当前电脑架构的 Node 运行时；React 界面只作为 SwiftUI + WKWebView 桌面应用的内部界面层运行。

```bash
pnpm mac:test
pnpm mac:build
pnpm mac:verify
pnpm mac:smoke
pnpm mac:dmg
```

- `package.json` 的 `version` 是 macOS 产品的唯一版本来源；构建脚本会把它写入内部界面和 `Info.plist`。
- Node 运行时位于标准的 `Contents/Helpers/ParcoursRuntime`；原生 `.node`、`.dylib`、Helper、主程序与 App 会按顺序逐个签名并逐个验证，不依赖 `codesign --deep`。
- 本地 debug App 可保留 Swift 调试符号中的源码路径，但被明确限制为 `local-test`；DMG 一律使用 release 构建并拒绝任何开发者主目录或构建卷绝对路径。
- 每个副本使用固定端口（规则在 `macos/Sources/Parcours/Support/AppPorts.swift`）：正式版功能服务 `127.0.0.1:43782`、同步服务 `127.0.0.1:43781`；QA 副本（`com.xiu.parcours.qa`）43802/43801；可用环境变量 `PARCOURS_PORT`/`PARCOURS_SYNC_PORT` 或 Info.plist 的 `ParcoursPort`/`ParcoursSyncPort` 显式指定。页面 origin 决定 IndexedDB 与 localStorage，所以端口被占用时 App 报错并可重试，不再改用其他端口；本次同步端口与一次性同步令牌交给同一 App 内的前端。
- 旧档案兼容服务把 IndexedDB 复制为 `~/Library/Application Support/Parcours/sync-state.json` 的本机耐久镜像；没有账号、云端或外部上传。危险重置会先以空档案覆盖镜像，再事务式清空 IndexedDB，避免旧记录在重启后回灌。
- 旧档案中的原创课程引导答案、检查结果和阅读位置单独保存在本机，并随 JSON 备份导出；正常退出会先完成草稿与镜像保存，失败时保留重试和取消退出入口。更换课文版本后不沿用旧答案或旧检查结果，旧版引导记录仍保留在档案中。
- 保留的旧档案“导出后重置”只有在 macOS 保存面板确认备份落盘后才进入两步应用内确认；取消保存、缺少镜像授权或镜像写入失败时都不会删除学习数据。重置完成页可直接选择刚才的 JSON 恢复。
- 普通 `pnpm mac:dmg` 生成明确标注的本机 `adhoc-test` 包。`PARCOURS_DISTRIBUTION=2` 生成仅供已知朋友小范围试用的未公证 Apple Silicon 包，需按住 Control 点击后选择“打开”；公开或无障碍分发仍必须使用 Developer ID、公证和 staple 流程。
- 每个 DMG 都有相邻的 JSON 发布清单，记录版本、提交、架构、Node 版本与 SHA-256、应用和安装包 SHA-256、签名、公证、独立 App 启动和最终 DMG 只读挂载启动结果。

三种打包模式、独立环境冒烟测试、Developer ID、公证、发布清单和干净 Mac 验收流程见 [macOS 分发说明](docs/macos-distribution.md)。

## AI 服务、Codex 与推理强度

划词翻译和段落讲解固定使用 DeepSeek flash（`deepseek-flash`），只在点「翻译」或「讲解」时发送那一段。

出题、重新讲解和「再估一次」等生成任务使用「设置 › AI 服务」里选定的服务，都走各家官方 API、用自己的密钥：

- **DeepSeek**（新档案默认，2026-11-27 起）：出题用 `deepseek-v4-pro`，答案核对和盲猜检查用 `deepseek-flash`。密钥可以在「设置 › AI 服务」或首次引导里粘贴（存入钥匙串 `Parcours DeepSeek API`）；读取顺序是本档案在设置里粘贴的这一项、钥匙串项 `Parcours DSH DeepSeek API`、环境变量 `DEEPSEEK_API_KEY`、再到旧的共用项；在用后几处时设置页会写明是哪一处，输入框照常提供，粘贴后优先用粘贴的。设置页显示最近一次调用成功或失败的类型，不为此额外发请求。
- **Claude**：使用 `claude-opus-5-5`，密钥在「设置 › AI 服务」粘贴后存入钥匙串 `Parcours Claude API`；出题、答案核对和盲猜检查都用它，不再经过 DeepSeek（用户 2026-12-10 定：选哪个服务就全用哪个）。
- **OpenAI**：官方 Responses API，默认 `gpt-6.2-astra`，密钥在「设置 › AI 服务」粘贴后存入钥匙串 `Parcours OpenAI API`；答案核对和盲猜检查也用它。
- **Gemini**：官方 Gemini API（`generateContent`），默认 `gemini-4-carbon`，密钥存入钥匙串 `Parcours Gemini API`，只放在请求头里，不进网址；答案核对和盲猜检查也用它。流利度（跟读、重复朗读、4/3/2 限时复述）和口语（陈述与追问）的录音分析也固定使用 Gemini，只在用户主动点「分析录音」时发送学习者自己的录音和必要参考文本。
- **Codex**（界面不再提供）：以前通过本机 Codex App Server 使用 ChatGPT 订阅、固定 `gpt-6-astra`。选过它的档案会被提示重选；代码保留。

默认模型名取自各家官方模型页（2026-12-09 核对），账户里没有该模型时「检查连接」会直接说明。AI 侧栏可以从账户的模型列表里另选。

已保存的选择保持不变；没有保存过选择的档案按 DeepSeek 处理。任何服务失败都只显示错误，不自动切换服务或模型。

Claude、OpenAI、Gemini 和 Codex 的推理强度在同一设置里选择（Gemini 只有低、中、高三档，更高的选项按高发送），「默认」表示不发送强度、由服务自行决定（Codex 未选择时为 `low`，可选项以本机 Codex 模型列表为准）；DeepSeek 生成任务不发送强度。更高强度通常需要更多时间和额度。选择保存到本机档案，下次 AI 操作生效；同一题组的生成、修复和审核保持同一选择，不自动提高强度。

只有主动点击相应 AI 功能时，相关文本或学习者录音才会发送。单课语法练习会附上当前原创课的原文、讲解和易错提醒；自选短段保留为独立来源，同级综合复习不附带某一课的讲解。录音分析只在用户主动点「分析录音」后发给 Google（Gemini）。Codex 调用使用临时会话，不把学习任务作为 Codex 侧边栏项目保存。

旧档案中记录的模型、题组及核对来源保留；密钥不会在迁移时自动删除。

## 本机法语朗读

朗读使用 Qwen3-TTS 1.7B Base 的 MLX 8-bit 模型及一份固定的合成法语女声参考，在 Apple Silicon 上离线生成 24 kHz 音频。它不模仿特定真人；模型采用 Apache 2.0 授权，权重约 2.89 GiB。选本机朗读时，生成、缓存和调速都在本机完成，不会把朗读内容发送到远端服务（改选 Google 的情况见上文）。最低系统版本为 macOS 14。

设置中的“朗读女声”显示实际模型和准备状态，可以试听、停止及调整速度。首次朗读需要加载模型；停止也会取消生成。较长阅读文本按完整句优先分段，逐段朗读；生成截断、空白或返回格式不完整时显示失败，不把残缺音频当成成功朗读。

上线前的评估分别检查内容增删/合成失败、发音与流利程度、自然度。盲转写与机器自然度评分仅提供辅助证据，不能保证所有未来输入零错误，也不能替代法语母语者的逐句试听。

开发机准备语音资源（已安装的 App 不依赖 uv、Homebrew、开发目录或联网下载）：

```bash
./script/prepare_speech_runtime.sh
artifacts/speech-runtime/python/bin/python3.12 script/prepare_speech_model.py
```

构建会验证固定权重的大小与 SHA-256，复制独立 Python/MLX 运行时，并逐个签署所有原生依赖。AI 服务的模型和推理强度设置与朗读模型相互独立。

### 语音转写与法语朗读：本机或 Google

「设置 › 语音与朗读」里，语音转写和法语朗读各有一个二选一，默认都是本机（用户 2026-12-11 定）；已有档案和新档案都不会因此开始向 Google 发送任何内容。

- **语音转写**：本机 Whisper large-v3-turbo，或 Google `gemini-transcribe-1`（Gemini API 的 Interactions 接口，语言固定 `fr-FR`）。改选 Google 后，只有学习者自己的录音（口语陈述与追问、流利度、模考口语）的转写发给 Google；课本、Édito、内容库和听力材料的音频永远由本机模型转写，不受这个选择影响。
- **法语朗读**：本机 Qwen3-TTS，或 Google `gemini-3.8-flash-tts`（预置声音 Aoede）。改选 Google 后，只有用户主动点的朗读（喇叭按钮、划词或右键朗读、设置里的试听）把那段文字发给 Google；考官提问的自动朗读和跟读的下一句预载仍在本机生成。Google 没有语速参数，朗读默认速度照旧由播放器调速。
- 两项都用「设置 › AI 服务」里粘贴的 Gemini 密钥（钥匙串 `Parcours Gemini API`），密钥只放在请求头 `x-goog-api-key`。没有密钥时 Google 选项仍可选，选中后那一行提示「还没有 Gemini 密钥」。Google 失败（没有密钥、密钥无效、额度、频率、断网、超时）时显示固定的中文说明，不改用本机，也不显示 Google 返回的原文。
- **口语考官**：默认「只录音」（考试口语只在本机录音，没有考官，和以前一样），或 Google `gemini-4-live`（Live API，实时语音对话）。改选 Google 后，样题分项练习和模拟考的口语考试段可以和考官实时对话：对话期间学习者的实时语音和考官指令（服务端按等级写好的 DELF/DALF 口语流程，不含题目原文）发给 Google，考官的语音和双方转写从 Google 传回。页面用 WebSocket 直连 Google，但拿不到密钥：服务端用密钥向 `v1beta/auth_tokens` 换一次性的短期凭证（锁定模型和全部会话设置），页面只拿这张凭证。结束对话后，双方转写存为这次口语的转写稿，学习者一侧的录音照旧存本机；考官不打分，结构建议和自评仍走交卷后的原有流程。断线、没有密钥、凭证失败都显示固定的中文原因，不改用本机录音代替。
- Édito 与私有教材的音频、样题的题目原文不发送给 Google。

## 配置本地语音转写

旧版独立「语音转写」设置区块已删（2026-11-06 用户定，阶段 11b）；服务端本机转写能力保留，新 App 的设置入口不受影响。转写服务会检查 `transcribe.cpp`、macOS 系统音频解码和本机 Metal/CPU 后端，并只提供一个模型：Whisper large-v3-turbo Q5（约 620 MB；用户 2026-12-11 定只留一个，以前下载的 Whisper Base Q5 文件留在磁盘上，不再列出也不再使用）。模型可以从固定的 Hugging Face 官方项目地址下载，也可选择已经下载的 `.gguf` 从本机导入；默认保存在 macOS 的 `~/Library/Application Support/Parcours/models`，不会进入仓库或学习档案备份。

模型转录固定使用法语、分段时间戳，并关闭 `initial_prompt`。生成结果带模型、后端、设备、耗时和截断状态，先以“机器初稿”保存；只有人工校订并确认的文本才可用于下一次听写。模型下载与使用许可独立于 Parcours 源码，请在下载前核对对应模型页。

## 验证

```bash
pnpm check
pnpm test:e2e
```

测试包含数据与备份不变量、RFI RSS/转录解析、学习记录、当前界面与保留的旧档案兼容逻辑；实际 macOS 运行按交付目标另行验收。

## 推送前检查

`git push` 时，pre-push 钩子只看这次新推上去的提交：用 gitleaks 扫描凭据，并拦下新增的超过 50 MB 的文件；本机没有 gitleaks 时直接拒绝推送（`brew install gitleaks`）。

- 安装：`./script/install_git_hooks.sh`。钩子装在 Git 公共目录，一次安装对所有工作树生效；`script/git-hooks/pre-push` 改动后要重新运行。
- 误报：先看输出确认不是真凭据（值已打码，按文件和行号去查）。确认后，把输出里的 `Fingerprint` 写进仓库根的 `.gitleaksignore`，或者只对这一次推送用 `PARCOURS_SKIP_PUSH_CHECKS=1 git push ...`。这个开关由人决定，脚本和自动化不要设置。

## 数据与版权边界

- 新 App 学习记录保存在 learn 文件目录；旧档案保留在 IndexedDB，并以 `~/Library/Application Support/Parcours/sync-state.json` 维护本机耐久镜像。用户主动导出时才生成 JSON，不上传云端。
- 私人教材和音频（课本、考试、ac-fle、练习书、《电影手册》、Édito B2、个人笔记和资料、whisper 模型）统一放在内容库 `~/Documents/Parcours 内容库/`（用户 2026-12-03 定）：
  - **进自用版安装包，只读**：自用版打包时复制进 `Parcours.app/Contents/Resources/ContentLibrary`，按内容库的 `SHA256SUMS` 校验后设为只读，App 和 DMG 都标「自用版·不可分发」。做法见 [macOS 分发说明](docs/macos-distribution.md) 的「自用版内封内容库」。
  - **只进单独的私有内容库仓库，不进本仓库**：本仓库自 2026-12-10 起公开，只放源码、原创题和开放许可资料；测试夹具用自编内容。
  - **不进可对外分发的安装包**：朋友试用包（`PARCOURS_DISTRIBUTION=2`）和正式分发包（`PARCOURS_DISTRIBUTION=1`）带内容库会直接报错退出。
- App 把两层内容合起来读：先读 App 内的内容库，找不到再读本机档案（`~/Library/Application Support/Parcours/` 下的 `content/`、`library/`、`private-data/`、`models/`），同一份内容两层都有时以内容库为准。所以没有内封内容的旧档案照常能用。读取路径集中在 `server/contentLibrary.mjs`。
- 运行时的写入只落在本机档案：AI 新加的书（`library/books`）、《电影手册》重新整理出的文章索引（`private-data/cahiers-articles.json`，读取时和内容库的索引合并）、下载或导入的 whisper 模型、例句覆盖（`content/overrides`）、各种缓存。App 不写内容库。
- 测试、开发页面和 demo 只用自编的占位内容，不读内容库，也不读真实档案。
- 书库导入的书（`library/books`）随「导出一份备份」一起进 zip（放在 learn 文件夹内的 `.parcours-library/books`），从备份恢复时一并替换，原书库改名为 `books.before-restore-<时间>` 保留；旧备份不带书库，恢复时书库不动。删除的书进书库内的「最近删除」（`.trash`），不进备份。细节见 [docs/library.md](docs/library.md)。两台 Mac 之间用「导出一份备份」和「从备份恢复」搬学习记录；内容库本身、本机档案里的旧内容、模型和缓存都不随备份走，新 Mac 装自用版就有内容库。
- Édito B2 的原文和音频只由本地服务只读播放；Édito 页面里不提供划词翻译、讲解等 AI 功能，Édito 文件也不导入书库、不做 AI 整理（Édito 有自己的入口）。其他地方不按内容拦截 Édito（用户 2026-12-06 定）。自用版从内容库的 `edito/` 读取（转录索引是 `edito/student-transcripts.json`）；没有内容库时读 `~/Library/Application Support/Parcours/library/Edito B2` 和 `private-data/`，开发时也可以读 Git 忽略的 `private-data/`（`scripts/build-edito-private-index.py` 生成）。
- L’Atelier RÉEL 等旧资源目录页面已删（2026-11-06 用户定，阶段 11b）；相关记录的出处与服务端受限读取接口保留。
- RFI 音频直接播放官方地址，官方转录只在当前听写会话中用于比较，不写入仓库或备份。节目列表联网时更新并存到 `~/Library/Caches/Parcours/daily-listening`，断网时用最近一次存下的列表。
- Google Drive 同步还没测过，设置页的入口先收起来（2026-12-03），启动时也不再自动同步；服务端代码保留。
- 凭据一律不进仓库、安装包、日志或交付物。Codex 登录由 Codex 桌面端管理，DeepSeek、Claude、OpenAI、Gemini 的密钥由钥匙串保管；Parcours 不把任何凭据写进学习档案、备份或安装包。
- Whisper GGUF 模型：自用版从内容库的 `models/` 读取；也可以在设置里下载或导入，保存在 Parcours 本机应用数据目录。机器转录初稿与确认状态属于用户学习档案，可随备份导出，但模型文件和音频不会进入备份。
- 学习者自己的录音默认只在本机回放或由本机 Whisper 转写，不随学习记录备份；用户在「设置 › 语音与朗读」把语音转写改选 Google 后，这些录音的转写才发给 Google（`gemini-transcribe-1`）；只有在流利度或口语页面主动点「分析录音」后，该段录音连同必要的参考文本或题目才会发给 Google（Gemini），分析结果随对应练习记录保存在本机 learn 目录。Édito 及课本、杂志等私有教材的音频不发给任何模型。

## 文档

- [旧档案兼容架构与安全边界](docs/architecture.md)
- [macOS 分发说明](docs/macos-distribution.md)
- [学习系统设计稿](docs/learning-system-v3.md) 与 [新应用架构](docs/architecture-v4.md)
- [书库与备份](docs/library.md)
- 界面：2026-12-06 重设计的 [e2e 对照表](docs/redesign-1206-e2e-map.md) 和 [旧样式遗留清单](docs/redesign-1206-css-leftovers.md)；[v5 界面规范](docs/design-v5.md) 只作历史参考
