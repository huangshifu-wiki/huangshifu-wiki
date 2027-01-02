import type {
  AdminDataItem,
  AlbumItem,
  AnnouncementItem,
  EventItem,
  GalleryItem,
  LyricSearchItem,
  PostItem,
  SongItem,
  TicketListingEventOption,
  TicketListingItem,
  TicketListingSummary,
  WikiItem,
  VideoItem,
} from './entities'
import type { Platform } from './common'

export interface MusicCover {
  id: string
  url: string
  thumbnailUrl?: string | null
  isDefault: boolean
  sortOrder: number
}

export interface PersonalApiKey {
  id: string
  name: string
  prefix: string
  createdAt: string
  expiresAt: string | null
  revokedAt: string | null
  lastUsedAt: string | null
}

export interface PersonalApiKeyListResponse {
  keys: PersonalApiKey[]
}

export interface CreatePersonalApiKeyRequest {
  name: string
  expiry?: '30d' | '90d' | '365d' | 'never'
}

export interface CreatePersonalApiKeyResponse {
  key: PersonalApiKey
  token: string
}
export interface ApiResponse<T> {
  data: T
}

export interface ApiSuccessResponse<T> extends ApiResponse<T> {
  success: boolean
}

export interface PaginationMeta {
  total: number
  page: number
  limit: number
  totalPages: number
  hasMore: boolean
}

export interface PaginatedResponse<T> extends PaginationMeta {
  items: T[]
}

export interface SearchResultPage<T> extends PaginationMeta {
  items: T[]
}

export interface SearchMeta {
  mode: string
  query: string
  degraded: boolean
  degradationReason?: string
  keywordResultCount: number
  vectorResultCount: number
  textVectorResultCount: number
}

export type SemanticSearchResult = {
  sourceType: 'gallery' | 'wiki' | 'post'
  sourceId: string
  imageUrl: string
  similarity: number
  data: unknown
}

export interface SearchResultsResponse {
  wiki: SearchResultPage<WikiItem>
  posts: SearchResultPage<PostItem>
  galleries: SearchResultPage<GalleryItem>
  music: SearchResultPage<SongItem>
  albums: SearchResultPage<AlbumItem>
  lyrics: SearchResultPage<LyricSearchItem>
  videos: SearchResultPage<VideoItem>
  searchMeta?: SearchMeta
}

export interface SemanticSearchPageResponse {
  mode: 'semantic_text' | 'semantic_image'
  query?: string
  results: SearchResultPage<SemanticSearchResult>
  totalMatches: number
}
export type SemanticSearchCategory = 'semantic' | 'wiki' | 'post' | 'gallery'

export type SemanticSearchCategoryPages = Record<
  SemanticSearchCategory,
  SearchResultPage<SemanticSearchResult>
>

export interface ImageSearchSessionResponse extends SemanticSearchPageResponse {
  mode: 'semantic_image'
  sessionId: string
  categoryPages: SemanticSearchCategoryPages
}
export interface ImageSearchSessionPageResponse extends SemanticSearchPageResponse {
  mode: 'semantic_image'
  sessionId: string
}

export interface HomeFeedResponse {
  announcements: Array<{
    id: string
    content: string
    link?: string
    createdAt: string
  }>
  hotPosts: Array<{
    id: string
    title: string
    section: string
    commentsCount: number
    likesCount: number
    createdAt: string
    updatedAt: string
  }>
  recentPosts: Array<{
    id: string
    title: string
    section: string
    commentsCount: number
    likesCount: number
    updatedAt: string
  }>
}

export interface NotificationsResponse extends PaginationMeta {
  notifications: Array<{
    id: string
    type: 'reply' | 'like' | 'review_result' | 'mention'
    payload: Record<string, unknown>
    isRead: boolean
    createdAt: string
  }>
  unreadCount: number
}

export interface AnnouncementsResponse extends PaginationMeta {
  announcements: AnnouncementItem[]
}

