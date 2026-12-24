import { type Keypair, xdr } from '@stellar/stellar-sdk'
import type { SmartAccountKit } from 'smart-account-kit'
import { recordDeployment } from './kit.js'
import { type Submitted, submitSponsored } from './submit.js'

export * from './kit.js'

/**
 * Create a passkey smart account and deploy it with someone else paying the fee. The shared
 * default deployer only signs the deployment's authorization; the sponsor submits.
 */
export async function createPasskeyAccount(
  kit: SmartAccountKit,
  name: string,
  sponsor: Keypair,
): Promise<{ contractId: string; credentialId: string; deploy: Submitted }> {
  const created = await kit.createWallet('Swipe', name, { autoSubmit: false })
  if (!created.relayerPayload)
    throw new Error('expected a relayer payload from the shared deployer')
  const func = xdr.HostFunction.fromXdr(created.relayerPayload.func, 'base64')
  const auth = created.relayerPayload.auth.map((a) =>
    xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'),
  )
  const deploy = await submitSponsored(func, auth, sponsor)
  await recordDeployment(kit, { ...created, hash: deploy.hash, ledger: deploy.ledger })
  await kit.connectWallet({ credentialId: created.credentialId, contractId: created.contractId })
  return { contractId: created.contractId, credentialId: created.credentialId, deploy }
}
