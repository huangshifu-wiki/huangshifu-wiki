import fs from 'fs'
import sharp, { type Sharp } from 'sharp'
import { runtimeConfigService } from '../services/runtimeConfig.service'
import { detectImageMimeType, readImageHeaderBytes } from './upload'

// 输入像素硬闸默认值：约 5000×5000，RGBA 解码约 100MB，用于拒绝像素炸弹
const DEFAULT_MAX_INPUT_PIXELS = 25_000_000

function resolveEnvPositiveInt(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback
}

// 模块加载即生效：小内存部署下 libvips 默认按宿主机核数开 worker、缓存操作结果，
// 两者都会放大内存峰值，这里统一收紧；大内存部署可用 SHARP_CONCURRENCY 调回
sharp.cache(false)
sharp.concurrency(resolveEnvPositiveInt('SHARP_CONCURRENCY', 1))

// 进程级缓存：预编译 sharp 通常只内置 AVIF（fileSuffix 仅含 .avif），不含 HEVC 解码器
const NATIVE_HEIC_SUPPORTED = Boolean(
  sharp.format?.heif?.input?.fileSuffix?.some((suffix) => suffix === '.heic' || suffix === '.heif')
)

/**
 * 计算 sharp 输入像素上限：取 env 硬闸（SHARP_MAX_INPUT_PIXELS）与
 * 运行时配置 variantSharpMemoryLimitMb 推导值（按 RGBA 4 字节/像素）中的较小者
 */
export function resolveSharpInputPixelLimit(hardCap: number, memoryLimitMb: number): number {
  const fromRuntimeConfig = (memoryLimitMb * 1024 * 1024) / 4
  return Math.floor(Math.min(hardCap, fromRuntimeConfig))
}

export function getSharpInputPixelLimit(): number {
  return resolveSharpInputPixelLimit(
    resolveEnvPositiveInt('SHARP_MAX_INPUT_PIXELS', DEFAULT_MAX_INPUT_PIXELS),
    runtimeConfigService.getConfig().variantSharpMemoryLimitMb
  )
}

// sharp 在打开输入（含 metadata 纯头部读取）时校验像素上限并抛出该错误
export function isSharpPixelLimitError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('Input image exceeds pixel limit')
}

async function loadLibHeif() {
  const mod = await import('libheif-js')
  const libheif = mod.default
  if (libheif.ready) {
    await libheif.ready
  }
  return libheif
}

/**
 * 仅解析 HEIC/HEIF 容器主图尺寸（不解码像素），用于校验文件完整性。
 */
export async function inspectHeicDimensions(
  buffer: Buffer
): Promise<{ width: number; height: number }> {
  const libheif = await loadLibHeif()
  const decoder = new libheif.HeifDecoder()
  let images: ReturnType<typeof decoder.decode> = []
  try {
    images = decoder.decode(buffer)
    if (!images.length) {
      throw new Error('无效的 HEIC/HEIF 图片')
    }
    const width = images[0].get_width()
    const height = images[0].get_height()
    if (!width || !height) {
      throw new Error('无法解析 HEIC/HEIF 图片尺寸')
    }
    return { width, height }
  } finally {
    for (const image of images) {
      image.free()
    }
    decoder.decoder?.delete()
  }
}

async function decodeHeicToSharp(input: Buffer | string, pixelLimit: number): Promise<Sharp> {
  const libheif = await loadLibHeif()
  const fullBuffer = Buffer.isBuffer(input) ? input : await fs.promises.readFile(input)
  const decoder = new libheif.HeifDecoder()
  let images: ReturnType<typeof decoder.decode> = []

  try {
    images = decoder.decode(fullBuffer)
    if (!images.length) {
      throw new Error('无效的 HEIC/HEIF 图片')
    }
    const primary = images[0]
    const width = primary.get_width()
    const height = primary.get_height()
    if (!width || !height) {
      throw new Error('无法解析 HEIC/HEIF 图片尺寸')
    }
    // 在分配 RGBA 像素内存之前先校验像素上限，避免 HEIC 像素炸弹 OOM
    if (pixelLimit > 0 && width * height > pixelLimit) {
      throw new Error('Input image exceeds pixel limit')
    }

    const rgba = new Uint8ClampedArray(width * height * 4)
    await new Promise<void>((resolve, reject) => {
      primary.display({ data: rgba, width, height }, (displayData) => {
        if (!displayData) {
          reject(new Error('HEIC/HEIF 解码失败'))
          return
        }
        resolve()
      })
    })

    const rawBuffer = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength)
    return sharp(rawBuffer, {
      raw: { width, height, channels: 4 },
      limitInputPixels: pixelLimit,
    })
  } finally {
    for (const image of images) {
      image.free()
    }
    decoder.decoder?.delete()
  }
}

/**
 * 统一打开图片输入：常规格式直接走 sharp；HEIC/HEIF 在当前 libvips 缺少 HEVC 解码器时
 * 自动降级到懒加载的 libheif-js 解码为 RGBA raw buffer 后再交给 sharp 处理。
 */
export async function openSharpImage(
  input: Buffer | string,
  options: { limitInputPixels?: number; detectedMime?: string | null } = {}
): Promise<Sharp> {
  const pixelLimit = options.limitInputPixels ?? getSharpInputPixelLimit()

  let detectedMime = options.detectedMime
  if (detectedMime === undefined) {
    try {
      const header = await readImageHeaderBytes(input)
      detectedMime = detectImageMimeType(header)
    } catch {
      // 读取失败时直接交由 sharp 抛出原始错误
      return sharp(input, { limitInputPixels: pixelLimit })
    }
  }

  if (detectedMime !== 'image/heic' && detectedMime !== 'image/heif') {
    return sharp(input, { limitInputPixels: pixelLimit })
  }

  if (NATIVE_HEIC_SUPPORTED) {
    return sharp(input, { limitInputPixels: pixelLimit })
  }

  return decodeHeicToSharp(input, pixelLimit)
}
