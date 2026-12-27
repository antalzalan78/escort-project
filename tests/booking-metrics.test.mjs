import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script = readFileSync(new URL('../assets/booking-metrics.js', import.meta.url), 'utf8');

function page({referrer = '', search = '', remembered = null} = {}) {
  const saved = new Map(remembered ? [['milan_booking_source', remembered]] : []);
  const requests = [];
  const window = {};
  runInNewContext(script, {
    window,
    location: {hostname: 'meetmilan.nl', search},
    document: {referrer},
    URL,
    URLSearchParams,
    sessionStorage: {
      getItem: key => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value)
    },
    fetch: (url, options) => { requests.push({url, options}); return Promise.resolve({ok: true}); }
  });
  return {window, saved, requests};
}

test('Google first-touch source persists across internal navigation', () => {
  const landing = page({referrer: 'https://www.google.com/search?q=milan'});
  assert.equal(landing.saved.get('milan_booking_source'), 'google_search');
  const booking = page({referrer: 'https://meetmilan.nl/nl/escort-tilburg/', remembered: landing.saved.get('milan_booking_source')});
  booking.window.meetMilanBookingMetrics.recordSuccess();
  assert.deepEqual(JSON.parse(booking.requests[0].options.body), {p_source: 'google_search'});
});

test('paid traffic is not classified as Google search', () => {
  const visit = page({search: '?utm_source=google&utm_medium=cpc&gclid=test'});
  visit.window.meetMilanBookingMetrics.recordSuccess();
  assert.equal(JSON.parse(visit.requests[0].options.body).p_source, 'paid_campaign');
});

test('request counter sends no form details or individual identifier', () => {
  const visit = page();
  visit.window.meetMilanBookingMetrics.recordSuccess();
  const request = visit.requests[0];
  assert.equal(new URL(request.url).pathname, '/rest/v1/rpc/increment_booking_conversion');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.keepalive, true);
  assert.deepEqual(Object.keys(JSON.parse(request.options.body)), ['p_source']);
  assert.equal(JSON.parse(request.options.body).p_source, 'direct_unknown');
});

test('both booking forms record only after their success handler', () => {
  for (const path of ['../index.html', '../nl/index.html']) {
    const html = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.match(html, /function finishBookingSuccess\(\)[\s\S]*?meetMilanBookingMetrics\.recordSuccess\(\)/);
    assert.equal((html.match(/meetMilanBookingMetrics\.recordSuccess\(\)/g) || []).length, 1);
  }
});

test('service pages show one floating mobile booking link', () => {
  for (const path of [
    '../nl/escort-tilburg/index.html',
    '../nl/mannelijke-escort-tarieven/index.html',
    '../nl/escort-voor-vrouwen-en-koppels/index.html',
    '../nl/biseksuele-mannelijke-escort/index.html'
  ]) {
    const html = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.equal((html.match(/class="mobile-book"/g) || []).length, 1);
    assert.doesNotMatch(html, /class="book-fab"/);
  }
});
