import { useSyncExternalStore } from "react";
export const WEB_AD_DIAGNOSTICS = __DEV__ && process.env.EXPO_PUBLIC_WEB_AD_DIAGNOSTICS === "1";
export const CODEX_SIDE_REWARD_PREVIEW = __DEV__ &&
  process.env.EXPO_PUBLIC_CODEX_SIDE_PREVIEW === '1' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);
export const WEB_REWARDED_SIMULATION = WEB_AD_DIAGNOSTICS || CODEX_SIDE_REWARD_PREVIEW;

type State = "loading" | "ready" | "showing" | "load-failed" | "show-failed";
let state: State = CODEX_SIDE_REWARD_PREVIEW ? "ready" : "loading";
let outcome: "success" | "failure" = "success";
const listeners = new Set<() => void>();
export const subscribeWebAdState = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const notify = () => listeners.forEach(fn => fn());
export const useWebAdState = () => useSyncExternalStore(subscribeWebAdState, () => state, () => state);
export function selectWebAdState(next: State, result: "success" | "failure" = "success") {
  if (!WEB_REWARDED_SIMULATION) throw new Error("Web ad diagnostics are disabled");
  outcome = result; state = next; notify();
}
export const isWebAdReady = () => WEB_REWARDED_SIMULATION && state === "ready";
export const getWebAdState = () => state;
export const getWebAdOutcome = () => outcome;