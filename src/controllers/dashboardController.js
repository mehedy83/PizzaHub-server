import { db } from "../config/db.js";
import { escapeRegex } from "../lib/validate.js";
import { isPremiumActive, parseObjectId, serialize, serializeMany } from "../lib/helpers.js";

const users = () => db.collection("users");
const menuItems = () => db.collection("menuItems");
const orders = () => db.collection("orders");
const transactions = () => db.collection("transactions");

const publicUser = (user) => ({
  id: String(user._id),
  _id: String(user._id),
  name: user.name,
  email: user.email,
  image: user.image || null,
  role: user.role || "customer",
  isBlocked: Boolean(user.isBlocked),
  businessName: user.businessName || null,
  subscriptionPlan: user.subscriptionPlan || "free",
  subscriptionExpiresAt: user.subscriptionExpiresAt || null,
  favorites: user.favorites || [],
  createdAt: user.createdAt || null,
});

// ---- Profile ----

// GET /api/profile (any role; also reachable while blocked)
export const getProfile = async (req, res) => {
  const user = await users().findOne({ email: req.user.email });
  if (!user) {
    return res.status(404).json({ success: false, message: "Profile not found" });
  }
  return res.json({ success: true, data: publicUser(user) });
};

// PATCH /api/profile { name, image, businessName } — only these
// fields; role and subscription can never be changed here.
export const updateProfile = async (req, res) => {
  const patch = {};
  const { name, image, businessName } = req.body || {};

  if (name !== undefined) {
    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ success: false, message: "Name must be a non-empty string" });
    }
    patch.name = name.trim();
  }
  if (image !== undefined) {
    if (image !== null && typeof image !== "string") {
      return res.status(400).json({ success: false, message: "Image must be a URL string" });
    }
    patch.image = image;
  }
  // businessName is a vendor field; silently ignore it for others.
  if (businessName !== undefined && req.user.role === "vendor") {
    if (typeof businessName !== "string" || !businessName.trim()) {
      return res.status(400).json({
        success: false,
        message: "Business name must be a non-empty string",
      });
    }
    patch.businessName = businessName.trim();
  }
  if (!Object.keys(patch).length) {
    return res.status(400).json({ success: false, message: "No updatable fields provided" });
  }
  patch.updatedAt = new Date();

  await users().updateOne({ email: req.user.email }, { $set: patch });

  // Keep the vendor snapshot on menu items in sync.
  if (req.user.role === "vendor" && (patch.name || patch.businessName)) {
    const itemPatch = {};
    if (patch.name) itemPatch.vendorName = patch.name;
    if (patch.businessName) itemPatch.businessName = patch.businessName;
    await menuItems().updateMany({ vendorId: req.user.id }, { $set: itemPatch });
  }

  const user = await users().findOne({ email: req.user.email });
  return res.json({ success: true, message: "Profile updated", data: publicUser(user) });
};

// ---- Overviews ----

// GET /api/vendor/overview (vendor)
export const getVendorOverview = async (req, res) => {
  const [totalMenuItems, activeMenuItems, pendingMenuItems, pendingOrders, acceptedOrders, totalOrders] =
    await Promise.all([
      menuItems().countDocuments({ vendorId: req.user.id }),
      menuItems().countDocuments({
        vendorId: req.user.id,
        status: "approved",
        isAvailable: { $ne: false },
      }),
      menuItems().countDocuments({ vendorId: req.user.id, status: "pending" }),
      orders().countDocuments({ vendorId: req.user.id, status: "pending" }),
      orders().countDocuments({ vendorId: req.user.id, status: "accepted" }),
      orders().countDocuments({ vendorId: req.user.id }),
    ]);
  return res.json({
    success: true,
    data: {
      totalMenuItems,
      activeMenuItems,
      pendingMenuItems,
      pendingOrders,
      acceptedOrders,
      totalOrders,
      subscriptionPlan: isPremiumActive(req.user) ? "premium" : "free",
      subscriptionExpiresAt: req.user.subscriptionExpiresAt,
      businessName: req.user.businessName,
    },
  });
};

// GET /api/customer/overview (customer)
export const getCustomerOverview = async (req, res) => {
  const [totalOrders, pendingOrders, acceptedOrders, rejectedOrders, cancelledOrders] =
    await Promise.all([
      orders().countDocuments({ customerId: req.user.id }),
      orders().countDocuments({ customerId: req.user.id, status: "pending" }),
      orders().countDocuments({ customerId: req.user.id, status: "accepted" }),
      orders().countDocuments({ customerId: req.user.id, status: "rejected" }),
      orders().countDocuments({ customerId: req.user.id, status: "cancelled" }),
    ]);
  return res.json({
    success: true,
    data: { totalOrders, pendingOrders, acceptedOrders, rejectedOrders, cancelledOrders },
  });
};

