import { type Db, MongoClient } from "mongodb";

// One client for login and chats, kept across hot reloads in development.
const cache = globalThis as typeof globalThis & { __appMongo?: MongoClient };

/** The database named in the connection string, e.g. "app" in "mongodb+srv://host/app?x=1". */
function databaseName(uri: string): string | undefined {
  const name = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/.exec(uri)?.[1];
  return name ? decodeURIComponent(name) : undefined;
}

export function getClient(): MongoClient {
  cache.__appMongo ??= new MongoClient(process.env.MONGODB_URI ?? "");
  return cache.__appMongo;
}

/** The app's database: the one in MONGODB_URI, or "ragline", like the documents. */
export function getDb(): Db {
  return getClient().db(databaseName(process.env.MONGODB_URI ?? "") ?? "ragline");
}
