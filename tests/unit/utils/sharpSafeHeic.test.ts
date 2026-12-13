import { beforeEach, describe, expect, it, vi } from 'vitest'

const decodeMock = vi.hoisted(() => vi.fn())
const decoderDeleteMock = vi.hoisted(() => vi.fn())
const heifState = vi.hoisted(() => ({
  nullInnerDecoder: false,
}))

vi.mock('libheif-js', () => ({
  default: {
    HeifDecoder: class MockHeifDecoder {
      decoder = heifState.nullInnerDecoder ? null : { delete: decoderDeleteMock }
      decode = decodeMock
    },
  },
}))

function buildHeicHeaderBuffer(): Buffer {
  const buf = Buffer.alloc(20)
  buf.writeUInt32BE(20, 0)
  buf.write('ftyp', 4, 'ascii')
  buf.write('heic', 8, 'ascii')
  buf.writeUInt32BE(0, 12)
  buf.write('mif1', 16, 'ascii')
  return buf
}

describe('openSharpImage HEIC fallback decoding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    heifState.nullInnerDecoder = false
  })

  it('应通过 libheif-js 解码 HEIC 为 raw Sharp 实例并释放 WASM 资源', async () => {
    const freeMock = vi.fn()
    const displayMock = vi.fn(
      (
        target: { data: Uint8ClampedArray; width: number; height: number },
        cb: (res: { data: Uint8ClampedArray; width: number; height: number } | null) => void
      ) => {
        target.data.fill(180)
        cb(target)
      }
    )
    decodeMock.mockReturnValue([
      {
        get_width: () => 4,
        get_height: () => 3,
        display: displayMock,
        free: freeMock,
      },
    ])

    const { openSharpImage } = await import('../../../src/server/utils/sharpSafe')
    const img = await openSharpImage(buildHeicHeaderBuffer(), { limitInputPixels: 100 })
    const meta = await img.metadata()

    expect(meta.width).toBe(4)
    expect(meta.height).toBe(3)
    expect(displayMock).toHaveBeenCalledTimes(1)
    expect(freeMock).toHaveBeenCalledTimes(1)
    expect(decoderDeleteMock).toHaveBeenCalledTimes(1)
  })

  it('像素超限时应在调用 display 分配像素前拦截并释放资源', async () => {
    const freeMock = vi.fn()
    const displayMock = vi.fn()
    decodeMock.mockReturnValue([
      {
        get_width: () => 1000,
        get_height: () => 1000,
        display: displayMock,
        free: freeMock,
      },
    ])

    const { openSharpImage, isSharpPixelLimitError } =
      await import('../../../src/server/utils/sharpSafe')

    let caught: unknown
    try {
      await openSharpImage(buildHeicHeaderBuffer(), { limitInputPixels: 500_000 })
    } catch (error) {
      caught = error
    }

    expect(isSharpPixelLimitError(caught)).toBe(true)
    expect(displayMock).not.toHaveBeenCalled()
    expect(freeMock).toHaveBeenCalledTimes(1)
    expect(decoderDeleteMock).toHaveBeenCalledTimes(1)
  })

  it('decode 抛异常且内部 decoder 为 null 时应保留原始错误而非抛出 TypeError', async () => {
    heifState.nullInnerDecoder = true
    decodeMock.mockImplementation(() => {
      throw new Error('corrupted heif container')
    })

    const { openSharpImage } = await import('../../../src/server/utils/sharpSafe')
    await expect(
      openSharpImage(buildHeicHeaderBuffer(), { limitInputPixels: 100 })
    ).rejects.toThrow('corrupted heif container')
  })
})
