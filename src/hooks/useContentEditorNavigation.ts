import { markEditorOrigin } from './useEditorOrigin'
import { backFromEditor, replaceFromEditor } from './useUnsavedChangesGuard'
import { useCallback, useRef } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router-dom'
import { getContentBackgroundLocation, getContentEditorRoute } from '../lib/contentEditorRoutes'
import { invalidateApiCacheByPrefix } from '../lib/apiClient'

export const useContentEditorNavigation = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const fallbackChanged = useRef(location.state?.editorSaved === true)
  const editorRoute = getContentEditorRoute(location.pathname)
  const backgroundLocation = getContentBackgroundLocation(location)
  const state = location.state as { editorBackground?: Location } | null
  const hasEditorBackground = Boolean(editorRoute && state?.editorBackground === backgroundLocation)

  const closeEditor = useCallback(() => {
    if (!editorRoute) return
    if (hasEditorBackground) {
      backFromEditor(navigate)
      return
    }
    return replaceFromEditor(
      navigate,
      editorRoute.fallbackPath,
      fallbackChanged.current ? { editorSaved: true } : null
    )
  }, [editorRoute, hasEditorBackground, navigate])

  const markOriginChanged = useCallback(() => {
    invalidateApiCacheByPrefix(`/api${backgroundLocation.pathname.replace(/\/$/, '')}`)
    if (hasEditorBackground) markEditorOrigin(backgroundLocation.key)
    else fallbackChanged.current = true
  }, [backgroundLocation, hasEditorBackground])

  const navigateAfterSave = useCallback(
    (to: string) => {
      const targetRoute = getContentEditorRoute(to.split(/[?#]/, 1)[0])
      if (targetRoute) {
        markOriginChanged()
        return replaceFromEditor(
          navigate,
          to,
          hasEditorBackground ? { editorBackground: backgroundLocation } : { editorSaved: true }
        )
      }
      if (
        editorRoute?.path.startsWith('/admin/') ||
        (hasEditorBackground && backgroundLocation.pathname.startsWith('/admin/'))
      ) {
        markOriginChanged()
        return closeEditor()
      }
      return replaceFromEditor(navigate, to, { editorSaved: true })
    },
    [backgroundLocation, hasEditorBackground, navigate, closeEditor, editorRoute, markOriginChanged]
  )

  return { closeEditor, navigateAfterSave, markOriginChanged }
}
