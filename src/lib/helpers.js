import { ObjectId } from "mongodb";

export const parseObjectId = (id) => {
  if (typeof id !== "string" || !ObjectId.isValid(id)) return null;
  return new ObjectId(id);
};

// Converts Mongo documents to plain JSON-friendly objects with a
// string `id` alongside `_id` (clients use either).
export const serialize = (doc) => {
  if (!doc) return doc;
  const { _id, ...rest } = doc;
  return { _id: String(_id), id: String(_id), ...rest };
};

export const serializeMany = (docs) => docs.map(serialize);

export const frontendOrigins = () =>
  (process.env.FRONTEND_URL || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

export const firstFrontendOrigin = () =>
  frontendOrigins()[0] || "http://localhost:3000";

// A vendor counts as premium only while the plan is premium and not
// past its expiry (webhook downgrades also clear the plan, this is a
// belt-and-braces check for missed expiry events).
export const isPremiumActive = (user) => {
  if (!user || user.subscriptionPlan !== "premium") return false;
  if (!user.subscriptionExpiresAt) return true;
  return new Date(user.subscriptionExpiresAt).getTime() > Date.now();
};

// Wraps async route handlers so thrown errors reach the JSON error
// handler instead of hanging the request.
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
