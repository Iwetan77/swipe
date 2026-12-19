//! # Invoice registry
//!
//! A business records an invoice ("pay me 12.50 USDC for invoice 42"), and a payer pays it.
//! Paying moves the token from the payer to the business and records the invoice as paid in
//! the same call, so either both happen or neither does. The `InvoicePaid` event it emits is
//! the receipt: anyone can read it from the chain and check who paid what, for which invoice.
//!
//! Rules this contract enforces:
//! - only the business can create or cancel its own invoices;
//! - an invoice is paid at most once;
//! - the payer must pay exactly the invoice's token and amount;
//! - an expired or cancelled invoice can't be paid.

// Contracts run without Rust's standard library (no files, threads or heap allocator by
// default). The Soroban SDK gives us the types we need instead.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

/// Storage entries live this many ledgers (~30 days at ~5s a ledger) after each touch.
const TTL_EXTEND_TO: u32 = 518_400;
/// When an entry has fewer ledgers left than this (~7 days), we extend it again.
const TTL_THRESHOLD: u32 = 120_960;

/// Where an invoice is in its life.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Open,
    Paid,
    Cancelled,
}

/// One invoice, as stored on-chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invoice {
    /// The token contract to pay in (e.g. the USDC Stellar Asset Contract).
    pub token: Address,
    /// Amount in the token's base units (USDC has 7 decimals: 1 dollar = 10_000_000).
    pub amount: i128,
    /// Unix time in seconds after which the invoice can't be paid. 0 means it never expires.
    pub expires_at: u64,
    pub status: Status,
    /// Who paid, once paid.
    pub payer: Option<Address>,
}

/// Keys for the contract's storage. An invoice is keyed by its business *and* its id, so one
/// business can never touch, or squat on, another business's invoice ids.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Invoice(Address, u64),
}

/// Errors a caller can get back. The numbers are stable: clients match on them.
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyExists = 1,
    NotFound = 2,
    NotOpen = 3,
    WrongToken = 4,
    WrongAmount = 5,
    Expired = 6,
    InvalidAmount = 7,
}

/// The receipt. Topics (indexed, filterable with RPC `getEvents`) are the event name, the
/// business and the invoice id; the rest is data.
#[contractevent(topics = ["invoice_paid"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoicePaid {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub id: u64,
    pub payer: Address,
    pub token: Address,
    pub amount: i128,
}

#[contract]
pub struct InvoiceRegistry;

#[contractimpl]
impl InvoiceRegistry {
    /// The business records a new invoice. `id` is chosen by the business (Swipe uses the same
    /// 64-bit number as the invoice's muxed-address id, so both payment paths share one id).
    pub fn create(
        env: Env,
        merchant: Address,
        id: u64,
        token: Address,
        amount: i128,
        expires_at: u64,
    ) -> Result<(), Error> {
        // Only the business itself (its account's signers) can create its invoices.
        merchant.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let key = DataKey::Invoice(merchant, id);
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyExists);
        }
        let invoice = Invoice {
            token,
            amount,
            expires_at,
            status: Status::Open,
            payer: None,
        };
        save(&env, &key, &invoice);
        Ok(())
    }

    /// Pay an invoice. The payer names the token and amount they agree to pay, so the
    /// authorization they sign shows the exact money leaving; the contract checks it matches.
    pub fn pay(
        env: Env,
        payer: Address,
        merchant: Address,
        id: u64,
        token: Address,
        amount: i128,
    ) -> Result<(), Error> {
        // The payer must authorize this exact call (payer, merchant, id, token, amount).
        payer.require_auth();
        let key = DataKey::Invoice(merchant.clone(), id);
        let mut invoice = load(&env, &key)?;

        if invoice.status != Status::Open {
            // Already paid or cancelled: this is what stops a double payment.
            return Err(Error::NotOpen);
        }
        if invoice.token != token {
            return Err(Error::WrongToken);
        }
        if invoice.amount != amount {
            return Err(Error::WrongAmount);
        }
        if invoice.expires_at != 0 && env.ledger().timestamp() > invoice.expires_at {
            return Err(Error::Expired);
        }

        // Mark it paid *before* moving money, so even a token contract that called back into
        // us could not pay the same invoice twice.
        invoice.status = Status::Paid;
        invoice.payer = Some(payer.clone());
        save(&env, &key, &invoice);

        // Move the money. If the payer lacks funds this panics and the whole call is undone,
        // including the "paid" mark above.
        token::Client::new(&env, &token).transfer(&payer, &merchant, &amount);

        InvoicePaid {
            merchant,
            id,
            payer,
            token,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// The business cancels an invoice that hasn't been paid.
    pub fn cancel(env: Env, merchant: Address, id: u64) -> Result<(), Error> {
        merchant.require_auth();
        let key = DataKey::Invoice(merchant, id);
        let mut invoice = load(&env, &key)?;
        if invoice.status != Status::Open {
            return Err(Error::NotOpen);
        }
        invoice.status = Status::Cancelled;
        save(&env, &key, &invoice);
        Ok(())
    }

    /// Read an invoice. Anyone can call this; it changes nothing.
    pub fn get(env: Env, merchant: Address, id: u64) -> Result<Invoice, Error> {
        load(&env, &DataKey::Invoice(merchant, id))
    }
}

/// Write an invoice and keep it alive for another ~30 days.
fn save(env: &Env, key: &DataKey, invoice: &Invoice) {
    let storage = env.storage().persistent();
    storage.set(key, invoice);
    storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// Read an invoice, or `NotFound`. The `?` operator in callers returns that error early.
fn load(env: &Env, key: &DataKey) -> Result<Invoice, Error> {
    env.storage().persistent().get(key).ok_or(Error::NotFound)
}

#[cfg(test)]
mod test;
