import { and, eq, or, sql, lte, gt, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "@/lib/db/schema";
import { localGpuLeases } from "@/lib/db/schema";

/** One database lease shared by all application processes. External programs are not fenced. */
export function createLocalGpuRepository<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>) {
  const resource = eq(localGpuLeases.resource, "personal-gpu");
  return {
    async acquire(holder: string, imageJobId: string | null = null, now = new Date(), durationMs = 60000) {
      const rows = await db.update(localGpuLeases).set({ holder, expiresAt: new Date(now.getTime() + durationMs) }).where(and(resource,
        or(isNull(localGpuLeases.holder), eq(localGpuLeases.holder, holder), lte(localGpuLeases.expiresAt, now)),
        // An image may outlive a crashed executor's lease. Never overlap it with Chat or a second job.
        sql`NOT EXISTS (SELECT 1 FROM image_jobs WHERE status IN ('submitting','running','storing','submission_unknown','attention_required') AND (${imageJobId}::uuid IS NULL OR id <> ${imageJobId}::uuid))`,
      )).returning();
      return rows.length === 1;
    },
    async renew(holder: string, now = new Date(), durationMs = 60000) {
      return (await db.update(localGpuLeases).set({ expiresAt: new Date(now.getTime() + durationMs) }).where(and(resource, eq(localGpuLeases.holder, holder), gt(localGpuLeases.expiresAt, now))).returning()).length === 1;
    },
    async release(holder: string) { await db.update(localGpuLeases).set({ holder: null, expiresAt: new Date(0) }).where(and(resource, eq(localGpuLeases.holder, holder))); },
  };
}
