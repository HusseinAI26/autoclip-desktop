// Standalone development fixture. Not imported by the production application.
import React from 'react'
import { createRoot } from 'react-dom/client'
import EditorPanels from './EditorPanels'
import './workspace.css'

createRoot(document.getElementById('root')!).render(<React.StrictMode><EditorPanels
  labels={{ tools: 'Tools', preview: 'Preview', properties: 'Properties', timeline: 'Timeline', reset: 'Reset layout', resize: 'Resize', storageError: 'Layout could not be saved on this device.' }}
  left={<p>Layout test — tools slot</p>}
  preview={<div style={{ aspectRatio: '9 / 16', height: '80%', maxWidth: '100%', background: '#242c33', display: 'grid', placeItems: 'center' }}>Preview slot</div>}
  right={<p>Layout test — properties slot</p>}
  timeline={<p>Layout test — timeline slot</p>}
/></React.StrictMode>)

// Expose measured fixture geometry to the read-only browser capture, not the app.
void document.fonts.ready.then(() => requestAnimationFrame(() => {
  const preview = document.querySelector('.ac-editor-preview')
  const panels = document.querySelector('.ac-editor-panels')
  document.documentElement.dataset.m03Metrics = JSON.stringify({
    viewportWidth: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    previewWidth: preview?.getBoundingClientRect().width,
    panelHeight: panels?.getBoundingClientRect().height,
    viewportHeight: innerHeight,
    interLoaded: document.fonts.check('14px Inter'),
  })
}))
