# U-Storage reservation-to-move handoff

The moving-quote handoff uses `POST /api/ustorage/reservations/redeem` with
`{ code, quoteSessionId }`. The code is
opaque and short-lived. The server exchanges it with U-Storage only when
`U_STORAGE_RESERVATION_REDEEM_URL` and `U_STORAGE_RESERVATION_CREDENTIAL` are
configured (optional `U_STORAGE_RESERVATION_AUDIENCE`); otherwise the feature
returns `503 unavailable`.

On success the response contains a short-lived `exchangeId` plus normalized
customer, official branch, unit, rental-start, locale, provenance, and
verified-field context. Send the identifier (and the same `quoteSessionId`) to
the partial quote endpoint. Never send the reservation code to that endpoint,
analytics, logs, or client storage. Replay within the same quote session is
idempotent; another session cannot use the exchange.

## Product integration

Button copy: **“¿Necesitas llevar tus cosas a tu bodega? Cotiza tu mudanza”**.

Minimum link:
`https://u-storage-go.com.mx/mudanza/reserva?utm_source=u-storage&utm_medium=referral&utm_campaign=reserva-confirmada`

Ideal link:
`https://u-storage-go.com.mx/mudanza/reserva?t={ONE_TIME_OPAQUE_CODE}`

Optional URL fields are limited to non-sensitive language, campaign-variant,
and UTM values. Never append `correo`, `numero`, name, email, phone, customer
ID, reservation payloads, or reusable credentials.

Consent text: **“Acepto que U-Storage comparta con U-Storage Go los datos de mi
reserva y contacto necesarios para preparar mi cotización de mudanza.”**
U-Storage must record the accepted consent version and timestamp. Codes should
expire within minutes, be single-use or safely idempotent, identify the
U-Storage Go audience, and reveal nothing when decoded or logged. Invalid,
used, expired, incomplete, unavailable, or mismatched responses always keep
attribution and offer the same manual flow without technical details.

The verified handoff contains status, consent version/time, audience,
issued/expiry, nonce, redemption reference, rental start, and official branch
identity (external ID and/or Google Place ID), customer name/email/phone,
locale, and bounded unit code/size/height/capacity/dimensions/floor/size label.
Raw payment details, credentials, and the full upstream payload are excluded.
Manual continuation remains unverified and must not be labeled confirmed.