export interface UploadSessionResponse {
  session: {
    id: string
    status: 'open' | 'finalized' | 'expired'
    maxFiles: number
    uploadedFiles: number
    expiresAt: string
  }
}

export interface UploadFileResponse {
  session: {
    id: string
    status: 'open' | 'finalized' | 'expired'
    uploadedFiles: number
    maxFiles: number
    expiresAt?: string
  }
  asset: {
    id: string
    imageMapId: string
    publicUrl: string | null
    storageKey: string | null
    fileName: string
    mimeType: string
    sizeBytes: number
    md5: string
    status: 'uploaded' | 'ready' | 'deleted'
    reused: boolean
  }
  tripleStorage?: {
    localUrl: string
    s3Url?: string
    externalUrl?: string
  }
  storageErrors?: string[]
}

export interface GalleryCreateResponse {
  gallery: GalleryItem
}

export interface GalleryDetailResponse extends GalleryCreateResponse {}

export interface EventListResponse extends PaginationMeta {
  events: EventItem[]
}

export interface EventDetailResponse {
  event: EventItem
}

export interface EventCreateResponse extends EventDetailResponse {}
export interface TicketListingListResponse extends PaginationMeta {
  listings: TicketListingSummary[]
}

export interface TicketListingDetailResponse {
  listing: TicketListingItem
}

export interface TicketListingCreateResponse extends TicketListingDetailResponse {}

export interface TicketListingMineResponse extends TicketListingListResponse {}

export interface TicketListingEventsResponse {
  events: TicketListingEventOption[]
}

export interface AdminEventDetailResponse {
  item: EventItem
}

export interface VideoListResponse extends PaginationMeta {
  videos: VideoItem[]
}

export interface VideoDetailResponse {
  video: VideoItem
}

export interface ImageStats {
  total: number
  stats: {
    local: number
    external: number
    s3: number
  }
}

export interface ImagePreference {
  strategy: 'local' | 's3' | 'external'
  fallback: boolean
}

export interface ImageSyncTask {
  id: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'
  strategy: 's3' | 'external'
  total: number
  processed: number
  succeeded: number
  failed: number
  errors: string[]
  progress: number
  completedAt?: string
}

export type MediaHealthScanMode = 'strict' | 'business'

export type MediaHealthRecordType = 'mediaAsset' | 'imageMap'

export type MediaHealthBlockReason =
  | 'referenced'
  | 'shared_image_map'
  | 'processing'
  | 'not_found'
  | 'already_deleted'
  | 'active_upload_session'

export interface MediaHealthReference {
  source: string
  id?: string
  field: string
  value: string
  sourceLabel?: string
  entityTitle?: string | null
  displayLabel?: string
  linkPath?: string | null
}

export interface EnrichedMediaReference extends MediaHealthReference {
  sourceLabel: string
  entityTitle: string | null
  displayLabel: string
  linkPath: string | null
}

export interface ImageMapReferenceDetail {
  imageMapId: string
  md5: string
  localUrl: string
  s3Url: string | null
  externalUrl: string | null
  thumbnailUrl: string | null
  mediaAssets: Array<{
    id: string
    fileName: string
    storageKey: string | null
    publicUrl: string | null
    status: string
    createdAt: string
  }>
  references: EnrichedMediaReference[]
}

export interface ImageMapListItem {
  id: string
  md5: string
  localUrl: string
  externalUrl?: string | null
  s3Url?: string | null
  s3Key?: string | null
  thumbnailUrl?: string | null
  storageType?: 'local' | 's3' | 'external'
  blurhash?: string | null
  thumbhash?: string | null
  variantStatus?: string
  cloudSyncStatus?: string
  localFileMissing?: boolean
  thumbnailFileMissing?: boolean
  createdAt: string
}

export interface ImageMapStats {
  total: number
  stats: { local: number; external: number; s3: number }
  missingBlurhash?: number
  missingThumbnail?: number
  pendingS3Migration?: number
}

