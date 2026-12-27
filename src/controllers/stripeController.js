import { db } from "../config/db.js";
import { getStripe } from "../lib/stripe.js";
import { firstFrontendOrigin, isPremiumActive } from "../lib/helpers.js";

const users = () => db.collection("users");
const transactions = () => db.collection("transactions");

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

// POST /api/subscription/checkout (vendor)
// Creates a Stripe Checkout Session for the Premium subscription.
// Premium is NOT activated here — only the verified webhook does that.
export const createCheckoutSession = async (req, res) => {
  const stripe = getStripe();
  if (!stripe) {
    return res.status(503).json({
      success: false,
      message: "Stripe is not configured on the server (STRIPE_SECRET_KEY missing)",
    });
  }
  if (isPremiumActive(req.user)) {
    return res.status(409).json({
      success: false,
      message: "You already have an active Premium subscription",
    });
  }

  const origin = firstFrontendOrigin();
  const metadata = { vendorId: req.user.id, vendorEmail: req.user.email };

  const lineItem = process.env.STRIPE_PRICE_ID
    ? { price: process.env.STRIPE_PRICE_ID, quantity: 1 }
    : {
        price_data: {
          currency: "usd",
          unit_amount: Number(process.env.PREMIUM_PRICE_CENTS) || 999,
          recurring: { interval: "month" },
          product_data: { name: "PizzaHub Premium" },
        },
        quantity: 1,
      };

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [lineItem],
    success_url: `${origin}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/payment/cancel`,
    customer_email: req.user.email,
    metadata,
    subscription_data: { metadata },
  });

  return res.json({ success: true, data: { url: session.url }, url: session.url });
};

// POST /api/subscription/cancel (vendor)
export const cancelSubscription = async (req, res) => {
  const stripe = getStripe();
  if (!stripe) {
    return res.status(503).json({
      success: false,
      message: "Stripe is not configured on the server (STRIPE_SECRET_KEY missing)",
    });
  }
  const user = await users().findOne({ email: req.user.email });
  if (!user?.stripeSubscriptionId) {
    return res.status(400).json({
      success: false,
      message: "No active Stripe subscription found for this account",
    });
  }
  // Verified directly with Stripe; the subscription.deleted webhook
  // will also fire and idempotently confirm the downgrade.
  await stripe.subscriptions.cancel(user.stripeSubscriptionId);
  await downgradeVendor({ vendorId: req.user.id, vendorEmail: req.user.email });
  return res.json({ success: true, message: "Premium subscription cancelled" });
};

const findVendor = async ({ vendorId, vendorEmail, stripeSubscriptionId, stripeCustomerId }) => {
  if (vendorEmail) {
    const byEmail = await users().findOne({ email: vendorEmail });
    if (byEmail) return byEmail;
  }
  if (stripeSubscriptionId) {
    const bySub = await users().findOne({ stripeSubscriptionId });
    if (bySub) return bySub;
  }
  if (stripeCustomerId) {
    const byCustomer = await users().findOne({ stripeCustomerId });
    if (byCustomer) return byCustomer;
  }
  if (vendorId) {
    const { ObjectId } = await import("mongodb");
    if (ObjectId.isValid(vendorId)) {
      return users().findOne({ _id: new ObjectId(vendorId) });
    }
  }
  return null;
};

const subscriptionExpiry = async (stripe, subscriptionId) => {
  if (stripe && subscriptionId) {
    try {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const periodEnd =
        subscription.current_period_end ||
        subscription.items?.data?.[0]?.current_period_end;
      if (periodEnd) return new Date(periodEnd * 1000);
    } catch {
      // Fall through to the 30-day default below.
    }
  }
  return new Date(Date.now() + THIRTY_DAYS_MS);
};

