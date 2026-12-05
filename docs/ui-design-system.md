# 黄诗扶 Wiki UI 设计系统

## 公共入口

业务代码只从 `@/src/components/ui` 导入。禁止导入 `src/components/ui/` 下的内部文件；组件库不得读取业务 Context、调用 API 或依赖 `pages`、`services`、`server`。

## 组件选型

- 页面或领域卡片保留在对应业务目录；无业务语义的容器使用 `Panel`、`Badge`、`EmptyState`，可点击卡片与列表行表面统一复用 `InteractiveCard`（`layout="card" | "list"`，通过 `asChild` 承载 `Link`、`a` 或 `button`），卡片内的只读标签组复用 `TagList`。
- 页面跳转使用 `LinkButton`，提交和操作使用 `Button`，纯图标操作使用带可读 `aria-label` 的 `IconButton`。
- 表单项使用 `Field` 包裹 Input、Textarea 或 Select，由 Field 统一生成 label、说明、错误与 `aria-describedby`。
- 需要焦点管理、键盘导航或 Portal 的交互优先组合 Dialog、AlertDialog、DropdownMenu、Popover、Tooltip、Tabs 等组件，不自行实现行为内核。
- `TagInput` 是受控多标签表单控件：`value` 为 `readonly string[]`、`onChange` 返回新数组，支持输入框聚焦显示候选、输入框失焦关闭候选、Enter 添加、令牌删除、候选 listbox 点选、Arrow/Escape 和 IME 保护；候选数组由业务层传入，组件不得请求 API。令牌删除操作必须使用带可读 `aria-label` 的 `IconButton`，输入控件保留 `id` 与外部 label 关联。
- 自带站内候选的标签、地点与地址搜索输入关闭浏览器自动补全（`autoComplete="off"`），避免输入历史遮挡站内候选；普通 Input 不全局禁用自动填充。`TagInput` 默认关闭自动补全，调用方仍可通过原生 `autoComplete` 属性显式覆盖。浏览器或扩展可能忽略该提示，不能用增加 `z-index` 覆盖浏览器原生浮层。
- 列表标签筛选组合使用 `TagFilterPanel`：标签采用 `appearance="plain"`、`soft`、`size="sm"` 的 `Button`，选中项用 info 语义色、勾选和 `aria-pressed`。并集/交集在标题旁切换，默认并集。桌面将受控面板放在侧栏；手机的 `MobileTagFilters` 从页头打开短底板，候选超过 8 个时打开全屏任务。选项即时生效，“完成”返回列表。
- 新写的整屏工作区（编辑器全屏这类需要铺满视口的表面）使用 `FullscreenSurface`，不自行实现 `createPortal` + 焦点 + Escape + 滚动锁。祖先的 `transform`、`filter`、`backdrop-filter`、`will-change`、`contain` 会把 `position: fixed` 后代的包含块从视口改成该祖先，所以整屏表面必须挂到 `body`；共享样式里不得给页面容器或弹窗留下常驻 `transform`——居中改用 `inset-0` + `margin: auto`，关键帧含 `transform` 的入场动画 `animation-fill-mode` 只用 `backwards`（`both`/`forwards` 会在动画结束后继续保留最后一帧的 `transform`）。层叠上下文不改变包含块，但会决定谁盖住谁，见下表的 `z-index` 约定。
- 长正文预览使用 `ExpandableContent`：必填 `previewHeight`（CSS px）、`expandLabel`、`collapseLabel`，`contentClassName` 作用于正文，ref、`className` 与原生 div 属性作用于外层。只在自然高度超过预览高度 1px 以上时显示底部入口，原位展开全文，不创建内部滚动区域。正文尺寸变化会重新判断溢出；折叠后部控件获得键盘焦点时立即展开并保留焦点，按钮通过 `aria-expanded`、`aria-controls` 关联正文。长文末尾收起时将阅读区域定位到导航下方，减少动态效果偏好下停用高度与箭头动画。调用方以内容身份设置 React key，让新内容从折叠状态开始；示例见 `/__ui` 的“正文展开”区。

## Markdown 内容展示

