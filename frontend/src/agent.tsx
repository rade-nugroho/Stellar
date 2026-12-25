// The Agent & rules page: what the agent is doing, what it may do, and who holds which key.
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ArrowLeftRight, Bot, Gauge, Landmark, ShieldCheck, UsersRound, Wallet, WalletCards, type LucideIcon } from "lucide-react";
import { agentNews, aiNews, refillSteps, type RefillStep } from "./news.ts";
import { Limits } from "./pages.tsx";
import { About, Group, Path, RenewAgent, Row, Tabs, useAct, useTreasury } from "./parts.tsx";
import { PursePage } from "./purse.tsx";
import { When, why } from "./transactions.tsx";
import { amount, api, hasApproved, setFrozen, units } from "./treasury.ts";
import { Access } from "./you.tsx";

const TABS = { agent: ["Agent", Bot], limits: ["Limits", Gauge], purse: ["Purse", WalletCards], access: ["Access", UsersRound] } as const;

export const AgentPage = ({ tab }: { tab: string }) => (
  <VStack gap={6}>
    <Tabs page="agent" tabs={TABS} here={tab} label="Agent and rules" />
    {tab === "limits" ? <Limits /> : tab === "purse" ? <PursePage /> : tab === "access" ? <Access /> : <Agent />}
  </VStack>
);

const LOOKS: Record<RefillStep["id"], [title: string, icon: LucideIcon]> = {
  treasury: ["Treasury", Landmark],
  agent: ["Agent decides", Bot],
  rules: ["Contract checks", ShieldCheck],
  circle: ["Circle moves it", ArrowLeftRight],
  wallets: ["Your wallets", Wallet],
};

function Agent() {
  const { state, canAct, refresh } = useTreasury();
  const spending = useAct(refresh), freezing = useAct(refresh);
  const { says, next, last } = agentNews(state);
  const { wallets } = state;
  return (
    <>
      <section className="group">
        <VStack gap={1}>
          <Heading level={2} role="status">{says}</Heading>
          <About>Next refill: {next[0].toLowerCase()}{next.slice(1)}.</About>
        </VStack>
        {/* The one picture of the product: how money gets from the treasury to the wallets, and where it is now. */}
        <Path label="The way of a refill" steps={refillSteps(state).map(({ id, ...step }) => ({ ...step, title: id === "wallets" && wallets.length === 1 ? `${wallets[0].name} wallet` : LOOKS[id][0], icon: LOOKS[id][1] }))} />
      </section>
      <Group title="Your agent">
        {wallets.map((w) => (
          <Row key={w.domain} label={`Refills ${w.name}`} end={<Text hasTabularNumbers>Below {amount(units(w.floor))}, up to {amount(units(w.target))} USDC</Text>} />
        ))}
        <Row label="Amount set by" note={state.ai && aiNews(state)} end={<Text>{state.ai ?? "A fixed rule"}, inside your limits</Text>} />
        <Row label="Last refill" note={last && why(last)} end={last ? <When at={last.at} /> : <Text>None yet</Text>} />
        <Row label="Agent's key" note="Change it when someone else may have it. The old key stops working." end={<RenewAgent />} />
        {/* Unfreezing is in the banner on top. */}
        {hasApproved(state) && !state.status.frozen && (
          <Row label="Stop the agent" note="It sends nothing until you unfreeze. You can still withdraw." end={
            <Button label="Freeze transfers" size="sm" isDisabled={!canAct} isLoading={freezing.busy} onClick={() => freezing.act(() => setFrozen(state, true), "Transfers frozen.")} />
          } />
        )}
        {state.network === "local" && wallets.map((w) => {
          const canSpend = units(w.balance) >= 400_000_000n;
          return (w.approved || canSpend) && (
            <Row key={w.domain} label={`Try a refill on ${w.name}`} note={`Only on the local network. Spends from the ${w.name} wallet, so the agent has something to do.`} end={
              <Button label="Spend 40 USDC" size="sm" isLoading={spending.busy} isDisabled={!canSpend} onClick={() => spending.act(() => api("demo/spend", { domain: w.domain, amount: 40 }), `Spent 40 USDC from the ${w.name} wallet.`)} />
            } />
          );
        })}
      </Group>
      {freezing.trouble}
      {spending.trouble}
    </>
  );
}
