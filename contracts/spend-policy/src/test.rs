// Tests call the policy the way a smart account would. `mock_all_auths` stands in for the
// account's own auth check, so each test is about the policy's rules only.
extern crate std;

use super::*;
use soroban_sdk::{
    auth::{Context, ContractContext},
    testutils::{Address as _, Events, Ledger},
    vec, IntoVal, Symbol,
};

const DOLLAR: i128 = 10_000_000;
const DAY: u32 = 17_280;

/// The policy panics with its errors, so clients see them as plain contract error codes.
fn code(err: Error) -> soroban_sdk::Error {
    err.into()
}

struct Setup {
    e: Env,
    policy: SpendPolicyClient<'static>,
    account: Address,
    token: Address,
    rule: ContextRule,
    shop: Address,
}

/// A key on rule 3 of an account: 20 dollars a day, never more than 50 in one payment, owner
/// approval over 10, paying the one shop on its allowlist.
fn setup() -> Setup {
    let e = Env::default();
    e.mock_all_auths();
    let policy = SpendPolicyClient::new(&e, &e.register(SpendPolicy, ()));
    let account = Address::generate(&e);
    let token = Address::generate(&e);
    let shop = Address::generate(&e);
    let rule = ContextRule {
        id: 3,
        context_type: ContextRuleType::CallContract(token.clone()),
        name: String::from_str(&e, "staff"),
        signers: vec![&e, Signer::Delegated(Address::generate(&e))],
        signer_ids: vec![&e, 1],
        policies: vec![&e, policy.address.clone()],
        policy_ids: vec![&e, 1],
        valid_until: None,
    };
    let rules = KeyRules {
        limit: 20 * DOLLAR,
        period_ledgers: DAY,
        max_payment: 50 * DOLLAR,
        approval_over: 10 * DOLLAR,
        payees: vec![&e, shop.clone()],
    };
    policy.install(&rules, &rule, &account);
    Setup {
        e,
        policy,
        account,
        token,
        rule,
        shop,
    }
}

/// The context a token `transfer(account, to, amount)` call produces.
fn transfer(s: &Setup, to: &Address, amount: i128) -> Context {
    Context::Contract(ContractContext {
        contract: s.token.clone(),
        fn_name: Symbol::new(&s.e, "transfer"),
        args: vec![
            &s.e,
            s.account.into_val(&s.e),
            to.into_val(&s.e),
            amount.into_val(&s.e),
        ],
    })
}

fn pay(s: &Setup, to: &Address, amount: i128) -> Result<(), soroban_sdk::Error> {
    let signers = s.rule.signers.clone();
    match s
        .policy
        .try_enforce(&transfer(s, to, amount), &signers, &s.rule, &s.account)
    {
        Ok(_) => Ok(()),
        Err(Ok(err)) => Err(err),
        Err(Err(_)) => panic!("not a contract error"),
    }
}

#[test]
fn pays_inside_the_limit_and_counts_it() {
    let s = setup();
    assert_eq!(pay(&s, &s.shop, 6 * DOLLAR), Ok(()));
    assert_eq!(pay(&s, &s.shop, 9 * DOLLAR), Ok(()));
    assert_eq!(s.policy.get(&s.account, &3).spent, 15 * DOLLAR);
}

#[test]
fn refuses_a_payment_over_the_limit() {
    let s = setup();
    assert_eq!(pay(&s, &s.shop, 10 * DOLLAR), Ok(()));
    assert_eq!(pay(&s, &s.shop, 10 * DOLLAR), Ok(()));
    assert_eq!(pay(&s, &s.shop, 1), Err(code(Error::OverLimit)));
    // A refused payment doesn't count.
    assert_eq!(s.policy.get(&s.account, &3).spent, 20 * DOLLAR);
}

#[test]
fn a_new_period_starts_fresh() {
    let s = setup();
    assert_eq!(pay(&s, &s.shop, 10 * DOLLAR), Ok(()));
    assert_eq!(pay(&s, &s.shop, 10 * DOLLAR), Ok(()));
    s.e.ledger().with_mut(|l| l.sequence_number += DAY);
    assert_eq!(s.policy.get(&s.account, &3).spent, 0);
    assert_eq!(pay(&s, &s.shop, 10 * DOLLAR), Ok(()));
}

#[test]
fn periods_stay_back_to_back() {
    let s = setup();
    let start = s.policy.get(&s.account, &3).window_start;
    // Two and a half days later the current period started two days after the first.
    s.e.ledger().with_mut(|l| l.sequence_number += DAY * 5 / 2);
    assert_eq!(s.policy.get(&s.account, &3).window_start, start + 2 * DAY);
}

#[test]
fn refuses_a_payee_not_on_the_allowlist() {
    let s = setup();
    let stranger = Address::generate(&s.e);
    assert_eq!(
        pay(&s, &stranger, DOLLAR),
        Err(code(Error::PayeeNotAllowed))
    );
}

