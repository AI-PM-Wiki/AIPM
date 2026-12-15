# 浏览器用例

用例使用真实构建产物、Chromium、Agent 服务和批注服务。模型请求经记录代理发送到明确授权的 HTTPS 端点，响应按原始字节转发。工具参数要求通过用户消息提交给模型，断言检查模型的实际行为。

## 发布检查

在已提交改动的独立工作树中使用 `--plan` 查看本次 PR 的文件、命中原因、用例名称、子模块及环境变量名称。仅查看清单时不会构建、调用模型或登录。目标为 `main` 时把命令中的 `dev` 改为 `main`。

```bash
git fetch origin
uv run --frozen --group browser python scripts/release_check.py dev --plan
uv run --frozen --group browser python scripts/release_check.py dev
```

站点构建需要 `mkdocs-material`。登录、批注、智能高亮、问答和总结使用统一的 `aipm-server` 子模块，运行环境使用 Node.js 24.12+ 或 26。现有浏览器用例通过根目录的 `agent-server` 和 `annotation-server` 符号链接访问其中的功能模块。比较 `annotation.js` 需要 `aipm-server/annotation-server` 或仓库根目录安装的 TypeScript。批注界面与点赞用例还需要 `ego-browser`。准备全部依赖时执行以下命令。

```bash
git submodule update --init --recursive --jobs 3
npm --prefix aipm-server run setup
npm --prefix aipm-server run typecheck
uv sync --frozen --group browser
uv run --frozen --group browser playwright install chromium
```

清单中有模型或 OAuth 配置且当前环境未提供时，使用以下命令加载本机授权文件。脚本只向各个浏览器模块传递它需要的测试凭据。

```bash
git fetch origin
uv run --frozen --group browser --env-file ~/.config/ai-pm-wiki/test.env python scripts/release_check.py dev
uv run --frozen --group browser --env-file ~/.config/ai-pm-wiki/test.env python scripts/release_check.py main
```

### 统一后端界面验收

发布检查的 `check_ai_platform` 模块运行独立的统一服务，验证普通会话的管理权限、访客权限、个人模型连接、密钥隔离、密度切换与撤销、快速摘要、精读、思维导图、拓展阅读和联网回答。使用真实模型和外部检索，会消耗配额。

`test_account_menu_and_private_notes` 与 `test_local_selection_and_nested_replies` 验证用户中心的选区批注、整篇评论、回复归类和原文定位，覆盖本机划线、私有评论、回复对象、单条删除、保留后续回复与刷新。响应式布局用例还会检查手机导航的行列、站内栏目切换和屏幕边界。

要检查持续运行的预览站点，可用 `uv run mkdocs serve --livereload --dev-addr 127.0.0.1:8036` 启动站点，并按照 [统一后端说明](../../aipm-server/README.md) 启动预览服务。个人服务用例会把授权模型凭据填入隔离的 Chromium 标签页，只能在受信任的本机预览上运行。

```bash
mkdir -p meta/runtime
TMPDIR="$PWD/meta/runtime" uv run --frozen --group browser python test/browser/platform_acceptance.py
TMPDIR="$PWD/meta/runtime" uv run --frozen --group browser --env-file ~/.config/ai-pm-wiki/test.env python test/browser/platform_personal.py
```

### 选择范围

脚本从 `origin/dev` 或 `origin/main` 与当前提交的共同祖先计算完整差异。重命名同时检查原路径和新路径，多个改动取并集。站点改动保留空白、构建、字符、上游引用、导航和站内链接检查。只修改仓库说明时执行空白与上游引用检查，单元测试文件单独改动时执行相关单元测试。

| PR 内容 | 浏览器检查 |
| --- | --- |
| 普通正文或插图 | 根据用例直接引用的页面、书籍、公式、导航等选择。普通正文无需浏览器 |
| 批注卡片样式、署名、短引文 | 批注界面、点赞、手写草稿、智能批注及相关设置和搜索交互 |
| 批注登录、存储、许可或服务 | 扩展到涉及的登录、缓存、Agent 确认和真实服务检查 |
| `aipm-server` 版本更新 | 同时检查批注、登录、智能高亮、助手、图表及移动端，执行统一后端类型检查 |
| 用户中心、管理页面及 AI 设置 | 对应的账号、批注和阅读交互，AI 设置还覆盖助手与模型调用 |
| 仅修改 `mkdocs.yml` 的 `nav` | 文章导航、站点切换、书籍导航、阅读设置、搜索和智能批注 |
| 主题、共享构建、测试运行器或无法识别的路径 | 全部浏览器检查 |

