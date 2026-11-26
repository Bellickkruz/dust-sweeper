// Low-fee chains only. Ethereum mainnet is deliberately left out: its gas would eat the dust.
export const SOLANA = "solana";

export const CHAINS = {
  solana: {
    key: "solana",
    name: "Solana",
    kind: "solana",
    lifiId: "1151111081099710",
    rpc: "https://api.mainnet-beta.solana.com",
    usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    explorer: "https://solscan.io/token/",
  },
  base: {
    key: "base",
    name: "Base",
    kind: "evm",
    chainId: 8453,
    lifiId: "8453",
    rpc: "https://mainnet.base.org",
    blockscout: "https://base.blockscout.com",
    usdc: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    explorer: "https://basescan.org/token/",
  },
  arbitrum: {
    key: "arbitrum",
    name: "Arbitrum",
    kind: "evm",
    chainId: 42161,
    lifiId: "42161",
    rpc: "https://arb1.arbitrum.io/rpc",
    blockscout: "https://arbitrum.blockscout.com",
    usdc: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
    explorer: "https://arbiscan.io/token/",
  },
  optimism: {
    key: "optimism",
    name: "Optimism",
    kind: "evm",
    chainId: 10,
    lifiId: "10",
    rpc: "https://mainnet.optimism.io",
    blockscout: "https://optimism.blockscout.com",
    usdc: "0x0b2c639c533813f4aa9d7837caf62653d097ff85",
    explorer: "https://optimistic.etherscan.io/token/",
  },
  polygon: {
    key: "polygon",
    name: "Polygon",
    kind: "evm",
    chainId: 137,
    lifiId: "137",
    rpc: "https://polygon-rpc.com",
    blockscout: "https://polygon.blockscout.com",
    usdc: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
    explorer: "https://polygonscan.com/token/",
  },
};

export const CHAIN_KEYS = Object.keys(CHAINS);
export const EVM_KEYS = CHAIN_KEYS.filter((k) => CHAINS[k].kind === "evm");

export const isEvmAddress = (s) => typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s);
export const isSolanaAddress = (s) => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

export function chainsFor(address) {
  if (isEvmAddress(address)) return EVM_KEYS;
  if (isSolanaAddress(address)) return [SOLANA];
  return [];
}
