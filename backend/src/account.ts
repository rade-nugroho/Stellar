// Who may use this server: one account or a team (team.ts), their sessions, and what slows down guessing. A session
// shows the treasury and passes on requests. It moves no money out of the treasury: that takes the owner's signature, which the contract checks.
import { createHmac, hash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { Keypair, StrKey, WebAuth } from "@stellar/stellar-sdk";
import { record } from "./activity.ts";
import { config } from "./config.ts";
import { BadRequest, caller, isOwnHost } from "./guard.ts";
import * as team from "./team.ts";
import { fromHex, keyHash, signedIn, toHex } from "./treasury.ts";

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const IDLE = DAY, LONGEST = 7 * DAY;

const random = (length: number) => randomBytes(length).toString("hex");
const sha = (text: string) => hash("sha256", text);
const mac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("hex");
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));

// ---------- the account, in a file of its own so that deleting it resets the password and nothing else ----------

interface Account {
  name: string;
  /** Neither for someone who signed up with a wallet. */
  salt?: string;
  password?: string;
  /** The Stellar wallet that signs in too. */
  wallet?: string;
  /** Signs the marks of browsers that knew the password. */
  marks: string;
}
const file = resolve(import.meta.dirname, `../../.local/${config.network}-account.json`);
let account: Account | undefined = !config.team && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;

let hasAdmin = false;
/** Whether someone signed up. A team counts from its first admin on. */
async function exists(): Promise<boolean> {
  if (!config.team) return Boolean(account);
  return (hasAdmin ||= (await team.people()).some((one) => one.role === "admin"));
}
/** Whoever reads the server's log may sign up, so that a stranger can't come first. A restart keeps the code. */
let setupCode: string | undefined;
const setupFile = resolve(import.meta.dirname, `../../.local/${config.network}-setup-code`);
function dropCode() {
  setupCode = undefined;
  rmSync(setupFile, { force: true });
}
export async function announce() {
  if (setupCode) return;
  if (await exists()) return dropCode();
  if (setupCode) return; // while this one asked
  const kept = existsSync(setupFile) ? readFileSync(setupFile, "utf8") : "";
  // One that was cut off while writing could be guessed.
  setupCode = /^([0-9a-f]{4}-){4}[0-9a-f]{4}$/.test(kept) ? kept : random(10).match(/.{4}/g)!.join("-");
  if (setupCode !== kept) writeFileSync(setupFile, setupCode, { mode: 0o600 });
  const { domain, host, port } = config;
  const here = domain ? `https://${domain}` : `http://${["0.0.0.0", "::"].includes(host) ? "127.0.0.1" : host.includes(":") ? `[${host}]` : host}:${port}`;
  // Browsers keep what follows the # to themselves.
  console.log(`No account yet. Open ${here}/dashboard#setup=${setupCode} to sign up, or use this one-time code: ${setupCode}`);
}

const derive = promisify<string, string, number, ScryptOptions, Buffer>(scrypt);
/** Slow on purpose: every guess costs this much too. One of OWASP's settings for scrypt, with 64 MB. */
const slow = async (password: string, salt: string) =>
  (await derive(password.normalize("NFKC"), salt, 32, { N: 2 ** 16, r: 8, p: 2, maxmem: 2 ** 27 })).toString("hex");
const plain = (name: unknown) => String(name).normalize("NFKC").trim().toLowerCase();

function newPassword(password: unknown): string {
  if (typeof password !== "string" || password.length < 12 || password.length > 256) throw new BadRequest("Use a password of 12 to 256 characters.");
  // Supabase says so only after it used up the link.
  if (config.team && Buffer.byteLength(password) > 72) throw new BadRequest("Use a password of at most 72 characters. Some letters count as two or more.");
  return password;
}
async function newAccount(name: string, password: string): Promise<Account> {
  const salt = random(16);
  return { name, salt, password: await slow(password, salt), marks: random(32) };
}
function toName(name: unknown): string {
  const text = String(name ?? "").trim();
  if (!text || text.length > 64) throw new BadRequest("Use a name of 1 to 64 characters.");
  return text;
}
function keep(next: Account) {
  writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  account = next;
}

