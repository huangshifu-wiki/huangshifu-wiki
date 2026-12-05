import React, { useEffect, useRef } from 'react'
import {
  Link,
  matchPath,
  useLocation,
  useNavigate,
  useNavigationType,
  type LinkProps,
} from 'react-router-dom'
import { ArrowLeft } from '@/src/components/icons'

interface SmartBackLinkProps extends Omit<LinkProps, 'to'> {
  /** 无法后退时（直接打开 / 从站外进入）的目标地址 */
  fallbackTo: string
  /** 无法后退或来源路径无法识别时的返回文案 */
  fallbackLabel: string
  /** 栏目返回跳过同一页面内的筛选和分页记录。 */
  skipSamePage?: boolean
  /** 返回图标，传 null 隐藏；默认 <ArrowLeft size={16} /> */
  icon?: React.ReactNode
}

const ORIGIN_BACK_LABELS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/search(?:\/|$)/, '返回搜索'],
  [/^\/users\/[^/]+\/favorites(?:\/|$)/, '返回收藏'],
  [/^\/$/, '返回首页'],
  [/^\/music\/?$/, '返回音乐馆'],
  [/^\/music\//, '返回歌曲'],
  [/^\/album\//, '返回专辑'],
  [/^\/events(?:\/|$)/, '返回活动'],
  [/^\/videos(?:\/|$)/, '返回视频'],
  [/^\/gallery\/?$/, '返回图集列表'],
  [/^\/forum\/?$/, '返回论坛列表'],
  [/^\/users\//, '返回个人主页'],
  [/^\/more\/?$/, '返回更多'],
  [/^\/settings\/?$/, '返回设置'],
  [/^\/wiki\/[^/]+$/, '返回页面'],
  [/^\/wiki$/, '返回百科列表'],
]

/** 根据来源路径推导返回文案；无法识别时返回 null（由调用点兜底文案接管） */
export function matchBackLabel(pathname: string): string | null {
  for (const [pattern, label] of ORIGIN_BACK_LABELS) {
    if (pattern.test(pathname)) return label
  }
  return null
}

interface OriginEntry {
  key: string
  pathname: string
}

// 模块级历史栈：只在 commit 阶段（BackLinkTracker 的 effect）写入，渲染阶段只读。
// originCursor 指向“当前 entry”；渲染发生在 commit 之前时，cursor 还停在来源 entry。
let originStack: OriginEntry[] = []
let originCursor = -1

/** 测试用：清空模块级历史栈，避免用例间污染 */
export function resetBackLinkOriginForTests(): void {
  originStack = []
  originCursor = -1
}

/**
 * 记录站内导航历史，供 SmartBackLink 推导来源页面。
 * 必须挂载在 Router 内部（全站仅 App.tsx 一处）。
 */
export function BackLinkTracker(): null {
  const location = useLocation()
  const navigationType = useNavigationType()

  useEffect(() => {
    if (originStack.length === 0) {
      originStack = [{ key: location.key, pathname: location.pathname }]
      originCursor = 0
      return
    }
    if (navigationType === 'POP') {
      const index = originStack.findIndex((entry) => entry.key === location.key)
      if (index !== -1) {
        originCursor = index
      }
      // index === -1（防御，如从站外返回）：保持 cursor 不变
    } else {
      // REPLACE / PUSH 都先截断被前进覆盖的条目，再更新当前 entry
      originStack = originStack.slice(0, originCursor + 1)
      if (navigationType === 'REPLACE') {
        originStack[originCursor] = { key: location.key, pathname: location.pathname }
      } else {
        originStack.push({ key: location.key, pathname: location.pathname })
        originCursor = originStack.length - 1
      }
    }
  }, [location.key, location.pathname, navigationType])

  return null
}

function useBackTarget(skipSamePage: boolean) {
  const { key, pathname } = useLocation()
  const navigationType = useNavigationType()
  const cacheRef = useRef<{
    key: string
    skipSamePage: boolean
    target: { pathname: string; delta: number } | null
  } | null>(null)

  if (cacheRef.current?.key !== key || cacheRef.current.skipSamePage !== skipSamePage) {
    let target = null
    if (key !== 'default') {
      const index = originStack.findIndex((entry) => entry.key === key)
      // Tracker 提交前，REPLACE 沿用旧位置，PUSH 则在游标之后。
      const current = index >= 0 ? index : originCursor + (navigationType === 'REPLACE' ? 0 : 1)
      let previous = current - 1
      while (skipSamePage && previous >= 0 && matchPath(pathname, originStack[previous].pathname)) {
        previous--
      }
      if (previous >= 0) {
        target = { pathname: originStack[previous].pathname, delta: previous - current }
      }
    }
    cacheRef.current = { key, skipSamePage, target }
  }

  return cacheRef.current.target
}

/**
 * 智能返回链接：站内导航进入时行为等同浏览器后退（保留来源页筛选/分页状态），
 * 直接打开或从站外进入时回退到 fallbackTo（replace，避免详情页留在历史栈）。
 * 文案优先按来源路径推导（如"返回搜索"），来源无法识别时用 fallbackLabel。
 */
export function SmartBackLink({
  fallbackTo,
  fallbackLabel,
  skipSamePage = false,
  icon = <ArrowLeft size={16} />,
  onClick,
  ...rest
}: SmartBackLinkProps) {
  const navigate = useNavigate()
  const target = useBackTarget(skipSamePage)

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented) return
    // 修饰键 / 非左键点击保留 Link 默认行为（新标签页打开 fallbackTo）
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return
    }
    if (target) {
      event.preventDefault()
      navigate(target.delta)
    }
  }

  const label = (target && matchBackLabel(target.pathname)) ?? fallbackLabel

  return (
    <Link to={fallbackTo} replace onClick={handleClick} {...rest}>
      {icon}
      {label}
    </Link>
  )
}

export function MoreBackLink() {
  return (
    <SmartBackLink
      fallbackTo="/more"
      fallbackLabel="返回更多"
      skipSamePage
      className="mobile-page-back-link"
    />
  )
}
