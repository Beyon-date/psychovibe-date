# 心率同频

> 研究性学习课题 · 心理学方向 · 课题代号「心身反应」

一个纯静态的校园课题展示网站：用段子和口语讲心理学，末尾挂一份匿名问卷收集研究数据。

**线上地址**：https://psychovibe.cn

---

## 目录结构

```
.
├── index.html              # 整个网站（HTML + CSS + 少量 JS，单文件）
├── wall.html               # 留言墙子页（从首页按钮/导航进入）
├── admin.html              # 审核台（需要管理员账号）
├── assets/
│   ├── js/                 # pv-config.js / forum.js / admin.js
│   └── legacy/             # 早期 7 张 Q 版插画，已从页面撤下，保留备查
├── supabase/schema.sql     # 留言墙建表 / 权限 / 触发器脚本
├── 图片清单.md              # 图片对照表（哪张图用在哪、尺寸、体积、图位比例）
├── 问卷_纯净版.md            # 问卷题目正文（不含站点样式）
├── 问卷_高中生日常状态.md     # 问卷题目来源稿 / 原始措辞
├── 问卷速录.html            # 线下回收纸质问卷时，手动录入答案的小工具页
└── README.md               # 本文件
```

## 技术特点

- **单文件页面**：`index.html` 内联全部样式与脚本，不依赖构建工具
- **零外部依赖**：不引用 CDN、不加载网络字体，离线也能完整打开
- **图片**：全站已无插画（最后一张 ch1 也已移除），正文全部纯文字单栏
- **防布局抖动**：如需再加图，`<img>` 请带真实 `width`/`height`
- **响应式**：900px 以下切换单列布局
- **无障碍**：遵循 `prefers-reduced-motion`，动效可关闭

## 本地预览

```bash
cd psychovibe-date
python3 -m http.server 8000
# 浏览器打开 http://localhost:8000
```

## 部署

仓库连接 Vercel，推送到 `main` 即自动重新部署，无需手动构建步骤。

```bash
git add -A && git commit -m "你的改动" && git push origin main
```

## 常见修改

### 改文案
直接编辑 `index.html` 中对应 `<section class="chapter">` 里的 `<p>`。六节顺序为 `#ch1` 到 `#ch6`。

### 换图片
1. 把图片放进 `assets/img/`（建议先转 WebP，长边不超过 1400px）
2. 修改对应 `<img>` 的 `src`
3. **必须同时把 `width`/`height` 改成图片真实像素**，否则会出现布局抖动
4. 图位宽度由各 section 的 `--fw` 控制，新图比例差别大时改 `--fw`，**不要裁切人物**（图位比例见 `图片清单.md` 第二节）

### 问卷链接
问卷地址：`https://wj.qq.com/s2/28468477/t9i6/`
页面中共两处（问卷区按钮、页脚导航），修改时两处都要改。

## 排错

| 现象 | 原因 | 处理 |
|---|---|---|
| 图片全部裂开 | 图片没上传，或不在 `assets/img/` 下 | 确认路径与文件名大小写完全一致 |
| 页面往下跳 | `width`/`height` 与真实像素不符 | 用图片工具查真实尺寸后改正 |
| 图片显示不全 | 容器宽度限制 | 检查 `max-width` 与 `object-fit` |
| 部署后没更新 | Vercel 未完成构建 | 到 Vercel Deployments 查看构建状态 |

## 内容与版权

- 页面插画来自网络公开图源，版权归原作者及权利方所有
- 本站为非商业的校园课题展示，如权利人认为使用不妥，请联系删除
- 本站内容不能替代专业心理评估、诊断或治疗

---

## 留言墙与审核台

站内有一面留言墙：**不用登录就能看**；想发帖或评论，需要「昵称 + 密码」（第一次用某个昵称会自动建号）。

- 留言墙地址：`/wall.html`（首页导航「留言墙」或末尾「进入留言墙 →」按钮进入）
- 审核台：`/admin.html`（同站，手机浏览器也能开；只有被设为审核员的号才进得去）
- 所有留言和评论提交后都是 `pending` 状态，必须审核员点「通过」才会出现在页面上

### 开通步骤（只需做一次）

1. 打开 https://supabase.com 注册并新建一个项目（免费层够用）。
2. 项目里进入 **SQL Editor → New query**，把 `supabase/schema.sql` **整段**粘进去点 Run。
3. 进入 **Project Settings → API**，复制两个值：
   - `Project URL` → 填到 `assets/js/pv-config.js` 的 `supabaseUrl`
   - `anon public` key → 填到同一文件的 `supabaseAnonKey`
4. 进入 **Authentication → Providers → Email**，把关掉 **Confirm email**（否则注册不会直接给登录态）。
5. 用你自己的昵称在留言墙上注册一次；回到 SQL Editor 执行：
   ```sql
   update public.profiles set is_admin = true where nickname = '你的昵称';
   ```
6. 打开 `/admin.html` 用同一个昵称密码登录，就能看到待审队列。

没填 `pv-config.js` 时，页面照常打开，留言墙位置只显示一行「留言墙暂时还没开通」。

### 数据与权限要点

| 项目 | 规则 |
|---|---|
| 读 | 任何人只能读 `status = approved` 的留言与评论 |
| 写 | 必须登录；触发器强制把 `status` 写成 `pending`，不能自己给自己过审 |
| 昵称 | 由触发器从 `profiles` 取，不能伪造 |
| 频率 | 同一账号每小时最多 5 条留言、20 条评论（触发器里改 `interval` 就能调） |
| 管理员 | `profiles.is_admin = true`，只有他能改状态/删除 |

### 文件

| 文件 | 作用 |
|---|---|
| `supabase/schema.sql` | 建表、触发器、RLS 权限、管理员设置说明 |
| `assets/js/pv-config.js` | 填 Supabase URL 和 anon key |
| `assets/js/forum.js` | 留言墙前端（浏览、登录、发帖、评论） |
| `admin.html` + `assets/js/admin.js` | 审核台 |

## 内置表情

留言墙的表情面板用 31 个表情图，来自 [Microsoft Fluent Emoji](https://github.com/microsoft/fluentui-emoji)（MIT 协议），已压成 128×128 WebP 放在 `assets/stickers/`，清单见 `assets/stickers/stickers.js`。留言/评论里存的是 `[[e01]]` 这样的标记，显示时换成图片。
