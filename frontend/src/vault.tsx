// The 3D logo of the landing page, next to the first screens.
import { useLayoutEffect, useRef } from "react";

const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
// One canvas for the whole visit: a page takes it when it opens.
const canvas = Object.assign(document.createElement("canvas"), { ariaHidden: "true" });
let loading = false;

function load() {
  if (loading) return;
  loading = true;
  // Loaded after the form, which matters more.
  import("./machine.ts").then(({ createMachine }) => {
    const machine = createMachine(canvas, { calm, card: true });
    if (!machine) throw new Error("no WebGL");
    Object.assign(machine.state, { logo: 1, yaw: -0.4, pitch: 0.12, distance: 8.5 });
  }).catch(() => document.documentElement.classList.add("flat"));
}

export function Vault() {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    slot.current!.append(canvas);
    // A phone hides it while signing in and never loads it. A window can grow later.
    const seen = new ResizeObserver(([entry]) => entry!.contentRect.width && load());
    seen.observe(slot.current!);
    return () => seen.disconnect();
  }, []);
  return <div className="vault" ref={slot} />;
}