#[test]
fn an_empty_allowlist_means_anyone() {
    let s = setup();
    let mut rules = s.policy.get(&s.account, &3).rules;
    rules.payees = Vec::new(&s.e);
    s.policy.set_rules(&s.account, &3, &rules);
    assert_eq!(pay(&s, &Address::generate(&s.e), DOLLAR), Ok(()));
}

#[test]
fn a_frozen_key_cannot_pay_until_unfrozen() {
    let s = setup();
    s.policy.freeze(&s.account, &3);
    assert_eq!(pay(&s, &s.shop, DOLLAR), Err(code(Error::Frozen)));
    s.policy.unfreeze(&s.account, &3);
    assert_eq!(pay(&s, &s.shop, DOLLAR), Ok(()));
}

#[test]
fn a_big_payment_needs_the_owner() {
    let s = setup();
    assert_eq!(
        pay(&s, &s.shop, 10 * DOLLAR + 1),
        Err(code(Error::NeedsApproval))
    );
    assert_eq!(pay(&s, &s.shop, 10 * DOLLAR), Ok(()));
}

#[test]
fn only_transfers_count_as_payments() {
    let s = setup();
    let approve = Context::Contract(ContractContext {
        contract: s.token.clone(),
        fn_name: Symbol::new(&s.e, "approve"),
        args: vec![
            &s.e,
            s.account.into_val(&s.e),
            s.shop.into_val(&s.e),
            DOLLAR.into_val(&s.e),
        ],
    });
    let signers = s.rule.signers.clone();
    let res = s
        .policy
        .try_enforce(&approve, &signers, &s.rule, &s.account);
    assert_eq!(res, Err(Ok(code(Error::NotAPayment))));
    assert_eq!(pay(&s, &s.shop, 0), Err(code(Error::NotAPayment)));
    assert_eq!(pay(&s, &s.shop, -5), Err(code(Error::NotAPayment)));
}

#[test]
fn needs_a_signer() {
    let s = setup();
    let none: Vec<Signer> = Vec::new(&s.e);
    let res = s
        .policy
        .try_enforce(&transfer(&s, &s.shop, DOLLAR), &none, &s.rule, &s.account);
    assert_eq!(res, Err(Ok(code(Error::NoSigner))));
}

#[test]
fn keys_are_separate_per_rule() {
    let s = setup();
    let other = ContextRule {
        id: 4,
        ..s.rule.clone()
    };
    let res = s.policy.try_enforce(
        &transfer(&s, &s.shop, DOLLAR),
        &other.signers,
        &other,
        &s.account,
    );
    assert_eq!(res, Err(Ok(code(Error::NotInstalled))));
}

#[test]
fn install_refuses_bad_rules_and_reinstall() {
    let s = setup();
    let rules = s.policy.get(&s.account, &3).rules;
    assert_eq!(
        s.policy.try_install(&rules, &s.rule, &s.account),
        Err(Ok(code(Error::AlreadyInstalled)))
    );
    let default_rule = ContextRule {
        id: 9,
        context_type: ContextRuleType::Default,
        ..s.rule.clone()
    };
    assert_eq!(
        s.policy.try_install(&rules, &default_rule, &s.account),
        Err(Ok(code(Error::InvalidRules)))
    );
    let zero = KeyRules { limit: 0, ..rules };
    let fresh = ContextRule {
        id: 5,
        ..s.rule.clone()
    };
    assert_eq!(
        s.policy.try_install(&zero, &fresh, &s.account),
        Err(Ok(code(Error::InvalidRules)))
    );
}

#[test]
fn uninstall_removes_the_key() {
    let s = setup();
    s.policy.uninstall(&s.rule, &s.account);
    assert_eq!(
        s.policy.try_get(&s.account, &3),
        Err(Ok(code(Error::NotInstalled)))
    );
}

#[test]
fn freezing_needs_the_account() {
    // Without mocked auth, freezing someone else's key fails.
    let s = setup();
    s.e.set_auths(&[]);
    assert!(s.policy.try_freeze(&s.account, &3).is_err());
}

#[test]
fn the_payment_cap_holds_even_when_approved() {
    let s = setup();
    s.policy
        .approve(&s.account, &3, &s.shop, &(60 * DOLLAR), &100);
    assert_eq!(
        pay(&s, &s.shop, 60 * DOLLAR),
        Err(code(Error::OverPaymentCap))
    );
}