export interface MediaHealthMissingLocalFile {
  recordType: MediaHealthRecordType
  id: string
  storageKey: string
  publicUrl: string
  expectedPath: string
  label: string
  references: MediaHealthReference[]
  canCleanup: boolean
  blockedReasons: MediaHealthBlockReason[]
}

export interface MediaHealthUnusedRecord {
  recordType: MediaHealthRecordType
  id: string
  storageKey?: string
  publicUrl?: string
  localUrl?: string
  label: string
  canCleanup: boolean
  blockedReasons: MediaHealthBlockReason[]
}

export interface MediaHealthScanResult {
  generatedAt: string
  mode: MediaHealthScanMode
  summary: {
    missingLocalFiles: number
    unusedMediaAssets: number
    unusedImageMaps: number
    cleanupCandidates: number
    blockedRecords: number
  }
  missingLocalFiles: MediaHealthMissingLocalFile[]
  unusedMediaRecords: MediaHealthUnusedRecord[]
}

export interface MediaHealthScanResponse extends ApiResponse<MediaHealthScanResult> {
  success: boolean
}

export interface MediaHealthCleanupTarget {
  recordType: MediaHealthRecordType
  id: string
}

export interface MediaHealthCleanupResponse {
  total: number
  cleaned: number
  skipped: number
  results: Array<{
    recordType: MediaHealthRecordType
    id: string
    success: boolean
    skipped: boolean
    blockedReasons: MediaHealthBlockReason[]
    message: string
  }>
}

export interface MediaHealthCleanupApiResponse extends ApiResponse<MediaHealthCleanupResponse> {
  success: boolean
}

export interface EmailVerificationPublicConfig {
  enabled: boolean
}

export interface EmailVerificationAdminConfig extends EmailVerificationPublicConfig {
  publicBaseUrl: string
  tokenTtlMinutes: number
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  smtpFrom: string
  smtpPassSet: boolean
  verificationSubject: string
  verificationTextBody: string
  verificationHtmlBody: string
  resetSubject: string
  resetTextBody: string
  resetHtmlBody: string
}

export interface RegistrationConfig {
  enabled: boolean
}

export interface SearchHotKeywordsConfig {
  enabled: boolean
}

// 管理面板可调的运行时行为配置（GET/PATCH /api/admin/runtime-config）
export interface RuntimeAdminConfig {
  semanticSearchEnabled: boolean
  galleryAdminOnly: boolean
  allowSuperAdminManageSuperAdmins: boolean
  turnstileEnabled: boolean
  blurhashEnabled: boolean
  blurhashAutoGenerate: boolean
  blurhashComponentsX: number
  blurhashComponentsY: number
  uploadSessionTtlMinutes: number
  backupRetainCount: number
  playUrlCacheTtlSeconds: number
  cacheMaxKeys: number
  qdrantTimeoutMs: number
  imageEmbeddingBatchSize: number
  editLockCleanupIntervalMs: number
  mediaCleanupIntervalMs: number
  variantMaxConcurrent: number
  variantTaskTimeoutMs: number
  variantQueueMaxWaitMs: number
  variantSharpMemoryLimitMb: number
  variantMaxRetries: number
  cloudSyncMaxConcurrent: number
  cloudSyncMaxRetries: number
  logLevel: string
  s3Enabled: boolean
  s3PublicBucketName: string
  s3PublicBucketRegion: string
  s3PublicBucketPrefix: string
  s3EndpointUrl: string
  s3ForcePathStyle: boolean
  s3PublicDomain: string
  s3DefaultAcl: string
  s3EnableMd5Verification: boolean
  qdrantUrl: string
  qdrantCollection: string
  qdrantTextCollection: string
  lskyBaseUrl: string
  lskyStrategyId: string
  lskyTimeout: number
}

// 服务凭证掩码状态（GET/PATCH /api/admin/secrets-config，绝不包含明文）
export type SecretsFieldStatus = { configured: boolean; last4: string }

export interface SecretsAdminConfig {
  disabled: boolean
  secrets: Record<string, SecretsFieldStatus>
}

