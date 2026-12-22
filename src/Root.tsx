import App from './App'
import { AiSettingsDialog } from './components/AiSettings'
import { WorkspaceTabs } from './components/WorkspaceTabs'
import { useWorkspaces } from './lib/workspaces'

/** Workspace tabs across the top; the app below is remounted per workspace, so nothing carries over between tabs. */
export default function Root() {
  const ws = useWorkspaces()
  return (
    <div className="shell">
      <WorkspaceTabs
        open={ws.open}
        closed={ws.closed}
        activeId={ws.activeId}
        renaming={ws.renaming}
        onRenamed={ws.doneRenaming}
        onSwitch={ws.switchTo}
        onCreate={ws.create}
        onClose={ws.close}
        onReopen={ws.reopen}
        onRename={ws.rename}
        onRemove={ws.remove}
      />
      <App key={ws.activeId} workspaceId={ws.activeId} />
      <AiSettingsDialog />
    </div>
  )
}
