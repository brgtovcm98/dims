import { sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
  try {
    getDb().get(sql`select 1 as ok`);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
};
