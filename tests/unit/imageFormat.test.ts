import { afterEach, describe, expect, it, vi } from 'vitest'

async function loadImageFormat(origins: string) {
  vi.stubEnv('VITE_IMAGE_TRANSFORM_CDN_ORIGINS', origins)
  return import('../../src/utils/imageFormat')
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('CDN 图片转换', () => {
  it('未启用 CDN 转换时不修改对象存储 URL', async () => {
    const { convertToFormat, generateSrcSet } = await loadImageFormat('')
    const url = 'https://bucket.s3.example.com/gallery/photo.jpg'
    expect(convertToFormat(url, 'webp', 60)).toBe(url)
    expect(generateSrcSet(url, { widths: [320, 640] })).toBe('')
  })

  it('只转换明确配置的来源，并保留查询参数和片段', async () => {
    const { convertToFormat } = await loadImageFormat('https://CDN.example.com/')
    const url = 'https://cdn.example.com/photo.jpg?size=large&f=png#preview'
    expect(convertToFormat(url, 'avif', 75)).toBe(
      'https://cdn.example.com/photo.jpg?size=large&f=avif&q=75#preview'
    )
    expect(convertToFormat(url, 'jpeg')).toBe(url)
  })

  it('保留本地预览、代理路径、不同来源和签名 URL 的原值', async () => {
    const { convertToFormat, generateSrcSet } = await loadImageFormat('https://cdn.example.com')
    for (const url of [
      'blob:https://cdn.example.com/preview',
      'data:image/png;base64,abc123',
      'file:///tmp/example.png',
      '/uploads/galleries/test.jpg',
      '/api/media/files/test.jpg',
      'http://cdn.example.com/photo.jpg',
      'https://cdn.example.com.evil.test/photo.jpg',
      'https://cdn.example.com:8443/photo.jpg',
      'https://viewer@cdn.example.com/photo.jpg',
      'https://cdn.example.com/photo.jpg?X-aMZ-SiGnAtUrE=a%2Bb&encoded=x%20y',
      'https://cdn.example.com/photo.jpg?SiGnAtUrE=abc',
      'https://cdn.example.com/photo.jpg?%73ig=abc',
    ]) {
      expect(convertToFormat(url, 'webp', 60)).toBe(url)
      expect(generateSrcSet(url, { widths: [320, 640] })).toBe('')
    }
  })

  it('仅为可转换的 CDN URL 生成实际区分尺寸的 srcset', async () => {
    const { generateSrcSet } = await loadImageFormat('https://cdn.example.com')
    expect(
      generateSrcSet('https://cdn.example.com/photo.jpg?w=1200#preview', {
        widths: [320, 640],
        quality: 65,
      })
    ).toBe(
      'https://cdn.example.com/photo.jpg?w=320&f=webp&q=65#preview 320w, ' +
        'https://cdn.example.com/photo.jpg?w=640&f=webp&q=65#preview 640w'
    )
  })
})
