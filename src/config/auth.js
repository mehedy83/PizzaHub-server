import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { createAuthMiddleware, APIError } from "better-auth/api";

import { db, client } from "./db.js";
import { isValidPassword } from "../lib/validate.js";

// Google login is only registered when both env vars are set, so the
// server still boots before the OAuth app is created. See .env.example.
const socialProviders = {};

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  socialProviders.google = {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  };
}

// Public registration may only ever create customers or vendors.
// Anything else (notably "admin") is downgraded to "customer" — admin
// accounts are assigned out-of-band via scripts/create-admin.js.
export const sanitizeSignupRole = (role) =>
  role === "vendor" ? "vendor" : "customer";

export const auth = betterAuth({
  database: mongodbAdapter(db, {
    client,
  }),

  secret: process.env.BETTER_AUTH_SECRET,

  baseURL: process.env.BETTER_AUTH_URL,

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
  },

  socialProviders,

  user: {
    // Assignment database design: the BetterAuth user collection is
    // named "users".
    modelName: "users",
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "customer",
        input: true,
      },
      isBlocked: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
      businessName: {
        type: "string",
        required: false,
        input: true,
      },
      subscriptionPlan: {
        type: "string",
        required: false,
        defaultValue: "free",
        input: false,
      },
      subscriptionExpiresAt: {
        type: "date",
        required: false,
        input: false,
      },
      favorites: {
        type: "string[]",
        required: false,
        defaultValue: [],
        input: false,
      },
      stripeCustomerId: {
        type: "string",
        required: false,
        input: false,
      },
      stripeSubscriptionId: {
        type: "string",
        required: false,
        input: false,
      },
    },
  },

  account: {
    // Client (Vercel) and server (Render) are different sites, and
    // browsers increasingly block the cross-site state cookie, which
    // surfaced as ?error=state_mismatch after Google login in the
    // TogetherWe project. State is still stored in the database and
    // matched against the OAuth callback parameter; only the cookie
    // re-check is skipped.
    storeStateStrategy: "database",
    skipStateCookieCheck: true,
  },

  // FRONTEND_URL may hold several comma-separated origins (deployed
  // client + localhost). BetterAuth needs each origin separately.
  trustedOrigins: (process.env.FRONTEND_URL || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),

  advanced: {
    // Client and server are different sites, so the session cookie
    // must be SameSite=None + Secure or the browser will not send it
    // back after social login.
    defaultCookieAttributes: {
      sameSite: "none",
      secure: true,
    },
  },

  databaseHooks: {
    user: {
      create: {
        // Last line of defence on role assignment, covering email
        // sign-up and first-time social sign-in alike.
        before: async (user) => ({
          data: {
            ...user,
            role: sanitizeSignupRole(user.role),
            isBlocked: false,
            subscriptionPlan: "free",
            favorites: Array.isArray(user.favorites) ? user.favorites : [],
          },
        }),
      },
    },
  },

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-up/email") {
        return;
      }

      // Assignment password rule, enforced server-side: at least 6
      // characters, one uppercase and one lowercase letter.
      if (!isValidPassword(ctx.body?.password)) {
        throw new APIError("BAD_REQUEST", {
          message:
            "Password must be at least 6 characters and include an uppercase and a lowercase letter",
        });
      }

      if (ctx.body) {
        ctx.body.role = sanitizeSignupRole(ctx.body.role);
      }
    }),
  },

  plugins: [
    jwt({
      jwt: {
        // Include email (the API identifies the user by email and then
        // loads the authoritative role/plan from the database) plus
        // name/image/role for the client's convenience. The server
        // never trusts the role claim for authorization.
        definePayload: ({ user }) => ({
          email: user.email,
          name: user.name,
          image: user.image,
          role: user.role || "customer",
        }),
      },
    }),
  ],
});
