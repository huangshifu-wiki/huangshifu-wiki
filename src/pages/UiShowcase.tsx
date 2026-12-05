import { ActionSheet } from '@/src/components/ActionSheet'
import { useDialog } from '@/src/components/Dialog'
import { FormModal } from '@/src/components/Modal'
import { useRef, useState } from 'react'
import { useLocation, useNavigate, Link } from 'react-router-dom'
import { BookOpen, MoreVertical, Settings, Trash2 } from '@/src/components/icons'
import {
  BrowseSummary,
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTrigger,
  DirectoryLink,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ExpandableContent,
  Field,
  FieldGroup,
  FullscreenSurface,
  IconButton,
  Input,
  InteractiveCard,
  LinkButton,
  Panel,
  LoadErrorState,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  SegmentedControl,
  Select,
  Separator,
  SettingRow,
  SettingsSection,
  Skeleton,
  Spinner,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  TagInput,
  TagList,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  useToast,
} from '@/src/components/ui'
import MarkdownEditor from '@/src/components/MarkdownEditor'
import { TagFilterPanel } from '@/src/components/TagFilterPanel'
import { MobileTagFilters } from '@/src/components/MobileTagFilters'
import { ViewModeSelector } from '@/src/components/ViewModeSelector'
import Pagination from '@/src/components/Pagination'
import type { ViewMode } from '@/src/types/userPreferences'
import type { TagFilter } from '@/src/lib/tagFilters'
import { RouteActivity } from '@/src/lib/routeActivity'

const variants = ['primary', 'secondary', 'ghost', 'danger', 'warning', 'success', 'info'] as const

const softVariants = ['secondary', 'danger', 'warning', 'success', 'info'] as const

const DEMO_MARKDOWN = [
  '# 山鬼',
  '',
  '若有人兮山之阿，被薜荔兮带女萝。',
  '',
  '既含睇兮又宜笑，子慕予兮善窈窕。',
  '',
  '```plain',
  '# 这不是标题',
  '*这不是斜体*',
  '[这不是链接](https://example.com)',
  '保留  连续空格',
  '下一行',
  '```',
].join('\n')

