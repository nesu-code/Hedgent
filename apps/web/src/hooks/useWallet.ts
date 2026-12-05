import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPublicClient, createWalletClient, custom, http, type Address, type EIP1193Provider } from 'viem';
import { CHAIN, RPC_URL } from '../lib/chain';

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export const publicClient = createPublicClient({ chain: CHAIN, transport: http(RPC_URL) });

const CHAIN_HEX = `0x${CHAIN.id.toString(16)}`;

/**
 * Injected-wallet session (MetaMask or any EIP-1193 wallet). Keys stay in the
 * wallet; this hook only reads the account and asks the wallet to sign.
 */
export function useWallet() {
  const provider = typeof window === 'undefined' ? undefined : window.ethereum;
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!provider) return;
    const onAccounts = (accounts: string[]) => setAccount((accounts[0] as Address | undefined) ?? null);
    const onChain = (id: string) => setChainId(Number(id));
    void provider.request({ method: 'eth_accounts' }).then(onAccounts);
    void provider.request({ method: 'eth_chainId' }).then(onChain);
    provider.on('accountsChanged', onAccounts);
    provider.on('chainChanged', onChain);
    return () => {
      provider.removeListener('accountsChanged', onAccounts);
      provider.removeListener('chainChanged', onChain);
    };
  }, [provider]);

  const switchChain = useCallback(async () => {
    if (!provider) return;
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN_HEX }] });
    } catch {
      // Unknown chain in the wallet: add it, which also switches.
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: CHAIN_HEX,
          chainName: 'Hedera Testnet',
          nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 },
          rpcUrls: [RPC_URL],
          blockExplorerUrls: ['https://hashscan.io/testnet'],
        }],
      });
    }
  }, [provider]);

  const connect = useCallback(async () => {
    setError(null);
    if (!provider) {
      setError('No browser wallet found. Install MetaMask, then reload.');
      return;
    }
    try {
      const [first] = await provider.request({ method: 'eth_requestAccounts' });
      setAccount((first as Address | undefined) ?? null);
      await switchChain();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wallet connection was rejected.');
    }
  }, [provider, switchChain]);

  const walletClient = useMemo(
    () => (provider && account ? createWalletClient({ account, chain: CHAIN, transport: custom(provider) }) : null),
    [provider, account],
  );

  return {
    hasProvider: !!provider,
    account,
    wrongChain: account !== null && chainId !== CHAIN.id,
    walletClient,
    error,
    connect,
    switchChain,
  };
}

export type Wallet = ReturnType<typeof useWallet>;
