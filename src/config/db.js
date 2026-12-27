import { MongoClient } from "mongodb";

// Placeholder URI keeps module imports (and unit tests) from crashing
// when env is not loaded yet; connectDB() will fail loudly at startup
// if MONGODB_URI is really missing.
const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017";

const client = new MongoClient(uri);

const db = client.db(process.env.DB_NAME || "pizzahub");

const connectDB = async () => {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI environment variable is not set");
  }

  await client.connect();

  // Indexes for the queries the API actually runs. The unique sparse
  // index on transactions.stripeSessionId is what makes Stripe webhook
  // handling idempotent (a replayed event cannot insert a duplicate).
  await Promise.all([
    db.collection("users").createIndex({ email: 1 }, { unique: true }),
    db.collection("menuItems").createIndex({ status: 1 }),
    db.collection("menuItems").createIndex({ category: 1 }),
    db.collection("menuItems").createIndex({ vendorId: 1 }),
    db.collection("orders").createIndex({ vendorId: 1 }),
    db.collection("orders").createIndex({ customerId: 1 }),
    db.collection("orders").createIndex({ status: 1 }),
    db
      .collection("transactions")
      .createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true }),
  ]);

  console.log("MongoDB connected successfully");
};

const getDB = () => db;

export { client, db, connectDB, getDB };
