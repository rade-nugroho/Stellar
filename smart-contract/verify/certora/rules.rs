//! What Certora proves about the purse. prove.py puts this next to a copy of the purse and says what the copy leaves out.
use cvlr::{cvlr_assert, cvlr_assume, cvlr_satisfy, nondet};
use cvlr_soroban::{is_auth, nondet_address, nondet_bytes1};
use cvlr_soroban_derive::rule;
use soroban_sdk::{
    auth::{Context, ContractContext, CustomAccountInterface},
    Address, BytesN, Env, IntoVal, Symbol, TryFromVal, Val, Vec,
};

use crate::{get, usage_now, DataKey, Limits, Purse, Signature};

fn any_bytes<const N: usize>(e: &Env) -> BytesN<N> {
    let v: u64 = nondet();
    BytesN::try_from_val(e, &Val::from_payload((v << 8) | 72)).ok().unwrap()
}

/// Asks the account to approve one call of `transfer`, with any signature.
fn ask(e: &Env, token: &Address, from: &Address, to: &Address, amount: i128) -> bool {
    let call = ContractContext {
        contract: token.clone(),
        fn_name: Symbol::new(e, "transfer"),
        args: (from.clone(), to.clone(), amount).into_val(e),
    };
    let payload = e.crypto().sha256(&nondet_bytes1());
    let signature = Signature { public_key: any_bytes(e), signature: any_bytes(e) };
    Purse::__check_auth(e.clone(), payload, signature, Vec::from_array(e, [Context::Contract(call)])).is_ok()
}

/// Some payment is approved. If not, the other rules say nothing.
#[rule]
pub fn a_payment_can_be_approved(e: Env, amount: i128) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_satisfy!(true);
}

/// An approved payment is above zero.
#[rule]
pub fn a_payment_is_above_zero(e: Env, amount: i128) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_assert!(amount > 0);
}

/// It is within the limit per payment.
#[rule]
pub fn a_payment_is_within_its_limit(e: Env, amount: i128) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    let limits: Limits = get(&e, &DataKey::Limits);
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_assert!(amount <= limits.per_payment);
}

/// It is in USDC.
#[rule]
pub fn a_payment_is_in_usdc(e: Env, amount: i128) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    let usdc: Address = get(&e, &DataKey::Usdc);
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_assert!(token == usdc);
}

/// It is this account's own money.
#[rule]
pub fn a_payment_is_its_own_money(e: Env, amount: i128) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_assert!(from == e.current_contract_address());
}

/// It goes to someone on the owner's list.
#[rule]
pub fn a_payment_goes_to_an_approved_payee(e: Env, amount: i128) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    let is_approved = get::<Vec<Address>>(&e, &DataKey::Payees).contains(&to);
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_assert!(is_approved);
}

/// Only the treasury, and so the owner, changes the limits, and never below zero.
#[rule]
pub fn only_the_owner_sets_limits(e: Env, per_payment: i128, per_day: i128) {
    let treasury: Address = get(&e, &DataKey::Treasury);
    let is_ok = Purse::set_limits(e.clone(), Limits { per_payment, per_day }).is_ok();
    cvlr_assert!(is_auth(treasury));
    cvlr_assert!(!is_ok || (per_payment >= 0 && per_day >= 0));
}

#[rule]
pub fn only_the_owner_sets_payees(e: Env, approved: bool) {
    let treasury: Address = get(&e, &DataKey::Treasury);
    let _ = Purse::set_payee(e.clone(), nondet_address(), approved);
    cvlr_assert!(is_auth(treasury));
}

#[rule]
pub fn only_the_owner_takes_money_back(e: Env) {
    let treasury: Address = get(&e, &DataKey::Treasury);
    let _ = Purse::take_back(e.clone());
    cvlr_assert!(is_auth(treasury));
}

/// A refused payment does not count.
#[rule]
pub fn a_refused_payment_changes_nothing(e: Env, amount: i128) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    let before = usage_now(&e).paid_today;
    cvlr_assume!(!ask(&e, &token, &from, &to, amount));
    cvlr_assert!(usage_now(&e).paid_today == before);
}

/// Neither the purse itself nor the USDC contract gets onto the list.
#[rule]
pub fn no_payee_that_loses_the_money(e: Env) {
    let payee = nondet_address();
    let usdc: Address = get(&e, &DataKey::Usdc);
    cvlr_assume!(!get::<Vec<Address>>(&e, &DataKey::Payees).contains(&payee));
    cvlr_assume!(Purse::set_payee(e.clone(), payee.clone(), true).is_ok());
    cvlr_assert!(payee != usdc && payee != e.current_contract_address());
}

fn is_new_day(e: &Env) -> bool {
    get::<crate::Usage>(e, &DataKey::Usage).day != e.ledger().timestamp() / crate::SECONDS_PER_DAY
}

// The two questions about a day, each in two cases that together are every case. One rule for both takes too long.
fn day_stays_within(e: Env, amount: i128, new_day: bool) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    cvlr_assume!(is_new_day(&e) == new_day);
    let limits: Limits = get(&e, &DataKey::Limits);
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_assert!(usage_now(&e).paid_today <= limits.per_day);
}
#[rule]
pub fn a_new_day_stays_within_its_limit(e: Env, amount: i128) { day_stays_within(e, amount, true) }
#[rule]
pub fn the_same_day_stays_within_its_limit(e: Env, amount: i128) { day_stays_within(e, amount, false) }

fn counts_in_full(e: Env, amount: i128, new_day: bool) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    cvlr_assume!(is_new_day(&e) == new_day);
    let before = usage_now(&e).paid_today;
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_assert!(usage_now(&e).paid_today == before + amount);
}
#[rule]
pub fn the_first_payment_of_a_day_counts_in_full(e: Env, amount: i128) { counts_in_full(e, amount, true) }
#[rule]
pub fn a_later_payment_counts_in_full(e: Env, amount: i128) { counts_in_full(e, amount, false) }

/// Wrong on purpose, to see that the prover finds mistakes. Has to be violated.
#[rule]
pub fn wrong_every_payment_is_small(e: Env, amount: i128) {
    let (token, from, to) = (nondet_address(), nondet_address(), nondet_address());
    cvlr_assume!(ask(&e, &token, &from, &to, amount));
    cvlr_assert!(amount < 1_000);
}

// The owner's orders can succeed. Without these, the rules about them could be true for no reason.
#[rule]
pub fn limits_can_be_set(e: Env, a: i128, b: i128) {
    cvlr_assume!(Purse::set_limits(e, Limits { per_payment: a, per_day: b }).is_ok());
    cvlr_satisfy!(true);
}

#[rule]
pub fn payee_can_be_added(e: Env) {
    cvlr_assume!(Purse::set_payee(e, nondet_address(), true).is_ok());
    cvlr_satisfy!(true);
}

#[rule]
pub fn payee_can_be_removed(e: Env) {
    cvlr_assume!(Purse::set_payee(e, nondet_address(), false).is_ok());
    cvlr_satisfy!(true);
}

#[rule]
pub fn money_can_be_taken_back(e: Env) {
    cvlr_assume!(Purse::take_back(e).is_ok());
    cvlr_satisfy!(true);
}
