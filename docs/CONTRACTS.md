# Swipe's contracts, in plain words

Swipe keeps its own on-chain code small. Accounts, passkeys, signers and per-period spending
limits come from OpenZeppelin's audited-lineage smart-account contracts (see `DECISIONS.md`);
Swipe adds only what those don't do. Contract ids on testnet are in `DEPLOYMENTS.json`, and
`pnpm verify:onchain` checks them against the chain.

| Contract         | Folder                       | Status              |
| ---------------- | ---------------------------- | ------------------- |
| Invoice registry | `contracts/invoice-registry` | deployed to testnet |
| Spend policy     | `contracts/spend-policy`     | Phase 5             |
| Payout batch     | `contracts/payout-batch`     | Phase 6             |

---

## Invoice registry

**What it's for.** A business says "invoice 42: pay me 12.50 USDC". A customer pays invoice 42.
The registry moves the money from the customer to the business and marks the invoice paid in
one step, so there is never a state where money moved but the invoice is open, or the other way
round. Its `invoice_paid` event is the receipt anyone can check.

**Functions.**

| Function                                          | Who must sign | What it does                                                                                                                          |
| ------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `create(merchant, id, token, amount, expires_at)` | the business  | Records an open invoice. Fails if the id is taken or the amount isn't positive.                                                       |
| `pay(payer, merchant, id, token, amount)`         | the payer     | Checks the invoice is open, the token and amount match exactly and it hasn't expired; marks it paid; transfers; emits `invoice_paid`. |
| `cancel(merchant, id)`                            | the business  | Closes an open invoice so it can't be paid.                                                                                           |
| `get(merchant, id)`                               | nobody        | Reads an invoice.                                                                                                                     |

**Why the payer repeats the token and amount.** The contract already knows them. But a payer's
signature covers the function's arguments, so by passing them the payer signs "12.50 USDC to
this business for invoice 42", and their wallet can show exactly that before they approve. The
contract then refuses anything that doesn't match (`WrongToken`, `WrongAmount`).

**Why invoices are keyed by business and id together.** If ids were global, anyone could create
invoice 42 first and block a business from using it. Keying by `(merchant, id)` means only the
business can create ids in its own space.

**What stops a double payment.** `pay` refuses any invoice whose status isn't `Open`. The
status is set to `Paid` before the transfer, and if the transfer fails the whole call is
undone, so the invoice goes back to `Open` too.

**Errors** (stable numbers clients match on): 1 `AlreadyExists`, 2 `NotFound`, 3 `NotOpen`,
4 `WrongToken`, 5 `WrongAmount`, 6 `Expired`, 7 `InvalidAmount`.

**Payments that don't go through the registry.** A customer paying from any other wallet sends
a plain transfer to the business's muxed address, whose id is the invoice id. Swipe's watcher
matches those from the token's own `transfer` events. The registry doesn't see them, so the API
(not the registry) is what stops a second payment by another route. Phase 3 covers it.

**Tests** (`contracts/invoice-registry/src/test.rs`) cover: pays once and moves the money; the
payer's signature covers this exact call; double payment refused; wrong amount refused (one
unit under and over); wrong token refused (same amount, different issuer); the receipt event;
expired and cancelled invoices refused; duplicate ids and zero amounts refused; unknown invoice.

### Rust notes: invoice registry

The Rust ideas this contract uses, in the order you meet them:

- **`#![no_std]`**. Contracts don't get Rust's standard library (no files, threads or OS). The
  `soroban_sdk` crate supplies what we need: `Env`, `Address`, `Vec`, `Map`, and so on.
- **`use`** brings names into scope, like `import` in TypeScript.
- **Attributes** (`#[contract]`, `#[contractimpl]`, `#[contracttype]`, `#[contracterror]`,
  `#[contractevent]`) are the SDK's macros. They generate the glue that turns your Rust types and
  functions into things the chain can store, call and decode. You write plain structs and
  functions; the macro does the encoding.
- **`#[derive(Clone, Debug, Eq, PartialEq)]`** asks the compiler to write standard behaviour for
  a type: copy it (`Clone`), print it in tests (`Debug`), compare it with `==` (`PartialEq`).
- **`enum`** with plain variants (`Status::Open`) is a closed set of choices. `DataKey` is an enum
  whose variant _carries data_ (`Invoice(Address, u64)`): that's how one storage key type can
  hold different kinds of keys.
- **`struct`** groups named fields, like a TypeScript interface that is also a value.
- **`Option<Address>`** is "an address or nothing" (`Some(addr)` / `None`). Rust has no `null`.
- **`Result<T, Error>`** is "a value or an error". Functions return `Ok(())` on success (`()` is
  "nothing", like `void`) or `Err(Error::NotOpen)`. The SDK turns an `Err` into a contract error
  the caller sees as `Error(Contract, #3)`.
- **The `?` operator** (`load(&env, &key)?`) means "if this is an error, return it now;
  otherwise give me the value". It replaces a lot of `if (err) return err`.
- **`&` borrows**. `&env` lends a reference without giving the value away; the function can read
  it but the caller still owns it. Most SDK calls take references.
- **`let mut`**. Variables are immutable by default; `mut` allows changing them
  (`invoice.status = Status::Paid`).
- **`.clone()`** makes a copy. Needed where a value is used after being moved into something
  else (e.g. `merchant.clone()` for the key, then `merchant` again in the event).
- **`i128` and `u64`**. Token amounts are `i128` (the Stellar token standard), ids and times are
  `u64`. Integers only: no floats anywhere near money.
- **`require_auth()`** is Soroban's permission check: the transaction must carry a valid
  signature from that address (an account's key, or a smart account's signers) for this exact
  call and arguments. It is the most important line in each function.
- **Storage** has three kinds; we use `persistent` (survives, but must have its time-to-live
  extended, which `extend_ttl` does on every write).
- **Tests** live in `src/test.rs`, behind `#[cfg(test)]` so they're never compiled into the
  contract. `Env::default()` is a fake ledger; `mock_all_auths()` approves every
  `require_auth`; `try_pay` returns the `Result` instead of panicking, so a test can assert the
  exact error.
