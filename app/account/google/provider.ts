import "server-only";
import { Configuration, enableNonRepudiationChecks } from "openid-client";

export function googleSettings() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI) return;

  const redirectUri = URL.parse(GOOGLE_REDIRECT_URI);
  if (!redirectUri || redirectUri.pathname !== "/account/google/callback" ||
      redirectUri.search || redirectUri.hash || redirectUri.username || redirectUri.password) return;
  const secure = redirectUri.protocol === "https:";
  const local = redirectUri.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(redirectUri.hostname);
  if (!secure && !local) return;

  return {
    id: GOOGLE_CLIENT_ID,
    secret: GOOGLE_CLIENT_SECRET,
    redirectUri,
    cookie: secure ? "__Host-lockedin_google" : "lockedin_google",
    secure,
  };
}

export function googleClient(settings: NonNullable<ReturnType<typeof googleSettings>>) {
  const client = new Configuration({
    issuer: "https://accounts.google.com",
    authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    token_endpoint: "https://oauth2.googleapis.com/token",
    jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
  }, settings.id, settings.secret);
  enableNonRepudiationChecks(client);
  return client;
}

export type GoogleAttempt = {
  state: string;
  nonce: string;
  verifier: string;
  context: string;
  linkUserId: number | null;
  expires: number;
};
