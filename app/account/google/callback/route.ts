import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authorizationCodeGrant } from "openid-client";
import { account, startSession } from "../../store";
import { destination } from "../../navigation";
import { resolveGoogleAccount } from "../../../database/google-accounts";
import { googleClient, googleSettings, type GoogleAttempt } from "../provider";

export async function GET(request: Request) {
  const settings = googleSettings();
  const requestUrl = new URL(request.url);
  const context = new URLSearchParams({ mode: "signin" });
  function finish(error?: string, next = context) {
    return NextResponse.redirect(new URL(destination(next, error), settings?.redirectUri ?? requestUrl), {
      status: 303,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  }
  if (!settings) return finish("Google sign-in is unavailable.");

  const jar = await cookies();
  const cookie = jar.get(settings.cookie)?.value;
  const expired = "Google sign-in expired. Start again from Ante.";
  if (!cookie) return finish(expired);

  let attempt: GoogleAttempt;
  try {
    attempt = JSON.parse(cookie);
    if (!attempt.state || requestUrl.searchParams.get("state") !== attempt.state ||
        !attempt.nonce || !attempt.verifier || !Number.isFinite(attempt.expires) || attempt.expires <= Date.now())
      return finish(expired);
  } catch {
    return finish(expired);
  }
  jar.set(settings.cookie, "", {
    httpOnly: true, secure: settings.secure, sameSite: "lax", path: "/", maxAge: 0,
  });

  const next = new URLSearchParams(attempt.context);
  if (requestUrl.searchParams.has("error")) return finish("Google sign-in was canceled or denied.", next);

  try {
    const user = await account();
    if ((user?.id ?? null) !== attempt.linkUserId) return finish("Your session changed. Try again.", next);
    const callback = new URL(settings.redirectUri);
    callback.search = requestUrl.search;
    const tokens = await authorizationCodeGrant(googleClient(settings), callback, {
      expectedState: attempt.state,
      expectedNonce: attempt.nonce,
      pkceCodeVerifier: attempt.verifier,
      idTokenExpected: true,
    });
    const identity = tokens.claims();
    if (typeof identity?.sub !== "string" || !identity.sub || identity.sub.includes("\0") ||
        identity.email_verified !== true || typeof identity.email !== "string" ||
        !identity.email.trim() || identity.email.length > 254 || identity.email.includes("\0"))
      return finish("Choose a Google account with a verified email address.", next);

    const result = await resolveGoogleAccount({ subject: identity.sub, email: identity.email }, attempt.linkUserId);
    if ("error" in result) return finish(result.error, next);
    if (!user) await startSession(result.userId);
    return finish(undefined, next);
  } catch {
    return finish("Could not complete Google sign-in. Try again.", next);
  }
}
