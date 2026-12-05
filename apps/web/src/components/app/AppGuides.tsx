/** Landing-page guide grid for the app: dashed rails, '+' crosses where they meet the header rule, vertical caption. Decorative; hidden on narrow screens. */
export default function AppGuides({ caption = '// Hedera testnet' }: { caption?: string }) {
  return (
    <div className="ag" aria-hidden="true">
      <span className="ag-line ag-line--l" />
      <span className="ag-line ag-line--r" />
      <span className="ag-side">{caption}</span>
    </div>
  );
}
