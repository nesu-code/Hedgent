import { MotionConfig } from 'framer-motion';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import Dashboard from './pages/Dashboard';
import Docs from './pages/Docs';
import Markets from './pages/Markets';
import Trade from './pages/Trade';
import Try from './pages/Try';

/** The old per-market page is gone: its links land on the trade screen. */
function MarketRedirect() {
  const { address = '' } = useParams();
  return <Navigate to={`/app?market=${address}`} replace />;
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/app" element={<Trade />} />
        <Route path="/try" element={<Try />} />
        <Route path="/markets" element={<Markets />} />
        <Route path="/markets/:address" element={<MarketRedirect />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/console" element={<Dashboard />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </MotionConfig>
  );
}
