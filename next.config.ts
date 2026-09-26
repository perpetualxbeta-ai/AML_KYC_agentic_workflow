import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", "@prisma/adapter-pg", "pg", "genkit", "@genkit-ai/google-genai"],
};

export default nextConfig;
