import express from "express";

import jwtMiddleware, {
  requireNotBlocked,
  requireRole,
} from "../middleware/jwtMiddleware.js";
import { asyncHandler } from "../lib/helpers.js";
import {
  addReview,
  createMenuItem,
  deleteAdminMenuItem,
  deleteMenuItem,
  getAdminMenu,
  getCategories,
  getMenuItemById,
  getPublicMenu,
  getVendorMenu,
  setAdminMenuStatus,
  setMenuItemAvailability,
  updateMenuItem,
} from "../controllers/menuController.js";
import {
  cancelOrder,
  createOrder,
  getCustomerOrders,
  getVendorOrders,
  setOrderStatus,
} from "../controllers/orderController.js";
import {
  addFavorite,
  getAdminOverview,
  getAdminTransactions,
  getAdminUsers,
  getCustomerOverview,
  getFavorites,
  getProfile,
  getVendorOverview,
  removeFavorite,
  setUserBlocked,
  updateProfile,
} from "../controllers/dashboardController.js";
import {
  cancelSubscription,
  createCheckoutSession,
} from "../controllers/stripeController.js";

const router = express.Router();

// Every protected route: verified JWT + not blocked. Role gates are
// added per route. GET /api/profile is the one exception to the
// blocked check so a blocked user can still see their profile.
const auth = [jwtMiddleware, requireNotBlocked];
const vendorOnly = [...auth, requireRole("vendor")];
const customerOnly = [...auth, requireRole("customer")];
const adminOnly = [...auth, requireRole("admin")];

// Public
router.get("/menu", asyncHandler(getPublicMenu));
router.get("/categories", asyncHandler(getCategories));

// Menu items
router.post("/menu", vendorOnly, asyncHandler(createMenuItem));
router.get("/menu/:id", auth, asyncHandler(getMenuItemById));
router.patch("/menu/:id", vendorOnly, asyncHandler(updateMenuItem));
router.delete("/menu/:id", vendorOnly, asyncHandler(deleteMenuItem));
router.patch(
  "/menu/:id/availability",
  vendorOnly,
  asyncHandler(setMenuItemAvailability)
);
router.post("/menu/:id/reviews", customerOnly, asyncHandler(addReview));

// Orders
router.post("/orders", customerOnly, asyncHandler(createOrder));
router.patch("/orders/:id/cancel", customerOnly, asyncHandler(cancelOrder));
router.patch("/orders/:id/status", vendorOnly, asyncHandler(setOrderStatus));

// Vendor dashboard
router.get("/vendor/menu", vendorOnly, asyncHandler(getVendorMenu));
router.get("/vendor/orders", vendorOnly, asyncHandler(getVendorOrders));
router.get("/vendor/overview", vendorOnly, asyncHandler(getVendorOverview));

// Customer dashboard
router.get("/customer/orders", customerOnly, asyncHandler(getCustomerOrders));
router.get("/customer/overview", customerOnly, asyncHandler(getCustomerOverview));
router.get("/customer/favorites", customerOnly, asyncHandler(getFavorites));
router.post("/customer/favorites", customerOnly, asyncHandler(addFavorite));
router.delete(
  "/customer/favorites/:itemId",
  customerOnly,
  asyncHandler(removeFavorite)
);

// Admin dashboard
router.get("/admin/overview", adminOnly, asyncHandler(getAdminOverview));
router.get("/admin/users", adminOnly, asyncHandler(getAdminUsers));
router.patch("/admin/users/:id/block", adminOnly, asyncHandler(setUserBlocked));
router.get("/admin/menu", adminOnly, asyncHandler(getAdminMenu));
router.patch("/admin/menu/:id/status", adminOnly, asyncHandler(setAdminMenuStatus));
router.delete("/admin/menu/:id", adminOnly, asyncHandler(deleteAdminMenuItem));
router.get("/admin/transactions", adminOnly, asyncHandler(getAdminTransactions));

// Profile (any role)
router.get("/profile", jwtMiddleware, asyncHandler(getProfile));
router.patch("/profile", auth, asyncHandler(updateProfile));

// Stripe subscription (vendor). The webhook itself is mounted in
// server.js with a raw body parser before express.json().
router.post(
  "/subscription/checkout",
  vendorOnly,
  asyncHandler(createCheckoutSession)
);
router.post("/subscription/cancel", vendorOnly, asyncHandler(cancelSubscription));

export default router;
