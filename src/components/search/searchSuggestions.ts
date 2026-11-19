import type { SearchSuggestion } from '../../hooks/useSearch'

export const suggestionLabels = {
  keyword: '搜索',
  wiki: '百科',
  post: '帖子',
  music: '音乐',
  album: '专辑',
  video: '视频',
} satisfies Record<SearchSuggestion['type'], string>

export const suggestionClasses = {
  keyword: 'bg-surface-alt text-text-secondary',
  wiki: 'theme-tag',
  post: 'bg-surface-alt text-text-secondary',
  music: 'theme-status-error',
  album: 'theme-status-warning',
  video: 'theme-tag',
} satisfies Record<SearchSuggestion['type'], string>

const detailRoutes = { wiki: '/wiki', post: '/forum', music: '/music', album: '/album' }

export function getSuggestionUrl({ type, id }: SearchSuggestion) {
  if (!id || type === 'keyword') return null
  if (type === 'video') return `/videos?videoId=${encodeURIComponent(id)}`
  return `${detailRoutes[type]}/${id}`
}
