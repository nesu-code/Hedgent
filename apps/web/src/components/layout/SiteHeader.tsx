import type { MouseEvent, RefObject } from 'react';
import { PRODUCT_NAME } from '@hedgent/shared';
import { NAV_ITEMS, type PanelId } from '../../data/landingContent';

interface SiteHeaderProps {
  menuOpen: boolean;
  menuRef: RefObject<HTMLElement | null>;
  toggleRef: RefObject<HTMLButtonElement | null>;
  onToggleMenu: (openedByKeyboard: boolean) => void;
  onOpenPanel: (panel: PanelId, trigger: HTMLElement) => void;
}

export default function SiteHeader({
  menuOpen,
  menuRef,
  toggleRef,
  onToggleMenu,
  onOpenPanel,
}: SiteHeaderProps) {
  function handleNavClick(event: MouseEvent<HTMLAnchorElement>, panel: PanelId) {
    event.preventDefault();
    onOpenPanel(panel, event.currentTarget);
  }

  return (
    <header className="header">
      <a className="logo" href="./" aria-label={`${PRODUCT_NAME} home`}>
        {PRODUCT_NAME}
      </a>

      <nav ref={menuRef} className="menu" id="menu" aria-label="Primary">
        <ul className="nav">
          {NAV_ITEMS.map((item) => (
            <li key={item.id}>
              <a href={item.href} onClick={(event) => handleNavClick(event, item.id)}>
                {item.label}
              </a>
            </li>
          ))}
        </ul>
        <a
          className="btn-call dash-box"
          href="/app"
        >
          Open App
        </a>
      </nav>

      <button
        ref={toggleRef}
        className="menu-toggle dash-box"
        type="button"
        aria-controls="menu"
        aria-expanded={menuOpen}
        onClick={(event) => onToggleMenu(event.detail === 0)}
      >
        <span className="bars" aria-hidden="true" />
        <span className="sr-only">{menuOpen ? 'Close menu' : 'Menu'}</span>
      </button>
    </header>
  );
}
