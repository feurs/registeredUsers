import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { MotionConfig } from 'motion/react'
import '@fontsource-variable/bricolage-grotesque'
import './styles/global.css'
import Home from './pages/Home'
import Verify from './pages/Verify'
import Reception from './pages/Reception'
import Lab from './pages/Lab'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/reception" element={<Reception />} />
          <Route path="/lab" element={<Lab />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  </StrictMode>,
)
