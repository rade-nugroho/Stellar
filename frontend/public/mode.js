// Runs before the page is drawn, so a dark page never flashes white. settings.ts saves the choice.
try {
  if (JSON.parse(localStorage.getItem("settings")).mode === "dark") document.documentElement.dataset.theme = "dark";
} catch {} // Nothing saved yet: light.
