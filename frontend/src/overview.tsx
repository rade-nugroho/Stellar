// Home: what there is, the one thing to do next, and where to read more.
import type { ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ArrowLeftRight, Bot, ChevronRight, CircleCheck, Gauge, Landmark, OctagonAlert, ReceiptText, Wallet, WalletCards, type LucideIcon } from "lucide-react";
import { CHAINS } from "../../backend/src/chains.ts";
import { ConvertButton } from "./convert.tsx";
import { agentNews, blockedBy, both, nextStep, OUTSIDE, walletNews, type Next } from "./news.ts";
import { AddUsdc, Checklist, Local, Steps, total, unread, useAct, useTreasury, WalletAddress } from "./parts.tsx";
import { Entries, Nothing, useHistory, When } from "./transactions.tsx";
import { amount, exact, hasApproved, onItsWay, setApproved, setFrozen, units, walletWords } from "./treasury.ts";

export function Home() {
  const { state, gone } = useTreasury();
  const next = nextStep(state, gone);
  return (
    <VStack gap={6}>
      <div className="top">
        <section className="group hero" aria-label="Total balance">
          <Total />
          {next && <Step next={next} />}
        </section>
        <Accounts />
      </div>
      <Cards />
      <Recent />
    </VStack>
  );
}

function Total() {
  const { state } = useTreasury();
  const sum = total(state), missing = unread(state);
  return (
    <VStack gap={1}>
      <Heading level={4} accessibilityLevel={2} color="secondary" weight="normal">{missing ? `Total balance, without ${missing}` : "Total balance"}</Heading>
      <Text as="p" display="block" type="display-2" hasTabularNumbers className="balance">
        {amount(sum)}<Text type="large" color="secondary"> USDC</Text>
      </Text>
      <HStack gap={2} align="center" wrap="wrap"><Local value={sum} /><ConvertButton value={sum} /></HStack>
    </VStack>
  );
}

// ---------- the one thing to do next ----------

const Ask = ({ icon, title, note, children, trouble }: { icon: LucideIcon; title: string; note: ReactNode; children?: ReactNode; trouble?: ReactNode }) => (
  <div className="ask">
    <span className="bubble"><Icon icon={icon} size="sm" /></span>
    <div className="say">
      <div>
        <Heading level={3} accessibilityLevel={2}>{title}</Heading>
        <Text as="p" display="block" color="secondary" role="status">{note}</Text>
      </div>
      {children && <HStack gap={2} wrap="wrap">{children}</HStack>}
      {trouble}
    </div>
  </div>
);

function Step({ next }: { next: Next }) {
  const { state } = useTreasury();
  const { says, next: when } = agentNews(state);
  const later = `Next refill: ${when[0].toLowerCase()}${when.slice(1)}.`;
  if (next.is === "setup") return <GetReady done={next.done} />;
  if (next.is === "spent") return <Spent />;
  if (next.is === "empty")
    return (
      <Ask icon={OctagonAlert} title="Your treasury is out of USDC" note="The agent can't send refills until you add some.">
        <Button label="Add USDC" variant="primary" href="#funds/add" />
      </Ask>
    );
  if (next.is === "stopped") {
    const { note, fix } = next.step;
    return (
      <Ask icon={OctagonAlert} title="Refills have stopped" note={`${note}. ${later}`}>
        {fix && <Button label={fix[0]} variant="primary" href={fix[1]} />}
      </Ask>
    );
  }
  return <Ask icon={CircleCheck} title="Nothing for you to do" note={`${says} ${later}`} />;
}

function GetReady({ done }: { done: boolean[] }) {
  const { state, canAct, refresh } = useTreasury();
  const { busy, act, trouble } = useAct(refresh);
  const next = done.indexOf(false), several = state.wallets.length > 1;
  return (
    <VStack gap={4}>
      <VStack gap={2}>
        <Steps n={next + 2} />
        <Heading level={3} accessibilityLevel={2}>Get your treasury ready</Heading>
      </VStack>
      <Checklist done={done} wallets={state.wallets} body={
        next === 1 ? (
          <VStack gap={5} hAlign="start">
            {state.wallets.filter((w) => !w.approved).map((w, i) => (
              <VStack key={w.domain} gap={2} hAlign="start">
                {several && <Heading level={3}>{w.name}</Heading>}
                <WalletAddress wallet={w} />
                <Button
                  label={several ? `Approve on ${w.name}` : "Approve this wallet"}
                  variant={i ? "secondary" : "primary"}
                  isDisabled={!canAct}
                  isLoading={busy}
                  onClick={() => act(() => setApproved(state, true, w), `${w.name} wallet approved.`)}
                />
              </VStack>
            ))}
            {trouble}
          </VStack>
        ) : next === 2 ? <AddUsdc /> : <Text role="status">{agentNews(state).says}</Text>
      } />
    </VStack>
  );
}

