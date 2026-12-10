# Parcours macOS 分发说明

## 三种构建模式

Parcours 明确区分本机开发测试、已知朋友小范围试用和正式分发。三者的签名与 Gatekeeper 边界不能混用。

本机测试包使用 ad-hoc 签名，不进行公证：

```bash
PARCOURS_NODE_RUNTIME="$HOME/.local/bin/node" pnpm mac:dmg
```

输出文件名包含 `adhoc-test`，App 与 DMG 内都包含 `NOT-FOR-DISTRIBUTION` 标记，发布清单中的 `distributionReady` 必须是 `false`。这种包只用于本机验证。

朋友试用包同样使用 ad-hoc 签名且不公证，但会执行仓库外复制、最小系统 PATH、全新 HOME 与数据目录的独立启动测试：

```bash
PARCOURS_NODE_RUNTIME="$HOME/.local/bin/node" \
PARCOURS_DISTRIBUTION=2 \
pnpm mac:dmg
```

输出文件名包含 `friend-test`，DMG 内含中文安装说明；发布清单必须同时显示 `packageAudience: "friend-test"`、`friendTestReady: true`、`isolatedBundleSmoke: "passed"`、`mountedDmgSmoke: "passed"`、`distributionReady: false` 和 `gatekeeperOverrideRequired: true`。接收者须使用 Apple Silicon Mac 与 macOS 14 或更高版本，把 App 拖入 Applications 后按住 Control 点击并选择“打开”。不得要求接收者关闭 Gatekeeper 或运行解除隔离命令，也不得把这种包公开发布。

正式分发包必须使用 Developer ID Application，并同时公证 App 和 DMG：

```bash
PARCOURS_NODE_RUNTIME="$HOME/.local/bin/node" \
PARCOURS_DISTRIBUTION=1 \
PARCOURS_SIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
PARCOURS_NOTARY_PROFILE="parcours-notary" \
pnpm mac:dmg
```

`PARCOURS_NODE_RUNTIME` 必须指向 Node.js 22，并与当前 Mac 架构一致。构建会记录 Node 的准确版本、复制前 SHA-256 和最终签名后 SHA-256。

## 自用版内封内容库

自用版是本机测试包（ad-hoc 签名、不公证）的一种，额外把私人内容库复制进 App，换一台 Mac 装上就能直接用教材、考试、杂志、Édito 和 whisper 模型。内容库是本人自用的版权材料（用户 2026-12-03 定），**只能**进这一种包：

```bash
PARCOURS_NODE_RUNTIME="$HOME/.local/bin/node" \
PARCOURS_CONTENT_LIBRARY="$HOME/Documents/Parcours 内容库" \
pnpm mac:dmg
```

- 只允许 `PARCOURS_DISTRIBUTION=0`（默认）。`PARCOURS_DISTRIBUTION=1` 或 `2`、`PARCOURS_PACKAGE_AUDIENCE=friend-test`/`distribution` 或 Developer ID 签名带上这个参数，脚本在构建前就以退出码 2 报错。
- `script/bundle_content_library.sh` 把内容库复制到 `Contents/Resources/ContentLibrary`（不跟随符号链接，源目录里有链接直接报错；不复制 `.DS_Store`），用源目录的 `SHA256SUMS` 逐个校验，并确认文件数、总字节数和 `manifest.json` 的 `totals` 一致；没有 `SHA256SUMS` 时只按 `totals` 校验。校验通过后整个目录设为只读，再随 App 一起签名。源目录只读不改。
- App 显示名是「Parcours 自用版·不可分发」（`.app` 文件名仍是 `Parcours.app`，覆盖安装原来的 App，不会出现两个同 ID 的 App）；`NOT-FOR-DISTRIBUTION.txt` 写明内含私人版权内容。DMG 文件名是 `Parcours-<版本>-<架构>-自用版-不可分发.dmg`，卷名「Parcours 自用版·不可分发」，DMG 里也有中文说明。
- `BuildMetadata.plist` 和发布清单记录 `contentBundled: true`、`edition: "自用版·不可分发"`、内容库版本、文件数、字节数和校验方式；清单的 `distributionReady` 和 `friendTestReady` 都是 `false`。`verify_macos_bundle.sh` 发现非自用包里有 `ContentLibrary` 会直接失败，并检查内容库只读、无链接。
- Swift 外壳看到 `Contents/Resources/ContentLibrary` 时，把路径作为 `PARCOURS_BUNDLED_CONTENT` 传给 Node；Node 先读内容库，找不到再读本机档案（`server/contentLibrary.mjs`）。所有写入都在本机档案。
- 体积：内容库约 8.2 GB，打包要复制、校验、签名并压缩这些文件，需要十几 GB 的空闲磁盘，用时明显更长。`script/check_bundle_size.mjs` 只检查前端 JavaScript 分块，不限制安装包体积，因此不用调整。
- 打包脚本的检查（复制、校验、只读、拒绝非自用模式）由 `script/test_content_library_bundle.sh` 用临时目录里自编的占位内容库验证，`pnpm mac:test` 会跑它；不会读真实内容库。

