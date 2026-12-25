import { TESTNET } from "@lumenix/stellar";
import { z } from "zod";

const schema = z.object({
  // Mainnet is out of scope: any other value stops the server at startup.
  NETWORK: z.literal("testnet").default("testnet"),
  STELLAR_RPC_URL: z.url({ protocol: /^https?$/ }).default(TESTNET.rpcUrl),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
