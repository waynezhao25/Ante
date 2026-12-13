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

The combined local build passed 21 regression tests. In Chrome with simulated S3, a 4.8 MB photo and the current camera and full-HD screen time-lapses uploaded directly, and a second pact account played and sought within the saved screen clip. Lost responses were retried with the same submission ID. Preview Neon records migrations through 007. A repeat migration run confirmed the cleanup column, index, and ledger.

The [stable protected S3 Preview](https://ante-preview-waynezhao25s-projects.vercel.app/) requires Vercel sign-in at both the home page and the Google callback. Repoint the Preview alias explicitly after a new deployment. The upload CORS rule includes the stable hostname. The `ante-vercel-preview-s3` role trusts only Ante Preview. Its sole permission policy grants `s3:GetObject` and `s3:PutObject` under `proofs/` in `s3-ante-bucket`. The bucket has all four Block Public Access settings enabled, ACLs disabled, default encryption, and a non-public policy. The policy requires create-only writes from the Preview role. An unsigned bucket listing returned `403`. S3 accepted upload requests from the exact Preview origin and rejected an unrelated origin.

The hosted Chrome check used synthetic accounts. A 4.8 MB photo and a 1920 × 1080 screen time-lapse went directly to S3, and Ante received metadata-sized requests. A second pact member opened the photo, played the video, and sought within it. S3 returned partial video bytes on a range request, rejected an unsigned read, and prevented reuse of the original upload link to overwrite the photo. An account outside the pact received `404` from the original proof URL.

This deployment sets `AWS_ROLE_ARN`, `ANTE_S3_BUCKET` and `ANTE_S3_REGION` as Preview runtime overrides. Use those overrides again for the next hosted test or set up Preview-only project variables before a routine redeploy. Add the exact new hostname to S3 CORS and rerun preflight. On Vercel, the app resolves the regional AWS endpoints for S3 and STS. The local mock storage test can still set endpoint overrides.

1. Keep S3 Block Public Access enabled. Give the Preview IAM role object read and write permissions only for `proofs/*`. The role uses Vercel OIDC to obtain temporary credentials. [Vercel OIDC for AWS](https://vercel.com/docs/oidc/aws)
2. Enforce conditional writes on the proof prefix. Require `If-None-Match: *` for those uploads. The app signs the header, file size, and content type and sends the browser a link valid for at most five minutes. [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html)
3. Add the protected Preview origin to the bucket CORS rule. Allow `PUT` with the `Content-Type` and `If-None-Match` headers. Verify the rule for the address used by the deployment under test. Recheck it when using a new generated hostname. [S3 preflight checks](https://docs.aws.amazon.com/AmazonS3/latest/userguide/testing-cors.html)
4. Apply migrations through 007 before deploying the S3-backed build. Test one new photo and video, including playback from a second pact account and denied access from an outsider. The app issues read links valid for 60 seconds. S3-backed proof uses peer review for the pilot.

## Clean up abandoned proof uploads

An upload can reach S3 before a user finishes saving it. The cleanup command claims only expired reservations whose object key has no saved `proof_media` reference. It waits 15 minutes past reservation expiry, checks up to 100 rows per pass, and makes claimed keys eligible again after one hour. This lets later passes retry failed deletions and catch PUT requests that finish late. The expired reservation stays in PostgreSQL so the old submission ID cannot create a fresh reservation. [S3 presigned URL expiry](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)

Apply migration 007 to the database paired with the proof bucket before deploying this version of Ante or running the cleanup command. Load its direct connection URL as `ANTE_PROOF_CLEANUP_DATABASE_URL`. Inspect the count without AWS credentials or database writes.

```sh
npm run proofs:cleanup
```

For object deletion, use AWS CLI v2 and a named AWS profile assuming the `ante-preview-proof-cleanup` role in the bucket owner's account. Limit the role's trust policy to the operator principal. Give it `s3:GetBucketVersioning` on `arn:aws:s3:::s3-ante-bucket` and `s3:DeleteObject` on `arn:aws:s3:::s3-ante-bucket/proofs/*`. The web app uses its separate OIDC role to read and create proof objects. Match the AWS bucket to the Preview database before running the command. [S3 delete permissions and versioning](https://docs.aws.amazon.com/AmazonS3/latest/API/API_DeleteObject.html)

```sh
export ANTE_PROOF_CLEANUP_BUCKET=s3-ante-bucket
export ANTE_PROOF_CLEANUP_REGION=us-east-2
export ANTE_PROOF_CLEANUP_BUCKET_OWNER="YOUR_AWS_ACCOUNT_ID"
export ANTE_PROOF_CLEANUP_AWS_PROFILE="YOUR_CLEANUP_PROFILE"
npm run proofs:cleanup -- --apply
```

Replace the two placeholders with your account ID and AWS profile. The command checks the assumed role, bucket owner, and versioning state before claiming anything. It requires a bucket that has never had versioning enabled because a normal delete in a versioned bucket can retain older bytes. Run an hourly pass to catch late arrivals. If a pass claims the full batch of 100, additional passes can process the waiting reservations sooner. [S3 multi-object delete](https://docs.aws.amazon.com/cli/latest/reference/s3api/delete-objects.html)

The hosted rollout verified the dedicated cleanup role by giving its test session permission to delete exactly one synthetic object key. The dry run made zero changes. Cleanup used a disposable local PostgreSQL schema, deleted that object from S3, preserved the four controls, and left zero eligible reservations for the next dry run.

## Verify the hosted flow

The current protected Preview passed the two-account flow in Chrome at a 390 px touch viewport. Two synthetic users signed up with email and joined a private pact. A simulated permission denial showed recovery guidance. A blank clip made no upload request. Record again kept the title and note, and the visible replacement uploaded directly to S3. The second pact member played, sought, and approved the proof. Both accounts saw the recorded approval and feedback after reload.

Google sign-in appeared on the sign-in and signup forms. Ante sent the exact stable callback with state, a nonce, and S256 PKCE. The callback rejected the wrong state and replay and returned a canceled attempt to signup with its invite context. The Google authorization server accepts the registered Preview callback. A real Google sign-up with a previously unused email and physical-phone capture remain pilot checks.

Ante checks camera and screen time-lapses for visible detail before creating the video preview or starting an upload. It samples across the recording and asks for a retake when nearly every sampled frame is featureless. The upload finalizer independently samples the video from private S3 before accepting it. If the decoder is unavailable, the draft can be retried. Local development uses FFmpeg on `PATH`; `ANTE_PROOF_FFMPEG_PATH` can specify a different executable. The Linux x64 build bundles FFmpeg with the pact page's upload action.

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