从 `scripts/release_scope.py` 维护对应关系。新增浏览器模块在登记依赖前每次都会执行。使用 `--plan --base <基准提交> --head <目标提交>` 可以用当前测试清单核对历史差异，两个参数仅限查看范围。GitHub Actions 的 Check Scripts 根据 `scripts/ci_scope.py` 选择 Python 单测、JavaScript 单测、TypeScript 编译和格式检查。手动触发时执行全部脚本检查。

浏览器模块共用本次构建，需要写入资源的模块使用独立副本。历史版本单独构建。依赖特定回环网址的导航、公式和智能批注测试可与主站构建并行。macOS 默认最多并行三个模块，其他平台默认四个。其中真实模型模块最多两个，使用 ego-browser 的模块依次执行。指定固定服务端口时使用 `--jobs 1`。

在主仓库 `meta/development/release-checks/` 中查看各项日志、浏览器报告与 `summary.json`。同一仓库的多个工作树可以共享通过记录。

- `dev` 有浏览器模块失败并生成报告后，重新执行原命令时，提交、目标分支基准与检查范围完全相同即可复用已通过的模块。
- `main` 只复用来自 `dev` 检查、属于当前提交或其祖先且文件树相同的结果。
- 两种情况都要求运行环境和测试组一致，原始报告在 24 小时内有效，模块用例清单完全一致且逐项通过。`reused_from` 记录原始报告目录和时间。重复检查不延长有效期。缺失、跳过、失败或范围不符时重新执行。
- `--fresh` 强制重新执行选中的检查，`--full` 选择全部浏览器用例，`--full --fresh` 同时禁用复用。

`--group independent`、`--group model` 和 `--group oauth` 用于诊断，结果与全量检查分开保存。任一必需配置缺失、命令失败、模块缺少结果或有跳过项时，发布检查返回非零退出码。

## 单独执行浏览器用例

```bash
uv sync --group browser
uv run playwright install chromium
mkdir -p meta/r
TMPDIR=meta/r uv run python3 test/browser/run.py
TMPDIR=meta/r uv run python3 test/browser/run.py draft_real
TMPDIR=meta/r uv run python3 test/browser/run.py --group independent --report meta/browser/independent.json
TMPDIR=meta/r uv run python3 test/browser/run.py --group model --report meta/browser/model.json
TMPDIR=meta/r uv run python3 test/browser/run.py --group oauth --report meta/browser/oauth.json
```

## 模型配置

运行模型相关用例需要显式提供以下环境变量。运行器按照用例所需配置检查完整清单，缺少配置的用例逐项记录为 `not_run`，对应组返回非零退出码。独立检查组覆盖草稿、缓存升级与异常过滤。

| 环境变量 | 用途 |
| --- | --- |
| `AIPM_REAL_MODEL_API_KEY` | 已获授权的模型凭据 |
| `AIPM_REAL_MODEL_BASE_URL` | Anthropic Messages 兼容的 HTTPS 端点，不含 `/v1` |
| `AIPM_REAL_MODEL_NAME` | 获授权的模型名称 |
| `AIPM_REAL_TEXT_ONLY_MODEL` | 图像拒收用例使用的真实模型 |

真实 GitHub OAuth 用例需要 `AIPM_REAL_GITHUB_CLIENT_ID`、`AIPM_REAL_GITHUB_CLIENT_SECRET` 和 `AIPM_REAL_GITHUB_ID`，并需要对应账号完成浏览器授权。批注服务的开发登录接口只用于隔离服务的许可与持久化检查；该结果不覆盖 GitHub OAuth。

设置 `AIPM_TEST_GITHUB_INTERACTIVE=1` 后，涉及登录的旧缓存用例会显示独立 Chromium 窗口，允许每次授权使用五分钟。请在 GitHub 页面完成登录和授权。用例使用隔离的浏览器上下文，按场景重新发起授权。配置 `AIPM_REAL_TEXT_ONLY_MODEL` 时请选择明确拒绝图片输入的模型，接受图片的服务无法验证拒收提示。

## 全文 AI 总结验收

全文 AI 总结使用真实模型和真实索引运行。以下命令执行六个客户端的并发请求、完整文章输入检查、服务重启后的缓存复用，然后保留隔离服务供 ego-browser 继续检查：

```bash
mkdir -p meta/browser/summary-runtime
TMPDIR="$PWD/meta/browser/summary-runtime" uv run --env-file ~/.config/ai-pm-wiki/test.env python3 test/browser/article_summary_stack.py --site site --output meta/browser/summary-acceptance
```

