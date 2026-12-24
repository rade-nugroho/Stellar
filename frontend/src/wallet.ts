// Signing in with a Stellar wallet in the browser. Varial, which was called Freighter, signs a transaction that the
// network would never take (SEP-10). That shows the dashboard and moves nothing.
import { api } from "./treasury.ts";

/** What the server checks: its own challenge, signed by the wallet that the person chose. */
export async function signWithWallet(): Promise<string> {
  const { default: wallet } = await import("@stellar/varial-sdk"); // only for those who use one
  if (!(await wallet.isConnected()).isConnected)
    throw new Error("This browser has no Varial wallet, formerly Freighter. Install the extension, then load this page again.");
  const { address, error } = await wallet.requestAccess();
  if (error || !address) throw new Error("The wallet did not share its address. Open it, unlock it and try again.");
  const { transaction, network } = await api<{ transaction: string; network: string }>(`account/wallet?address=${encodeURIComponent(address)}`);
  const signed = await wallet.signTransaction(transaction, { address, networkPassphrase: network });
  if (signed.error || !signed.signedTxXdr) throw new Error("The wallet did not sign. Nothing has changed.");
  return signed.signedTxXdr;
}
