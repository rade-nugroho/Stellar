// The Transactions page: everything that moved, as a list, as a map and as a balance over time.
import { lazy, Suspense, useMemo, useState } from "react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { StatusDot, type StatusDotVariant } from "@astryxdesign/core/StatusDot";
import { proportional, Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { VStack } from "@astryxdesign/core/VStack";
import { ArrowDownLeft, ArrowUpRight, Bot, Calculator, Globe, List as Lines, TrendingUp, Undo2, WalletCards, Waypoints } from "lucide-react";
import { chainOf } from "../../backend/src/chains.ts";
import { Accountant } from "./accountant.tsx";
import { BalanceChart } from "./chart.tsx";
import { history, useMoney, type Entry } from "./money.ts";
import { friendly } from "./news.ts";
import { About, short, Tabs, useTreasury } from "./parts.tsx";
import { useSettings } from "./settings.ts";
import { exact, units, type Transfer } from "./treasury.ts";

const Flow = lazy(() => import("./flow.tsx")); // its drawing library is only for this tab

const KINDS = {
  in: ["Deposit", ArrowDownLeft], out: ["Withdrawal", ArrowUpRight], refill: ["Refill", Bot],
  fund: ["Moved to the purse", WalletCards], unfund: ["Taken back from the purse", Undo2], pay: ["Paid by the agent", Globe],
} as const;
const isIn = ({ kind }: Entry) => kind === "in" || kind === "unfund";

const STATUS: Record<string, [words: string, look: StatusDotVariant]> = {
  sending: ["Sending", "neutral"],
  burned: ["On its way to", "warning"],
  undelivered: ["Left Stellar, but Circle did not deliver it", "error"],
  arrived: ["Arrived on", "success"],
  failed: ["Failed, nothing moved", "error"],
};
function Status({ of: { kind, refill } }: { of: Entry }) {
  // The server knows the last 20 refills. An older one has only left Stellar for sure.
  const [words, look] = refill ? STATUS[refill.status] ?? [refill.status, "neutral"] : [kind === "refill" ? "Sent" : "Done", "success"] as const;
  return (
    <HStack gap={2} align="center">
      <span aria-hidden="true"><StatusDot variant={look} label="" isPulsing={refill?.status === "sending" || refill?.status === "burned"} /></span>
      <Text>{/ (to|on)$/.test(words) ? `${words} ${chainOf(refill!.domain).name}` : words}</Text>
    </HStack>
  );
}
export const When = ({ at, isSmall }: { at: number; isSmall?: boolean }) => (
  <Timestamp value={new Date(at).toISOString()} format={useSettings().exactTimes ? "date_time" : "auto"} type={isSmall ? "supporting" : "body"} isLive />
);
/** The fixed rule's own words need no name next to them. What a model wrote does. */
export const why = (t: Transfer) => t.by === "ai" ? `AI model: ${t.why}`
  : `${friendly(t.why).replace(/^(\w+) has/, "$1 had").replace("; capped by", ". Capped by")}.`;
const Tx = ({ hash }: { hash: string }) => {
  const short = `${hash.slice(0, 6)}…${hash.slice(-6)}`, isPublic = useTreasury().state.network === "testnet";
  if (!hash) return null; // a refill that is about to leave
  return isPublic
    ? <Link href={`https://stellar.expert/explorer/testnet/tx/${hash}`} isExternalLink hasUnderline>{short}</Link>
    : <Text color="secondary">{short}</Text>;
};
const Sum = ({ of: e }: { of: Entry }) => e.refill?.status === "failed"
  ? <Text color="secondary" hasTabularNumbers>{exact(units(e.amount))}</Text>
  : <Text weight="semibold" hasTabularNumbers>{isIn(e) ? "+" : "−"}{exact(units(e.amount))}</Text>;
function Who({ of: { kind, other, domain, paid } }: { of: Entry }) {
  const { state } = useTreasury();
  if (kind === "refill") return <Text>{chainOf(domain!).name} wallet</Text>;
  if (paid) return <Text>{new URL(paid).host}</Text>;
  if (kind === "fund" || kind === "unfund") return <Text>Agent's purse</Text>;
  if (!other) return <Text color="secondary">{kind === "out" ? "Destroyed" : "Created"}</Text>;
  return state.network === "testnet"
    ? <Link href={`https://stellar.expert/explorer/testnet/${other.startsWith("C") ? "contract" : "account"}/${other}`} isExternalLink hasUnderline>{short(other)}</Link>
    : <Text>{short(other)}</Text>;
}
const What = ({ of: { kind, refill } }: { of: Entry }) => (
  <div className="what">
    <span className="bubble"><Icon icon={KINDS[kind][1]} size="sm" /></span>
    <div>
      <Text weight="medium" display="block">{KINDS[kind][0]}</Text>
      {refill && <Text type="supporting" color="secondary" display="block">{why(refill)}</Text>}
    </div>
  </div>
);

const COLUMNS: TableColumn<Entry>[] = [
  { key: "kind", header: "What", width: proportional(2.2), renderCell: (e) => <What of={e} /> },
  { key: "amount", header: "Amount", width: proportional(1.2), renderCell: (e) => <Sum of={e} /> },
  { key: "other", header: "From or to", renderCell: (e) => <Who of={e} /> },
  { key: "status", header: "Status", width: proportional(1.2), renderCell: (e) => <Status of={e} /> },
  { key: "at", header: "Time", width: proportional(1.1), renderCell: (e) => <When at={e.at} /> },
];
/** With room for them: the transaction goes under its time. */
const ALL = COLUMNS.map((column) => column.key !== "at" ? column : {
  ...column, header: "Time and transaction", renderCell: (e: Entry) => <VStack gap={0}><When at={e.at} /><Tx hash={e.hash} /></VStack>,
});
/** What moved, newest first. Home shows a short version. */
export const Entries = ({ list, isShort }: { list: Entry[]; isShort?: boolean }) => (
  <>
    <div className="wide"><Table data={list} columns={isShort ? COLUMNS.filter(({ key }) => key !== "other") : ALL} idKey="id" /></div>
    <div className="narrow">
      <List hasDividers edge="flush">
        {list.map((e) => (
          <ListItem
            key={e.id}
            align="start"
            label={<What of={e} />}
            description={<VStack gap={1} className="more"><Status of={e} />{!isShort && <><Who of={e} /><Tx hash={e.hash} /></>}</VStack>}
            endContent={<VStack gap={1} hAlign="end"><Sum of={e} /><When at={e.at} /></VStack>}
          />
        ))}
      </List>
    </div>
  </>
);
export function useHistory() {
  const { state } = useTreasury();
  const money = useMoney(state.balance);
  return { money, list: useMemo(() => history(money, state.transfers, state.purse), [money, state]) };
}
export const Nothing = () => <EmptyState title="Nothing has moved yet" description="Your first deposit shows up here." isCompact />;

const TABS = { list: ["List", Lines], map: ["Map", Waypoints], balance: ["Balance", TrendingUp], report: ["Report", Calculator] } as const;

export const Transactions = ({ tab }: { tab: string }) => (
  <VStack gap={6}>
    <Tabs page="transactions" tabs={TABS} here={tab} label="Transactions" />
    {tab === "map" ? <Suspense fallback={<About>Drawing the map.</About>}><Flow /></Suspense>
      : tab === "balance" ? <BalanceChart />
      : tab === "report" ? <Accountant />
      : <All />}
  </VStack>
);

function All() {
  const [filter, setFilter] = useState("all");
  const { money, list } = useHistory();
  const shown = list.filter((e) => filter === "all" || isIn(e) === (filter === "in"));
  return (
    <VStack gap={4}>
      <HStack justify="between" align="center" gap={3} wrap="wrap">
        <About>
          {money ? `Read from the Stellar network, since ${new Date(money.since).toLocaleDateString("en", { day: "numeric", month: "long" })}.` : "Reading the Stellar network."}
        </About>
        <SegmentedControl label="Transactions shown" value={filter} onChange={setFilter}>
          <SegmentedControlItem value="all" label="All" />
          <SegmentedControlItem value="in" label="In" />
          <SegmentedControlItem value="out" label="Out" />
        </SegmentedControl>
      </HStack>
      {shown.length ? <Entries list={shown.slice(0, 100)} />
        : list.length ? <EmptyState title="Nothing here" description="Choose All to see everything." isCompact />
        : money && <Nothing />}
      {shown.length > 100 && <About>The newest 100 of {shown.length}.</About>}
    </VStack>
  );
}
