# SignPath Foundation 重新申请准备清单

2026-12-29 首次申请结果：**未批准**（原因：项目公开可见度不足）。
SignPath 的原文要点：

> 基金会计划专为那些已建立一定公众信任度和知名度的项目而设计……关注外部信号，例如社区采纳
> （GitHub 星标、分支、贡献者）、外部文章、独立引用或讨论（Reddit、Stack Overflow、YouTube 等）
> 或机构支持，以及持续活动和参与的证据。目前，您的项目尚未展现出足够的这些信号……我们诚挚地鼓励
> 您继续开发该项目，一旦它获得更广泛的认可，欢迎您重新申请。

## 重新申请前，先积累这些外部信号

### 1. GitHub 上的社区信号（最直接）
- [ ] 仓库有 **至少几十个 star**（不要刷，真实增长）
- [ ] 有 fork（哪怕 1-2 个）与 issue / PR 讨论
- [ ] 有 README 的清晰截图、安装说明、使用示例（现已具备基础版，可补截图）
- [ ] 有 CONTRIBUTING.md / CODE_OF_CONDUCT.md（可选但加分）
- [ ] 多次 **持续发布**（v0.1.0 → v0.1.1 → v0.2.0），有 tag、有 changelog

### 2. 外部引用与讨论
- [ ] 在 1-2 个社区发帖介绍（Reddit r/wallpapers、r/WindowsTips、小众软件、V2EX、Hacker News 等）
- [ ] 有独立文章/评测/教程引用（哪怕一篇）
- [ ] 被某个 Awesome 清单收录（例如 awesome-electron、awesome-wallpapers）
- [ ] 项目官网被外部链接提及（博客、目录站）

### 3. 持续活动证据
- [ ] 连续几周/几个月的提交记录（不要一次提交后停更）
- [ ]  Issues 被回复、PR 被 review

## 重新申请时要填的内容（和上次相同，可复用）

- Repository URL: `https://github.com/jackuboot/petalshot-desktop`
- Homepage URL: `https://huaji-site.pages.dev/`
- Download URL: `https://github.com/jackuboot/petalshot-desktop/releases/tag/v0.1.0`（更新为最新版本）
- License: `MIT`
- Build System: `GitHub Actions`
- 团队成员需在 GitHub 与 SignPath 开启 MFA
- 项目主页与下载页的 **Code signing policy** 段落需保持有效（现在已有）

## 重新申请时，把「新变化」写进申请理由

> Since the previous application (2026-12-29) we have released v0.1.x, gained N GitHub stars and
> M forks, published release notes on GitHub Releases, added a project website with download page
> (https://huaji-site.pages.dev/download/), and the project has been actively maintained through
> CI-verified builds. We would like to re-apply for code signing under SignPath Foundation.

## 如果等不及或想现在就解决

- **Certum Open Source**（€49/年，约 ¥380）：不要求知名度，只要开源；审核 1-2 天
- **自签名证书**：0 元，但用户机器默认不信任，SmartScreen 仍提示
- 现状：官网已写明「未签名 + SHA-256 校验 + SmartScreen 处理方式」，用户可正常下载安装
