import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import {
  formatUploadLimit,
  getImageExtensionByMimeType,
  getImageMimeTypeByExtension,
  isAllowedImageFile,
  resolveImageMimeType,
  UPLOAD_MAX_FILE_SIZE_BYTES,
  UPLOAD_MAX_FILE_SIZE_MB,
  validateImageUploadFile,
} from '../../src/lib/uploadLimits'
import { detectImageMimeType } from '../../src/server/utils/upload'
import { inspectHeicDimensions, openSharpImage } from '../../src/server/utils/sharpSafe'

function buildFtypBox(majorBrand: string, compatibleBrands: string[] = []): Buffer {
  const size = 16 + compatibleBrands.length * 4
  const buf = Buffer.alloc(size)
  buf.writeUInt32BE(size, 0)
  buf.write('ftyp', 4, 'ascii')
  buf.write(majorBrand, 8, 'ascii')
  buf.writeUInt32BE(0, 12)
  compatibleBrands.forEach((brand, index) => {
    buf.write(brand, 16 + index * 4, 'ascii')
  })
  return buf
}

describe('uploadLimits & image magic detection', () => {
  it('单图大小上限应为 200MB', () => {
    expect(UPLOAD_MAX_FILE_SIZE_MB).toBe(200)
    expect(UPLOAD_MAX_FILE_SIZE_BYTES).toBe(200 * 1024 * 1024)
    expect(formatUploadLimit()).toBe('200MB')
  })

  it('isAllowedImageFile / resolveImageMimeType / validateImageUploadFile 应正确处理常见格式与边界', () => {
    expect(isAllowedImageFile({ name: 'photo.avif', type: 'image/avif' })).toBe(true)
    expect(isAllowedImageFile({ name: 'photo.heic', type: 'image/heic' })).toBe(true)
    expect(isAllowedImageFile({ name: 'photo.heif', type: 'image/heif' })).toBe(true)
    expect(isAllowedImageFile({ name: 'scan.tif', type: 'image/tiff' })).toBe(true)
    expect(isAllowedImageFile({ name: 'scan.tiff', type: 'image/tiff' })).toBe(true)
    expect(isAllowedImageFile({ name: 'web.jfif', type: 'image/jpeg' })).toBe(true)

    // 部分系统选 HEIC/TIFF 时浏览器返回空 MIME 或 application/octet-stream
    expect(isAllowedImageFile({ name: 'IMG_0001.HEIC', type: '' })).toBe(true)
    expect(isAllowedImageFile({ name: 'IMG_0002.heif', type: 'application/octet-stream' })).toBe(
      true
    )
    expect(resolveImageMimeType({ name: 'IMG_0001.HEIC', type: '' })).toBe('image/heic')
    expect(resolveImageMimeType({ name: 'scan.tiff', type: 'application/octet-stream' })).toBe(
      'image/tiff'
    )
    // 非法非空 MIME 不得被扩展名静默覆盖
    expect(resolveImageMimeType({ name: 'fake.jpg', type: 'text/plain' }, '')).toBe('')
    expect(resolveImageMimeType({ name: 'fake.png', type: 'image/svg+xml' }, '')).toBe('')

    // 隐藏文件、无后缀、非法格式或伪造 MIME 应被拒绝
    expect(isAllowedImageFile({ name: '.jpg', type: 'image/jpeg' })).toBe(false)
    expect(isAllowedImageFile({ name: 'path/.heic', type: '' })).toBe(false)
    expect(isAllowedImageFile({ name: 'noext', type: 'image/png' })).toBe(false)
    expect(isAllowedImageFile({ name: 'vector.svg', type: 'image/svg+xml' })).toBe(false)
    expect(isAllowedImageFile({ name: 'evil.exe', type: '' })).toBe(false)
    expect(isAllowedImageFile({ name: 'fake.jpg', type: 'text/plain' })).toBe(false)

    // 统一校验文案不应出现“超过 最大 200MB”重复措辞
    expect(
      validateImageUploadFile({
        name: 'huge.jpg',
        type: 'image/jpeg',
        size: UPLOAD_MAX_FILE_SIZE_BYTES + 1,
      })
    ).toBe('图片大小不能超过 200MB')
    expect(validateImageUploadFile({ name: 'ok.avif', type: 'image/avif', size: 1024 })).toBeNull()
  })

  it('detectImageMimeType 应准确识别 TIFF、AVIF、HEIC、HEIF 并处理 ftyp boxSize 边界', () => {
    expect(detectImageMimeType(Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00]))).toBe(
      'image/tiff'
    )
    expect(detectImageMimeType(Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x08]))).toBe(
      'image/tiff'
    )
    expect(detectImageMimeType(Buffer.from([0x49, 0x49, 0x2b, 0x00, 0x08, 0x00]))).toBe(
      'image/tiff'
    )

    expect(detectImageMimeType(buildFtypBox('avif', ['mif1', 'miaf']))).toBe('image/avif')
    expect(detectImageMimeType(buildFtypBox('mif1', ['avif']))).toBe('image/avif')
    expect(detectImageMimeType(buildFtypBox('heic', ['mif1', 'heic']))).toBe('image/heic')
    expect(detectImageMimeType(buildFtypBox('mif1', ['heic']))).toBe('image/heic')
    expect(detectImageMimeType(buildFtypBox('mif1', ['miaf']))).toBe('image/heif')

    // boxSize === 0（延伸至末尾）
    const zeroSizeBox = buildFtypBox('avif', ['mif1'])
    zeroSizeBox.writeUInt32BE(0, 0)
    expect(detectImageMimeType(zeroSizeBox)).toBe('image/avif')

    // boxSize === 1（64-bit extended size）
    const extBox = Buffer.alloc(28)
    extBox.writeUInt32BE(1, 0)
    extBox.write('ftyp', 4, 'ascii')
    extBox.writeBigUInt64BE(28n, 8)
    extBox.write('heic', 16, 'ascii')
    extBox.writeUInt32BE(0, 20)
    extBox.write('mif1', 24, 'ascii')
    expect(detectImageMimeType(extBox)).toBe('image/heic')

    // 畸形 boxSize (2..15) 与过短 buffer 应拒绝
    const malformedBox = buildFtypBox('heic')
    malformedBox.writeUInt32BE(10, 0)
    expect(detectImageMimeType(malformedBox)).toBeNull()
    expect(detectImageMimeType(malformedBox.subarray(0, 12))).toBeNull()

    expect(detectImageMimeType(buildFtypBox('mp42', ['isom']))).toBeNull()
    expect(
      detectImageMimeType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))
    ).toBeNull()

    expect(getImageExtensionByMimeType('image/avif')).toBe('.avif')
    expect(getImageExtensionByMimeType('image/heic')).toBe('.heic')
    expect(getImageExtensionByMimeType('image/heif')).toBe('.heif')
    expect(getImageExtensionByMimeType('image/tiff')).toBe('.tiff')
    expect(getImageMimeTypeByExtension('.jfif')).toBe('image/jpeg')
    expect(getImageMimeTypeByExtension('/uploads/a/photo.heic')).toBe('image/heic')
  })

  it('openSharpImage 与 inspectHeicDimensions 应正常处理真实 AVIF/TIFF 并拒绝伪造 HEIC', async () => {
    const base = sharp({
      create: { width: 8, height: 6, channels: 3, background: { r: 120, g: 80, b: 200 } },
    })
    const avifBuffer = await base.clone().avif().toBuffer()
    const tiffBuffer = await base.clone().tiff().toBuffer()

    expect(detectImageMimeType(avifBuffer)).toBe('image/avif')
    expect(detectImageMimeType(tiffBuffer)).toBe('image/tiff')

    const avifMeta = await (await openSharpImage(avifBuffer)).metadata()
    const tiffMeta = await (await openSharpImage(tiffBuffer)).metadata()
    expect(avifMeta.width).toBe(8)
    expect(avifMeta.height).toBe(6)
    expect(tiffMeta.width).toBe(8)
    expect(tiffMeta.height).toBe(6)

    // 仅含 16 字节伪造 ftypheic 头的截断文件必须被拒绝
    await expect(inspectHeicDimensions(buildFtypBox('heic'))).rejects.toThrow(
      '无效的 HEIC/HEIF 图片'
    )
  })
})