环境文件需要包含 `AIPM_REAL_MODEL_API_KEY`、`AIPM_REAL_MODEL_BASE_URL` 和 `AIPM_REAL_MODEL_NAME`。输出目录必须全新。后端边界检查使用同一组实际缓存与索引：

```bash
TMPDIR="$PWD/meta/browser/summary-runtime" node --import ./agent-server/node_modules/tsx/dist/loader.mjs agent-server/src/summary-check.ts "$PWD/meta/browser/summary-acceptance" ~/.config/ai-pm-wiki/test.env
```

通过 ego-browser 导入 `check_article_summary_ego.mjs` 的 `checkArticleSummary`，依次传入 `phase: 'inspect'`、`'exercise'`、`'offline'`、`'followup'`、`'diagram-retry'`，保持同一个 `spaceId`。`directory` 使用上述输出目录的绝对路径。检查覆盖六组宽度／主题、图中节点和精读标题的原文定位、助手复用、刷新恢复、网络中断与显式重试、独立宿主中的 Mermaid 加载重试，以及真实模型对完整总结的后续回答。结果分别保存在 `http-results.json`、`service-boundaries.json`、`browser-results.json`、`offline-results.json`、`followup-results.json`、`diagram-results.json`。

`check_article_summary_ui_ego.mjs` 的 `checkArticleSummaryUi` 使用相同参数与任务空间，检查八组宽度／主题下的独立停靠、平板浮层、手机抽屉、导图全屏、主题要点展开与收起、键盘焦点、图标缩放控件、随内容滚动的讨论入口及标签滚动位置。宽度调整检查覆盖鼠标、键盘、320–640px 边界、视口变化、刷新记忆和三个面板之间的共享宽度。结果保存在 `ui-results.json`，并保存桌面与移动端的精读截图。

该检查同时核对要点按钮的图标、提示与状态，圆形助手入口的尺寸、拖动回位与键盘打开，以及入口和讨论按钮在明暗主题下的共享配色。

助手联动使用同一套真实服务，启动时添加 `--concurrency 1`。通过 ego-browser 调用 `check_summary_agent_ego.mjs` 的 `checkSummaryAgent({directory, taskSpace, spaceId, phase})`，依次运行 `mindmap`、`reading`、`sources`、`pointer`、`topics`、`navigation`、`uncached`，全程复用同一任务空间。检查覆盖模型调用对应视图、检索来源与总结同时展示、回答文本持续生成、刷新恢复、1280／390／320 宽度下的指针与键盘主题选择、重复主题去重、语境发送给真实模型、导航清理，以及单个并发名额下首次生成另一篇文章的总结。各阶段保存为 `agent-<phase>.json`。

`agent-server/src/summary-tool-check.ts` 通过真实 MCP 传输调用工具，验证已生成缓存的两个视图、缺少当前文章、非法视图、取消，以及主题的服务端语境校验。参数依次为构建索引路径、上述验收目录和已授权的模型环境文件。只提供索引路径时检查工具清单与不可用提示。

`check_panel_motion_ego.mjs` 的 `checkPanelMotion` 使用相同参数与任务空间，检查 1440、1024、390px 下三个面板的打开和关闭动画，并记录实际过渡时长、缓动与位置采样。六个切换方向均持续观察可见面板数量，要求立即显示目标面板且没有过渡动画；桌面通过原生按钮切换，平板和手机通过共享面板 API 切换。减少动画设置同时检查即时关闭、焦点移出及无障碍状态。结果保存在 `panel-motion-results.json`。

`check_mermaid_ui_ego.mjs` 的 `checkMermaidUi` 使用相同参数与任务空间，检查八组尺寸／主题下的紧凑工具栏、手机全屏画布、初始适应窗口、按钮及滚轮缩放、拖动、键盘焦点循环、关闭后的原图恢复，以及总结导图使用相同的适应窗口图标。结果保存在 `mermaid-ui-results.json`。

结束后向 `runtime-config.json` 的 `control` 地址追加 `/stop` 发送 POST，并对同一浏览器任务空间执行 `task.finish({ keep: [] })`。`--cache-from <已有 summaries 目录>` 可以验收已有真实缓存；该运行在报告中记录实际生成次数和 `warmCache`。

## 端口与数据

静态站点和批注代理在开始监听时由操作系统分配回环端口。Node 服务需要在启动前确定端口，macOS 在 20000–29999 之间选择可用端口，其他平台由操作系统分配。指定的服务端口被占用时立即终止，测试不停止已有服务。

