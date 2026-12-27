// Pure validation helpers shared by controllers and unit tests.
// Every function returns a list of human-readable error strings
// (empty list = valid) unless noted otherwise.

export const CATEGORIES = [
  "Classic Pizzas",
  "Vegetarian Pizzas",
  "Meat Lovers",
  "Specialty / Gourmet Pizzas",
  "Sides & Appetizers",
  "Beverages & Desserts",
];

export const MENU_STATUSES = ["pending", "approved", "rejected", "inactive"];
export const ORDER_STATUSES = ["pending", "accepted", "rejected", "cancelled"];
export const FREE_ACTIVE_ITEM_LIMIT = 3;

export const isValidCategory = (category) => CATEGORIES.includes(category);

// Assignment password rule: min 6 chars, one uppercase, one lowercase.
export const isValidPassword = (password) =>
  typeof password === "string" &&
  password.length >= 6 &&
  /[A-Z]/.test(password) &&
  /[a-z]/.test(password);

export const isValidImageArray = (images) =>
  Array.isArray(images) &&
  images.length > 0 &&
  images.every((url) => {
    if (typeof url !== "string" || !url.trim()) return false;
    try {
      const parsed = new URL(url.trim());
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  });

const isNonEmptyString = (value) =>
  typeof value === "string" && value.trim().length > 0;

// Validates a menu item payload. With { partial: true } only the
// fields present are checked (for PATCH).
export const validateMenuItem = (input = {}, { partial = false } = {}) => {
  const errors = [];
  const has = (field) => input[field] !== undefined;

  if ((!partial || has("itemName")) && !isNonEmptyString(input.itemName)) {
    errors.push("Item name is required");
  }
  if ((!partial || has("category")) && !isValidCategory(input.category)) {
    errors.push(`Category must be one of: ${CATEGORIES.join(", ")}`);
  }
  if ((!partial || has("description")) && !isNonEmptyString(input.description)) {
    errors.push("Description is required");
  }
  if (!partial || has("price")) {
    const price = Number(input.price);
    if (input.price === undefined || input.price === "" || Number.isNaN(price) || price <= 0) {
      errors.push("Price must be a number greater than 0");
    }
  }
  if ((!partial || has("location")) && !isNonEmptyString(input.location)) {
    errors.push("Location is required");
  }
  if ((!partial || has("images")) && !isValidImageArray(input.images)) {
    errors.push("At least one valid image URL is required");
  }

  return errors;
};

// Normalizes a delivery date to a YYYY-MM-DD (date-only) string, or
// returns null when the value is not a real calendar date.
export const normalizeDeliveryDate = (value) => {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(m) - 1 ||
    date.getUTCDate() !== Number(d)
  ) {
    return null;
  }
  return `${y}-${m}-${d}`;
};

// Delivery date must be today or in the future (compared date-only,
// in UTC, so time-of-day never makes "today" invalid).
export const validateDeliveryDate = (value, today = new Date()) => {
  const normalized = normalizeDeliveryDate(value);
  if (!normalized) return "Delivery date must be a valid date (YYYY-MM-DD)";
  const todayStr = today.toISOString().slice(0, 10);
  if (normalized < todayStr) return "Delivery date cannot be in the past";
  return null;
};

export const validateOrderInput = (input = {}) => {
  const errors = [];
  if (!isNonEmptyString(input.itemId)) errors.push("Item id is required");
  const dateError = validateDeliveryDate(input.deliveryDate);
  if (dateError) errors.push(dateError);
  if (!isNonEmptyString(input.deliveryAddress)) {
    errors.push("Delivery address is required");
  }
  if (input.message !== undefined && typeof input.message !== "string") {
    errors.push("Message must be a string");
  }
  return errors;
};

export const validateReviewInput = (input = {}) => {
  const errors = [];
  const rating = Number(input.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    errors.push("Rating must be an integer between 1 and 5");
  }
  if (!isNonEmptyString(input.comment)) errors.push("Comment is required");
  return errors;
};

// Free-plan rule: a free vendor may publish at most 3 ACTIVE items,
// where active = approved && isAvailable. Pending items do not count,
// so creating a new (pending) item is always allowed; the limit is
// enforced when an item becomes active (vendor availability toggle or
// admin approval).
export const canActivateItem = (subscriptionPlan, currentActiveCount) =>
  subscriptionPlan === "premium" || currentActiveCount < FREE_ACTIVE_ITEM_LIMIT;

export const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