// ---------- sessions, only in memory and only as hashes ----------

interface Session {
  from: number;
  seen: number;
  /** The hash of the key that opened it. */
  owner?: string;
  person?: team.Person;
  /** When Supabase was asked about the person, and when it last said yes. */
  asked: number;
  sure: number;
}
const sessions = new Map<string, Session>();
const isOver = ({ from, seen }: Session) => Date.now() > Math.min(from + LONGEST, seen + IDLE);
/** Counts up with every change to someone's access, and remembers the last one of each person. */
let changes = 0;
const changed = new Map<string, number>();
let last: Promise<unknown> = Promise.resolve();
/**
 * Changes someone's password or role, and ends their sessions, also when no answer says whether it worked. One change
 * after the other, so that two admins can't shut each other out at the same moment.
 */
function change<T>(id: string, work: () => Promise<T>, isAllowed = async () => {}): Promise<T> {
  const mine = last.then(async () => {
    await isAllowed();
    try {
      return await work();
    } finally {
      changed.set(id, ++changes);
      for (const [key, { person }] of sessions) if (person?.id === id) sessions.delete(key);
    }
  });
  last = mine.catch(() => {});
  return mine;
}

/** Cookies don't tell ports apart, so the name does. Else two servers on this computer would sign each other out. */
const cookieName = (req: IncomingMessage) => `tyche${req.headers.host?.match(/:(\d+)$/)?.[1] ?? ""}`;
const readCookie = (req: IncomingMessage, name: string) =>
  req.headers.cookie?.split(/; */).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
function setCookie(req: IncomingMessage, res: ServerResponse, name: string, value: string, ms: number) {
  // The browser itself says whether the page came over https. On http://127.0.0.1 some refuse a Secure cookie.
  const secure = req.headers.origin?.startsWith("https:") ? "; Secure" : "";
  res.appendHeader("set-cookie", `${name}=${value}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${ms / 1000}${secure}`);
}
const sessionOf = (req: IncomingMessage) => sha(readCookie(req, cookieName(req)));

const nameOf = ({ owner, person }: { owner?: string; person?: team.Person }) => person?.id ?? (owner ? "owner key" : "account");
/** Nothing without a session. The owner's key and the only account may do what an admin may. */
export async function whoIs(req: IncomingMessage): Promise<{ role: team.Role; person?: team.Person; name: string } | undefined> {
  const id = sessionOf(req), session = sessions.get(id);
  if (!session || isOver(session)) return;
  // The dashboard asks every 2 seconds, and says so when nobody has touched it for a while.
  if (!/[?&]idle$/.test(req.url!)) session.seen = Date.now();
  if (!session.person) return { role: "admin", name: nameOf(session) };
  // Someone may have been shut out in Supabase itself.
  if (Date.now() - session.asked > MINUTE) {
    session.asked = Date.now();
    try {
      const person = await team.find(session.person.id);
      if (!person?.role) return void sessions.delete(id);
      session.person = person;
      session.sure = Date.now();
    } catch (error) {
      if (Date.now() - session.sure > 5 * MINUTE) {
        session.asked = 0; // ask again next time, and let nobody in on old news
        throw error;
      }
    }
    if (!sessions.has(id)) return; // signed out or shut out while this one asked
  }
  return { role: session.person.role!, person: session.person, name: nameOf(session) };
}
/** Ends every session that another owner's key opened: that key is no longer the owner's. */
export function keepSessionsOf(owner: string) {
  for (const [id, session] of sessions) if (session.owner && session.owner !== owner) sessions.delete(id);
}
function open(req: IncomingMessage, res: ServerResponse, by: { owner?: string; person?: team.Person } = {}) {
  sessions.delete(sessionOf(req));
  for (const [id, session] of sessions) if (isOver(session)) sessions.delete(id);
  const token = random(32), now = Date.now();
  sessions.set(sha(token), { from: now, seen: now, asked: now, sure: now, ...by });
  setCookie(req, res, cookieName(req), token, LONGEST);
  record(nameOf(by), "signed in");
}

// ---------- guessing ----------

