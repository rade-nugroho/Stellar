import "@fontsource-variable/plus-jakarta-sans";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import "./look.tsx"; // its styles come before the ones of this page
import "./dashboard.css";
import "./offline.ts";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { HStack } from "@astryxdesign/core/HStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { SideNav, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Text } from "@astryxdesign/core/Text";
import { TopNav } from "@astryxdesign/core/TopNav";
import { VStack } from "@astryxdesign/core/VStack";
import {
  ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, BookOpen, Bot, Ellipsis, ExternalLink, House, ReceiptText, Settings, Snowflake, UserRound,
  type LucideIcon,
} from "lucide-react";
import { describe, readCall } from "../../backend/src/treasury.ts";
import { Join, SignedOut, SignOut } from "./account.tsx";
import { AgentPage } from "./agent.tsx";
import { useAlerts } from "./alerts.ts";
import { Chat } from "./chat.tsx";
import { Crash } from "./crash.tsx";
import { Look, ModeButton } from "./look.tsx";
import { alarm, blockedBy, isRetrying } from "./news.ts";
import { SettingsPage } from "./options.tsx";
import { Home } from "./overview.tsx";
import { Funds, Setup } from "./pages.tsx";
import { About, CopyButton, explorer, Face, Logo, networkName, RenewAgent, short, Treasury, useAct, useRole, useSettled, useTreasury } from "./parts.tsx";
import { Unlock, useAutoLock } from "./password.tsx";
import { routeOf, type Name } from "./route.ts";
import { showProfileOf, useSettings } from "./settings.ts";
import { Transactions } from "./transactions.tsx";
import { api, hasApproved, holdsKey, isLive, isLocked, LOCK, SEED, setFrozen, spent, units, type Account, type State } from "./treasury.ts";
import { Vault } from "./vault.tsx";
import { Profile } from "./you.tsx";

const PAGES: Record<Name, { title: string; icon: LucideIcon }> = {
  home: { title: "Home", icon: House },
  transactions: { title: "Transactions", icon: ReceiptText },
  funds: { title: "Move funds", icon: ArrowLeftRight },
  agent: { title: "Agent & rules", icon: Bot },
  settings: { title: "Settings", icon: Settings },
  profile: { title: "Profile", icon: UserRound },
};
const MENU: Name[] = ["home", "transactions", "funds", "agent"];

let route = routeOf("")!;
const readRoute = () => {
  const next = routeOf(location.hash);
  // The same answer for the same address, or React would draw forever.
  if (next && next.join("/") !== route.join("/")) route = next;
  return route;
};
const onRoute = (changed: () => void) => {
  addEventListener("hashchange", changed);
  return () => removeEventListener("hashchange", changed);
};

