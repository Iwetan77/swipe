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
//! - a cap on any single payment, which nothing overrides (a card that can never pay 500);
//! - an allowlist of payees (empty means any payee);
//! - an approval threshold: a payment above it goes through only if the owner approved that
//!   exact payment (payee and amount) beforehand. The approval is used once and expires;
//! - a freeze switch per key, and one for every key on the account at once (a lost phone).
//!
//! Every change the owner makes emits an event, so the chain holds the key's full history.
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

/// The most approvals a key can have waiting at once. Keeps the key's storage entry small.
const MAX_APPROVALS: u32 = 10;

/// The rules for one key, set by the owner when the key is added.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyRules {
    /// Most the key may spend per period, in the token's base units (USDC: 1 dollar = 10^7).
    pub limit: i128,
    /// Length of a period in ledgers (~5 seconds each; 17_280 is about a day).
    pub period_ledgers: u32,
    /// No single payment may be larger than this, approved or not. 0 means no cap.
    pub max_payment: i128,
    /// A single payment above this needs the owner's approval. 0 means no threshold.
    pub approval_over: i128,
    /// Who the key may pay. Empty means anyone.
    pub payees: Vec<Address>,
}

/// One payment the owner said yes to in advance: this payee, this exact amount, once.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Approval {
    pub to: Address,
    pub amount: i128,
    /// The last ledger the approval can be used on.
    pub until: u32,
}

/// What we store per key: its rules, its switches, and what it has spent this period.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyState {
    pub rules: KeyRules,
    pub frozen: bool,
    /// The ledger the current period started on.
    pub window_start: u32,
    /// Spent so far in the current period.
    pub spent: i128,
    /// Approved payments not used yet.
    pub approvals: Vec<Approval>,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// One key: its account and the id of its rule on that account.
    Key(Address, u32),
    /// Present (and true) while every key on the account is frozen.
    AllFrozen(Address),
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
    OverPaymentCap = 10,
    AllKeysFrozen = 11,
    InvalidApproval = 12,
    TooManyApprovals = 13,
}

/// A key was set up with these rules.
#[contractevent(topics = ["key_added"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyAdded {
    #[topic]
    pub account: Address,
    #[topic]
    pub rule_id: u32,
    pub rules: KeyRules,
}

/// The owner changed a key's rules.
#[contractevent(topics = ["key_rules_changed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyRulesChanged {
    #[topic]
    pub account: Address,
    #[topic]
    pub rule_id: u32,
    pub rules: KeyRules,
}

/// The key was removed from the account.
#[contractevent(topics = ["key_removed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyRemoved {
    #[topic]
    pub account: Address,
    #[topic]
    pub rule_id: u32,
}

/// The owner froze or unfroze one key.
#[contractevent(topics = ["key_frozen"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyFrozen {
    #[topic]
    pub account: Address,
    #[topic]
    pub rule_id: u32,
    pub frozen: bool,
}

/// The owner froze or unfroze every key on the account.
#[contractevent(topics = ["all_keys_frozen"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllKeysFrozen {
    #[topic]
    pub account: Address,
    pub frozen: bool,
}

/// The owner approved one payment above the key's threshold.
#[contractevent(topics = ["payment_approved"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentApproved {
    #[topic]
    pub account: Address,
    #[topic]
    pub rule_id: u32,
    pub to: Address,
    pub amount: i128,
    pub until: u32,
}

