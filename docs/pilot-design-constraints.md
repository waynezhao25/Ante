# Ante pilot design constraints

Before inviting users, run the pilot on one Next.js app with managed PostgreSQL and private object storage. PostgreSQL holds accounts, pacts, proof metadata, reviews, and post visibility. Object storage holds the photo and video files. These constraints build on the [pre-infrastructure workflow](superpowers/plans/2026-12-10-pre-infrastructure.md).

## 1. Proof uploads and playback

- Ante authorizes each upload. The browser sends the file directly to private object storage, then asks Ante to finalize the proof and associate it with the pact.
- Verify the uploaded file’s size and format before making it available. A retry of the same submission must produce one proof, even when the first attempt reached the server and the response was lost.
- Check the host’s request and response limits against the current 12 MiB video limit. For example, Vercel Functions have a 4.5 MB payload limit, so direct upload and playback avoid routing the video bytes through a function. [S3 presigned uploads and downloads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) · [Vercel function limits](https://vercel.com/docs/functions/limitations)

## 2. Pact and profile permissions

- Pact membership controls access to the original proof and its attachment. Profile post visibility controls access to the post and its playback.
- A new profile post starts **Private**. Making it **Public** lets profile visitors view it. Choose how quickly playback access must end when the owner switches the post back to **Private**, accounting for any previously issued links that are still valid. [S3 signed URL expiration](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)
- Before opening public profiles to a wider audience, decide how people report posts and how an operator can remove a reported post.

## 3. Production sign-in and real-device recording

- Use an HTTPS domain and register the exact production Google sign-in callback. Check that both Google and email sign-in work in the hosted environment. [Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server)
- Test camera capture and playback on physical phones. Include photo and time-lapse capture, camera permission behavior, and an upload over a slow or interrupted connection. [Browser camera requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

## 4. Daily cutoff and review timing

- Record submission time on the server and use the pact’s timezone to assign each proof to a pact day.
- Use the date when the server accepts the finalized proof. A submission accepted at or after local midnight belongs to the new date, even if the upload began earlier.
- Keep an on-time proof assigned to its original pact day while review is pending, even if the peer reviews it the next day. [Pilot cutoff and review checks](superpowers/plans/2026-12-10-pre-infrastructure.md#6-apply-the-pilot-rules-and-replay-the-flow)

## 5. Database recovery, peak traffic, and cost

- Budget PostgreSQL connections across every app instance. Enable backups and test restoring into a separate database. [PostgreSQL pool sizing](https://node-postgres.com/guides/pool-sizing) · [Managed backup and restore example](https://docs.aws.amazon.com/AmazonRDS/latest/gettingstartedguide/managing-backup-restore.html)
- Track failed uploads, slow queries, playback failures, and media costs from the start.
- Load-test a burst of uploads shortly before a pact cutoff, when several members may submit together.

## Hosted two-account test

1. Invite a second account to a pact. Have one pact member capture and submit a clip on a physical phone, then have the other member play and review it.
2. Add the proof to the author’s profile and make the post public. Verify that a visitor outside the pact can see the public post and play it. Confirm that access to the original pact proof still requires membership.
3. Switch the profile post back to **Private**. Check that a visitor can no longer load the post and that playback access ends within the agreed time. Verify that a pact member can still open the original proof.
