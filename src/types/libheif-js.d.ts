declare module 'libheif-js' {
  interface HeifDisplayImage {
    data: Uint8ClampedArray
    width: number
    height: number
  }

  interface HeifImage {
    get_width(): number
    get_height(): number
    display(image: HeifDisplayImage, callback: (displayData: HeifDisplayImage | null) => void): void
    free(): void
  }

  class HeifDecoder {
    decoder: { delete(): void } | null
    decode(buffer: Uint8Array | ArrayBuffer): HeifImage[]
  }

  interface LibHeifModule {
    ready?: Promise<unknown>
    HeifDecoder: typeof HeifDecoder
  }

  const libheif: LibHeifModule
  export default libheif
}
