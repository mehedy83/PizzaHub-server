# PizzaHub — Server

Backend API for **PizzaHub**, a pizza ordering & delivery platform where customers discover local pizza shops, browse menus and place orders; vendors (restaurants) publish menu items and manage incoming orders; and admins manage users, review menu items and monitor subscription transactions. Vendors can upgrade to a **Premium** subscription (Stripe Checkout) for unlimited active menu items, a Premium badge and featured homepage placement.

- **Live website:** https://pizzahub-mmhs.vercel.app
- **Live server API:** https://pizzahub-server-c0er.onrender.com
- **Client repository:** https://github.com/mehedy83/PizzaHub-client
- **Server repository:** https://github.com/mehedy83/PizzaHub-server

## Important features

- **Authentication:** BetterAuth email/password + Google social login (provider registered only when its env vars exist). Password rule enforced server-side: minimum 6 characters, one uppercase, one lowercase letter.
- **Roles:** customer / vendor / admin. Public registration can only create customers or vendors — an `admin` role sent at sign-up is downgraded to `customer`. Admin accounts are created with `npm run create-admin`.
- **JWT authorization:** BetterAuth JWT plugin issues tokens; every protected route verifies the token signature against the BetterAuth JWKS endpoint, then loads the user from MongoDB by email. Role, blocked state and subscription plan always come from the database — client-sent ids/roles are never trusted. `401` for missing/invalid/expired tokens, `403` for wrong role or blocked accounts.
- **Menu management:** vendors create items (saved as `pending`), update/delete their own items and toggle availability. Admins approve/reject/deactivate/delete. Only `approved` + available items are public; rejected items are never visible to customers.
- **Free-plan limit:** free vendors may publish at most **3 active** items (active = approved + available). Pending items don't count, so creating is always allowed; the limit is enforced when an item becomes active — vendor availability activation and admin approval both check it. Premium vendors are unlimited.
- **Orders:** customers order approved, available items with a delivery date (today/future), address and message. Vendors accept/reject pending orders once; customers cancel their own pending orders. Duplicate active orders (same customer + item + delivery date) are blocked with `409`, and nobody can order their own item.
- **Stripe Premium subscription:** vendor-only Checkout Session creation; Premium is activated **only** by a signature-verified Stripe webhook (`checkout.session.completed` / `invoice.paid`), which also records the transaction idempotently. Cancellation/expiry webhooks downgrade the vendor to free.
- **Extras:** menu reviews & ratings, customer favorites/wishlist, featured menu items (Premium vendors first), category counts, search/filter/sort.

## Technology stack

- Node.js (ESM) + **Express 5**
- **MongoDB** native driver (no Mongoose)
- **BetterAuth** + `@better-auth/mongo-adapter` + JWT plugin, **jose** for JWKS verification
- **Stripe** (Checkout + webhooks)
- `cors`, `dotenv`; `nodemon` for development

## Database design

Four business collections (BetterAuth additionally manages its own `session` / `account` / `verification` / `jwks` collections):

| Collection | Fields |
|---|---|
| `users` (BetterAuth, `modelName: "users"`) | name, email, image, role (customer/vendor/admin), isBlocked, businessName, subscriptionPlan (free/premium), subscriptionExpiresAt, favorites[], stripeCustomerId, stripeSubscriptionId |
| `menuItems` | vendorId, vendorEmail, vendorName, businessName, itemName, category, description, price, location, images[], status (pending/approved/rejected/inactive), isAvailable, reviews[{customerId, customerName, rating, comment, createdAt}], createdAt, updatedAt |
| `orders` | itemId, vendorId, customerId, customerName, customerEmail, itemName, itemImage, price, vendorName, businessName, deliveryDate (YYYY-MM-DD), deliveryAddress, message, status (pending/accepted/rejected/cancelled), createdAt |
| `transactions` | vendorId, vendorEmail, plan, amount (major units, e.g. 9.99), currency, stripeSessionId (unique, sparse — also holds the invoice id for renewal events), stripeSubscriptionId, stripeInvoiceId, status, createdAt |

Categories: Classic Pizzas, Vegetarian Pizzas, Meat Lovers, Specialty / Gourmet Pizzas, Sides & Appetizers, Beverages & Desserts.

## API overview

All responses are JSON: `{ success, message?, data? }`. Protected routes need `Authorization: Bearer <BetterAuth JWT>` (client obtains it via `authClient.token()` / `GET /api/auth/token`). Blocked users get `403` on every protected route except `GET /api/profile`.

### Public
- `GET /api/menu?search&category&location&sort=price-asc|price-desc|newest&featured=true&limit` — approved + available items; `featured=true` puts Premium vendors first (default limit 6, otherwise 50, max 100). Items include `vendorPlan` / `isPremiumVendor` for the Premium badge.
- `GET /api/categories` — all six categories with approved-item counts.

