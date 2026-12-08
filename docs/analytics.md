# Website analytics

Set `PUBLIC_GA_MEASUREMENT_ID=G-KP87N1DGES` in the production build environment
(or copy `.env.example` to a local `.env` for a production build). Rebuild after
changing it. This ID is public, not a secret. No ID means no analytics.

The direct gtag.js integration requires a production build, HTTPS on exactly
`shareorb.app`, explicit stored acceptance, and an allowed route: `/`, `/privacy/`
or `/terms/`, with or without the final slash. Development, localhost, Cloudflare
preview hostnames, and every other route are excluded. Preview builds must never
be served on the canonical production hostname: that would make them production
from the browser's perspective.

The consent record at `shareorb.analytics-consent.v1` has `version: 1`, `decision`
(`accepted` or `declined`) and an ISO `timestamp`. Missing, malformed or unreadable
records mean unknown. Unknown and declined never load Google resources, create a
data layer, or issue consent-mode pings. Decisions synchronize across tabs.
Withdrawal sets Google's disable flag, drops queued commands, clears accessible
`_ga`/`_ga_*` cookies for host/domain and current path variants, and reloads if the
runtime was started. Dismissing the banner without choosing leaves consent unknown
and analytics off. Cookie preferences reopens the nonmodal banner from the footer.

## Data boundary

Only fixed event names, fixed page titles, sanitized public page locations and
referrers, and enumerated CTA locations are passed to gtag. Only `utm_source`,
`utm_medium`, `utm_campaign`, `utm_content` and `utm_term` may appear in the sanitized
`page_location`, in both configuration and events, so GA4 can derive campaign
attribution. Fragments and all other query parameters are never forwarded.

UTM values must be 1 to 64 characters, start with a lowercase ASCII letter, and
contain lowercase letters, digits, or single spaces, underscores or hyphens between
segments. Each segment is up to 20 letters with an optional suffix of up to four
digits, or up to four digits alone. At most four digits are allowed across a value.
Email/URL syntax, encoded payloads, sensitive labels, identifier markers, long hex
strings, mixed-case/base64 tokens, and interleaved letter/digit tokens are rejected.
The entire raw query is limited to 512 characters. Duplicate parameters, empty
values, unknown keys (including advertising click IDs), or invalid values suppress
analytics for the page load, even if other UTM values are valid. This prevents the
Google runtime from inspecting rejected raw query data. No browser URL is rewritten.

Example: `/?utm_source=newsletter&utm_medium=email&utm_campaign=beta-launch-2026`
is accepted. All UTM labels must be public,
non-personal campaign names; syntax checks cannot distinguish every short identifier
or personal name from a legitimate campaign label. Do not put user-entered search
terms in `utm_term`.

Referrer protection is unchanged: only clean allowed canonical pages or an empty
referrer permit collection; query-bearing, external or sensitive referrers suppress
it. Referrer queries are always stripped, never used for campaign attribution.
Known in-page navigation anchors are accepted on the current page only and stripped
from reporting; unknown fragments suppress analytics. These conservative protections
intentionally undercount some traffic, including external referrals.

No email, form input, account/group identifier, token, arbitrary CTA label, link URL,
or dynamic document title is accepted as an event parameter. The script request
uses `no-referrer`. No app deep-link code is changed. No store links are added.

| Event | Parameters and behavior |
| --- | --- |
| `page_view` | Fixed `page_title`, sanitized `page_location`, `page_referrer`, `send_to`; once per eligible document after consent and script load |
| `beta_cta_click` | Same context plus `cta_location`: `hero`, `navbar`, `mobile_navbar`, `beta_form` |
| `beta_signup_success` | Same context plus `cta_location: beta_form`; hook only, currently disabled for the live API |
| `google_play_click`, `app_store_click` | Typed utility prepared; same controlled context and CTA location, no links currently wired |

Clicks are not delayed. Interactions before consent or before the runtime is ready
are dropped. Signup callbacks capture permission at submission time and are
single-use. The API's generic receipt is internally `received`, preserving existing
success UI without implying a new registration. It also covers duplicate and
honeypot requests. Per the user's decision, the backend contract is unchanged.
Only a future trustworthy confirmed-new result may return `success` and call the
conversion hook. Do not mark the generic receipt or a form submission as a conversion.

## Required GA4 console review before launch

1. In the web data stream for `G-KP87N1DGES`, turn **Enhanced Measurement off**,
   including history changes, form interactions, outbound clicks and downloads.
   `send_page_view: false` alone is not a replacement for this console setting.
2. Disable Google Signals, ads personalization and user-provided data collection.
   Review connected tags, destination tags, Google Ads links, and automatic event
   creation rules; none should introduce advertising or additional collection.
3. Confirm data retention, cookie expiry, property data-sharing settings, and
   applicable Google processing/transfer terms. Record actual settings before
   adding any specific retention duration or transfer guarantee to the policy.
4. Define `cta_location` as an event-scoped custom dimension if reporting needs it.
   Do not mark `beta_signup_success` as a live conversion until the backend can
   distinguish new registrations. Verify requests with browser Network tools and
   GA4 DebugView/Realtime after configuration, using non-sensitive test data.

The code denies advertising storage and personalization, disables Google Signals,
and suppresses automatic page views. Enhanced Measurement and other remotely
configured collection cannot be verified or changed from this repository.
Google can still generate standard session/engagement events from its runtime;
those inherit the controlled page context. Keep automatic form/user-data features off.

References: [Google privacy settings](https://developers.google.com/tag-platform/security/guides/privacy),
[manual page views](https://developers.google.com/analytics/devguides/collection/ga4/views?client_type=gtag),
[Enhanced Measurement](https://support.google.com/analytics/answer/9216061).

## Validation

Run `node --test tests/*.test.mjs`, `npx astro check`, and `npm run build`.
The API adapter tests need a local listening socket. Consent unit tests use a
browser mock and do not contact Google. Browser checks should intercept Google
resources while checking consent, storage, page-view count, CTA dispatch, withdrawal,
excluded routes, mobile sizing, keyboard focus and preference reopening. A stubbed
Google runtime proves application dispatch, not the remote property's configuration.
