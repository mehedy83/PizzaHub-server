import "dotenv/config";

// Demo seed: creates a Premium vendor, a Free vendor and a customer
// through BetterAuth (so they can really log in), then inserts 9
// approved menu items (6 from the Premium vendor, 3 from the Free
// vendor — respecting the free-plan limit of 3 active items).
// Idempotent-ish: previously seeded menu items are deleted first and
// existing demo users are reused. Run with: npm run seed
// Requires MONGODB_URI, DB_NAME, BETTER_AUTH_SECRET, BETTER_AUTH_URL.

const { auth } = await import("../src/config/auth.js");
const { client, connectDB, db } = await import("../src/config/db.js");

const img = (id) =>
  `https://images.unsplash.com/${id}?w=900&q=80&auto=format&fit=crop`;
// All image ids below were verified to return HTTP 200 from Unsplash.

const DEMO_USERS = [
  {
    name: "Slice House Owner",
    email: "vendor@pizzahub.demo",
    password: "Vendor123",
    role: "vendor",
    businessName: "Slice House",
    subscriptionPlan: "premium",
  },
  {
    name: "Oven Story Owner",
    email: "freevendor@pizzahub.demo",
    password: "Vendor123",
    role: "vendor",
    businessName: "Oven Story",
    subscriptionPlan: "free",
  },
  {
    name: "Demo Customer",
    email: "customer@pizzahub.demo",
    password: "Customer123",
    role: "customer",
    businessName: null,
    subscriptionPlan: "free",
  },
];

const ITEMS = [
  // Slice House (Premium vendor) — 6 items
  {
    vendorEmail: "vendor@pizzahub.demo",
    itemName: "Classic Margherita",
    category: "Classic Pizzas",
    description:
      "San Marzano tomato sauce, fresh mozzarella and basil on a wood-fired crust.",
    price: 9.99,
    location: "Dhanmondi, Dhaka",
    images: [img("photo-1574071318508-1cdbab80d002"), img("photo-1513104890138-7c749659a591")],
  },
  {
    vendorEmail: "vendor@pizzahub.demo",
    itemName: "Pepperoni Feast",
    category: "Meat Lovers",
    description:
      "Double pepperoni, mozzarella and a touch of oregano over rich tomato sauce.",
    price: 14.99,
    location: "Dhanmondi, Dhaka",
    images: [img("photo-1628840042765-356cda07504e")],
  },
  {
    vendorEmail: "vendor@pizzahub.demo",
    itemName: "Garden Veggie Supreme",
    category: "Vegetarian Pizzas",
    description:
      "Bell peppers, mushrooms, red onion, sweet corn and olives with mozzarella.",
    price: 11.49,
    location: "Banani, Dhaka",
    images: [img("photo-1513104890138-7c749659a591")],
  },
  {
    vendorEmail: "vendor@pizzahub.demo",
    itemName: "Truffle Mushroom Gourmet",
    category: "Specialty / Gourmet Pizzas",
    description:
      "Wild mushrooms, truffle cream sauce, parmesan shavings and fresh thyme.",
    price: 18.99,
    location: "Banani, Dhaka",
    images: [img("photo-1604382354936-07c5d9983bd3")],
  },
  {
    vendorEmail: "vendor@pizzahub.demo",
    itemName: "Cheesy Garlic Breadsticks",
    category: "Sides & Appetizers",
    description:
      "Golden breadsticks brushed with garlic butter and melted mozzarella, served with marinara dip.",
    price: 5.99,
    location: "Dhanmondi, Dhaka",
    images: [img("photo-1571407970349-bc81e7e96d47")],
  },
  {
    vendorEmail: "vendor@pizzahub.demo",
    itemName: "Chocolate Lava Cake & Soda Combo",
    category: "Beverages & Desserts",
    description:
      "Warm chocolate lava cake with a molten center, paired with a chilled soft drink.",
    price: 6.49,
    location: "Dhanmondi, Dhaka",
    images: [img("photo-1590947132387-155cc02f3212")],
  },
  // Oven Story (Free vendor) — 3 items (the free-plan active limit)
  {
    vendorEmail: "freevendor@pizzahub.demo",
    itemName: "BBQ Chicken Blast",
    category: "Meat Lovers",
    description:
      "Smoky BBQ chicken, red onion, mozzarella and a drizzle of BBQ sauce.",
    price: 13.99,
    location: "Uttara, Dhaka",
    images: [img("photo-1565299624946-b28f40a0ae38")],
  },
  {
    vendorEmail: "freevendor@pizzahub.demo",
    itemName: "Four Cheese Classic",
    category: "Classic Pizzas",
    description:
      "Mozzarella, cheddar, parmesan and gorgonzola melted over a crisp hand-tossed base.",
    price: 12.99,
    location: "Mirpur, Dhaka",
    images: [img("photo-1593560708920-61dd98c46a4e")],
  },
  {
    vendorEmail: "freevendor@pizzahub.demo",
    itemName: "Spicy Paneer Tikka Pizza",
    category: "Vegetarian Pizzas",
    description:
      "Tandoori-spiced paneer, capsicum, onion and mint drizzle on tomato sauce.",
    price: 11.99,
    location: "Uttara, Dhaka",
    images: [img("photo-1604382354936-07c5d9983bd3")],
  },
];

