# CPA 学习空间

面向中国注册会计师专业阶段六科的学习单页应用。本提交只包含基础工程、可构建应用壳和通用 UI，不包含题库、登录、学习记录或 Supabase 会话实现。

## 技术栈

- React 19、TypeScript 严格模式
- Vite 8，`base: './'`，支持部署到域名根路径或项目子路径
- Tailwind CSS 4
- React Router `HashRouter`
- `vite-plugin-pwa` 与 Workbox
- Vitest、Testing Library、jsdom
- ESLint

## 环境准备

使用 Node.js 24 LTS 和 npm 11 或更新版本。仓库中的 `.nvmrc` 固定主版本：

```bash
nvm use
npm ci
npm run dev
```

开发服务器地址由 Vite 输出。生产构建使用：

```bash
npm run build
npm run preview
```

构建结果位于 `dist/`。不要将 `dist/`、`node_modules/` 或本地 `.env` 文件提交到仓库。

## 公开配置

复制 `.env.example` 为 `.env.local`，按需填写：

```dotenv
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

这两个值是会进入浏览器构建产物的**公开配置**，不是秘密。当前应用只读取并展示配置是否完整，不初始化 Supabase 客户端，也不会在配置缺失时创建伪会话。因此，未完成后续认证任务前不会显示登录入口。

`secret`、`service_role`、数据库密码、访问令牌以及 OAuth Client Secret 均不得写入任何 `VITE_` 变量、前端源码或本仓库的示例环境文件。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动开发服务器 |
| `npm run build` | 类型检查并生成生产构建 |
| `npm run preview` | 本地预览生产构建 |
| `npm run lint` | 运行 ESLint |
| `npm run typecheck` | 运行 TypeScript 严格类型检查 |
| `npm test` | 运行 Vitest 行为测试 |
| `npm run test:watch` | 监听模式运行测试 |
| `npm run test:e2e` | 构建生产产物，启动 Vite Preview 并使用 Chromium 验证 PWA、相对资源与路由 |
| `npm run validate:content` | 调用 `scripts/validate-content.mjs`，由题库内容阶段提供 |
| `npm run db:test` | 调用 `scripts/test-database.mjs`，由数据库阶段提供 |

`test:e2e` 首次运行前需执行 `npx playwright install chromium`；测试会先执行生产构建，再自动启动 `127.0.0.1:4173` 的 Vite Preview，不依赖开发服务器。`validate:content` 需要对应阶段生成题库与校验脚本，`db:test` 需要对应阶段提供脚本及真实本地 Supabase/Postgres 环境。后两个脚本文件不在基础工程阶段创建；在其前置条件满足前，命令会明确因入口不存在而失败，不代表内容或数据库验证通过。

## 当前结构

```text
src/
  app/                 # 路由、Provider、公开配置和错误边界
  components/ui/       # 通用 UI 组件
  main.tsx             # 应用入口与 PWA 注册
  index.css            # 全局设计基础
 tests/                # 应用与组件行为测试
```

通用组件包括 Button、Input、Card、Badge、Progress、Dialog、Drawer、Empty、Loading 和 ErrorState。统一采用系统中文字体、明亮紫色、清晰焦点、至少 44px 的主要交互目标，并遵循 `prefers-reduced-motion`。对话框与抽屉提供中文可访问名称、Escape 关闭、基础焦点约束和关闭后的焦点恢复。

## PWA 与路由

PWA 使用确认后更新的注册方式，应用壳由 Workbox 预缓存。Supabase 请求显式使用 `NetworkOnly`，不进入运行时缓存。`start_url` 和 `scope` 使用相对路径，避免写死 GitHub Pages 项目名。题库离线下载、更新确认条件与多标签协调属于后续任务，当前未实现。

路由使用 URL hash，例如 `/#/`；未知页面显示中文错误状态并允许返回首页。

## 测试约定

行为测试先于组件实现编写。测试覆盖产品介绍与缺失云端配置提示、HashRouter 未知路由、按钮和输入语义、对话框键盘关闭与焦点恢复、抽屉、进度语义和错误边界。

```bash
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run build
```

后续业务实现应继续遵守实施计划中的模块边界，不在 UI 中复制领域规则，不伪造云端同步成功。
