// Signing in and up with a Stellar wallet: SEP-10 challenges, signed here the way a wallet signs them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Account, BASE_FEE, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { App, MINUTE, SESSION, cookies, host, isIn, listen, me, owner, rpc, signInTo, signUp, walletProof, withKey } from "./app.ts";

const byWallet = new App("wallet", true), byPassword = new App("linked", true), untouched = new App("nobody", true);
const wallet = Keypair.random(), other = Keypair.random();
before(async () => {
  await listen(rpc);
  await Promise.all([byWallet, byPassword, untouched].map((app) => app.start()));
});
after(() => {
  rpc.close();
  for (const app of [byWallet, byPassword, untouched]) app.clean();
});
const enter = async (app: App, key: Keypair, headers = {}) => app.ask("POST /api/account/wallet", { transaction: await walletProof(app, key) }, headers);

test("the challenge can never move anything, and names this server", async () => {
  const { body } = await byWallet.ask(`GET /api/account/wallet?address=${wallet.publicKey()}`);
  const tx: any = TransactionBuilder.fromXdr(body.transaction, body.network);
  assert.equal(body.network, Networks.STANDALONE);
  assert.equal(tx.sequence, "0"); // the network takes no such transaction
  assert.ok(tx.operations.every((o: any) => o.type === "manageData"));
  assert.equal(tx.operations[0].name, `${host(byWallet)} auth`);
  for (const wrong of ["", "?address=", "?address=junk", `?address=${owner.publicKey}`, `?address=${wallet.secret()}`])
    assert.equal((await byWallet.ask(`GET /api/account/wallet${wrong}`)).code, 400, wrong);
});

test("signing up with a wallet still takes the code from the log, and a real signature", async () => {
  const transaction = await walletProof(byWallet, wallet);
  assert.equal((await byWallet.ask("POST /api/account/sign-up", { code: "0000", transaction })).code, 403);
  assert.equal((await byWallet.ask("POST /api/account/sign-up", { code: byWallet.code(), transaction: await walletProof(byWallet, wallet, other) })).code, 403);
  assert.equal((await byWallet.ask("GET /api/account")).body.exists, false);
  const done = await byWallet.ask("POST /api/account/sign-up", { code: byWallet.code(), transaction });
  assert.equal(done.code, 200);
  const { name, role, wallet: linked, password } = (await byWallet.ask("GET /api/account", {}, cookies(done))).body;
  assert.deepEqual([role, linked, password], ["admin", wallet.publicKey(), false]);
  assert.match(name, /^G.{3}…/);
});

test("the wallet opens the server again, and no other wallet, password or used signature does", async () => {
  assert.ok(await isIn(byWallet, cookies(await enter(byWallet, wallet))));
  assert.equal((await enter(byWallet, other)).code, 403);
  for (const password of ["", "undefined", "null", me.password]) assert.equal((await signInTo(byWallet, { password })).code, 403, password);
  await byWallet.wait(61 * MINUTE);
  const transaction = await walletProof(byWallet, wallet);
  assert.equal((await byWallet.ask("POST /api/account/wallet", { transaction })).code, 200);
  assert.equal((await byWallet.ask("POST /api/account/wallet", { transaction })).code, 403, "used twice");
  const late = await walletProof(byWallet, wallet);
  await byWallet.wait(6 * MINUTE);
  assert.equal((await byWallet.ask("POST /api/account/wallet", { transaction: late })).code, 403, "too old");
});

test("one signature sent twice at the same moment opens one session", async () => {
  await byWallet.wait(61 * MINUTE);
  const transaction = await walletProof(byWallet, wallet);
  const both = await Promise.all([1, 2].map(() => byWallet.ask("POST /api/account/wallet", { transaction })));
  assert.equal(both.filter((r) => r.code === 200).length, 1);
});

test("nothing that this server did not make itself opens it", async () => {
  // Another server's challenge, one for another name, and an order of one's own.
  const own = new TransactionBuilder(new Account(wallet.publicKey(), "-1"), { fee: BASE_FEE, networkPassphrase: Networks.STANDALONE })
    .addOperation(Operation.manageData({ name: `${host(byWallet)} auth`, value: "x".repeat(64) })).setTimeout(300).build();
  own.sign(wallet);
  const { body } = await byWallet.ask(`GET /api/account/wallet?address=${wallet.publicKey()}`);
  for (const transaction of [undefined, null, "", "junk", 5, {}, own.toXdr(), body.transaction, await walletProof(untouched, wallet)]) {
    await byWallet.wait(61 * MINUTE);
    assert.equal((await byWallet.ask("POST /api/account/wallet", { transaction })).code, 403, String(transaction).slice(0, 20));
  }
  const at = "10.0.0.66:4000"; // an address that is not this server's
  assert.equal((await byWallet.ask(`GET /api/account/wallet?address=${wallet.publicKey()}`, {}, { host: at })).code, 403);
  assert.equal((await enter(byWallet, wallet, { host: at })).code, 403);
});

test("a stranger's tries don't keep the wallet out", async () => {
  for (let i = 0; i < 8; i++) {
    assert.equal((await enter(byWallet, other)).code, 403);
    assert.equal((await byWallet.ask("POST /api/account/wallet", { transaction: "junk" })).code, 403);
  }
  assert.equal((await enter(byWallet, wallet)).code, 200);
});