`MarkdownRenderer` 支持 `plain` 和 `text` 语言标记的围栏块。块内内容按普通正文显示，同时保留原始换行、连续空格和 Markdown 特殊字符；其他语言的代码块继续使用代码样式。

````markdown
```plain
# 这不是标题
*这不是斜体*
[这不是链接](https://example.com)
保留  连续空格
下一行
```
````

## 浮层层级

| 层级                  | 用途                                          |
| --------------------- | --------------------------------------------- |
| 120 / 121 / 130 / 140 | 历史页面浮层、返回顶部                        |
| 150 / 200 / 300       | 底部导航、全局播放条、公告条                  |
| 1000                  | 站点导航栏                                    |
| 1080 / 1081           | Dialog 遮罩与内容（包括地图、歌曲匹配子弹窗） |
| 1082 / 1083           | `FullscreenSurface` 遮罩与整屏内容            |
| 1090 / 1091           | Popover、DropdownMenu / Tooltip               |
| 1095 / 1096           | AlertDialog 确认遮罩与内容                    |
| 1100 / 10000          | Toast 与上传遮罩 / 图片灯箱                   |

新增浮层时按语义插入这条序列；辅助候选高于编辑弹窗与整屏编辑器，但低于确认弹窗、Toast 和灯箱。弹窗内候选复用公共 Popover 的 body Portal，不能靠提升滚动容器内 absolute 元素的层级绕过 overflow 裁切，也不能放开表单容器的 overflow。地点与提及候选的宽度跟随锚点，并按视口可用高度内部滚动。

嵌套操作复用 Dialog/AlertDialog 的焦点与滚动管理，Escape 只关闭当前内层交互，草稿留在外层。受控子弹窗没有 DialogTrigger 时，打开前记录焦点，关闭后显式恢复仍在页面中的触发元素。地图 SDK 延迟返回时核对挂载批次，避免向旧容器创建实例。`/__ui` 的“浮层与导航”提供弹窗内菜单、提示、子弹窗和底部标签候选组合示例。

页面保留边界的通用活跃上下文只表达可见性，不包含业务数据。页面非活跃时，Dialog、AlertDialog、Popover、DropdownMenu、Tooltip 与 FullscreenSurface 不挂载 Portal、滚动锁和焦点陷阱，也不把焦点交还隐藏触发器；Root 的打开状态和页面持有的表单草稿继续保留。恢复页面重新显示仍打开的浮层，主动关闭仍按原规则恢复焦点。浮层内需保留的字段使用页面持有的受控状态。`/__ui` 的“页面保留示例”可切换隐藏与恢复，检查外部交互与草稿。

## 变体与 Token

Button 变体固定为 `primary`、`secondary`、`ghost`、`danger`、`warning`、`success`、`info`，尺寸固定为 `sm`、`md`、`lg`。`soft` 修饰符提供浅色底 + 语义文字色的轻量按钮（用于列表行内操作），对 `secondary`、`danger`、`warning`、`success`、`info` 生效，`primary` 与 `ghost` 下等同原样式。颜色必须来自 `src/index.css` 的 CSS 变量或主题语义类，UI 内部禁止十六进制、RGB、HSL 字面量。

独立操作默认使用 `appearance="action"`：直角、1px 边框、常规字重和 `0.12em` 字距。primary 使用首页同款金底，secondary 使用透明金边；危险等操作保留语义色。金色悬停效果仅用于支持 hover 的精细指针。`soft` 操作仍保留浅底、语义文字色与浅边框。

| 桌面尺寸 | 最小高度 | 左右 / 上下间距 | 字号 / 行高 |
| -------- | -------- | --------------- | ----------- |
| sm       | 32px     | 10px / 5px      | 12px / 20px |
| md       | 36px     | 14px / 7px      | 14px / 20px |
| lg       | 44px     | 18px / 10px     | 14px / 20px |

桌面 `Button`、`LinkButton` 的 action、plain 和 soft 外观共用上述尺寸；变体、选中、禁用和加载状态不得改变尺寸档位。桌面 IconButton 对应为 32px、36px、44px 正方形。页头、详情主操作和普通表单操作使用默认 md；列表行内、筛选组和区块标题中的紧凑操作使用 sm。同一位置、同一操作组使用相同 size，加载失败后的重试也保持原操作尺寸。

