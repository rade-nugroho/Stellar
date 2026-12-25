// Small pieces that more than one page uses.
import { createContext, use, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Avatar, type AvatarSize } from "@astryxdesign/core/Avatar";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { StatusDot, type StatusDotVariant } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { TextInput, type TextInputProps } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { VStack } from "@astryxdesign/core/VStack";
import { Check, Copy, type LucideIcon } from "lucide-react";
import { encode } from "uqr";
import { chainOf } from "../../backend/src/chains.ts";
import { useCurrency } from "./money.ts";
import { both, type Stage } from "./news.ts";
import { draw } from "./photo.ts";
import { useSettings } from "./settings.ts";
import { toUnits } from "../../backend/src/treasury.ts";
import {
  amount, ASKED, holdsKey, inWallets, isAddress, onItsWay, renewAgent, units, walletWords, type Account, type Live, type Wallet,
} from "./treasury.ts";

/** What every page of a running treasury can read. */
export const Treasury = createContext<{
  state: Live;
  mine: boolean;
  account: Account;
  /** The owner's buttons work: the key signs here, or the signer app is asked to. */
  canAct: boolean;
  /** The owner key is here, but it needs its password first. */
  locked: boolean;
  /** Money that left the wallets and is not recorded yet. */
  gone: bigint;
  refresh: () => Promise<void>;
}>(null!);
export const useTreasury = () => use(Treasury);
/** What someone is here. Whoever signs in without the owner's key can ask for changes, or only look. */
export function useRole() {
  const { mine, locked, account } = useTreasury();
  return mine ? "Owner" : locked ? "Owner, locked" : account.role === "viewer" ? "Viewer" : "Admin";
}

/** The profile photo, or the first letters of the name. */
export function Face({ size }: { size: AvatarSize }) {
  const role = useRole();
  const { name, photo } = useSettings();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [broken, setBroken] = useState("");
  useEffect(() => {
    if (canvas.current) draw(photo, canvas.current).catch(() => setBroken(photo));
  }, [photo]);
  return photo && broken !== photo
    ? <canvas ref={canvas} className="face" style={{ width: size, height: size }} aria-hidden="true" />
    : <Avatar name={name || role.split(",")[0]} alt="" size={size} tooltip={false} />;
}

/** Everything the owner has on every chain. What can't be read is left out, and `unread` names it. */
export const total = (state: Live) =>
  [state.balance, state.purse?.balance, ...state.wallets.map((w) => w.balance)].reduce((sum, one) => sum + units(one), onItsWay(state));
export const unread = ({ wallets, purse }: Live) =>
  both([...wallets.filter((w) => w.balance === null).map((w) => w.name), ...(purse === null ? ["the purse"] : [])]);
export const short = (address: string) => `${address.slice(0, 5)}…${address.slice(-5)}`;

/** The same amount in the person's own currency. */
export function Local({ value }: { value: bigint }) {
  const text = useCurrency().show(value);
  return text && <Text color="secondary" hasTabularNumbers>About {text}</Text>;
}

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    watcher.observe(ref.current!);
    return () => watcher.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * An amount once it has stayed the same for a while, and zero until then. The
 * bridge can report a refill as arrived seconds before the other chain shows it, and in
 * between that money looks spent. A record can't be undone, so wait it out.
 */
export function useSettled(value: bigint, ms = 6_000) {
  const [settled, setSettled] = useState(0n);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled === value ? value : 0n;
}

/**
 * Runs one action at a time. Good news is a toast. Bad news stays beside the
 * button, or becomes a toast if the person has already left that page.
 */
export function useAct(refresh: () => Promise<void>) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  async function act(work: () => Promise<unknown>, done?: string) {
    if (busy) return false;
    setBusy(true);
    setProblem("");
    try {
      const result = await work();
      await refresh();
      if (result === ASKED) toast({ body: "Now approve it in your signer app." });
      else if (done) toast({ body: done });
      return true;
    } catch (error) {
      const { message } = error as Error;
      if (here.current) setProblem(message);
      else toast({ type: "error", body: message });
      return false;
    } finally {
      setBusy(false);
      // The button may be gone now. Keep the keyboard on the page.
      setTimeout(() => document.activeElement === document.body && document.getElementById("title")?.focus());
    }
  }
  return { busy, act, trouble: problem ? <Banner status="error" title={problem} /> : null };
}