test("an address that is too long for a challenge is refused in plain words", async () => {
  const at = `${"a".repeat(40)}.${"b".repeat(20)}.example`, long = new App("long", true, { DOMAIN: at });
  await long.start();
  try {
    const reply = await long.ask(`GET /api/account/wallet?address=${wallet.publicKey()}`, {}, { host: at });
    assert.deepEqual([reply.code, /too long/.test(reply.body.error)], [409, true]);
  } finally {
    long.clean();
  }
});

test("a server without an account says so", async () => {
  assert.equal((await enter(untouched, wallet)).code, 409);
});

test("connecting a wallet takes the password too, and ends every other session", async () => {
  const session = cookies(await signUp(byPassword)), another = cookies(await signInTo(byPassword), SESSION);
  const link = async (password: string, key = wallet, headers = session) =>
    byPassword.ask("POST /api/account/wallet/link", { password, transaction: await walletProof(byPassword, key) }, headers);
  assert.equal((await enter(byPassword, wallet)).code, 403);
  assert.equal((await byPassword.ask("POST /api/account/wallet/link", { password: me.password, transaction: await walletProof(byPassword, wallet) })).code, 401);
  assert.equal((await link("not the password")).code, 403);
  assert.equal((await byPassword.ask("POST /api/account/wallet/link", { password: me.password, transaction: await walletProof(byPassword, wallet, other) }, session)).code, 403);
  assert.equal((await byPassword.ask("GET /api/account", {}, session)).body.wallet, undefined);
  const done = await link(me.password);
  assert.equal(done.code, 200);
  assert.ok(!(await isIn(byPassword, another)) && (await isIn(byPassword, cookies(done))));
  assert.ok(await isIn(byPassword, cookies(await enter(byPassword, wallet))));
  assert.equal((await signInTo(byPassword)).code, 200);
  assert.ok(!readFileSync(byPassword.file("-account"), "utf8").includes(me.password));
});

test("a wallet gives no more tries at the password than a stranger has", async () => {
  await byPassword.wait(61 * MINUTE);
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await signInTo(byPassword, { password: `guess number ${i}` }, cookies(await enter(byPassword, wallet)))).code);
  assert.deepEqual(codes, [403, 403, 403, 403, 403, 429]);
  await byPassword.wait(61 * MINUTE);
});

test("disconnecting shuts the wallet out, and so does a new password: a thief may have connected it", async () => {
  const opened = cookies(await enter(byPassword, wallet)), session = cookies(await signInTo(byPassword));
  assert.equal((await byPassword.ask("POST /api/account/wallet/unlink", { password: "not the password" }, opened)).code, 403);
  const off = await byPassword.ask("POST /api/account/wallet/unlink", { password: me.password }, session);
  assert.equal(off.code, 200);
  assert.ok(!(await isIn(byPassword, opened)));
  assert.equal((await enter(byPassword, wallet)).code, 403);
  const on = await byPassword.ask("POST /api/account/wallet/link", { password: me.password, transaction: await walletProof(byPassword, wallet) }, cookies(off));
  assert.equal((await enter(byPassword, wallet)).code, 200);
  const next = "a different long password";
  assert.equal((await byPassword.ask("POST /api/account/password", { password: me.password, next }, cookies(on))).code, 200);
  assert.equal((await enter(byPassword, wallet)).code, 403);
  assert.equal((await signInTo(byPassword, { password: next })).code, 200);
});

test("someone who signed up with a wallet can set a password with it, for the signer app", async () => {
  const session = cookies(await enter(untouched, wallet).then(async () => untouched.ask("POST /api/account/sign-up", { code: untouched.code(), transaction: await walletProof(untouched, wallet) })));
  const set = async (over: object, key = wallet) => untouched.ask("POST /api/account/password", { name: "Ada", next: me.password, transaction: await walletProof(untouched, key), ...over }, session);
  assert.equal((await set({ transaction: undefined, password: "" })).code, 403);
  assert.equal((await set({}, other)).code, 403);
  assert.equal((await set({ next: "short" })).code, 400);
  assert.equal((await set({ name: " " })).code, 400);
  assert.equal((await signInTo(untouched)).code, 403);
  const done = await set({});
  assert.equal(done.code, 200, done.body.error);
  assert.ok(!(await isIn(untouched, session)) && (await isIn(untouched, cookies(done))));
  assert.equal((await signInTo(untouched)).code, 200);
  assert.ok(await isIn(untouched, cookies(await enter(untouched, wallet))));
  // From now on a wallet's signature no longer replaces the password.
  assert.equal((await untouched.ask("POST /api/account/password", { name: "Eve", next: "another long password", transaction: await walletProof(untouched, wallet) }, cookies(done))).code, 403);
});

test("the only way in can't be taken away", async () => {
  await byWallet.wait(61 * MINUTE);
  const session = cookies(await enter(byWallet, wallet));
  assert.equal((await byWallet.ask("POST /api/account/wallet/unlink", { password: "" }, session)).code, 409);
  assert.ok(await isIn(byWallet, session));
  assert.ok(await isIn(byWallet, cookies(await withKey(byWallet, owner))));
});
