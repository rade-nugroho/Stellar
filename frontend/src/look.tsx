// The colours, light or dark, for the dashboard and the documentation.
import "./theme/tyche.css";
import "./theme/layers.css";
import "./theme/money.css";
import type { ReactNode } from "react";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Theme } from "@astryxdesign/core/theme";
import { Moon, Sun } from "lucide-react";
import { change, useSettings } from "./settings.ts";
import { tycheTheme } from "./theme/tyche.js";

export const Look = ({ children }: { children: ReactNode }) => <Theme theme={tycheTheme} mode={useSettings().mode}>{children}</Theme>;

export function ModeButton() {
  const next = useSettings().mode === "dark" ? "light" : "dark";
  return <IconButton label={`Use ${next} mode`} tooltip={`Use ${next} mode`} icon={<Icon icon={next === "dark" ? Moon : Sun} />} variant="ghost" onClick={() => change({ mode: next })} />;
}
