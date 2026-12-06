import { useEffect, type RefObject } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

declare global {
  interface Window {
    entranceFallback?: number;
  }
}

/**
 * Orchestrates the above-the-fold GSAP entrance timeline and below-the-fold
 * ScrollTrigger reveals, scoped to `containerRef` and skipped cleanly when
 * `prefers-reduced-motion: reduce` is active.
 */
export function useGsapChoreography(
  containerRef: RefObject<HTMLElement | null>,
  mobileQuery: string
): void {
  useEffect(() => {
    const scope = containerRef.current;
    if (!scope) return;

    const html = document.documentElement;
    const mobile = window.matchMedia(mobileQuery);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    if (reduced.matches) {
      html.classList.remove('entrance-pending');
      window.clearTimeout(window.entranceFallback);
      return;
    }

    let ctx: gsap.Context | null = null;
    let rafId = 0;

    function initAnimations() {
      rafId = requestAnimationFrame(() => {
        if (!scope) return;

        ctx = gsap.context(() => {
          const isMobile = mobile.matches;
          const rise = isMobile ? 6 : 10;

          if (html.classList.contains('entrance-pending')) {
            const tl = gsap.timeline({
              defaults: { ease: 'power3.out' },
              onComplete: () => {
                html.classList.remove('entrance-pending');
                window.clearTimeout(window.entranceFallback);
              },
            });

            tl.fromTo(
              '.logo',
              { opacity: 0 },
              { opacity: 1, duration: 0.42, clearProps: 'opacity' },
              0.04
            )
              .fromTo(
                isMobile ? '.menu-toggle' : '.nav',
                { opacity: 0 },
                { opacity: 1, duration: isMobile ? 0.36 : 0.42, clearProps: 'opacity' },
                0.1
              );

            if (!isMobile) {
              tl.fromTo(
                '.btn-call',
                { opacity: 0 },
                { opacity: 1, duration: 0.42, clearProps: 'opacity' },
                0.18
              );
            }

            tl.fromTo(
              '.side',
              { opacity: 0 },
              { opacity: 1, duration: 0.42, clearProps: 'opacity' },
              0.22
            )
              .fromTo(
                '.heading-line-inner',
                { yPercent: 105 },
                { yPercent: 0, duration: 0.72, stagger: 0.11, clearProps: 'transform' },
                0.18
              )
              .fromTo(
                '.hero p',
                { opacity: 0, y: rise },
                { opacity: 1, y: 0, duration: 0.5, clearProps: 'opacity,transform' },
                0.52
              )
              .fromTo(
                ['.btn--primary', '.btn--ghost', '.stats'],
                { opacity: 0, y: rise },
                { opacity: 1, y: 0, duration: 0.48, stagger: 0.08, clearProps: 'opacity,transform' },
                0.68
              )
              .fromTo(
                '.card',
                { clipPath: 'inset(0 0 100% 0 round 16px)' },
                {
                  clipPath: 'inset(0 0 0% 0 round 16px)',
                  duration: 0.76,
                  stagger: 0.1,
                  clearProps: 'clipPath',
                },
                0.72
              )
              .fromTo(
                '.meta, .motion-control',
                { opacity: 0 },
                { opacity: 1, duration: 0.36, clearProps: 'opacity' },
                1.05
              );

            // Clear CSS hold as soon as GSAP owns initial keyframes.
            html.classList.remove('entrance-pending');
            window.clearTimeout(window.entranceFallback);
          }

          // Scroll-triggered reveals for below-the-fold blueprint bands.
          gsap.utils.toArray<HTMLElement>('.band').forEach((band) => {
            const header = band.querySelector('.section-head');
            if (header) {
              gsap.from(header, {
                opacity: 0,
                y: 14,
                duration: 0.48,
                ease: 'power3.out',
                clearProps: 'opacity,transform',
                scrollTrigger: {
                  trigger: band,
                  start: 'top 90%',
                  once: true,
                },
              });
            }
          });

          gsap.from('.pipeline-card', {
            opacity: 0,
            y: 16,
            duration: 0.46,
            stagger: 0.07,
            ease: 'power3.out',
            clearProps: 'opacity,transform',
            scrollTrigger: {
              trigger: '.pipeline-grid',
              start: 'top 88%',
              once: true,
            },
          });

          gsap.from('.payoff-shell', {
            opacity: 0,
            y: 16,
            duration: 0.5,
            ease: 'power3.out',
            clearProps: 'opacity,transform',
            scrollTrigger: {
              trigger: '.payoff-shell',
              start: 'top 88%',
              once: true,
            },
          });

          gsap.from('.capability-card', {
            opacity: 0,
            y: 14,
            duration: 0.44,
            stagger: 0.07,
            ease: 'power3.out',
            clearProps: 'opacity,transform',
            scrollTrigger: {
              trigger: '.capability-grid',
              start: 'top 88%',
              once: true,
            },
          });

          gsap.from('.closing-inner', {
            opacity: 0,
            y: 14,
            duration: 0.46,
            ease: 'power3.out',
            clearProps: 'opacity,transform',
            scrollTrigger: {
              trigger: '.band--closing',
              start: 'top 92%',
              once: true,
            },
          });
        }, scope);
      });
    }

    if (document.readyState === 'complete') {
      initAnimations();
    } else {
      window.addEventListener('load', initAnimations, { once: true });
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('load', initAnimations);
      ctx?.revert();
    };
  }, [containerRef, mobileQuery]);
}
