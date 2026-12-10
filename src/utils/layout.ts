// src/utils/layout.ts
// Where Copilot lives on screen: docked as a right sidebar or as a floating
// window. The choice is an extension setting (synced with the graph); the
// floating window's position and size are per device, so they go to
// localStorage.

export type CopilotLayout = "sidebar" | "floating";

export interface FloatingGeometry {
  top: number;
  left: number;
  width: number;
  height: number;
}

const LAYOUT_KEY = "copilot-layout";
const GEOMETRY_KEY = "rr-copilot-floating-geometry";
const EDGE = 16;

export const FLOATING_MIN = { width: 360, height: 420 };

/** Labels in the settings panel. Roam stores the selected label under the
 * setting id, so both the label and the plain value are accepted on read. */
export const LAYOUT_LABELS: Record<CopilotLayout, string> = {
  sidebar: "Sidebar",
  floating: "Floating window",
};

const parseLayout = (value: unknown): CopilotLayout =>
  value === "floating" || value === LAYOUT_LABELS.floating ? "floating" : "sidebar";

let current: CopilotLayout = "sidebar";
let extensionAPIRef: any = null;
const listeners = new Set<(layout: CopilotLayout) => void>();

export function initLayout(extensionAPI: any): CopilotLayout {
  extensionAPIRef = extensionAPI;
  try {
    current = parseLayout(extensionAPI?.settings?.get(LAYOUT_KEY));
  } catch {
    current = "sidebar";
  }
  return current;
}

export const getLayout = (): CopilotLayout => current;

export function setLayout(layout: CopilotLayout): void {
  if (layout === current) return;
  current = layout;
  try {
    extensionAPIRef?.settings?.set(LAYOUT_KEY, LAYOUT_LABELS[layout]);
  } catch {
    // Settings unavailable; the in-memory choice still applies this session.
  }
  listeners.forEach((listener) => listener(layout));
}

export const toggleLayout = () => setLayout(current === "sidebar" ? "floating" : "sidebar");

export function onLayoutChange(listener: (layout: CopilotLayout) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Keep the window fully on screen and at least the minimum size. */
export function clampGeometry(g: FloatingGeometry): FloatingGeometry {
  const maxWidth = Math.max(FLOATING_MIN.width, window.innerWidth - EDGE * 2);
  const maxHeight = Math.max(FLOATING_MIN.height, window.innerHeight - EDGE * 2);
  const width = Math.round(Math.min(Math.max(g.width, FLOATING_MIN.width), maxWidth));
  const height = Math.round(Math.min(Math.max(g.height, FLOATING_MIN.height), maxHeight));
  const left = Math.round(Math.min(Math.max(g.left, EDGE), Math.max(EDGE, window.innerWidth - width - EDGE)));
  const top = Math.round(Math.min(Math.max(g.top, EDGE), Math.max(EDGE, window.innerHeight - height - EDGE)));
  return { top, left, width, height };
}

/** Bottom-right corner, sized like a chat window. */
export function defaultGeometry(): FloatingGeometry {
  const width = 420;
  const height = Math.min(680, window.innerHeight - EDGE * 2 - 40);
  return clampGeometry({
    width,
    height,
    left: window.innerWidth - width - EDGE * 2,
    top: window.innerHeight - height - EDGE * 2,
  });
}

export function loadGeometry(): FloatingGeometry {
  try {
    const saved = JSON.parse(localStorage.getItem(GEOMETRY_KEY) || "null");
    if (saved && ["top", "left", "width", "height"].every((k) => Number.isFinite(saved[k]))) {
      return clampGeometry(saved);
    }
  } catch {
    // Storage blocked or corrupt; fall through to the default.
  }
  return defaultGeometry();
}

export function saveGeometry(g: FloatingGeometry): void {
  try {
    localStorage.setItem(GEOMETRY_KEY, JSON.stringify(g));
  } catch {
    // Not critical: the window just opens at the default spot next time.
  }
}
