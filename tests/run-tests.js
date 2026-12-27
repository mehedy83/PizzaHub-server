import test from "node:test";
import assert from "node:assert/strict";

import {
  CATEGORIES,
  canActivateItem,
  isValidCategory,
  isValidImageArray,
  isValidPassword,
  normalizeDeliveryDate,
  validateDeliveryDate,
  validateMenuItem,
  validateOrderInput,
  validateReviewInput,
} from "../src/lib/validate.js";
import {
  createJwtMiddleware,
  requireNotBlocked,
  requireRole,
} from "../src/middleware/jwtMiddleware.js";

// ---------- validation helpers ----------

test("categories are exactly the six assignment categories", () => {
  assert.equal(CATEGORIES.length, 6);
  assert.ok(isValidCategory("Classic Pizzas"));
  assert.ok(isValidCategory("Specialty / Gourmet Pizzas"));
  assert.ok(!isValidCategory("Burgers"));
  assert.ok(!isValidCategory(""));
  assert.ok(!isValidCategory(undefined));
});

test("password rule: min 6, one uppercase, one lowercase", () => {
  assert.ok(isValidPassword("Abcdef"));
  assert.ok(isValidPassword("Vendor123"));
  assert.ok(!isValidPassword("abcdef")); // no uppercase
  assert.ok(!isValidPassword("ABCDEF")); // no lowercase
  assert.ok(!isValidPassword("Ab1")); // too short
  assert.ok(!isValidPassword(""));
  assert.ok(!isValidPassword(undefined));
});

test("menu item validation: valid payload passes", () => {
  const errors = validateMenuItem({
    itemName: "Margherita",
    category: "Classic Pizzas",
    description: "Tomato, mozzarella, basil",
    price: 9.99,
    location: "Dhanmondi, Dhaka",
    images: ["https://example.com/pizza.jpg"],
  });
  assert.deepEqual(errors, []);
});

test("menu item validation: bad category, price and images fail", () => {
  const base = {
    itemName: "X",
    category: "Classic Pizzas",
    description: "d",
    price: 10,
    location: "Dhaka",
    images: ["https://example.com/a.jpg"],
  };
  assert.ok(validateMenuItem({ ...base, category: "Sushi" }).length > 0);
  assert.ok(validateMenuItem({ ...base, price: 0 }).length > 0);
  assert.ok(validateMenuItem({ ...base, price: -5 }).length > 0);
  assert.ok(validateMenuItem({ ...base, price: "abc" }).length > 0);
  assert.ok(validateMenuItem({ ...base, price: "" }).length > 0);
  assert.ok(validateMenuItem({ ...base, images: [] }).length > 0);
  assert.ok(validateMenuItem({ ...base, images: ["not-a-url"] }).length > 0);
  assert.ok(validateMenuItem({ ...base, itemName: "  " }).length > 0);
  assert.ok(validateMenuItem({}).length >= 5);
  // numeric string price is accepted (form data)
  assert.deepEqual(validateMenuItem({ ...base, price: "12.50" }), []);
});

test("menu item partial validation only checks present fields", () => {
  assert.deepEqual(validateMenuItem({ price: 5 }, { partial: true }), []);
  assert.ok(validateMenuItem({ price: -1 }, { partial: true }).length > 0);
  assert.deepEqual(validateMenuItem({}, { partial: true }), []);
});

test("image array validation", () => {
  assert.ok(isValidImageArray(["https://i.ibb.co/x.jpg"]));
  assert.ok(!isValidImageArray([]));
  assert.ok(!isValidImageArray("https://i.ibb.co/x.jpg"));
  assert.ok(!isValidImageArray(["ftp://example.com/x.jpg"]));
  assert.ok(!isValidImageArray([42]));
});

test("delivery date: today/future ok, past and garbage rejected", () => {
  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  const future = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  assert.equal(validateDeliveryDate(todayStr), null);
  assert.equal(validateDeliveryDate(future), null);
  assert.ok(validateDeliveryDate("2000-01-01"));
  assert.ok(validateDeliveryDate("not-a-date"));
  assert.ok(validateDeliveryDate("2027-02-30")); // not a real date
  assert.ok(validateDeliveryDate(undefined));
  assert.equal(normalizeDeliveryDate("2027-01-15T10:00:00.000Z"), "2027-01-15");
  assert.equal(normalizeDeliveryDate("15/01/2027"), null);
});

