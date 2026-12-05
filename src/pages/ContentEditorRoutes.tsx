import { ADMIN_TASKS, type AdminTask } from '../lib/contentEditorRoutes'
import { PageSkeleton } from '@/src/components/PageSkeleton'
import { Suspense, type ComponentProps } from 'react'
import { Route, Routes, useLocation, useParams } from 'react-router-dom'
import { FormModal } from '../components/Modal/FormModal'
import { RouteGuard } from '../components/RouteGuard'
import { useContentEditorNavigation } from '../hooks/useContentEditorNavigation'

import { routeLoaders } from '../lib/routePrefetch'
const WikiEditor = routeLoaders.WikiEditor.Component
const PostEditor = routeLoaders.PostEditor.Component
const GalleryEditor = routeLoaders.GalleryEditor.Component
const TicketEditor = routeLoaders.TicketEditor.Component
const AdminEventEditor = routeLoaders.AdminEventEditor.Component

const AdminTaskRoute = routeLoaders.AdminTask.Component

function EventEditRoute() {
  const { id } = useParams()
  return <AdminEventEditor key={id} eventId={id} presentation="task" />
}

const EditorLoadingModal = () => {
  const { closeEditor } = useContentEditorNavigation()
  const creatingAdminEvent = useLocation().pathname === '/admin/events/new'

  return (
    <FormModal
      presentation={creatingAdminEvent ? 'short' : 'task'}
      open
      onClose={closeEditor}
      title="编辑器加载中..."
    >
      {creatingAdminEvent ? <p role="status">编辑器加载中...</p> : <PageSkeleton variant="task" />}
    </FormModal>
  )
}

const EditorGuard = (props: ComponentProps<typeof RouteGuard>) => (
  <RouteGuard {...props} loadingFallback={<EditorLoadingModal />} />
)

const AdminEventPermissionFallback = () => {
  const { closeEditor } = useContentEditorNavigation()

  return (
    <FormModal presentation="task" open onClose={closeEditor} title="访问受限">
      <p className="text-sm leading-7 text-text-secondary">当前账号没有权限访问此页面。</p>
    </FormModal>
  )
}

export const ContentEditorRoutes = () => {
  const location = useLocation()

  return (
    <Suspense fallback={<EditorLoadingModal />}>
      <Routes>
        {(Object.entries(ADMIN_TASKS) as [AdminTask, { path: string }][]).map(
          ([task, { path }]) => (
            <Route
              key={task}
              path={path}
              element={
                <EditorGuard requireAdmin forbiddenFallback={<AdminEventPermissionFallback />}>
                  <AdminTaskRoute key={location.pathname} task={task} />
                </EditorGuard>
              }
            />
          )
        )}
        <Route
          path="/wiki/new"
          element={
            <EditorGuard>
              <WikiEditor key={location.pathname} />
            </EditorGuard>
          }
        />
        <Route
          path="/wiki/:slug/edit"
          element={
            <EditorGuard>
              <WikiEditor key={location.pathname} />
            </EditorGuard>
          }
        />
        <Route
          path="/forum/new"
          element={
            <EditorGuard>
              <PostEditor key={location.pathname} />
            </EditorGuard>
          }
        />
        <Route
          path="/forum/:postId/edit"
          element={
            <EditorGuard>
              <PostEditor key={location.pathname} />
            </EditorGuard>
          }
        />
        <Route path="/gallery/new" element={<GalleryEditor key={location.pathname} />} />
        <Route
          path="/gallery/:galleryId/edit"
          element={<GalleryEditor key={location.pathname} />}
        />
        <Route
          path="/tickets/new"
          element={
            <EditorGuard>
              <TicketEditor key={location.pathname} />
            </EditorGuard>
          }
        />
        <Route
          path="/tickets/:slug/edit"
          element={
            <EditorGuard>
              <TicketEditor key={location.pathname} />
            </EditorGuard>
          }
        />
        <Route
          path="/admin/events/:id/edit"
          element={
            <EditorGuard requireAdmin forbiddenFallback={<AdminEventPermissionFallback />}>
              <EventEditRoute />
            </EditorGuard>
          }
        />
        <Route
          path="/admin/events/new"
          element={
            <EditorGuard requireAdmin forbiddenFallback={<AdminEventPermissionFallback />}>
              <AdminEventEditor key={location.pathname} />
            </EditorGuard>
          }
        />
      </Routes>
    </Suspense>
  )
}