const FREE = 5, PAUSE = MINUTE, FORGET = 60 * MINUTE;
/** Wrong tries, by known browser or else by address. */
const wrong = new Map<string, { count: number; at: number }>();
const busy = new Set<string>();
/** Runs one try, unless there were too many or one is still running in this lane: that would get around the count. */
async function guess<T>(who: string, lane: string, attempt: () => Promise<T>): Promise<T> {
  for (const [one, { at }] of wrong) if (Date.now() - at > FORGET) wrong.delete(one);
  const { count, at } = wrong.get(who) ?? { count: 0, at: 0 };
  const wait = count < FREE ? 0 : at + PAUSE - Date.now();
  if (wait > 0) throw new BadRequest(`Too many wrong tries. Wait ${Math.ceil(wait / 1000)} seconds, then try again.`, 429);
  if (busy.has(lane)) throw new BadRequest("Someone else is signing in at this moment. Try again.", 429);
  busy.add(lane);
  try {
    wrong.set(who, { count: count + 1, at: Date.now() });
    if (count + 1 === FREE) record(who, "used up the free tries at a password or a link");
    const found = await attempt();
    // In a team one's own password, or link, says nothing about the tries at someone else's from the same address.
    if (config.team && count) wrong.set(who, { count, at });
    else wrong.delete(who);
    return found;
  } finally {
    busy.delete(lane);
  }
}

/** Signs the marks of browsers that knew a password. */
const marks = () => (config.team ? mac(config.team.key, "tyche: known browsers") : account!.marks);
/** In a team a mark is good for one person. Else someone with an account could guess at the others from it. */
const marked = (id: string, name: unknown) => mac(marks(), config.team ? `${id} ${plain(name)}` : id);
/** A browser that knew the password once has its own count, so that a stranger's guesses don't keep the owner out. */
function knownBrowser(req: IncomingMessage, name: unknown) {
  const [id, proof = ""] = readCookie(req, `${cookieName(req)}-known`).split(".");
  return same(proof, marked(id, name)) ? id : undefined;
}
function letIn(req: IncomingMessage, res: ServerResponse, person?: team.Person) {
  open(req, res, { person });
  const id = random(16);
  setCookie(req, res, `${cookieName(req)}-known`, `${id}.${marked(id, person?.email)}`, 365 * DAY);
}

/** Always both, so that a wrong name takes as long as a wrong password. */
async function isMine(name: unknown, password: unknown) {
  const isPassword = same(await slow(String(password), account!.salt ?? ""), account!.password ?? "");
  return same(plain(name), plain(account!.name)) && isPassword;
}
/** Whoever has this name and password. In a team the name is an email address. */
async function check(req: IncomingMessage, name: unknown, password: unknown): Promise<team.Person | undefined> {
  if (!(await exists())) throw new BadRequest("This server has no account yet. Sign up on its dashboard.", 409);
  const known = knownBrowser(req, name), who = known ?? caller(req, Boolean(config.domain));
  // With one account, one at a time for strangers and one for known browsers: scrypt here takes much memory.
  if (!config.team) return guess(who, String(Boolean(known)), async () => {
    if (!(await isMine(name, password))) throw new BadRequest("Wrong name or password.", 403);
    return undefined;
  });
  const before = changes;
  // As slow for an email that nobody has, where Supabase answers sooner.
  const person = await guess(who, who, async () => {
    const [found] = await Promise.all([team.knows(name, password), new Promise((done) => setTimeout(done, 500))]);
    if (!found) throw new BadRequest("Wrong email or password.", 403);
    return found;
  });
  unlessChanged(person.id, before);
  if (!person.role) throw new BadRequest(NO_ROLE, 403);
  return person;
}

// ---------- the owner's key, for the signer app and for scripts ----------

const secret = random(32);
const used = new Set<string>();
/** Nothing to keep, so that nobody can push out someone else's challenge by asking for many. */
function newChallenge() {
  const text = `${Date.now() + MINUTE}.${random(16)}`;
  return `${text}.${mac(secret, text)}`;
}
function isOpen(challenge: string) {
  const [until, nonce, proof = ""] = challenge.split(".");
  return same(proof, mac(secret, `${until}.${nonce}`)) && Date.now() <= Number(until) && !used.has(challenge);
}