### Authenticated (any role)
- `GET /api/menu/:id` — approved+available item, or own/admin view of a non-public item. Invalid id → `400`, missing/not visible → `404`.
- `GET /api/profile`, `PATCH /api/profile` `{ name, image, businessName }` (only these fields; role/subscription cannot be changed).

### Vendor
- `POST /api/menu`, `GET /api/vendor/menu`, `PATCH /api/menu/:id`, `DELETE /api/menu/:id`, `PATCH /api/menu/:id/availability` `{ isAvailable }`
- `GET /api/vendor/orders`, `PATCH /api/orders/:id/status` `{ status: "accepted" | "rejected" }` (pending only, own orders only)
- `GET /api/vendor/overview` — totals, active/pending items, pending/accepted orders, current plan
- `POST /api/subscription/checkout` → `{ url }` (Stripe Checkout; `503` if Stripe unconfigured, `409` if already Premium)
- `POST /api/subscription/cancel`

### Customer
- `POST /api/orders` `{ itemId, deliveryDate, deliveryAddress, message }`
- `GET /api/customer/orders`, `PATCH /api/orders/:id/cancel` (own, pending only)
- `GET /api/customer/overview`
- `GET /api/customer/favorites`, `POST /api/customer/favorites` `{ itemId }`, `DELETE /api/customer/favorites/:itemId`
- `POST /api/menu/:id/reviews` `{ rating: 1-5, comment }`

### Admin
- `GET /api/admin/overview` — users, vendors, customers, menu items, pending items, transactions, orders
- `GET /api/admin/users?search&role`, `PATCH /api/admin/users/:id/block` `{ isBlocked }` (cannot block self or another admin)
- `GET /api/admin/menu?search&category&status`, `PATCH /api/admin/menu/:id/status` `{ status }`, `DELETE /api/admin/menu/:id`
- `GET /api/admin/transactions` (read-only)

### Auth & webhooks
- `ALL /api/auth/*` — BetterAuth handler (sign-up, sign-in, Google, token, JWKS)
- `POST /api/stripe/webhook` — raw-body, signature-verified Stripe webhook (mounted before the JSON parser)

## Challenge requirements — how they were built

1. **Advanced search and sorting:** `GET /api/menu` accepts `search` (case-insensitive match across item name, description, category, location, vendor and business name), `category` and `location` filters, and `sort=price-asc | price-desc | newest`. `featured=true` additionally sorts Premium vendors first for homepage placement.
2. **JWT / token verification:** the BetterAuth JWT plugin signs tokens (payload: email, name, image, role) and exposes a JWKS endpoint. `src/middleware/jwtMiddleware.js` verifies signature, issuer and audience with `jose`, rejects missing/invalid/expired tokens with `401`, loads the authoritative user record from MongoDB, and `requireRole(...)` / `requireNotBlocked` return `403` for forbidden access. Ownership is checked again inside every update/delete handler.
3. **Professional appearance:** handled on the client (warm red/orange/cream pizza theme); this API supports it with featured placement, Premium badges (`isPremiumVendor`), category counts and consistent error messages for toast notifications.

## Installation & running locally

```bash
npm install
cp .env.example .env   # fill in real values — never commit .env
npm run dev            # nodemon, or: npm start
npm run check          # syntax-check every source file
npm test               # unit tests (validation + middleware)
npm run seed           # demo vendors/customer + 9 approved menu items
npm run create-admin   # create/promote admin from ADMIN_EMAIL / ADMIN_PASSWORD
```

Demo seed logins (local/demo only): `vendor@pizzahub.demo` / `Vendor123` (Premium, "Slice House"), `freevendor@pizzahub.demo` / `Vendor123` (Free, "Oven Story"), `customer@pizzahub.demo` / `Customer123`.

For local Stripe webhook testing: `stripe listen --forward-to localhost:5000/api/stripe/webhook` and put the printed signing secret in `STRIPE_WEBHOOK_SECRET`. Test card: `4242 4242 4242 4242`, any future expiry/CVC.

## Environment variables

Names only — values live in `.env` locally and in the hosting provider's dashboard in production:

```
PORT
MONGODB_URI
DB_NAME
BETTER_AUTH_SECRET
BETTER_AUTH_URL
FRONTEND_URL            (comma-separated origins allowed)
GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_ID         (optional; otherwise price_data from PREMIUM_PRICE_CENTS)
PREMIUM_PRICE_CENTS     (optional, default 999 = $9.99/month)
ADMIN_EMAIL
ADMIN_PASSWORD
```

Deployment notes: `BETTER_AUTH_URL` is the public origin browsers use to reach auth (if the client proxies `/api/auth` through its own origin to avoid cross-site cookie blocking, set it to the client origin and register that Google redirect URI). Session cookies are `SameSite=None; Secure`, and OAuth state is stored in the database with the state-cookie check skipped — the combination that keeps Google login working cross-site (including Brave).
