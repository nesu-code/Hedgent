import { Routes, Route } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import StatusPage from './pages/StatusPage';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/proof/:seriesId" element={<StatusPage kind="proof" />} />
      <Route path="/books" element={<StatusPage kind="books" />} />
      <Route path="*" element={<StatusPage kind="not-found" />} />
    </Routes>
  );
}
