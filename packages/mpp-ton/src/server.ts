/**
 * @tesserae/mpp-ton/server — Server-side TON payment verification
 *
 * Verifies TON transactions on-chain when a client presents
 * a payment credential.
 *
 * @example
 * ```ts
 * import { tonCharge } from '@tesserae/mpp-ton/server'
 * import { Mppx } from 'mppx/server'
 *
 * const mppx = Mppx.create({
 *   methods: [
 *     tonCharge({
 *       recipient: 'EQD...',
 *       network: 'testnet',
 *     }),
 *   ],
 * })
 * ```
 */

import { Method, Receipt } from 'mppx'
import { ton } from './index.js'
import { TonApi } from './ton-api.js'
import type { TonServerConfig } from './types.js'

/**
 * Create a TON server payment method for MPP.
 *
 * When a client presents a credential, this method:
 * 1. Extracts the tx hash and sender address from the credential
 * 2. Queries the TON blockchain for the transaction
 * 3. Verifies: correct recipient, correct amount, recent enough
 * 4. Returns a Receipt on success
 */
export function tonCharge(config: TonServerConfig) {
  const network = config.network ?? 'testnet'
  const maxTxAge = config.maxTxAge ?? 300 // 5 minutes

  const api = new TonApi({
    network,
    apiKey: config.apiKey,
    endpoint: config.endpoint,
  })

  return Method.toServer(ton, {
    defaults: {
      recipient: config.recipient,
      network,
    },

    async verify({ credential, request }) {
      const payload = credential.payload as {
        txHash: string
        boc?: string
        lt?: string
        senderAddress: string
      }

      const { txHash, senderAddress, lt, boc } = payload
      const expectedAmount = (request as any).amount as string
      const expectedRecipient = config.recipient

      if (!txHash) {
        throw new Error('Missing txHash in credential payload')
      }
      if (!senderAddress) {
        throw new Error('Missing senderAddress in credential payload')
      }

      // If BOC is provided (pull mode), broadcast it first
      if (boc) {
        try {
          await api.sendBoc(boc)
          // Wait for it to be processed
          await new Promise(resolve => setTimeout(resolve, 5000))
        } catch (err: any) {
          // May already be broadcasted — continue to verify
          console.warn('BOC broadcast warning:', err.message)
        }
      }

      // Verify the transaction on-chain
      const result = await api.verifyTransactionByHash({
        txHash,
        lt,
        senderAddress,
        expectedRecipient,
        expectedAmount,
        maxAge: maxTxAge,
      })

      if (!result.valid) {
        // If direct hash lookup failed, try scanning recipient's recent transactions
        const fallback = await api.verifyTransfer({
          address: expectedRecipient,
          expectedRecipient,
          expectedAmount,
          maxAge: maxTxAge,
        })

        if (!fallback.valid) {
          throw new Error(
            `Payment verification failed: ${result.error ?? fallback.error ?? 'Unknown error'}. ` +
            `Expected ${expectedAmount} nanoTON to ${expectedRecipient} on ${network}.`
          )
        }

        return Receipt.from({
          method: 'ton',
          reference: fallback.txHash,
          status: 'success',
          timestamp: new Date(fallback.timestamp * 1000).toISOString(),
        })
      }

      return Receipt.from({
        method: 'ton',
        reference: result.txHash,
        status: 'success',
        timestamp: new Date(result.timestamp * 1000).toISOString(),
      })
    },
  })
}

// Re-export for convenience
export { ton } from './index.js'
