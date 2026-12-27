import "dotenv/config";

import express from "express";
import cors from "cors";

import { toNodeHandler } from "better-auth/node";
import { auth } from "./config/auth.js";
import { connectDB } from "./config/db.js";
import apiRoutes from "./routes/apiRoutes.js";
import { stripeWebhook } from "./controllers/stripeController.js";
import { asyncHandler, frontendOrigins } from "./lib/helpers.js";

const app = express();

// CORS configuration
// FRONTEND_URL can hold one origin, or several separated by commas
// (for example the live client plus http://localhost:3000).
const allowedOrigins = frontendOrigins();

app.use(
  cors({
    origin: allowedOrigins.length ? allowedOrigins : ["http://localhost:3000"],
    credentials: true,
  })
);

// Stripe webhook: signature verification needs the raw request body,
// so this route (with express.raw) must come before express.json().
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  asyncHandler(stripeWebhook)
);

// BetterAuth handler (must come before express.json)
app.all("/api/auth/*splat", toNodeHandler(auth));

// Body parser
app.use(express.json());

// PizzaHub API
app.use("/api", apiRoutes);

// Home route
app.get("/", (req, res) => {
  res.send("PizzaHub API is running!");
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// Error handler (for example malformed JSON in a request body)
// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  console.error(error);

  res.status(error.status || 500).json({
    success: false,
    message:
      error.status === 400
        ? "Invalid request body"
        : "Internal server error",
  });
});

// Start server
const startServer = async () => {
  try {
    await connectDB();

    const PORT = process.env.PORT || 5000;

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
};

startServer();
