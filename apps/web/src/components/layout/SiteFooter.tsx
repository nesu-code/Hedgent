import { PRODUCT_NAME } from '@hedgent/shared';

export default function SiteFooter() {
  return (
    <footer className="lp-foot">
      <span>{PRODUCT_NAME} · ETHGlobal · Testnet</span>
      <a href="https://hedera.com/" target="_blank" rel="noopener noreferrer">Built on Hedera ↗</a>
    </footer>
  );
}
