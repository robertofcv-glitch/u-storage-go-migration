# WhatsApp Cloud API: owner connection checklist

This uses the existing **Customer Care → WhatsApp Inbox** and the direct Meta
Cloud API. The enabled Replit WhatsApp Business connector is separate; this
application does not use or change it. Twilio remains available as a separate
provider, never as a fallback for a Meta thread.

## Before the live test

1. Approve and verify the additive schema and release separately. The callback
   is not usable on the public site until that release:
   `https://u-storage-go.com.mx/api/webhooks/whatsapp/cloud`.
2. In the appropriate Replit **Secrets** environment, confirm these runtime
   entries exist. Do not paste their values into chat, app settings, or logs.
   - `WHATSAPP_CLOUD_ACCESS_TOKEN`: a Meta credential authorized for the intended
     phone number. Reading the number and sending messages require the relevant
     management and messaging permissions respectively.
   - `WHATSAPP_CLOUD_APP_SECRET`: the app secret for the Meta app.
   - `WHATSAPP_CLOUD_VERIFY_TOKEN`: your chosen verification token; use the same
     value in Meta's webhook configuration.
3. Go to **Communication Settings → WhatsApp**. Select Meta Cloud API and save
   the IDs for **WhatsApp Cloud API - U-Storage Go Mudanzas**:
   App **984370494233384**, WABA **328422430357420**, Phone Number
   **1509616512238584** for **+52 1 55 2713 1187**. Leave **Allow Meta replies**
   off. Leave Graph API version blank to use
   [v27.0](https://developers.facebook.com/documentation/development/graph-api/changelog/version27.0),
   which Meta's official changelog lists as released November 4, 2026.
4. Click **Check connection**. Check the returned phone ID and available
   provider fields. The check only reads Meta; it does not verify subscription
   or inbound delivery. Evidence is cached per app instance and may be absent
   after a restart or on another instance. If needed, use the explicit check
   again. The connection check is not the outbound permission switch.

## Controlled inbound test, with replies still off

1. In the Meta app dashboard, go to **WhatsApp → Configuration**. Enter the
   exact callback above and the matching verify token. Verify and save.
2. Subscribe to `messages` for the correct WABA and confirm the phone number is
   assigned to it. A successful callback handshake alone does not prove the
   subscription or delivery.
3. From a controlled tester phone, send one plain text to the WhatsApp number.
   Open **Customer Care → WhatsApp Inbox**. Confirm one entry in that customer's
   Meta conversation. Do not enable replies for this test.

## One manual reply, only after separate outbound approval

1. After approval for sending and any charges, turn on **Allow Meta replies**.
2. Reply once with plain text in that same conversation, within 24 hours of
   the customer's inbound message. Confirm it reached the tester phone and
   check the inbox status as callbacks arrive. **Accepted by provider** is not
   **Delivered**. **Read** may be unavailable if the tester has read receipts off.
3. Turn **Allow Meta replies** off again. If acceptance is unclear or the UI
   says not to resend, reconcile the outcome before making another attempt.

The `whatsapp-cloud` validation uses a new isolated database and synthetic
Meta and Twilio transports. Neither it nor a read-only connection check is
evidence of a live inbound message or reply.
