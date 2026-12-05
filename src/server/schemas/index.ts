export { validateBody } from './validate'
export { coordinateSchema, addressSearchQuerySchema } from './location.schema'
export {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
  resendEmailVerificationSchema,
  passwordResetRequestSchema,
  passwordResetConfirmSchema,
  passwordSchema,
  setupInitializeSchema,
} from './auth.schema'
export { userEmailUpdateSchema } from './user.schema'
export { createApiKeySchema } from './api-key.schema'
export {
  wikiCreateSchema,
  wikiUpdateSchema,
  wikiDeleteSchema,
  wikiRevisionSchema,
} from './wiki.schema'
export {
  postCreateSchema,
  postUpdateSchema,
  postDeleteSchema,
  postCommentSchema,
} from './post.schema'
export { galleryDeleteSchema, galleryRelatedLinksSchema } from './gallery.schema'
export { eventWriteSchema } from './event.schema'
export { ticketListingWriteSchema } from './ticket-listing.schema'
export { videoWriteSchema, type VideoWriteInput } from './video.schema'
export {
  backupCreateSchema,
  backupNoteSchema,
  backupRestoreSchema,
  adminResetUserPasswordSchema,
  adminUpdateUserRoleSchema,
  adminUpdateUserSchema,
  adminBatchGalleryImagesSchema,
  adminBatchSongCoversSchema,
  adminBatchAlbumCoversSchema,
  adminBatchEditLocksSchema,
  adminBatchMusicDisplaySchema,
  adminAlbumTrackReorderSchema,
  adminVariantRebuildSchema,
  type AdminVariantRebuildInput,
} from './admin.schema'