| 环境变量 | 用途 |
| --- | --- |
| `AIPM_TEST_WORK_DIR` | 浏览器组的独立工作目录，缺省为仓库内的 `meta/browser`；同时运行多组检查时分别指定 |
| `AIPM_TEST_AGENT_PORT` | Agent 服务 |
| `AIPM_TEST_PLATFORM_PORT` | 统一服务 |
| `AIPM_TEST_ANNOTATION_PORT` | 批注请求记录代理 |
| `AIPM_TEST_MODEL_PROXY_PORT` | 模型请求记录代理 |
| `AIPM_TEST_ANNOTATION_SERVICE_PORT` | 公共底座的真实批注服务 |
| `AIPM_TEST_CONFIRMATION_SERVICE_PORT` | 确认流程的真实批注服务 |
| `AIPM_TEST_DRAFT_SERVICE_PORT` | 草稿流程的真实批注服务 |
| `AIPM_TEST_LEGACY_ANNOTATION_PORT` | 历史构建内的 URL，用浏览器请求转发到隔离服务 |

前端在回环页面读取 `window.__aipmLocalApi` 中的 `agent` 和 `annotation`。测试通过页面初始化脚本提供配置，生产 URL 保持现有设置。新目录与日志保存在忽略的 `meta/browser/` 中。

响应中断检查使用代理转发真实服务结果，然后中断连接。持久化故障检查在隔离数据目录制造文件系统故障。两类检查都保留原始 HTTP 状态和服务数据。

## 结果范围

PR 审查回归使用 `review_acceptance_stack.py` 启动真实服务和构建站点。输出目录必须全新；模型组需要上表中的三项模型配置。

```bash
mkdir -p meta/review/runtime
TMPDIR="$PWD/meta/review/runtime" uv run mkdocs build -q
TMPDIR="$PWD/meta/review/runtime" uv run python3 test/browser/review_acceptance_stack.py --site site --output meta/review/acceptance --model
```

将以下调用保存为忽略目录中的 JavaScript 文件，通过 `ego-browser nodejs < 脚本路径` 执行。首次运行后保存返回的 `spaceId`，后续调用传入同一个 ID。

```javascript
const { checkReviewAcceptance } = await import('/absolute/repo/test/browser/check_review_acceptance_ego.mjs');
let spaceId;
for (const phase of ['local', 'normalized', 'rejected', 'unknown', 'manual', 'upload', 'navigation', 'controls', 'integrity', 'model']) {
  const result = await checkReviewAcceptance({ directory: '/absolute/repo/meta/review/acceptance', phase, taskSpace, spaceId });
  spaceId = result.spaceId;
}
```

各阶段分别保存 JSON 结果：本机空正文高亮、公开／私有正文规范化及刷新恢复、真实 429 后重新确认、保存响应中断后的只读查询、手写私有评论、本机批注上传、延迟取图期间导航、匿名／管理员页头操作、资源不可用时的完整性失败，以及正常聊天入口产生的真实模型建议。Agent 建议使用受保护界面的原生键盘确认，手写评论与上传使用对应产品按钮。身份检查使用隔离服务的开发会话，GitHub OAuth 单独验收。

服务关闭时，向 `runtime.json` 的 `control` 地址追加 `/stop` 发送 POST；服务记录保存为 `service-results.json`。浏览器结束时，对相同任务空间执行一次 `task.finish({ keep: [] })`。不带 `--model` 可以执行前九个阶段。测试 sitemap 使用当前回环地址，导航阶段同时核对原文档未刷新。

本地确认回归通过生产 `createAgentEntry` 入口、受保护确认界面、真实批注服务和本机存储运行，不需要模型凭据。持续断言核对一次写入、通知／标记／确认时序、零许可请求、各 origin 的批注业务请求、已观察 fetch 的明文本机正文，以及十次重复通知后的存储、标记和请求数量。

每次完整运行使用新的隔离输出目录。运行中的继续操作使用该目录保存的浏览器空间 ID。在两个终端运行，下面的绝对路径使用当前候选副本的位置：

```bash
mkdir -p meta/local-confirmation/local-tmp
TMPDIR="$PWD/meta/local-confirmation/local-tmp" uv run mkdocs build -q -d meta/local-confirmation/site
TMPDIR="$PWD/meta/local-confirmation/local-tmp" uv run python3 test/browser/local_confirmation_stack.py --site meta/local-confirmation/site --output-dir meta/local-confirmation
```

```javascript
const { checkLocalConfirmation } = await import('/absolute/repo/test/browser/check_local_confirmation_ego.mjs');
await checkLocalConfirmation({ directory: '/absolute/repo/meta/local-confirmation', taskSpace });
```

