// The dashboard's theme. After an edit, rebuild tyche.css and tyche.js:
//   npx @astryxdesign/cli@0.7.21 theme build frontend/src/theme/tyche.ts
// The server's security policy blocks styles added at runtime, so the page needs the built files.
// For the same reason layers.css holds the rules that Astryx would add for tooltips; dashboard.html
// tells it they are there. After an Astryx update, write it again from the frontend folder:
//   node -e "import('../node_modules/@astryxdesign/core/dist/Layer/layerSlideRules.js').then((m) => fs.writeFileSync('src/theme/layers.css', m.slideRulesCss()))"
import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral";

export const colorModes = ["light", "dark"];

export const tycheTheme = defineTheme({
  name: "tyche",
  extends: neutralTheme,
  typography: {
    scale: { base: 16, ratio: 1.2 },
    body: { family: "Plus Jakarta Sans Variable", fallbacks: "system-ui, sans-serif" },
    heading: { family: "Plus Jakarta Sans Variable", fallbacks: "system-ui, sans-serif", weights: { 1: "bold", 2: "bold", 3: "bold" } },
  },
  tokens: {
    // Astryx paints the menu in "body" and the page in "surface".
    "--color-background-body": ["#ffffff", "#1d1a1b"],
    "--color-background-surface": ["#ffffff", "#141213"],
    "--color-background-card": ["#ffffff", "#1d1a1b"],
    "--color-background-popover": ["#ffffff", "#262223"],
    "--color-background-muted": ["#1715140d", "#ffffff0a"],
    "--color-background-inverted": ["#171514", "#f6f1ee"],
    "--color-text-primary": ["#171514", "#f6f1ee"],
    "--color-text-secondary": ["#66605d", "#b9aeaa"],
    "--color-text-disabled": ["#a39d99", "#7d7471"],
    "--color-icon-primary": ["#171514", "#f6f1ee"],
    "--color-icon-secondary": ["#66605d", "#b9aeaa"],
    "--color-border": ["#17151419", "#ffffff1f"],
    "--color-border-emphasized": ["#17151433", "#ffffff3d"],
    "--color-border-control": ["#8a8480", "#8f8581"],
    "--color-track": ["#17151418", "#ffffff24"],
    // Buttons are ink. The colours of money are in money.css, so red never means anything else.
    "--color-accent": ["#171514", "#f6f1ee"],
    "--color-accent-muted": ["#17151414", "#f6f1ee24"],
    "--color-on-accent": ["#ffffff", "#141213"],
    "--color-text-accent": ["#171514", "#f6f1ee"],
    "--color-icon-accent": ["#171514", "#f6f1ee"],
    "--color-warning": ["#d99a1c", "#ffc14d"],
    "--color-on-warning": ["#1f1400", "#160503"],
    "--color-text-warning": ["#8a5700", "#ffc14d"],
    "--color-warning-muted": ["#fff3d9", "#ffc14d26"],
    "--color-on-warning-muted": ["#6f4600", "#ffd88f"],
    "--color-success": ["#1b7544", "#7fd6a3"],
    "--color-on-success": ["#ffffff", "#07180e"],
    "--color-text-success": ["#1b7544", "#7fd6a3"],
    // Pink, so an error never looks like money in the treasury.
    "--color-error": ["#c01f5a", "#ff9db4"],
    "--color-on-error": ["#ffffff", "#2a0610"],
    "--color-text-error": ["#b01850", "#ff9db4"],
    "--color-error-muted": ["#fde8ef", "#ff9db426"],
    "--color-on-error-muted": ["#8f1040", "#ffc2d0"],
    // Frozen, like the vault when it goes cold.
    "--color-info": ["#2f7299", "#a8cbe3"],
    "--color-on-info": ["#ffffff", "#08151e"],
    "--color-text-info": ["#28658a", "#a8cbe3"],
    "--color-info-muted": ["#e6f1f8", "#a8cbe326"],
    "--color-on-info-muted": ["#1d506f", "#cfe3f1"],
    "--size-element-sm": "36px",
    "--size-element-md": "44px",
    "--size-element-lg": "48px",
    "--radius-inner": "8px",
    "--radius-element": "10px",
    "--radius-container": "16px",
  },
  components: {
    button: { base: { borderRadius: "9999px", paddingInline: "20px", fontWeight: "600" } },
    dialog: { base: { backgroundColor: "light-dark(#ffffff, #1d1a1b)" } },
    // A short page ends before the window does. What is left has the colour of the page.
    "app-shell": { base: { backgroundColor: "light-dark(#ffffff, #141213)" } },
    "app-shell-header": { base: { backgroundColor: "light-dark(#ffffff, #1d1a1b)" } },
    "app-shell-sidenav": { base: { backgroundColor: "light-dark(#ffffff, #1d1a1b)" } },
  },
});
