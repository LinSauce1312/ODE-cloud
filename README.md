# ODE-cloud

> 独立网盘下载工具：登录、分享解析、文件下载。

ODE-cloud 把 7 家网盘的官方账号会话、分享解析和文件下载，以及光鸭的公开分享，统一到 `node cli.mjs` 命令行入口；另提供本地网页界面。123 网盘仍不支持。

[使用教程](docx/USAGE.md) · [开发指南](docx/DEVELOPMENT.md)

## 特性

- **单一入口**：所有用户功能都在 `cli.mjs`，`node cli.mjs --help` 即完整命令表；不提供别名或隐藏参数。
- **8 家网盘分享**：迅雷、夸克、天翼、移动、百度、115 和 UC 需要官网登录；百度仅支持列出文件。只有光鸭可直接解析公开分享并取链，分享者须开启免登录。
- **两种下载引擎**：CLI 默认 HTTP Range；网页界面仅迅雷默认选择 SDK，其余平台使用 HTTP。所有下载保留大小校验。
- **安全默认**：只接受官方 HTTPS 分享链接与直链；不破解验证码、不绕过风控、不伪造直链；凭据只保存在本机。
- **可独立分发**：无第三方 npm 依赖；便携包按白名单只打包独立 CLI，不含网页界面、SDK 二进制、账号或下载文件。

<p align="center">
  <img src="docx/捕获.PNG" alt="本地网页操作界面" width="100%" />
</p>


## 平台支持

| 网盘 | 平台名称 | 登录 | 官方账号校验 / whoami | 分享列表与下载 |
| --- | --- | --- | --- | --- |
| 迅雷 | `xunlei` | 官网浏览器；另有 `--sms` | 支持(推荐) | HTTP；可选本地 SDK（25MB/s） |
| 夸克 | `quark` | 官网浏览器 | 支持 | HTTP |
| 天翼 | `tianyi` | 官网浏览器 | 支持 | HTTP |
| 移动 | `yidong` | 官网浏览器捕获 authorization | 暂无独立账号校验，verified 为 null | HTTP |
| 百度 | `baidu` | 官网浏览器 | 支持 | 官方分享递归列表；暂不支持下载（不转存、不解析直链） |
| 115 | `115` | 官网浏览器 | 官方账号接口校验与账号信息 | HTTP |
| UC | `uc` | [官网浏览器](https://drive.uc.cn/) | 官方账号接口校验；显示可用信息 | 登录后递归解析、取链及 HTTP 下载 |
| 光鸭 | `guangya` | 无需登录（公开分享接口尝试） | 不适用（无账号模式） | /userres/v1 匿名列表与直链；207 分享者未开启免登录 |

登录、校验与下载受官方接口、账号权限、会员、风控和分享有效期限制。UC 已有离线回归及未登录 API 探测，真实账号登录和下载尚未联测。光鸭不提供 login/status/whoami。

## 快速开始

需要 **Node.js 22+**，无需 `npm install`；官网登录需要本机 Chrome 或 Edge。

Windows 用户可右键“使用 PowerShell 运行”`环境安装脚本.ps1`：它会自动检测 Node.js（缺失则安装官方 LTS），然后依次执行完整性校验、CLI 冒烟与离线回归测试，全程无需手动配置环境。

```sh
CLI运行本项目路径终端下执行：
node cli.mjs --help
node cli.mjs login quark
node cli.mjs login uc
node cli.mjs status quark --verify
node cli.mjs share "官方分享链接"
node cli.mjs link "官方分享链接" --format curl
node cli.mjs get "官方分享链接" --output "D:/Downloads"

UI运行：
ui目录管理员权限运行start.ps1或start.bat
弹出本地网页操作界面(没有手动输入终端输出的web端口)
登入账号再输入包含密码的分享链接，选择下载模式(sdk/http)和下载路径即可
```

普通文件直链：

```sh
node cli.mjs direct "https://example.com/file.zip" --output "./downloads/file.zip"
```

完整命令、参数、输出字段、错误码与平台限制见 **[使用教程](docx/USAGE.md)**。

## 文档

| 文档 | 内容 |
| --- | --- |
| [docx/USAGE.md](./docx/USAGE.md) | 全部命令与参数、登录流程、分享与下载、进度输出、环境变量、SDK 安装、常见报错 |
| [ui/README.md](./ui/README.md) | 给现有 ODE-cloud 项目加的本地网页操作界面介绍和操作流程 |
| [docx/DEVELOPMENT.md](./docx/DEVELOPMENT.md) | 目录结构、调用链、模块职责、注入测试、扩展网盘与分发流程 |

## 安全与边界

- 凭据是本机明文敏感数据（写入尝试使用 0600），不要提交到仓库、放进 ZIP、同步目录或聊天记录。
- 公开分发包不包含 SDK 二进制，也不内置下载地址。迅雷 SDK 组件固定安装及加载于项目内的 `native/win32-x64`；使用方法见使用教程。
- 仅用于下载你有权访问和使用的资源。项目不会代替你完成验证码，也不会绕过官方授权。

## 分发

```sh
npm run check                       # 校验白名单、语法与导入边界
npm test                            # 离线回归测试
node scripts/build-portable.mjs ../my-cloud-release   # 生成全新便携目录
# Windows 一键环境准备：环境安装脚本.ps1（检测/安装 Node、完整性校验、冒烟、回归）
```

打包目标必须是全新目录，脚本拒绝覆盖或写入项目自身。发布包不附带 Node.js，也不依赖 ODE-catalog 或其他旧目录。
