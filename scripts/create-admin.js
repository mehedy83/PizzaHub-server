import "dotenv/config";

// Creates (or promotes) the admin account from environment variables:
//   ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME (optional)
// Admin accounts are never created through public registration; this
// script signs the user up through BetterAuth and then assigns the
// admin role directly in the database. Run with: npm run create-admin

const { auth } = await import("../src/config/auth.js");
const { client, connectDB, db } = await import("../src/config/db.js");
const { isValidPassword } = await import("../src/lib/validate.js");

const email = process.env.ADMIN_EMAIL;
const password = process.env.ADMIN_PASSWORD;
const name = process.env.ADMIN_NAME || "PizzaHub Admin";

try {
  if (!email || !password) {
    throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD environment variables are required");
  }
  if (!isValidPassword(password)) {
    throw new Error(
      "ADMIN_PASSWORD must be at least 6 characters with an uppercase and a lowercase letter"
    );
  }

  await connectDB();

  const existing = await db.collection("users").findOne({ email });
  if (!existing) {
    await auth.api.signUpEmail({
      body: { name, email, password, role: "customer" },
    });
    console.log(`Created user ${email}`);
  } else {
    console.log(`User ${email} already exists; promoting to admin`);
  }

  await db.collection("users").updateOne(
    { email },
    {
      $set: {
        role: "admin",
        isBlocked: false,
        name,
        updatedAt: new Date(),
      },
    }
  );
  console.log(`Admin ready: ${email}`);
} catch (error) {
  console.error("Create-admin failed:", error.message || error);
  process.exitCode = 1;
} finally {
  await client.close();
}
