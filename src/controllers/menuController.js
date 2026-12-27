import { db } from "../config/db.js";
import {
  CATEGORIES,
  MENU_STATUSES,
  canActivateItem,
  escapeRegex,
  validateMenuItem,
  validateReviewInput,
} from "../lib/validate.js";
import { isPremiumActive, parseObjectId, serialize, serializeMany } from "../lib/helpers.js";

const menuItems = () => db.collection("menuItems");
const users = () => db.collection("users");

// Set of vendor ids whose premium plan is currently active, used to
// annotate items with a Premium badge and to sort featured items.
export const premiumVendorIds = async () => {
  const premium = await users()
    .find({ subscriptionPlan: "premium" })
    .project({ _id: 1, subscriptionPlan: 1, subscriptionExpiresAt: 1 })
    .toArray();
  return new Set(
    premium.filter(isPremiumActive).map((user) => String(user._id))
  );
};

const annotate = (items, premiumIds) =>
  items.map((item) => ({
    ...serialize(item),
    vendorPlan: premiumIds.has(String(item.vendorId)) ? "premium" : "free",
    isPremiumVendor: premiumIds.has(String(item.vendorId)),
  }));

const activeCountForVendor = (vendorId, excludeId = null) => {
  const query = {
    vendorId: String(vendorId),
    status: "approved",
    isAvailable: { $ne: false },
  };
  if (excludeId) query._id = { $ne: excludeId };
  return menuItems().countDocuments(query);
};

// GET /api/menu?search&category&location&sort&featured&limit (public)
export const getPublicMenu = async (req, res) => {
  const { search, category, location, sort, featured } = req.query;
  const isFeatured = featured === "true" || featured === "1";

  const query = { status: "approved", isAvailable: { $ne: false } };
  if (category) query.category = category;
  if (location) {
    query.location = { $regex: escapeRegex(location), $options: "i" };
  }
  if (search) {
    const regex = { $regex: escapeRegex(search), $options: "i" };
    query.$or = [
      { itemName: regex },
      { description: regex },
      { category: regex },
      { location: regex },
      { vendorName: regex },
      { businessName: regex },
    ];
  }

  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.floor(rawLimit), 100)
    : isFeatured
      ? 6
      : 50;

  const premiumIds = await premiumVendorIds();
  let items;

  if (isFeatured) {
    // Featured placement is a Premium benefit: premium vendors first,
    // then newest. Sorted in memory because the plan lives on users.
    items = await menuItems().find(query).sort({ createdAt: -1 }).toArray();
    items.sort((a, b) => {
      const aPremium = premiumIds.has(String(a.vendorId)) ? 0 : 1;
      const bPremium = premiumIds.has(String(b.vendorId)) ? 0 : 1;
      if (aPremium !== bPremium) return aPremium - bPremium;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
    items = items.slice(0, limit);
  } else {
    const sortSpec =
      sort === "price-asc"
        ? { price: 1 }
        : sort === "price-desc"
          ? { price: -1 }
          : { createdAt: -1 }; // newest (default)
    items = await menuItems().find(query).sort(sortSpec).limit(limit).toArray();
  }

  return res.json({ success: true, data: annotate(items, premiumIds) });
};

// GET /api/categories (public) — every category with its approved,
// available item count (zero counts included for the UI grid).
export const getCategories = async (req, res) => {
  const counts = await menuItems()
    .aggregate([
      { $match: { status: "approved", isAvailable: { $ne: false } } },
      { $group: { _id: "$category", count: { $sum: 1 } } },
    ])
    .toArray();
  const byCategory = new Map(counts.map((row) => [row._id, row.count]));
  return res.json({
    success: true,
    data: CATEGORIES.map((name) => ({ name, count: byCategory.get(name) || 0 })),
  });
};

// GET /api/menu/:id (JWT) — approved+available for everyone; the
// owning vendor and admins may also view non-public items.
export const getMenuItemById = async (req, res) => {
  const objectId = parseObjectId(req.params.id);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid menu item id" });
  }
  const item = await menuItems().findOne({ _id: objectId });
  if (!item) {
    return res.status(404).json({ success: false, message: "Menu item not found" });
  }
  const isPublic = item.status === "approved" && item.isAvailable !== false;
  const isOwner = String(item.vendorId) === req.user.id;
  if (!isPublic && !isOwner && req.user.role !== "admin") {
    return res.status(404).json({ success: false, message: "Menu item not found" });
  }
  const premiumIds = await premiumVendorIds();
  return res.json({ success: true, data: annotate([item], premiumIds)[0] });
};

