# Vercel setup for the Ante pilot

The first hosted test uses a Vercel preview, a fresh managed PostgreSQL database, and private file storage for proof. Use synthetic accounts and proof for the setup checks.

The [protected PostgreSQL preview](https://ante-plmweo57s-waynezhao25s-projects.vercel.app/) runs revision `aa713c6` with the Neon Free `ante-preview` database. The pooled connection and migrations through 006 were verified. Two synthetic accounts signed up, joined the same pact, and retained membership after signing back in. That deployment verified the database and invite flow before S3 was enabled.

## Prepare the preview

1. Use the [Ante project in Vercel](https://vercel.com/waynezhao25s-projects/ante) and the [Ante GitHub repository](https://github.com/waynezhao25/Ante). The project uses Next.js, Node.js 22.x, and Vercel Authentication for deployment URLs. For a new project, the CLI requires a Production target for the first deployment. Its `--skip-domain` option leaves the public domain unassigned. Verify that the generated test URL requires Vercel sign-in before entering any test data. [Vercel CLI deploy options](https://vercel.com/docs/cli/deploy) · [Deployment Protection](https://vercel.com/docs/deployment-protection) · [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
2. Start the protected test with a fresh Neon Free PostgreSQL database in the `iad1` region. Connect it to Ante’s **Preview** environment. Ante uses its own sign-in, so leave Neon Auth disabled if the setup offers it. Use a single test database and leave automatic branching off for this test. The integration supplies a pooled `DATABASE_URL` for Ante and a direct `DATABASE_URL_UNPOOLED` for migrations. [Neon integration setup](https://neon.com/docs/guides/vercel-managed-integration)
3. Set these server-side variables in the Vercel **Preview** environment. Deploy or redeploy after changing them. [Vercel environment variables](https://vercel.com/docs/environment-variables)

| Variable | Value for the hosted test |
|---|---|
| `DATABASE_URL` | Hosted PostgreSQL connection URL with the provider’s TLS settings |
| `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` | Credentials for the hosted web OAuth client, when testing Google sign-in |
| `GOOGLE_REDIRECT_URI` | `https://ante-preview-waynezhao25s-projects.vercel.app/account/google/callback`. Add this exact authorized redirect URI in Google Cloud. [Google redirect URI rules](https://developers.google.com/identity/openid-connect/openid-connect) |
| `ANTE_PROOF_AI_ENABLED` | `0` for the peer-review test |
| `AWS_ROLE_ARN` | ARN of the IAM role that trusts the Ante Vercel Preview identity |
| `ANTE_S3_BUCKET` | `s3-ante-bucket` |
| `ANTE_S3_REGION` | `us-east-2` |

Email sign-up works with `DATABASE_URL` alone. Open the [stable protected Preview](https://ante-preview-waynezhao25s-projects.vercel.app/) before starting Google sign-in so the host-only state cookie reaches the callback. The three Google variables are set for Preview. Google accepts the stable callback configured in the existing web client. The Create account form offers Sign up with Google for new accounts. Existing email-and-password accounts can link Google from My pacts after signing in. Retain the localhost callback for development. Keep database and OAuth secrets in the provider’s settings or your local secret manager.

Preview variables apply to a new Preview deployment. The initial Production-labeled deployment keeps its own environment. Before inviting users, size the database connection limit for the number of app instances and verify that a backup can be restored into a separate database.

## Apply database migrations

From a checkout of the revision being deployed, use Node.js 22.16 or newer and run:

```sh
npm ci
DATABASE_URL="${ANTE_MIGRATION_DATABASE_URL:?Load the preview database migration URL first}" npm run db:migrate
```

Load `ANTE_MIGRATION_DATABASE_URL` into your shell from the preview database provider before running the command. Check that the host and database match the preview. The command should print `PostgreSQL migrations are up to date.` Run it a second time to verify it succeeds with the existing schema. If a migration fails, check the database and credentials before deploying code that uses the new tables.

## Prepare private proof storage

The combined local build passed 21 regression tests. In Chrome with simulated S3, a 4.8 MB photo and the current camera and full-HD screen time-lapses uploaded directly, and a second pact account played and sought within the saved screen clip. Lost responses were retried with the same submission ID. Migration 006 is recorded in both the local app database and Preview Neon.

The [stable protected S3 Preview](https://ante-preview-waynezhao25s-projects.vercel.app/) requires Vercel sign-in at both the home page and the Google callback. Repoint the Preview alias explicitly after a new deployment. The upload CORS rule includes the stable hostname. The `ante-vercel-preview-s3` role trusts only Ante Preview. Its sole permission policy grants `s3:GetObject` and `s3:PutObject` under `proofs/` in `s3-ante-bucket`. The bucket has all four Block Public Access settings enabled, ACLs disabled, default encryption, and a non-public policy. The policy requires create-only writes from the Preview role. An unsigned bucket listing returned `403`. S3 accepted upload requests from the exact Preview origin and rejected an unrelated origin.

The hosted Chrome check used synthetic accounts. A 4.8 MB photo and a 1920 × 1080 screen time-lapse went directly to S3, and Ante received metadata-sized requests. A second pact member opened the photo, played the video, and sought within it. S3 returned partial video bytes on a range request, rejected an unsigned read, and prevented reuse of the original upload link to overwrite the photo. An account outside the pact received `404` from the original proof URL.

This deployment sets `AWS_ROLE_ARN`, `ANTE_S3_BUCKET` and `ANTE_S3_REGION` as Preview runtime overrides. Use those overrides again for the next hosted test or set up Preview-only project variables before a routine redeploy. Add the exact new hostname to S3 CORS and rerun preflight. On Vercel, the app resolves the regional AWS endpoints for S3 and STS. The local mock storage test can still set endpoint overrides.

1. Keep S3 Block Public Access enabled. Give the Preview IAM role object read and write permissions only for `proofs/*`. The role uses Vercel OIDC to obtain temporary credentials. [Vercel OIDC for AWS](https://vercel.com/docs/oidc/aws)
2. Enforce conditional writes on the proof prefix. Require `If-None-Match: *` for those uploads. The app signs the header, file size, and content type and sends the browser a link valid for at most five minutes. [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html)
3. Add the protected Preview origin to the bucket CORS rule. Allow `PUT` with the `Content-Type` and `If-None-Match` headers. Verify the rule for the address used by the deployment under test. Recheck it when using a new generated hostname. [S3 preflight checks](https://docs.aws.amazon.com/AmazonS3/latest/userguide/testing-cors.html)
4. Apply migration 006 before deploying the S3-backed build. Test one new photo and video, including playback from a second pact account and denied access from an outsider. The app issues read links valid for 60 seconds. S3-backed proof uses peer review for the pilot.
5. Review expired upload reservations with a separate operator role. Check each key against accepted `proof_media` records before removing an unreferenced object. An upload started before expiration can complete afterward. Recheck expired keys on a later pass to catch late arrivals.

## Verify the hosted flow

Google sign-in appeared on the sign-in and signup forms. Ante sent the exact stable callback with state, a nonce, and S256 PKCE. The callback rejected the wrong state and replay and returned a canceled attempt to signup with its invite context. The Google authorization server accepts the registered Preview callback. A real Google sign-up with a previously unused email and physical-phone capture remain pilot checks.

A proof posted to a profile starts **Private**. Setting the profile post to **Public** lets a visitor outside the pact view the same attachment through Ante without changing the S3 permissions. Ante checks the post visibility before issuing a signed playback URL. Pact membership still controls access to the original proof, and the profile view omits the pact name for outsiders. [S3 presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)

The protected Preview passed this flow with a synthetic video. An outsider played the public post, while an unsigned S3 request and the original pact URL both denied access. Switching back to **Private** blocked new outsider requests immediately. S3 rejected the previously issued link after its 60-second expiry. A pact member retained access to the original proof.

Start with a new account, create a private pact, and join from a second account using the invite. A new pact’s first scheduled check-in starts on its first full day in the pact’s timezone. Use a pact already on a scheduled day when checking streak credit.

| Check | Expected result |
|---|---|
| Open `/pacts` with an expired session in the test environment | Ante redirects to sign-in. The original proof attachment URL returns `404` and a review attempt has no effect. |
| Open the proof as a third account outside the pact | The pact and submissions are absent from the workspace. The original attachment URL returns `404`, and the account cannot review it. |
| Retry the same proof submission after a lost response | The original submission appears once in history. A later approval earns at most one completed check-in for that scheduled day. Replay the request with the same submission ID. |
| Capture a photo and time-lapse on a physical phone, then review from the second account | Each attachment opens in submission history. The video plays, feedback is visible, and the author cannot review their own proof. |
| Make a profile post public, then change it back to private | A visitor can open the public post while it is public. Switching it to **Private** immediately blocks new outsider requests. Previously issued S3 links expire within 60 seconds. Pact members retain access to the original proof. |
| Reload after a redeploy | The pact, proof, and reviews still appear. |

Local development can store media in PostgreSQL. Hosted proof files go from the browser to S3, and Ante verifies the stored file before accepting the check-in. Run the remaining pilot checks on the protected Preview with synthetic proof. See the [pilot design constraints](pilot-design-constraints.md#1-proof-uploads-and-playback) for file size, access, and retry requirements.