// Cloudflare Turnstile 公开配置（GET /api/config/turnstile）
export interface TurnstilePublicConfig {
  enabled: boolean
  siteKey: string
}

export type {
  RateLimitAdminConfig,
  RateLimitBucketConfig,
  RateLimitBucketId,
} from '../lib/rateLimitConfig'

// ============================================================================
// 错误类型定义
// ============================================================================

export type ErrorType = 'NetworkError' | 'AuthError' | 'BusinessError' | 'ServerError'

export interface ApiErrorObject {
  error: string
  code?: string
  details?: Record<string, unknown>
}

// ============================================================================
// 通用响应类型
// ============================================================================

export interface PaginationParams {
  page?: number
  limit?: number
  sort?: string
  order?: 'asc' | 'desc'
}

export interface SuccessResponse {
  success: boolean
  message?: string
}

// ============================================================================
// 认证相关类型
// ============================================================================

export interface AuthMeResponse {
  user: {
    uid: string
    publicId: string
    nickname: string
    avatarUrl?: string
    role: 'user' | 'admin' | 'super_admin'
    status: 'active' | 'banned' | 'pending'
    preferences?: Record<string, unknown>
  } | null
}

export interface AuthRegisterRequest {
  email: string
  password: string
  nickname: string
}

export interface AuthLoginRequest {
  email: string
  password: string
}

export interface PasswordResetRequest {
  email: string
}

export interface PasswordResetConfirmRequest {
  token: string
  newPassword: string
}

// ============================================================================
// 用户相关类型
// ============================================================================

export interface UserUpdateRequest {
  displayName?: string
  signature?: string
  bio?: string
  photoURL?: string | null
  photoAssetId?: string | null
  preferences?: Record<string, unknown>
}

export interface UserResponse {
  user: {
    uid: string
    publicId: string
    nickname: string
    avatarUrl?: string
    role: string
    status: string
    emailVerified?: boolean
    emailVerifiedAt?: string | null
    createdAt: string
    updatedAt: string
  }
}

// ============================================================================
// Wiki 相关类型
// ============================================================================

export interface WikiWritePayload {
  title: string
  category?: string
  content: string
  tags?: string[]
  relations?: unknown[]
  eventDate?: string | null
  locationCode?: string | null
  locationDetail?: string | null
  status?: 'draft' | 'pending' | 'published'
}

export interface WikiRevisionWritePayload {
  title: string
  category: string
  content: string
  tags?: string[]
  relations?: unknown[]
  eventDate?: string | null
  isAutoSave?: boolean
}

export interface WikiDetailResponse {
  wiki: {
    id: string
    slug: string
    title: string
    category: string
    content: string
    summary?: string
    tags?: string[]
    likes: number
    dislikes: number
    views: number
    isPinned: boolean
    status: 'draft' | 'pending' | 'approved' | 'rejected'
    createdAt: string
    updatedAt: string
    author?: UserResponse['user']
  }
}

export interface WikiListResponse extends PaginatedResponse<WikiDetailResponse['wiki']> {}

// ============================================================================
// 帖子相关类型
// ============================================================================

export interface PostWritePayload {
  title: string
  section: string
  content: string
  tags?: string[]
  status?: 'draft' | 'pending' | 'published'
  musicDocId?: string | null
  albumDocId?: string | null
  locationCode?: string | null
  locationDetail?: string | null
}

export interface PostDetailResponse {
  post: {
    id: string
    slug: string
    title: string
    content: string
    sectionId: string
    authorId: string
    likes: number
    dislikes: number
    commentsCount: number
    views: number
    isPinned: boolean
    status: string
    createdAt: string
    updatedAt: string
    author?: UserResponse['user']
    section?: {
      id: string
      name: string
    }
  }
}

export interface PostListResponse extends PaginatedResponse<PostDetailResponse['post']> {}

export interface MusicListResponse extends PaginationMeta {
  songs: SongItem[]
}

