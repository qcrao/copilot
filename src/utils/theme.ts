// src/utils/theme.ts
// Follow Roam's light/dark look. Roam has no single dark-mode flag (dark themes
// are usually custom CSS), so read the background Roam actually paints.

const BODY_CLASS = "rr-copilot-theme-dark";

function parseRgb(color: string): [number, number, number, number] | null {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(color);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}

function luminance([r, g, b]: [number, number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function isRoamDark(): boolean {
  const body = document.body;
  if (body.classList.contains("bp3-dark") || body.classList.contains("bp5-dark")) return true;

  const candidates = [".roam-body-main", ".roam-main", ".roam-app", "#app", "body", "html"];
  for (const selector of candidates) {
    const el = document.querySelector(selector);
    if (!el) continue;
    const rgba = parseRgb(getComputedStyle(el).backgroundColor);
    if (rgba && rgba[3] > 0.5) return luminance(rgba) < 0.2;
  }
  return false;
}

/**
 * Keep the sidebar in step with Roam's theme. Sets data-theme on the container,
 * Blueprint's dark class for its components, and a body class so popovers that
 * render outside the sidebar pick up the dark colours too.
 */
export function watchRoamTheme(getContainer: () => HTMLElement | null): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const apply = () => {
    const dark = isRoamDark();
    document.body.classList.toggle(BODY_CLASS, dark);
    const container = getContainer();
    if (container) {
      // No bp3-dark here: Roam styles ".bp3-dark button" with a dark text colour,
      // which would override every button colour in the sidebar. Blueprint
      // controls get their dark look from styles.css instead.
      container.dataset.theme = dark ? "dark" : "light";
    }
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(apply, 150);
  };

  apply();
  // Theme switches add/remove stylesheets or change classes on <html>/<body>.
  const observer = new MutationObserver(schedule);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  observer.observe(document.body, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", schedule);

  return () => {
    observer.disconnect();
    media?.removeEventListener?.("change", schedule);
    if (timer) clearTimeout(timer);
    document.body.classList.remove(BODY_CLASS);
  };
}