const UiShowcase = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const task = new URLSearchParams(location.search).get('task') === 'reading'
  const dialog = useDialog()
  const closeTask = () =>
    location.state?.demoOrigin ? navigate(-1) : navigate('/__ui', { replace: true })
  const [dark, setDark] = useState(false)
  const [loadMode, setLoadMode] = useState('pagination')
  const { show } = useToast()
  const [demoTags, setDemoTags] = useState(['古风'])
  const [fullscreenDemo, setFullscreenDemo] = useState(false)
  const [demoMarkdown, setDemoMarkdown] = useState(DEMO_MARKDOWN)
  const [expandedIllustration, setExpandedIllustration] = useState(false)
  const [menuResult, setMenuResult] = useState('尚未选择菜单操作')
  const [density, setDensity] = useState<ViewMode>('medium')
  const [demoFilter, setDemoFilter] = useState<TagFilter>({ tags: ['古风'], mode: 'any' })
  const [retainedDemoActive, setRetainedDemoActive] = useState(true)
  const [retainedDemoOpen, setRetainedDemoOpen] = useState(false)
  const [retainedDraft, setRetainedDraft] = useState('保留这段草稿')
  const [demoPage, setDemoPage] = useState(1)
  const [demoPageSize, setDemoPageSize] = useState(20)
  const paginationSection = useRef<HTMLDivElement>(null)
  const filterDemoProps = {
    tags: ['古风', '现场', '原创', '现场录音与特别纪念演出'],
    value: demoFilter,
    onToggleTag: (tag: string) =>
      setDemoFilter((current) => ({
        ...current,
        tags: current.tags.includes(tag)
          ? current.tags.filter((item) => item !== tag)
          : [...current.tags, tag],
      })),
    onModeChange: (mode: TagFilter['mode']) => setDemoFilter((current) => ({ ...current, mode })),
    onClear: () => setDemoFilter({ tags: [], mode: 'any' }),
  }

  return (
    <div data-theme={dark ? 'dark' : 'default'} className="mobile-page-shell min-h-screen">
      <div className="mobile-page-container space-y-10 py-10">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--book-ink-line)] pb-8">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-brand-gold">Internal UI</p>
            <h1 className="mobile-page-title mt-2">黄诗扶 Wiki 组件展厅</h1>
            <p className="mt-2 text-sm text-text-muted">
              仅开发环境注册，使用页面右侧开关核对主题。
            </p>
          </div>
          <Switch label="深色主题" checked={dark} onCheckedChange={setDark} />
        </header>

        <ShowcaseSection title="操作">
          <div className="flex flex-wrap items-center gap-3">
            <LinkButton to="/gallery">浏览图集</LinkButton>
            <LinkButton to="/gallery/new">上传图集</LinkButton>
            <LinkButton to="/forum/new">发表乐评</LinkButton>
          </div>
          <div className="flex flex-wrap gap-3">
            {variants.map((variant) => (
              <Button key={variant} variant={variant}>
                {variant}
              </Button>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <Link
              to="/__ui"
              data-press-feedback="state"
              className="block rounded border border-border bg-surface p-4 text-sm text-text-primary transition-colors hover:bg-surface-alt"
            >
              整卡 state 导航
            </Link>
            <Link
              to="/__ui"
              data-press-feedback="inline"
              className="self-center text-sm text-text-secondary transition-colors hover:text-brand-gold"
            >
              透明 inline 文字导航
            </Link>
            <Button type="button" data-press-feedback="ripple" variant="secondary">
              ripple 操作按钮
            </Button>
          </div>
          <div className="flex flex-wrap gap-3">
            {softVariants.map((variant) => (
              <Button key={variant} variant={variant} soft>
                {variant} soft
              </Button>
            ))}
          </div>
          <div className="space-y-3">
            {(['sm', 'md', 'lg'] as const).map((size) => (
              <div
                key={size}
                role="group"
                aria-label={`${size} 尺寸对齐`}
                className="flex flex-wrap items-center gap-3"
              >
                <span className="w-8 text-xs text-text-muted">{size}</span>
                <Button size={size}>保存</Button>
                <Button size={size} variant="secondary">
                  取消
                </Button>
                <Button size={size} variant="danger" soft>
                  删除
                </Button>
                <Button size={size} appearance="plain" variant="secondary">
                  列表选项
                </Button>
                <Button size={size} appearance="plain" variant="danger" soft>
                  暂停
                </Button>
                <Button size={size} loading loadingText="正在保存">
                  保存
                </Button>
                <Button size={size} disabled>
                  不可用
                </Button>
                <IconButton size={size} variant="secondary" aria-label={`${size} 设置`}>
                  <Settings className="h-4 w-4" />
                </IconButton>
              </div>
            ))}
          </div>
        </ShowcaseSection>

        <ShowcaseSection title="表单">
          <div className="grid items-end gap-3 md:grid-cols-3">
            <Field
              label="条目标题"
              description="用于 Wiki 列表与搜索结果。"
              labelAddon={<span className="text-xs text-text-muted">0 / 40</span>}
              required
            >
              <Input placeholder="输入标题" />
            </Field>
            <Field label="别名" error="该别名已被占用">
              <Input defaultValue="旧时光" />
            </Field>
            <Field label="分类">
              <Select defaultValue="music">
                <option value="music">音乐</option>
                <option value="event">事件</option>
              </Select>
            </Field>
            <Field label="简介">
              <Textarea placeholder="输入简介" />
            </Field>
          </div>
          <FieldGroup name="demoLinks" aria-label="相关链接组" error="至少保留一条有效链接">
            <div className="flex flex-wrap gap-2">
              <Input placeholder="链接标题" className="max-w-44" />
              <Input placeholder="https://..." className="max-w-64" />
            </div>
          </FieldGroup>
          <div className="flex flex-wrap items-end gap-3">
            <Field
              label="标签令牌"
              description="聚焦显示站内候选，回车添加；默认关闭浏览器自动补全。"
              className="min-w-0 flex-1"
            >
              <TagInput
                value={demoTags}
                onChange={setDemoTags}
                suggestions={['古风', '现场', '原创']}
                placeholder="输入标签后按回车添加"
              />
            </Field>
            <Button variant="secondary" onClick={() => setDemoTags([])}>
              清空标签
            </Button>
          </div>
          <div className="flex flex-wrap gap-6">
            <Checkbox label="允许评论" defaultChecked />
            <Switch label="公开展示" defaultChecked />
            <RadioGroup defaultValue="all" className="flex gap-4" aria-label="可见范围">
              <RadioGroupItem value="all" label="所有人" />
              <RadioGroupItem value="member" label="成员" />
            </RadioGroup>
          </div>
        </ShowcaseSection>

        <ShowcaseSection title="标签筛选">
          <div className="grid max-w-sm grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3">
            <h3 className="self-center text-sm text-text-primary md:hidden">音乐列表</h3>
            <TagFilterPanel {...filterDemoProps} className="hidden md:col-span-2 md:block" />
            <MobileTagFilters {...filterDemoProps} scopeKey="showcase" />
          </div>
        </ShowcaseSection>

        <ShowcaseSection title="内容输入">
          <MarkdownEditor
            value={demoMarkdown}
            onChange={setDemoMarkdown}
            height="240px"
            variant="book"
            ariaLabel="展厅 Markdown 示例"
            placeholder="试试工具栏右侧的全屏按钮"
          />
        </ShowcaseSection>

        <ShowcaseSection title="展示与状态">
          <div className="flex flex-wrap gap-2">
            <Badge>默认</Badge>
            <Badge variant="primary">主题</Badge>
            <Badge variant="success">正常</Badge>
            <Badge variant="warning">注意</Badge>
            <Badge variant="danger">错误</Badge>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <InteractiveCard asChild className="flex flex-col gap-2 p-4 text-left">
              <button type="button" onClick={() => show('点击了卡片表面')}>
                <span className="text-sm font-semibold text-text-primary transition-colors group-hover:text-brand-gold">
                  InteractiveCard（卡片态）
                </span>
                <TagList tags={['古风', '现场', '原创', '更多']} />
              </button>
            </InteractiveCard>
            <InteractiveCard asChild layout="list" className="justify-between gap-3 px-3 py-3">
              <Link to="/__ui">
                <span className="text-sm font-medium text-text-primary transition-colors group-hover:text-brand-gold">
                  InteractiveCard（列表态）
                </span>
                <TagList tags={['紧凑', '标签']} compact />
              </Link>
            </InteractiveCard>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <Panel>无业务语义的纸面容器</Panel>
            <Panel className="page-skeleton-enter space-y-3">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-12" />
            </Panel>
            <Panel className="flex flex-wrap items-center justify-center gap-3">
              <Spinner size="sm" label="小型加载中" />
              <Spinner label="标准加载中" />
              <Spinner size="lg" label="大型加载中" />
              <Spinner variant="tail" size="lg" label="拖尾加载中" />
            </Panel>
          </div>
          <Panel>
            <LoadErrorState
              title="示例加载失败"
              description="点击按钮检查重试反馈。"
              onRetry={() => show('已重新加载')}
            />
          </Panel>
          <EmptyState title="暂无修订" description="完成第一次编辑后，修订记录会出现在这里。" />
        </ShowcaseSection>

        <ShowcaseSection title="分页">
          <div ref={paginationSection}>
            <Pagination
              page={demoPage}
              totalPages={Math.ceil(2560 / demoPageSize)}
              onPageChange={setDemoPage}
              pageSize={demoPageSize}
              onPageSizeChange={(size) => {
                setDemoPageSize(size)
                setDemoPage(1)
              }}
              showPageSizeSelector
              dockGroup="showcase-pagination"
              dockSectionRef={paginationSection}
            />
          </div>
        </ShowcaseSection>

        <ShowcaseSection title="响应式设置布局">
          <div className="min-w-0 max-w-3xl">
            <SettingsSection title="阅读偏好" icon={<Settings className="h-4 w-4" />}>
              <SettingRow
                label="列表加载方式"
                description="窄屏时说明和操作区自动纵向排列，不会撑宽页面。"
                stackOnMobile
                control={
                  <SegmentedControl
                    value={loadMode}
                    options={[
                      { value: 'pagination', label: '分页模式' },
                      { value: 'incremental', label: '分段加载' },
                      { value: 'auto', label: '自动（禁用态）', disabled: true },
                    ]}
                    onValueChange={setLoadMode}
                    aria-label="示例列表加载方式"
                  />
                }
              />
              <SettingRow
                label="包含连续超长内容的设置项ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
                labelFor="show-sequence-example"
                control={<Switch id="show-sequence-example" />}
              />
            </SettingsSection>
          </div>
        </ShowcaseSection>

        <ShowcaseSection title="手机列表与卡片">
          <ViewModeSelector value={density} onChange={setDensity} />
          <div
            className={
              density === 'list'
                ? 'mobile-group mobile-records'
                : 'mobile-browse-cards grid grid-cols-2 gap-3'
            }
          >
            {[
              { title: '音乐', to: '/music' },
              { title: '画廊', to: '/gallery' },
            ].map(({ title, to }) => (
              <Link
                key={to}
                to={to}
                data-press-feedback="state"
                className={
                  density === 'list'
                    ? 'mobile-row'
                    : 'block overflow-hidden rounded-lg border border-[var(--book-ink-line)]/50 bg-[var(--book-panel-bg)] [&_.browse-summary]:gap-0 [&_.browse-summary-text]:p-2.5'
                }
              >
                <BrowseSummary
                  title={title}
                  density={density === 'list' ? 'medium' : 'large'}
                  meta="站点栏目"
                  media={<img src="/icons/icon.svg" alt="" className="size-full object-cover" />}
                />
              </Link>
            ))}
          </div>
        </ShowcaseSection>

        <ShowcaseSection title="手机目录与任务">
          <div className="mobile-group">
            <DirectoryLink
              icon={<BookOpen size={20} />}
              to="/__ui?task=reading"
              state={{ demoOrigin: location.key }}
            >
              书页阅读
            </DirectoryLink>
          </div>
          <ActionSheet title="阅读字号" trigger={<Button variant="secondary">选择字号</Button>}>
            {(close) =>
              ['标准', '大字'].map((size) => (
                <Button key={size} onClick={() => close(() => setMenuResult(`阅读字号：${size}`))}>
                  {size}
                </Button>
              ))
            }
          </ActionSheet>
          <FormModal presentation="task" open={task} title="阅读任务" onClose={closeTask}>
            <Field label="书页笔记">
              <Input value={retainedDraft} onChange={(e) => setRetainedDraft(e.target.value)} />
            </Field>
            <TagInput
              value={demoTags}
              onChange={setDemoTags}
              suggestions={['古风', '现场']}
              aria-label="笔记标签"
            />
            <Button
              variant="secondary"
              onClick={async () => {
                if (
                  await dialog.confirm({
                    title: '清除这页笔记？',
                    message: '清除后不能撤销。',
                    confirmText: '清除',
                    variant: 'danger',
                  })
                )
                  setRetainedDraft('')
              }}
            >
              清除笔记
            </Button>
          </FormModal>
        </ShowcaseSection>
        <ShowcaseSection title="浮层与导航">
          <div className="space-y-3">
            <Button
              variant="secondary"
              onClick={() => setRetainedDemoActive(true)}
              disabled={retainedDemoActive}
            >
              恢复示例页
            </Button>
            <p className="text-sm text-text-muted">
              隐藏示例页会暂停浮层与滚动锁；恢复后保留打开状态和草稿。
            </p>
            <RouteActivity active={retainedDemoActive}>
              <div hidden={!retainedDemoActive} inert={!retainedDemoActive}>
                <Dialog open={retainedDemoOpen} onOpenChange={setRetainedDemoOpen}>
                  <DialogTrigger asChild>
                    <Button variant="secondary">页面保留示例</Button>
                  </DialogTrigger>
                  <DialogContent
                    title="保留中的编辑"
                    description="隐藏后可操作外部控件，再恢复页面。"
                  >
                    <div className="space-y-4 p-5">
                      <Field label="保留草稿">
                        <Input
                          value={retainedDraft}
                          onChange={(event) => setRetainedDraft(event.target.value)}
                        />
                      </Field>
                      <Button onClick={() => setRetainedDemoActive(false)}>隐藏示例页</Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </RouteActivity>
          </div>
          <div className="flex flex-wrap gap-3">
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="secondary">打开弹窗</Button>
              </DialogTrigger>
              <DialogContent
                title="编辑条目"
                description="焦点、Escape 和恢复行为由 Radix 管理。"
                className="max-h-[70vh]"
              >
                <div className="space-y-4 p-5">
                  <Field label="标题">
                    <Input autoFocus />
                  </Field>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="secondary">弹窗内菜单</Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem onSelect={() => setMenuResult('已选择编辑资料')}>
                        编辑资料
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <p role="status" className="text-sm text-text-secondary">
                    {menuResult}
                  </p>
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost">弹窗内提示</Button>
                      </TooltipTrigger>
                      <TooltipContent>提示应显示在编辑弹窗之上</TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button variant="secondary">打开子弹窗</Button>
                    </DialogTrigger>
                    <DialogContent
                      title="子弹窗"
                      description="Escape 只关闭当前子弹窗，父层草稿不变。"
                    >
                      <Field label="子弹窗输入" className="p-5">
                        <Input />
                      </Field>
                    </DialogContent>
                  </Dialog>
                  <div className="h-[30vh] content-center text-sm text-text-muted">
                    向下滚动，检查底部标签候选是否翻转、滚动且不被弹窗裁切。
                  </div>
                  <Field label="弹窗底部标签">
                    <TagInput
                      value={demoTags}
                      onChange={setDemoTags}
                      suggestions={['古风', '现场', '原创']}
                      placeholder="输入标签后按回车添加"
                    />
                  </Field>
                  <Button>保存</Button>
                </div>
              </DialogContent>
            </Dialog>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="secondary">Popover</Button>
              </PopoverTrigger>
              <PopoverContent>适合少量辅助操作和说明，不承载复杂表单。</PopoverContent>
            </Popover>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton variant="secondary" aria-label="更多操作">
                  <MoreVertical className="h-4 w-4" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem>编辑资料</DropdownMenuItem>
                <DropdownMenuItem danger>
                  <Trash2 className="h-4 w-4" />
                  删除
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost">悬停或聚焦</Button>
                </TooltipTrigger>
                <TooltipContent>键盘用户同样可见</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <Button onClick={() => show('组件展厅通知', { duration: 3000 })}>Toast</Button>
            <Button variant="secondary" onClick={() => setFullscreenDemo(true)}>
              整屏浮层
            </Button>
          </div>
          <FullscreenSurface
            open={fullscreenDemo}
            onOpenChange={setFullscreenDemo}
            label="整屏浮层示例"
          >
            <div className="flex h-full flex-col items-center justify-center gap-4 p-6">
              <p className="text-sm text-text-secondary">
                铺满视口、锁定背景滚动，Escape 关闭并把焦点交还触发按钮。
              </p>
              <Button onClick={() => setFullscreenDemo(false)}>关闭</Button>
            </div>
          </FullscreenSurface>
          <Tabs defaultValue="one">
            <TabsList aria-label="示例标签页">
              <TabsTrigger value="one">条目</TabsTrigger>
              <TabsTrigger value="two">修订</TabsTrigger>
            </TabsList>
            <TabsContent value="one">条目内容</TabsContent>
            <TabsContent value="two">修订内容</TabsContent>
          </Tabs>
        </ShowcaseSection>

        <ShowcaseSection title="正文展开">
          <div className="space-y-8">
            <div>
              <h3 className="mb-3 text-sm font-semibold text-text-primary">短正文</h3>
              <ExpandableContent
                previewHeight={256}
                expandLabel="展开完整描述"
                collapseLabel="收起描述"
                contentClassName="text-text-secondary leading-relaxed"
              >
                <p>一段简短的歌曲介绍，完整显示，不需要额外的阅读操作。</p>
              </ExpandableContent>
            </div>
            <div>
              <h3 className="mb-3 text-sm font-semibold text-text-primary">逐行歌词</h3>
              <ExpandableContent
                previewHeight={300}
                expandLabel="展开完整歌词"
                collapseLabel="收起歌词"
                contentClassName="text-text-secondary text-[1.0625rem] leading-[2]"
              >
                {Array.from({ length: 16 }, (_, index) => (
                  <p key={index}>
                    {index + 1} ·{' '}
                    {index % 2 === 0
                      ? '若有人兮山之阿，被薜荔兮带女萝。'
                      : '既含睇兮又宜笑，子慕予兮善窈窕。'}
                  </p>
                ))}
              </ExpandableContent>
            </div>
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <h3 className="text-sm font-semibold text-text-primary">富文本与动态尺寸</h3>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setExpandedIllustration((value) => !value)}
                >
                  {expandedIllustration ? '缩小示意图' : '增高示意图'}
                </Button>
              </div>
              <ExpandableContent
                id="expandable-description-example"
                previewHeight={256}
                expandLabel="展开完整描述"
                collapseLabel="收起描述"
                contentClassName="prose max-w-none text-text-secondary"
              >
                <p>歌曲介绍可以包含段落、插图和链接，正文始终只渲染一份。</p>
                <p>调整上方示意图尺寸，核对短内容与长内容之间的入口切换。</p>
                <div
                  role="img"
                  aria-label="可调高度的插图示意"
                  className="my-4 grid place-items-center bg-surface-alt text-sm text-text-muted"
                  style={{ height: expandedIllustration ? 360 : 80 }}
                >
                  插图示意
                </div>
                <p>
                  阅读完整内容后，可使用底部入口收起，也可键盘聚焦
                  <a href="#expandable-description-example">正文末尾链接</a>
                  检查隐藏内容的自动揭示。
                </p>
              </ExpandableContent>
            </div>
          </div>
        </ShowcaseSection>

        <ShowcaseSection title="数据表格">
          <Panel className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>状态</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>山鬼</TableCell>
                  <TableCell>
                    <Badge variant="success">已发布</Badge>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Panel>
        </ShowcaseSection>
      </div>
    </div>
  )
}

const ShowcaseSection = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="space-y-5">
    <div className="flex items-center gap-4">
      <h2 className="font-[var(--book-title-font)] text-2xl tracking-[0.08em] text-text-primary">
        {title}
      </h2>
      <Separator className="flex-1" />
    </div>
    {children}
  </section>
)

export default UiShowcase
