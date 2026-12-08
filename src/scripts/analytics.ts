/** No free-form event parameters or user data cross this boundary. */
export type Consent = 'unknown' | 'accepted' | 'declined';
export type CtaLocation = 'hero' | 'navbar' | 'mobile_navbar' | 'beta_form';
export type AnalyticsEvent = 'beta_cta_click' | 'beta_signup_success' | 'google_play_click' | 'app_store_click';
export const CONSENT_KEY = 'shareorb.analytics-consent.v1';
const titles: Record<string, string> = { '/': 'ShareOrb', '/privacy/': 'Privacy Policy', '/terms/': 'Terms & Conditions' };
export function allowedPath(path: string): string | null {
  const normalized = path === '/' ? '/' : `${path.replace(/\/$/, '')}/`;
  return Object.hasOwn(titles, normalized) ? normalized : null;
}
const campaignKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
/** Deliberately narrow campaign labels, never free-form search terms or user data. */
export function validCampaignValue(value: string): boolean {
  if (value.length < 1 || value.length > 64 || !/^[a-z][a-z0-9]*(?:[ _-][a-z0-9]+)*$/.test(value)) return false;
  if (/(?:token|secret|password|passwd|auth|bearer|session|account|user|group|invite|invitation|verification|reset|identifier|uuid|jwt|customer|member|recipient|phone)/.test(value)) return false;
  if (value !== 'email' && value.includes('email')) return false;
  if (/(?:^|[ _-])(?:id|uid|gid|oid|at|dot)(?:$|[ _-])/.test(value)) return false;
  // Reject hashes, long opaque strings, numeric IDs and interleaved token characters.
  if (/[a-f0-9]{12,}/.test(value) || (value.match(/[0-9]/g)?.length ?? 0) > 4) return false;
  return value.split(/[ _-]/).every(part => /^(?:[a-z]{1,20}(?:[0-9]{1,4})?|[0-9]{1,4})$/.test(part));
}
function campaignQuery(url: URL): { query: string; safe: boolean } {
  const output = new URLSearchParams();
  let safe = url.search.length <= 512;
  for (const [key, value] of url.searchParams) {
    if (!campaignKeys.some(allowed => allowed === key) || url.searchParams.getAll(key).length !== 1 || !validCampaignValue(value)) {
      safe = false;
      continue;
    }
    output.set(key, value);
  }
  output.sort();
  return { query: output.toString(), safe };
}
export function sanitizedUrl(raw: string, includeCampaign = true): string {
  try {
    const url = new URL(raw);
    const path = allowedPath(url.pathname);
    if (url.origin !== 'https://shareorb.app' || !path || url.username || url.password) return '';
    const query = includeCampaign ? campaignQuery(url).query : '';
    return `${url.origin}${path}${query ? `?${query}` : ''}`;
  } catch { return ''; }
}
// Unknown or invalid raw query data must not be exposed to Google's runtime.
export function safeRuntimeUrl(raw: string, referrer = false): boolean {
  if (!raw) return referrer;
  try {
    const url = new URL(raw);
    return Boolean(sanitizedUrl(raw)) && (referrer ? !url.search : campaignQuery(url).safe) && !url.username && !url.password &&
      (!url.hash || (!referrer && ['#join-beta', '#features', '#how-it-works', '#main-content', '#account-deletion'].includes(url.hash)));
  } catch { return false; }
}
export function readConsent(): Consent {
  try {
    const record = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null');
    return record?.version === 1 && ['accepted', 'declined'].includes(record.decision) &&
      typeof record.timestamp === 'string' && Number.isFinite(Date.parse(record.timestamp)) ? record.decision : 'unknown';
  } catch { return 'unknown'; }
}
let measurementId = '';
let production = false;
let initialized = false;
let ready = false;
let started = false;
let blocked = false;
let pageViewed = false;
let consentEpoch = 0;
type AnalyticsWindow = Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void; [key: `ga-disable-${string}`]: boolean };
const gaWindow = () => window as unknown as AnalyticsWindow;
function eligible(): boolean {
  return production && /^G-[A-Z0-9]+$/.test(measurementId) && window.location.hostname === 'shareorb.app' &&
    safeRuntimeUrl(window.location.href) && safeRuntimeUrl(document.referrer, true);
}
function enabled(): boolean { return !blocked && eligible() && readConsent() === 'accepted'; }
function context() {
  return { page_location: sanitizedUrl(location.href), page_referrer: sanitizedUrl(document.referrer, false),
    page_title: titles[allowedPath(location.pathname) || ''] || 'ShareOrb' };
}
function command(..._args: unknown[]): void {
  // gtag expects Arguments entries, not arrays.
  gaWindow().dataLayer?.push(arguments);
}
export function clearAnalyticsCookies(): void {
  const paths = new Set(['/']);
  let path = '';
  for (const part of location.pathname.split('/').filter(Boolean)) { path += `/${part}`; paths.add(path); paths.add(`${path}/`); }
  for (const item of document.cookie.split(';')) {
    const name = item.trim().split('=')[0];
    if (!/^_ga(?:_|$)/.test(name)) continue;
    for (const cookiePath of paths) for (const domain of ['', location.hostname, `.${location.hostname}`]) {
      document.cookie = `${name}=; Max-Age=0; path=${cookiePath}${domain ? `; domain=${domain}` : ''}; SameSite=Lax; Secure`;
    }
  }
}
function stop(): void {
  blocked = true;
  ready = false;
  consentEpoch++;
  gaWindow()[`ga-disable-${measurementId}`] = true;
  if (gaWindow().dataLayer) gaWindow().dataLayer!.length = 0;
  document.getElementById('shareorb-ga')?.remove();
  clearAnalyticsCookies();
  if (started) location.reload();
}
function start(): void {
  if (started || !enabled()) return;
  started = true;
  gaWindow()[`ga-disable-${measurementId}`] = false;
  gaWindow().dataLayer = [];
  gaWindow().gtag = command;
  command('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  command('set', { allow_google_signals: false, allow_ad_personalization_signals: false, ads_data_redaction: true, send_page_view: false });
  command('js', new Date());
  command('config', measurementId, { ...context(), send_page_view: false, allow_google_signals: false,
    allow_ad_personalization_signals: false, cookie_domain: 'shareorb.app', cookie_path: '/', cookie_flags: 'SameSite=Lax;Secure' });
  const script = document.createElement('script');
  script.id = 'shareorb-ga'; script.async = true; script.referrerPolicy = 'no-referrer';
  script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
  script.onload = () => {
    if (!enabled()) { stop(); return; }
    ready = true;
    if (!pageViewed) { pageViewed = true; command('event', 'page_view', { ...context(), send_to: measurementId }); }
  };
  script.onerror = () => { ready = false; };
  document.head.append(script);
}
export function track(event: AnalyticsEvent, location: CtaLocation): void {
  try {
    if (!ready || !enabled() || !['beta_cta_click', 'beta_signup_success', 'google_play_click', 'app_store_click'].includes(event) ||
      !['hero', 'navbar', 'mobile_navbar', 'beta_form'].includes(location)) return;
    command('event', event, { ...context(), send_to: measurementId, cta_location: location });
  } catch { /* Analytics must never interrupt the website. */ }
}
/** Capture at submission time so a later consent choice cannot replay a prior action. */
export function signupConversion(): () => void {
  const permitted = ready && enabled();
  const epoch = consentEpoch;
  let sent = false;
  return () => { if (!sent && permitted && epoch === consentEpoch) { sent = true; track('beta_signup_success', 'beta_form'); } };
}
export function initializeAnalytics(id: string, isProduction: boolean): void {
  if (initialized) return;
  initialized = true; measurementId = id; production = isProduction;
  const banner = document.querySelector<HTMLElement>('[data-cookie-consent]');
  if (!banner || !allowedPath(location.pathname)) return;
  let opener: HTMLElement | null = null;
  const show = () => { banner.hidden = false; };
  const close = () => { banner.hidden = true; opener?.focus(); };
  banner.querySelector<HTMLButtonElement>('[data-cookie-close]')?.addEventListener('click', close);
  if (readConsent() === 'unknown') { clearAnalyticsCookies(); show(); }
  else if (readConsent() === 'declined') clearAnalyticsCookies();
  document.querySelectorAll<HTMLElement>('[data-cookie-preferences]').forEach(link => {
    link.hidden = false;
    link.addEventListener('click', event => { event.preventDefault(); opener = link; show(); banner.querySelector<HTMLButtonElement>('[data-consent]')?.focus(); });
  });
  banner.querySelectorAll<HTMLButtonElement>('[data-consent]').forEach(button => button.addEventListener('click', () => {
    const decision = button.dataset.consent;
    if (decision !== 'accepted' && decision !== 'declined') return;
    if (decision === 'declined') { blocked = true; gaWindow()[`ga-disable-${measurementId}`] = true; }
    try { localStorage.setItem(CONSENT_KEY, JSON.stringify({ version: 1, decision, timestamp: new Date().toISOString() })); }
    catch { stop(); banner.querySelector<HTMLElement>('[data-cookie-status]')!.textContent = 'Your preference could not be saved. Analytics remains off.'; return; }
    close();
    if (decision === 'declined') stop(); else { blocked = false; start(); }
  }));
  window.addEventListener('storage', event => {
    if (event.key !== CONSENT_KEY && event.key !== null) return;
    if (readConsent() !== 'accepted') { stop(); if (readConsent() === 'unknown') show(); else close(); }
    else { blocked = false; close(); start(); }
  });
  window.addEventListener('pageshow', () => { if (started && !enabled()) stop(); });
  window.addEventListener('hashchange', () => { if (started && !enabled()) stop(); });
  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-beta-cta]') : null;
    if (target) track('beta_cta_click', target.dataset.betaCta as CtaLocation);
  });
  try { start(); } catch { stop(); }
}
