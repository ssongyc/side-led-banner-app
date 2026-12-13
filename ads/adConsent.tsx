import React, { useSyncExternalStore } from 'react';
import { Text } from '../components/AppText';
import { AppState, Platform, Pressable, View, useColorScheme } from 'react-native';
import type { BannerAdProps } from 'react-native-google-mobile-ads';

type State = { allowed: boolean; required: boolean; busy: boolean; privacyOpen: boolean; revision: number; failure: "request" | "configuration" | null };
let state: State = { allowed: false, required: false, busy: false, privacyOpen: false, revision: 0, failure: null };
const listeners = new Set<() => void>();
let startup: Promise<void> | undefined;
let qaConsentReset = false;
let privacy: Promise<void> | undefined;
const privacyGuards = new Set<() => boolean>();
const invalidators = new Set<() => void>();
export function registerConsentLifecycle(canPresent: () => boolean, invalidate: () => void) {
  privacyGuards.add(canPresent); invalidators.add(invalidate);
  return () => { privacyGuards.delete(canPresent); invalidators.delete(invalidate); };
}
const nativeSdk = () => {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') throw new ConsentBlockedError('Ads are unavailable on this platform.');
  // Keep native registration errors inside the consent request's failure boundary.
  // Metro still selects adConsent.web.tsx for web.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('react-native-google-mobile-ads') as typeof import('react-native-google-mobile-ads');
};
export class ConsentBlockedError extends Error {}
const getAdConsent = () => state;
export const isAdConsentAllowed = () => state.allowed && !state.busy;
export const canRetryAdConsent = () => !state.busy && !state.allowed && state.failure === 'request';
// Called only by an existing explicit retry/Settings recovery action.
export function prepareAdConsentRetry() {
  if (!canRetryAdConsent()) return;
  startup = undefined;
}
export const subscribeAdConsent = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useAdConsent = () => useSyncExternalStore(subscribeAdConsent, getAdConsent, getAdConsent);
function publish(patch: Partial<State>) { state = { ...state, ...patch }; listeners.forEach(listener => listener()); }
async function refresh() {
  const info = await nativeSdk().AdsConsent.getConsentInfo();
  const qaDevice = process.env.EXPO_PUBLIC_UMP_EEA_TEST_DEVICE;
  if (qaDevice && qaDevice !== 'disabled') {
    console.info('[UMP QA] Consent status', JSON.stringify({
      status: info.status,
      canRequestAds: info.canRequestAds,
      privacyOptionsRequirementStatus: info.privacyOptionsRequirementStatus,
    }));
  }
  publish({ allowed: info.canRequestAds, required: info.privacyOptionsRequirementStatus === nativeSdk().AdsConsentPrivacyOptionsRequirementStatus.REQUIRED });
}
async function foreground() {
  if (AppState.currentState === 'active') return;
  await new Promise<void>(resolve => {
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') { subscription.remove(); resolve(); }
    });
  });
}
// Shared startup request; only explicit recovery may retry a failed consent request.
export async function ensureAdConsent(): Promise<void> {
  startup ??= (async () => {
    publish({ busy: true, failure: null });
    try {
      await foreground();
      const qaDevice = process.env.EXPO_PUBLIC_UMP_EEA_TEST_DEVICE;
      const sdk = nativeSdk();
      if (qaDevice && qaDevice !== 'disabled') {
        if (!/^[A-Fa-f0-9]{32}$/.test(qaDevice)) throw new ConsentBlockedError('Invalid UMP QA device identifier.');
        // Reset once per process; an approved manual recovery must not reset again.
        if (!qaConsentReset) {
          qaConsentReset = true;
          sdk.AdsConsent.reset();
        }
        await sdk.AdsConsent.requestInfoUpdate({
          debugGeography: sdk.AdsConsentDebugGeography.EEA,
          testDeviceIdentifiers: [qaDevice],
        });
      } else {
        await sdk.AdsConsent.requestInfoUpdate();
      }
      await foreground();
      await nativeSdk().AdsConsent.loadAndShowConsentFormIfRequired();
    } catch (error) {
      publish({ failure: error instanceof ConsentBlockedError ? 'configuration' : 'request' });
      console.warn('[UMP] Consent update/form failed', error);
    } finally {
      try { await refresh(); }
      catch (error) { publish({ allowed: false, failure: state.failure === 'configuration' ? 'configuration' : 'request' }); console.warn('[UMP] Consent status failed', error); }
      publish({ busy: false });
    }
  })();
  await startup;
  if (!isAdConsentAllowed()) throw new ConsentBlockedError('UMP does not permit ad requests.');
}
function showAdPrivacy(): Promise<void> {
  if (privacy) return privacy;
  if (!state.required || state.busy || [...privacyGuards].some(guard => !guard()) || AppState.currentState !== 'active') return Promise.resolve();
  publish({ busy: true, privacyOpen: true, revision: state.revision + 1, failure: null });
  privacy = (async () => {
    // Give subscribed banner views time to hide before presenting the native form.
    try {
      invalidators.forEach(invalidate => invalidate());
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      await foreground(); await nativeSdk().AdsConsent.showPrivacyOptionsForm();
    }
    catch (error) { publish({ failure: 'request' }); console.warn('[UMP] Privacy options failed', error); }
    finally {
      try { await refresh(); }
      catch (error) { publish({ allowed: false, failure: state.failure === 'configuration' ? 'configuration' : 'request' }); console.warn('[UMP] Consent status failed', error); }
      publish({ busy: false, privacyOpen: false });
    }
  })().finally(() => { privacy = undefined; });
  return privacy;
}
export class ConsentBannerAd extends React.Component<BannerAdProps & {
  onConsentRequestFinished: () => void;
}, { consent: State; retired: boolean; settled: boolean }> {
  state = { consent: getAdConsent(), retired: false, settled: false };
  private unsubscribe?: () => void;
  private issued = false;
  private loaded = false;
  private retirementReported = false;
  private syncConsent = () => {
    const consent = getAdConsent();
    const retired = this.state.retired || (this.issued && (!consent.allowed || consent.busy));
    this.setState({ consent, retired, settled: this.state.settled || (retired && this.loaded) });
  };
  private markIssued() {
    if (this.state.consent.allowed && !this.state.consent.busy && !this.state.retired) this.issued = true;
  }
  componentDidMount() {
    this.markIssued();
    this.unsubscribe = subscribeAdConsent(this.syncConsent);
    if (this.state.consent !== getAdConsent()) this.syncConsent();
  }
  componentDidUpdate() {
    this.markIssued();
    if (this.state.retired && this.state.settled && !this.retirementReported) {
      this.retirementReported = true;
      this.props.onConsentRequestFinished();
    }
  }
  componentWillUnmount() { this.unsubscribe?.(); }
  render() {
    const { consent, retired, settled } = this.state;
    const blocked = !consent.allowed || consent.busy;
    if ((!this.issued && blocked) || (retired && settled)) return null;
    const revision = consent.revision;
    const Banner = nativeSdk().BannerAd;
    const { onConsentRequestFinished: _onConsentRequestFinished, ...bannerProps } = this.props;
    return <View collapsable={false} removeClippedSubviews={false}
      pointerEvents={blocked || retired ? 'none' : 'auto'}
      accessibilityElementsHidden={blocked || retired}
      importantForAccessibility={blocked || retired ? 'no-hide-descendants' : 'auto'}
      style={blocked || retired ? { opacity: 0 } : undefined}>
      <Banner {...bannerProps} onAdLoaded={size => {
        if (this.state.retired || !isAdConsentAllowed() || getAdConsent().revision !== revision) {
          this.setState({ retired: true, settled: true });
          return;
        }
        this.loaded = true;
        this.props.onAdLoaded?.(size);
      }} onAdFailedToLoad={error => {
        if (this.state.retired || !isAdConsentAllowed() || getAdConsent().revision !== revision) {
          this.setState({ retired: true, settled: true });
        }
        // A real failure consumes its original attempt and retains its deadline.
        this.props.onAdFailedToLoad?.(error);
      }} />
    </View>;
  }
}
const labels: Record<string, string> = {
  en: 'Ad privacy choices', ko: '광고 개인정보 설정', ja: '広告のプライバシー設定',
  'zh-Hans': '广告隐私设置', 'zh-Hant': '廣告隱私設定', fr: 'Confidentialité des annonces', es: 'Privacidad de los anuncios',
};
const aliases: Record<string, string> = { 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant', sc: 'zh-Hans', tc: 'zh-Hant', zhSC: 'zh-Hans', zhTC: 'zh-Hant', English: 'en', Korean: 'ko', Japanese: 'ja', ChineseSimplified: 'zh-Hans', ChineseTraditional: 'zh-Hant', 'Français': 'fr', 'Español': 'es' };
export function AdPrivacyOptions({ language, color }: { language: string; color?: string }) {
  const consent = useAdConsent();
  const dark = useColorScheme() === 'dark';
  if ((!consent.required && !consent.privacyOpen) || Platform.OS === 'web') return null;
  const label = labels[aliases[language] ?? language];
  if (!label) { console.warn('[UMP] Missing approved privacy label', language); return null; }
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={consent.busy}
    onPress={() => { void showAdPrivacy().catch(error => console.warn('[UMP] Privacy action failed', error)); }} style={{ minHeight: 48, justifyContent: 'center', paddingVertical: 10 }}>
    <Text allowFontScaling={false} style={{ color: color ?? (dark ? '#ffffff' : '#111111'), fontSize: 16 }}>{label}</Text>
  </Pressable>;
}
