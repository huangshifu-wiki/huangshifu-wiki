export const VIEW_MODES = ['large', 'medium', 'small', 'list'] as const
export const THEME_MODES = ['default', 'dark', 'system'] as const
export const LIST_LOAD_MODES = ['pagination', 'incremental'] as const
export const VIEW_MODE_SCOPES = ['music', 'events', 'wiki', 'forum', 'gallery', 'videos'] as const

export type ViewMode = (typeof VIEW_MODES)[number]
export type ThemeMode = (typeof THEME_MODES)[number]
export type ListLoadMode = (typeof LIST_LOAD_MODES)[number]
export type ViewModeScope = (typeof VIEW_MODE_SCOPES)[number]
export type ViewModePreferences = Record<ViewModeScope, ViewMode>

export const DEFAULT_VIEW_MODES: ViewModePreferences = {
  music: 'list',
  events: 'list',
  wiki: 'list',
  forum: 'list',
  gallery: 'medium',
  videos: 'large',
}

export interface UserPreferences {
  /** Legacy/global view mode used by search and old preference payloads. */
  viewMode: ViewMode
  viewModes: ViewModePreferences
  theme: ThemeMode
  /** 控制 Logo 以外的特殊字体。 */
  useSpecialFonts: boolean
  listLoadMode: ListLoadMode
  showCharacterCount: boolean
  showMobileSongSequence: boolean
  publicFavorites: boolean
  publicHistory: boolean
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  viewMode: 'medium',
  viewModes: DEFAULT_VIEW_MODES,
  theme: 'system',
  useSpecialFonts: true,
  listLoadMode: 'pagination',
  showCharacterCount: false,
  showMobileSongSequence: false,
  publicFavorites: false,
  publicHistory: false,
}
