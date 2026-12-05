import { MotionConfig } from 'framer-motion';
import { Navigate, Route, Routes } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import Dashboard from './pages/Dashboard';
import Docs from './pages/Docs';
import MarketDetail from './pages/MarketDetail';
import Markets from './pages/Markets';
import Trade from './pages/Trade';

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/app" element={<Trade />} />
        <Route path="/markets" element={<Markets />} />
        <Route path="/markets/:address" element={<MarketDetail />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/console" element={<Dashboard />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </MotionConfig>
  );
}
