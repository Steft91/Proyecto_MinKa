import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

export function createPrismaClient() {
  const url = process.env.REPUTATION_DATABASE_URL;
  if (!url) throw new Error("Falta REPUTATION_DATABASE_URL.");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
