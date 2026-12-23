# Daya: what Swipe uses, from Daya's public docs

Read on 21 Dec 2026 from <https://docs.daya.co/> (index: <https://docs.daya.co/llms.txt>).
Swipe calls only the endpoints below. Each line names the page it comes from.

## Access

- Sandbox `https://api.sandbox.daya.co`, production `https://api.daya.co`
  ([authentication](https://docs.daya.co/authentication.md)).
- Header `X-Api-Key`. Keys: `daya_sk_test_…` (sandbox), `daya_sk_live_…` (production). A
  cash-out needs a key with `write` and `withdraw` scope.
- Creating things needs `X-Idempotency-Key`. 100 requests a minute per key.
- Errors: `{"error": {"code", "message", "request_id"}}`.

## Cash-out to a Nigerian bank ([offramps](https://docs.daya.co/concepts/offramps.md))

1. `GET /v1/banks` → `data[]` of `{code, name}`
   ([list banks](https://docs.daya.co/api-reference/banks/list-banks.md)).
2. `POST /v1/banks/resolve` `{account_number, bank_code}` → `data.account_name`
   ([resolve](https://docs.daya.co/api-reference/banks/resolve-bank-account.md)).
3. `POST /v1/quotes` `{source_currency: "USDC", destination_currency: "NGN", source_amount:
   "<string>", chain}` → `destination_amount`, `rate`, `fees[]`, `expires_at`. A preview: moves
   nothing ([quotes](https://docs.daya.co/api-reference/quotes/create-quote.md)).
4. `GET /v1/rates?from=NGN&to=USDC&side=SELL` → `rate_id`, `expires_at` (about 30 minutes)
   ([rates](https://docs.daya.co/api-reference/rates/get-rates.md)).
5. `POST /v1/funding-accounts` `{type: "TEMPORARY", rail: "CRYPTO_ADDRESS", customer:
   {customer_id}, asset: "USDC", chain, settlement_destination: {type: "NGN_PAYOUT", rate_id,
   destination_bank: {account_number, bank_code}}}` → a funding account whose
   `instructions[].address` is where to send the USDC
   ([create funding account](https://docs.daya.co/api-reference/funding-accounts/create-funding-account.md)).
   The customer must already exist on Daya.
6. Track it: `GET /v1/funding-accounts/{id}`, `GET /v1/deposits/{id}` (`status`,
   `settlement_status`), and `deposit.*` webhooks
   ([deposit](https://docs.daya.co/api-reference/deposits/get-deposit.md)).

Webhooks: `X-Daya-Signature` = lowercase hex HMAC-SHA256 of the raw body with the webhook
secret ([verification](https://docs.daya.co/api-reference/webhooks/verification.md)). Credit
only on `deposit.completed`; dedupe by the envelope `id`
([events](https://docs.daya.co/api-reference/webhooks/events.md)).

## Naira in, from a customer ([onramps](https://docs.daya.co/concepts/onramps.md))

1. `GET /v1/rates?from=NGN&to=USDC&side=BUY` → `rate_id`, `rate`, `expires_at`, `min_deposit_ngn`,
   and `GET /v1/fees` → `ngn.deposit_fee_percent`, `ngn.deposit_fee_cap`. Swipe works out the whole
   naira that covers the charge after the fee.
2. `POST /v1/funding-accounts` `{type: "TEMPORARY", rail: "NGN_VIRTUAL_ACCOUNT", customer:
   {customer_id}, currency: "NGN", amount, settlement_destination}` → a one-time bank account. The
   person paying needs no ID check. Daya's `amount` in the answer is the exact one to send: it may
   add kobo. The account can take a few seconds to turn `ACTIVE`, so Swipe asks again until it does
   ([create funding account](https://docs.daya.co/api-reference/funding-accounts/create-funding-account.md)).
3. `deposit.*` webhooks, and `GET /v1/deposits?type=NGN_DEPOSIT` in case one is missed. The naira is
   final only when `status` is `COMPLETED` and `settlement_status`, if there, is too. A smaller
   transfer is refunded by Daya; what is over the amount goes back
   ([amount mismatches](https://docs.daya.co/limits/amount-mismatches.md)).
4. Swipe then pays the charge from its own USDC on Stellar, through the invoice registry. Daya's USDC
   lands in Swipe's balance there, or on `DAYA_SETTLEMENT_ADDRESS`, and tops that up. Moving it to
   Stellar is not automatic yet.

`POST /v1/sandbox/deposits` `{funding_account_id, scenario: "COMPLETED"}` plays the customer's bank in
the sandbox. A `daya_sk_live_` key is ignored on testnet and a `daya_sk_test_` key on mainnet, so real
naira can never buy test dollars.

Daya's production notes name USDT, not USDC, for sending naira deposits on-chain, so confirm USDC with
Daya before going live, or leave the settlement address empty and keep it in the Daya balance.

## What this means for Swipe

- **Daya does not take Stellar.** Its deposit chains are Aptos, Base, BSC, Celo, Ethereum,
  Polygon, Solana, Sui, Tempo and Tron
  ([supported chains](https://docs.daya.co/concepts/supported-chains.md)). Stellar USDC has to
  cross to Base over CCTP first, then go to the funding account's address.
- **Sandbox runs on Ethereum only** for crypto funding, with a fixture bank account (`044`,
  `0690000031`) and `POST /v1/sandbox/deposits` to simulate the deposit
  ([sandbox testing](https://docs.daya.co/limits/sandbox-testing.md)).
- Minimum NGN payout: ₦100. Bank transfer fee 1%, capped at ₦100
  ([fees](https://docs.daya.co/api-reference/fees/get-fees.md)).

## Response shapes Swipe relies on

- `GET /v1/banks` wraps its list in `data`; `POST /v1/quotes`, `POST /v1/funding-accounts` and
  `GET /v1/deposits/{id}` return the object itself. `GET /v1/deposits` returns `data` plus paging
  ([list deposits](https://docs.daya.co/api-reference/deposits/list-deposits.md)).
- A crypto funding account's `instructions[]` carry `address` and `chain`
  ([create funding account](https://docs.daya.co/api-reference/funding-accounts/create-funding-account.md)).
- Quote `fees[]` are `{type, amount, currency}`; `BANK_PAYOUT` and `DEPOSIT` are in NGN
  ([quotes](https://docs.daya.co/api-reference/quotes/create-quote.md)).
- Deposit `status`: `RECEIVED`, `PROCESSING`, `REQUIRES_REVIEW`, `COMPLETED`, `FAILED`,
  `REVERSED`. Only `COMPLETED` is final money
  ([get deposit](https://docs.daya.co/api-reference/deposits/get-deposit.md)).
- Deposits can't be filtered by funding account: Swipe lists recent crypto deposits and matches
  `funding_account_id` itself.
- Webhook envelope: `{id, event, data, timestamp}`; `data.funding_account_id` links a deposit to
  its funding account ([events](https://docs.daya.co/api-reference/webhooks/events.md)).

Not read yet, to check before going live: customer creation and KYC tiers, the webhook
secret's source, the exact `chain` value names, and the funding account's own status list.
