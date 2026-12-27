# MATRIX 2027 by HAN

## Project contents
- `index.html` — prepared bilingual website preview.
- `daily-messages.json` — 110 matched Ukrainian/Russian messages.
- `netlify/functions/daily-message.mjs` — server endpoint for the shared daily message.
- `netlify/functions/create-invoice.mjs`, `payment-status.mjs`, `monobank-webhook.mjs` — previously prepared Monobank functions.
- `netlify/functions/email-test.mjs` — protected Resend test-email endpoint; sends only to `RESEND_REPLY_TO`.

## Daily message endpoint
`GET /.netlify/functions/daily-message?lang=uk` or `?lang=ru`

The server calculates the calendar date in `Europe/Kyiv`, so visitors receive the same daily message regardless of device timezone. The library contains 110 entries (22 Arcana × 5 variants). Deterministic rotation repeats after 110 days; persistent no-repeat history is not implemented yet.

## Important: not production-ready
The visible daily-message block now requests the shared message from `/.netlify/functions/daily-message` and passes the selected UA/RU language. The endpoint uses the Kyiv calendar date. It currently rotates through 110 entries and repeats after 110 days; persistent no-repeat history is not implemented.

The Monobank functions are carried forward from a previously prepared bundle and have not been newly audited. The server-side product table now includes the personal daily advice product at UAH 39 (3900 kopecks). PDF generation and Resend delivery are not implemented here. Do not publish this package over the live website until checkout, webhook, fulfillment, and daily-message UI have been fully integrated and tested.

## Netlify environment
`MONOBANK_TOKEN` is required for the existing payment functions. Never put API tokens or secrets in GitHub.


## Resend test email
The protected endpoint `POST /.netlify/functions/email-test` sends a test message only to `RESEND_REPLY_TO`. Required Netlify environment variables: `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_REPLY_TO`, and a new strong random `RESEND_TEST_SECRET`. Send the secret in the `x-test-secret` request header. Do not expose the secret in the website HTML or GitHub. This endpoint tests email transport only; it does not generate or deliver customer PDFs.