export interface AlbumListResponse extends PaginationMeta {
  albums: AlbumItem[]
}

export interface AdminDataListResponse extends PaginationMeta {
  data: AdminDataItem[]
}

export interface AdminMusicListResponse extends AdminDataListResponse {}

export interface AdminAlbumListResponse extends AdminDataListResponse {}

export interface MusicDetailResponse {
  song: {
    docId: string
    slug: string
    title: string
    artists: string[]
    lyricists?: string[]
    composers?: string[]
    arrangers?: string[]
    vocals?: string[]
    album?: string
    description?: string | null
    tags?: string[]
    coverUrl?: string
    coverThumbnail?: string
    playUrl?: string
    playable?: boolean
    releaseDate?: string | null
    durationMs?: number | null
    createdAt: string
  }
}

export interface DuplicateSongSourceWarning {
  platform: Platform
  sourceId: string
  song: { docId: string; title: string; artists: string[] }
}

export interface DuplicateAlbumSourceWarning {
  platform: Platform
  sourceId: string
  album: { docId: string; title: string }
}

export type MusicPlayUrlMode = 'manual' | 'cache' | 'resolved' | 'outer' | 'none' | 'disabled'

export interface MusicPlayUrlResponse {
  playUrl: string
  mode?: MusicPlayUrlMode
  playable?: boolean
  platform?: string | null
  sourceId?: string | null
  cached?: boolean
  cacheExpiresAt?: string | null
}

// ============================================================================
// 画廊相关类型
// ============================================================================

export interface GalleryListResponse extends PaginationMeta {
  galleries: GalleryItem[]
}

export interface GalleryUploadResponse {
  urls: string[]
}

// ============================================================================
// 管理相关类型
// ============================================================================

export interface AdminBackup {
  filename: string
  size: number
  sizeFormatted?: string
  createdAt: string
  note: string
}

export interface AdminBackupsResponse {
  backups: AdminBackup[]
}

export interface AdminBackupCreateResponse {
  backup: AdminBackup
  removedFilenames?: string[]
}

export interface AdminBackupNoteResponse {
  success: boolean
  note: string
}

export interface RestoreMediaReport {
  filename: string
  generatedAt: string
  referencedKeys: number
  scannedFiles: number
  missingFiles: number
  orphanFiles: number
  orphanSizeBytes: number
  missingFilePreview?: Array<{
    storageKey: string
    publicUrl: string
    expectedPath: string
    references: Array<{
      source: string
      id?: string
      field: string
      value: string
    }>
  }>
  orphanFilePreview?: Array<{
    storageKey: string
    sizeBytes: number
    mtime: string
  }>
  previewLimit?: number
}

export interface AdminBackupRestoreResponse {
  success: boolean
  mediaReport?: RestoreMediaReport
  mediaReportError?: string
}

export type AdminReviewQueueType = 'wiki' | 'posts' | 'galleries' | 'tickets'

export type AdminReviewItemType = 'wiki' | 'post' | 'gallery' | 'ticket'

export type AdminReviewQueueItem = {
  id: string
  slug?: string
  title?: string
  category?: string
  section?: string
  sectionName?: string
  content?: string
  description?: string
  type?: 'offer' | 'request'
  eventId?: string | null
  customEventName?: string | null
  eventName?: string
  eventSlug?: string | null
  eventLocation?: string | null
  quantity?: number
  ticketTier?: string
  seat?: string
  contact?: string
  copyright?: string | null
  tags?: string[]
  location?: string | null
  locationCode?: string | null
  locationName?: string | null
  locationDetail?: string | null
  status?: 'draft' | 'pending' | 'published' | 'rejected'
  reviewNote?: string | null
  reviewedBy?: string | null
  reviewedAt?: string | null
  viewCount?: number
  favoritesCount?: number
  likesCount?: number
  dislikesCount?: number
  commentsCount?: number
  isPinned?: boolean
  published?: boolean
  publishedAt?: string | null
  authorUid?: string
  authorName?: string | null
  lastEditorUid?: string
  lastEditorName?: string | null
  createdAt?: string
  updatedAt?: string
  sensitiveWords?: string[]
  images?: {
    id: string
    url: string
    originalUrl?: string | null
    thumbnailUrl?: string | null
    name: string
  }[]
}

