# E-commerce Integration API (issuer → SSC store)

Server-to-server endpoints the SSC store (`studentsmartcardpak.store`) uses to read
Student Smart Card data from the issuer (`studentsmartcardpk.com`).

- **Base path:** `/integrations/ecommerce`
- **Auth:** `x-api-key: <SSC server key>` on every request (`ApiKeyGuard`).
- **Throttling:** per-IP throttler skipped (all calls share SSC's server IP); the
  per-card attempt counter still guards code verification.
- **Privacy:** identifiers that are personal data (email) travel in the request
  **body**, never the URL/query.

## Cards

### `GET /cards/:cardNumber/profile`
Returns the active card holder profile. `404 { message, errorCode }` when the card
is unknown / not activated / suspended (`errorCode` ∈ `CARD_NOT_FOUND`,
`CARD_NOT_ACTIVATED`, `CARD_SUSPENDED`, `CARD_UNAVAILABLE`).

### `POST /cards/:cardNumber/request-verification-code`
Emails a one-time verification code to the card's registered email.

### `POST /cards/:cardNumber/verify`
Body `{ "code": "A1B2C3D4" }` → `{ "valid": true | false }`.

## Accounts

### `POST /accounts/lookup`
Looks up a **holder account** by email so SSC can import it into the store (the
holder proves ownership via an OTP SSC sends to this same email; **no password is
ever shared across sites**).

- **Body:** `{ "email": "holder@example.com" }`
- **200:**
  ```json
  {
    "email": "holder@example.com",
    "fullName": "Ayesha Khan",
    "holderType": "individual",      // "individual" | "student" | "employee"
    "contactNumber": "+923000000001", // or null
    "bloodGroup": "O+",               // "A+"…"O-" | "not_confirmed" | null
    "activeCardNumber": "7727..."     // the holder's active card, or null
  }
  ```
- **404 `{ message, errorCode: "ACCOUNT_NOT_FOUND" }`:** no importable account for
  that email. Only **holder** accounts (individual / student / employee) are
  importable; staff, school, company, area-manager and admin accounts return 404.
  SSC treats a 404 as "no issuer account" and shows the normal sign-in error.

Read-only. Returns identity plus the active card number only; never a password,
token, or other credential.
