import React, { useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { viewport } from '../../setup/viewport'
import { FormModal } from '../../../src/components/Modal'
import { ViewModeSelector } from '../../../src/components/ViewModeSelector'
import type { ViewMode } from '../../../src/types/userPreferences'
import { Save } from '@/src/components/icons'
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogCancel,
  Button,
  LinkButton,
  BrowseSummary,
  DirectoryLink,
  LoadErrorState,
  Checkbox,
  Spinner,
  Dialog,
  DialogContent,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  FieldGroup,
  FullscreenSurface,
  Input,
  IconButton,
  InteractiveCard,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  SettingRow,
  SettingsSection,
  Select,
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
  TagList,
  ToastProvider,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  useToast,
} from '@/src/components/ui'

afterEach(() => {
  vi.useRealTimers()
})

describe('UI 设计系统', () => {
  it.each(
    (['action', 'plain', 'icon'] as const).flatMap((appearance) =>
      (['enabled', 'disabled', 'loading'] as const).map((status) => ({ appearance, status }))
    )
  )('$appearance 按钮在 $status 时遵守表单提交状态', async ({ appearance, status }) => {
    const user = userEvent.setup()
    function FormExample() {
      const [submitted, setSubmitted] = useState('')
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            setSubmitted(new FormData(event.currentTarget).get('title') as string)
          }}
        >
          <Input name="title" aria-label="标题" />
          {appearance === 'icon' ? (
            <IconButton
              type="submit"
              aria-label="保存"
              disabled={status === 'disabled'}
              loading={status === 'loading'}
            >
              <Save aria-hidden="true" />
            </IconButton>
          ) : (
            <Button
              type="submit"
              appearance={appearance}
              disabled={status === 'disabled'}
              loading={status === 'loading'}
              loadingText="保存中"
            >
              保存
            </Button>
          )}
          <output aria-label="提交结果">{submitted}</output>
        </form>
      )
    }
    render(<FormExample />)
    await user.type(screen.getByRole('textbox', { name: '标题' }), '山鬼')
    const button = screen.getByRole('button', {
      name: status === 'loading' && appearance !== 'icon' ? '保存中' : '保存',
    })
    await user.click(button)
    expect(screen.getByLabelText('提交结果').textContent).toBe(status === 'enabled' ? '山鬼' : '')
    if (status === 'loading') expect(button).toHaveAttribute('aria-busy', 'true')
  })

  it.each(['link', 'directory', 'asChild'] as const)(
    '%s 导航保留编辑弹窗背景路由',
    async (kind) => {
      const user = userEvent.setup()
      function UploadLink() {
        const location = useLocation()
        const state = { editorBackground: location }
        if (kind === 'directory')
          return (
            <DirectoryLink to="/gallery/new" state={state} icon={<Save />}>
              上传图集
            </DirectoryLink>
          )
        return kind === 'link' ? (
          <LinkButton to="/gallery/new" state={state}>
            上传图集
          </LinkButton>
        ) : (
          <Button asChild>
            <Link to="/gallery/new" state={state}>
              上传图集
            </Link>
          </Button>
        )
      }
      function Destination() {
        const location = useLocation()
        return (
          <output aria-label="背景路由">
            {location.state.editorBackground.pathname}
            {location.state.editorBackground.search}
          </output>
        )
      }
      render(
        <MemoryRouter initialEntries={['/gallery?tag=live']}>
          <Routes>
            <Route path="/gallery" element={<UploadLink />} />
            <Route path="/gallery/new" element={<Destination />} />
          </Routes>
        </MemoryRouter>
      )
      await user.click(screen.getByRole('link', { name: '上传图集' }))
      expect(screen.getByLabelText('背景路由')).toHaveTextContent('/gallery?tag=live')
    }
  )

  it('手机展示方式只有列表和卡片，旧密度归入卡片模式', async () => {
    const device = viewport(360)
    const user = userEvent.setup()
    function Shelf() {
      const [mode, setMode] = useState<ViewMode>('medium')
      return (
        <>
          <ViewModeSelector value={mode} onChange={setMode} />
          <BrowseSummary
            title="春日现场"
            density={mode === 'list' ? 'medium' : 'large'}
            mediaRatio="16 / 9"
            media={<img src="/concert.jpg" alt="现场全景" />}
          >
            春季音乐会
          </BrowseSummary>
        </>
      )
    }
    try {
      render(<Shelf />)
      const trigger = screen.getByRole('button', { name: '展示方式' })
      await user.click(trigger)
      const choices = within(screen.getByRole('menu', { name: '展示方式' }))
      expect(choices.getByRole('menuitemradio', { name: '卡片模式', checked: true })).toBeVisible()
      expect(choices.getAllByRole('menuitemradio', { checked: false })).toEqual([
        choices.getByRole('menuitemradio', { name: '列表模式' }),
      ])
      await user.click(choices.getByRole('menuitemradio', { name: '列表模式' }))
      expect(screen.queryByText('春季音乐会')).not.toBeInTheDocument()
      expect(screen.getByRole('img', { name: '现场全景' })).toBeVisible()
      await user.click(trigger)
      expect(screen.getByRole('menuitemradio', { name: '列表模式', checked: true })).toBeVisible()
      await user.click(screen.getByRole('menuitemradio', { name: '卡片模式' }))
      expect(await screen.findByText('春季音乐会')).toBeVisible()
      await user.click(trigger)
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('menu', { name: '展示方式' })).not.toBeInTheDocument()
      expect(trigger).toHaveFocus()
    } finally {
      device.restore()
    }
  })
  it('Spinner 暴露可访问文案并支持尺寸', () => {
    render(
      <>
        <Spinner size="sm" label="列表加载中" />
        <Spinner size="lg" />
      </>
    )

    const statuses = screen.getAllByRole('status')
    expect(statuses).toHaveLength(2)
    expect(statuses[0]).toHaveTextContent('列表加载中')
    expect(statuses[0].querySelector('svg')).toHaveClass('h-4', 'w-4')
    expect(statuses[1].querySelector('svg')).toHaveClass('h-7', 'w-7')
  })

  it('Spinner tail 变体渲染拖尾圆环并支持 className 覆盖尺寸', () => {
    render(<Spinner variant="tail" size="lg" label="拖尾加载中" className="h-10 w-10" />)

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('拖尾加载中')
    const ring = status.querySelector('.spinner-tail')
    expect(ring).toBeInTheDocument()
    expect(ring).toHaveClass('h-10', 'w-10')
    expect(ring?.querySelector('svg')).toBeNull()
  })

  it('LoadErrorState 显示错误信息并支持重试', () => {
    const onRetry = vi.fn()
    render(
      <LoadErrorState
        title="读取失败"
        error={new Error('服务不可用')}
        retryLabel="再次加载"
        onRetry={onRetry}
      />
    )

    expect(screen.getByRole('alert')).toHaveTextContent('读取失败')
    expect(screen.getByRole('alert')).toHaveTextContent('服务不可用')
    fireEvent.click(screen.getByRole('button', { name: '再次加载' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('Field 自动关联 label、labelAddon、说明和错误', () => {
    render(
      <Field
        label="标题"
        labelAddon={<span>0 / 40</span>}
        description="公开显示"
        error="标题不能为空"
        required
      >
        <Input />
      </Field>
    )
    const input = screen.getByRole('textbox', { name: /标题/ })
    const describedBy = input.getAttribute('aria-describedby') ?? ''
    expect(input).toBeRequired()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(describedBy.split(' ')).toHaveLength(2)
    expect(screen.getByText('0 / 40')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('标题不能为空')
  })

  it('FieldGroup 为多控件字段组关联错误提示', () => {
    render(
      <FieldGroup name="sources" aria-label="平台来源" error="请至少填写一个平台来源">
        <Input aria-label="网易云ID" />
      </FieldGroup>
    )
    const group = screen.getByRole('group', { name: '平台来源' })
    expect(group).toHaveAttribute('data-field', 'sources')
    expect(group).toHaveAttribute('aria-invalid', 'true')
    expect(group).toHaveAccessibleDescription('请至少填写一个平台来源')
  })

  it('Select 保留可访问名称与原生选择行为', async () => {
    const user = userEvent.setup()
    render(
      <Field label="分类">
        <Select defaultValue="music">
          <option value="music">音乐</option>
          <option value="event">事件</option>
        </Select>
      </Field>
    )

    const select = screen.getByRole('combobox', { name: '分类' })

    await user.selectOptions(select, 'event')
    expect(select).toHaveValue('event')
  })

  it('Switch 支持键盘切换', async () => {
    const user = userEvent.setup()
    render(<Switch label="公开" />)
    const control = screen.getByRole('switch', { name: '公开' })
    control.focus()
    await user.keyboard(' ')
    expect(control).toHaveAttribute('aria-checked', 'true')
  })

  it('Switch 传递新状态并保留选中样式', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    const { rerender } = render(
      <Switch label="公开" checked={false} onCheckedChange={onCheckedChange} />
    )
    const control = screen.getByRole('switch', { name: '公开' })

    await user.click(screen.getByText('公开'))
    expect(onCheckedChange).toHaveBeenLastCalledWith(true)

    rerender(<Switch label="公开" checked onCheckedChange={onCheckedChange} />)
    expect(control).toHaveAttribute('data-state', 'checked')
    expect(control).toHaveAttribute('aria-checked', 'true')
    expect(control).not.toHaveClass('bg-surface-alt')
    expect(control.className).toContain('data-[state=checked]:bg-')

    rerender(<Switch label="公开" checked disabled onCheckedChange={onCheckedChange} />)
    await user.click(screen.getByText('公开'))
    expect(onCheckedChange).toHaveBeenCalledTimes(1)
  })

  it('Checkbox 支持受控状态、标签点击和禁用态', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    const { rerender } = render(
      <Checkbox label="允许评论" checked={false} onCheckedChange={onCheckedChange} />
    )
    const control = screen.getByRole('checkbox', { name: '允许评论' })

    await user.click(screen.getByText('允许评论'))
    expect(onCheckedChange).toHaveBeenLastCalledWith(true)

    rerender(<Checkbox label="允许评论" checked onCheckedChange={onCheckedChange} />)
    expect(control).toHaveAttribute('data-state', 'checked')
    expect(control).toHaveAttribute('aria-checked', 'true')

    rerender(<Checkbox label="允许评论" checked disabled onCheckedChange={onCheckedChange} />)
    await user.click(screen.getByText('允许评论'))
    expect(onCheckedChange).toHaveBeenCalledTimes(1)
  })

  it('Dialog 限制焦点并在关闭后恢复触发点', async () => {
    const user = userEvent.setup()
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>打开编辑</Button>
        </DialogTrigger>
        <DialogContent title="编辑条目">
          <div className="p-4">
            <Input aria-label="标题" />
            <Button>保存</Button>
          </div>
        </DialogContent>
      </Dialog>
    )
    const trigger = screen.getByRole('button', { name: '打开编辑' })
    await user.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('DropdownMenu 与 Tabs 支持方向键导航', async () => {
    const user = userEvent.setup()
    render(
      <>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>操作</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>编辑</DropdownMenuItem>
            <DropdownMenuItem>删除</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">资料</TabsTrigger>
            <TabsTrigger value="b">修订</TabsTrigger>
          </TabsList>
          <TabsContent value="a">资料页</TabsContent>
          <TabsContent value="b">修订页</TabsContent>
        </Tabs>
      </>
    )
    await user.click(screen.getByRole('button', { name: '操作' }))
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: '编辑' })).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveFocus()
    await user.keyboard('{Escape}')

    const firstTab = screen.getByRole('tab', { name: '资料' })
    firstTab.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: '修订' })).toHaveAttribute('aria-selected', 'true')
  })

  it('Popover 与 Tooltip 可通过标准交互打开', async () => {
    const user = userEvent.setup()
    render(
      <TooltipProvider delayDuration={0}>
        <Popover>
          <PopoverTrigger asChild>
            <Button>说明</Button>
          </PopoverTrigger>
          <PopoverContent>浮层内容</PopoverContent>
        </Popover>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button>提示</Button>
          </TooltipTrigger>
          <TooltipContent>提示内容</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    )
    await user.click(screen.getByRole('button', { name: '说明' }))
    expect(screen.getByText('浮层内容')).toBeVisible()
    await user.hover(screen.getByRole('button', { name: '提示' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('提示内容')
  })

  it('Toast 到期后自动移除', () => {
    vi.useFakeTimers()
    const Trigger = () => {
      const { show } = useToast()
      return <Button onClick={() => show('保存成功', { duration: 1200 })}>显示通知</Button>
    }
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: '显示通知' }))
    expect(screen.getByText('保存成功')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1300))
    expect(screen.queryByRole('button', { name: '关闭通知' })).not.toBeInTheDocument()
  })

  it('Table 保留原生表格语义', () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>标题</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>山鬼</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    )
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '标题' })).toHaveAttribute('scope', 'col')
    expect(screen.getByRole('cell', { name: '山鬼' })).toBeInTheDocument()
  })

  it('SettingsSection 自动关联标题并允许设置项标签控制开关', async () => {
    const user = userEvent.setup()
    render(
      <SettingsSection title="外观">
        <SettingRow
          label="显示序号"
          labelFor="sequence-toggle"
          control={<Switch id="sequence-toggle" />}
        />
      </SettingsSection>
    )

    const section = screen.getByRole('region', { name: '外观' })
    const control = screen.getByRole('switch', { name: '显示序号' })
    expect(section).toBeInTheDocument()
    await user.click(screen.getByText('显示序号'))
    expect(control).toHaveAttribute('aria-checked', 'true')
  })

  it('SegmentedControl 支持键盘切换受控状态', async () => {
    const user = userEvent.setup()
    function LoadModeExample() {
      const [value, setValue] = useState('pagination')
      return (
        <>
          <SegmentedControl
            value={value}
            options={[
              { value: 'pagination', label: '分页模式' },
              { value: 'incremental', label: '分段加载' },
            ]}
            onValueChange={setValue}
            aria-label="加载方式"
          />
          <output aria-label="当前加载方式">{value}</output>
        </>
      )
    }
    render(<LoadModeExample />)
    expect(screen.getByRole('button', { name: '分页模式' })).toHaveAttribute('aria-pressed', 'true')
    screen.getByRole('button', { name: '分段加载' }).focus()
    await user.keyboard(' ')
    expect(screen.getByRole('button', { name: '分页模式' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(screen.getByRole('button', { name: '分段加载' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('当前加载方式')).toHaveTextContent('incremental')
  })

  it('SegmentedControl 支持单选项禁用和整体禁用，且不挂载主按钮浮起样式', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    const { rerender } = render(
      <SegmentedControl
        value="missing"
        options={[
          { value: 'missing', label: '补全缺失' },
          { value: 'failed', label: '重试失败', disabled: true },
          { value: 'all', label: '强制全部重建' },
        ]}
        onValueChange={onValueChange}
        aria-label="重建策略"
      />
    )

    const activeOption = screen.getByRole('button', { name: '补全缺失' })
    const disabledOption = screen.getByRole('button', { name: '重试失败' })
    expect(activeOption).toHaveAttribute('aria-pressed', 'true')
    expect(activeOption).not.toHaveClass('theme-button-primary')
    expect(activeOption).not.toHaveClass('ui-primary-action')
    expect(disabledOption).toBeDisabled()

    await user.click(disabledOption)
    expect(onValueChange).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '强制全部重建' }))
    expect(onValueChange).toHaveBeenCalledWith('all')

    onValueChange.mockClear()
    rerender(
      <SegmentedControl
        value="missing"
        disabled
        options={[
          { value: 'missing', label: '补全缺失' },
          { value: 'all', label: '强制全部重建' },
        ]}
        onValueChange={onValueChange}
        aria-label="重建策略"
      />
    )
    expect(screen.getByRole('button', { name: '强制全部重建' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '强制全部重建' }))
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('主操作样式仅挂载在 action 主按钮，plain 筛选/页码按钮与同组选项保持同级尺寸', () => {
    render(
      <>
        <Button variant="primary">提交</Button>
        <Button appearance="plain" variant="primary" size="sm">
          当前筛选
        </Button>
      </>
    )

    expect(screen.getByRole('button', { name: '提交' })).toHaveClass('ui-primary-action')
    expect(screen.getByRole('button', { name: '当前筛选' })).not.toHaveClass('ui-primary-action')
  })

  it('InteractiveCard 通过 asChild 透传语义元素并响应交互，TagList 按上限截断', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(
      <MemoryRouter>
        <InteractiveCard asChild className="p-3">
          <button type="button" onClick={onSelect}>
            <span>视频条目</span>
            <TagList tags={['古风', '现场', '原创', '隐藏']} />
          </button>
        </InteractiveCard>
        <InteractiveCard asChild layout="list">
          <Link to="/videos">列表条目</Link>
        </InteractiveCard>
        <TagList tags={[]} data-testid="empty-tags" />
        <TagList tags={['古风']} max={0} data-testid="zero-max-tags" />
      </MemoryRouter>
    )

    const button = screen.getByRole('button', { name: /视频条目/ })
    expect(button).toHaveAttribute('data-press-feedback', 'state')
    await user.click(button)
    expect(onSelect).toHaveBeenCalledTimes(1)

    expect(screen.getByText('古风')).toBeInTheDocument()
    expect(screen.getByText('现场')).toBeInTheDocument()
    expect(screen.getByText('原创')).toBeInTheDocument()
    expect(screen.queryByText('隐藏')).not.toBeInTheDocument()
    expect(screen.queryByTestId('empty-tags')).not.toBeInTheDocument()
    expect(screen.queryByTestId('zero-max-tags')).not.toBeInTheDocument()

    const link = screen.getByRole('link', { name: '列表条目' })
    expect(link).toHaveAttribute('href', '/videos')
    expect(link).toHaveAttribute('data-press-feedback', 'state')
  })
})