将上述 JavaScript 保存为忽略目录中的脚本，使用 `ego-browser nodejs < 脚本路径` 执行。结果保存在 `after-timing.json`，断言映射见 `local-confirmation-assertions.json`。完成后使用 `browser-space.json` 的 ID 关闭浏览器空间，向 `runtime-config.json` 的 `control` 地址发送 POST 关闭服务。Multica 环境可通过 `--protected-pid` 提供 daemon PID，关闭前校验子进程身份。

`StaticSite.set_local_api()` 在每份测试 HTML 的 head 中提供专用回环端点，覆盖首次加载、导航和刷新。建议确认使用正常产品入口。

上传结果分别登记：批注业务请求与已观察 fetch 的明文正文检查；外部 recorder 的 sendBeacon、XHR、编码载荷仍为 `not_run`。本脚本结果不覆盖完整录制上传链路。真实模型工具建议的端到端证据需要单独记录候选提交和请求用量。

## 交互界面检查

`uv run python3 test/browser/run.py annotation_ui` 使用 ego-browser 与隔离批注服务，
在 1280、390、320 CSS 像素宽度和明暗主题下，检查批注与评论的 12 组空列表视图。
划词测试检查点击「划线」立即创建记录，调整画法和颜色时沿用同一条记录，
再次点击「删除划线」将其移除。另会检查再次选中原文、为划线补充笔记和键盘操作。
两个模式分别选择全部、公开、私有、仅本机，检查私有内容的登录入口、智能批注按钮的显示范围、
模式切换时的独立选择与刷新后恢复全部。
用例通过界面创建三种可见范围的评论和回复，核对筛选结果、键盘排序、分隔线、内容间距与横向溢出。
评论输入框检查覆盖 1280、960、390、320 CSS 像素宽度和 320 × 260 的低高度窗口。
检查顶部输入框、焦点、空白禁发、换行、快捷发布、滚动、收起和切换视图后的草稿保留。
通过 `uv run python3 test/browser/run.py draft_real --group independent` 验证访客在输入前后选择可见范围、
手机触控发布、登录中断后的草稿恢复，以及查询提交结果后刷新页面时的评论数量。
随后保留数据重启服务并更新 GitHub 登录 ID，
验证混合大小写、仅大小写变更、已有会话、历史评论、回复和本机记录的展示。
点击自己的头像进入用户中心，填写评论后点击头像会在新标签页打开主页并保留草稿。
「我的评论」和「我的回复」检查三种可见范围、按文章标题搜索、返回原回复及手机显示。需要复用当前测试的 ego-browser 空间时，可设置 `AIPM_TEST_UI_SPACE_ID`，复用时由调用方在检查结束后关闭该空间。
退出登录后通过回复头像访问作者在本文中的公开互动，检查显示范围、窄屏布局和返回原回复时的键盘焦点。
服务端 `unit-check`
同时检查同名账号之间的权限隔离、内容时间与点赞保留。
本机作者资料按记录中的 `githubId` 同步，没有账号标识的记录保留原有署名。

`check_reply_placement_ego.mjs` 的 `checkReplyPlacement` 在 1280、390、320 CSS 像素宽度及明暗主题下检查仅本机、公开和私有批注与评论。回复框位于卡片末尾，检查回复对象提示、取消、重绘时保留输入内容、唯一编辑器、本机内容保护和刷新后的 `parentId`。公开和私有内容使用隔离批注服务的开发会话及真实许可、写入接口。

320 CSS 像素下还会创建两组讨论并交叉回复到第四级，检查一级回复的整组开合与计数、后续回复的发表顺序和 `@用户名` 定位。检查覆盖正文对齐、长文本换行、鼠标和键盘操作、收起后新增回复和删除父回复后的显示。私有记录还会通过接口逆序保存已有回复，刷新后核对页面仍按发表顺序分组。结果保存为 `reply-placement-results.json`。

`check_action_menu_ego.mjs` 的 `checkActionMenu` 使用相同的隔离服务目录和浏览器任务空间，在 1280、390、320 CSS 像素宽度与明暗主题下检查评论和回复的操作菜单。检查包括方向键、Home／End、Escape、Tab、外部点击、菜单互斥、回复保存与删除、评论编辑和刷新恢复，并核对选项高度、窗口边界和本机内容保护属性。删除确认检查面板内居中、背景模糊、模态焦点、取消及确认删除，截图为 `delete-confirmation-*.png`。菜单截图与结果保存在 `action-menu-*.png` 和 `action-menu-results.json`。同文件的 `checkAnnotationActionMenu` 检查批注创建与编辑、按钮焦点返回、可见范围菜单互斥，以及真实隔离服务登录、私有上传、公开展示、退出登录后的菜单权限和服务端删除确认，结果保存在 `annotation-action-menu-results.json`。该检查使用服务开发会话，GitHub OAuth 单独验收。

