import { Injectable, UnauthorizedException } from "@nestjs/common";
import { OAuth2Client } from "google-auth-library";

export type GoogleClaims = {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  given_name?: string;
  family_name?: string;
};

@Injectable()
export class GoogleTokenVerifier {
  private readonly client = new OAuth2Client();
  async verify(idToken: string): Promise<GoogleClaims> {
    const audience = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!audience) throw new Error("GOOGLE_CLIENT_ID no está configurado.");
    try {
      const payload = (
        await this.client.verifyIdToken({ idToken, audience })
      ).getPayload();
      if (!payload?.sub || !payload.email || !payload.email_verified)
        throw new UnauthorizedException(
          "La cuenta de Google no está verificada.",
        );
      return {
        sub: payload.sub,
        email: payload.email,
        email_verified: payload.email_verified,
        name: payload.name,
        given_name: payload.given_name,
        family_name: payload.family_name,
      };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException("Token de Google inválido o expirado.");
    }
  }
}
