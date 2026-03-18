/**
 * @tesserae/mpp-ton - Shared types
 *
 * Types for TON blockchain payment method integration with MPP.
 */

/** Configuration for the TON client payment method */
export interface TonClientConfig {
  /** Wallet mnemonic (24 words) */
  mnemonic?: string[]
  /** Or provide the secret key directly (64 bytes hex) */
  secretKey?: string
  /** TON network to use */
  network?: 'mainnet' | 'testnet'
  /** TON Center API key (optional, increases rate limits) */
  apiKey?: string
  /** Custom TON Center API endpoint */
  endpoint?: string
}

/** Configuration for the TON server verification */
export interface TonServerConfig {
  /** Expected recipient wallet address */
  recipient: string
  /** TON network to verify on */
  network?: 'mainnet' | 'testnet'
  /** TON Center API key (optional, increases rate limits) */
  apiKey?: string
  /** Custom TON Center API endpoint */
  endpoint?: string
  /** Maximum age of transaction in seconds (default: 300 = 5 min) */
  maxTxAge?: number
}

/** TON transaction info returned from API */
export interface TonTransaction {
  hash: string
  lt: string
  utime: number
  fee: string
  inMsg?: {
    source: string
    destination: string
    value: string
    message?: string
    body?: string
  }
  outMsgs?: Array<{
    source: string
    destination: string
    value: string
    message?: string
    body?: string
  }>
}

/** Jetton transfer info */
export interface JettonTransfer {
  queryId: string
  amount: string
  source: string
  destination: string
  jettonMaster: string
  transactionHash: string
}

/** Result of a TON transaction verification */
export interface VerificationResult {
  valid: boolean
  txHash: string
  amount: string
  sender: string
  recipient: string
  timestamp: number
  error?: string
}
