import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "../generated/prisma/client.js";

export function createPrismaClient(): PrismaClient {
  config({
    path: fileURLToPath(new URL("../../../../../.env", import.meta.url)),
    quiet: true,
  });
  const connectionString = process.env.REGISTRATION_DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "REGISTRATION_DATABASE_URL es obligatoria para registration-service.",
    );
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}