// ---------- a Stellar wallet, with the challenges of SEP-10 ----------

/** Signs the challenges. A new one with every start, since each is good for five minutes. */
const signer = Keypair.random();
const LASTS = 5 * MINUTE;
/** The name in the challenge, which the wallet shows: this server's, or localhost. */
function ownName(req: IncomingMessage) {
  const { localAddress: address, localPort: port } = req.socket, name = req.headers.host!;
  if (!isOwnHost(name, config.domain ?? config.host, { address, port }))
    throw new BadRequest("A wallet opens this server only at its own address, or at the one in HOST or DOMAIN.", 403);
  // SEP-10 puts it into a field of 64 bytes, with " auth" behind it.
  if (name.length > 59) throw new BadRequest("The address of this server is too long for a wallet. Use the password.", 409);
  return name;
}
/** The wallet that signed a challenge of ours. Each is good for one use, also when that fails later. */
function signedBy(req: IncomingMessage, transaction: unknown): string {
  const name = ownName(req);
  try {
    const { tx, clientAccountID } = WebAuth.readChallengeTx(String(transaction), signer.publicKey(), config.passphrase, name, name);
    WebAuth.verifyChallengeTxSigners(String(transaction), signer.publicKey(), config.passphrase, [clientAccountID], name, name);
    const id = toHex(tx.hash());
    // The library lets a challenge live longer than it says, and by then `used` has forgotten it.
    if (used.has(id) || Date.now() > Number(tx.timeBounds!.maxTime) * 1_000) throw new Error("used, or too old");
    used.add(id);
    setTimeout(() => used.delete(id), LASTS).unref();
    return clientAccountID;
  } catch {
    throw new BadRequest("The wallet's signature did not fit, or it is too old. Try again.", 403);
  }
}

// ---------- routes ----------

/** What a person without a session may ask. Everything else in the API needs one. */
export const OPEN = [
  "GET /api/account", "POST /api/account/sign-up", "POST /api/account/sign-in", "POST /api/account/join",
  "GET /api/account/challenge", "POST /api/account/key", "GET /api/account/wallet", "POST /api/account/wallet",
];
/** What someone who only looks may do besides looking. */
const OWN = ["POST /api/account/sign-out", "POST /api/account/password", "POST /api/account/wallet/link", "POST /api/account/wallet/unlink"];
export const mayAsk = (role: team.Role, route: string) => role === "admin" || OWN.includes(route) || (route.startsWith("GET ") && route !== "GET /api/team");

const TEAMLESS = "This server has one account and no team. Its settings say where Supabase Auth is, or don't.";
const NO_ROLE = "You have no access to this treasury yet. Ask an admin.";
function toOther(person: team.Person | undefined, id: unknown): string {
  if (!config.team) throw new BadRequest(TEAMLESS, 404);
  if (person?.id === team.toId(id)) throw new BadRequest("Ask another admin to change your own access.", 409);
  return team.toId(id);
}
/** Nobody changes themselves, so that an admin is left. Whoever asks may have been shut out while this one waited. */
async function changeOther(req: IncomingMessage, id: unknown, work: (id: string) => Promise<unknown>) {
  const his = toOther((await whoIs(req))?.person, id);
  await change(his, () => work(his), async () => {
    if ((await whoIs(req))?.role !== "admin") throw new BadRequest("Sign in first.", 401);
  });
  return {};
}
/** Refuses someone who proved the old password while it was being replaced. */
const unlessChanged = (id: string, before: number) => {
  if ((changed.get(id) ?? 0) > before) throw new BadRequest(MOVED, 409);
};
const MOVED = "Your access changed at this moment. Sign in again.";
/** Connects a wallet, or none. It opens the server from then on, so a session alone is not enough. */
async function setWallet(req: IncomingMessage, res: ServerResponse, password: unknown, wallet?: string) {
  const who = await whoIs(req);
  if (config.team && !who?.person) throw new BadRequest("You signed in with the owner's key, which has no wallet.", 409);
  if (account && !account.password) throw new BadRequest("This account has no password, so its wallet is the only way in.", 409);
  const before = changes;
  let person = await check(req, who?.person?.email ?? account?.name, password);
  if (person) {
    const { id } = person;
    person = await change(id, () => team.setWallet(id, wallet ?? null), async () => {
      unlessChanged(id, before);
      if (wallet && (await team.people()).some((one) => one.wallet === wallet && one.id !== id))
        throw new BadRequest("Someone else in the team uses this wallet.", 409);
    });
    if (!person.role) throw new BadRequest(NO_ROLE, 403);
  } else {
    keep({ ...account!, wallet });
    sessions.clear();
  }
  letIn(req, res, person);
  return {};
}
let isSigningUp = false;

