import { useCallback, useEffect, useRef, useState } from 'react';
import ArtboardGuides from '../components/layout/ArtboardGuides';
import SiteFooter from '../components/layout/SiteFooter';
import SiteHeader from '../components/layout/SiteHeader';
import InfoPanel from '../components/panels/InfoPanel';
import ArchitectureSection from '../components/sections/ArchitectureSection';
import ClosingCtaSection from '../components/sections/ClosingCtaSection';
import HeroSection from '../components/sections/HeroSection';
import PayoffExplorerSection from '../components/sections/PayoffExplorerSection';
import ProtocolSpecsSection from '../components/sections/ProtocolSpecsSection';
import VideoShowcase from '../components/sections/VideoShowcase';
import { isPanelId, type PanelId } from '../data/landingContent';
import { useGsapChoreography } from '../hooks/useGsapChoreography';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useMobileMenu } from '../hooks/useMobileMenu';

const MOBILE_QUERY = '(max-width: 619.98px)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export default function LandingPage() {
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
          <ArchitectureSection inert={menuOpen} onOpenPanel={handleOpenPanel} />

          <PayoffExplorerSection inert={menuOpen} onOpenPanel={handleOpenPanel} />

          <ProtocolSpecsSection inert={menuOpen} />

          <ClosingCtaSection inert={menuOpen} onOpenPanel={handleOpenPanel} />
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