const ensureUser = async (demo) => {
  const existing = await db.collection("users").findOne({ email: demo.email });
  if (!existing) {
    await auth.api.signUpEmail({
      body: {
        name: demo.name,
        email: demo.email,
        password: demo.password,
        role: demo.role,
        ...(demo.businessName ? { businessName: demo.businessName } : {}),
      },
    });
  }
  // Role/plan are server-controlled fields, so set them directly.
  await db.collection("users").updateOne(
    { email: demo.email },
    {
      $set: {
        role: demo.role,
        businessName: demo.businessName,
        isBlocked: false,
        subscriptionPlan: demo.subscriptionPlan,
        subscriptionExpiresAt:
          demo.subscriptionPlan === "premium"
            ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
            : null,
        favorites: [],
        updatedAt: new Date(),
      },
    }
  );
  return db.collection("users").findOne({ email: demo.email });
};

try {
  await connectDB();

  const vendorsByEmail = new Map();
  for (const demo of DEMO_USERS) {
    const user = await ensureUser(demo);
    vendorsByEmail.set(demo.email, user);
    console.log(`Demo user ready: ${demo.email} (${demo.role}, ${demo.subscriptionPlan})`);
  }

  const seedEmails = [...new Set(ITEMS.map((item) => item.vendorEmail))];
  const removed = await db
    .collection("menuItems")
    .deleteMany({ vendorEmail: { $in: seedEmails } });
  console.log(`Removed ${removed.deletedCount} previously seeded menu items`);

  const now = new Date();
  const docs = ITEMS.map((item, index) => {
    const vendor = vendorsByEmail.get(item.vendorEmail);
    return {
      vendorId: String(vendor._id),
      vendorEmail: vendor.email,
      vendorName: vendor.name,
      businessName: vendor.businessName || vendor.name,
      itemName: item.itemName,
      category: item.category,
      description: item.description,
      price: item.price,
      location: item.location,
      images: item.images,
      status: "approved",
      isAvailable: true,
      reviews: [],
      // Stagger createdAt so "newest" sorting is deterministic.
      createdAt: new Date(now.getTime() - index * 60 * 1000),
      updatedAt: now,
    };
  });
  const result = await db.collection("menuItems").insertMany(docs);
  console.log(`Seeded ${result.insertedCount} approved menu items`);
  console.log("Demo logins: vendor@pizzahub.demo / Vendor123 (Premium),");
  console.log("             freevendor@pizzahub.demo / Vendor123 (Free),");
  console.log("             customer@pizzahub.demo / Customer123");
} catch (error) {
  console.error("Seed failed:", error);
  process.exitCode = 1;
} finally {
  await client.close();
}
