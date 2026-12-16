import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { sha256HexOfText } from '../../../core/ids/sha256.js';
import { apiToken, auditLog } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { createBearerVerifier, verifyBearerToken } from '../../auth/bearer.js';
import type { ServiceContext } from '../context.js';
import { issue, list, revoke } from './index.js';

const NOW = 1_700_000_100_000;
let current: TestDatabase;
let ctx: ServiceContext;

afterEach(() => {
  current.cleanup();
});

function setup(): void {
  current = createTestDatabase(NOW - 100_000);
  ctx = { db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' };
}

describe('tokens service (E 2·4절)', () => {
  it('returns the raw token once, stores only its sha256 hash and audits issuance', async () => {
    setup();
    const issued = await issue(ctx, {
      name: '  Claude Code  ',
      scopes: ['read', 'write'],
      expiresAt: NOW + 60_000
    });

    expect(issued.name).toBe('Claude Code');
    expect(issued.token.length).toBeGreaterThan(30);
    expect(issued).toMatchObject({
      scopes: ['read', 'write'],
      created_at: NOW,
      expires_at: NOW + 60_000,
      last_used_at: null,
      revoked_at: null
    });

    const row = current.db.select().from(apiToken).where(eq(apiToken.id, issued.id)).get();
    expect(row?.tokenHash).toBe(await sha256HexOfText(issued.token));
    expect(row?.tokenHash).not.toBe(issued.token);
    expect(JSON.stringify(row)).not.toContain(issued.token);

    const audited = current.db.select().from(auditLog).all();
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({
      actor: 'ui',
      action: 'token_issue',
      targetIds: [issued.id]
    });
    expect(audited[0]!.summary).not.toContain(issued.token);
    expect(audited[0]!.summary).not.toContain(row!.tokenHash);

    const listed = list(ctx);
    expect(listed.tokens).toHaveLength(1);
    expect(Object.keys(listed.tokens[0]!)).not.toContain('token_hash');
    expect(JSON.stringify(listed)).not.toContain(issued.token);
  });

  it('validates name, scopes and expiry', async () => {
    setup();
    await expect(issue(ctx, { name: '   ', scopes: ['read'] })).rejects.toMatchObject({
      code: 'invalid_input',
      details: { reason: 'invalid_name' }
    });
    await expect(issue(ctx, { name: 'x', scopes: [] })).rejects.toMatchObject({
      code: 'invalid_input',
      details: { reason: 'invalid_scopes' }
    });
    await expect(issue(ctx, { name: 'x', scopes: ['admin'] })).rejects.toMatchObject({
      code: 'invalid_input',
      details: { reason: 'invalid_scopes' }
    });
    await expect(issue(ctx, { name: 'x', scopes: ['read', 'read'] })).rejects.toMatchObject({
      code: 'invalid_input',
      details: { reason: 'invalid_scopes' }
    });
    await expect(issue(ctx, { name: 'x', scopes: ['read'], expiresAt: NOW })).rejects.toMatchObject(
      { code: 'invalid_input', details: { reason: 'invalid_expires_at' } }
    );
  });

  it('updates last_used_at at most once per minute and rejects revoked tokens immediately', async () => {
    setup();
    const issued = await issue(ctx, { name: 'Claude', scopes: ['read', 'write'] });

    expect(await verifyBearerToken(current.db, issued.token, NOW + 100)).toMatchObject({
      tokenId: issued.id,
      scopes: ['read', 'write']
    });
    let row = current.db.select().from(apiToken).where(eq(apiToken.id, issued.id)).get();
    expect(row?.lastUsedAt).toBe(NOW + 100);

    await verifyBearerToken(current.db, issued.token, NOW + 30_000);
    row = current.db.select().from(apiToken).where(eq(apiToken.id, issued.id)).get();
    expect(row?.lastUsedAt).toBe(NOW + 100);

    await verifyBearerToken(current.db, issued.token, NOW + 60_100);
    row = current.db.select().from(apiToken).where(eq(apiToken.id, issued.id)).get();
    expect(row?.lastUsedAt).toBe(NOW + 60_100);

    const revoked = revoke({ ...ctx, now: NOW + 70_000 }, issued.id);
    expect(revoked.revoked_at).toBe(NOW + 70_000);
    expect(await verifyBearerToken(current.db, issued.token, NOW + 80_000)).toBeNull();

    const again = revoke({ ...ctx, now: NOW + 90_000 }, issued.id);
    expect(again.revoked_at).toBe(NOW + 70_000);
    const revokeAudits = current.db
      .select()
      .from(auditLog)
      .all()
      .filter((row) => row.action === 'token_revoke');
    expect(revokeAudits).toHaveLength(1);
  });

  it('rejects empty and expired bearer tokens and exposes expiry to the bearer verifier', async () => {
    setup();
    const issued = await issue(ctx, {
      name: 'Expiring',
      scopes: ['read'],
      expiresAt: NOW + 60_000
    });

    expect(await verifyBearerToken(current.db, '', NOW)).toBeNull();
    expect(await verifyBearerToken(current.db, 'unknown-token', NOW)).toBeNull();
    expect(await verifyBearerToken(current.db, issued.token, NOW + 60_000)).toBeNull();

    const verifier = createBearerVerifier(current.db, () => NOW);
    const request = new Request('http://localhost/mcp');
    expect(await verifier(request)).toBeUndefined();
    expect(await verifier(request, '')).toBeUndefined();
    expect(await verifier(request, issued.token)).toEqual({
      token: issued.token,
      clientId: issued.id,
      scopes: ['read'],
      expiresAt: Math.floor((NOW + 60_000) / 1000)
    });

    for (const expiresAt of [-1, 1.5, Number.NaN]) {
      await expect(
        issue(ctx, { name: 'Bad expiry', scopes: ['read'], expiresAt })
      ).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'invalid_expires_at' } });
    }
  });

  it('lists tokens newest first without hash and returns 404 for unknown revoke', async () => {
    setup();
    await issue({ ...ctx, now: NOW }, { name: 'one', scopes: ['read'] });
    await issue({ ...ctx, now: NOW + 1 }, { name: 'two', scopes: ['write'] });
    const listed = list({ ...ctx, now: NOW + 2 });
    expect(listed.tokens.map((token) => token.name)).toEqual(['two', 'one']);
    expect(() => revoke(ctx, 'missing')).toThrowError(
      expect.objectContaining({ code: 'not_found' })
    );
  });
});
