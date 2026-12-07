import { MongoClient } from "mongodb";
import { createApp } from "./app.js";

const mongoUri = process.env.MONGODB_URI;
if (!mongoUri) {
  throw new Error("MONGODB_URI must be configured");
}

const mongoClient = new MongoClient(mongoUri, {
  serverSelectionTimeoutMS: 5000
});

try {
  await mongoClient.connect();
  const app = createApp(mongoClient.db());
  const port = Number(process.env.PORT ?? 3002);
  const host = process.env.HOST ?? "0.0.0.0";

  await app.listen({ host, port });
  app.log.info({ host, port }, "Audit service listening");

  const shutdown = async () => {
    await app.close();
    await mongoClient.close();
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
} catch (error) {
  await mongoClient.close();
  throw error;
}