批注正文的检查通过 `checkAnnotationActionMenu` 创建公开记录并退出登录，核对本人画法与访客下划线。随后在同一处及另一句添加本机批注，检查同句讨论、可见范围筛选、键盘定位和返回全篇。

`check_confirmation_ui_ego.mjs` 与 `check_editor_ui_ego.mjs` 在 1280、390、320 CSS 像素宽度下操作明暗主题。检查覆盖受保护确认区、范围选中与锁定、原生鼠标／键盘确认、本机批注编辑、评论错误提示、评论及回复保存／刷新，以及菜单的方向键、Escape 和焦点返回。可见范围与保存按钮的布局由浏览器核对实际几何尺寸、触控尺寸和菜单边界。

确认脚本默认使用 4000 字符以内、含 1200 次换行的正文。六组尺寸／主题通过原生 Enter 打开真实建议卡，分别执行取消与确认入口。正文区域记录 Home、ArrowDown、PageDown、End 的可信键盘事件、实际滚动位置及末行可见几何数据，Tab 依次访问确认与取消。确认入口保持程序点击零写入、可信确认单次写入及刷新恢复断言。

每次取消记录独立的起始事件数量，等待新增事件后要求恰好一次本组可信取消，同时检查本机批注的原始存储值、实际 setItem 次数、标记及后端业务写入／许可。相同的断言必须拒绝尚未新增事件的快照。完整入口与展示组件分别保存逐组 `*-cancel.json`、`*-result.json`、键盘滚动采样及截图；展示组件保留 30 项状态矩阵。`denseBody: false` 运行常规正文；`presentationOnly: true` 仅运行展示状态与取消矩阵，不能计为完整确认回归。每次复跑使用独立 origin，并提供同一个浏览器 `spaceId`。

键盘滚动逐键等待子文档的两次 requestAnimationFrame 并采集实际画面，再以三秒上限等待真实位置符合断言；按键持续 100ms，事件与滚动数据原样保存。取消及确认状态截图也等待子文档绘制。`scene: '390-slate'` 等六个标准组合可单独执行完整入口；该参数不运行展示状态矩阵。每个组合只执行一次并分别保存失败，不能将其他组合的结果计入本组，也不能用逐组通过覆盖整轮失败记录。

本机写入观测器在每份文档中幂等安装，调用原生 Storage 方法并计数，不替换其行为。`pageLabel` 可指定同一任务空间中的验收页面，默认值为 `p1`。

编辑菜单输入之前，夹具在三秒上限内等待面板动画结束，并要求按钮在连续三个渲染采样中保持相同几何数据。该等待只读取浏览器状态。`*-editor-layout.json` 保存逐帧数据；`*-input-trace.json` 保存实际 pointerdown／pointerup／click 目标及路径、当时的按钮矩形、焦点转移、编辑器节点身份、菜单 hidden／aria-expanded 变化和面板动画。断言要求恰好一次可信按钮输入，pointerdown 与 pointerup 均命中同一节点及其当时的矩形，选中的 local 选项收到焦点。原有方向键、Escape、确认和写入断言保持完整。

`check_editor_menu_ego.mjs` 提供 390 暗色菜单的独立探针。在全新的隔离 origin 中，通过原有本机存储创建非敏感长正文批注，执行标记、编辑及菜单的原生输入。默认在布局稳定后采样按钮中心并点击；`sampledPointer: false` 使用语义选择器。`synchronize: false` 用于记录动画期间采样坐标与输入发生时矩形的差异，结果继续使用相同失败断言。该探针检查菜单输入，确认及单次写入由完整矩阵覆盖。历史失败缺少输入时序时，应保留其根因限制。

```javascript
const { checkEditorMenu } = await import('/absolute/repo/test/browser/check_editor_menu_ego.mjs');
await checkEditorMenu({ directory: '/absolute/repo/meta/menu', taskSpace, spaceId });
```

每次探针使用新的隔离服务与 origin，输出菜单截图、`menu-input-trace.json`、`editor-layout.json`、`pointer-sample.json` 和成功时的 `menu-result.json`。`assertEditorMenuInput` 可直接核验保留的原始事件；失败事件与通过事件分别保存。

