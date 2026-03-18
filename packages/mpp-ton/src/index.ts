/**
 * @tesserae/mpp-ton — TON blockchain payment method for MPP
 *
 * Defines the `ton` payment method that enables AI agents to pay for
 * services using TON native coins or Jettons (like USDT on TON).
 *
 * @example
 * ```ts
 * import { ton } from '@tesserae/mpp-ton'
 * ```
 */

import { Method, z } from 'mppx'

/**
 * TON payment method definition for MPP.
 *
 * Request params describe what the server wants:
 * - amount: in nanoTON (1 TON = 1_000_000_000 nanoTON)
 * - recipient: TON wallet address (raw or friendly format)
 * - jetton: optional Jetton master address for token payments
 * - network: mainnet or testnet (default: testnet)
 * - memo: optional payment memo/comment
 *
 * Credential payload is what the client provides as proof of payment:
 * - txHash: transaction hash on TON blockchain
 * - boc: signed BOC (bag of cells) for pull mode
 * - lt: logical time of the transaction
 * - senderAddress: the sender's wallet address (for verification)
 */
export const ton = Method.from({
  intent: 'charge',
  name: 'ton',
  schema: {
    request: z.object({
      /** Amount in nanoTON (1 TON = 1e9 nanoTON) */
      amount: z.string(),
      /** TON wallet address (raw or friendly) */
      recipient: z.string(),
      /** Jetton master address for token payments */
      jetton: z.optional(z.string()),
      /** Network: mainnet or testnet */
      network: z.optional(z.enum(['mainnet', 'testnet'])),
      /** Payment memo/comment */
      memo: z.optional(z.string()),
    }),
    credential: {
      payload: z.object({
        /** Transaction hash on TON */
        txHash: z.string(),
        /** Signed BOC for pull mode */
        boc: z.optional(z.string()),
        /** Logical time of the transaction */
        lt: z.optional(z.string()),
        /** Sender wallet address for verification */
        senderAddress: z.string(),
      }),
    },
  },
})

// Re-export types and utilities
export type { TonClientConfig, TonServerConfig, VerificationResult } from './types.js'
export { TonApi } from './ton-api.js'

// Constants
export const TON_DECIMALS = 9
export const NANOTON_PER_TON = 1_000_000_000n

/** Convert TON to nanoTON string */
export function tonToNano(ton: number | string): string {
  const parts = String(ton).split('.')
  const whole = BigInt(parts[0] ?? '0') * NANOTON_PER_TON
  if (parts[1]) {
    const frac = parts[1].padEnd(9, '0').slice(0, 9)
    return (whole + BigInt(frac)).toString()
  }
  return whole.toString()
}

/** Convert nanoTON string to TON string */
export function nanoToTon(nano: string | bigint): string {
  const n = BigInt(nano)
  const whole = n / NANOTON_PER_TON
  const frac = n % NANOTON_PER_TON
  if (frac === 0n) return whole.toString()
  return `${whole}.${frac.toString().padStart(9, '0').replace(/0+$/, '')}`
}
