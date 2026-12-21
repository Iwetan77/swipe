# Swipe's contracts, in plain words

Swipe keeps its own on-chain code small. Accounts, passkeys, signers and per-period spending
limits come from OpenZeppelin's audited-lineage smart-account contracts (see `DECISIONS.md`);
Swipe adds only what those don't do. Contract ids on testnet are in `DEPLOYMENTS.json`, and
`pnpm verify:onchain` checks them against the chain.

| Contract         | Folder                       | Status              |
| ---------------- | ---------------------------- | ------------------- |
| Invoice registry | `contracts/invoice-registry` | deployed to testnet |
| Spend policy     | `contracts/spend-policy`     | deployed to testnet |
| Payout batch     | `contracts/payout-batch`     | deployed to testnet |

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

---

## Spend policy

**What it's for.** A business gives out keys that can spend from its account: one for a member
of staff, one for an AI agent, one behind a card. None of them should be able to empty the
account. Each key is added to the business's smart account as the only signer of a rule that
covers one token (USDC, say), and this policy is attached to that rule. Every time the key signs
a payment, the account calls the policy's `enforce`. If `enforce` refuses, the whole transaction
fails in the ledger, so the rules hold even if the key is stolen or the agent misbehaves.

**What a key's rules say** (`KeyRules`):

| Rule             | Example         | What happens                                                                                 |
| ---------------- | --------------- | -------------------------------------------------------------------------------------------- |
| `limit`          | $20             | Most the key can spend in one period. A payment that would go over is refused (`OverLimit`). |
| `period_ledgers` | 17,280 (~1 day) | How long a period is. Periods run back to back from when the key was added.                  |
| `max_payment`    | $50             | No single payment above this, ever, even approved (`OverPaymentCap`). 0 means no cap.        |
| `approval_over`  | $10             | A payment above this needs the owner's approval for that exact payment (`NeedsApproval`).    |
| `payees`         | the bakery      | Who the key may pay. Empty means anyone. Anyone else is refused (`PayeeNotAllowed`).         |