// ---- Favorites (customer) ----

// GET /api/customer/favorites
export const getFavorites = async (req, res) => {
  const user = await users().findOne({ email: req.user.email });
  const favoriteIds = (user?.favorites || [])
    .map((id) => parseObjectId(id))
    .filter(Boolean);
  if (!favoriteIds.length) return res.json({ success: true, data: [] });
  const items = await menuItems().find({ _id: { $in: favoriteIds } }).toArray();
  return res.json({ success: true, data: serializeMany(items) });
};

// POST /api/customer/favorites { itemId }
export const addFavorite = async (req, res) => {
  const objectId = parseObjectId(req.body?.itemId);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid menu item id" });
  }
  const item = await menuItems().findOne({ _id: objectId });
  if (!item || item.status !== "approved" || item.isAvailable === false) {
    return res.status(404).json({ success: false, message: "Menu item not found" });
  }
  await users().updateOne(
    { email: req.user.email },
    { $addToSet: { favorites: String(objectId) } }
  );
  return res.status(201).json({ success: true, message: "Added to favorites" });
};

// DELETE /api/customer/favorites/:itemId
export const removeFavorite = async (req, res) => {
  const objectId = parseObjectId(req.params.itemId);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid menu item id" });
  }
  await users().updateOne(
    { email: req.user.email },
    { $pull: { favorites: String(objectId) } }
  );
  return res.json({ success: true, message: "Removed from favorites" });
};

// ---- Admin ----

// GET /api/admin/overview (admin)
export const getAdminOverview = async (req, res) => {
  const [totalUsers, totalVendors, totalCustomers, totalMenuItems, pendingMenuItems, totalTransactions, totalOrders] =
    await Promise.all([
      users().countDocuments({}),
      users().countDocuments({ role: "vendor" }),
      users().countDocuments({ role: "customer" }),
      menuItems().countDocuments({}),
      menuItems().countDocuments({ status: "pending" }),
      transactions().countDocuments({}),
      orders().countDocuments({}),
    ]);
  return res.json({
    success: true,
    data: {
      totalUsers,
      totalVendors,
      totalCustomers,
      totalMenuItems,
      pendingMenuItems,
      totalTransactions,
      totalOrders,
    },
  });
};

// GET /api/admin/users?search&role (admin)
export const getAdminUsers = async (req, res) => {
  const { search, role } = req.query;
  const query = {};
  if (role) {
    if (!["customer", "vendor", "admin"].includes(role)) {
      return res.status(400).json({ success: false, message: "Invalid role filter" });
    }
    query.role = role;
  }
  if (search) {
    const regex = { $regex: escapeRegex(search), $options: "i" };
    query.$or = [{ name: regex }, { email: regex }, { businessName: regex }];
  }
  const list = await users().find(query).sort({ createdAt: -1 }).toArray();
  return res.json({ success: true, data: list.map(publicUser) });
};

// PATCH /api/admin/users/:id/block { isBlocked } (admin)
// Admins cannot block themselves or another admin.
export const setUserBlocked = async (req, res) => {
  const objectId = parseObjectId(req.params.id);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid user id" });
  }
  if (typeof req.body?.isBlocked !== "boolean") {
    return res.status(400).json({ success: false, message: "isBlocked must be a boolean" });
  }
  const target = await users().findOne({ _id: objectId });
  if (!target) {
    return res.status(404).json({ success: false, message: "User not found" });
  }
  if (String(target._id) === req.user.id) {
    return res.status(400).json({ success: false, message: "You cannot block yourself" });
  }
  if (target.role === "admin") {
    return res.status(403).json({ success: false, message: "Admin accounts cannot be blocked" });
  }
  await users().updateOne(
    { _id: objectId },
    { $set: { isBlocked: req.body.isBlocked, updatedAt: new Date() } }
  );
  const updated = await users().findOne({ _id: objectId });
  return res.json({
    success: true,
    message: req.body.isBlocked ? "User blocked" : "User unblocked",
    data: publicUser(updated),
  });
};

// GET /api/admin/transactions (admin, read-only)
export const getAdminTransactions = async (req, res) => {
  const list = await transactions().find({}).sort({ createdAt: -1 }).toArray();
  return res.json({ success: true, data: serializeMany(list) });
};

export { publicUser, serialize };