// POST /api/menu (vendor) — always saved as pending. Creating is
// allowed even at the free-plan active limit because pending items
// do not count as active; the limit bites at approval/activation.
export const createMenuItem = async (req, res) => {
  const errors = validateMenuItem(req.body || {});
  if (errors.length) {
    return res.status(400).json({ success: false, message: errors.join("; "), errors });
  }
  const now = new Date();
  const doc = {
    vendorId: req.user.id,
    vendorEmail: req.user.email,
    vendorName: req.user.name,
    businessName: req.user.businessName || req.user.name,
    itemName: req.body.itemName.trim(),
    category: req.body.category,
    description: req.body.description.trim(),
    price: Number(req.body.price),
    location: req.body.location.trim(),
    images: req.body.images.map((url) => url.trim()),
    status: "pending",
    isAvailable: true,
    reviews: [],
    createdAt: now,
    updatedAt: now,
  };
  const result = await menuItems().insertOne(doc);
  return res.status(201).json({
    success: true,
    message: "Menu item submitted for admin approval",
    data: serialize({ ...doc, _id: result.insertedId }),
  });
};

// GET /api/vendor/menu (vendor) — own items, every status.
export const getVendorMenu = async (req, res) => {
  const items = await menuItems()
    .find({ vendorId: req.user.id })
    .sort({ createdAt: -1 })
    .toArray();
  return res.json({ success: true, data: serializeMany(items) });
};

const loadOwnedItem = async (req, res) => {
  const objectId = parseObjectId(req.params.id);
  if (!objectId) {
    res.status(400).json({ success: false, message: "Invalid menu item id" });
    return null;
  }
  const item = await menuItems().findOne({ _id: objectId });
  if (!item) {
    res.status(404).json({ success: false, message: "Menu item not found" });
    return null;
  }
  if (String(item.vendorId) !== req.user.id) {
    res.status(403).json({
      success: false,
      message: "Forbidden: this menu item belongs to another vendor",
    });
    return null;
  }
  return item;
};

// PATCH /api/menu/:id (vendor, owner) — partial update. Status,
// vendor identity and reviews can never be changed here.
export const updateMenuItem = async (req, res) => {
  const item = await loadOwnedItem(req, res);
  if (!item) return undefined;

  const allowed = ["itemName", "category", "description", "price", "location", "images"];
  const patch = {};
  for (const field of allowed) {
    if (req.body?.[field] !== undefined) patch[field] = req.body[field];
  }
  if (!Object.keys(patch).length) {
    return res.status(400).json({ success: false, message: "No updatable fields provided" });
  }
  const errors = validateMenuItem(patch, { partial: true });
  if (errors.length) {
    return res.status(400).json({ success: false, message: errors.join("; "), errors });
  }
  if (patch.itemName) patch.itemName = patch.itemName.trim();
  if (patch.description) patch.description = patch.description.trim();
  if (patch.location) patch.location = patch.location.trim();
  if (patch.price !== undefined) patch.price = Number(patch.price);
  if (patch.images) patch.images = patch.images.map((url) => url.trim());
  patch.updatedAt = new Date();

  await menuItems().updateOne({ _id: item._id }, { $set: patch });
  const updated = await menuItems().findOne({ _id: item._id });
  return res.json({ success: true, message: "Menu item updated", data: serialize(updated) });
};

// DELETE /api/menu/:id (vendor, owner)
export const deleteMenuItem = async (req, res) => {
  const item = await loadOwnedItem(req, res);
  if (!item) return undefined;
  await menuItems().deleteOne({ _id: item._id });
  await users().updateMany(
    { favorites: String(item._id) },
    { $pull: { favorites: String(item._id) } }
  );
  return res.json({ success: true, message: "Menu item deleted" });
};

// PATCH /api/menu/:id/availability (vendor, owner) { isAvailable }
export const setMenuItemAvailability = async (req, res) => {
  const item = await loadOwnedItem(req, res);
  if (!item) return undefined;

  if (typeof req.body?.isAvailable !== "boolean") {
    return res.status(400).json({ success: false, message: "isAvailable must be a boolean" });
  }
  const { isAvailable } = req.body;

  // Activating an approved item counts toward the free-plan limit.
  if (isAvailable && item.status === "approved" && item.isAvailable === false) {
    const activeCount = await activeCountForVendor(req.user.id, item._id);
    const plan = isPremiumActive(req.user) ? "premium" : "free";
    if (!canActivateItem(plan, activeCount)) {
      return res.status(403).json({
        success: false,
        message:
          "Free plan allows at most 3 active menu items. Upgrade to Premium for unlimited items.",
      });
    }
  }

  await menuItems().updateOne(
    { _id: item._id },
    { $set: { isAvailable, updatedAt: new Date() } }
  );
  const updated = await menuItems().findOne({ _id: item._id });
  return res.json({
    success: true,
    message: isAvailable ? "Menu item is now available" : "Menu item marked unavailable",
    data: serialize(updated),
  });
};