describe('FullscreenSurface', () => {
  it('脱离渲染容器铺满视口，Escape 回调请求关闭', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const { container } = render(
      <FullscreenSurface open onOpenChange={onOpenChange} label="全屏编辑">
        <Button>退出全屏</Button>
      </FullscreenSurface>
    )

    const surface = screen.getByRole('dialog', { name: '全屏编辑' })
    expect(container.contains(surface)).toBe(false)
    expect(document.body.contains(surface)).toBe(true)

    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('嵌在 Dialog 内时焦点留在浮层，Escape 只关浮层不关外层弹窗', async () => {
    const user = userEvent.setup()

    const NestedDemo = () => {
      const [formOpen, setFormOpen] = React.useState(true)
      const [fullscreen, setFullscreen] = React.useState(false)
      const [lyrics, setLyrics] = React.useState('第一行')
      return (
        <Dialog open={formOpen} onOpenChange={setFormOpen}>
          <DialogContent title="编辑歌曲" description="表单弹窗">
            <Button onClick={() => setFullscreen(true)}>全屏</Button>
            <output aria-label="歌词草稿">{lyrics}</output>
            <FullscreenSurface open={fullscreen} onOpenChange={setFullscreen} label="歌词编辑">
              <Input
                aria-label="歌词"
                value={lyrics}
                onChange={(event) => setLyrics(event.target.value)}
              />
            </FullscreenSurface>
          </DialogContent>
        </Dialog>
      )
    }

    render(<NestedDemo />)
    await user.click(screen.getByRole('button', { name: '全屏' }))

    const input = screen.getByRole('textbox', { name: '歌词' })
    await user.click(input)
    // 外层弹窗的 trapped FocusScope 会被整屏浮层暂停，焦点不会被抢回弹窗
    expect(document.activeElement).toBe(input)
    await user.type(input, '，第二行')

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '歌词编辑' })).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '编辑歌曲' })).toBeInTheDocument()
    expect(screen.getByLabelText('歌词草稿')).toHaveTextContent('第一行，第二行')
  })
})