export type AdminReviewQueueMergedItem = AdminReviewQueueItem & {
  reviewType: AdminReviewItemType
  reviewId: string
}

export interface AdminReviewQueueResponse extends PaginationMeta {
  type: AdminReviewQueueType | 'all'
  status: 'draft' | 'pending' | 'published' | 'rejected'
  items: AdminReviewQueueItem[]
}

export interface AdminReviewQueueCountResponse {
  status: 'draft' | 'pending' | 'published' | 'rejected'
  counts: {
    wiki: number
    posts: number
    galleries: number
    tickets: number
  }
  total: number
}

// ============================================================================
// 管理后台仪表盘
// ============================================================================

export interface AdminDashboardStats {
  wiki: number
  posts: number
  galleries: number
  users: number
  music: number
}

export interface AdminDashboardReviewQueue {
  status: 'pending'
  counts: {
    wiki: number
    posts: number
    galleries: number
    tickets: number
  }
  total: number
}

export interface AdminDashboardDiskStatus {
  totalSpaceGB: number
  freeSpaceGB: number
  usedSpaceGB: number
  usagePercent: number
  status: 'healthy' | 'warning' | 'critical'
  lastChecked: string
}

export interface AdminDashboardVariantStats {
  queueLength: number
  processingCount: number
  completedToday: number
  failedToday: number
  averageProcessingTime: number
  timeoutCount: number
}

export type VariantRebuildTargetType = 'imageMap' | 'songCover' | 'albumCover' | 'all'
export type VariantRebuildScope = 'missing' | 'failed' | 'all'

export interface VariantTypeStats {
  total: number
  completed: number
  failed: number
  pending: number
  missingFile: number
}

export interface VariantStats extends AdminDashboardVariantStats {
  byType: {
    imageMap: VariantTypeStats
    songCover: VariantTypeStats
    albumCover: VariantTypeStats
  }
  orphanVariantDirectories?: number
  orphanVariantFiles?: number
  orphanMusicCoverThumbnails?: number
}

export interface CloudSyncAdminStats {
  queueLength: number
  processingCount: number
  completedToday: number
  failedToday: number
  averageProcessingTime: number
  lskyProAvailable: boolean
  s3Enabled: boolean
  pendingS3Migration: number
}

export interface VariantRebuildBreakdown {
  dbMissing: number
  missingFile: number
  failed: number
  forceOverwrite: number
}

export interface VariantRebuildSummary {
  totalScanned: number
  queuedForRebuild: number
  skipped: number
  errors: number
  breakdown?: VariantRebuildBreakdown
}

export interface VariantRebuildResponse {
  success: boolean
  error?: string
  jobId?: string
  status?: 'queued' | 'processing' | 'completed' | 'failed'
  message?: string
  summary?: VariantRebuildSummary
  estimatedTimeSeconds?: number
  timestamp?: string
}

export interface AdminDashboardCloudSyncStats {
  queueLength: number
  processingCount: number
  completedToday: number
  failedToday: number
  averageProcessingTime: number
  available: boolean
}

export type AdminDashboardSubsystem<T> = { data: T } | { error: string }

export interface AdminDashboardTrends {
  days: number
  granularity: 'day'
  rangeStart: string
  rangeEnd: string
  dates: string[]
  series: {
    posts: number[]
    galleries: number[]
    wiki: number[]
    users: number[]
  }
  totals: {
    posts: number
    galleries: number
    wiki: number
    users: number
  }
}

