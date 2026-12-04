import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { MotionConfig } from 'motion/react'
import '@fontsource-variable/bricolage-grotesque'
import './styles/global.css'
import Home from './pages/Home'
import Robot from './pages/Robot'
import Verify from './pages/Verify'
import Reception from './pages/Reception'
import Lab from './pages/Lab'
import Guests from './pages/Guests'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Robot />} />
          <Route path="/home" element={<Home />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/reception" element={<Reception />} />
          <Route path="/lab" element={<Lab />} />
          <Route path="/guests" element={<Guests />} />
          <Route path="*" element={<Robot />} />
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  </StrictMode>,
)
