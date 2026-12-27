import { db } from "../config/db.js";
import { normalizeDeliveryDate, validateOrderInput } from "../lib/validate.js";
import { parseObjectId, serialize, serializeMany } from "../lib/helpers.js";

const orders = () => db.collection("orders");
const menuItems = () => db.collection("menuItems");

// POST /api/orders (customer) { itemId, deliveryDate, deliveryAddress, message }
export const createOrder = async (req, res) => {
  const errors = validateOrderInput(req.body || {});
  if (errors.length) {
    return res.status(400).json({ success: false, message: errors.join("; "), errors });
  }

  const itemObjectId = parseObjectId(req.body.itemId);
  if (!itemObjectId) {
    return res.status(400).json({ success: false, message: "Invalid menu item id" });
  }
  const item = await menuItems().findOne({ _id: itemObjectId });
  if (!item) {
    return res.status(404).json({ success: false, message: "Menu item not found" });
  }
  if (item.status !== "approved" || item.isAvailable === false) {
    return res.status(400).json({
      success: false,
      message: "This menu item is not available for ordering",
    });
  }
  if (String(item.vendorId) === req.user.id || item.vendorEmail === req.user.email) {
    return res.status(403).json({
      success: false,
      message: "You cannot order your own menu item",
    });
  }

  const deliveryDate = normalizeDeliveryDate(req.body.deliveryDate);

  // Duplicate active order guard: same customer + item + delivery
  // date (date-only) while an earlier order is pending or accepted.
  const duplicate = await orders().findOne({
    customerId: req.user.id,
    itemId: String(item._id),
    deliveryDate,
    status: { $in: ["pending", "accepted"] },
  });
  if (duplicate) {
    return res.status(409).json({
      success: false,
      message: "You already have an active order for this item on this delivery date",
    });
  }

  const doc = {
    itemId: String(item._id),
    vendorId: String(item.vendorId),
    customerId: req.user.id,
    customerName: req.user.name,
    customerEmail: req.user.email,
    itemName: item.itemName,
    itemImage: item.images?.[0] || null,
    price: item.price,
    vendorName: item.vendorName,
    businessName: item.businessName,
    deliveryDate,
    deliveryAddress: req.body.deliveryAddress.trim(),
    message: (req.body.message || "").trim(),
    status: "pending",
    createdAt: new Date(),
  };
  const result = await orders().insertOne(doc);
  return res.status(201).json({
    success: true,
    message: "Order placed successfully",
    data: serialize({ ...doc, _id: result.insertedId }),
  });
};

// GET /api/customer/orders (customer)
export const getCustomerOrders = async (req, res) => {
  const list = await orders()
    .find({ customerId: req.user.id })
    .sort({ createdAt: -1 })
    .toArray();
  return res.json({ success: true, data: serializeMany(list) });
};

// GET /api/vendor/orders (vendor)
export const getVendorOrders = async (req, res) => {
  const list = await orders()
    .find({ vendorId: req.user.id })
    .sort({ createdAt: -1 })
    .toArray();
  return res.json({ success: true, data: serializeMany(list) });
};

// PATCH /api/orders/:id/cancel (customer, owner, pending only)
export const cancelOrder = async (req, res) => {
  const objectId = parseObjectId(req.params.id);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid order id" });
  }
  const order = await orders().findOne({ _id: objectId });
  if (!order) {
    return res.status(404).json({ success: false, message: "Order not found" });
  }
  if (String(order.customerId) !== req.user.id) {
    return res.status(403).json({
      success: false,
      message: "Forbidden: this order belongs to another customer",
    });
  }
  if (order.status !== "pending") {
    return res.status(400).json({
      success: false,
      message: `Only pending orders can be cancelled (this order is ${order.status})`,
    });
  }
  await orders().updateOne({ _id: objectId }, { $set: { status: "cancelled" } });
  const updated = await orders().findOne({ _id: objectId });
  return res.json({ success: true, message: "Order cancelled", data: serialize(updated) });
};

// PATCH /api/orders/:id/status (vendor, owner) { status: accepted|rejected }
// Only pending orders can be decided, and only once.
export const setOrderStatus = async (req, res) => {
  const objectId = parseObjectId(req.params.id);
  if (!objectId) {
    return res.status(400).json({ success: false, message: "Invalid order id" });
  }
  const { status } = req.body || {};
  if (!["accepted", "rejected"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Status must be accepted or rejected",
    });
  }
  const order = await orders().findOne({ _id: objectId });
  if (!order) {
    return res.status(404).json({ success: false, message: "Order not found" });
  }
  if (String(order.vendorId) !== req.user.id) {
    return res.status(403).json({
      success: false,
      message: "Forbidden: this order belongs to another vendor",
    });
  }
  if (order.status !== "pending") {
    return res.status(400).json({
      success: false,
      message: `This order has already been ${order.status} and cannot be changed`,
    });
  }
  await orders().updateOne({ _id: objectId }, { $set: { status } });
  const updated = await orders().findOne({ _id: objectId });
  return res.json({
    success: true,
    message: `Order ${status}`,
    data: serialize(updated),
  });
};