## 离线语音资源

0.8.0 的朗读使用固定 Qwen3-TTS Base 模型和包内 Python/MLX，最低 macOS 14、Apple Silicon。开发机先运行 `script/prepare_speech_runtime.sh` 和 `script/prepare_speech_model.py`；模型与运行时缺失时构建明确失败。运行时路径位于 `Contents/Resources/RuntimeApp/SpeechRuntime`，所有 Mach-O 随 App 签署。隔离包测试会实际合成一段 24 kHz 法语并检查退出后没有语音进程残留。

## 公证凭据

发布者需要在自己的钥匙串中预先建立 `notarytool` profile，例如：

```bash
xcrun notarytool store-credentials "parcours-notary" \
  --apple-id "APPLE_ID" \
  --team-id "TEAM_ID" \
  --password "APP_SPECIFIC_PASSWORD"
```

不要把 Apple ID、专用密码、API 私钥、证书导出文件或钥匙串内容写入仓库。构建脚本只接收签名身份名称和本机钥匙串 profile 名称。

## 签名与公证顺序

构建脚本执行以下门禁：

1. 删除服务器测试文件、`.DS_Store`、前端 source map 和重复 Web 资源。
2. 把 Node 放到 `Contents/Helpers/ParcoursRuntime`。
3. 逐个签署 production 依赖中的 Mach-O、`.node` 与 `.dylib`。
4. 使用单独的最小运行时权限签署 Node Helper；权限不含 `get-task-allow`。
5. 签署 Swift 主程序，再签署整个 App。
6. 逐个执行严格签名验证，并确认所有正式代码使用同一个 TeamIdentifier。
7. 公证并 staple App。
8. 创建、签署、公证并 staple DMG。
9. 只读挂载最终 DMG，从镜像内再次复制 App 到全新 HOME 与最小 PATH 环境启动。
10. 生成相邻的 `*.manifest.json` 发布清单。

任一步失败都不会生成 `distributionReady: true` 的清单。正式分发还要求 Git 已跟踪文件没有未提交修改。

## 发布清单验收

只有同时满足以下条件的 DMG 才能作为无需绕过 Gatekeeper 的正式分发包：

- 文件名不含 `adhoc-test`；
- 相邻 manifest 的 `distributionReady` 为 `true`；
- `signingMode` 为 `developer-id`；
- `hardenedRuntime` 与 `stapled` 均为 `true`；
- App 与 DMG 的公证状态均为 `Accepted`；
- manifest 中的 `artifactSHA256` 与实际 DMG 一致。

朋友试用包是显式的次级通道：只允许发给知情的已知测试者，并按上一节核对 `friendTestReady`、`isolatedBundleSmoke`、`mountedDmgSmoke` 和中文安装说明。它不满足正式分发条件，`spctl` 拒绝是未公证包的预期结果。

可复核：

```bash
shasum -a 256 artifacts/Parcours-*.dmg
codesign --verify --strict --verbose=4 build/Parcours.app
spctl --assess --type execute --verbose=4 build/Parcours.app
xcrun stapler validate build/Parcours.app
xcrun stapler validate artifacts/Parcours-*.dmg
./script/smoke_macos_dmg.sh artifacts/Parcours-*.dmg
```

## 干净 Mac 验收边界

正式分发的最终验收必须在没有项目源码、pnpm、开发版 Node、Homebrew 包和用户私人资料的新 macOS 账户或另一台 Mac 上进行，并保留下载产生的 quarantine 属性。朋友试用包也应至少在另一台符合系统要求的 Mac 上复核一次 Control-click 打开路径。至少验证：

- DMG 可打开并拖入 `/Applications`；
- 正式分发包第一次双击不要求“仍要打开”绕过 Gatekeeper；朋友试用包按中文说明通过 Control-click 打开；
- App 内嵌 Helper 能启动两个本机服务；
- 学习档案写入该用户自己的 Application Support；
- 导出与导入可用；
- 退出后没有遗留 Helper 进程。

安装包不内嵌 FFmpeg。macOS 版通过系统自带的 `/usr/bin/afconvert` 把 MP3 转为 16 kHz 单声道 Float32 PCM，因此干净 Mac 不需要 Homebrew；构建和运行验收会检查这一系统组件与实际转码路径。

当前脚本按构建机架构生成单架构 DMG。Apple Silicon 包不会在 Intel Mac 上原生运行；正式邀请测试前应明确朋友的 Mac 架构，或分别构建并验证两个架构。
