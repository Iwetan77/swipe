//! Tests run the contract in a simulated ledger. `mock_all_auths` approves every
//! `require_auth`; `auths()` shows which ones the contract asked for.

extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, IssuerFlags},
    token::{StellarAssetClient, TokenClient},
    vec, Env,
};

struct Setup {
    env: Env,
    batch: PayoutBatchClient<'static>,
    usd: TokenClient<'static>,
    admin: StellarAssetClient<'static>,
    business: Address,
}

const START: i128 = 1_000_000_000; // 100 dollars

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer);
    // Revocable, like real USDC: the issuer can stop an address from holding it.
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let usd_id = sac.address();
    let business = Address::generate(&env);
    let admin = StellarAssetClient::new(&env, &usd_id);
    admin.mint(&business, &START);
    let id = env.register(PayoutBatch, ());
    Setup {
        batch: PayoutBatchClient::new(&env, &id),
        usd: TokenClient::new(&env, &usd_id),
        admin,
        env,
        business,
    }
}

fn line(env: &Env, to: &Address, amount: i128, reference: u64) -> Line {
    let _ = env;
    Line {
        to: to.clone(),
        amount,
        reference,
    }
}

#[test]
fn pays_every_line_and_sums_it_up() {
    let s = setup();
    let (a, b, c) = (
        Address::generate(&s.env),
        Address::generate(&s.env),
        Address::generate(&s.env),
    );
    let lines = vec![
        &s.env,
        line(&s.env, &a, 50_000_000, 1),
        line(&s.env, &b, 25_000_000, 2),
        line(&s.env, &c, 12_500_000, 3),
    ];
    let summary = s.batch.pay(&s.business, &7, &s.usd.address, &lines);

    assert_eq!(
        summary,
        Summary {
            paid_count: 3,
            paid_total: 87_500_000,
            failed_count: 0
        }
    );
    assert_eq!(s.usd.balance(&a), 50_000_000);
    assert_eq!(s.usd.balance(&b), 25_000_000);
    assert_eq!(s.usd.balance(&c), 12_500_000);
    assert_eq!(s.usd.balance(&s.business), START - 87_500_000);
    assert_eq!(s.batch.get(&s.business, &7), Some(summary));
}

#[test]
fn asks_only_the_business_to_sign() {
    let s = setup();
    let a = Address::generate(&s.env);
    s.batch.pay(
        &s.business,
        &1,
        &s.usd.address,
        &vec![&s.env, line(&s.env, &a, 10, 0)],
    );
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.business);
}

#[test]
fn a_refused_line_moves_nothing_and_the_rest_still_pay() {
    let s = setup();
    let ok = Address::generate(&s.env);
    let blocked = Address::generate(&s.env);
    // The issuer has frozen this payee's right to hold the token: transfers to it fail.
    s.admin.set_authorized(&blocked, &false);

    let lines = vec![
        &s.env,
        line(&s.env, &blocked, 40_000_000, 10),
        line(&s.env, &ok, 30_000_000, 11),
    ];
    let summary = s.batch.pay(&s.business, &2, &s.usd.address, &lines);
    // Read the events now: the next call to the ledger replaces them. One per line, then the
    // totals.
    let ours = s
        .env
        .events()
        .all()
        .filter_by_contract(&s.batch.address)
        .events()
        .len();
    assert_eq!(ours, 3);

    assert_eq!(summary.paid_count, 1);
    assert_eq!(summary.failed_count, 1);
    assert_eq!(summary.paid_total, 30_000_000);
    assert_eq!(s.usd.balance(&blocked), 0);
    assert_eq!(s.usd.balance(&ok), 30_000_000);
    assert_eq!(s.usd.balance(&s.business), START - 30_000_000);
}

#[test]
fn the_same_batch_id_never_pays_twice() {
    let s = setup();
    let a = Address::generate(&s.env);
    let lines = vec![&s.env, line(&s.env, &a, 5_000_000, 0)];
    s.batch.pay(&s.business, &9, &s.usd.address, &lines);
    let again = s.batch.try_pay(&s.business, &9, &s.usd.address, &lines);
    assert_eq!(again, Err(Ok(Error::AlreadyRun)));
    assert_eq!(s.usd.balance(&a), 5_000_000);
}

#[test]
fn refuses_a_bad_amount_before_paying_anyone() {
    let s = setup();
    let a = Address::generate(&s.env);
    let lines = vec![
        &s.env,
        line(&s.env, &a, 5_000_000, 0),
        line(&s.env, &a, 0, 1),
    ];
    let res = s.batch.try_pay(&s.business, &3, &s.usd.address, &lines);
    assert_eq!(res, Err(Ok(Error::InvalidAmount)));
    assert_eq!(s.usd.balance(&a), 0);
}

#[test]
fn refuses_empty_and_oversized_batches() {
    let s = setup();
    let empty: Vec<Line> = vec![&s.env];
    assert_eq!(
        s.batch.try_pay(&s.business, &4, &s.usd.address, &empty),
        Err(Ok(Error::Empty))
    );
    let a = Address::generate(&s.env);
    let mut big: Vec<Line> = vec![&s.env];
    for i in 0..=MAX_LINES {
        big.push_back(line(&s.env, &a, 1, i as u64));
    }
    assert_eq!(
        s.batch.try_pay(&s.business, &5, &s.usd.address, &big),
        Err(Ok(Error::TooManyLines))
    );
}