**What the owner can do** (each needs the account's own signature, the owner's passkey, never
the key's):

| Function                                                | What it does                                                                                      |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `freeze(account, rule)` / `unfreeze`                    | Stops one key. Its next payment fails on-chain (`Frozen`).                                        |
| `freeze_all(account)` / `unfreeze_all`                  | Stops every key on the account at once (`AllKeysFrozen`). Lifting it leaves single freezes alone. |
| `approve(account, rule, to, amount, valid_for_ledgers)` | Says yes, in advance, to one payment above the threshold: this payee, this amount, once.          |
| `clear_approvals(account, rule)`                        | Withdraws approvals the key hasn't used.                                                          |
| `set_rules(account, rule, rules)`                       | Changes the rules. What the key already spent this period still counts.                           |
| `get(account, rule)` / `is_all_frozen(account)`         | Reads a key's state (anyone can read).                                                            |

`install`, `uninstall` and `enforce` are called by the account itself, never by people.

**The order `enforce` checks things in.** Frozen (all keys, then this key) → is it a token
`transfer`? → the cap → is there an approval for exactly this payee and amount? If yes, it is
used up and the payment goes through. If not: the allowlist → the approval threshold → the
period limit. Either way the amount is added to what the key spent this period.

**Why an approved payment skips the allowlist and the limit.** The owner looked at that exact
payment (payee and amount) and said yes, so it shouldn't also have to fit rules written for the
key acting alone. It still counts towards the key's spend, so after a big approved payment the
key may be out of allowance for the rest of the period. That's deliberate: the spend total is
the truth about what left the account. The cap is the one rule an approval can't lift: a card
that must never pay more than $50 in one go stays that way.

**Expiry isn't here.** The account's rule already has `valid_until`, a ledger after which the
account itself stops accepting the key: an expired rule stops counting, so the account finds
no rule covering the payment and refuses in its own auth check (error 3002; probed on testnet).
The gate shows an expired card key's payment failing on-chain, and reads the rule back to show
its end ledger has passed.

**Why the contract carries copies of OpenZeppelin's types.** The account passes `enforce` its
`ContextRule` and `Signer` values. OpenZeppelin's Rust crate is built on an older Soroban SDK
than ours, and two SDK versions can't share types, so `lib.rs` declares the same shapes. The chain
encodes them by field and variant names, so the copies decode exactly what the account sends.

**Errors** (stable numbers clients match on): 1 `NotInstalled`, 2 `AlreadyInstalled`,
3 `InvalidRules`, 4 `Frozen`, 5 `OverLimit`, 6 `PayeeNotAllowed`, 7 `NeedsApproval`,
8 `NotAPayment`, 9 `NoSigner`, 10 `OverPaymentCap`, 11 `AllKeysFrozen`, 12 `InvalidApproval`,
13 `TooManyApprovals`.

**Events**: `key_added`, `key_rules_changed`, `key_removed`, `key_frozen`, `all_keys_frozen`,
`payment_approved`, `key_spent` (with whether it used an approval). Together they are the key's
full history on the chain.

**Tests** (`contracts/spend-policy/src/test.rs`) cover: paying inside the limit and counting it;
refusing over the limit without counting the refusal; a new period starting fresh; periods
staying back to back; the allowlist, and an empty allowlist meaning anyone; freeze and unfreeze;
freeze-all keeping single freezes; the approval threshold; an approval used once, for that exact
amount, expiring, reaching a payee off the allowlist, counting but not blocked by the limit; the
cap holding even when approved; bounded approvals and withdrawing them; only transfers counting;
needing a signer; keys separate per rule; bad rules and reinstalling refused; uninstall; rule
changes emitting an event; freezing needing the account's signature.

**On testnet** (`pnpm e2e:control`), each refusal is a real failed transaction: the key signs a
payment while it is still allowed, then the owner freezes it, removes the payee, or time passes,
and the signed payment is submitted. Hashes and reasons are in `DEPLOYMENTS.json` under
`rejections`.

### Rust notes: spend policy

New ideas on top of the registry's:

- **`panic_with_error!(&e, Error::Frozen)`** stops the contract with a numbered error. The
  registry returns `Result` instead; here the account calls `enforce` expecting nothing back,
  and a panic is how a policy says no. Clients still see `Error(Contract, #4)`.
- **`matches!(value, Pattern)`** is a quick yes/no "does this value have this shape?", used to
  check the rule covers one contract: `matches!(rule.context_type, ContextRuleType::CallContract(_))`.
  `_` means "anything here".
- **`if let Pattern = value { … }`** runs the block only when the value has that shape, and
  unpacks it on the way: `if let Context::Contract(ContractContext { fn_name, args, .. }) = context`.
  `..` means "the other fields, which I don't need".
- **Tuples** `(Address, i128)` return two values at once from `read_transfer`, and
  `let (to, amount) = …` unpacks them.
- **`match` on an `Option`**: `find_approval` returns `Some(index)` or `None`, and
  `match … { Some(i) => …, None => … }` handles both. The compiler refuses a `match` that forgets
  a case.
- **Iterators and closures.** `approvals.iter().position(|a| a.to == *to && a.amount == amount)`
  walks the list and returns where the first match is. `|a| …` is a closure, an inline function
  like `(a) => …` in TypeScript. `.map(|i| i as u32)` converts the index's type.
- **`*to`** dereferences: `to` is a reference (`&Address`), `*to` is the value it points at, so
  it can be compared with `a.to`.
- **Safe arithmetic.** `checked_add` returns `None` instead of overflowing, and
  `.unwrap_or(i128::MAX)` turns that into "too much", which the limit then refuses.
  `saturating_add` stops at the largest number instead of wrapping round to a small one.
- **`TryFromVal`** converts a raw chain value into a Rust type and can fail, so it returns a
  `Result`: `i128::try_from_val(e, &val)`.
- **`MuxedAddress`** is a payee address that may carry an extra number (an invoice id).
  `.address()` drops the number, so the allowlist checks the account itself.
- **`unwrap_or_else(|| panic_with_error!(…))`** gives the value if it's there, and otherwise runs
  the closure, which here stops the contract with `NotInstalled`.
- **Struct update syntax** in the tests: `ContextRule { id: 4, ..s.rule.clone() }` makes a copy
  with one field changed.

---

## Payout batch

**What it's for.** A business pays many people at once: staff on payday, suppliers at month
end, a stack of refunds. Without this contract that is one transaction per person, each signed
and each paid for. With it, the business signs one call, `pay(from, batch, token, lines)`, and
every line is paid inside it.

**How a line can fail without spoiling the batch.** Each line is its own token transfer, made
with `try_transfer`. If the token refuses one (the payee's account can't hold USDC yet, or the
issuer has frozen it), the chain undoes that one transfer and hands the refusal back; the
contract records the line as failed and goes on to the next. The money for a failed line never
leaves the business. Every line gets a `payout_line` event that says `paid: true` or `false`, so
the business sees exactly who was paid and who wasn't, from the chain itself. A `payout_done`
event closes the batch with the counts and the total paid.

**What it refuses outright** (nobody is paid):

| Error               | When                                                        |
| ------------------- | ----------------------------------------------------------- |
| `AlreadyRun` (1)    | this business already ran a batch with this id              |
| `Empty` (2)         | no lines                                                    |
| `TooManyLines` (3)  | more than 60 lines, to stay inside one transaction's budget |
| `InvalidAmount` (4) | any line's amount is zero or negative                       |

**Why a batch id.** A payroll run that times out on the network gets retried. The batch id
(chosen by Swipe's API, once per batch) is stored with the batch's totals, so the second
attempt is refused instead of paying everyone twice. `get(from, batch)` reads those totals back.

**Who signs.** Only the business: `from.require_auth()`. That one authorization covers each
transfer inside the call, with these payees and amounts, and nothing else.

### Rust notes: payout batch

New ideas on top of the other two contracts':

- **`try_` calls.** Every generated client has a `try_` twin of each function:
  `client.try_transfer(...)` returns a `Result` instead of stopping the contract when the token
  says no. The outer `Result` says whether the call itself ran, the inner one what the token
  returned, so `matches!(r, Ok(Ok(())))` means "it ran and succeeded".
- **`for (index, line) in lines.iter().enumerate()`** walks a list and counts as it goes, like
  `lines.forEach((line, index) => …)`. `index as u32` converts the count to the type the event
  uses.
- **Checking before acting.** The amounts are checked in a first loop, before anyone is paid,
  so a typo refuses the batch instead of paying half of it.
- **`overflow-checks = true`** in the release profile (workspace `Cargo.toml`) makes `+=` on the
  total stop the contract on overflow instead of wrapping round to a small number.
- **Test token flags.** In the tests, `sac.issuer().set_flag(IssuerFlags::RevocableFlag)` makes
  the test dollar revocable like real USDC, so `set_authorized(&payee, &false)` can freeze one
  payee and prove a refused line moves nothing.
