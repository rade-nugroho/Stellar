// What the agent is doing and why, in plain words. Home, the Agent page and the chat all read it from here.
import { CHAINS } from "../../backend/src/chains.ts";
import type { Fallback } from "../../backend/src/rule.ts";
import { usd } from "../../backend/src/treasury.ts";
import {
  amount, exact, hasApproved, inWallets, onItsWay, shouldPromptSpent, units, walletWords, type Live, type Transfer, type Wallet,
} from "./treasury.ts";

/** The server says "exposure" and "floor". This page says "outside at once" and just the amount. */
export const friendly = (why: string) => why
  .replace("the exposure limit", OUTSIDE)
  .replace(/the ([\d.,]+ USDC) floor/, "$1");
export const OUTSIDE = "the limit for money outside at once";
const OLD_KEY = "a key your treasury does not accept", FEE = "a high bridge fee";
const isFee = ({ thought = "" }: Wallet) => /^The bridge fee .+ is over the limit/.test(thought);
/** Circle does not say what the bridge costs, so nothing can be sent. The balance can still be read. */
const isFeeUnknown = ({ thought = "" }: Wallet) => thought.startsWith("Can't get the bridge fee");
/** What keeps the agent from sending any refill, in the words of friendly(). */
export function blockedBy({ thought, status, wallets }: Live) {
  const ready = wallets.filter((w) => w.approved);
  if (status.frozen || !ready.length) return undefined;
  if (/^The treasury does not accept this server's agent key/.test(thought)) return OLD_KEY;
  if (ready.every(isFee)) return FEE;
  // Every limit counts all wallets together, so what stops one of them stops all.
  return ready.map((w) => friendly(w.thought ?? "").match(/^\w+ needs money but (?:its share of )?(.+) leaves only/)?.[1]).find(Boolean);
}
/** The last look failed, such as when a network did not answer. The agent looks again by itself. */
export const isRetrying = ({ thought }: Pick<Live, "thought">) => thought.startsWith("Could not act");

/** Someone else used the agent's key. The server's words, until the owner has unfrozen transfers. */
export const alarm = ({ thought }: Pick<Live, "thought">) =>
  /^(Someone else used the agent's key|The agent has a new key, so the stolen one)/.test(thought) ? thought : undefined;

/** What is special about one wallet right now, if anything. */
export const walletNews = (w: Wallet) =>
  w.balance === null || w.thought?.startsWith("Can't check") ? "Can't read it right now"
    : units(w.onTheWay) ? `${usd(units(w.onTheWay))} on its way`
    : !w.approved ? "Not approved yet"
    : w.trouble ?? (isFee(w) ? "Waits for a lower bridge fee" : isFeeUnknown(w) ? "Bridge fee unavailable, trying again" : undefined);

export function agentNews(state: Live) {
  const { thought, wallets, transfers, status: { frozen } } = state;
  const ready = wallets.filter((w) => w.approved), ours = walletWords({ wallets: ready });
  const coming = onItsWay(state), empty = !units(state.balance);
  const going = CHAINS.filter((c) => transfers.some((t) => t.domain === c.domain && onItsWay({ transfers: [t] })));
  const left = (w: Wallet) => units(w.balance) + units(w.onTheWay) - units(w.floor);
  const lowest = ready.filter((w) => w.balance != null).reduce<Wallet | undefined>((a, b) => (a && left(a) <= left(b) ? a : b), undefined);
  const spare = lowest && left(lowest);
  const blocked = blockedBy(state);
  // The agent looks every few seconds, so its last words can be older than the owner's last action.
  const stale = /^Waiting for a treasury/.test(thought)
    || ready.some((w) => /^(The \w+ wallet is not approved|Transfers are frozen)/.test(w.thought ?? ""));
  const unread = ready.filter((w) => w.thought?.startsWith("Can't check")).map((w) => w.name);
  const feeless = ready.filter(isFeeUnknown).map((w) => w.name);
  const trouble = ready.find((w) => w.trouble)?.trouble;
  const low = ready.find((w) => / needs money but /.test(w.thought ?? ""));
  return {
    blocked,
    last: transfers.find((t) => t.status !== "failed"),
    says: alarm(state) ? `${alarm(state)}.`
      : /^Circle did not deliver/.test(thought) ? `${thought}.`
      : frozen ? "Stopped while transfers are frozen."
      : !ready.length ? "Waiting for an approved wallet."
      : coming ? `Sending ${usd(coming)} to ${both(going.map((c) => c.name))}.`
      : empty ? `Your treasury is empty. Add USDC and the agent can start.`
      : stale ? `Checking the ${ours}.`
      : blocked === "the treasury balance" ? `Your treasury is almost empty. Add USDC for the next refill.`
      : blocked ? `${low ? `Your ${low.name} wallet is low. ` : ""}Refills are stopped by ${blocked}.`
      : feeless.length ? `Circle's bridge fee for ${both(feeless)} is unavailable. Nothing is sent there until it is back. Trying again.`
      : isRetrying(state) ? "The last check failed. Trying again."
      : trouble ? `${trouble}.`
      : unread.length ? `Can't check ${both(unread)} right now. Trying again.`
      : ready.every((w) => /above the .+ floor$/.test(w.thought ?? "")) ? `Your ${ours} ${ready.length === 1 ? "has" : "have"} enough for now.`
      : friendly(thought),
    next: frozen ? "After you unfreeze transfers"
      : !ready.length ? `After you approve ${wallets.length === 1 ? `your ${walletWords(state)}` : "a wallet"}`
      : empty || blocked === "the treasury balance" ? "After you add USDC"
      : blocked === OLD_KEY ? "After you change the agent's key"
      : blocked === FEE ? "When the bridge fee drops"
      : feeless.length === ready.length ? "When Circle tells the bridge fee again"
      : blocked === "today's limit" ? "After midnight UTC, or when you raise the daily limit"
      : blocked === OUTSIDE ? "After you record spent money, or raise the limit"
      : blocked === "the per-transfer limit" ? "After you raise the limit per transfer"
      : spare === undefined ? `When ${ready.length === 1 ? ready[0].name : "a wallet"} drops below ${usd(units(ready[0].floor))}`
      : spare < 0n ? "As soon as the agent can"
      : spare > 0n ? `After another ${usd(spare)} is spent${ready.length === 1 ? "" : ` on ${lowest!.name}`}`
      : "The next time you spend",
  };
}
/** How far the last refill has come, as the networks have shown it. */
export function trail({ status, domain }: Pick<Transfer, "status" | "domain">): { words: string; is: "done" | "now" | "bad" | "next" }[] {
  const { name } = CHAINS.find((c) => c.domain === domain)!;
  const signed = { words: "Signed by the agent", is: "done" } as const, left = { words: "Left Stellar", is: "done" } as const;
  if (status === "failed") return [signed, { words: "Failed, nothing moved", is: "bad" }];
  if (status === "sending") return [signed, { words: "Leaving Stellar", is: "now" }, { words: `Arrives on ${name}`, is: "next" }];
  return [signed, left, status === "arrived" ? { words: `Arrived on ${name}`, is: "done" }
    : status === "undelivered" ? { words: `Circle did not deliver it to ${name}`, is: "bad" }
    : { words: `On its way to ${name}`, is: "now" }];
}
export const both = (names: string[]) => new Intl.ListFormat("en").format(names);

/** ok: nothing to do here. now: money or a decision is here. wait: something earlier comes first. stop: only the owner or Circle can get it going. */
export type Stage = "ok" | "now" | "wait" | "stop";
export interface RefillStep {
  id: "treasury" | "agent" | "rules" | "circle" | "wallets";
  stage: Stage;
  value: string;
  note: string;
  /** Where the owner can solve it. */
  fix?: [label: string, href: string];
}

/** The way of a refill from the treasury to the wallets, and where it stands right now. */
export function refillSteps(state: Live): RefillStep[] {
  const { transfers, wallets, status: { frozen, policy, usage } } = state;
  const ready = wallets.filter((w) => w.approved), ours = walletWords(state), coming = onItsWay(state);
  // Without an approved wallet the path still shows what is in all of them.
  const shown = ready.length ? ready : wallets, held = inWallets({ wallets: shown });
  const floors = [...new Set(shown.map((w) => amount(units(w.floor))))];
  const lacks = (w: Wallet) => w.balance != null && units(w.balance) < units(w.floor);
  const low = shown.filter((w) => lacks(w) && units(w.balance) + units(w.onTheWay) < units(w.floor)).map((w) => w.name);
  const areLow = `${both(low)} ${low.length === 1 ? "is" : "are"} low`;
  const unread = both(shown.filter((w) => w.balance == null).map((w) => w.name));
  const { blocked } = agentNews(state);
  const has = (status: string) => transfers.some((t) => t.status === status);
  const isEmpty = !units(state.balance) || blocked === "the treasury balance";
  const isStolen = alarm(state)?.startsWith("Someone else");
  const isLimit = blocked?.includes("limit");
  // Nothing can leave until these are solved, so the agent has nothing to decide.
  const isHeld = frozen || !ready.length || isEmpty || Boolean(blocked);

  const agent: Omit<RefillStep, "id" | "value"> =
    isStolen ? { stage: "stop", note: "Someone else used its key", fix: ["Change its key", "#agent"] }
    : blocked === OLD_KEY ? { stage: "stop", note: "The treasury does not accept its key", fix: ["Change its key", "#agent"] }
    : isRetrying(state) ? { stage: "wait", note: "The last check failed. Trying again" }
    : low.length && isHeld ? { stage: "wait", note: `${areLow}, but it can't send` }
    : low.length ? { stage: "now", note: `${areLow}. Choosing an amount` }
    : unread ? { stage: "wait", note: `Can't read the ${unread} balance` }
    : { stage: "ok", note: wallets.length === 1 ? `Refills ${wallets[0].name} below this` : "Refills a wallet below its line" };
  const rules: Omit<RefillStep, "id" | "value"> =
    frozen ? { stage: "stop", note: "Transfers are frozen" }
    : !ready.length ? { stage: "stop", note: wallets.length === 1 ? `Your ${ours} is not approved` : "No wallet is approved", fix: [wallets.length === 1 ? "Approve it" : "Approve one", "#agent/limits"] }
    : blocked === OUTSIDE ? { stage: "stop", note: "Too much is counted as outside", fix: ["Record spending", "#funds/record"] }
    : isLimit ? { stage: "stop", note: `Stopped by ${blocked}`, fix: ["Change limits", "#agent/limits"] }
    : blocked === FEE ? { stage: "stop", note: "The bridge fee is too high" }
    : has("sending") ? { stage: "now", note: "Checking the refill" }
    : { stage: "ok", note: `Sent today, of ${amount(units(policy.per_day))}` };
  return [
    {
      id: "treasury", value: `${amount(units(state.balance))} USDC`,
      ...(isEmpty ? { stage: "stop", note: "Not enough for a refill", fix: ["Add USDC", "#funds/add"] } : { stage: "ok", note: "Only your key can withdraw" }),
    },
    { id: "agent", value: floors.length === 1 ? `Below ${floors[0]}` : "A line per wallet", ...agent },
    { id: "rules", value: `${amount(units(usage.sent_today))} USDC`, ...rules },
    {
      id: "circle", value: coming ? `${amount(coming)} USDC` : "Idle",
      ...(has("undelivered") ? { stage: "stop", note: "Circle did not deliver a refill" }
        : has("burned") ? { stage: "now", note: `On its way to ${both(CHAINS.filter((c) => transfers.some((t) => t.status === "burned" && t.domain === c.domain)).map((c) => c.name))}` }
        : coming ? { stage: "wait", note: "Starts after the check" }
        : ready.length && ready.every(isFeeUnknown) ? { stage: "wait", note: "Its bridge fee is unavailable" }
        : { stage: "ok", note: "Nothing on its way" }),
    },
    {
      id: "wallets", value: held === null ? "Unknown" : `${amount(held)} USDC`,
      ...(held === null ? { stage: "wait", note: `Can't read ${unread} right now` }
        : shown.some(lacks) ? { stage: "wait", note: coming ? "A refill is coming" : "Below the refill line" }
        : { stage: "ok", note: "Ready to spend" }),
    },
  ];
}

/** The one thing Home asks of the owner. Null while transfers are frozen, because the banner on top already says what to do. */
export type Next =
  | { is: "setup"; done: boolean[] }
  | { is: "empty" | "spent" | "fine" }
  | { is: "stopped"; step: RefillStep };
export function nextStep(state: Live, gone: bigint): Next | null {
  const { balance, transfers, wallets, status: { frozen } } = state;
  const outside = blockedBy(state) === OUTSIDE;
  // Less than 1 USDC is mostly bridge fees, and matters only when it stops the refills. After a theft it was not the owner.
  const spent = !alarm(state) && shouldPromptSpent(state, gone, outside);
  if (frozen) return spent ? { is: "spent" } : null;
  const hasMoney = units(balance) > 0n || transfers.some((t) => t.status !== "failed");
  // Someone who approved one wallet and added money has chosen to go without the others.
  const isApproved = hasApproved(state) && (hasMoney || wallets.every((w) => w.approved));
  // A wallet that already holds enough needs no first refill.
  const isFilled = transfers.some((t) => t.status === "arrived") || wallets.some((w) => w.approved && w.balance != null && units(w.balance) >= units(w.floor));
  const done = [true, isApproved, hasMoney, isFilled];
  const step = refillSteps(state).find(({ stage }) => stage === "stop");
  // The last step is the agent's. When something stops it, that comes first.
  if (done.indexOf(false) > 0 && !(done.indexOf(false) === 3 && step)) return { is: "setup", done };
  if (step?.id === "treasury") return { is: "empty" };
  if (outside && spent) return { is: "spent" };
  if (step) return { is: "stopped", step };
  return { is: spent ? "spent" : "fine" };
}

// ---------- the chat ----------

const moment = (at: number) => new Date(at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
type Topic = { ask: string; about: RegExp; answer: (state: Live, gone: bigint) => string };

/** Questions the chat can answer from the numbers on screen. It only reads: nothing here signs or sends. */
export const TOPICS: Topic[] = [
  {
    ask: "How do I stop the agent?",
    about: /stop|freeze|pause|halt|block|hacked|stolen|berhenti|bekukan|matikan/i,
    answer: ({ status }) => status.frozen
      ? "Transfers are frozen already, so I send nothing. Press Unfreeze transfers at the top of the page to start again."
      : "Open More at the top of the page and press Freeze transfers. I stop at once, and you can still withdraw. I can't press it for you, because I only answer questions.",
  },
  {
    ask: "Why was the last refill sent?",
    about: /why|last|reason|kenapa|mengapa|terakhir|alasan/i,
    answer: (state) => {
      const { last } = agentNews(state);
      return last
        ? `I sent ${usd(units(last.amount))} on ${moment(last.at)}. ${last.by === "ai"
          ? `The AI model picked the amount, inside your limits. It wrote: "${last.why}"`
          : `A fixed rule picked the amount, inside your limits. The reason: ${friendly(last.why)}.`}`
        : "I haven't sent a refill yet.";
    },
  },
  {
    ask: "When is the next refill?",
    about: /when|next|refill|top.?up|kapan|berikut|isi/i,
    answer: (state) => {
      const { says, next } = agentNews(state);
      return `${says} Next refill: ${next[0].toLowerCase()}${next.slice(1)}.`;
    },
  },
  {
    ask: "How much can you still send today?",
    about: /limit|today|left|still|allow|max|batas|sisa|hari ini/i,
    answer: ({ status: { policy, usage } }) => {
      const spare = (limit: string, used: string) => { const n = units(limit) - units(used); return n > 0n ? n : 0n; };
      return `Up to ${usd(spare(policy.per_day, usage.sent_today))} more today, and never over ${usd(units(policy.per_transfer))} at a time. ` +
        `The limit for money outside at once has ${usd(spare(policy.max_exposure, usage.exposure))} left. The contract checks all three, so I can't go around them.`;
    },
  },
  {
    ask: "How much money do I have?",
    about: /balance|how much|money|have|saldo|berapa|uang/i,
    answer: (state, gone) => {
      const coming = onItsWay(state);
      const there = state.wallets.map((w) => `${w.balance == null ? "an amount I can't read right now" : `${amount(units(w.balance))} USDC`} in your ${w.name} wallet`);
      return `${both([`${exact(units(state.balance))} in your treasury`, ...there])}.` +
        (coming ? ` ${usd(coming)} is on its way.` : "") +
        (gone ? ` ${exact(gone)} has left your ${walletWords(state)} and is not recorded yet.` : "");
    },
  },
];
export const LOST = "I can't answer that. I know about refills, limits and balances, so try one of these questions:";
export const answer = (question: string, state: Live, gone: bigint) =>
  (TOPICS.find(({ ask }) => ask === question) ?? TOPICS.find(({ about }) => about.test(question)))?.answer(state, gone);

const FELL_BACK: Record<Exclude<Fallback, "no_key" | "cooldown" | "degenerate_range">, string> = {
  timeout: "did not answer in time",
  provider_error: "could not be reached",
  tool_rejected: "asked for more than it may do",
  call_limit: "did not come to a decision",
  no_decision: "did not come to a decision",
  invalid_proposal: "proposed an amount or a reason that is not allowed",
};
/** How the model did when it was last asked for an amount. */
export const aiNews = ({ aiStatus: s }: Pick<Live, "aiStatus">) => !s ? "It has not been asked for an amount yet."
  : s.by === "ai" ? `It chose the last amount in ${(s.latencyMs / 1_000).toFixed(1)} seconds.`
  : `It ${FELL_BACK[s.fallbackReason as keyof typeof FELL_BACK]}, so the fixed rule chose.`;
