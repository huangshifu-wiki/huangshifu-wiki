import React from 'react'
import { Routes, Route } from 'react-router-dom'
import { RouteGuard } from '../../components/RouteGuard'
import WikiList from './WikiList'
import WikiPageView from './WikiPageView'
import WikiBranchWorkspace from './WikiBranchWorkspace'
import WikiPullRequestList from './WikiPullRequestList'
import WikiPullRequestDetail from './WikiPullRequestDetail'
import WikiHistory from './WikiHistory'
import NotFound from '../NotFound'

const Wiki = () => {
  return (
    <Routes>
      <Route path="/" element={<WikiList />} />
      <Route path="/:slug" element={<WikiPageView />} />
      <Route
        path="/:slug/branches"
        element={
          <RouteGuard>
            <WikiBranchWorkspace />
          </RouteGuard>
        }
      />
      <Route
        path="/:slug/prs"
        element={
          <RouteGuard>
            <WikiPullRequestList />
          </RouteGuard>
        }
      />
      <Route
        path="/:slug/prs/:prId"
        element={
          <RouteGuard>
            <WikiPullRequestDetail />
          </RouteGuard>
        }
      />
      <Route
        path="/:slug/branches/edit"
        element={
          <RouteGuard>
            <WikiBranchWorkspace />
          </RouteGuard>
        }
      />
      <Route path="/:slug/history/:revisionId" element={<WikiHistory />} />
      <Route path="/:slug/history" element={<WikiHistory />} />
      <Route path="*" element={<NotFound homePath="/wiki" homeLabel="返回百科" />} />
    </Routes>
  )
}

export default Wiki
