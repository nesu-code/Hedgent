import { useCallback, useState } from 'react';
import type { Hash } from 'viem';
import { publicClient } from './useWallet';

export type TxState =
  | { phase: 'idle' }
  | { phase: 'signing'; label: string }
  | { phase: 'pending'; label: string; hash: Hash }
  | { phase: 'confirmed'; label: string; hash: Hash }
  | { phase: 'failed'; label: string; message: string; hash?: Hash };

function shortError(err: unknown): string {
  const message = err instanceof Error ? (err as { shortMessage?: string }).shortMessage ?? err.message : String(err);
  if (/user (rejected|denied)/i.test(message)) return 'Rejected in wallet.';
  return message.split('\n')[0].slice(0, 180);
}

/** Run wallet transactions one at a time and track sign → pending → confirmed/failed. */
export function useTx() {
  const [state, setState] = useState<TxState>({ phase: 'idle' });

  const run = useCallback(async (label: string, send: () => Promise<Hash>): Promise<boolean> => {
    setState({ phase: 'signing', label });
    let hash: Hash | undefined;
    try {
      hash = await send();
      setState({ phase: 'pending', label, hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error('Transaction reverted on chain.');
      setState({ phase: 'confirmed', label, hash });
      return true;
    } catch (err) {
      setState({ phase: 'failed', label, message: shortError(err), hash });
      return false;
    }
  }, []);

  return { state, run, busy: state.phase === 'signing' || state.phase === 'pending', reset: () => setState({ phase: 'idle' }) };
}