// Activates Premium and records the transaction. Idempotent: the
// unique sparse index on stripeSessionId (which also stores the
// invoice id for invoice.paid events) makes replays no-ops.
const activatePremium = async ({
  stripe,
  vendorId,
  vendorEmail,
  amountCents,
  currency,
  stripeSessionId,
  stripeSubscriptionId,
  stripeCustomerId,
  stripeInvoiceId = null,
}) => {
  const vendor = await findVendor({
    vendorId,
    vendorEmail,
    stripeSubscriptionId,
    stripeCustomerId,
  });
  if (!vendor) {
    console.error("Stripe webhook: vendor not found", { vendorId, vendorEmail });
    return;
  }

  const expiresAt = await subscriptionExpiry(stripe, stripeSubscriptionId);
  await users().updateOne(
    { _id: vendor._id },
    {
      $set: {
        subscriptionPlan: "premium",
        subscriptionExpiresAt: expiresAt,
        ...(stripeCustomerId ? { stripeCustomerId } : {}),
        ...(stripeSubscriptionId ? { stripeSubscriptionId } : {}),
        updatedAt: new Date(),
      },
    }
  );

  try {
    await transactions().insertOne({
      vendorId: String(vendor._id),
      vendorEmail: vendor.email,
      plan: "premium",
      // Stored in major units (e.g. 9.99) for display.
      amount: typeof amountCents === "number" ? amountCents / 100 : null,
      currency: (currency || "usd").toLowerCase(),
      stripeSessionId,
      stripeSubscriptionId: stripeSubscriptionId || null,
      stripeInvoiceId,
      status: "paid",
      createdAt: new Date(),
    });
  } catch (error) {
    if (error?.code !== 11000) throw error; // duplicate = already recorded
  }
};

const downgradeVendor = async (lookup) => {
  const vendor = await findVendor(lookup);
  if (!vendor) return;
  await users().updateOne(
    { _id: vendor._id },
    {
      $set: {
        subscriptionPlan: "free",
        subscriptionExpiresAt: null,
        updatedAt: new Date(),
      },
    }
  );
};

// POST /api/stripe/webhook — mounted with a raw body parser BEFORE
// express.json() in server.js; signature verification needs the
// exact bytes Stripe sent.
export const stripeWebhook = async (req, res) => {
  const stripe = getStripe();
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
    return res.status(503).json({
      success: false,
      message: "Stripe webhook is not configured on the server",
    });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    console.error("Stripe webhook signature verification failed:", error.message);
    return res.status(400).json({ success: false, message: "Invalid webhook signature" });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        if (session.mode === "subscription") {
          await activatePremium({
            stripe,
            vendorId: session.metadata?.vendorId,
            vendorEmail: session.metadata?.vendorEmail || session.customer_email,
            amountCents: session.amount_total,
            currency: session.currency,
            stripeSessionId: session.id,
            stripeSubscriptionId: session.subscription,
            stripeCustomerId: session.customer,
          });
        }
        break;
      }
      case "invoice.paid": {
        const invoice = event.data.object;
        const subscriptionId =
          invoice.subscription ||
          invoice.parent?.subscription_details?.subscription ||
          null;
        const metadata =
          invoice.parent?.subscription_details?.metadata ||
          invoice.subscription_details?.metadata ||
          {};
        await activatePremium({
          stripe,
          vendorId: metadata.vendorId,
          vendorEmail: metadata.vendorEmail || invoice.customer_email,
          amountCents: invoice.amount_paid,
          currency: invoice.currency,
          // Invoice id occupies the unique key so renewals record
          // exactly once; the real invoice id is also kept separately.
          stripeSessionId: invoice.id,
          stripeSubscriptionId: subscriptionId,
          stripeCustomerId: invoice.customer,
          stripeInvoiceId: invoice.id,
        });
        break;
      }
      case "customer.subscription.deleted": {
        const subscription = event.data.object;
        await downgradeVendor({
          vendorId: subscription.metadata?.vendorId,
          vendorEmail: subscription.metadata?.vendorEmail,
          stripeSubscriptionId: subscription.id,
          stripeCustomerId: subscription.customer,
        });
        break;
      }
      case "customer.subscription.updated": {
        const subscription = event.data.object;
        if (["canceled", "unpaid", "incomplete_expired"].includes(subscription.status)) {
          await downgradeVendor({
            vendorId: subscription.metadata?.vendorId,
            vendorEmail: subscription.metadata?.vendorEmail,
            stripeSubscriptionId: subscription.id,
            stripeCustomerId: subscription.customer,
          });
        }
        break;
      }
      default:
        break;
    }
  } catch (error) {
    console.error("Stripe webhook handling failed:", error);
    return res.status(500).json({ success: false, message: "Webhook handling failed" });
  }

  return res.json({ received: true });
};
