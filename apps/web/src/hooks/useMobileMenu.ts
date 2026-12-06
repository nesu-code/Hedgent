import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useMediaQuery } from './useMediaQuery';

interface UseMobileMenuOptions {
  mobileQuery: string;
  toggleRef: RefObject<HTMLButtonElement | null>;
  menuRef: RefObject<HTMLElement | null>;
}

/**
 * Manages mobile navigation drawer state, body scroll locking,
 * Escape/Tab focus trapping, and breakpoint auto-close.
 */
export function useMobileMenu({ mobileQuery, toggleRef, menuRef }: UseMobileMenuOptions) {
  const [menuOpen, setMenuOpen] = useState(false);
  const isMobile = useMediaQuery(mobileQuery);
  const keyboardOpenedRef = useRef(false);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const toggleMenu = useCallback((openedByKeyboard: boolean) => {
    keyboardOpenedRef.current = openedByKeyboard;
    setMenuOpen((prev) => !prev);
  }, []);

  // Auto-close drawer when leaving the mobile viewport.
  useEffect(() => {
    if (!isMobile) {
      setMenuOpen(false);
    }
  }, [isMobile]);

  // Lock <html> scroll and move focus into the drawer when opened via keyboard.
  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle('menu-lock', menuOpen);

    let rafId = 0;
    if (menuOpen && keyboardOpenedRef.current) {
      rafId = requestAnimationFrame(() => {
        menuRef.current?.querySelector('a')?.focus();
      });
    }
    keyboardOpenedRef.current = false;

    return () => {
      cancelAnimationFrame(rafId);
      html.classList.remove('menu-lock');
    };
  }, [menuOpen, menuRef]);

  // Trap Tab focus inside [toggle, ...links] and close on Escape.
  useEffect(() => {
    if (!menuOpen) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        toggleRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab') return;

      const toggle = toggleRef.current;
      const menu = menuRef.current;
      if (!toggle || !menu) return;

      const focusables = [toggle, ...Array.from(menu.querySelectorAll('a'))];
      const currentIndex = focusables.indexOf(
        document.activeElement as HTMLAnchorElement | HTMLButtonElement
      );
      const delta = event.shiftKey ? -1 : 1;
      const nextIndex = (currentIndex + delta + focusables.length) % focusables.length;

      event.preventDefault();
      focusables[nextIndex]?.focus();
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, menuRef, toggleRef]);

  return { menuOpen, isMobile, closeMenu, toggleMenu };
}
