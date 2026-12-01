import postgres from "npm:postgres@3.4.9";
import { createSnapshotHandler } from "./handler.mjs";

const databaseUrl = Deno.env.get("SUPABASE_DB_URL");
const token = Deno.env.get("OMNI_CONTROLS_RELAY_TOKEN");
let client: ReturnType<typeof postgres> | undefined;
const sql = {
  begin: (run: (transaction: postgres.TransactionSql) => Promise<unknown>) => {
    if (!databaseUrl) throw new Error("Database URL unavailable");
    client ??= postgres(databaseUrl, {
      max: 1,
      prepare: false,
      fetch_types: false,
      connect_timeout: 2,
      idle_timeout: 20,
    });
    return client.begin(run);
  },
};
const handler = createSnapshotHandler({ token, sql });

Deno.serve(handler);