describe('弹窗内的辅助浮层', () => {
  it('菜单动作更新结果并恢复焦点，Tooltip 和确认取消保留外层草稿', async () => {
    function Editor() {
      const [result, setResult] = React.useState('未选择')
      return (
        <Dialog defaultOpen>
          <DialogContent title="编辑草稿">
            <Input aria-label="草稿正文" defaultValue="仍未保存" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button>编辑菜单</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => setResult('已标记原创')}>
                  标记原创
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <output>{result}</output>
            <TooltipProvider delayDuration={0}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button>编辑提示</Button>
                </TooltipTrigger>
                <TooltipContent>草稿不会自动保存</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button>放弃草稿</Button>
              </AlertDialogTrigger>
              <AlertDialogContent title="确认放弃" description="取消后继续编辑">
                <AlertDialogCancel asChild>
                  <Button>继续编辑</Button>
                </AlertDialogCancel>
              </AlertDialogContent>
            </AlertDialog>
          </DialogContent>
        </Dialog>
      )
    }
    const user = userEvent.setup()
    render(<Editor />)
    const menu = screen.getByRole('button', { name: '编辑菜单' })
    await user.click(menu)
    await user.click(screen.getByRole('menuitem', { name: '标记原创' }))
    expect(screen.getByText('已标记原创')).toBeInTheDocument()
    await waitFor(() => expect(menu).toHaveFocus())
    await user.tab()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('草稿不会自动保存')
    await user.click(screen.getByRole('button', { name: '放弃草稿' }))
    const confirmation = screen.getByRole('alertdialog', { name: '确认放弃' })
    await user.click(within(confirmation).getByRole('button', { name: '继续编辑' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('草稿正文')).toHaveValue('仍未保存')
    expect(screen.getByRole('dialog', { name: '编辑草稿' })).toBeInTheDocument()
  })
})

it('跨手机断点保持同一任务表单、文件和草稿', async () => {
  const device = viewport(767)
  try {
    const user = userEvent.setup()
    let saved: FormData | undefined
    render(
      <FormModal
        open
        presentation="task"
        title="提交图集"
        onClose={() => {}}
        onSubmit={(event) => {
          event.preventDefault()
          saved = new FormData(event.currentTarget as HTMLFormElement)
        }}
        submitText="保存"
      >
        <Field label="图集标题">
          <Input name="title" />
        </Field>
        <Field label="图片文件">
          <Input type="file" name="image" />
        </Field>
      </FormModal>
    )
    const main = screen.getByRole('main', { name: '提交图集' })
    const title = within(main).getByRole('textbox', { name: '图集标题' })
    const file = new File(['image'], '山海.jpg', { type: 'image/jpeg' })
    await user.type(title, '山海')
    const picker = within(main).getByLabelText('图片文件') as HTMLInputElement
    await user.upload(picker, file)
    device.resize(768)
    expect(screen.queryByRole('main', { name: '提交图集' })).toBeNull()
    expect(title).toHaveValue('山海')
    expect(screen.getByLabelText('图片文件')).toBe(picker)
    expect(picker.files?.[0]).toBe(file)
    device.resize(360)
    await user.click(
      within(screen.getByRole('main', { name: '提交图集' })).getByRole('button', { name: '保存' })
    )
    expect(saved?.get('title')).toBe('山海')
    expect(picker.files?.[0]).toBe(file)
  } finally {
    device.restore()
  }
})

it('Input 对日期和时间类型默认限制为 4 位年份，且允许自定义 max 覆盖', () => {
  render(
    <>
      <Input type="date" aria-label="日期" />
      <Input type="datetime-local" aria-label="日期时间" />
      <Input type="month" aria-label="月份" />
      <Input type="week" aria-label="周次" />
      <Input type="date" max="2099-12-31" aria-label="自定义上限日期" />
      <Input type="text" aria-label="普通文本" />
    </>
  )
  expect(screen.getByLabelText('日期')).toHaveAttribute('max', '9999-12-31')
  expect(screen.getByLabelText('日期时间')).toHaveAttribute('max', '9999-12-31T23:59')
  expect(screen.getByLabelText('月份')).toHaveAttribute('max', '9999-12')
  expect(screen.getByLabelText('周次')).toHaveAttribute('max', '9999-W52')
  expect(screen.getByLabelText('自定义上限日期')).toHaveAttribute('max', '2099-12-31')
  expect(screen.getByLabelText('普通文本')).not.toHaveAttribute('max')
})
