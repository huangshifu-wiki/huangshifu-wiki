import { useSeo, getDetailFallbackSeo, SEO_SITE_NAME, type SeoMetadata } from '../lib/seo'

// 无 UI 输出的 headless 组件，只负责把元数据写入 document head
export const Seo = ({ metadata }: { metadata: SeoMetadata }): null => {
  useSeo(metadata)
  return null
}

export function TaskMetadata({ title, description }: { title: string; description?: string }) {
  useSeo(
    getDetailFallbackSeo({
      title: `${title}｜${SEO_SITE_NAME}`,
      description,
      canonicalPath: window.location.pathname,
    }),
    true
  )
  return null
}
