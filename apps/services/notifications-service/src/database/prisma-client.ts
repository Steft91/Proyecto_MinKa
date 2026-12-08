import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
export function createPrismaClient() {
  const url = process.env.NOTIFICATIONS_DATABASE_URL;
  if (!url) throw new Error("Falta NOTIFICATIONS_DATABASE_URL.");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
