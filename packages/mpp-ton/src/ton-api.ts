/**
 * @tesserae/mpp-ton - TON Blockchain API helpers
 *
 * Wraps TON Center API v2 for transaction verification and broadcasting.
 */

import type { TonTransaction, JettonTransfer, VerificationResult } from './types.js'

const ENDPOINTS = {
  mainnet: 'https://toncenter.com/api/v2',
  testnet: 'https://testnet.toncenter.com/api/v2',
} as const

export class TonApi {
  private endpoint: string
  private apiKey?: string

  constructor(options: {
    network?: 'mainnet' | 'testnet'
    endpoint?: string
    apiKey?: string
  } = {}) {
    this.endpoint = options.endpoint ?? ENDPOINTS[options.network ?? 'testnet']
    this.apiKey = options.apiKey
  }

  private async request<T>(method: string, params: Record<string, string> = {}): Promise<T> {
    const url = new URL(`${this.endpoint}/${method}`)
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value)
    }
    if (this.apiKey) {
      url.searchParams.set('api_key', this.apiKey)
    }

    const response = await fetch(url.toString())
    if (!response.ok) {
      throw new Error(`TON API error: ${response.status} ${response.statusText}`)
    }

    const data = await response.json() as { ok: boolean; result: T; error?: string }
    if (!data.ok) {
      throw new Error(`TON API error: ${data.error ?? 'Unknown error'}`)
    }

    return data.result
  }

  /** Get transaction by hash */
  async getTransaction(hash: string): Promise<TonTransaction | null> {
    try {
      // TON Center v2 requires looking up transactions differently
      // We use getTransactions on the hash by looking up via message hash
      const result = await this.request<any>('getTransactions', {
        hash,
        limit: '1',
      })
      if (Array.isArray(result) && result.length > 0) {
        return this.normalizeTx(result[0])
      }
      return null
    } catch {
      return null
    }
  }

  /** Get recent transactions for an address */
  async getTransactions(address: string, limit = 10): Promise<TonTransaction[]> {
    const result = await this.request<any[]>('getTransactions', {
      address,
      limit: String(limit),
    })
    return (result ?? []).map((tx: any) => this.normalizeTx(tx))
  }

  /** Send a signed BOC (bag of cells) to the network */
  async sendBoc(boc: string): Promise<{ hash: string }> {
    const url = new URL(`${this.endpoint}/sendBoc`)
    if (this.apiKey) {
      url.searchParams.set('api_key', this.apiKey)
    }

    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ boc }),
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Failed to send BOC: ${response.status} ${text}`)
    }

    const data = await response.json() as { ok: boolean; result: { hash: string }; error?: string }
    if (!data.ok) {
      throw new Error(`Failed to send BOC: ${data.error ?? 'Unknown error'}`)
    }

    return data.result
  }

  /** Get wallet balance in nanoTON */
  async getBalance(address: string): Promise<string> {
    const result = await this.request<string>('getAddressBalance', { address })
    return result
  }

  /** Verify a TON native transfer */
  async verifyTransfer(params: {
    address: string
    expectedRecipient: string
    expectedAmount: string
    maxAge: number
    jetton?: string
  }): Promise<VerificationResult> {
    const txs = await this.getTransactions(params.address, 20)
    const now = Math.floor(Date.now() / 1000)

    for (const tx of txs) {
      // Check age
      if (now - tx.utime > params.maxAge) continue

      if (params.jetton) {
        // For Jetton transfers, check out_msgs for the jetton wallet transfer
        // This is simplified — production would decode the Jetton transfer message
        continue
      }

      // Check native TON transfer via in_msg
      if (tx.inMsg) {
        const dest = tx.inMsg.destination?.toLowerCase()
        const expectedDest = params.expectedRecipient.toLowerCase()

        if (dest === expectedDest) {
          const value = BigInt(tx.inMsg.value ?? '0')
          const expected = BigInt(params.expectedAmount)

          if (value >= expected) {
            return {
              valid: true,
              txHash: tx.hash,
              amount: tx.inMsg.value,
              sender: tx.inMsg.source,
              recipient: tx.inMsg.destination,
              timestamp: tx.utime,
            }
          }
        }
      }

      // Also check out_msgs
      for (const msg of tx.outMsgs ?? []) {
        const dest = msg.destination?.toLowerCase()
        const expectedDest = params.expectedRecipient.toLowerCase()

        if (dest === expectedDest) {
          const value = BigInt(msg.value ?? '0')
          const expected = BigInt(params.expectedAmount)

          if (value >= expected) {
            return {
              valid: true,
              txHash: tx.hash,
              amount: msg.value,
              sender: msg.source,
              recipient: msg.destination,
              timestamp: tx.utime,
            }
          }
        }
      }
    }

    return {
      valid: false,
      txHash: '',
      amount: '0',
      sender: '',
      recipient: params.expectedRecipient,
      timestamp: 0,
      error: 'No matching transaction found within the time window',
    }
  }

  /** Verify a specific transaction by hash against expected values */
  async verifyTransactionByHash(params: {
    txHash: string
    lt?: string
    senderAddress: string
    expectedRecipient: string
    expectedAmount: string
    maxAge: number
    jetton?: string
  }): Promise<VerificationResult> {
    // Look up recent transactions on the sender address and find matching hash
    const txs = await this.getTransactions(params.senderAddress, 30)
    const now = Math.floor(Date.now() / 1000)

    const tx = txs.find(t => {
      if (t.hash === params.txHash) return true
      if (params.lt && t.lt === params.lt) return true
      return false
    })

    if (!tx) {
      // Fall back to scanning recipient's transactions
      return this.verifyTransfer({
        address: params.expectedRecipient,
        expectedRecipient: params.expectedRecipient,
        expectedAmount: params.expectedAmount,
        maxAge: params.maxAge,
        jetton: params.jetton,
      })
    }

    if (now - tx.utime > params.maxAge) {
      return {
        valid: false,
        txHash: params.txHash,
        amount: '0',
        sender: '',
        recipient: params.expectedRecipient,
        timestamp: tx.utime,
        error: `Transaction too old: ${now - tx.utime}s (max ${params.maxAge}s)`,
      }
    }

    // Check outgoing messages for the payment
    for (const msg of tx.outMsgs ?? []) {
      const dest = msg.destination?.toLowerCase()
      const expectedDest = params.expectedRecipient.toLowerCase()

      if (dest === expectedDest) {
        const value = BigInt(msg.value ?? '0')
        const expected = BigInt(params.expectedAmount)

        if (value >= expected) {
          return {
            valid: true,
            txHash: tx.hash,
            amount: msg.value,
            sender: msg.source,
            recipient: msg.destination,
            timestamp: tx.utime,
          }
        } else {
          return {
            valid: false,
            txHash: tx.hash,
            amount: msg.value,
            sender: msg.source,
            recipient: msg.destination,
            timestamp: tx.utime,
            error: `Amount mismatch: got ${msg.value}, expected ${params.expectedAmount}`,
          }
        }
      }
    }

    return {
      valid: false,
      txHash: params.txHash,
      amount: '0',
      sender: '',
      recipient: params.expectedRecipient,
      timestamp: tx.utime,
      error: 'Transaction found but no matching transfer to recipient',
    }
  }

  private normalizeTx(raw: any): TonTransaction {
    return {
      hash: raw.transaction_id?.hash ?? raw.hash ?? '',
      lt: raw.transaction_id?.lt ?? raw.lt ?? '',
      utime: raw.utime ?? 0,
      fee: raw.fee ?? '0',
      inMsg: raw.in_msg ? {
        source: raw.in_msg.source ?? '',
        destination: raw.in_msg.destination ?? '',
        value: raw.in_msg.value ?? '0',
        message: raw.in_msg.message ?? '',
        body: raw.in_msg.msg_data?.body ?? '',
      } : undefined,
      outMsgs: (raw.out_msgs ?? []).map((msg: any) => ({
        source: msg.source ?? '',
        destination: msg.destination ?? '',
        value: msg.value ?? '0',
        message: msg.message ?? '',
        body: msg.msg_data?.body ?? '',
      })),
    }
  }
}
