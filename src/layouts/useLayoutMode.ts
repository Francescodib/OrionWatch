import { useSyncExternalStore } from "react";

export type LayoutMode = "mobile" | "tablet" | "desktop";

// Keep in sync with Tailwind's `sm` and `xl` breakpoints.
const smQuery = window.matchMedia("(min-width: 40rem)");
const xlQuery = window.matchMedia("(min-width: 80rem)");

function subscribe(notify: () => void) {
  smQuery.addEventListener("change", notify);
  xlQuery.addEventListener("change", notify);
  return () => {
    smQuery.removeEventListener("change", notify);
    xlQuery.removeEventListener("change", notify);
  };
}

function getMode(): LayoutMode {
  if (xlQuery.matches) return "desktop";
  return smQuery.matches ? "tablet" : "mobile";
}

export function useLayoutMode(): LayoutMode {
  return useSyncExternalStore(subscribe, getMode);
}
