import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "../generated/prisma/client.js";

export function createPrismaClient() {
  config({ path: fileURLToPath(new URL("../../../../../.env", import.meta.url)), quiet: true });
  const url = process.env.NOTIFICATIONS_DATABASE_URL;
  if (!url) throw new Error("Falta NOTIFICATIONS_DATABASE_URL.");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
