//! # Payout batch
//!
//! A business pays many people in one call: payroll, suppliers, refunds. The business signs
//! once for the whole batch. Each line is paid on its own, so one bad line (a payee who can't
//! hold the token yet, say) doesn't stop the others; every line gets a `PayoutLine` event
//! saying whether it was paid, and the batch ends with a `PayoutDone` event with the totals.
//!
//! Rules this contract enforces:
//! - only the business itself can pay out from its account;
//! - a batch id is used once per business, so a retried batch can never pay anyone twice;
//! - every amount must be above zero, and a batch has at most `MAX_LINES` lines.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Vec,
};

/// The most lines one batch may carry. Each line is a token transfer; this keeps a batch well
/// inside one transaction's resource limits.
pub const MAX_LINES: u32 = 60;

/// A batch id stays recorded this many ledgers (~30 days at ~5s a ledger) after it runs, long
/// enough that no sane retry arrives later.
const TTL_EXTEND_TO: u32 = 518_400;

/// One person to pay. `reference` is the business's own number for the line (a payslip, an
/// invoice), carried into the event so its books can match the payment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Line {
    pub to: Address,
    pub amount: i128,
    pub reference: u64,
}

/// What happened to the batch, returned to the caller and kept on-chain under its id.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Summary {
    pub paid_count: u32,
    pub paid_total: i128,
    pub failed_count: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// The summary of batch `id` run by business `from`: its presence means "already run".
    Batch(Address, u64),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// This business already ran a batch with this id.
    AlreadyRun = 1,
    /// The batch has no lines.
    Empty = 2,
    /// More than `MAX_LINES` lines.
    TooManyLines = 3,
    /// A line's amount is zero or negative.
    InvalidAmount = 4,
}

/// One line's outcome. Topics: the business and the batch id, so a business can read back
/// every line of one batch with a single RPC event filter.
#[contractevent(topics = ["payout_line"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutLine {
    #[topic]
    pub from: Address,
    #[topic]
    pub batch: u64,
    /// Position in the batch, from 0.
    pub index: u32,
    pub to: Address,
    pub amount: i128,
    pub reference: u64,
    /// true: the money moved. false: the transfer was refused and nothing moved for this line.
    pub paid: bool,
}

/// The batch's totals, after every line.
#[contractevent(topics = ["payout_done"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutDone {
    #[topic]
    pub from: Address,
    #[topic]
    pub batch: u64,
    pub token: Address,
    pub paid_count: u32,
    pub paid_total: i128,
    pub failed_count: u32,
}

#[contract]
pub struct PayoutBatch;

#[contractimpl]
impl PayoutBatch {
    /// Pay every line from `from`'s balance of `token`. The business signs this one call; the
    /// signature covers each transfer inside it, with these exact payees and amounts.
    pub fn pay(
        env: Env,
        from: Address,
        batch: u64,
        token: Address,
        lines: Vec<Line>,
    ) -> Result<Summary, Error> {
        // The business authorizes the whole batch, lines included.
        from.require_auth();

        if lines.is_empty() {
            return Err(Error::Empty);
        }
        if lines.len() > MAX_LINES {
            return Err(Error::TooManyLines);
        }
        // Check every amount before paying anyone, so a typo refuses the batch as a whole
        // instead of paying half of it.
        for line in lines.iter() {
            if line.amount <= 0 {
                return Err(Error::InvalidAmount);
            }
        }

        let key = DataKey::Batch(from.clone(), batch);
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyRun);
        }

        let client = token::TokenClient::new(&env, &token);
        let mut summary = Summary {
            paid_count: 0,
            paid_total: 0,
            failed_count: 0,
        };

        for (index, line) in lines.iter().enumerate() {
            // `try_transfer` hands back the token's refusal instead of aborting the whole call,
            // and the host undoes anything that one transfer changed. So a failed line moves
            // nothing, and the lines after it still run.
            let paid = matches!(
                client.try_transfer(&from, &line.to, &line.amount),
                Ok(Ok(()))
            );
            if paid {
                summary.paid_count += 1;
                // overflow-checks are on in release builds: an overflow aborts, never wraps.
                summary.paid_total += line.amount;
            } else {
                summary.failed_count += 1;
            }
            PayoutLine {
                from: from.clone(),
                batch,
                index: index as u32,
                to: line.to.clone(),
                amount: line.amount,
                reference: line.reference,
                paid,
            }
            .publish(&env);
        }

        // Remember the batch so the same id can't run again.
        env.storage().persistent().set(&key, &summary);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_EXTEND_TO, TTL_EXTEND_TO);

        PayoutDone {
            from,
            batch,
            token,
            paid_count: summary.paid_count,
            paid_total: summary.paid_total,
            failed_count: summary.failed_count,
        }
        .publish(&env);
        Ok(summary)
    }

    /// The summary of a batch that has run, if any.
    pub fn get(env: Env, from: Address, batch: u64) -> Option<Summary> {
        env.storage().persistent().get(&DataKey::Batch(from, batch))
    }
}

#[cfg(test)]
mod test;
