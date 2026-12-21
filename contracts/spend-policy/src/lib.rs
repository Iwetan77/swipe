//! # Spend policy
//!
//! A business's smart account can hold extra keys: one for a member of staff, one for an AI
//! agent, one behind a card. Each key is the only signer of a "context rule" on the account
//! that covers one token contract (say, USDC). This contract is a policy attached to that rule.
//! The account calls `enforce` every time the key signs a payment, and if `enforce` panics, the
//! whole transaction fails on-chain. So the key can never spend more than its rules allow, even
//! if the key leaks.
//!
//! Rules this contract enforces, per key:
//! - a spending limit per period (for example 20 dollars a day);
//! - an allowlist of payees (empty means any payee);
//! - a freeze switch the owner can flip at any time;
//! - an approval threshold: one payment above it needs the owner, not the key.
//!
//! Expiry is not here: the account's context rule already has `valid_until`, and after that
//! ledger the account stops accepting the key on its own.

#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, Bytes, BytesN, Env, MuxedAddress, String, TryFromVal, Vec,
};

/// Storage entries live this many ledgers (~30 days at ~5s a ledger) after each touch.
const TTL_EXTEND_TO: u32 = 518_400;
/// When an entry has fewer ledgers left than this (~7 days), we extend it again.
const TTL_THRESHOLD: u32 = 120_960;

// Types the smart account sends us: copies of OpenZeppelin stellar-accounts v0.8 types. Values
// are encoded by field and variant names, so these copies decode exactly what the account sends.
// (We can't import OpenZeppelin's crate: it is built on an older Soroban SDK.)

/// Who signed: another account ("delegated") or a key checked by a verifier contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Signer {
    Delegated(Address),
    External(Address, Bytes),
}

/// What a context rule covers.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ContextRuleType {
    Default,
    CallContract(Address),
    CreateContract(BytesN<32>),
    CreateContractExternalRef(Address, String),
}

/// One rule on the account: what it covers, who may sign for it, and which policies apply.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContextRule {
    pub id: u32,
    pub context_type: ContextRuleType,
    pub name: String,
    pub signers: Vec<Signer>,
    pub signer_ids: Vec<u32>,
    pub policies: Vec<Address>,
    pub policy_ids: Vec<u32>,
    pub valid_until: Option<u32>,
}

/// The rules for one key, set by the owner when the key is added.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyRules {
    /// Most the key may spend per period, in the token's base units (USDC: 1 dollar = 10^7).
    pub limit: i128,
    /// Length of a period in ledgers (~5 seconds each; 17_280 is about a day).
    pub period_ledgers: u32,
    /// A single payment above this needs the owner. 0 means no threshold.
    pub approval_over: i128,
    /// Who the key may pay. Empty means anyone.
    pub payees: Vec<Address>,
}

/// What we store per key: its rules plus what it has spent in the current period.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyState {
    pub rules: KeyRules,
    pub frozen: bool,
    /// The ledger the current period started on.
    pub window_start: u32,
    /// Spent so far in the current period.
    pub spent: i128,
}

/// A key is identified by its account and the id of its rule on that account.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Key(Address, u32),
}

/// Errors a caller can get back. The numbers are stable: clients match on them.
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInstalled = 1,
    AlreadyInstalled = 2,
    InvalidRules = 3,
    Frozen = 4,
    OverLimit = 5,
    PayeeNotAllowed = 6,
    NeedsApproval = 7,
    NotAPayment = 8,
    NoSigner = 9,
}

/// Emitted for every payment the policy lets through: the key's receipt.
#[contractevent(topics = ["key_spent"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeySpent {
    #[topic]
    pub account: Address,
    #[topic]
    pub rule_id: u32,
    pub to: Address,
    pub amount: i128,
    pub spent_in_period: i128,
}

/// Emitted when the owner freezes or unfreezes a key.
#[contractevent(topics = ["key_frozen"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyFrozen {
    #[topic]
    pub account: Address,
    #[topic]
    pub rule_id: u32,
    pub frozen: bool,
}

#[contract]
pub struct SpendPolicy;

#[contractimpl]
impl SpendPolicy {
    /// Called by the account when the owner attaches this policy to a key's rule.
    pub fn install(e: Env, rules: KeyRules, context_rule: ContextRule, smart_account: Address) {
        // Only the account itself can attach policies to its own rules.
        smart_account.require_auth();
        // The rule must cover one contract (the token), not "anything".
        if !matches!(context_rule.context_type, ContextRuleType::CallContract(_)) {
            panic_with_error!(&e, Error::InvalidRules);
        }
        check_rules(&e, &rules);
        let key = DataKey::Key(smart_account, context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(&e, Error::AlreadyInstalled);
        }
        let state = KeyState {
            rules,
            frozen: false,
            window_start: e.ledger().sequence(),
            spent: 0,
        };
        save(&e, &key, &state);
    }

    /// Called by the account when the owner removes the policy (or the whole rule).
    pub fn uninstall(e: Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        e.storage()
            .persistent()
            .remove(&DataKey::Key(smart_account, context_rule.id));
    }

