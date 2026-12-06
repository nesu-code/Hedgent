import ArtboardGuides from '../components/layout/ArtboardGuides';
import SiteFooter from '../components/layout/SiteFooter';
import SiteHeader from '../components/layout/SiteHeader';
import AgentStrip from '../components/landing/AgentStrip';
import FinalCta from '../components/landing/FinalCta';
import Hero from '../components/landing/Hero';
import ProofBar from '../components/landing/ProofBar';
import Steps from '../components/landing/Steps';
import { useLandingData } from '../components/landing/useLandingData';
import '../styles/landing.css';

export default function LandingPage() {
  const data = useLandingData();
  return (
    <div className="lp">
      <ArtboardGuides />
      <SiteHeader />
      <Hero data={data} />
      <Steps />
      <AgentStrip runs={data.runs} status={data.runsStatus} />
      <ProofBar readings={data.readings} fills={data.fills} />
      <FinalCta />
      <SiteFooter />
    </div>
  );
}
