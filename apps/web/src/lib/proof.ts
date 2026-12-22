import deployments from '../../../../DEPLOYMENTS.json' with { type: 'json' }

/** Swipe's testnet contracts and gate transactions, as recorded by the gates themselves. */
const { contracts, transactions, rejections } = deployments

export const proof = {
  contracts: {
    invoiceRegistry: contracts.invoiceRegistry.id,
    spendPolicy: contracts.spendPolicy.id,
    payoutBatch: contracts.payoutBatch.id,
  },
  transactions: {
    webCheckoutPay: transactions.webCheckoutPay.hash,
    acceptPlainTransfer: transactions.acceptPlainTransfer.hash,
    controlOverLimit: rejections.controlOverLimit.hash,
    controlFreeze: transactions.controlFreeze.hash,
    controlFrozen: rejections.controlFrozen.hash,
    webPayoutBatch: transactions.webPayoutBatch.hash,
    agentMcpPay: transactions.agentMcpPay.hash,
  },
} as const