`appearance="plain"` 用于页码、筛选组等专用按钮交互，保留圆角与选中形态，不另设尺寸体系，也不挂载主操作专属高度与悬停位移（悬停仅做同色系微调）。`SegmentedControl` 使用独立的轨道与选项样式（沿用 `sm` 几何尺寸，悬停仅做同色系微调、不位移且不叠加浮起阴影，支持单选项与整体 `disabled`）。管理面板列表行内的彩色操作按钮显式使用 `appearance="plain"` 配合 `soft`，保留圆角浅底样式，与直角 action 外观共存。ghost 默认 plain，其余变体默认 action；显式 appearance 优先。IconButton 固定 plain，导航、播放器、整卡点击面和编辑器工具栏保留专用形态。首页 hero 使用相同 LinkButton，保留展示用的宽间距，同组成员保持一致。

桌面 Input、Select 最小高度 36px，Textarea 至少 112px。小于 48rem 或粗指针设备上，编辑控件字号至少 16px，独立按钮和选项点击面至少 44px；手机主操作和目录行至少 48px。复选框、开关由关联的标签扩大点击面。独立小操作间留 8px，正文链接不改变段落行距。

手机表单使用 `--book-control-line` 标识输入、选择和开关的可交互边界；分组和内容分隔线仍用 `--book-ink-line`。

手机分组容器使用 `.mobile-page-container--grouped`。`.mobile-group` 放在实际画外框的节点上，分组底色通边，标题、筛选区和行内容用 `.mobile-inset` 或 `.mobile-row` 留出安全边距。`DirectoryLink` 用于“更多”这类整行跳转：手机行高至少 52px，图标、文字和箭头共享一个点击面。

手机设置首页按用途分组，目录行沿用 `DirectoryLink`；子页用单栏表单、单一标题和“返回设置”。搜索页与汉堡菜单共用浅金底搜索输入，放大镜是提交按钮，图片搜索独立放在输入框外侧。

`BrowseSummary` 呈现标题、元信息与可选媒体。`mediaRatio` 决定图片框比例：音乐用方形，画廊用 `4 / 3`，游记海报用 `3 / 4`，视频用 `16 / 9`。手机“展示方式”在按钮旁展开菜单，不占浏览历史，只提供“列表模式”和“卡片模式”。列表通边，卡片采用纸面底色、细边和两列网格。旧的非列表密度在手机上映射为卡片模式。百科、论坛、盘票的手机栏目仅用列表。曲目行的详情链接覆盖整行，行间分隔与播放、收藏等独立操作不属于详情链接。

少量选择、确认等短操作用 `DialogContent` 的默认短底板；多字段表单、版本正文等长任务通过具名路由加载，`FormModal presentation="task"` 在手机铺满可视区。地图、平台匹配、Markdown 全屏和头像裁剪保留父草稿；关闭先返回原触发项。输入候选锚定在字段旁，不占浏览历史。手机任务打开时焦点落在标题，危险操作确认优先聚焦取消。`Field` 用 `labelAddon` 放计数，以 `error` 自动绑定错误；多个控件共同校验时用 `FieldGroup`。桌面保留居中弹窗或菜单。

调用方可通过 `className` 扩展布局，但不应复制组件的基础视觉样式。合并 class 使用 `cn()`，以便 Tailwind 冲突由 `tailwind-merge` 处理。

## 无障碍要求

- 每个表单控件必须有可访问名称，错误信息需要关联到控件。
- IconButton 必须提供描述操作目的的 `aria-label`。
- 不移除可见焦点样式；浮层关闭后焦点应恢复到触发元素。
- 状态不能只靠颜色传达；加载状态使用 `aria-busy`，Toast 使用 live region。

## 加载状态

