//! Tests run the contract in a simulated ledger on your machine. `mock_all_auths` approves
//! every `require_auth`, and `auths()` lets us check which ones were asked for.

extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Events as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Env, Event, IntoVal, Symbol,
};

/// A fresh ledger with a registry, a test dollar token, a business and a funded payer.
struct Setup {
    env: Env,
    registry: InvoiceRegistryClient<'static>,
    usd: TokenClient<'static>,
    merchant: Address,
    payer: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();

    let issuer = Address::generate(&env);
    // A Stellar Asset Contract, like the one behind real USDC.
    let usd_id = env.register_stellar_asset_contract_v2(issuer).address();
    let merchant = Address::generate(&env);
    let payer = Address::generate(&env);
    StellarAssetClient::new(&env, &usd_id).mint(&payer, &1_000_000_000); // 100 dollars

    let registry_id = env.register(InvoiceRegistry, ());
    Setup {
        registry: InvoiceRegistryClient::new(&env, &registry_id),
        usd: TokenClient::new(&env, &usd_id),
        env,
        merchant,
        payer,
    }
}

const PRICE: i128 = 125_000_000; // 12.50 dollars

#[test]
fn pays_once_and_moves_the_money() {
    let s = setup();
    s.registry
        .create(&s.merchant, &42, &s.usd.address, &PRICE, &0);
    s.registry
        .pay(&s.payer, &s.merchant, &42, &s.usd.address, &PRICE);

    assert_eq!(s.usd.balance(&s.merchant), PRICE);
    assert_eq!(s.usd.balance(&s.payer), 1_000_000_000 - PRICE);
    let invoice = s.registry.get(&s.merchant, &42);
    assert_eq!(invoice.status, Status::Paid);
    assert_eq!(invoice.payer, Some(s.payer.clone()));
}

#[test]
fn pay_asks_the_payer_for_this_exact_call() {
    let s = setup();
    s.registry
        .create(&s.merchant, &1, &s.usd.address, &PRICE, &0);
    s.registry
        .pay(&s.payer, &s.merchant, &1, &s.usd.address, &PRICE);

    // The payer's signature covers the invoice, the token and the amount.
    let (who, invocation) = s.env.auths().into_iter().next().unwrap();
    assert_eq!(who, s.payer);
    assert_eq!(
        invocation.function,
        AuthorizedFunction::Contract((
            s.registry.address.clone(),
            Symbol::new(&s.env, "pay"),
            (
                s.payer.clone(),
                s.merchant.clone(),
                1u64,
                s.usd.address.clone(),
                PRICE
            )
                .into_val(&s.env),
        ))
    );
}

#[test]
fn rejects_double_payment() {
    let s = setup();
    s.registry
        .create(&s.merchant, &7, &s.usd.address, &PRICE, &0);
    s.registry
        .pay(&s.payer, &s.merchant, &7, &s.usd.address, &PRICE);

    let again = s
        .registry
        .try_pay(&s.payer, &s.merchant, &7, &s.usd.address, &PRICE);
    assert_eq!(again, Err(Ok(Error::NotOpen)));
    // Only one payment's worth moved.
    assert_eq!(s.usd.balance(&s.merchant), PRICE);
}

#[test]
fn rejects_wrong_amount() {
    let s = setup();
    s.registry
        .create(&s.merchant, &7, &s.usd.address, &PRICE, &0);
    for wrong in [PRICE - 1, PRICE + 1] {
        let r = s
            .registry
            .try_pay(&s.payer, &s.merchant, &7, &s.usd.address, &wrong);
        assert_eq!(r, Err(Ok(Error::WrongAmount)));
    }
    assert_eq!(s.usd.balance(&s.merchant), 0);
}

#[test]
fn rejects_wrong_token() {
    let s = setup();
    s.registry
        .create(&s.merchant, &7, &s.usd.address, &PRICE, &0);

    // Same amount, but in a different asset (think: a fake "USDC" from another issuer).
    let fake = s
        .env
        .register_stellar_asset_contract_v2(Address::generate(&s.env))
        .address();
    StellarAssetClient::new(&s.env, &fake).mint(&s.payer, &PRICE);
    let r = s.registry.try_pay(&s.payer, &s.merchant, &7, &fake, &PRICE);
    assert_eq!(r, Err(Ok(Error::WrongToken)));
    assert_eq!(s.registry.get(&s.merchant, &7).status, Status::Open);
}

#[test]
fn emits_the_paid_event() {
    let s = setup();
    s.registry
        .create(&s.merchant, &99, &s.usd.address, &PRICE, &0);
    s.registry
        .pay(&s.payer, &s.merchant, &99, &s.usd.address, &PRICE);

    let expected = InvoicePaid {
        merchant: s.merchant.clone(),
        id: 99,
        payer: s.payer.clone(),
        token: s.usd.address.clone(),
        amount: PRICE,
    };
    // events().all() lists this invocation's events; ours is the last (the token's transfer
    // event comes first).
    let events = s.env.events().all().filter_by_contract(&s.registry.address);
    assert_eq!(
        events,
        std::vec![expected.to_xdr(&s.env, &s.registry.address)]
    );
}

#[test]
fn rejects_expired_and_cancelled() {
    let s = setup();
    s.env.ledger().set_timestamp(1_000);
    s.registry
        .create(&s.merchant, &1, &s.usd.address, &PRICE, &2_000);
    s.registry
        .create(&s.merchant, &2, &s.usd.address, &PRICE, &0);

    s.env.ledger().set_timestamp(2_001);
    let r = s
        .registry
        .try_pay(&s.payer, &s.merchant, &1, &s.usd.address, &PRICE);
    assert_eq!(r, Err(Ok(Error::Expired)));

    s.registry.cancel(&s.merchant, &2);
    let r = s
        .registry
        .try_pay(&s.payer, &s.merchant, &2, &s.usd.address, &PRICE);
    assert_eq!(r, Err(Ok(Error::NotOpen)));
}

#[test]
fn rejects_duplicate_ids_and_bad_amounts() {
    let s = setup();
    s.registry
        .create(&s.merchant, &5, &s.usd.address, &PRICE, &0);
    let dup = s
        .registry
        .try_create(&s.merchant, &5, &s.usd.address, &PRICE, &0);
    assert_eq!(dup, Err(Ok(Error::AlreadyExists)));
    let zero = s
        .registry
        .try_create(&s.merchant, &6, &s.usd.address, &0, &0);
    assert_eq!(zero, Err(Ok(Error::InvalidAmount)));

    // Another business can use the same id: ids are per business.
    let other = Address::generate(&s.env);
    s.registry.create(&other, &5, &s.usd.address, &PRICE, &0);
}

#[test]
fn unknown_invoice_is_not_found() {
    let s = setup();
    let r = s
        .registry
        .try_pay(&s.payer, &s.merchant, &404, &s.usd.address, &PRICE);
    assert_eq!(r, Err(Ok(Error::NotFound)));
}
