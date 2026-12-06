import { useCallback, useEffect, useRef, useState } from 'react';
import UseWithAgent from '../components/agent/UseWithAgent';
import ArtboardGuides from '../components/layout/ArtboardGuides';
import SiteFooter from '../components/layout/SiteFooter';
import SiteHeader from '../components/layout/SiteHeader';
import InfoPanel from '../components/panels/InfoPanel';
import AgentStrip from '../components/landing/AgentStrip';
import FinalCta from '../components/landing/FinalCta';
import ProofBar from '../components/landing/ProofBar';
import Steps from '../components/landing/Steps';
import { useLandingData } from '../components/landing/useLandingData';
import HeroSection from '../components/sections/HeroSection';
import VideoShowcase from '../components/sections/VideoShowcase';
import { isPanelId, type PanelId } from '../data/landingContent';
import { useGsapChoreography } from '../hooks/useGsapChoreography';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useMobileMenu } from '../hooks/useMobileMenu';
import '../styles/landing.css';

const MOBILE_QUERY = '(max-width: 619.98px)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export default function LandingPage() {
  const data = useLandingData();
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [activePanel, setActivePanel] = useState<PanelId | null>(() => {
    if (typeof window === 'undefined') return null;
    const hash = window.location.hash.slice(1);
    return isPanelId(hash) ? hash : null;
  });

  const frameRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);

  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const motionPaused = manuallyPaused || reducedMotion;

  const { menuOpen, isMobile, closeMenu, toggleMenu } = useMobileMenu({
    mobileQuery: MOBILE_QUERY,
    toggleRef,
    menuRef,
  });

  useGsapChoreography(frameRef, MOBILE_QUERY);

  useEffect(() => {
    if (reducedMotion) {
      document.getAnimations().forEach((animation) => animation.finish());
    }
  }, [reducedMotion]);

  const handleOpenPanel = useCallback(
    (panel: PanelId, trigger: HTMLElement) => {
      lastTriggerRef.current = trigger;
      closeMenu();
      setActivePanel(panel);
    },
    [closeMenu]
  );

  const handleClosePanel = useCallback(() => {
    setActivePanel(null);
    const trigger = lastTriggerRef.current;
    if (trigger && isMobile && menuRef.current?.contains(trigger)) {
      toggleRef.current?.focus();
    } else {
      trigger?.focus();
    }
  }, [isMobile]);

  const handleToggleMotion = useCallback(() => {
    if (!reducedMotion) {
      setManuallyPaused((prev) => !prev);
    }
  }, [reducedMotion]);

  return (
    <>
      <div ref={frameRef} className={`frame${menuOpen ? ' menu-open' : ''}`} id="frame">
        <ArtboardGuides />

        <div className="fold">
          <SiteHeader
            menuOpen={menuOpen}
            menuRef={menuRef}
            toggleRef={toggleRef}
            onToggleMenu={toggleMenu}
            onOpenPanel={handleOpenPanel}
          />

          <HeroSection inert={menuOpen} onOpenPanel={handleOpenPanel} />

          <VideoShowcase paused={motionPaused} inert={menuOpen} />
        </div>

        <div className="sections">
          {/* Compact live sections: short headlines, real data, no paragraphs. */}
          <div className="lp lp-embed" inert={menuOpen}>
            <Steps />
            <AgentStrip runs={data.runs} status={data.runsStatus} />
            <section className="lp-section lp-agent" aria-label="Use Hedgent with your agent">
              <UseWithAgent />
            </section>
            <ProofBar readings={data.readings} fills={data.fills} />
            <FinalCta />
          </div>
        </div>

        <SiteFooter
          motionPaused={motionPaused}
          reducedMotion={reducedMotion}
          inert={menuOpen}
          onToggleMotion={handleToggleMotion}
        />
      </div>

      <InfoPanel activePanel={activePanel} onClose={handleClosePanel} />
    </>
  );
}