export const accountRoutes = (isOwner: (key: string) => Promise<boolean>) => ({
  async "GET /api/account"(_body: unknown, req: IncomingMessage) {
    const who = await whoIs(req);
    if (config.team && !who) await announce();
    return { exists: await exists(), team: Boolean(config.team), ...(who && {
      name: who.person?.email ?? account?.name, role: who.role,
      wallet: config.team ? who.person?.wallet : account?.wallet, password: Boolean(config.team ? who.person : account?.password),
    }) };
  },
  async "POST /api/account/sign-up"(body: any, req: IncomingMessage, res: ServerResponse) {
    const taken = () => {
      if (!setupCode) throw new BadRequest("This server already has an account. Sign in instead.", 409);
    };
    taken();
    if (!same(String(body.code).toLowerCase().replace(/[^0-9a-f]/g, ""), setupCode!.replaceAll("-", "")))
      throw new BadRequest("This is not the setup code. The newest one is in the server's log.", 403);
    if (isSigningUp) throw new BadRequest("Someone is signing up with this code at this moment.", 409);
    isSigningUp = true;
    let person: team.Person | undefined;
    try {
      const wallet = !config.team && body.transaction !== undefined ? signedBy(req, body.transaction) : undefined;
      const password = wallet ? "" : newPassword(body.password);
      if (wallet) keep({ name: `${wallet.slice(0, 4)}…${wallet.slice(-4)}`, wallet, marks: random(32) });
      else if (config.team) {
        if (await exists()) dropCode(); // someone made an admin in Supabase
        taken();
        person = await team.add(body.name, password, "admin");
        hasAdmin = true;
      } else {
        keep(await newAccount(toName(body.name), password));
      }
      dropCode();
    } finally {
      isSigningUp = false;
    }
    letIn(req, res, person);
    return {};
  },
  async "POST /api/account/sign-in"(body: any, req: IncomingMessage, res: ServerResponse) {
    letIn(req, res, await check(req, body.name, body.password));
    return {};
  },
  /** With a link from an admin, for a first password or a new one. */
  async "POST /api/account/join"(body: any, req: IncomingMessage, res: ServerResponse) {
    if (!config.team) throw new BadRequest(TEAMLESS, 404);
    const password = newPassword(body.password); // before the link is used up
    const who = `link ${caller(req, Boolean(config.domain))}`;
    const { id } = await guess(who, who, () => team.redeem(body.token));
    const person = await change(id, () => team.setPassword(id, password));
    if (!person.role) throw new BadRequest(NO_ROLE, 403);
    letIn(req, res, person);
    return {};
  },
  async "POST /api/account/password"(body: any, req: IncomingMessage, res: ServerResponse) {
    const next = newPassword(body.next), who = await whoIs(req);
    if (config.team && !who?.person) throw new BadRequest("You signed in with the owner's key, which has no password.", 409);
    // Someone who signed up with a wallet has none yet. The signer app asks for one before there is a treasury.
    if (account && !account.password) {
      const name = toName(body.name);
      if (signedBy(req, body.transaction) !== account.wallet) throw new BadRequest("This is not the wallet that you signed up with.", 403);
      keep({ ...(await newAccount(name, next)), wallet: account.wallet });
      sessions.clear();
      letIn(req, res);
      return {};
    }
    const before = changes, was = account;
    let person = await check(req, who?.person?.email ?? account?.name, body.password);
    if (person) {
      const { id } = person;
      person = await change(id, () => team.setPassword(id, next), async () => unlessChanged(id, before));
      if (!person.role) throw new BadRequest(NO_ROLE, 403);
    } else {
      const fresh = await newAccount(account!.name, next);
      if (account !== was) throw new BadRequest(MOVED, 409);
      keep(fresh); // without a wallet: whoever knew the old password could have connected theirs
      sessions.clear();
    }
    letIn(req, res, person);
    return {};
  },
  async "POST /api/account/sign-out"(_body: unknown, req: IncomingMessage, res: ServerResponse) {
    sessions.delete(sessionOf(req));
    setCookie(req, res, cookieName(req), "", 0);
    return {};
  },
  async "GET /api/account/challenge"() {
    return { challenge: newChallenge() };
  },
  async "POST /api/account/key"(body: any, req: IncomingMessage, res: ServerResponse) {
    const challenge = String(body.challenge), { localAddress: address, localPort: port } = req.socket;
    if (!isOwnHost(req.headers.host, config.domain ?? config.host, { address, port }))
      throw new BadRequest("A key opens this server only at its own address, or at the one in HOST or DOMAIN.", 403);
    if (!isOpen(challenge) || !signedIn(body, req.headers.host!) || !(await isOwner(body.key)) || used.has(challenge))
      throw new BadRequest("This key did not open the server. Its treasury has another owner key, or there is none yet.", 403);
    used.add(challenge);
    setTimeout(() => used.delete(challenge), MINUTE).unref();
    open(req, res, { owner: toHex(keyHash(fromHex(body.key))) });
    return {};
  },
  /** What a wallet signs: a transaction that the network would never take (SEP-10). */
  async "GET /api/account/wallet"(_body: unknown, req: IncomingMessage) {
    const address = new URL(req.url!, "http://here").searchParams.get("address") ?? "";
    if (!StrKey.isValidEd25519PublicKey(address)) throw new BadRequest("Name a Stellar account that starts with G.");
    const name = ownName(req);
    return { transaction: WebAuth.buildChallengeTx(signer, address, name, LASTS / 1_000, config.passphrase, name), network: config.passphrase };
  },
  async "POST /api/account/wallet"(body: any, req: IncomingMessage, res: ServerResponse) {
    if (!(await exists())) throw new BadRequest("This server has no account yet. Sign up on its dashboard.", 409);
    // Nobody guesses a signature, so tries are not counted. A count would let a stranger keep the wallet out.
    const before = changes, wallet = signedBy(req, body.transaction), person = config.team && (await team.byWallet(wallet));
    if (config.team ? !person : account!.wallet !== wallet)
      throw new BadRequest("No account here uses this wallet. Sign in with your password and connect it in Settings.", 403);
    if (person) unlessChanged(person.id, before);
    if (person && !person.role) throw new BadRequest(NO_ROLE, 403);
    open(req, res, { person: person || undefined }); // no mark for the browser: that gives free tries at the password
    return {};
  },
  "POST /api/account/wallet/link": (body: any, req: IncomingMessage, res: ServerResponse) => setWallet(req, res, body.password, signedBy(req, body.transaction)),
  "POST /api/account/wallet/unlink": (body: any, req: IncomingMessage, res: ServerResponse) => setWallet(req, res, body.password),

  // ---------- the team, for admins ----------

  async "GET /api/team"(_body: unknown, req: IncomingMessage) {
    if (!config.team) throw new BadRequest(TEAMLESS, 404);
    const you = (await whoIs(req))?.person?.id;
    return { people: (await team.people()).map((one) => ({ ...one, role: one.role ?? null, isYou: one.id === you })) };
  },
  /** The token goes into a link that the admin hands over. It is good for one use. */
  async "POST /api/team/invite"(body: any) {
    if (!config.team) throw new BadRequest(TEAMLESS, 404);
    return { token: await team.invite(body.email, body.role) };
  },
  async "POST /api/team/link"(body: any, req: IncomingMessage) {
    return { token: await team.newLink(toOther((await whoIs(req))?.person, body.id)) };
  },
  async "POST /api/team/role"(body: any, req: IncomingMessage) {
    const role = team.toRole(body.role);
    return changeOther(req, body.id, (id) => team.setRole(id, role));
  },
  "POST /api/team/remove": (body: any, req: IncomingMessage) => changeOther(req, body.id, team.remove),
});