建议卡使用非敏感组件输入，通过条件 Debugger 观察点调用原有生产渲染函数。提供的 `sourceDirectory` 指向对应构建目录，脚本会比对实际服务资源字节。确认、存储和编辑检查使用生产入口、原生 localStorage 及独立批注服务。展示状态检查向生产 `createConfirmationView` 提交明确的组件状态输入，单独核对加载、警告、错误、取消、禁用和最大长度布局；该组不代表对应后端状态已经发生。断言映射见 `confirmation-ui-assertions.json`。

为修改前、修改后构建分别启动 `local_confirmation_stack.py`，每组使用新的隔离站点 origin，在同一个浏览器任务空间中顺序运行。脚本保留非敏感本机内容检查并只清理当前隔离 origin 中匹配的测试记录，遇到其他内容立即终止。首次创建任务空间后，后续检查必须提供同一个 `spaceId`。

```javascript
const { checkConfirmationUi } = await import('/absolute/repo/test/browser/check_confirmation_ui_ego.mjs');
const result = await checkConfirmationUi({ directory: '/absolute/repo/meta/ui-after', sourceDirectory: '/absolute/repo/meta/ui/site', taskSpace, spaceId });
const { checkEditorUi } = await import('/absolute/repo/test/browser/check_editor_ui_ego.mjs');
await checkEditorUi({ directory: '/absolute/repo/meta/ui-after', taskSpace, spaceId: result.spaceId });
```

界面检查阻断模型端点和外部录制上传，模型生成、Jev、GitHub OAuth、图像拒收及原生 recorder 发送继续分别登记。截图、`ui-results.json` 和 `editor-results.json` 保存在各组输出目录。受影响回归继续运行本机确认时序和真实 recorder 检查。

## 定位与限流反馈检查

`check_passage_feedback_ego.mjs` 使用同一条本机批注跨越两个正文段落和行内元素，要求产生多个真实 mark。鼠标点击及原生 Enter 在 1280、390、320 宽度下必须同时提示全部片段，保留一条本机记录和录制阻断标记，重复定位后的计时器正常结束。沿用独立 `local_confirmation_stack.py`，传入同一个 `spaceId`。

`rate_feedback_stack.py` 使用真实 Agent `createApp` 和索引，模型进程地址固定为不可连接的回环端口，自动重试为零。私有环境文件由 Node 在进程内读取，日志只记录方法、路径、状态。浏览器提交之前立即发送两条无效请求填满真实窗口，断言原生提交返回 429 并显示服务窗口提示。累计额度检查读取现有回环网关的实际计数，在独立站点设置更严格的本地上限，要求额度耗尽提示出现且没有新增 Agent POST；原网关额度与计数保持不变。该组没有上游成功响应，不能计为模型连通验收。

```bash
TMPDIR="$PWD/meta/r" uv run python3 test/browser/rate_feedback_stack.py --site site --output-dir meta/rate-feedback --env-file ~/.config/ai-pm-wiki/test.env --gateway http://127.0.0.1:8786
```

输出目录必须全新。保存以下调用到忽略目录中的脚本，通过 `ego-browser nodejs < 脚本路径` 执行；复用当前任务的 `spaceId`。完成后向 `runtime-config.json` 的 `control` 地址发送 POST 关闭本组服务。结果和映射为 `rate-results.json`、`passage-results.json`、`feedback-assertions.json`。服务限流、累计额度、上游错误分别记录。

```javascript
const { checkRateFeedback } = await import('/absolute/repo/test/browser/check_rate_feedback_ego.mjs');
await checkRateFeedback({ directory: '/absolute/repo/meta/rate-feedback', taskSpace, spaceId });
```

## 本机内容的录制保护

`check_recorder_privacy_ego.mjs` 使用真实部署 recorder 检查首次插入、批注／评论创建与编辑、回复编辑／保存／刷新恢复、已有本机评论的 private／local／public／local 可见性切换、新建公开评论草稿转本机、重绘、导航和恢复。可见性检查使用隔离后端的真实开发登录，GitHub OAuth 单列未运行。`recorder-privacy.json` 保存审查过的脚本摘要、观察点及断言映射。脚本字节发生变化时检查终止，需要重新审查来源及观察点。

沿用上面的隔离服务启动命令，并为本组提供新的输出目录与站点 origin，确保本机存储没有已有记录。模型配置不需要注入。使用以下入口：

```javascript
const { checkRecorderPrivacy } = await import('/absolute/repo/test/browser/check_recorder_privacy_ego.mjs');
await checkRecorderPrivacy({ directory: '/absolute/repo/meta/recorder-privacy', taskSpace });
```

