import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Link } from "@astryxdesign/core/Link";
import { Stack } from "@astryxdesign/core/Stack";
import Image from "next/image";
import { authenticate, createPact, joinPact } from "./account/actions";
import { Credentials, InviteCode, PactFields, Submit } from "./account/form-controls";
import { startGoogle } from "./account/google/actions";
import { googleSettings } from "./account/google/provider";
import googleLogo from "./account/google/google-g.png";
import googleSignInButton from "./account/google/sign-in-button.png";
import Invite from "./account/invite";
import { isInviteToken } from "./account/navigation";
import { account, frequencies, type PactRecord } from "./account/store";
import { db } from "./database/postgres";
import { pactIdea } from "./landing/ideas";
import Landing from "./landing/landing";
import LandingMotion from "./landing/landing-motion";
import styles from "./landing/landing.module.css";
import Navigation from "./landing/navigation";

type SearchParams = Record<string, string | string[] | undefined>;
type Invitation = Pick<PactRecord, "activity" | "days" | "frequency" | "consequence">;

export default async function Home({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [params, user] = await Promise.all([searchParams, account()]);
  const googleEnabled = Boolean(googleSettings());
  const token = typeof params.invite === "string" ? params.invite : "";
  const flow = token
    ? "join"
    : params.flow === "create" || params.flow === "join"
      ? params.flow
      : "";
  const [linkedGoogle, inviteResult, pactResult] = await Promise.all([
    googleEnabled && user && !flow
      ? db().query("SELECT 1 FROM google_accounts WHERE user_id=$1", [user.id])
      : null,
    isInviteToken(token)
      ? db().query<Invitation>(
          "SELECT activity,days,frequency,consequence FROM pacts WHERE invite=$1",
          [token],
        )
      : null,
    user && !flow
      ? db().query<PactRecord>(
          `
          SELECT p.id,p.activity,p.days,p.frequency,p.consequence,p.code,p.invite
          FROM members m JOIN pacts p ON m.pact=p.id WHERE m.user_id=$1 ORDER BY p.id DESC
        `,
          [user.id],
        )
      : null,
  ]);

  const invited = inviteResult?.rows[0];
  const signin = params.mode === "signin";
  const landing = !user && !flow && !signin && params.mode !== "signup";
  const idea = flow === "create" ? pactIdea(params.idea) : undefined;
  const context = new URLSearchParams();
  if (flow) context.set("flow", flow);
  if (invited) context.set("invite", token);
  if (idea) context.set("idea", idea.slug);
  const switchMode = `/?${context.size ? context + "&" : ""}mode=${signin ? "signup" : "signin"}`;
  const contextFields = Array.from(context, ([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));

  function content() {
    if (landing) return <Landing />;
    if (token && !invited)
      return (
        <>
          <h1>Invite unavailable</h1>
          <p>Ask your friend for a new link or enter their four-digit code.</p>
          <Button label="Enter a code" href="/?flow=join" variant="primary" size="lg" />
        </>
      );

    if (!user) {
      const mode = signin ? "signin" : "signup";
      const googleForm = googleEnabled && (
        <form action={startGoogle}>
          {contextFields}
          <input type="hidden" name="mode" value={mode} />
          {signin ? (
            <button type="submit" className="google-signin-button">
              <Image src={googleSignInButton} alt="Sign in with Google" width={180} height={40} unoptimized />
            </button>
          ) : (
            <button type="submit" className="google-signup-button">
              <Image src={googleLogo} alt="" width={18} height={18} unoptimized />
              Sign up with Google
            </button>
          )}
        </form>
      );
      return (
        <>
          <h1>{signin ? "Sign in" : "Create your account"}</h1>
          <p>
            {invited ? (
              <>
                Your invitation to <strong>{invited.activity}</strong> will be ready when you sign
                in.
              </>
            ) : idea ? (
              <>
                You can customize <strong>{idea.activity}</strong> on the next screen.
              </>
            ) : flow === "create" ? (
              "Next, choose your pact settings."
            ) : flow === "join" ? (
              "Next, enter your friend’s four-digit invite code."
            ) : (
              "Access your pacts."
            )}
          </p>
          {!signin && googleForm}
          <form action={authenticate}>
            {contextFields}
            <input type="hidden" name="mode" value={mode} />
            <Credentials key={mode} signin={signin} />
            <Submit fullWidth label={signin ? "Sign in" : "Create account"} />
          </form>
          {signin && googleForm}
          <Link href={switchMode} isStandalone>
            {signin ? "Create an account" : "Already have an account? Sign in"}
          </Link>
        </>
      );
    }

    if (flow === "create")
      return (
        <>
          <h1>Create a pact</h1>
          <form action={createPact}>
            <PactFields key={idea?.slug} activity={idea?.activity} frequencies={frequencies} />
            <PactActions label="Create pact" />
          </form>
        </>
      );

    if (flow === "join")
      return (
        <>
          <h1>{invited ? `Join ${invited.activity}?` : "Join a pact"}</h1>
          {invited && <PactDescription pact={invited} />}
          <form action={joinPact}>
            {contextFields}
            {!invited && <InviteCode />}
            <PactActions label="Join pact" />
          </form>
        </>
      );

    const pacts = pactResult?.rows ?? [];
    return (
      <>
        <h1>My pacts</h1>
        <Stack
          direction="horizontal"
          align="center"
          gap={3}
          wrap="wrap"
          className={styles.accountActions}
        >
          <Button href="/?flow=create" label="Create a pact" variant="primary" />
          <Button href="/?flow=join" label="Join a pact" />
          <Link href="/pacts" isStandalone>
            Open workspace
          </Link>
        </Stack>
        {pacts.length === 0 && <p>Create a pact or join one with an invite from a friend.</p>}
        {linkedGoogle?.rowCount === 0 && (
          <form action={startGoogle}>
            <input type="hidden" name="link" value="true" />
            <Button type="submit" label="Link Google account" />
          </form>
        )}
        {pacts.map((pact) => (
          <article className="pact-row" key={pact.id}>
            <div>
              <h2>{pact.activity}</h2>
              <PactDescription pact={pact} />
              <p>
                Invite code <strong>{pact.code}</strong>
              </p>
            </div>
            <Invite token={pact.invite} />
          </article>
        ))}
      </>
    );
  }

  const page = (
    <div className={styles.site}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <Navigation signedIn={Boolean(user)} signin={signin} switchMode={switchMode} />
      <main
        id="main-content"
        tabIndex={-1}
        className={
          landing ? styles.landing : `${styles.account} ${user && !flow ? "" : styles.entry}`
        }
      >
        {typeof params.error === "string" && params.error && (
          <Banner status="error" role="alert" className={styles.error} title={params.error} />
        )}
        {content()}
      </main>
    </div>
  );
  return landing ? <LandingMotion>{page}</LandingMotion> : page;
}

function PactDescription({ pact }: { pact: Invitation }) {
  return (
    <>
      <p>
        {pact.frequency} · {pact.days} {pact.days === 1 ? "day" : "days"}
      </p>
      {pact.consequence && <p>Missed check-in agreement: {pact.consequence}</p>}
    </>
  );
}

function PactActions({ label }: { label: string }) {
  return (
    <Stack direction="horizontal" gap={3} wrap="wrap">
      <Submit label={label} />
      <Button href="/" label="Cancel" size="lg" variant="ghost" />
    </Stack>
  );
}
