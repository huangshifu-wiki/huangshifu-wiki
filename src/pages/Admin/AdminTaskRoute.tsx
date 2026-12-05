import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { FormModal } from '@/src/components/Modal'
import { LoadErrorState } from '@/src/components/ui'
import { useContentEditorNavigation } from '@/src/hooks/useContentEditorNavigation'
import { apiGet, apiRequest } from '@/src/lib/apiClient'
import { ADMIN_TASKS, type AdminTask } from '@/src/lib/contentEditorRoutes'
import { routeLoaders } from '@/src/lib/routePrefetch'
import type { AdminDataItem, SongItem } from '@/src/types/entities'
const SongForm = routeLoaders.SongForm.Component
const AlbumForm = routeLoaders.AlbumForm.Component
const Tracks = routeLoaders.AlbumTrackEditor.Component

// 包装首次实体读取；切换 URL 由路由 key 卸载，失败不装配空表单。
function Entity<T>({
  id,
  load,
  children,
}: {
  id?: string
  load: (id: string, signal: AbortSignal) => Promise<T>
  children: (value: T) => ReactNode
}) {
  const [value, setValue] = useState<T | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [retry, setRetry] = useState(0)
  const { closeEditor } = useContentEditorNavigation()
  useEffect(() => {
    if (!id) {
      setError(new Error('记录标识无效'))
      return
    }
    const controller = new AbortController()
    setError(null)
    load(id, controller.signal)
      .then((record) => {
        if (controller.signal.aborted) return
        if (
          !record ||
          (typeof record === 'object' &&
            (('isDeleted' in record && record.isDeleted) ||
              ('deletedAt' in record && record.deletedAt)))
        )
          throw new Error('记录不存在或已删除')
        setValue(record)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e)
      })
    return () => controller.abort()
  }, [id, load, retry])
  if (value) return children(value)
  return (
    <FormModal
      presentation="task"
      open
      onClose={closeEditor}
      title={error ? '无法打开记录' : '正在读取记录'}
    >
      {error ? (
        <LoadErrorState error={error} onRetry={() => setRetry((n) => n + 1)} />
      ) : (
        <p role="status">加载中…</p>
      )}
    </FormModal>
  )
}
const song = async (slug: string, signal: AbortSignal) =>
  (
    await apiRequest<{ song: SongItem }>(`/api/music/${encodeURIComponent(slug)}`, {
      credentials: 'omit',
      dedup: false,
      signal,
    })
  ).song
const album = async (slug: string, signal: AbortSignal) =>
  (
    await apiGet<{
      album: AdminDataItem & NonNullable<ComponentProps<typeof Tracks>['initialDetail']>
    }>(`/api/albums/${encodeURIComponent(slug)}`, undefined, undefined, signal)
  ).album

// 公开作品页的编辑可返回原作品；后台列表仍在当前页打开弹窗。
export default function AdminTaskRoute({ task }: { task: AdminTask }) {
  const { slug } = useParams()
  const { closeEditor, navigateAfterSave, markOriginChanged } = useContentEditorNavigation()
  const saved = () => navigateAfterSave(ADMIN_TASKS[task].fallbackPath)

  if (task === 'songEdit') {
    return (
      <Entity id={slug} load={song}>
        {(record) => (
          <SongForm
            open
            presentation="task"
            mode="edit"
            song={record}
            onClose={closeEditor}
            onSuccess={saved}
          />
        )}
      </Entity>
    )
  }

  return (
    <Entity id={slug} load={album}>
      {(record) =>
        task === 'albumEdit' ? (
          <AlbumForm
            open
            presentation="task"
            mode="edit"
            album={record}
            onClose={closeEditor}
            onSuccess={saved}
          />
        ) : (
          <Tracks
            open
            presentation="task"
            album={record.slug ? record : { ...record, slug }}
            initialDetail={record}
            onClose={closeEditor}
            onChanged={markOriginChanged}
          />
        )
      }
    </Entity>
  )
}
