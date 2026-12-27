import { jwtVerify, createRemoteJWKSet } from "jose";

import { db } from "../config/db.js";

// Verifies the BetterAuth JWT (client gets it via authClient.token()
// or GET /api/auth/token) sent as: Authorization: Bearer <token>.
// After signature verification the user is loaded from the database
// by email, so role / blocked / subscription state always come from
// the server — never from client-supplied claims or body fields.
let jwks = null;

const getJWKS = () => {
  if (!process.env.BETTER_AUTH_URL) {
    return null;
  }

  if (!jwks) {
    jwks = createRemoteJWKSet(
      new URL(`${process.env.BETTER_AUTH_URL}/api/auth/jwks`)
    );
  }

  return jwks;
};

const defaultVerifyToken = async (token) => {
  const JWKS = getJWKS();
  if (!JWKS) {
    const error = new Error("Server auth is not configured");
    error.code = "AUTH_NOT_CONFIGURED";
    throw error;
  }
  const { payload } = await jwtVerify(token, JWKS, {
    issuer: process.env.BETTER_AUTH_URL,
    audience: process.env.BETTER_AUTH_URL,
  });
  return payload;
};

const defaultFindUserByEmail = (email) =>
  db.collection("users").findOne({ email });

// Factory form exists so unit tests can inject a fake verifier / user
// lookup without a live BetterAuth JWKS endpoint or database.
export const createJwtMiddleware = ({
  verifyToken = defaultVerifyToken,
  findUserByEmail = defaultFindUserByEmail,
} = {}) => async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access token is required",
      });
    }

    const token = authHeader.split(" ")[1];
    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access token is required",
      });
    }

    const payload = await verifyToken(token);

    if (!payload?.email) {
      return res.status(401).json({
        success: false,
        message: "Invalid token: email claim is missing",
      });
    }

    const user = await findUserByEmail(payload.email);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User for this token no longer exists",
      });
    }

    req.user = {
      id: String(user._id),
      email: user.email,
      name: user.name,
      image: user.image || null,
      role: user.role || "customer",
      isBlocked: Boolean(user.isBlocked),
      subscriptionPlan: user.subscriptionPlan || "free",
      subscriptionExpiresAt: user.subscriptionExpiresAt || null,
      businessName: user.businessName || null,
    };

    return next();
  } catch (error) {
    if (error?.code === "AUTH_NOT_CONFIGURED") {
      return res.status(500).json({
        success: false,
        message: "Server auth is not configured",
      });
    }
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token",
    });
  }
};

const jwtMiddleware = createJwtMiddleware();

// Role gate. Must run after jwtMiddleware. 403 when the (database)
// role is not one of the allowed roles.
export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Access token is required",
    });
  }
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      message: "Forbidden: you do not have permission to perform this action",
    });
  }
  return next();
};

// Blocked users cannot use protected platform features. Applied to
// every protected route except GET /api/profile, so a blocked user
// can still see their own profile (and the client can show why).
export const requireNotBlocked = (req, res, next) => {
  if (req.user?.isBlocked) {
    return res.status(403).json({
      success: false,
      message: "Your account has been blocked. Please contact support.",
    });
  }
  return next();
};

export default jwtMiddleware;
