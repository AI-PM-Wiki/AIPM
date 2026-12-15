# 欢迎来到 **AI-PM**！

**AI-PM**（AI Product Manager，AI 产品经理）是一个 AI 产品管理知识整合站点，提供 AI 产品方法论、模型与工具、提示词工程、Agent 与工作流、评估与迭代等方面的知识与实践，帮助大家更快更深入地学习 AI 产品设计。

站点地址：[https://aipm.ac](https://aipm.ac)

![pages](https://img.shields.io/badge/pages-339-blue)
![license](https://img.shields.io/badge/license-CC%20BY--SA%204.0-lightgrey)
![built with MkDocs](https://img.shields.io/badge/built%20with-MkDocs-brightgreen)

* * *

## 内容

- 产品方法论：需求分析、用户研究、产品设计、项目管理
- AI 基础：大模型能力边界、提示词工程、RAG、Agent 与工作流
- 工具与平台：主流 AI 产品与平台、评测与反馈体系
- 实战案例：AI 产品拆解与复盘

* * *

## 部署

本项目基于 [MkDocs](https://github.com/mkdocs/mkdocs) 构建。（**需要安装 Python3 和 uv**）

```bash
# 安装 uv (如果尚未安装)
pip install uv

# 安装依赖
uv sync --index-url https://pypi.tuna.tsinghua.edu.cn/simple/

# 安装自定义主题（Windows 下请使用 Git Bash 执行）
# 安装主题时将连接网络下载资源，可通过以下配置项控制下载链接
# .gitmodules:
# - url
./scripts/pre-build/install-theme.sh

# 两种方法（选其一即可）：
# 1. 运行一个本地服务器，访问 http://127.0.0.1:8000 可以查看效果
uv run mkdocs serve --livereload -v

# 2. 在 site 文件夹下得到静态页面
uv run mkdocs build -v

# 获取 mkdocs 的命令行工具的说明（解释了命令和参数的含义）
uv run mkdocs --help
```

* * *

## 登录、批注与 AI 服务

前端本地预览通过 `127.0.0.1:8787` 连接 [AI-PM Server 统一后端](https://github.com/AI-PM-Wiki/aipm-server)。运行 `git submodule update --init aipm-server` 获取本站使用的后端版本。安装、配置、数据迁移和真实模型验收见 [后端说明](https://github.com/AI-PM-Wiki/aipm-server#启动)。

主仓库的 `aipm-server` 子模块包含问答、总结、登录、阅读、批注和评论服务。`agent-server` 与 `annotation-server` 是指向子模块内部目录的兼容链接。部署时从 `aipm-server` 根目录启动一次服务即可。

点击评论框旁的头像或自己的署名可以进入用户中心。点击其他作者的头像或用户名，可以查看对方在本文中的公开评论、批注和回复。编辑中的内容会保留在原标签页。

在用户中心，「我的批注」收录手动划线和针对选中文字写下的批注，「我的评论」收录对整篇文章发表的评论，「我的回复」收录你在批注和评论下发表的回复。三个列表都可以搜索文章与内容，按公开、私有或仅本机筛选。点击文章标题可返回原文并定位。单独删除一条回复会保留其他发言，删除批注或评论会同时删除该讨论中的回复。

登录后，批注面板右上角的头像可以打开账号菜单。个人模型、联网模式和智能高亮密度在「AI 设置」中管理。管理员可从同一菜单进入「站点管理」。

在文章中，点击「智能批注」旁的设置按钮可以直接选择模型和密度。默认精简模式只显示全文核心。高亮数量由内容决定，可以整篇没有高亮。修改过的批注会保留。

## 如何参与完善 AI-PM

我们非常欢迎你为 **AI-PM** 编写内容，将自己的所学所得与大家分享。参与方式、写作规范与提交流程见[如何参与](docs/intro/htc.md)。

所有改动需通过以下门禁（提交前在本地跑完）：

-   `git diff --check`：空白错误检查
-   `uv run mkdocs build -q`：站点构建
-   `python3 scripts/check-characters.py`：字符规范检查
-   `uv run python scripts/check-doc-links.py`：站内 Markdown/HTML 链接与标题锚点
-   `bash scripts/check-upstream-remnants.sh`：上游残留检查

* * *

## 版权声明

除特别注明外，项目中除了代码部分均采用 <a rel="license" href="https://creativecommons.org/licenses/by-sa/4.0/deed.zh">(Creative Commons BY-SA 4.0) 知识共享署名 - 相同方式共享 4.0 国际许可协议</a>及附加的 [The Star And Thank Author License](https://github.com/zTrix/sata-license) 进行许可。

换言之，使用过程中您可以自由地共享、演绎，但是必须署名、以相同方式共享、分享时没有附加限制。

* * *

## 致谢

本站特别感谢 [OI Wiki](https://oi-wiki.org)（[GitHub 仓库](https://github.com/OI-wiki/OI-wiki)）及其社区：本站主题子模块（mkdocs-material 定制 fork 链：squidfunk/mkdocs-material → OI Wiki 深度定制 → AI-PM-Wiki/mkdocs-material）的定制基础源自 OI Wiki 的定制版本，站内构建与工作流结构亦受其影响；站点内容为 AI-PM 原创。

本站文档采用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh) 与 [SATA（The Star And Thank Author License）](https://github.com/zTrix/sata-license) 双重许可，本致谢依 SATA 条款作出。
