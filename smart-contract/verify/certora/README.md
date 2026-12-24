# Proofs for the purse

[Certora's prover](https://github.com/Certora/CertoraProver) checks the purse's rules
for every input and every state its storage can be in, for one call at a time.

## What is proven

| Question | Rule in [`rules.rs`](rules.rs) |
|---|---|
| An approved payment is above zero | `a_payment_is_above_zero` |
| It is within the limit per payment | `a_payment_is_within_its_limit` |
| It is in USDC | `a_payment_is_in_usdc` |
| It spends the purse's own money | `a_payment_is_its_own_money` |
| It goes to an approved payee | `a_payment_goes_to_an_approved_payee` |
| The day's total stays within the limit per day | `a_new_day_stays_within_its_limit`, `the_same_day_stays_within_its_limit` |
| Every payment counts in full | `the_first_payment_of_a_day_counts_in_full`, `a_later_payment_counts_in_full` |
| A refused payment does not count | `a_refused_payment_changes_nothing` |
| Only the owner sets limits and payees, and takes the money back | `only_the_owner_…` |
| Neither the purse nor the USDC contract becomes a payee | `no_payee_that_loses_the_money` |

The rules in `POSSIBLE` in [`prove.py`](prove.py) show that a payment and each of the
owner's orders can succeed at all. Without them the others could be true for no reason.

## What is left out

- **The signature.** The prover does not know `ml_dsa_65_verify`, so every copy of the
  purse leaves that check out. The proofs say what a payment can do, not who signed it.
  The tests in [`../../purse/src/test.rs`](../../purse/src/test.rs) cover the signature.
- **The freeze.** No rule asks whether a frozen treasury stops the purse. The tests do.
- **More than one call.** A rule looks at one call from any state, not at a sequence.
- **More than one payment in one signature.** Each rule asks about a single `transfer`.
- **Loops** are followed for 9 rounds, and longer ones are assumed not to occur
  (`optimistic_loop`). The list of payees can hold 20.
- **The deployed wasm.** The prover gets a wasm built from a changed copy of the source.

`prove.py` makes the copies from `../../purse/src/lib.rs` each time, and stops when the
lines it changes are no longer there. For the questions about its amount, limits,
sender and payee it also takes out the other checks of a payment, or the prover takes
too long. That only lets more payments
through, so what holds without those checks holds with them.

It also changes one line in a copy of `soroban-sdk-macros` 30.1.0: the prover does not
know `sparse_map_unpack_to_slice` yet, and `map_unpack_to_slice` reads the same fields.

## Run it

**This sends the source of the purse and the rules to Certora's servers.** You need the
tools for building the contract, `python3`, and:

- a key from [Certora](https://www.certora.com/signup?plan=prover), in `CERTORAKEY`
- `pip install certora-cli==8.22.0`

```sh
python3 prove.py --build  # only compiles the copies, and sends nothing
python3 prove.py          # the proofs
python3 prove.py breaks   # puts in one mistake at a time, and the rule about it has to notice
```

`no answer` means that the prover gave up or refused, not that the rule is wrong. The
reason stands next to it. A proof takes from a few minutes to half an hour. The free minutes of a month are not enough for the proofs
and all mistakes together. A name runs a part: `python3 prove.py breaks "any payee"`.
The proofs do not run in CI.
