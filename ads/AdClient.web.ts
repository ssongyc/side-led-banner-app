import { recordAdEvent } from "./adTrace";
import { CODEX_SIDE_REWARD_PREVIEW, WEB_REWARDED_SIMULATION, getWebAdState, getWebAdOutcome, selectWebAdState, subscribeWebAdState } from "./webAdDiagnostics.web";

type DiagnosticAdEvent = "LOADED" | "OPENED" | "EARNED" | "CLOSED" | "ERROR";
// Explicit web diagnostics only. No native SDK or analytics payload changes.
export function createRewardedAd(listener: (event: DiagnosticAdEvent) => void) {
  if (!WEB_REWARDED_SIMULATION) throw new Error("Web ad diagnostics are disabled");
  let disposed = false;
  let loaded = false;
  let generation = 0;
  let previousState: string | null = null;
  const emit = (event: DiagnosticAdEvent) => {
    if (disposed) return;
    recordAdEvent("rewarded", event, { diagnostic: true });
    listener(event);
  };
  const sync = () => {
    const state = getWebAdState();
    if (state === "ready") {
      if (!loaded) { loaded = true; emit("LOADED"); }
    } else {
      loaded = false;
      if (state !== "showing") generation += 1;
      if (state === "load-failed" && previousState !== state) emit("ERROR");
    }
    previousState = state;
  };
  const unsubscribe = subscribeWebAdState(sync);
  sync();
  return {
    show() {
      if (disposed || !loaded || getWebAdState() !== "ready" ||
          (CODEX_SIDE_REWARD_PREVIEW && globalThis.document?.visibilityState !== "visible")) return;
      loaded = false;
      const token = ++generation;
      if (getWebAdOutcome() === "failure") {
        selectWebAdState("show-failed");
        emit("ERROR");
        return;
      }
      selectWebAdState("showing");
      const current = () => !disposed && token === generation && getWebAdState() === "showing";
      queueMicrotask(() => {
        if (!current()) return;
        emit("OPENED");
        queueMicrotask(() => {
          if (!current()) return;
          emit("EARNED");
          queueMicrotask(() => {
            if (!current()) return;
            emit("CLOSED");
            if (current()) selectWebAdState(CODEX_SIDE_REWARD_PREVIEW ? "ready" : "loading");
          });
        });
      });
    },
    dispose() { disposed = true; generation += 1; unsubscribe(); },
  };
}