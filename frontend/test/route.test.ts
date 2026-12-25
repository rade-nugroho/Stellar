import assert from "node:assert/strict";
import test from "node:test";
import { routeOf } from "../src/route.ts";

test("an address opens its page and tab", () => {
  assert.deepEqual(routeOf(""), ["home", ""]);
  assert.deepEqual(routeOf("#funds/withdraw"), ["funds", "withdraw"]);
});
test("addresses from before the pages moved still work", () => {
  const now = ["overview", "flow", "rules", "access", "purse", "key"].map((old) => routeOf(`#${old}`)!.join("/"));
  assert.deepEqual(now, ["home/", "transactions/", "agent/limits", "agent/access", "agent/purse", "profile/"]);
});
test("a link inside the page changes nothing", () => {
  assert.equal(routeOf("#astryx-app-shell-main"), undefined);
  assert.equal(routeOf("#constructor"), undefined);
});