同一浏览器任务继续多个检查时，传入已保存的 `spaceId`。结果为 `recorder-results.json` 与只含非敏感测试内容的 `synthetic-recorder-traces.json`。按照该输出目录的 `browser-space.json` 和 `runtime-config.json` 完成浏览器及服务清理。

所有浏览器夹具在加载前安装 `block_external_uploads.js`，阻断外部 fetch、sendBeacon、XHR 写入。测试通过 Debugger 直接启动未修改的 recorder，并复制实际完整快照和增量事件；在原始发送函数入口，以其原始序列化函数检查真实参数。统计会话和抽样启动门禁、原生发送、sendBeacon／XHR 录制调用及 gzip／Base64 传输载荷分别标为未运行。

断言要求本机节点首次插入前已有 `rr-block`，页面正文及无障碍标签保持可读；完整快照产生无子节点、无敏感属性的尺寸占位；增量事件和完整 JSON 分片重组均排除本机标识。公开非敏感对照必须在完整快照、增量事件和序列化数据中继续出现。保护修复的发布验收需完成独立复核。

映射中的 `requiredInsertionScenes` 要求每个创建、编辑及恢复观察区间的本机节点插入增量大于零；`requiredEditorInsertionScenes` 额外要求实际编辑器插入。观察点覆盖原生 `Node.appendChild`、`Node.insertBefore` 和 `Node.replaceChild`，结果逐项保存累计计数及区间增量。原地修改场景核对阻断、内容和存储状态，单列于 `in_place_scenes`。公开草稿在转本机之前保持公开编辑器状态，切换后核对阻断再输入本机测试内容，保存之前存储保持不变，保存后检查本机记录和 DOM。

分片重组在写入编号映射之前拒绝重复编号，并要求编号连续、分片完整及总数一致。异常检查从真实 recorder 产生的完整分片组构造重复编号、缺片及总数不一致的输入，逐项断言重组终止；这些校验输入单列为解析器异常检查。实际采集、序列化和未运行的原生发送结果继续分别登记。

完整异常过滤组使用 `uv run python3 test/browser/run.py error`。并发传输检查使用
`uv run python3 test/browser/run.py static_transport`，同时发送 32 条真实 HTTP 请求，
逐条验证状态与资源字节。测试静态服务的监听队列容量为 128。

设置 `AIPM_TEST_HTTP_TRACE` 为忽略目录中的文件路径，可以记录监听端口、PID、
请求接收、响应、连接关闭、handler 异常、浏览器请求失败及服务关闭时序。例如：

```bash
mkdir -p meta/r
TMPDIR="$PWD/meta/r" AIPM_TEST_HTTP_TRACE="$PWD/meta/browser/http.jsonl" uv run python3 test/browser/run.py error
```

批注服务的逐项覆盖映射见 `annotation-server/test/coverage-109.json`，说明与核验命令见
`annotation-server/test/coverage-109.md`。映射分别登记已覆盖、缺配置与缺失检查。

`run.py` 显式发现 `check_*.py`；默认 Python 单测发现 `test_*.py`。完整报告分别记录单测、构建、许可／持久化、模型、OAuth、缓存升级和浏览器结果。失败及缺配置均不能计为通过。

批注服务的 `npm run unit-check` 覆盖纯函数、真实索引及本地 HTTP 许可检查。`npm run durability-check` 覆盖持久化、并发与请求记录。两组使用服务自身的会话签发功能进行权限检查。

## 界面反馈检查

`review-feedback-assertions.mjs` 提供三个真实浏览器检查入口：

- `checkPassageOutline(page, annotationId)`：打开对应批注面板后，检查跨超链接的本机批注按连续行绘制定位边框。`check_passage_feedback_ego.mjs` 已调用此入口。
- `checkInputFocus(page, selector)`：打开评论、批注或回复编辑器后，检查输入焦点、单层边框与外围光圈状态。
- `checkComposerConsumed(page, question)`：通过页面添加语境和文件附件后，执行真实问答，检查输入区域清空且已发送消息保留对应内容。

这些入口复用当前 ego-browser 任务的 `page`，问答需要已授权的真实 Agent 服务。

`npm run model-check -- llm` 使用上述模型配置检查真实响应、token 计费、部分页面缓存覆盖、重复请求、重启加载及重新生成。`npm run model-check -- jev` 需要独立授权的 `AIPM_REAL_JEV_API_KEY`、`AIPM_REAL_JEV_BASE_URL`、`AIPM_REAL_JEV_MODEL`。缺少配置时输出待验收项目，返回非零退出码。模型限流、输出形状失败、低置信度、provider 切换以及真实 GitHub OAuth 的验收结果需单独提供实际请求证据。
