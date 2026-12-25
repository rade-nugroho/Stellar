// Signing in to this server. That shows the dashboard and never moves money out of the treasury, which takes the owner key.
import { useRef, useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { HStack } from "@astryxdesign/core/HStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { About, Group, Row, useAct, useTreasury } from "./parts.tsx";
import { api, hasPassword } from "./treasury.ts";
import { signWithWallet } from "./wallet.ts";

const SHORTEST = 12;
type Field = "code" | "name" | "password" | "next" | "again";
type Form = { path: string; button: string; done?: string; fields: [name: Field, label: string, autoComplete: string, hint?: string][] };
const FORMS = {
  up: { path: "sign-up", button: "Create account", fields: [
    ["code", "Setup code", "off", "The server printed it when it started, with a link that fills it in. Look in its terminal or log."],
    ["name", "Name", "username"],
    ["next", "Password", "new-password", `At least ${SHORTEST} characters. A few random words work well.`],
    ["again", "Password again", "new-password"],
  ] },
  in: { path: "sign-in", button: "Sign in", fields: [["name", "Name", "username"], ["password", "Password", "current-password"]] },
  join: { path: "join", button: "Save and sign in", fields: [
    ["next", "Password", "new-password", `At least ${SHORTEST} characters. A few random words work well.`],
    ["again", "Password again", "new-password"],
  ] },
  change: { path: "password", button: "Change password", done: "Password changed. Every other browser is signed out.", fields: [
    ["password", "Current password", "current-password"],
    ["next", "New password", "new-password", `At least ${SHORTEST} characters. A few random words work well.`],
    ["again", "New password again", "new-password"],
  ] },
  set: { path: "password", button: "Continue in the wallet", done: "Password set. Every other browser is signed out.", fields: [
    ["name", "Name", "username"],
    ["next", "Password", "new-password", `At least ${SHORTEST} characters. A few random words work well.`],
    ["again", "Password again", "new-password"],
  ] },
  connect: { path: "wallet/link", button: "Continue in the wallet", done: "Wallet connected. Every other browser is signed out.", fields: [["password", "Your password", "current-password"]] },
  disconnect: { path: "wallet/unlink", button: "Disconnect", done: "Wallet disconnected. Every other browser is signed out.", fields: [["password", "Your password", "current-password"]] },
} satisfies Record<string, Form>;

/** In a team the name is an email address. `token` and `code` come from the link that opened the page. */
function useForm(ask: keyof typeof FORMS, refresh: () => Promise<void>, { onDone, isTeam, token, code: given }: { onDone?: () => void; isTeam?: boolean; token?: string; code?: string } = {}) {
  const { path, button, done, fields: all }: Form = FORMS[ask];
  const fields = all.map((field): Form["fields"][number] => (isTeam && field[0] === "name" ? ["name", "Email", "username"] : field));
  const { busy, act, trouble } = useAct(refresh);
  const form = useRef<HTMLFormElement>(null);
  const [typed, setTyped] = useState<Partial<Record<Field, string>>>({ code: given });
  const [wrong, setWrong] = useState<Partial<Record<Field, string>>>({});
  const [isRefused, setRefused] = useState(false); // shown at the field instead of below
  const show = (problems: typeof wrong) => {
    setWrong(problems);
    setTimeout(() => form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof wrong = {};
    for (const [name, label] of fields) if (!typed[name]?.trim()) problems[name] = `Enter the ${label.toLowerCase()}.`;
    if (typed.next && typed.next.length < SHORTEST) problems.next = `Use at least ${SHORTEST} characters.`;
    else if (typed.next && typed.again !== typed.next) problems.again = "The two passwords are different.";
    show(problems);
    if (Object.keys(problems).length) return;
    const { code, name, password, next } = typed;
    let refused = "";
    const isDone = await act(async () => {
      const transaction = ask === "connect" || ask === "set" ? await signWithWallet() : undefined;
      await api(`account/${path}`, ask === "connect" || ask === "disconnect" ? { password, transaction } : ask === "up" ? { code, name, password: next } : ask === "join" ? { token, password: next } : { name, password, next, transaction }).catch((error) => {
        if (error.status === 403 && ask !== "join" && !/wallet/.test(error.message)) refused = !["up", "in"].includes(ask) ? "This is not your current password." : error.message;
        throw error;
      });
    }, done);
    // The server refuses only what was typed first or last here, so say it there.
    setRefused(Boolean(refused));
    if (refused) show({ [ask === "up" ? "code" : "password"]: refused });
    else if (isDone) onDone?.();
  }
  /** Signs in, or up with the code that was typed, without a password. */
  async function byWallet() {
    const code = typed.code?.trim();
    if (ask === "up" && !code) return show({ code: "Enter the setup code." });
    setRefused(false);
    await act(async () => {
      const transaction = await signWithWallet();
      await api(ask === "up" ? "account/sign-up" : "account/wallet", { code, transaction });
    });
  }
  const inputs = fields.map(([name, label, autoComplete, hint]) => (
    <TextInput
      key={name}
      label={label}
      description={hint}
      type={autoComplete.endsWith("password") ? "password" : "text"}
      htmlName={name === "name" ? "username" : name}
      autoComplete={autoComplete as "off"}
      autoCapitalize="none"
      hasSpellCheck={false}
      value={typed[name] ?? ""}
      onChange={(value) => {
        setTyped({ ...typed, [name]: value });
        setWrong({ ...wrong, [name]: undefined });
      }}
      status={wrong[name] ? { type: "error", message: wrong[name] } : undefined}
      width="100%"
    />
  ));
  return { form, submit, inputs, byWallet, busy, send: <Button label={button} type="submit" variant="primary" isLoading={busy} />, trouble: isRefused ? null : trouble };
}

/** What someone without a session sees. The first person signs up, and after that there is only signing in. */
export function SignedOut({ isNew, isTeam, isExpired, code, refresh }: { isNew: boolean; isTeam: boolean; isExpired: boolean; code?: string; refresh: () => Promise<void> }) {
  const { form, submit, inputs, send, trouble, byWallet, busy } = useForm(isNew ? "up" : "in", refresh, { isTeam, code });
  return (
    <Card padding={6} className="door">
      <form className="form" ref={form} onSubmit={submit} noValidate>
        <VStack gap={2}>
          <Heading level={1} id="title" tabIndex={-1}>{isNew ? "Create your account" : "Sign in"}</Heading>
          <About>
            {isNew ? `${isTeam ? "You become the first admin of this server, and can invite others then" : "This server has one account, and it is yours"}. It shows you the dashboard. Moving money out of the treasury still takes your owner key.`
              : isTeam ? "This opens the dashboard. Moving money out of the treasury still takes the owner key."
              : "This opens the dashboard. Moving money out of the treasury still takes your owner key."}
          </About>
        </VStack>
        {isExpired && !isNew && <Banner status="info" title="Your session has ended" description="Sign in again to go on. Your treasury and your agent are not affected." />}
        {inputs}
        {send}
        {/* The first admin of a team needs an email address, which a wallet does not have. */}
        {!(isNew && isTeam) && (
          <VStack gap={2} hAlign="start" className="or">
            <Button label={isNew ? "Sign up with a Stellar wallet" : "Sign in with a Stellar wallet"} isDisabled={busy} onClick={() => void byWallet()} />
            <Text type="supporting" color="secondary" display="block">
              {isNew ? "Needs the setup code too, but no name and no password. You can set those later in Settings." : "The one you connected in Settings, or signed up with."} It signs a message and moves no money.
            </Text>
          </VStack>
        )}
        {trouble}
        {!isNew && <Text type="supporting" color="secondary" display="block">
          Forgot the password? {isTeam ? "An admin can give you a link for a new one." : <>Whoever runs the server can <Link href="/docs#run/password" type="supporting" hasUnderline>reset it</Link>.</>}
        </Text>}
      </form>
    </Card>
  );
}

/** What a link from an admin opens, for a first password or a new one. */
export function Join({ token, onDone }: { token: string; onDone: () => Promise<void> }) {
  const { form, submit, inputs, send, trouble } = useForm("join", onDone, { token });
  return (
    <Card padding={6} className="door">
      <form className="form" ref={form} onSubmit={submit} noValidate>
        <VStack gap={2}>
          <Heading level={1} id="title" tabIndex={-1}>Choose your password</Heading>
          <About>
            An admin gave you access to this treasury's dashboard. Moving money out of the treasury still takes the owner key.{" "}
            <Link href="/docs#questions/data" hasUnderline>What is kept about you</Link>
          </About>
        </VStack>
        {inputs}
        {send}
        {trouble}
        <Text type="supporting" color="secondary" display="block">Did you choose one already? <Link href="/dashboard" type="supporting" hasUnderline>Sign in</Link>.</Text>
      </form>
    </Card>
  );
}

export function SignOut() {
  const { busy, act, trouble } = useAct(async () => {});
  return (
    <>
      {/* Loading the page anew also forgets an owner key that was unlocked with its password. */}
      <Button label="Sign out" size="sm" isLoading={busy} onClick={() => act(() => api("account/sign-out", {}).then(() => location.reload()))} />
      {trouble}
    </>
  );
}

const DIALOGS = {
  change: ["Change your password", "This is the password you sign in with. Every other browser is signed out, and a connected Stellar wallet is disconnected."],
  set: ["Set a password", "It opens the dashboard next to your wallet. The signer app asks for this name and password when it creates your treasury. Every other browser is signed out."],
  connect: ["Connect a Stellar wallet", "The wallet can open this dashboard from then on, like your password. It can't move the treasury's money. Every other browser is signed out."],
  disconnect: ["Disconnect the wallet", "It no longer opens this dashboard. Every other browser is signed out."],
} as const;
function Change({ ask, name, onClose }: { ask: keyof typeof DIALOGS; name: string; onClose: () => void }) {
  const [title, about] = DIALOGS[ask];
  const { refresh } = useTreasury();
  const { form, submit, inputs, send, trouble } = useForm(ask, refresh, { onDone: onClose });
  return (
    <Dialog isOpen onOpenChange={onClose} width={480}>
      <form ref={form} onSubmit={submit} noValidate>
        <Layout
          height="auto"
          header={<DialogHeader title={title} hasDivider={false} />}
          content={
            <LayoutContent>
              <VStack gap={4}>
                <Text as="p" display="block">{about}</Text>
                {/* Tells a password manager which entry to update. */}
                {ask !== "set" && <input type="text" name="username" autoComplete="username" value={name} readOnly hidden />}
                {inputs}
                {trouble}
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter hasDivider={false}>
              <HStack gap={2} justify="end" wrap="wrap">
                <Button label="Cancel" onClick={onClose} />
                {send}
              </HStack>
            </LayoutFooter>
          }
        />
      </form>
    </Dialog>
  );
}

export function AccountSettings() {
  const { mine, locked, account: { name, team, role, wallet, password } } = useTreasury();
  const [open, setOpen] = useState<keyof typeof DIALOGS>();
  return (
    <Group title="Account" about={<About>Signing in shows this dashboard. It can't move money out of the treasury: that takes your owner key.</About>}>
      <Row
        label={name ? `Signed in as ${name}${team ? `, ${role}` : ""}` : "Signed in with the owner key"}
        note={(mine || locked) && (hasPassword() ? "Signing out locks your owner key, which stays in this browser."
          : "Your owner key stays in this browser when you sign out. On a shared computer, remove it in Profile.")}
        end={<SignOut />}
      />
      {name && <Row
        label="Password"
        note={password ? "The one you sign in with, not the one for your key." : "None yet. The signer app needs one to create your treasury."}
        end={<Button label={password ? "Change password" : "Set a password"} size="sm" onClick={() => setOpen(password ? "change" : "set")} />}
      />}
      {name && (
        <Row
          label="Stellar wallet"
          note={!wallet ? "Sign in with Varial, formerly Freighter, instead of the password."
            : `${wallet.slice(0, 4)}…${wallet.slice(-4)} ${password ? "signs in too" : "is the only way to sign in"}. It opens the dashboard and can't move the treasury's money.`}
          end={password && <Button label={wallet ? "Disconnect" : "Connect"} size="sm" onClick={() => setOpen(wallet ? "disconnect" : "connect")} />}
        />
      )}
      {open && name && <Change ask={open} name={name} onClose={() => setOpen(undefined)} />}
    </Group>
  );
}