/** Shuts out whoever has the agent's old key. */
export function RenewAgent() {
  const { state, canAct, refresh } = useTreasury();
  const { busy, act, trouble } = useAct(refresh);
  return (
    <VStack gap={2} hAlign="start">
      <Button label="Change the agent's key" size="sm" isDisabled={!canAct} isLoading={busy} onClick={() => act(() => renewAgent(state), "The agent has a new key.")} />
      {trouble}
    </VStack>
  );
}

/** An address in groups of four, which are easier to compare. Copying still gives the plain address. */
export const Address = ({ value }: { value: string }) => (
  <Text as="p" display="block" className="address">
    {value.match(/.{1,4}/g)?.map((part, i) => <span key={i}>{part}</span>)}
  </Text>
);

/** A wallet's address, and on Solana also where its money goes, because the signer app shows that one. */
export function WalletAddress({ wallet: { domain, name, address, account, trouble } }: { wallet: Wallet }) {
  const { network } = useTreasury().state;
  return (
    <>
      <Address value={address} />
      {account !== address && (
        <>
          <About>USDC goes to this wallet's token account. Your signer app shows that account and asks for your wallet's own address:</About>
          <Address value={account} />
        </>
      )}
      {network === "testnet" && <Link href={chainOf(domain).explorer(account)} isExternalLink hasUnderline>View on {name}</Link>}
      {trouble && <About>{trouble}.</About>}
    </>
  );
}

export const networkName = ({ network }: Live) => (network === "local" ? "Local network, test money" : "Stellar testnet");
export const explorer = ({ treasury }: Live) => `https://stellar.expert/explorer/testnet/contract/${treasury}`;

/** The logo at the top of the menu. */
export const Logo = () => (
  <a className="home" href="/"><img src="/logo.svg" alt="Tyche" width="127" height="32" /></a>
);

/** Copies an address. In the menu it is only an icon. */
export function CopyButton({ value, isIcon, what = "address" }: { value: string; isIcon?: boolean; what?: string }) {
  const toast = useToast();
  async function copy() {
    try {
      await navigator.clipboard.writeText(value); // missing on a plain http address
      toast({ body: `${what[0].toUpperCase()}${what.slice(1)} copied.` });
    } catch {
      toast({ type: "error", body: `The browser did not allow copying. ${what === "link" ? "Select the link and copy it" : "Show the address in Settings and select it there"}.` });
    }
  }
  return isIcon
    ? <IconButton label={`Copy ${what}`} tooltip={`Copy ${what}`} icon={<Icon icon={Copy} />} variant="ghost" size="sm" onClick={copy} />
    : <Button label={`Copy ${what}`} variant="primary" onClick={copy} />;
}