export interface AdminDashboardOverview {
  stats: AdminDashboardStats
  reviewQueue: AdminDashboardReviewQueue
  system: {
    disk: AdminDashboardSubsystem<AdminDashboardDiskStatus>
    variants: AdminDashboardSubsystem<AdminDashboardVariantStats>
    cloudSync: AdminDashboardSubsystem<AdminDashboardCloudSyncStats>
  }
  trends: AdminDashboardTrends
}

export interface AdminDashboardResponse {
  success: boolean
  data: AdminDashboardOverview
  timestamp: string
}

// ============================================================================
// 文本语义搜索类型
// ============================================================================

export type TextSearchResult =
  | {
      sourceType: 'wiki'
      sourceId: string
      score: number
      chunkPreview: string
      entity: { slug: string; title?: string; [key: string]: unknown }
    }
  | {
      sourceType: 'post'
      sourceId: string
      score: number
      chunkPreview: string
      entity: { id: string; slug?: string; title?: string; [key: string]: unknown }
    }
  | {
      sourceType: 'music'
      sourceId: string
      score: number
      chunkPreview: string
      entity: {
        id: string
        slug?: string
        title?: string
        artists?: string[]
        [key: string]: unknown
      }
    }
  | {
      sourceType: 'album'
      sourceId: string
      score: number
      chunkPreview: string
      entity: { id: string; slug?: string; title?: string; artist?: string; [key: string]: unknown }
    }

export interface TextSearchResponse {
  results: TextSearchResult[]
  total: number
  query: string
  minScore: number
}

export type MediaMaintenanceMode = 'dry-run' | 'apply'
export type MediaMaintenanceType = 'all' | 'gallery' | 'song' | 'album'
export type MediaMaintenanceOperation =
  'reconcile' | 'bind-legacy' | 'localize' | 'orphans/preview' | 'orphans/delete'
export type MediaMaintenanceResultMode = MediaMaintenanceMode | 'strict' | 'business'
export type MediaOrphanScope = 'all' | 'originals' | 'variants'
export type MediaOrphanKind = 'original' | 'variant' | 'music-cover-thumbnail'

export interface MediaMaintenanceDetail {
  id: string
  status: 'processed' | 'skipped' | 'failed'
  reason?: string
  type?: MediaMaintenanceType
}

export interface MediaMaintenanceBatchResult {
  operation: MediaMaintenanceOperation
  mode: MediaMaintenanceResultMode
  type: MediaMaintenanceType
  scanned: number
  processed: number
  skipped: number
  failed: number
  nextCursor: string | null
  hasMore: boolean
  details: MediaMaintenanceDetail[]
  queued?: number
  alreadyQueued?: number
  skippedMissingSource?: number
  conflicts?: number
}

export interface MediaMaintenanceOrphanEntry {
  storageKey: string
  kind: MediaOrphanKind
  previewUrl: string
  sizeBytes: number
  mtimeMs: number
  sha256: string
}

export interface MediaMaintenanceOrphanPreview extends MediaMaintenanceBatchResult {
  previewToken: string
  storageKeys: string[]
  entries: MediaMaintenanceOrphanEntry[]
  totalBytes: number
  scope: MediaOrphanScope
}

export interface MediaMaintenanceOrphanDelete extends MediaMaintenanceBatchResult {
  deletedBytes: number
  deletedKeys: string[]
}

export type MissingOriginalRepairStrategy = 'md5_relink' | 'remote_restore' | 'unrecoverable'

export interface MissingOriginalDiagnosisItem {
  recordType: 'imageMap' | 'mediaAsset'
  id: string
  md5: string | null
  expectedLocalUrl: string
  expectedStorageKey: string | null
  repairStrategy: MissingOriginalRepairStrategy
  matchedLocalCandidate?: {
    storageKey: string
    publicUrl: string
    sizeBytes: number
    fromReference: boolean
  }
  remoteFallback?: {
    source: 's3' | 'external'
    url: string
  }
  residualThumbnail?: {
    url: string
    sizeBytes: number
  }
  references: EnrichedMediaReference[]
  canSoftCleanup: boolean
}

