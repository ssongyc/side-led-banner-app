import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { AppState } from "react-native";
import { createRewardedAd } from "@/ads/AdClient.web";
import { WEB_REWARDED_SIMULATION, useWebAdState, isWebAdReady, selectWebAdState, getWebAdState } from "@/ads/webAdDiagnostics.web";
export function isRewardedAdShowing() { return WEB_REWARDED_SIMULATION && getWebAdState() === "showing"; }
export function suspendRewardedAds() {
  if (isRewardedAdShowing()) selectWebAdState("loading");
}
export function loadRewardedAd(_options?: { restartFailed?: boolean }) { /* A diagnostic result must be selected explicitly. */ }
function prepareExpiredOnPopupOpen() { /* No native inventory on web. */ }
export function useRewardedAd(onRewardEarned: () => void) {
  const state = useWebAdState();
  const reward = useRef(onRewardEarned);
  useLayoutEffect(() => { reward.current = onRewardEarned; }, [onRewardEarned]);
  const client = useRef<ReturnType<typeof createRewardedAd> | null>(null);
  useEffect(() => {
    if (!WEB_REWARDED_SIMULATION) return;
    let granted = false;
    const ad = createRewardedAd(event => {
      if (event === "LOADED") granted = false;
      if (event === "EARNED" && !granted) {
        granted = true;
        reward.current();
      }
    });
    client.current = ad;
    const subscription = AppState.addEventListener("change", next => {
      if (next !== "active") suspendRewardedAds();
    });
    return () => {
      ad.dispose(); client.current = null; subscription.remove(); suspendRewardedAds();
    };
  }, []);
  const show = useCallback(() => {
    if (AppState.currentState === "active") client.current?.show();
  }, []);
  const canRetry = WEB_REWARDED_SIMULATION && (state === "load-failed" || state === "show-failed");
  const retry = useCallback(() => { if (canRetry) selectWebAdState("loading"); }, [canRetry]);
  return { failure: null, delayed: false, expired: false, loaded: isWebAdReady(), failed: !WEB_REWARDED_SIMULATION || state === "load-failed" || state === "show-failed",
    showFailed: WEB_REWARDED_SIMULATION && state === "show-failed", show, canRetry, retry, isReady: isWebAdReady, prepareExpiredOnPopupOpen };
}
