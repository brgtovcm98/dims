import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL } from '../../shared/limits.js';
import { pullQuerySchema } from '../../shared/schema/sync.js';
import { createHttpTransport } from './http.js';

describe('http pull query contract', () => {
  it('omits an empty epoch on the first pull and sends a stored epoch', async () => {
    const urls: string[] = [];
    const transport = createHttpTransport(async (input) => {
      urls.push(String(input));
      return new Response(null, { status: 200 });
    });

    await transport.pull({ since: 0, epoch: '', protocol: SYNC_PROTOCOL, counts: false });
    await transport.pull({ since: 12, epoch: 'epoch-1', protocol: SYNC_PROTOCOL, counts: false });
    await transport.pull({
      since: 12,
      epoch: 'epoch-1',
      protocol: SYNC_PROTOCOL,
      counts: false,
      full_purge_seq: 345
    });

    const first = new URL(urls[0]!, 'http://localhost').searchParams;
    const second = new URL(urls[1]!, 'http://localhost').searchParams;
    const third = new URL(urls[2]!, 'http://localhost').searchParams;

    expect(first.has('epoch')).toBe(false);
    expect(pullQuerySchema.parse(Object.fromEntries(first)).epoch).toBeUndefined();
    expect(second.get('epoch')).toBe('epoch-1');
    expect(pullQuerySchema.parse(Object.fromEntries(second)).epoch).toBe('epoch-1');
    expect(third.get('full_purge_seq')).toBe('345');
    expect(pullQuerySchema.parse(Object.fromEntries(third)).full_purge_seq).toBe(345);
  });
});
