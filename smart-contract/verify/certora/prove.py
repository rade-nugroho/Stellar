"""Proves rules.rs about the purse with Certora's prover, in Certora's cloud. See README.md.

    prove.py            every rule has to be Verified, and the one that is wrong on purpose Violated
    prove.py breaks     puts one mistake at a time into the purse, and the rule about it has to be Violated
    prove.py [breaks] <name> ...    only these
    prove.py --build    only compiles, and sends nothing
"""
import json, os, re, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

here = os.path.dirname(os.path.abspath(__file__))
work = f"{here}/target"
PURSE = open(f"{here}/../../purse/src/lib.rs").read()
ENV = {**os.environ, "STELLAR_CLI_VERSION": "30.1.0", "SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2": "1"}
ENV.pop("CARGO_TARGET_DIR", None)  # proofs that share one could send each other's wasm


def replace(source, old, new):
    assert source.count(old) == 1, f"the purse has changed, look at this again: {old}"
    return source.replace(old, new)


def cut(source, start, end):
    """Takes out from `start` to the first `end` after it."""
    assert source.count(start) == 1, f"the purse has changed, look at this again: {start}"
    first = source.index(start)
    return source[:first] + source[source.index(end, first) + len(end) :]


# ---------- copies of the purse. Each leaves out checks, which only lets more through, so what holds for it holds for
# the purse: a check can refuse a payment, but changes neither the payment nor what is stored. ----------


def whole(source=PURSE):
    """Without the ML-DSA check, which the prover does not know. What holds here holds for a forged signature too."""
    source = replace(source, "        env.crypto().ml_dsa_65_verify(&public_key, &message, &signature, &context);\n",
                     "        let _ = (&public_key, &message, &signature, &context);\n")
    return replace(source, "#[cfg(test)]\nmod test;\n", "mod rules;\n")


def unsigned(source=PURSE):
    """Without the whole question of who signed, and whether the treasury is frozen."""
    source = whole(source)
    first = source.index("        let treasury: Address = get(&env, &DataKey::Treasury);\n        let status = Treasury")
    last = source.index("        // One signature may cover a whole tree")
    mine = "        let _ = (signature_payload, signature);\n        let me = env.current_contract_address();\n"
    return source[:first] + mine + source[last:]


CHECKS = {
    "token": "        if call.contract != get(",
    "from": "        if from != me {",
    "amount": "        if amount <= 0 {",
    "payee": "        if !get::<Vec<Address>>(&env, &DataKey::Payees).contains(&to) {",
    "payment": "        if amount > limits.per_payment {",
}


def only(part):
    """`unsigned` with one of its checks left, for questions that take too long otherwise. "day" keeps the bookkeeping."""

    def copy(source=PURSE):
        source = unsigned(source)
        for name, start in CHECKS.items():
            if name != part:
                source = cut(source, start, "\n        }\n")
        if part != "day":
            source = cut(source, "        let mut usage = usage_now(&env);\n", "set(&DataKey::Usage, &usage);\n")
        if part not in ("day", "payment"):
            source = replace(source, "        let limits: Limits = get(&env, &DataKey::Limits);\n", "")
        return source

    return copy


OWNER = ["only_the_owner_sets_limits", "only_the_owner_sets_payees", "only_the_owner_takes_money_back"]
DAY = ["a_new_day_stays_within_its_limit", "the_same_day_stays_within_its_limit"]
COUNTS = ["the_first_payment_of_a_day_counts_in_full", "a_later_payment_counts_in_full"]
POSSIBLE = ["a_payment_can_be_approved", "limits_can_be_set", "payee_can_be_added", "payee_can_be_removed", "money_can_be_taken_back"]
WRONG = "wrong_every_payment_is_small"

PROOFS = {
    "whole": (whole, [*POSSIBLE, *OWNER, "a_payment_is_in_usdc", "a_refused_payment_changes_nothing",
                      "no_payee_that_loses_the_money", WRONG]),
    "amount": (only("amount"), ["a_payment_is_above_zero"]),
    "payment": (only("payment"), ["a_payment_is_within_its_limit"]),
    "from": (only("from"), ["a_payment_is_its_own_money"]),
    "payee": (only("payee"), ["a_payment_goes_to_an_approved_payee"]),
    "day": (only("day"), DAY),
    "counts": (only("day"), COUNTS),
}


def off(check):
    return f"        if {check} {{", f"        if false && {check} {{"