#[test]
fn an_approved_payment_goes_through_once() {
    let s = setup();
    assert_eq!(
        pay(&s, &s.shop, 15 * DOLLAR),
        Err(code(Error::NeedsApproval))
    );
    s.policy
        .approve(&s.account, &3, &s.shop, &(15 * DOLLAR), &100);
    assert_eq!(pay(&s, &s.shop, 15 * DOLLAR), Ok(()));
    // Used up: the same payment again needs a new approval.
    assert_eq!(
        pay(&s, &s.shop, 15 * DOLLAR),
        Err(code(Error::NeedsApproval))
    );
}

#[test]
fn an_approval_is_for_that_exact_amount() {
    let s = setup();
    s.policy
        .approve(&s.account, &3, &s.shop, &(15 * DOLLAR), &100);
    assert_eq!(
        pay(&s, &s.shop, 16 * DOLLAR),
        Err(code(Error::NeedsApproval))
    );
    assert_eq!(s.policy.get(&s.account, &3).approvals.len(), 1);
}

#[test]
fn an_approved_payment_counts_but_is_not_blocked_by_the_limit() {
    let s = setup();
    assert_eq!(pay(&s, &s.shop, 10 * DOLLAR), Ok(()));
    s.policy
        .approve(&s.account, &3, &s.shop, &(15 * DOLLAR), &100);
    assert_eq!(pay(&s, &s.shop, 15 * DOLLAR), Ok(()));
    assert_eq!(s.policy.get(&s.account, &3).spent, 25 * DOLLAR);
    // The key itself is now over its limit for the day.
    assert_eq!(pay(&s, &s.shop, 1), Err(code(Error::OverLimit)));
}

#[test]
fn the_owner_can_approve_a_payee_off_the_allowlist() {
    let s = setup();
    let landlord = Address::generate(&s.e);
    assert_eq!(
        pay(&s, &landlord, 12 * DOLLAR),
        Err(code(Error::PayeeNotAllowed))
    );
    s.policy
        .approve(&s.account, &3, &landlord, &(12 * DOLLAR), &100);
    assert_eq!(pay(&s, &landlord, 12 * DOLLAR), Ok(()));
}

#[test]
fn approvals_expire() {
    let s = setup();
    s.policy
        .approve(&s.account, &3, &s.shop, &(15 * DOLLAR), &10);
    s.e.ledger().with_mut(|l| l.sequence_number += 11);
    assert_eq!(
        pay(&s, &s.shop, 15 * DOLLAR),
        Err(code(Error::NeedsApproval))
    );
    assert_eq!(s.policy.get(&s.account, &3).approvals.len(), 0);
}

#[test]
fn approvals_are_bounded_and_can_be_withdrawn() {
    let s = setup();
    for i in 1..=10 {
        s.policy
            .approve(&s.account, &3, &s.shop, &(i * 11 * DOLLAR / 10), &100);
    }
    let res = s
        .policy
        .try_approve(&s.account, &3, &s.shop, &(20 * DOLLAR), &100);
    assert_eq!(res, Err(Ok(code(Error::TooManyApprovals))));
    s.policy.clear_approvals(&s.account, &3);
    assert_eq!(s.policy.get(&s.account, &3).approvals.len(), 0);
    let bad = s.policy.try_approve(&s.account, &3, &s.shop, &0, &100);
    assert_eq!(bad, Err(Ok(code(Error::InvalidApproval))));
}

#[test]
fn freeze_all_stops_every_key_and_keeps_single_freezes() {
    let s = setup();
    s.policy.freeze(&s.account, &3);
    s.policy.freeze_all(&s.account);
    assert!(s.policy.is_all_frozen(&s.account));
    assert_eq!(pay(&s, &s.shop, DOLLAR), Err(code(Error::AllKeysFrozen)));
    s.policy.unfreeze_all(&s.account);
    // This key was frozen on its own, so it stays frozen.
    assert_eq!(pay(&s, &s.shop, DOLLAR), Err(code(Error::Frozen)));
    s.policy.unfreeze(&s.account, &3);
    assert_eq!(pay(&s, &s.shop, DOLLAR), Ok(()));
}

#[test]
fn a_cap_below_the_threshold_is_refused() {
    let s = setup();
    let mut rules = s.policy.get(&s.account, &3).rules;
    rules.max_payment = 5 * DOLLAR; // below the 10 dollar approval threshold
    let res = s.policy.try_set_rules(&s.account, &3, &rules);
    assert_eq!(res, Err(Ok(code(Error::InvalidRules))));
}

#[test]
fn rule_changes_are_on_the_record() {
    let s = setup();
    let mut rules = s.policy.get(&s.account, &3).rules;
    rules.limit = 30 * DOLLAR;
    s.policy.set_rules(&s.account, &3, &rules);
    // The change is published as an event the chain keeps.
    let events = s.e.events().all();
    let last = std::format!("{:?}", events.events().last().unwrap());
    assert!(last.contains("key_rules_changed"), "{last}");
    assert_eq!(s.policy.get(&s.account, &3).rules.limit, 30 * DOLLAR);
}
