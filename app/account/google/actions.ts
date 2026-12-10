"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  buildAuthorizationUrl, calculatePKCECodeChallenge, randomNonce, randomPKCECodeVerifier, randomState,
} from "openid-client";
import { account } from "../store";
import { accountContext, destination } from "../navigation";
import { googleClient, googleSettings, type GoogleAttempt } from "./provider";

export async function startGoogle(data: FormData) {
  const context = accountContext(data);
  if (!context.has("mode")) context.set("mode", "signin");
  const settings = googleSettings();
  if (!settings) redirect(destination(context, "Google sign-in is unavailable. Use email and password."));

  const user = await account();
  if ((data.get("link") === "true") !== Boolean(user))
    redirect(destination(context, "Your session changed. Try again."));

  const ttl = 10 * 60;
  const attempt: GoogleAttempt = {
    state: randomState(),
    nonce: randomNonce(),
    verifier: randomPKCECodeVerifier(),
    context: context.toString(),
    linkUserId: user?.id ?? null,
    expires: Date.now() + ttl * 1000,
  };
  const url = buildAuthorizationUrl(googleClient(settings), {
    redirect_uri: settings.redirectUri.href,
    scope: "openid email",
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: await calculatePKCECodeChallenge(attempt.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });

  (await cookies()).set(settings.cookie, JSON.stringify(attempt), {
    httpOnly: true, secure: settings.secure, sameSite: "lax", path: "/", maxAge: ttl,
  });
  redirect(url.href);
}
