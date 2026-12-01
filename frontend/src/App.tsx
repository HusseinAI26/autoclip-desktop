import { useEffect } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Layout } from 'antd'
import HomePage from './pages/HomePage'
import HomeDashboard from './pages/HomeDashboard'
import ClipsPage from './pages/ClipsPage'
import StudioHome from './pages/StudioHome'
import ProjectDetailPage from './pages/ProjectDetailPage'
import PublishClipPage from './pages/PublishClipPage'
import PublishListPage from './pages/PublishListPage'
import PublishWeekPage from './pages/PublishWeekPage'
import ImportReview from './features/studio/ImportReview'
import StudioEditor from './features/studio/StudioEditor'
import SettingsPage from './pages/SettingsPage'
import SettingsReturnListener from './features/studio/SettingsReturnListener'
import KeyGuidePrompt from './features/settings/KeyGuidePrompt'
import QuitGuard from './features/studio/quitGuard'
import KeepAwakeGuard from './features/studio/KeepAwakeGuard'
import { startKeyGuideWatch } from './features/settings/keyGuideWatch'
import WorkspaceShell from './features/workspace/WorkspaceShell'
import { UpdateProvider } from './desktop/UpdatePrompt'
import { trackPageview } from './analytics/posthog'
import { startWorkflowObserver } from './analytics/observer'

const { Content } = Layout

// HashRouter 下手动上报 pageview（init 时已关闭自动 pageview）
function usePageviewTracking() {
  const location = useLocation()
  useEffect(() => {
    trackPageview(location.pathname + location.search)
  }, [location.pathname, location.search])
}

function App() {
  console.log('🎬 App组件已加载');
  usePageviewTracking()
  useEffect(() => startWorkflowObserver(), [])
  useEffect(() => startKeyGuideWatch(), [])

  return (
    <UpdateProvider>
      <WorkspaceShell>
        <Layout>
        <SettingsReturnListener />
        <KeyGuidePrompt />
        <QuitGuard />
        <KeepAwakeGuard />
        <Content>
          <Routes>
            {/* Reference layout: Home · Clips (sets) · Studio · Posts · Brand · Settings. Old addresses redirect. */}
            <Route path="/" element={<HomeDashboard />} />
            <Route path="/clips" element={<ClipsPage />} />
            <Route path="/clips/:id" element={<ProjectDetailPage />} />
            <Route path="/projects" element={<Navigate to="/clips" replace />} />
            <Route path="/studio" element={<StudioHome />} />
            <Route path="/posts" element={<HomePage library publishing />} />
            <Route path="/brand" element={<Navigate to="/settings/project" replace />} />
            <Route path="/import/:id" element={<ImportReview />} />
            <Route path="/project/:id/studio/:draftId" element={<StudioEditor />} />
            <Route path="/project/:id/publish/week" element={<PublishWeekPage />} />
            <Route path="/project/:id/publish/:clipId" element={<PublishClipPage />} />
            <Route path="/project/:id/publish" element={<PublishListPage />} />
            <Route path="/project/:id" element={<ProjectDetailPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/settings/system" element={<SettingsPage />} />
            <Route path="/settings/project" element={<SettingsPage />} />
          </Routes>
        </Content>
        </Layout>
      </WorkspaceShell>
    </UpdateProvider>
  )
}

export default App