test("order input validation", () => {
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  assert.deepEqual(
    validateOrderInput({
      itemId: "abc",
      deliveryDate: future,
      deliveryAddress: "House 1, Dhanmondi",
    }),
    []
  );
  assert.ok(
    validateOrderInput({ itemId: "", deliveryDate: future, deliveryAddress: "x" })
      .length > 0
  );
  assert.ok(
    validateOrderInput({
      itemId: "abc",
      deliveryDate: "2000-01-01",
      deliveryAddress: "x",
    }).length > 0
  );
  assert.ok(
    validateOrderInput({ itemId: "abc", deliveryDate: future, deliveryAddress: " " })
      .length > 0
  );
});

test("review validation", () => {
  assert.deepEqual(validateReviewInput({ rating: 5, comment: "Great" }), []);
  assert.ok(validateReviewInput({ rating: 0, comment: "x" }).length > 0);
  assert.ok(validateReviewInput({ rating: 6, comment: "x" }).length > 0);
  assert.ok(validateReviewInput({ rating: 4.5, comment: "x" }).length > 0);
  assert.ok(validateReviewInput({ rating: 5, comment: "" }).length > 0);
});

test("free plan activation limit is 3 active items", () => {
  assert.ok(canActivateItem("free", 0));
  assert.ok(canActivateItem("free", 2));
  assert.ok(!canActivateItem("free", 3));
  assert.ok(!canActivateItem("free", 10));
  assert.ok(canActivateItem("premium", 100));
});

// ---------- middleware (mock req/res) ----------

const mockRes = () => {
  const res = { statusCode: null, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.body = body;
    return res;
  };
  return res;
};

const runMiddleware = async (middleware, req) => {
  const res = mockRes();
  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });
  return { res, nextCalled };
};

test("JWT middleware rejects missing token with 401", async () => {
  const middleware = createJwtMiddleware({
    verifyToken: async () => ({ email: "a@b.com" }),
    findUserByEmail: async () => ({ _id: "1", email: "a@b.com", role: "customer" }),
  });
  const { res, nextCalled } = await runMiddleware(middleware, { headers: {} });
  assert.equal(res.statusCode, 401);
  assert.equal(nextCalled, false);
});

test("JWT middleware rejects garbage token with 401", async () => {
  const middleware = createJwtMiddleware({
    verifyToken: async () => {
      throw new Error("bad signature");
    },
    findUserByEmail: async () => null,
  });
  const { res, nextCalled } = await runMiddleware(middleware, {
    headers: { authorization: "Bearer garbage.token.here" },
  });
  assert.equal(res.statusCode, 401);
  assert.match(res.body.message, /Invalid or expired/);
  assert.equal(nextCalled, false);
});

test("JWT middleware rejects token whose user no longer exists", async () => {
  const middleware = createJwtMiddleware({
    verifyToken: async () => ({ email: "ghost@example.com" }),
    findUserByEmail: async () => null,
  });
  const { res, nextCalled } = await runMiddleware(middleware, {
    headers: { authorization: "Bearer valid" },
  });
  assert.equal(res.statusCode, 401);
  assert.equal(nextCalled, false);
});

test("JWT middleware loads role/plan from DB, not token claims", async () => {
  const middleware = createJwtMiddleware({
    // Token claims admin; database says customer — DB must win.
    verifyToken: async () => ({ email: "a@b.com", role: "admin" }),
    findUserByEmail: async () => ({
      _id: "507f1f77bcf86cd799439011",
      email: "a@b.com",
      name: "A",
      role: "customer",
      isBlocked: false,
      subscriptionPlan: "free",
    }),
  });
  const req = { headers: { authorization: "Bearer valid" } };
  const { nextCalled } = await runMiddleware(middleware, req);
  assert.equal(nextCalled, true);
  assert.equal(req.user.role, "customer");
  assert.equal(req.user.id, "507f1f77bcf86cd799439011");
});

test("requireRole returns 403 for wrong role, passes for right role", async () => {
  const vendorOnly = requireRole("vendor");
  const denied = await runMiddleware(vendorOnly, {
    headers: {},
    user: { role: "customer" },
  });
  assert.equal(denied.res.statusCode, 403);
  assert.equal(denied.nextCalled, false);

  const allowed = await runMiddleware(vendorOnly, {
    headers: {},
    user: { role: "vendor" },
  });
  assert.equal(allowed.nextCalled, true);

  const unauthenticated = await runMiddleware(vendorOnly, { headers: {} });
  assert.equal(unauthenticated.res.statusCode, 401);
});

test("requireNotBlocked returns 403 for blocked users", async () => {
  const blocked = await runMiddleware(requireNotBlocked, {
    headers: {},
    user: { role: "customer", isBlocked: true },
  });
  assert.equal(blocked.res.statusCode, 403);
  assert.equal(blocked.nextCalled, false);

  const fine = await runMiddleware(requireNotBlocked, {
    headers: {},
    user: { role: "customer", isBlocked: false },
  });
  assert.equal(fine.nextCalled, true);
});