/** The newest state from the server, asked for every two seconds. */
function useServer() {
  const [state, setState] = useState<State>();
  const [failure, setFailure] = useState("");
  const [door, setDoor] = useState<{ isNew: boolean; isTeam: boolean; isExpired: boolean }>(); // only without a session
  const [account, setAccount] = useState<Account>(); // only with one
  const asked = useRef(0), shown = useRef(0), wasIn = useRef(false);
  const [, redraw] = useState(0);
  const look = useCallback(async () => {
    const turn = ++asked.current;
    try {
      // Both each time, because another tab may have signed in as someone else.
      const [next, who] = await Promise.all([api<State>("state"), api<Account>("account")]);
      if (!who.role || turn < shown.current) return; // signed out in between, or a newer answer is already on screen
      showProfileOf(who.team ? who.name : undefined);
      setAccount(who);
      shown.current = turn;
      wasIn.current = true;
      setState(next);
      setDoor(undefined);
      setFailure("");
    } catch (error) {
      if ((error as { status?: number }).status !== 401) return setFailure((error as Error).message);
      const account = await api<Account>("account").catch((error) => void setFailure(error.message));
      // With a role there is a session by now, and the next look finds it.
      if (!account || account.role || turn < shown.current) return;
      shown.current = turn;
      setState(undefined);
      setDoor({ isNew: !account.exists, isTeam: account.team, isExpired: wasIn.current });
      setFailure("");
    }
  }, []);
  /** After an action. The key may have changed even when the server does not answer. */
  const refresh = useCallback(() => {
    redraw((count) => count + 1);
    return look();
  }, [look]);
  useEffect(() => {
    let timer = 0, open = true;
    (async function poll() {
      await look();
      if (open) timer = window.setTimeout(poll, 2_000);
    })();
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [look]);
  return { state, account, door, failure, refresh };
}

function App() {
  const { state, account, door, failure, refresh } = useServer();
  const [token, setToken] = useState(() => /^#join=(.+)$/.exec(location.hash)?.[1]); // from a link that an admin made
  const [code] = useState(() => /^#setup=(.+)$/.exec(location.hash)?.[1]); // from the link in the server's log
  const [name, tab] = useSyncExternalStore(onRoute, readRoute);
  const live = !token && state && account && isLive(state);
  const gone = useSettled(live ? spent(state) : 0n);
  useAlerts(state, gone);
  useAutoLock(refresh);
  const isViewer = account?.role === "viewer";
  const title = token ? "Choose your password" : live ? PAGES[name].title : door ? (door.isNew ? "Create your account" : "Sign in") : state && !isViewer ? "Create your treasury" : "Dashboard";
  useEffect(() => void (document.title = `${title} | Tyche Treasury`), [title]);
  const [isMenuOpen, setMenuOpen] = useState(false); // on a phone
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    scrollTo(0, 0);
    document.getElementById("title")?.focus({ preventScroll: true });
  }, [name, live]);

  const banner = failure && (
    <Banner
      status="error"
      container={live ? "card" : "section"}
      title="Can't reach the treasury server"
      description={state ? "Trying again every 2 seconds. The numbers below may be old." : "Trying again every 2 seconds."}
    />
  );
  if (!token && !state && !door)
    return (
      <AppShell height="auto" banner={banner} contentPadding={0} topNav={<TopNav heading={<Logo />} endContent={<ModeButton />} />}>
        <div className="page">{!failure && <Loading />}</div>
      </AppShell>
    );
  if (!live) {
    const isMaking = Boolean(state && !token && !isViewer);
    return (
      <AppShell height="auto" banner={banner} contentPadding={0}>
        <div className={isMaking ? "entry making" : "entry"}>
          <div className="side">
            <header><Logo /><HStack gap={2} align="center"><ModeButton />{state && !token && <SignOut />}</HStack></header>
            <div className="middle">{token ? <Join token={token} onDone={async () => {
              history.replaceState(null, "", "/dashboard");
              await refresh();
              setToken(undefined);
            }} /> : state && isViewer ? <About>There is no treasury here yet. An admin can create it.</About>
              : state ? <Setup refresh={refresh} />
              : door && <SignedOut key={String(door.isNew)} {...door} code={code} refresh={refresh} />}</div>
          </div>
          <Vault />
        </div>
      </AppShell>
    );
  }
  return (
    <Treasury value={{ state, account, mine: holdsKey(state), canAct: !isViewer && !isLocked(state), locked: isLocked(state), gone, refresh }}>
      <AppShell height="auto" contentPadding={0} mobileNav={{ isOpen: isMenuOpen, onOpenChange: setMenuOpen }} sideNav={<Menu here={name} onLeave={() => setMenuOpen(false)} />}>
        <div className="page">
          <Header here={name} offline={banner} />
          <Crash key={name}>
            {name === "transactions" ? <Transactions tab={tab} />
              : name === "funds" ? <Funds tab={tab} />
              : name === "agent" ? <AgentPage tab={tab} />
              : name === "settings" ? <SettingsPage />
              : name === "profile" ? <Profile />
              : <Home />}
          </Crash>
        </div>
        <Chat />
      </AppShell>
    </Treasury>
  );
}

function Menu({ here, onLeave }: { here: Name; onLeave: () => void }) {
  const { state } = useTreasury();
  const { name } = useSettings();
  const role = useRole();
  const item = (name: Name) => (
    <SideNavItem key={name} label={PAGES[name].title} icon={PAGES[name].icon} href={`#${name}`} isSelected={here === name} size="lg" />
  );
  return (
    <SideNav
      header={<Logo />}
      topContent={
        <section className="account" aria-label="Your treasury">
          <Text weight="semibold" display="block">{networkName(state)}</Text>
          <div className="where">
            <Text type="supporting" color="secondary">{short(state.treasury)}</Text>
            <HStack gap={0}>
              <CopyButton value={state.treasury} isIcon what="treasury address" />
              {state.network === "testnet" && (
                <IconButton
                  label="View the treasury on Stellar Expert"
                  tooltip="View on Stellar Expert"
                  icon={<Icon icon={ExternalLink} />}
                  variant="ghost"
                  size="sm"
                  href={explorer(state)}
                  target="_blank"
                  rel="noreferrer"
                />
              )}
            </HStack>
          </div>
        </section>
      }
      footer={
        <div className="foot">
          <a className="you" href="#profile" onClick={onLeave} aria-current={here === "profile" ? "page" : undefined}>
            <Face size={36} />
            <span>
              <Text weight="semibold" display="block" maxLines={1}>{name || "Your profile"}</Text>
              <Text type="supporting" color="secondary" display="block">{role}</Text>
            </span>
          </a>
          <ModeButton />
        </div>
      }
    >
      <SideNavSection title="Treasury" isHeaderHidden>{MENU.map(item)}</SideNavSection>
      <SideNavSection title="More" isHeaderHidden className="help">
        {item("settings")}
        <SideNavItem label="Documentation" icon={BookOpen} href="/docs" size="lg" />
      </SideNavSection>
    </SideNav>
  );
}

function Header({ here, offline }: { here: Name; offline: ReactNode }) {
  const { state, account, canAct, mine, locked, refresh } = useTreasury();
  const { busy, act, trouble } = useAct(refresh);
  const { frozen } = state.status;
  const stolen = alarm(state), isRenewed = stolen?.startsWith("The agent has a new key");
  const freeze = () => void act(() => setFrozen(state, true), "Transfers frozen.");
  // Offline, frozen and stolen have a banner of their own.
  const [words, look] = offline || frozen || stolen ? []
    : !hasApproved(state) ? (["Needs approval", "warning"] as const)
    : !units(state.balance) ? (["Needs USDC", "warning"] as const)
    : blockedBy(state) ? (["Refills stopped", "warning"] as const)
    : isRetrying(state) ? (["Trying again", "warning"] as const)
    : (["Active", "success"] as const);
  return (
    <VStack gap={3} className="header">
      <HStack gap={3} align="center" wrap="wrap">
        <Heading level={1} id="title" tabIndex={-1}>{PAGES[here].title}</Heading>
        {words && <Badge variant={look} label={words} />}
        <div className="actions">
          {here !== "funds" && (
            <>
              <Button label="Add USDC" icon={<Icon icon={ArrowDownToLine} />} href="#funds/add" />
              <Button label="Withdraw" icon={<Icon icon={ArrowUpFromLine} />} href="#funds/withdraw" />
            </>
          )}
          <DropdownMenu
            button={{ label: "More", icon: <Icon icon={Ellipsis} />, isLoading: busy }}
            items={[
              { label: "Record spending", icon: ReceiptText, href: "#funds/record", description: "USDC you spent on other chains" },
              // Before the first approval there is nothing to freeze.
              ...(canAct && hasApproved(state) && !frozen ? [{ label: "Freeze transfers", icon: Snowflake, onClick: freeze, description: "Stops the agent until you unfreeze" }] : []),
            ]}
          />
        </div>
      </HStack>
      {offline}
      {stolen && <Banner status={isRenewed ? "success" : "error"} title={`${stolen}.`} endContent={!isRenewed && (
        <HStack gap={2} wrap="wrap">
          {!frozen && <Button label="Freeze transfers" size="sm" isDisabled={!canAct} isLoading={busy} onClick={freeze} />}
          <RenewAgent />
        </HStack>
      )} />}
      {frozen && (
        <Banner
          status="info"
          title="Transfers are frozen"
          description={stolen && !isRenewed
            ? "Change the agent's key before you unfreeze. You can still withdraw."
            : "The agent sends nothing until you unfreeze. You can still withdraw."}
          endContent={canAct && (
            <Button
              label="Unfreeze transfers"
              size="sm"
              isLoading={busy}
              onClick={() => act(() => setFrozen(state, false), "Transfers unfrozen.")}
            />
          )}
        />
      )}
      {trouble}
      {account.role === "viewer" ? <Banner status="info" title="You can look, but not change anything" description="Ask an admin of this team when something should change." />
        : locked ? <Unlock refresh={refresh} /> : !mine && (
        <Banner
          status={state.request && !state.request.answer ? "warning" : "info"}
          title={!state.request ? "Your signer app approves what you choose here"
            : state.request.answer ?? "Open your signer app to approve this"}
          description={state.request && !state.request.answer ? describe(readCall(state.request.call)) : "The owner key is not in this browser."}
          endContent={here !== "profile" && <Button label="Use a key backup" href="#profile" size="sm" />}
        />
      )}
    </VStack>
  );
}

const Loading = () => (
  <div role="status" aria-label="Loading the treasury">
    <VStack gap={5}>
      <Skeleton width={220} height={36} />
      <Skeleton height={220} index={1} />
      <Skeleton height={160} index={2} />
    </VStack>
  </div>
);

// A link from an admin or the server's log, opened in a tab that shows the dashboard already.
addEventListener("hashchange", () => /^#(join|setup)=/.test(location.hash) && location.reload());
// Another tab changed or removed the key. This one would go on signing with the old one.
addEventListener("storage", ({ key }) => (key === SEED || key === LOCK || key === null) && location.reload());

createRoot(document.getElementById("root")!).render(
  <Look>
    <LayerProvider toast={{ inset: { bottom: 88 } }}>
      <Crash><App /></Crash>
    </LayerProvider>
  </Look>,
);