BREAKS = {
    "no limit per payment": (unsigned, ["a_payment_is_within_its_limit"], *off("amount > limits.per_payment")),
    "zero is an amount": (unsigned, ["a_payment_is_above_zero"], "        if amount <= 0 {", "        if amount < 0 {"),
    "any token": (unsigned, ["a_payment_is_in_usdc"],
                  "        if call.contract != get(&env, &DataKey::Usdc)\n            || call.fn_name", "        if call.fn_name"),
    "a refusal counts": (unsigned, ["a_refused_payment_changes_nothing"], "        if usage.paid_today > limits.per_day {",
                         "        env.storage().instance().set(&DataKey::Usage, &usage);\n        if usage.paid_today > limits.per_day {"),
    "nobody signs": (unsigned, OWNER, "    treasury.require_auth();\n", ""),
    "limits below zero": (unsigned, OWNER[:1], "        authorize(&env);\n        check_limits(&limits)?;\n", "        authorize(&env);\n"),
    "the purse pays itself": (unsigned, ["no_payee_that_loses_the_money"],
                              "if payee == env.current_contract_address() || payee == get(&env, &DataKey::Usdc) {",
                              "if payee == get(&env, &DataKey::Usdc) {"),
    "someone else's money": (only("from"), ["a_payment_is_its_own_money"], *off("from != me")),
    "any payee": (only("payee"), ["a_payment_goes_to_an_approved_payee"], *off("!get::<Vec<Address>>(&env, &DataKey::Payees).contains(&to)")),
    "no limit per day": (only("day"), DAY, *off("usage.paid_today > limits.per_day")),
    "a payment is not counted": (only("day"), COUNTS, "        usage.paid_today += amount;\n", ""),
}


def macros():
    """soroban-sdk 30 reads structs with a host function that the prover does not know yet. The one before it does the
    same for a map that has every field, and the purse writes no other."""
    folder = f"{work}/macros"
    if not os.path.exists(folder):
        subprocess.run(["cargo", "fetch", "--manifest-path", f"{here}/../../Cargo.toml"], check=True)
        found = subprocess.run(["cargo", "metadata", "--format-version=1", "--manifest-path", f"{here}/../../Cargo.toml"],
                               check=True, capture_output=True, text=True)
        [crate] = [p for p in json.loads(found.stdout)["packages"] if p["name"] == "soroban-sdk-macros"]
        shutil.copytree(os.path.dirname(crate["manifest_path"]), folder)
        struct = f"{folder}/src/derive_struct.rs"
        source = replace(open(struct).read(), "env.sparse_map_unpack_to_slice(", "env.map_unpack_to_slice(")
        os.chmod(struct, 0o644)
        open(struct, "w").write(source)
    return folder


def folder_for(name, source, rules):
    folder = f"{work}/{re.sub('[^a-z]+', '-', name)}"
    shutil.rmtree(f"{folder}/.certora_internal", ignore_errors=True)
    os.makedirs(f"{folder}/src", exist_ok=True)
    shutil.copytree(macros(), f"{folder}/macros", dirs_exist_ok=True)
    for file in ("Cargo.toml", "Cargo.lock"):
        shutil.copy(f"{here}/{file}", folder)
    shutil.copy(f"{here}/rules.rs", f"{folder}/src/rules.rs")
    open(f"{folder}/src/lib.rs", "w").write(source)
    conf = {"rule": rules, "optimistic_loop": True, "loop_iter": "9", "smt_timeout": "1800"}
    json.dump(conf, open(f"{folder}/Purse.conf", "w"), indent=4)
    return folder


def ask(name, source, rules):
    """What the prover says about each rule."""
    folder = folder_for(name, source, rules)
    if "--build" in sys.argv:
        command = ["cargo", "build", "--locked", "--release", "--target", "wasm32v1-none", "--features", "certora"]
        subprocess.run(command, cwd=folder, env=ENV, check=True, capture_output=True)
        return dict.fromkeys(rules, "compiled")
    with open(f"{folder}/log.txt", "w") as log:
        subprocess.run(["certoraSorobanProver", "Purse.conf", "--wait_for_results", "all"], cwd=folder, env=ENV, stdout=log, stderr=log)
    said = open(f"{folder}/log.txt").read()
    why = [line for line in re.findall(r"^ERROR: (.*)", said, re.M) if "found violations" not in line]
    none = f"no answer. {why[-1] if why else 'See'} ({folder}/log.txt)"
    return {rule: (re.findall(rf"^(Verified|Violated): {rule}(?:-|\s|$)", said, re.M) or [none])[0] for rule in rules}


def main():
    names = [arg for arg in sys.argv[1:] if arg not in ("breaks", "--build")]
    is_breaking = "breaks" in sys.argv
    if "--build" not in sys.argv and not os.environ.get("CERTORAKEY"):
        sys.exit("Set CERTORAKEY to a key from https://www.certora.com/signup?plan=prover")
    macros()
    jobs = {}
    for name, (copy, rules, *mistake) in (BREAKS if is_breaking else PROOFS).items():
        if not names or name in names:
            jobs[name] = (name, copy(replace(PURSE, *mistake) if mistake else PURSE), rules)
    assert jobs, "no such name"
    is_bad = False
    with ThreadPoolExecutor(3) as pool:
        for name, found in zip(jobs, pool.map(lambda job: ask(*job), jobs.values())):
            for rule, answer in found.items():
                want = "Violated" if is_breaking or rule == WRONG else "Verified"
                is_right = answer in (want, "compiled")
                is_bad |= not is_right
                print(f"{'ok ' if is_right else 'BAD'} {name}: {rule}: {answer}", flush=True)
    sys.exit(is_bad)


main()
