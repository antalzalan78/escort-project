/* Anonymous, aggregate booking-request attribution. No form values are sent. */
(function () {
  var sourceKey = 'milan_booking_source';
  var endpoint = 'https://evernyxfvzhpkmbjlpoi.supabase.co/rest/v1/rpc/increment_booking_conversion';
  var publishableKey = 'sb_publishable_eDp6rlAORmqM9BgnnjZRgg_WDiaD2jq';
  var allowed = ['google_search', 'other_search', 'social', 'paid_campaign', 'referral', 'campaign', 'direct_unknown'];

  function sourceFromPage() {
    try {
      var params = new URLSearchParams(location.search);
      var medium = (params.get('utm_medium') || '').toLowerCase();
      var campaignSource = (params.get('utm_source') || '').toLowerCase();
      if (params.has('gclid') || /^(cpc|ppc|paidsearch|paid_social|paid-social)$/.test(medium)) return 'paid_campaign';
      if (medium === 'organic' && campaignSource === 'google') return 'google_search';
      if (medium === 'organic') return 'other_search';
      if (/^(instagram|facebook|x|twitter|reddit|tiktok)$/.test(campaignSource)) return 'social';
      if (campaignSource) return 'campaign';

      if (document.referrer) {
        var host = new URL(document.referrer).hostname.toLowerCase();
        if (host === location.hostname.toLowerCase()) return 'direct_unknown';
        if (/(^|\.)google\.[a-z.]+$/.test(host)) return 'google_search';
        if (/(^|\.)(bing\.com|duckduckgo\.com|search\.yahoo\.com|ecosia\.org)$/.test(host)) return 'other_search';
        if (/(^|\.)(instagram\.com|facebook\.com|reddit\.com|tiktok\.com|x\.com|twitter\.com)$/.test(host)) return 'social';
        return 'referral';
      }
    } catch (error) {}
    return 'direct_unknown';
  }

  var source = sourceFromPage();
  try {
    var remembered = sessionStorage.getItem(sourceKey);
    if (allowed.indexOf(remembered) !== -1) source = remembered;
    else sessionStorage.setItem(sourceKey, source);
  } catch (error) {}

  window.meetMilanBookingMetrics = {
    recordSuccess: function () {
      try {
        fetch(endpoint, {
          method: 'POST',
          headers: {
            apikey: publishableKey,
            Authorization: 'Bearer ' + publishableKey,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ p_source: source }),
          keepalive: true
        }).catch(function () {});
      } catch (error) {}
    }
  };
})();