- 页面代码分片或首屏数据请求使用布局匹配的 `PageSkeleton`；骨架在手机和桌面上以 2 秒淡入，内容就绪即替换，不等待动画结束。开启减少动态效果时直接显示。`default` 旋转圈只用于没有确定布局的全局 fallback。
- 已有内容刷新时保留旧内容，使用 `Spinner` 或 `aria-busy` 标记刷新，不用整页骨架覆盖已可读内容。`Spinner` 提供 `icon`（默认）与 `tail`（conic-gradient 拖尾圆环）两种变体，`tail` 颜色跟随 `currentColor`，适合深色遮罩等特殊背景。
- 状态顺序固定为加载中、错误、成功空态/成功内容；请求未完成或失败时不得显示业务空态。
- 接口失败使用 `LoadErrorState`，错误信息使用 `role="alert"`，可重试请求必须提供“重新加载”操作。
- 操作按钮、上传进度和弹窗内部请求使用控件级 `Button.loading`/`Spinner`，不触发页面级加载状态。

## 响应式布局

- 页面默认从 320px 视口开始设计，再通过 `sm`、`md`、`lg` 增强布局。
- Grid 或 Flex 中承载动态内容的容器必须允许收缩；使用 `min-w-0`，需要占满时同时使用 `w-full max-w-full`。
- 用户可控或长度不确定的文本必须明确选择 `break-words`、`break-all`、`truncate` 或行数限制，不能依赖默认断行。
- 文本与固定控件同行时，文本容器使用 `min-w-0`，固定控件使用 `shrink-0`；操作组空间不足时必须换行或纵向排列。
- 横向滚动只能出现在小屏的标签栏、表格等明确的局部容器中，页面根节点不得产生横向滚动；桌面端表格应通过 `lg:min-w-0`、`text-wrap-anywhere` 等让内容换行适配容器宽度，不出现横向滚动。
- `Pagination` 在手机上单行显示上一页、页码选择、下一页及可选的每页条数；首末页在页码选择中，不使用横向滚动。分页栏可在底部导航和播放器上方停靠。
- 设置类页面使用 `SettingsSection`、`SettingRow` 和 `SegmentedControl` 组合。`SettingRow` 的 `stackOnMobile` 用于窄屏下需要独占一行的复杂控件。
- 新增或修改响应式页面时，至少人工检查 320px、360px、390px、768px 和桌面宽度。

## 新增流程

1. 确认现有组件无法通过组合或变体满足需求。
2. 在 `src/components/ui/` 内实现 ref、原生属性和 `className` 透传。
3. 从 `src/components/ui/index.ts` 导出，不暴露内部实现路径。
4. 在 `/__ui` 展示主要状态，并在 Testing Library 中覆盖关键行为。
5. 执行 `npm run check:ui` 和 `npm run verify`。

`/__ui` 只在开发环境注册，生产构建不得包含展厅 chunk。

## 按压反馈

真实的 `a[href]`、`button` 或带交互 role 的节点复用全局 `initPressFeedback`，通过 `data-press-feedback` 选择语义：

- `state`：整卡、目录导航或展开行；原生 `summary` 同时标记 `data-pressable`，保留原生展开和键盘操作。
- `ripple`：直接打开大图的封面按钮和小型动作按钮，涟漪从触点展开。
- `inline`：筛选 tab、标签和正文文字导航，只反馈当前文字行。

标记必须放在实际接收点击、键盘和触摸事件的节点上，不能放在仅负责布局、hover 或拖拽的 `article`/`div` 上。图片 hover 缩放、遮罩、阴影、标题变色和业务选中态不属于按压反馈，不用 `:active` 或局部 keyframe 重建。Lightbox 手势、关系图画布、上传 dropzone、编辑器输入面和拖拽排序面不添加标记；必要时使用 `data-press-feedback="none"` 明确退出。
直接打开 Lightbox 的封面按钮必须同时使用 `data-press-feedback="ripple"` 与 `press-feedback-cover`；后者只把 `--color-theme-accent` 作为 `currentColor` 提供给共享 ripple，不负责 hover、遮罩或布局。

封面图片的 hover 缩放与提示和按压 ripple 是独立状态；按压反馈不得依赖页面专属的整面色层，也不得在 Lightbox 内容、拖拽或手势区域添加反馈标记。

反馈层是挂在 `body` 上的独立覆盖层，不随宿主浮层一起淡出：宿主收起（`data-state="closed"` 或 `aria-hidden="true"`）、按钮卸载或位移时都要立即清除，不能让动画残留在已消失的按钮上。