// POST /api/menu/:id/reviews (customer) { rating, comment }
export const addReview = async (req, res) => {
  const objectId = parseObjectId(req.params.id);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid menu item id" });
  }
  const errors = validateReviewInput(req.body || {});
  if (errors.length) {
    return res.status(400).json({ success: false, message: errors.join("; "), errors });
  }
  const item = await menuItems().findOne({ _id: objectId });
  if (!item || item.status !== "approved" || item.isAvailable === false) {
    return res.status(404).json({ success: false, message: "Menu item not found" });
  }
  const review = {
    customerId: req.user.id,
    customerName: req.user.name,
    rating: Number(req.body.rating),
    comment: req.body.comment.trim(),
    createdAt: new Date(),
  };
  await menuItems().updateOne(
    { _id: objectId },
    { $push: { reviews: review }, $set: { updatedAt: new Date() } }
  );
  const updated = await menuItems().findOne({ _id: objectId });
  return res.status(201).json({
    success: true,
    message: "Review added",
    data: serialize(updated),
  });
};

// ---- Admin menu management ----

// GET /api/admin/menu?search&category&status (admin)
export const getAdminMenu = async (req, res) => {
  const { search, category, status } = req.query;
  const query = {};
  if (category) query.category = category;
  if (status) {
    if (!MENU_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status filter" });
    }
    query.status = status;
  }
  if (search) {
    const regex = { $regex: escapeRegex(search), $options: "i" };
    query.$or = [
      { itemName: regex },
      { vendorName: regex },
      { businessName: regex },
      { vendorEmail: regex },
      { location: regex },
    ];
  }
  const items = await menuItems().find(query).sort({ createdAt: -1 }).toArray();
  return res.json({ success: true, data: serializeMany(items) });
};

// PATCH /api/admin/menu/:id/status (admin) { status }
// Approving an available item enforces the vendor's free-plan limit:
// a free vendor cannot end up with more than 3 active items.
export const setAdminMenuStatus = async (req, res) => {
  const objectId = parseObjectId(req.params.id);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid menu item id" });
  }
  const { status } = req.body || {};
  if (!MENU_STATUSES.includes(status)) {
    return res.status(400).json({
      success: false,
      message: `Status must be one of: ${MENU_STATUSES.join(", ")}`,
    });
  }
  const item = await menuItems().findOne({ _id: objectId });
  if (!item) {
    return res.status(404).json({ success: false, message: "Menu item not found" });
  }

  if (status === "approved" && item.isAvailable !== false && item.status !== "approved") {
    const vendor = await users().findOne({ email: item.vendorEmail });
    const plan = isPremiumActive(vendor) ? "premium" : "free";
    const activeCount = await activeCountForVendor(item.vendorId, item._id);
    if (!canActivateItem(plan, activeCount)) {
      return res.status(403).json({
        success: false,
        message:
          "This vendor is on the free plan and already has 3 active menu items. The item cannot be approved until one is deactivated or the vendor upgrades to Premium.",
      });
    }
  }

  await menuItems().updateOne(
    { _id: objectId },
    { $set: { status, updatedAt: new Date() } }
  );
  const updated = await menuItems().findOne({ _id: objectId });
  return res.json({
    success: true,
    message: `Menu item status updated to ${status}`,
    data: serialize(updated),
  });
};

// DELETE /api/admin/menu/:id (admin)
export const deleteAdminMenuItem = async (req, res) => {
  const objectId = parseObjectId(req.params.id);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid menu item id" });
  }
  const result = await menuItems().deleteOne({ _id: objectId });
  if (!result.deletedCount) {
    return res.status(404).json({ success: false, message: "Menu item not found" });
  }
  await users().updateMany(
    { favorites: String(objectId) },
    { $pull: { favorites: String(objectId) } }
  );
  return res.json({ success: true, message: "Menu item deleted" });
};
