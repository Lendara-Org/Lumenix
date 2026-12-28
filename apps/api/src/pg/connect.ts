import { ca } from "./ca.ts";
import postgres from "postgres";

export function connect(url: string) {
  const target = new URL(url);
  if (
    !target.hostname.endsWith(".pooler.supabase.com") ||
    !["postgresql:", "postgres:"].includes(target.protocol)
  )
    throw new Error("Expected Supabase pooler");
  target.search = "";
  return postgres(target.href, {
    max: 2,
    prepare: false,
    ssl: { ca, rejectUnauthorized: true },
    idle_timeout: 10,
    connect_timeout: 8,
    onnotice: () => undefined,
  });
}
