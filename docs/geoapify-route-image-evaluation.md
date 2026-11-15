# Geoapify route-image evaluation

Evaluated 2026-11-13. After evaluation, the owner authorized preparing a disabled
integration and a usable no-map version for the initial period and provider
failures. Provider activation, a paid subscription, live customer-location
requests and publication remain unapproved.

## Findings

- Static-map documentation expressly permits caching, storing and redistributing
  generated maps. Routing documentation expressly permits storing and
  redistributing route results. This is a viable licensing direction for a
  frozen PNG; preserve the relevant agreement and required attribution.
- Static maps require OpenStreetMap attribution. Most styles also require
  OpenMapTiles attribution; `osm-carto` is the documented exception. The Free
  plan additionally requires Geoapify attribution.
- The published Free plan offers 3,000 credits/day, up to 5 requests/second
  and no credit card requirement. Its pricing FAQ allows commercial production
  use within plan limits and with attribution.
- The first published paid tier is USD 59/month for 10,000 credits/day;
  taxes and currency effects are separate. No paid plan is approved.
- Geocoding normally consumes one credit per request. Routing consumes one per
  waypoint pair, with additional credits for routes over 500 km. Static maps
  consume a base credit plus tiles/4 and marker-icon credits. Consequently,
  3,000 credits are **not** 3,000 complete quotation images; dimensions, route
  length, markers, retries and any independent geocoding affect consumption.
- Pricing describes soft limits, not a hard spend stop. General terms reserve
  suspension or overage charges and are less specific about Free production
  limits than the pricing FAQ. Do not promise zero billing risk solely from the
  marketing page. Confirm the applicable account terms before live activation.
- The privacy policy says API request bodies, headers, IP addresses and
  timestamps are retained; successful-request data is generally retained no
  longer than 24 hours. This is not a universal 24-hour deletion guarantee.
  Hosting is described as EU-based.
- A provider call would disclose coordinates and possibly source/destination
  addresses when independent geocoding is needed. Never send customer names,
  phone numbers, emails, quote IDs or internal notes. Use server-side requests,
  so the customer's browser does not expose its IP to the map provider.
- Integration discovery did not return a Geoapify-specific connector. No
  credential was requested and no provider API request was made.

## Approved preparation, activation still pending

The disabled-by-default, server-side integration is tested with synthetic
responses. Obtain geometry independently from Geoapify rather than retaining
Google's geometry or repurposing restricted Google-derived coordinates. Preserve
current price, traffic and commercial authority; the independently generated
illustration may differ from Google's route and must be reviewed honestly.

Generate once before freezing each new revision, outside the long database
transaction. Freeze image bytes, source metadata and hash, including attribution.
Reuse those exact bytes in preview, administrator test, customer email and the
authorized existing customer detail. Do not make requests on email opening.
Keep credentials and provider request URLs out of outgoing messages.

Require time/size limits, bounded concurrency, a shared daily consumption cap,
explicit retries, idempotency and a truthful text fallback. A local cap must
include all workers, possible retries and other consumers of the same provider
account; it does not replace the provider's actual billing terms.

Before activation: approve the provider/privacy scope, confirm the applicable
Free-plan commercial and overage terms, securely configure an authorized account
and validate routing quality using non-customer locations. No paid upgrade,
real customer-location test or production activation is implied by this document.

## Official sources

- https://www.geoapify.com/static-maps-api/
- https://www.geoapify.com/routing-api/
- https://www.geoapify.com/pricing/
- https://www.geoapify.com/pricing-details/
- https://www.geoapify.com/privacy-policy/
- https://www.geoapify.com/terms-and-conditions/
