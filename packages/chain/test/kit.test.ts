import { MemoryStorage } from 'smart-account-kit'
import { describe, expect, it } from 'vitest'
import { passkeyKit, recordDeployment } from '../src/kit.js'
import { smartAccounts } from '../src/network.js'
import { VirtualPasskey } from '../src/virtual-passkey.js'

const born = {
  credentialId: 'cred',
  contractId: 'CCB4CRMSTEZ5ON2XTVQNLGAFSL3HIIBXYEM3MJIQFVNG5KNV4UF3TI2X',
  publicKey: new Uint8Array([4, 1, 2]),
  hash: 'ab'.repeat(32),
}

/** A kit on empty storage whose chain knows one transaction, in ledger 77. */
function setup() {
  const store = new MemoryStorage()
  const kit = passkeyKit(new VirtualPasskey(), store)
  const asked: string[] = []
  kit.rpc.getTransaction = (async (hash: string) => {
    asked.push(hash)
    return { status: 'SUCCESS', ledger: 77 }
  }) as unknown as typeof kit.rpc.getTransaction
  return { kit, store, asked }
}

describe('recording how an account was made', () => {
  it('writes the whole record even when the browser lost it', async () => {
    const { kit, store, asked } = setup()
    await recordDeployment(kit, { ...born, ledger: 12 })
    expect(await store.get('cred')).toMatchObject({
      contractId: born.contractId,
      publicKey: born.publicKey,
      birthWasmHash: smartAccounts.accountWasmHash,
      creationTransactionHash: born.hash,
      creationLedger: 12,
      deploymentStatus: 'deployed',
    })
    expect(asked).toEqual([])
  })

  it('reads the ledger from the chain when nobody passed it on', async () => {
    const { kit, store, asked } = setup()
    await recordDeployment(kit, born)
    expect((await store.get('cred'))?.creationLedger).toBe(77)
    expect(asked).toEqual([born.hash])
  })

  it('keeps what the kit already knew', async () => {
    const { kit, store } = setup()
    await store.save({
      ...born,
      createdAt: 5,
      nickname: 'Ada',
      birthConstructorArgsHash: 'cd'.repeat(32),
    })
    await recordDeployment(kit, { ...born, ledger: 12 })
    expect(await store.get('cred')).toMatchObject({
      createdAt: 5,
      nickname: 'Ada',
      birthConstructorArgsHash: 'cd'.repeat(32),
      creationLedger: 12,
    })
  })
})
