import mongoose from "mongoose";
import { env } from "./env.js";

/**
 * Connect to MongoDB using Mongoose 9.
 * Works with both standalone local MongoDB and MongoDB Atlas.
 */
export async function connectDB(uri = env.MONGODB_URI) {
  mongoose.set("strictQuery", true);
  const connection = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    maxIdleTimeMS: 20000,
  });
  return connection;
}

/**
 * Gracefully close the active Mongoose connection.
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
