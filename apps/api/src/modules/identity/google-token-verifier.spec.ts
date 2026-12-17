import { UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleTokenVerifier } from './google-token-verifier.js';

afterEach(() => vi.unstubAllEnvs());

function verifier() {
  const subject = new GoogleTokenVerifier();
  const client = (subject as unknown as { client: { verifyIdToken: (...args: unknown[]) => unknown } }).client;
  const verifyIdToken = vi.spyOn(client, 'verifyIdToken');
  return { subject, verifyIdToken };
}

describe('GoogleTokenVerifier', () => {
  it('requiere audiencia configurada antes de verificar el token', async () => {
    // ARRANGE
    vi.stubEnv('GOOGLE_CLIENT_ID', ' ');
    const { subject, verifyIdToken } = verifier();

    // ACT + ASSERT
    await expect(subject.verify('id-token')).rejects.toThrow('GOOGLE_CLIENT_ID no está configurado.');
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('proyecta los claims verificados de Google', async () => {
    // ARRANGE
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id.apps.googleusercontent.com');
    const { subject, verifyIdToken } = verifier();
    verifyIdToken.mockResolvedValue({ getPayload: () => ({
      sub: 'google-subject', email: 'user@example.test', email_verified: true,
      name: 'Ana Pérez', given_name: 'Ana', family_name: 'Pérez', picture: 'https://example.test/photo',
      iss: 'https://accounts.google.com', aud: 'client-id.apps.googleusercontent.com', exp: 123,
    }) } as never);

    // ACT
    const claims = await subject.verify('verified-token');

    // ASSERT
    expect(verifyIdToken).toHaveBeenCalledWith({ idToken: 'verified-token', audience: 'client-id.apps.googleusercontent.com' });
    expect(claims).toMatchObject({ sub: 'google-subject', email: 'user@example.test', email_verified: true, given_name: 'Ana', family_name: 'Pérez' });
  });

  it('rechaza payloads sin subject, correo o verificación de correo', async () => {
    // ARRANGE
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');
    const { subject, verifyIdToken } = verifier();
    verifyIdToken.mockResolvedValue({ getPayload: () => ({ sub: 'subject', email: 'user@example.test', email_verified: false }) } as never);

    // ACT + ASSERT
    await expect(subject.verify('token')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('normaliza errores del proveedor como token inválido', async () => {
    // ARRANGE
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');
    const { subject, verifyIdToken } = verifier();
    verifyIdToken.mockRejectedValue(new Error('signature mismatch'));

    // ACT + ASSERT
    await expect(subject.verify('expired-token')).rejects.toThrow('Token de Google inválido o expirado.');
  });
});