export interface MissingOriginalDiagnosisSummary {
  total: number
  repairableByMd5: number
  recoverableFromRemote: number
  unrecoverable: number
  withResidualThumbnail: number
}

export interface MediaRelationCounts {
  unboundMediaAssets: number
  legacyUrlOnlyRecords: number
  remoteCandidates: number
  remoteByType: {
    gallery: number
    song: number
    album: number
    other: number
  }
}

export interface MissingOriginalDiagnosisResult {
  generatedAt: string
  summary: MissingOriginalDiagnosisSummary
  items: MissingOriginalDiagnosisItem[]
  relationCounts?: MediaRelationCounts
}

export interface MissingOriginalRepairDetail {
  id: string
  status: 'processed' | 'skipped' | 'failed'
  strategy: 'md5-relink' | 'remote-restore' | 'none'
  reason: string
  repairedUrl?: string
}

export interface MissingOriginalRepairResult {
  mode: 'dry-run' | 'apply'
  strategy: 'auto' | 'md5-relink' | 'remote-restore'
  scanned: number
  processed: number
  skipped: number
  failed: number
  details: MissingOriginalRepairDetail[]
}

export interface MediaLifecycleOverview {
  expiredUploadSessions: Array<{
    id: string
    ownerUid: string
    status: string
    uploadedFiles: number
    expiresAt: string
  }>
  retiredMedia: Array<{
    id: string
    localUrl: string
    s3Url: string | null
    externalUrl: string | null
    retiredAt: string
    readyForGc: boolean
  }>
  externalObjectsPendingManualCleanup: Array<{
    id: string
    url: string
    retiredAt: string
  }>
  s3ObjectsPendingManualCleanup: Array<{ id: string; object: string }>
  summary: {
    expiredUploadSessions: number
    retiredMediaTotal: number
    retiredMediaReady: number
    retiredMediaInGrace: number
    externalObjectsPendingManualCleanup: number
    s3ObjectsPendingManualCleanup: number
  }
}

export interface MediaLifecycleRunStepResult {
  processed: number
  succeeded: number
  skipped: number
  failed: number
  errors: string[]
  externalObjectsPendingManualCleanup: string[]
  s3ObjectsPendingManualCleanup: string[]
}

export interface MediaLifecycleRunResponse {
  target: 'expired-sessions' | 'retired-media' | 'all'
  includeGracePeriod: boolean
  expiredSessions: MediaLifecycleRunStepResult | null
  retiredMedia: MediaLifecycleRunStepResult | null
}

export interface MediaOverviewData {
  generatedAt: string
  images: {
    total: number
    local: number
    s3: number
    external: number
    missingBlurhash: number
    missingThumbnail: number
    pendingS3Migration: number
  }
  cloudSync: CloudSyncAdminStats
  variants: VariantStats
  integrity: MissingOriginalDiagnosisSummary
  relations: MediaRelationCounts
  cleanup: {
    unusedMediaAssets: number
    unusedImageMaps: number
    cleanupCandidates: number
    blockedRecords: number
    activeUploadSessions: number
    sharedImageMaps: number
    orphanOriginalFiles: number
    orphanOriginalBytes: number
    orphanVariantDirectories: number
    orphanVariantFiles: number
    orphanVariantBytes: number
    orphanMusicCoverThumbnails: number
    orphanMusicCoverThumbnailBytes: number
    totalOrphanFiles: number
    totalOrphanBytes: number
    expiredUploadSessions: number
    retiredMediaTotal: number
    retiredMediaReady: number
    retiredMediaInGrace: number
    externalObjectsPendingManualCleanup: number
    s3ObjectsPendingManualCleanup: number
  }
  disk: {
    status: 'healthy' | 'warning' | 'critical'
    totalSpaceGB: number
    freeSpaceGB: number
    usedSpaceGB: number
    usagePercent: number
    uploadsDir: { fileCount: number; totalSizeMB: number } | null
    variantsDir: { fileCount: number; totalSizeMB: number } | null
  } | null
}
