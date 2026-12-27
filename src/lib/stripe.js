import Stripe from "stripe";

// Lazy singleton: returns null when Stripe is not configured so the
// API can answer 503 with a clear message instead of crashing.
let stripe = null;

export const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  if (!stripe) stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripe;
};
