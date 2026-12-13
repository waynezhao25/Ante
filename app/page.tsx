import Image from "next/image";
import Brand from "./components/brand";
import { account, frequencies, type PactRecord } from "./account/store";
import { db } from "./database/postgres";
import { authenticate, createPact, joinPact, logout } from "./account/actions";
import { isInviteToken } from "./account/navigation";
import Invite from "./account/invite";
import { startGoogle } from "./account/google/actions";
import { googleSettings } from "./account/google/provider";
import googleLogo from "./account/google/google-g.png";
import googleSignInButton from "./account/google/sign-in-button.png";

export default async function Home({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const user=await account();
  const googleEnabled = Boolean(googleSettings());
  const token=typeof params.invite==="string" ? params.invite : "";
  const flow=token ? "join" : params.flow==="create" || params.flow==="join" ? params.flow : "";
  const [linkedGoogle, inviteResult, pactResult] = await Promise.all([
    googleEnabled && user ? db().query("SELECT 1 FROM google_accounts WHERE user_id=$1", [user.id]) : null,
    isInviteToken(token) ? db().query<Pick<PactRecord, "activity" | "days" | "frequency" | "consequence">>(
      "SELECT activity,days,frequency,consequence FROM pacts WHERE invite=$1", [token],
    ) : null,
    user && !flow ? db().query<PactRecord>(`
      SELECT p.id,p.activity,p.days,p.frequency,p.consequence,p.code,p.invite
      FROM members m JOIN pacts p ON m.pact=p.id WHERE m.user_id=$1 ORDER BY p.id DESC
    `, [user.id]) : null,
  ]);
  const canLinkGoogle = linkedGoogle?.rowCount === 0;
  const invited = inviteResult?.rows[0];
  const pacts = pactResult?.rows ?? [];
  const signin=params.mode==="signin";
  const context=new URLSearchParams();
  if(flow) context.set("flow",flow);
  if(token) context.set("invite",token);
  const contextFields=<><input type="hidden" name="flow" value={flow}/><input type="hidden" name="invite" value={token}/></>;
  const googleForm = googleEnabled && <form action={startGoogle}>
    {contextFields}
    <input type="hidden" name="mode" value={signin ? "signin" : "signup"} />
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
  </form>;
  const choices=<div className="account-actions"><a className="button primary" href="/?flow=create">Create a pact</a><a className="button secondary" href="/?flow=join">Join a pact</a></div>;
  return <main className="account-shell">
    <header><Brand />
    {user ? <form action={logout}><button className="button secondary">Sign out</button></form> : <a href={`/?${context}&mode=signin`}>Sign in</a>}</header>
    {typeof params.error==="string" && <p className="form-error" role="alert">{params.error}</p>}
    {token && !invited ? <><h1>Invite unavailable</h1><p>Ask your friend for a new link or enter their four-digit code.</p><a href="/?flow=join">Enter a code</a></> :
    !user && (flow || signin || params.mode==="signup") ? <>
      <h1>{signin ? "Sign in" : "Create your account"}</h1>
      <p>{invited ? `Your invitation to ${invited.activity} will be ready after you sign in.` : flow==="create" ? "Next, choose your pact settings." : flow==="join" ? "Next, enter your friend’s four-digit invite code." : "Access your pacts."}</p>
      {!signin && googleForm}
      <form action={authenticate}>{contextFields}<input type="hidden" name="mode" value={signin?"signin":"signup"}/>
        <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254}/></label>
        <label>Password<input name="password" type="password" autoComplete={signin?"current-password":"new-password"} required minLength={10} maxLength={128}/></label>
        {!signin && <small>Use at least 10 characters.</small>}
        <button className="button primary">{signin?"Sign in":"Create account"}</button>
      </form>
      {signin && googleForm}
      <a href={`/?${context}&mode=${signin?"signup":"signin"}`}>{signin?"Create an account":"Already have an account? Sign in"}</a>
    </> : !user ? <section className="onboarding">
      <div className="onboarding-copy">
        <h1>Bet on your habits.</h1>
        <p>Pick a habit with friends, share your progress, and hold each other accountable.</p>
        {choices}
      </div>
      <figure className="practice-diagram">
        <figcaption>
          <h2>Practice for your next coding interview.</h2>
          <p>An example pact with a friend: solve one LeetCode problem a day for four weeks.</p>
        </figcaption>
        <div className="practice-comparison" role="img" aria-label="Example practice over four weeks: 3 days before Ante and 26 days after Ante.">
          <div className="practice-phase" aria-hidden="true">
            <strong className="phase-before">Before Ante</strong>
            <strong className="phase-after">After Ante</strong>
          </div>
          <div className="practice-calendar" aria-hidden="true">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => <span key={day}>{day}</span>)}
            {["ABAANAA", "AAABAAA", "AAAAANA", "AABAAAA"].join("").split("").map((day, index) =>
              <i key={index} data-practice={day === "B" ? "baseline" : day === "A" ? "added" : "missed"} style={{ animationDelay: `${index * 110}ms` }} />
            )}
          </div>
          <p className="practice-summary">3 practice days before · 26 after</p>
        </div>
        <div className="practice-legend">
          <span><i data-solved="true" />Problem solved</span>
          <span><i />No practice</span>
        </div>
      </figure>
    </section> :
    flow==="create" ? <><h1>Create a pact</h1><form action={createPact}>
      <label>Activity<input name="activity" required maxLength={80} placeholder="e.g. Solve a LeetCode problem"/></label>
      <label>Length in days<input name="days" type="number" min={1} max={365} defaultValue={30} required/></label>
      <label>Schedule<select name="frequency">{frequencies.map(f=><option key={f}>{f}</option>)}</select></label>
      <p className="form-note pact-setup-timing">Submit one proof before midnight Pacific time on each scheduled day. Reviews can arrive within 24 hours after midnight.</p>
      <label>Missed check-in agreement (optional)<input name="consequence" maxLength={180} placeholder="e.g. Schedule a catch-up session"/></label>
      <div className="account-actions"><button className="button primary">Create pact</button><a href="/">Cancel</a></div>
    </form></> : flow==="join" ? <><h1>{invited ? `Join ${invited.activity}?` : "Join a pact"}</h1>
      {invited && <><p>{invited.frequency} · {invited.days} days</p>{invited.consequence && <p>Missed check-in agreement: {invited.consequence}</p>}</>}
      <form action={joinPact}>{contextFields}{!invited && <label>Four-digit invite code<input name="code" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required placeholder="0000"/></label>}
        <div className="account-actions"><button className="button primary">Join pact</button><a href="/">Cancel</a></div></form></> :
    <><h1>My pacts</h1>{choices}<a href="/pacts">Open workspace</a>{pacts.length===0 && <p>Create a pact or join one with an invite from a friend.</p>}
      {canLinkGoogle && <form action={startGoogle}>
        <input type="hidden" name="link" value="true" />
        <button className="button secondary">Link Google account</button>
      </form>}
      {pacts.map(p=><article className="pact-row" key={p.id}><div><h2>{p.activity}</h2><p>{p.frequency} · {p.days} days</p>{p.consequence && <p>Missed check-in agreement: {p.consequence}</p>}<p>Invite code <strong>{p.code}</strong></p></div><Invite token={p.invite}/></article>)}
    </>}
  </main>;
}
