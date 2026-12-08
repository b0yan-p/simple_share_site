import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = ts.transpileModule(readFileSync(new URL('../src/scripts/analytics.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function setup({ url = 'https://shareorb.app/', referrer = '', saved, storageFails = false, production = true } = {}) {
  const events = new Map(); const scripts = []; const writes = []; const storage = new Map();
  const key = 'shareorb.analytics-consent.v1';
  if (saved) storage.set(key, JSON.stringify({ version: 1, decision: saved, timestamp: new Date().toISOString() }));
  const control = decision => ({ focused: false, dataset: { consent: decision }, addEventListener(type, fn) { this[type] = fn; }, focus() { this.focused = true; } });
  const buttons = [control('declined'), control('accepted')]; const preference = control();
  const status = {};
  const banner = { hidden: true, querySelectorAll: () => buttons, querySelector: selector => selector === '[data-consent]' ? buttons[0] : selector === '[data-cookie-close]' ? null : status };
  let reloads = 0;
  const location = Object.assign(new URL(url), { reload() { reloads++; } });
  const document = {
    referrer, querySelector: () => banner, querySelectorAll: () => [preference],
    addEventListener(type, fn) { events.set(`document:${type}`, fn); },
    createElement: () => ({ remove() {} }), getElementById: () => scripts[0],
    head: { append(script) { scripts.push(script); } },
    get cookie() { return '_ga=one; _ga_KP87N1DGES=two; essential=yes'; }, set cookie(value) { writes.push(value); },
  };
  const window = { location, addEventListener(type, fn) { events.set(type, fn); } };
  const localStorage = { getItem(k) { if (storageFails) throw Error(); return storage.get(k) ?? null; }, setItem(k,v) { if (storageFails) throw Error(); storage.set(k,v); } };
  const context = { exports: {}, URL, URLSearchParams, window, location, document, localStorage, Date, Element: class {} };
  vm.runInNewContext(source, context);
  const api = context.exports;
  api.initializeAnalytics('G-KP87N1DGES', production);
  const commands = () => (window.dataLayer || []).map(value => Array.from(value));
  return { api, banner, buttons, preference, scripts, events, writes, storage, status, window, commands, reloads: () => reloads };
}
test('unknown, declined, unavailable storage, development and preview never load Google', () => {
  for (const options of [{}, {saved:'declined'}, {storageFails:true}, {saved:'accepted',production:false}, {saved:'accepted',url:'https://preview.pages.dev/'}]) {
    const env = setup(options); assert.equal(env.scripts.length, 0); assert.equal(env.window.dataLayer, undefined);
  }
  const env = setup({storageFails:true}); env.buttons[1].click(); assert.equal(env.scripts.length,0); assert.match(env.status.textContent,/remains off/);
});
test('accept initializes once with one controlled page view and no pre-consent replay', () => {
  const e = setup(); e.api.track('beta_cta_click','hero');
  const before = e.api.signupConversion();
  e.buttons[1].click(); e.buttons[1].click(); e.api.initializeAnalytics('G-KP87N1DGES',true);
  assert.equal(e.scripts.length,1); assert.equal(e.banner.hidden,true);
  e.scripts[0].onload(); e.scripts[0].onload(); before();
  assert.equal(e.commands().filter(c=>c[1]==='page_view').length,1);
  assert.equal(e.commands().filter(c=>c[1]==='beta_signup_success').length,0);
  const config=e.commands().find(c=>c[0]==='config')[2];
  assert.equal(config.send_page_view,false); assert.equal(config.allow_google_signals,false);
  assert.equal(config.page_location,'https://shareorb.app/'); assert.equal(config.page_referrer,'');
  assert.equal(e.commands().find(c=>c[0]==='consent')[2].ad_storage,'denied');
  e.api.track('beta_cta_click','hero'); e.api.track('beta_cta_click','email@example.com');
  assert.equal(e.commands().filter(c=>c[1]==='beta_cta_click').length,1);
});
test('returning consent, preferences, withdrawal and cookie variants', () => {
  const e=setup({saved:'accepted',url:'https://shareorb.app/privacy/'}); e.scripts[0].onload();
  e.preference.click({preventDefault(){}}); assert.equal(e.banner.hidden,false); assert.equal(e.buttons[0].focused,true);
  e.buttons[0].click(); assert.equal(e.window['ga-disable-G-KP87N1DGES'],true); assert.equal(e.reloads(),1);
  e.api.track('beta_cta_click','hero'); assert.equal(e.commands().length,0);
  assert.ok(e.writes.some(c=>c.includes('domain=.shareorb.app'))); assert.ok(e.writes.some(c=>c.includes('path=/privacy/')));
  assert.ok(e.writes.every(c=>!c.startsWith('essential=')));
  assert.equal(JSON.parse([...e.storage.values()][0]).decision,'declined');
});
test('sensitive routes, queries, fragments and referrers are excluded', () => {
  for (const path of ['/join/token','/verify-email?token=secret','/reset-password','/unknown','/?email=person@example.com','/#secret','/privacy?utm_source=secret']) {
    const e=setup({saved:'accepted',url:`https://shareorb.app${path}`}); assert.equal(e.scripts.length,0,path);
  }
  for (const referrer of ['https://shareorb.app/join/token','https://shareorb.app/?token=secret','https://other.test/path?email=a']) assert.equal(setup({saved:'accepted',referrer}).scripts.length,0);
  const {api}=setup();
  assert.equal(api.sanitizedUrl('https://shareorb.app/privacy?email=secret#token'),'https://shareorb.app/privacy/');
  assert.equal(api.sanitizedUrl('https://shareorb.app/join/token'),'');
  for (const path of ['/','/privacy','/privacy/','/terms','/terms/']) assert.ok(api.allowedPath(path));
});
test('cross-tab withdrawal stops collection and invalidates pending conversions', () => {
  const e=setup({saved:'accepted'}); e.scripts[0].onload(); const confirm=e.api.signupConversion();
  e.storage.clear(); e.events.get('storage')({key:null}); confirm();
  assert.equal(e.reloads(),1); assert.equal(e.commands().length,0);
});
test('confirmed-new conversion callback sends exactly once; unused callbacks send nothing', () => {
  const e=setup({saved:'accepted'}); e.scripts[0].onload();
  const confirm=e.api.signupConversion(); confirm(); confirm(); e.api.signupConversion();
  assert.equal(e.commands().filter(c=>c[1]==='beta_signup_success').length,1);
});
test('validated UTMs reach GA4 config, page views and CTA events without fragments', () => {
  const query = 'utm_source=newsletter&utm_medium=email&utm_campaign=beta-launch-2026&utm_content=hero_banner&utm_term=split+expenses';
  for (const path of ['/', '/privacy', '/privacy/', '/terms', '/terms/']) {
    const e = setup({saved:'accepted',url:`https://shareorb.app${path}?${query}#join-beta`});
    assert.equal(e.scripts.length,1);
    e.scripts[0].onload(); e.api.track('beta_cta_click','hero');
    const expected = new URLSearchParams(query); expected.sort();
    const location = `https://shareorb.app${e.api.allowedPath(path)}?${expected}`;
    for (const command of e.commands().filter(c=>c[0]==='config'||c[0]==='event')) {
      assert.equal(command[2].page_location,location);
      assert.equal(command[2].page_referrer,'');
      assert.ok(!command[2].page_location.includes('#'));
    }
  }
});
test('UTMs never bypass consent, production, route or referrer gates', () => {
  const query='?utm_source=newsletter&utm_medium=email&utm_campaign=launch';
  for (const options of [
    {}, {saved:'declined'}, {storageFails:true}, {saved:'accepted',production:false},
    {saved:'accepted',url:`https://preview.pages.dev/${query}`},
    ...['/join/secret','/verify-email','/reset-password','/unknown'].map(path=>({saved:'accepted',url:`https://shareorb.app${path}${query}`})),
    ...['https://shareorb.app/join/secret','https://shareorb.app/?utm_source=newsletter','https://external.example/'].map(referrer=>({saved:'accepted',referrer})),
  ]) {
    const e=setup({url:`https://shareorb.app/${query}`, ...options});
    assert.equal(e.scripts.length,0); assert.equal(e.window.dataLayer,undefined);
  }
  const e=setup({url:`https://shareorb.app/${query}`});
  e.api.track('beta_cta_click','hero'); e.buttons[1].click(); e.scripts[0].onload();
  assert.equal(e.commands().filter(c=>c[1]==='page_view').length,1);
  assert.equal(e.commands().filter(c=>c[1]==='beta_cta_click').length,0);
});
test('suspicious UTM values are rejected before Google loads', () => {
  const rejected = ['', 'a'.repeat(65), 'person@example.com', 'person%40example.com', 'https://example.com',
    '550e8400-e29b-41d4-a716-446655440000', 'deadbeefdeadbeef', '1234567890', 'user-1234',
    'group-12', 'account-42', 'id-123', 'token-abc', 'reset-secret', 'email-person', 'phone-123',
    'eyJhbGciOiJIUzI1NiJ9.payload.signature', 'a1b2c3d4', 'a'.repeat(21),
    'first\nsecond', 'foo/bar', 'foo@bar', 'foo.bar', 'two  spaces', '-launch', 'launch-', 'café',
    'campaign-12345', 'winter-2026-ad-1'];
  for (const value of rejected) {
    for (const key of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term']) {
      const e=setup({saved:'accepted',url:`https://shareorb.app/?${key}=${encodeURIComponent(value)}`});
      assert.equal(e.scripts.length,0,`${key}=${value}`);
      assert.equal(new URL(e.api.sanitizedUrl(e.window.location.href)).search,'');
    }
  }
});
test('unknown keys, duplicate UTMs and malformed encodings fail closed', () => {
  for (const query of ['utm_source=newsletter&email=person@example.com', 'utm_source=newsletter&gclid=123',
    'utm_source=newsletter&utm_source=google','utm_source=newsletter&%75tm_source=google',
    'UTM_SOURCE=newsletter', 'utm_id=123', 'utm_source=%E0%A4%A', 'utm_source=%2540secret',
    `utm_source=${'%6e'.repeat(180)}`]) {
    assert.equal(setup({saved:'accepted',url:`https://shareorb.app/?${query}`}).scripts.length,0,query);
  }
  const {api}=setup();
  assert.equal(api.sanitizedUrl('https://shareorb.app/?utm_source=newsletter&token=secret#secret'), 'https://shareorb.app/?utm_source=newsletter');
  assert.equal(api.sanitizedUrl('https://shareorb.app/?utm_source=newsletter',false), 'https://shareorb.app/');
  assert.equal(api.sanitizedUrl('https://user:secret@shareorb.app/?utm_source=newsletter'), '');
});
test('strict campaign value boundaries allow short marketing labels and years', () => {
  const {api}=setup();
  for (const value of ['google','email','paid_social','summer-sale-2026','banner2','split expenses','a',
    `${'z'.repeat(20)}-${'z'.repeat(20)}-${'z'.repeat(20)}-a`]) assert.equal(api.validCampaignValue(value),true,value);
});