function QrCode({ value, label }: { value: string; label: string }) {
  // Scanners need the empty edge of four squares.
  const { data, size } = encode(value, { ecc: "M", border: 4 });
  const squares = data.flatMap((row, y) => row.map((isDark, x) => (isDark ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path d={squares} />
    </svg>
  );
}

/** How to put USDC into the treasury. */
export function AddUsdc() {
  const { state } = useTreasury();
  // Money sent to a broken address is gone, so show none instead. Every address carries its own check.
  if (!isAddress(state.treasury))
    return <Banner status="error" title="The server sent a broken treasury address" description="Don't send anything. Reload the page, and check the server if this stays." />;
  return (
    <VStack gap={5}>
      <Text as="p" display="block">
        Send USDC on the Stellar network to this address, or scan the code with your Stellar wallet.
      </Text>
      <div className="deposit">
        <QrCode value={state.treasury} label="QR code of your treasury address" />
        <VStack gap={3} hAlign="start">
          <Text type="supporting" color="secondary">Treasury address</Text>
          <Address value={state.treasury} />
          <HStack gap={2} wrap="wrap">
            <CopyButton value={state.treasury} />
            {state.network === "testnet" && (
              <Button label="Get free test USDC" href="https://faucet.circle.com" target="_blank" rel="noreferrer" />
            )}
          </HStack>
        </VStack>
      </div>
      <Text type="supporting" color="secondary" display="block">
        Send only USDC. This app can't show or return anything else.{" "}
        {!holdsKey(state) && "Compare the address with the one in your signer app before you send: a hostile browser extension can change this page."}
      </Text>
    </VStack>
  );
}

export const AmountInput = (props: Omit<TextInputProps, "type" | "inputMode" | "autoComplete">) => (
  <TextInput {...props} inputMode="decimal" autoComplete="off" width="100%" />
);

/** Reads an amount above zero, or says what is wrong with it. */
export function read(value: string): [units: bigint, wrong?: string] {
  try {
    const amount = toUnits(value);
    return amount ? [amount] : [0n, "Enter an amount above zero."];
  } catch (error) {
    return [0n, (error as Error).message];
  }
}
export const invalid = (message?: string) => (message ? { type: "error" as const, message } : undefined);
export const Form = ({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) => (
  <form
    noValidate
    className="form"
    onSubmit={(event: FormEvent) => {
      event.preventDefault();
      onSubmit();
    }}
  >
    {children}
  </form>
);
/** What the numbers are now and what they become. The last one is the result. */
export const Sums = ({ title, rows, children }: {
  title: string;
  rows: [label: string, value: string][];
  children?: ReactNode;
}) => (
  <Card padding={5} className="sums">
    <VStack gap={4}>
      <Heading level={2}>{title}</Heading>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt><Text color="secondary">{label}</Text></dt>
            <dd><Text hasTabularNumbers>{value}</Text></dd>
          </div>
        ))}
      </dl>
      {children}
    </VStack>
  </Card>
);
/** The last look before money moves. */
export const Confirm = ({ title, action, isOpen, onClose, onConfirm, children }: {
  title: string; action: string; isOpen: boolean; onClose: () => void; onConfirm: () => void; children: ReactNode;
}) => (
  <Dialog isOpen={isOpen} onOpenChange={onClose} width={520}>
    {isOpen && (
      <Layout
        height="auto"
        header={<DialogHeader title={title} hasDivider={false} />}
        content={<LayoutContent><VStack gap={3}>{children}</VStack></LayoutContent>}
        footer={
          <LayoutFooter hasDivider={false}>
            <HStack gap={2} justify="end" wrap="wrap">
              <Button label="Cancel" onClick={onClose} />
              <Button label={action} variant="primary" onClick={onConfirm} />
            </HStack>
          </LayoutFooter>
        }
      />
    )}
  </Dialog>
);
/** The parts of a page. The address keeps the open one, and the first is open when it names none. */
export const Tabs = ({ page, tabs, here, label }: { page: string; tabs: Record<string, readonly [label: string, icon: LucideIcon, ...unknown[]]>; here: string; label: string }) => (
  <TabList value={Object.hasOwn(tabs, here) ? here : Object.keys(tabs)[0]} onChange={(value) => (location.hash = `${page}/${value}`)} hasDivider aria-label={label}>
    {Object.entries(tabs).map(([value, [name, icon]]) => <Tab key={value} value={value} label={name} icon={<Icon icon={icon} />} />)}
  </TabList>
);
/** Numbers side by side. */
export const Tiles = ({ list }: { list: [label: string, value: string, note?: string][] }) => (
  <dl className="tiles">
    {list.map(([label, value, note]) => (
      <div key={label}>
        <dt><Text type="supporting" color="secondary">{label}</Text></dt>
        <dd>
          <Text type="large" weight="semibold" display="block" hasTabularNumbers>{value}</Text>
          <Text type="supporting" color="secondary" display="block">{note}</Text>
        </dd>
      </div>
    ))}
  </dl>
);

/** A box of related rows. */
export const Group = ({ title, about, children }: { title: string; about?: ReactNode; children: ReactNode }) => (
  <section className="group">
    <VStack gap={1}>
      <Heading level={2}>{title}</Heading>
      {about}
    </VStack>
    <div className="rows">{children}</div>
  </section>
);
export const Row = ({ label, note, end, children }: { label: string; note?: ReactNode; end?: ReactNode; children?: ReactNode }) => (
  <div className="row">
    <VStack gap={0.5}>
      <Text weight="medium">{label}</Text>
      {note && <Text type="supporting" color="secondary">{note}</Text>}
    </VStack>
    {children && <div>{children}</div>}
    {end && <div className="end">{end}</div>}
  </div>
);

/** One thing the owner can change: what it means on the left, the controls on the right. */
export const Setting = ({ title, about, children }: { title: string; about: ReactNode; children: ReactNode }) => (
  <section className="setting">
    <VStack gap={2}>
      <Heading level={2}>{title}</Heading>
      {about}
    </VStack>
    <VStack gap={3} hAlign="start">{children}</VStack>
  </section>
);
export const About = ({ children }: { children: ReactNode }) => <Text as="p" display="block" color="secondary">{children}</Text>;

// ---------- what happens, step by step ----------

