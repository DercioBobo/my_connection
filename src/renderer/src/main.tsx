import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './index.css'
import { bootstrapApp } from './store/app'
import { initCommandHistory } from './store/commandHistory'
import { initPromptEvents } from './store/prompts'
import { initSessionEvents } from './store/sessions'
import { initEditEvents, initTransferEvents } from './store/transfers'

// Dropping files outside the SFTP panel must never navigate the window.
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', (e) => e.preventDefault())

initSessionEvents()
initPromptEvents()
initTransferEvents()
initEditEvents()
initCommandHistory()

void bootstrapApp().then(() => {
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
})
