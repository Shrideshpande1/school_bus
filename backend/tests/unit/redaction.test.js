/**
 * Redaction.
 *
 * docs/SECURITY.md lists what must never be logged. These tests assert the list
 * is actually enforced, including for fields nested inside a request body and
 * for names nobody thought of when the allowlist was written.
 */
import { describe, it, expect } from 'vitest';
import { redact, safePayload, isSensitiveKey, REDACTED } from '../../src/utils/redact.js';

describe('redact', () => {
  it('removes every credential named in docs/SECURITY.md', () => {
    const payload = {
      password: 'hunter2',
      token: 'eyJhbGciOi.secret',
      authorization: 'Bearer abc123',
      cookie: 'sb_rt=xyz',
      otp: '483927',
      apiKey: 'sk_live_abcdef',
      secret: 'shh',
      refreshToken: 'rt_abc',
      accessToken: 'at_abc',
      idToken: 'google-id-token',
      clientSecret: 'cs_abc',
      cardNumber: '4111111111111111',
      cvv: '123',
    };

    const out = redact(payload);

    for (const key of Object.keys(payload)) {
      expect(out[key], `${key} must be redacted`).toBe(REDACTED);
    }
    expect(JSON.stringify(out)).not.toContain('hunter2');
    expect(JSON.stringify(out)).not.toContain('sk_live_abcdef');
  });

  it('matches case and separator variations', () => {
    const out = redact({
      PASSWORD: 'a',
      Password_Hash: 'b',
      'refresh-token': 'c',
      API_KEY: 'd',
      userPassword: 'e',
    });

    expect(Object.values(out).every((v) => v === REDACTED)).toBe(true);
  });

  it('redacts credentials nested deep inside a payload', () => {
    const out = redact({
      user: { profile: { name: 'Aarav', auth: { password: 'hunter2' } } },
      devices: [{ id: 'd1', token: 'secret-token' }],
    });

    expect(out.user.profile.name).toBe('Aarav');
    expect(out.user.profile.auth).toBe(REDACTED);
    expect(out.devices[0].token).toBe(REDACTED);
    expect(out.devices[0].id).toBe('d1');
    expect(JSON.stringify(out)).not.toContain('hunter2');
    expect(JSON.stringify(out)).not.toContain('secret-token');
  });

  /** A container named like a credential is redacted whole, not walked into. */
  it('redacts an entire object whose own key is sensitive', () => {
    const out = redact({ credentials: { username: 'ops', password: 'hunter2' } });

    expect(out.credentials).toBe(REDACTED);
    expect(JSON.stringify(out)).not.toContain('hunter2');
  });

  it('keeps the operational fields support staff actually need', () => {
    const out = redact({
      busId: 'BUS-7F3K9Q',
      studentId: 'STU-8M2XT4',
      stopId: 'STP-2JK4LM',
      tripId: 'TRIP-20261002-0007',
      eventType: 'ONBOARD',
      lat: 18.4088,
      lng: 76.5604,
    });

    expect(out.busId).toBe('BUS-7F3K9Q');
    expect(out.eventType).toBe('ONBOARD');
    expect(out.lat).toBe(18.4088);
  });

  /**
   * Child-sensitive fields are reduced to a marker rather than removed, so an
   * operator can see that a value was supplied without reading it.
   */
  it('reduces child-sensitive fields to a presence marker', () => {
    const out = redact({ medicalNotes: 'severe peanut allergy', homeAddress: '12 Market Rd' });

    expect(out.medicalNotes).toBe('[PRESENT]');
    expect(out.medicalNotes).not.toContain('peanut');
    expect(out.homeAddress).toBe('[PRESENT]');
  });

  it('does not mutate the original object', () => {
    const original = { password: 'hunter2', name: 'Aarav' };
    redact(original);

    expect(original.password).toBe('hunter2');
  });

  it('caps depth, array length and string length so a huge payload cannot bloat the log store', () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: 'too deep' } } } } } } };
    expect(JSON.stringify(redact(deep))).toContain('[Object]');

    const long = redact({ items: Array.from({ length: 100 }, (_, i) => i) });
    expect(long.items.length).toBeLessThanOrEqual(26);
    expect(String(long.items.at(-1))).toContain('more');

    const bigString = redact({ note: 'x'.repeat(5000) });
    expect(bigString.note.length).toBeLessThan(5000);
    expect(bigString.note).toContain('truncated');
  });

  it('handles the values that break naive implementations', () => {
    expect(redact(null)).toBeNull();
    expect(redact(undefined)).toBeUndefined();
    expect(redact(42)).toBe(42);
    expect(redact(false)).toBe(false);
    expect(safePayload(undefined)).toBeUndefined();

    const d = new Date('2026-10-02T07:42:00Z');
    expect(redact({ at: d }).at).toBe(d.toISOString());
    expect(redact({ blob: Buffer.from('abc') }).blob).toContain('Buffer');
  });

  it('recognises sensitive key names', () => {
    for (const key of [
      'password', 'X-Api-Key', 'refresh-token', 'refresh_token', 'clientSecret',
      'auth', 'otp', 'passwordHash', 'googleIdToken', 'webhook.secret',
    ]) {
      expect(isSensitiveKey(key), `${key} should be sensitive`).toBe(true);
    }
  });

  /**
   * Over-redaction is its own failure. This product stores an *authorized
   * pickup person* on every student; hiding that field would conceal exactly
   * the record a school needs when investigating who collected a child.
   */
  it('does not redact innocent fields that merely contain a sensitive substring', () => {
    for (const key of [
      'authorized',
      'authorizedPickupPerson',
      'authorizedBy',
      'authorName',
      'monkey',
      'spin',
      'shipping',
      'keyStage',
      'tokenizer',
      'busRegistrationNumber',
      'studentName',
      'pickupStopId',
    ]) {
      expect(isSensitiveKey(key), `${key} should NOT be sensitive`).toBe(false);
    }
  });

  it('keeps an authorized-pickup record readable while redacting a credential beside it', () => {
    const out = redact({
      authorizedPickupPerson: { name: 'Rahul Deshmukh', relationship: 'Uncle' },
      pickupOtp: '483927',
    });

    expect(out.authorizedPickupPerson.name).toBe('Rahul Deshmukh');
    expect(out.pickupOtp).toBe(REDACTED);
  });
});
