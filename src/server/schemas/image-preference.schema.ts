import { z } from 'zod'

export const imageStorageStrategySchema = z.enum(['local', 's3', 'external'])

export const imagePreferencePatchSchema = z.strictObject({
  strategy: imageStorageStrategySchema.optional(),
  fallback: z.boolean().optional(),
  autoSync: z.boolean().default(true),
})

export type ImagePreferencePatch = z.output<typeof imagePreferencePatchSchema>