/** Money left the wallets. The treasury can't see why, so the owner checks the amount before recording it. */
function Spent() {
  const { state, gone, canAct, refresh } = useTreasury();
  const { busy, act, trouble } = useAct(refresh);
  const { frozen } = state.status;
  return (
    <Ask
      icon={ReceiptText}
      title={`Did you spend ${exact(gone)}${state.wallets.length === 1 ? ` on ${state.wallets[0].name}` : ""}?`}
      note={`About this much has left your ${walletWords(state)}, bridge fees included. ${blockedBy(state) === OUTSIDE ? "Refills have stopped until you record it." : "Record it to make room for more refills."} ${frozen ? "If it wasn't you, keep transfers frozen." : "If it wasn't you, freeze transfers."}`}
      trouble={trouble}
    >
      <Button label="Yes, review and record" variant="primary" href="#funds/record" />
      {!frozen && <Button label="No, freeze transfers" isDisabled={!canAct} isLoading={busy} onClick={() => act(() => setFrozen(state, true), "Transfers frozen.")} />}
    </Ask>
  );
}

// ---------- accounts ----------

/** Every part of the total, so the numbers here add up to it. */
function Accounts() {
  const { state } = useTreasury();
  const coming = onItsWay(state);
  const going = CHAINS.filter((c) => state.transfers.some((t) => t.domain === c.domain && onItsWay({ transfers: [t] }))).map((c) => c.name);
  const account = (icon: LucideIcon, kind: string, name: string, note: ReactNode, value: bigint | null) => (
    <div key={name} className={`row account-row ${kind}`}>
      <span className="bubble"><Icon icon={icon} size="sm" /></span>
      <div>
        <Text weight="medium" display="block">{name}</Text>
        <Text type="supporting" color="secondary" display="block">{note}</Text>
      </div>
      <Text weight="semibold" hasTabularNumbers>{value === null ? "Unknown" : amount(value)}</Text>
    </div>
  );
  return (
    <section className="group">
      <Heading level={2}>Accounts</Heading>
      <div className="accounts">
        {account(Landmark, "safe", "Treasury", "Quantum-safe", units(state.balance))}
        {coming > 0n && account(ArrowLeftRight, "coming", "On its way", going.length ? `To ${both(going)}` : "To your wallets", coming)}
        {state.wallets.map((w) => account(Wallet, "out", `${w.name} wallet`,
          // What is on its way has a row of its own. The checklist asks for the first approval.
          !w.approved && hasApproved(state) ? <>Not approved. <Link href="#agent/limits" type="supporting" hasUnderline>Approve it</Link></>
            : walletNews({ ...w, onTheWay: "0" }) ?? `On ${w.name}`,
          w.balance == null ? null : units(w.balance)))}
        {state.purse !== undefined && account(WalletCards, "purse", "Agent's purse", state.purse ? "For services on the web" : "Can't read it right now", state.purse && units(state.purse.balance))}
      </div>
    </section>
  );
}

// ---------- two ways to read more ----------

const CardLink = ({ icon, title, href, value, unit, children }: { icon: LucideIcon; title: string; href: string; value: string; unit?: string; children: ReactNode }) => (
  <a className="card" href={href}>
    <span className="card-title"><Icon icon={icon} size="sm" /><Text weight="medium">{title}</Text><Icon icon={ChevronRight} size="sm" color="secondary" /></span>
    <Text type="large" weight="semibold" display="block" hasTabularNumbers>{value}{unit && <Text color="secondary"> {unit}</Text>}</Text>
    <Text type="supporting" color="secondary" display="block">{children}</Text>
  </a>
);

function Cards() {
  const { state } = useTreasury();
  const { last } = agentNews(state);
  const { usage, policy } = state.status, { wallets: [wallet, ...others] } = state;
  return (
    <div className="cards">
      <CardLink icon={Bot} title="Last refill" href="#agent" value={last ? amount(units(last.amount)) : "None yet"} unit={last && "USDC"}>
        {last ? <When at={last.at} isSmall /> : others.length ? "When a wallet runs low" : `When ${wallet.name} drops below ${amount(units(wallet.floor))} USDC`}
      </CardLink>
      <CardLink icon={Gauge} title="Sent today" href="#agent/limits" value={amount(units(usage.sent_today))} unit={`of ${amount(units(policy.per_day))} USDC`}>
        Your daily limit. Resets at midnight UTC
      </CardLink>
    </div>
  );
}

function Recent() {
  const { money, list } = useHistory();
  return (
    <VStack gap={3} as="section">
      <HStack justify="between" align="center" gap={3}>
        <Heading level={2}>Recent transactions</Heading>
        {list.length > 0 && <Link href="#transactions" hasUnderline>View all</Link>}
      </HStack>
      {list.length ? <Entries list={list.slice(0, 5)} isShort /> : money && <Nothing />}
    </VStack>
  );
}