    /// Called by the account each time the key signs. Panicking here fails the transaction.
    pub fn enforce(
        e: Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        // The account calls us from inside its own auth check, so it is the direct caller and
        // this passes. Anyone else calling `enforce` to burn the key's allowance is refused.
        smart_account.require_auth();
        // A rule with policies but no signer must never authorize anything.
        if authenticated_signers.is_empty() {
            panic_with_error!(&e, Error::NoSigner);
        }
        let key = DataKey::Key(smart_account.clone(), context_rule.id);
        let mut state = load(&e, &key);

        // 1. A frozen key can't pay at all.
        if state.frozen {
            panic_with_error!(&e, Error::Frozen);
        }

        // 2. Only token transfers: `transfer(from, to, amount)`.
        let (to, amount) = read_transfer(&e, &context);

        // 3. The payee must be on the allowlist, if there is one.
        if !state.rules.payees.is_empty() && !state.rules.payees.contains(&to) {
            panic_with_error!(&e, Error::PayeeNotAllowed);
        }

        // 4. A big payment needs the owner instead.
        if state.rules.approval_over > 0 && amount > state.rules.approval_over {
            panic_with_error!(&e, Error::NeedsApproval);
        }

        // 5. Stay within the limit for the current period.
        roll_window(&e, &mut state);
        // `checked_add` returns None on overflow instead of wrapping around.
        let total = state.spent.checked_add(amount).unwrap_or(i128::MAX);
        if total > state.rules.limit {
            panic_with_error!(&e, Error::OverLimit);
        }
        state.spent = total;
        save(&e, &key, &state);

        KeySpent {
            account: smart_account,
            rule_id: context_rule.id,
            to,
            amount,
            spent_in_period: total,
        }
        .publish(&e);
    }

    /// The owner freezes a key: its next payment fails on-chain. Needs the account's own auth
    /// (the owner's passkey), never the key's.
    pub fn freeze(e: Env, smart_account: Address, rule_id: u32) {
        set_frozen(&e, smart_account, rule_id, true);
    }

    /// The owner lets a frozen key pay again.
    pub fn unfreeze(e: Env, smart_account: Address, rule_id: u32) {
        set_frozen(&e, smart_account, rule_id, false);
    }

    /// The owner changes a key's rules. What it spent this period still counts.
    pub fn set_rules(e: Env, smart_account: Address, rule_id: u32, rules: KeyRules) {
        smart_account.require_auth();
        check_rules(&e, &rules);
        let key = DataKey::Key(smart_account, rule_id);
        let mut state = load(&e, &key);
        state.rules = rules;
        save(&e, &key, &state);
    }

    /// Read a key's rules, frozen flag and what it has spent in the current period.
    pub fn get(e: Env, smart_account: Address, rule_id: u32) -> KeyState {
        let mut state = load(&e, &DataKey::Key(smart_account, rule_id));
        // Show the current period, even if no payment has rolled it forward yet.
        roll_window(&e, &mut state);
        state
    }
}

/// Limits must be positive and periods at least one ledger long.
fn check_rules(e: &Env, rules: &KeyRules) {
    if rules.limit <= 0 || rules.period_ledgers == 0 || rules.approval_over < 0 {
        panic_with_error!(e, Error::InvalidRules);
    }
}

/// Pull the payee and amount out of a token `transfer(from, to, amount)` call.
fn read_transfer(e: &Env, context: &Context) -> (Address, i128) {
    // `if let` matches one shape and skips the block for anything else.
    if let Context::Contract(ContractContext { fn_name, args, .. }) = context {
        if *fn_name == symbol_short!("transfer") && args.len() == 3 {
            // `to` may be a muxed address (an account plus an invoice number); the allowlist
            // is about the account, so we keep only that part.
            let to = MuxedAddress::try_from_val(e, &args.get_unchecked(1));
            let amount = i128::try_from_val(e, &args.get_unchecked(2));
            if let (Ok(to), Ok(amount)) = (to, amount) {
                if amount > 0 {
                    return (to.address(), amount);
                }
            }
        }
    }
    panic_with_error!(e, Error::NotAPayment)
}

/// Start a new period when the current one is over. Periods are back to back, so a period
/// always starts on `window_start + n * period_ledgers`.
fn roll_window(e: &Env, state: &mut KeyState) {
    let now = e.ledger().sequence();
    let period = state.rules.period_ledgers;
    if now >= state.window_start + period {
        // How far into the current period we are, then step back to its start.
        state.window_start = now - (now - state.window_start) % period;
        state.spent = 0;
    }
}

fn set_frozen(e: &Env, smart_account: Address, rule_id: u32, frozen: bool) {
    smart_account.require_auth();
    let key = DataKey::Key(smart_account.clone(), rule_id);
    let mut state = load(e, &key);
    state.frozen = frozen;
    save(e, &key, &state);
    KeyFrozen {
        account: smart_account,
        rule_id,
        frozen,
    }
    .publish(e);
}

fn load(e: &Env, key: &DataKey) -> KeyState {
    e.storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(e, Error::NotInstalled))
}

fn save(e: &Env, key: &DataKey, state: &KeyState) {
    e.storage().persistent().set(key, state);
    e.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