/// The policy let a payment through: the key's receipt.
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
    /// True when this payment used an owner's approval.
    pub approved: bool,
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
        let key = DataKey::Key(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(&e, Error::AlreadyInstalled);
        }
        let state = KeyState {
            rules: rules.clone(),
            frozen: false,
            window_start: e.ledger().sequence(),
            spent: 0,
            approvals: Vec::new(&e),
        };
        save(&e, &key, &state);
        KeyAdded {
            account: smart_account,
            rule_id: context_rule.id,
            rules,
        }
        .publish(&e);
    }

    /// Called by the account when the owner removes the policy (or the whole rule).
    pub fn uninstall(e: Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = DataKey::Key(smart_account.clone(), context_rule.id);
        e.storage().persistent().remove(&key);
        KeyRemoved {
            account: smart_account,
            rule_id: context_rule.id,
        }
        .publish(&e);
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
        // 1. Frozen: every key on the account, or this one.
        if all_frozen(&e, &smart_account) {
            panic_with_error!(&e, Error::AllKeysFrozen);
        }
        let key = DataKey::Key(smart_account.clone(), context_rule.id);
        let mut state = load(&e, &key);
        if state.frozen {
            panic_with_error!(&e, Error::Frozen);
        }

        // 2. Only token transfers: `transfer(from, to, amount)`.
        let (to, amount) = read_transfer(&e, &context);

        // 3. The cap on one payment holds even for approved payments.
        if state.rules.max_payment > 0 && amount > state.rules.max_payment {
            panic_with_error!(&e, Error::OverPaymentCap);
        }

        roll_window(&e, &mut state);
        drop_expired(&e, &mut state);

        // 4. An approved payment: the owner already said yes to this payee and amount, so the
        //    allowlist, threshold and limit don't apply. The approval is used up, and the
        //    amount still counts towards what the key spent this period.
        let approved = match find_approval(&state, &to, amount) {
            Some(i) => {
                state.approvals.remove(i);
                true
            }
            None => false,
        };

        if !approved {
            // 5. The payee must be on the allowlist, if there is one.
            if !state.rules.payees.is_empty() && !state.rules.payees.contains(&to) {
                panic_with_error!(&e, Error::PayeeNotAllowed);
            }
            // 6. A big payment needs an approval.
            if state.rules.approval_over > 0 && amount > state.rules.approval_over {
                panic_with_error!(&e, Error::NeedsApproval);
            }
        }

        // 7. Count it, and (unless approved) stay within the limit for this period.
        // `checked_add` returns None on overflow instead of wrapping around.
        let total = state.spent.checked_add(amount).unwrap_or(i128::MAX);
        if !approved && total > state.rules.limit {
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
            approved,
        }
        .publish(&e);
    }

    /// The owner approves one payment above the threshold: `amount` to `to`, usable once in the
    /// next `valid_for_ledgers` ledgers. Needs the account's own auth (the owner's passkey).
    pub fn approve(
        e: Env,
        smart_account: Address,
        rule_id: u32,
        to: Address,
        amount: i128,
        valid_for_ledgers: u32,
    ) {
        smart_account.require_auth();
        if amount <= 0 || valid_for_ledgers == 0 {
            panic_with_error!(&e, Error::InvalidApproval);
        }
        let key = DataKey::Key(smart_account.clone(), rule_id);
        let mut state = load(&e, &key);
        drop_expired(&e, &mut state);
        if state.approvals.len() >= MAX_APPROVALS {
            panic_with_error!(&e, Error::TooManyApprovals);
        }
        let until = e.ledger().sequence().saturating_add(valid_for_ledgers);
        state.approvals.push_back(Approval {
            to: to.clone(),
            amount,
            until,
        });
        save(&e, &key, &state);
        PaymentApproved {
            account: smart_account,
            rule_id,
            to,
            amount,
            until,
        }
        .publish(&e);
    }

    /// The owner withdraws every approval the key hasn't used.
    pub fn clear_approvals(e: Env, smart_account: Address, rule_id: u32) {
        smart_account.require_auth();
        let key = DataKey::Key(smart_account, rule_id);
        let mut state = load(&e, &key);
        state.approvals = Vec::new(&e);
        save(&e, &key, &state);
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

    /// The owner freezes every key on the account in one call (a lost phone, a leak).
    pub fn freeze_all(e: Env, smart_account: Address) {
        smart_account.require_auth();
        let key = DataKey::AllFrozen(smart_account.clone());
        e.storage().persistent().set(&key, &true);
        e.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        AllKeysFrozen {
            account: smart_account,
            frozen: true,
        }
        .publish(&e);
    }

    /// The owner lifts the account-wide freeze. Keys frozen one by one stay frozen.
    pub fn unfreeze_all(e: Env, smart_account: Address) {
        smart_account.require_auth();
        e.storage()
            .persistent()
            .remove(&DataKey::AllFrozen(smart_account.clone()));
        AllKeysFrozen {
            account: smart_account,
            frozen: false,
        }
        .publish(&e);
    }

    /// The owner changes a key's rules. What it spent this period still counts.
    pub fn set_rules(e: Env, smart_account: Address, rule_id: u32, rules: KeyRules) {
        smart_account.require_auth();
        check_rules(&e, &rules);
        let key = DataKey::Key(smart_account.clone(), rule_id);
        let mut state = load(&e, &key);
        state.rules = rules.clone();
        save(&e, &key, &state);
        KeyRulesChanged {
            account: smart_account,
            rule_id,
            rules,
        }
        .publish(&e);
    }

    /// Read a key's rules, switches, open approvals and what it spent in the current period.
    pub fn get(e: Env, smart_account: Address, rule_id: u32) -> KeyState {
        let mut state = load(&e, &DataKey::Key(smart_account, rule_id));
        // Show the current period and live approvals, even before a payment tidies them.
        roll_window(&e, &mut state);
        drop_expired(&e, &mut state);
        state
    }

    /// Whether every key on the account is frozen.
    pub fn is_all_frozen(e: Env, smart_account: Address) -> bool {
        all_frozen(&e, &smart_account)
    }
}

/// Limits must be positive, periods at least one ledger long, and the cap (if any) must not be
/// below the approval threshold, or approvals could never be used.
fn check_rules(e: &Env, rules: &KeyRules) {
    let bad_cap =
        rules.max_payment < 0 || (rules.max_payment > 0 && rules.approval_over > rules.max_payment);
    if rules.limit <= 0 || rules.period_ledgers == 0 || rules.approval_over < 0 || bad_cap {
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
    if now >= state.window_start.saturating_add(period) {
        // How far into the current period we are, then step back to its start.
        state.window_start = now - (now - state.window_start) % period;
        state.spent = 0;
    }
}

/// Forget approvals whose last usable ledger has passed.
fn drop_expired(e: &Env, state: &mut KeyState) {
    let now = e.ledger().sequence();
    let mut live = Vec::new(e);
    for a in state.approvals.iter() {
        if a.until >= now {
            live.push_back(a);
        }
    }
    state.approvals = live;
}

/// The position of an approval for exactly this payee and amount, if there is one.
fn find_approval(state: &KeyState, to: &Address, amount: i128) -> Option<u32> {
    // `iter().position` walks the list and returns the index of the first match.
    state
        .approvals
        .iter()
        .position(|a| a.to == *to && a.amount == amount)
        .map(|i| i as u32)
}

fn all_frozen(e: &Env, smart_account: &Address) -> bool {
    e.storage()
        .persistent()
        .get(&DataKey::AllFrozen(smart_account.clone()))
        .unwrap_or(false)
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