const STAGES: Record<Stage, [words: string, look: StatusDotVariant]> = {
  ok: ["Ready", "success"], now: ["Now", "warning"], wait: ["Waiting", "neutral"], stop: ["Stopped", "error"],
};
export interface PathStep {
  icon: LucideIcon;
  title: string;
  note: string;
  value?: string;
  stage?: Stage;
  fix?: [label: string, href: string];
}
/** Steps that follow each other, side by side, or below each other when there is little room. */
export const Path = ({ label, steps }: { label: string; steps: PathStep[] }) => (
  <div className="path">
    <ol aria-label={label}>
      {steps.map(({ icon, title, note, value, stage, fix }) => (
        <li key={title} className={stage}>
          <span className="bubble"><Icon icon={icon} size="sm" /></span>
          <div>
            <Text type="supporting" color="secondary" display="block">{title}</Text>
            {value && <Text weight="semibold" display="block" hasTabularNumbers>{value}</Text>}
            <Text type="supporting" color={value ? "secondary" : "primary"} display="block">{note}</Text>
            {stage && (
              <span className="stage">
                <span aria-hidden="true"><StatusDot variant={STAGES[stage][1]} label="" isPulsing={stage === "now"} /></span>
                <Text type="supporting" weight="medium">{STAGES[stage][0]}</Text>
              </span>
            )}
            {fix && <Link href={fix[1]} hasUnderline>{fix[0]}</Link>}
          </div>
        </li>
      ))}
    </ol>
  </div>
);

const setup = (ours: string): [title: string, note: string][] => [
  ["Create your account", "It opens this dashboard."],
  ["Create your treasury", "A vault on Stellar that only your owner key can open."],
  [`Approve your ${ours}`, "The agent can only send to a wallet you approved."],
  ["Add USDC", `This is what the agent refills your ${ours} from.`],
  ["First refill", `The agent does this by itself when ${ours === "wallets" ? "a wallet" : `your ${ours}`} is low.`],
];
const STEPS = setup("").length;
/** Where someone new is, from signing up to the first refill. */
export const Steps = ({ n }: { n: number }) => (
  <div className="steps">
    <Text type="supporting" weight="medium" color="secondary">Step {n} of {STEPS}</Text>
    <span aria-hidden="true">{Array.from({ length: STEPS }, (_, i) => <i key={i} className={i < n - 1 ? "done" : i === n - 1 ? "now" : undefined} />)}</span>
  </div>
);
/** The way to a working treasury. `done` starts at the treasury, because the account is there by now. `body` belongs to the step that is next. */
export function Checklist({ done: later, wallets, body }: { done: boolean[]; wallets: Wallet[]; body: ReactNode }) {
  const done = [true, ...later];
  const next = done.indexOf(false);
  return (
    <ol className="checks">
      {setup(walletWords({ wallets })).map(([title, note], i) => (
        <li key={title} className={done[i] ? "item done" : "item"} aria-current={i === next ? "step" : undefined}>
          <span className="bubble">{done[i] ? <Icon icon={Check} size="sm" /> : <span aria-hidden="true">{i + 1}</span>}</span>
          <div>
            <Text weight="semibold" display="block">{title}{done[i] && <span className="unseen">, done</span>}</Text>
            {!done[i] && <Text type="supporting" color="secondary" display="block">{note}</Text>}
            {i === next && <div className="body">{body}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------- limits ----------

/** A part of a whole, with both in words. */
export const Share = ({ label, part, all, words }: { label: string; part: number; all: number; words: string }) => (
  <ProgressBar label={label} value={Math.min(part, all)} max={all} variant={part >= all ? "error" : "neutral"} hasValueLabel formatValueLabel={() => words} />
);
/** How much of one of the agent's limits is used. */
export function Used({ of }: { of: "per_day" | "max_exposure" }) {
  const { state } = useTreasury();
  const { policy, usage } = state.status;
  const used = units(of === "per_day" ? usage.sent_today : usage.exposure), limit = units(policy[of]);
  const held = inWallets(state), there = held !== null && held < used ? held : used;
  const place = state.wallets.length === 1 ? `on ${state.wallets[0].name}` : "in your wallets";
  const note = of === "per_day" ? "Resets at midnight UTC."
    : !used ? "Nothing is counted right now."
    : held === null ? `Can't tell how much is still ${place}.`
    : there === used ? `All of it is ${place}.`
    : `${amount(there)} of it is ${place}. ${amount(used - there)} is spent or on its way.`;
  return (
    <VStack gap={1} className="used">
      <Share label={of === "per_day" ? "Sent today" : "Counted now"} part={used >= limit ? 1 : Number((used * 1000n) / limit) / 1000} all={1} words={`${amount(used)} of ${amount(limit)}`} />
      <Text type="supporting" color="secondary">{used >= limit ? `Limit reached. ${note}` : note}</Text>
    </VStack>
  );
}
