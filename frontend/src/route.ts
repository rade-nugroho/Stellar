// The address names the page: #funds/withdraw is the withdraw tab of Move funds.
export const NAMES = ["home", "transactions", "funds", "agent", "settings", "profile"] as const;
export type Name = (typeof NAMES)[number];

/** Pages that have moved. A bookmark, or a link in an old message, still opens the right one. */
const MOVED: Record<string, string> = {
  overview: "home", flow: "transactions", rules: "agent/limits", access: "agent/access", purse: "agent/purse", key: "profile",
};
/** The page and tab of an address, or undefined for a link inside the page, such as the skip link. */
export function routeOf(hash: string): [name: Name, tab: string] | undefined {
  const asked = hash.replace(/^#/, "");
  const [name, tab = ""] = (Object.hasOwn(MOVED, asked) ? MOVED[asked] : asked || "home").split("/");
  return (NAMES as readonly string[]).includes(name) ? [name as Name, tab] : undefined;
}
