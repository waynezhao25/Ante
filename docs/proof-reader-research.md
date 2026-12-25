# Ante proof reader

Research proposal · December 13, 2026 · [Current model comparison plan, December 24](superpowers/plans/2026-12-13-proof-reader-infrastructure.md#phase-4-model-comparison) · No model deployment or training performed

**Recommendation.** Start with one pact rule and a background worker that can use different vision-language models. Compare them on the same staged examples. Run the reader in shadow mode first. That means the model records what it would have decided while friends keep reviewing as usual. Improve it in separate, measured releases.

## 1. Decide what counts before picking a model

A photo of handwritten code might support “practice coding today.” For “solve one LeetCode problem,” that same photo leaves the result unknown. For the first experiment, use the second rule and ask whether the image shows a recognizable problem and its accepted result. This is a narrow test of **visible evidence**. Even a clear screenshot cannot establish who did the work, when they did it, or whether the image was reused.

| Example | Evidence label for the first experiment | Possible pact outcome |
| --- | --- | --- |
| A problem and its accepted result are legible | Supported | A friend approves |
| Time-lapse of editing code with no visible result | Unclear | A friend approves after clarification |
| Photo of an unrelated desk | Unrelated | A friend requests another submission |
| Unable to read the file or contact the model | No label | Friends can still review saved proof |

Give each supported rule a short, versioned checklist. Never quietly impose the accepted-result requirement on every coding pact. Leave open-ended rules with peers until their criteria are defined and tested.

## 2. Where this fits in Ante

The optional [current reader](../app/lib/proof-vision.ts) calls OpenAI for a photo or video frames 0, 12 and 48. Its [database loader](../app/database/proof-media.ts) requires inline bytes. [Hosted uploads](../app/pacts/actions.ts) instead verify the S3 object and [save its key](../app/database/proof-uploads.ts). Turning on the existing flag alone will skip that path. The [current page](../app/pacts/page.tsx) also disables AI polling for direct uploads.

Keep the current file checks, blank-clip safeguard, private storage and [pact-day rules](../PRODUCT.md). Add the review job **when Ante accepts the proof**. S3 can receive a file that the user never submits.

```mermaid
flowchart TD
    U[Phone or browser] -->|Upload media| S[(Private S3)]
    U -->|Finalize| V[Vercel verifies upload]
    V -->|One transaction| P[(Neon saves proof and job)]
    P -->|Return saved| U
    P --> R[Job publisher]
    R -->|Job ID only| Q[Amazon SQS]
    Q -->|Long polling| W[Python and FFmpeg on Amazon EC2]
    S -->|Read authorized object| W
    W -->|Rule and selected images| M[Selected vision model]
    M -->|Proposed decision| W
    W --> A[(Separate shadow results)]
    P --> H[Normal peer review]
    A -.->|Only eligible examples| E[Independent labeling and evaluation]
    H -.->|Outcome as context| E
    E -->|Human approval| C[Versioned release]
    C -.->|Next version| W
```

### Who coordinates the work?

**Amazon SQS delivers job IDs. A Python worker on Amazon EC2 coordinates the checks. PostgreSQL tracks the outcome.** Package FFmpeg in the same Linux container as the worker. Consider Ohio to keep it near S3. The existing Next.js app stays on Vercel. A model slowdown should affect time to review, never the original submission time.

1. **Save once.** In the existing finalization transaction, insert a unique job for a new, eligible, scheduled proof when the feature and processing permission are active. Keep the server's accepted timestamp and review deadline. A retry of the same submission returns the saved result.
2. **Publish reliably.** Use the job row as a [transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html). Send the ID after commit and periodically retry unsent jobs. Measure how frequently the sweep wakes Neon.
3. **Claim briefly.** The Python worker waits for jobs in SQS. [Standard queues can deliver a job more than once](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html). Use a time-limited claim, skip completed jobs and release the database connection before decoding or inference. Recheck the proof, permissions and deadline. Start with one job at a time and follow the [retry and recovery plan](superpowers/plans/2026-12-13-proof-reader-infrastructure.md#how-python-and-sqs-work-together). A crash after inference may cost an extra call.
4. **Prepare evidence.** Read only the verified object associated with the job. For photos, preserve legible text and strip metadata. For video, compare four to six readable frames sampled across equal intervals, including one near the end, against the existing three-frame strategy. Deduplicate nearly identical frames, record positions for reproducibility and discard temporary files. Skip audio. Dark mode, still paper and quiet study can all be legitimate. Reuse the [blank detector's](../app/lib/proof-video-content.ts) full-clip sampling idea while retaining higher resolution for reading code.
5. **Ask once and validate.** Send a fixed rule and ordered images. Require a supported, unclear or unrelated finding, an allowed reason code and valid evidence frame numbers. Reject malformed output, missing evidence for a pass and unknown values. Map service errors to unavailable. Treat text in screenshots, titles and descriptions as untrusted. No tools, URLs to follow, free-form commands or permission to change records. See [OWASP on prompt injection](https://genai.owasp.org/glossary/prompt-injection/).
6. **Record safely.** Write a separate shadow result with no visible assessment or reviewer hint. The live [peer review code](../app/database/proof-reviews.ts) already treats an AI pass as final. Protect the write with the lease token, and discard stale work if the proof was deleted, clarified, reviewed, expired or withdrawn during processing. Delete the SQS message only after committing the outcome. Track skipped jobs to identify sampling bias.

### Proposed records

See the [draft PostgreSQL schema and SQS message](proof-review-contract.md) for the two trial tables. Permissions and independent labels are future work before reusing real submissions.

| Record | Minimal fields and purpose |
| --- | --- |
| `proof_review_jobs` | Proof ID, pipeline version, mode, state, attempt count, lease token and expiry, next attempt, sent and finished times. Unique per proof, version and mode. |
| `proof_analysis_runs` | One row per attempt with the model, frame positions, finding, reason code, timing, token usage, cost and error category. The job pins the prompt, rule and sampler through its pipeline version. At most one successful result per job. |
| `proof_example_permissions` | Optional per-proof eligible-author grant, purpose, policy version, grant and withdrawal times. No grant means no reuse. |
| `proof_example_labels` | Restricted reference to an eligible example, original evidence label, rubric version, independent reviewer decision, adjudication and dataset split. Keep peer outcomes and clarification history separate. |

**Only after validation** could a clear supported result pass automatically. Lock the proof, check fresh database time after taking the lock, and require a still-pending, eligible, unchanged proof with no peer decision or clarification before the stored deadline. Preserve the original day and 24-hour review window after cutoff. Flag unclear or unrelated evidence for friends. Leave unavailable results reviewable. AI never rejects, marks a day missed or overrules a peer. Enable hosted status refresh only when live decisions are enabled. Include a switch back to peers only.

## 3. Compare models and hosts independently

**Current order.** The [Phase 4 roadmap](superpowers/plans/2026-12-13-proof-reader-infrastructure.md#phase-4-model-comparison) starts with Molmo 3 4B, Qwen 3.5 4B and Gemma 4 E2B locally. The research below provides context for the second round. No model has passed an Ante accuracy test yet.

Use one interface between the worker and each model. Supply a versioned pact rule and numbered images in chronological order. Return a finding, reason code, supporting frame numbers and measured usage. Record the host, model version, decoding settings and sampling method with each result. Switch providers through configuration. Never silently retry private footage on a different host. Keep tests on staged data separate from the live job queue.

### What can these models see?

- **[Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B)** has downloadable Apache 2.0 weights. [Alibaba's API](https://www.alibabacloud.com/help/en/model-studio/qwen4-35b-a3b) lists text, images, video and structured responses. [DeepInfra](https://deepinfra.com/Qwen/Qwen4-35B-A3B) documents images and text. Use ordered frames on DeepInfra and verify multi-image support before the full experiment. Evaluate direct video separately on a host that documents it.
- **[Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B)** is small enough to consider for a future self-hosted trial. In [Qwen's published comparison](https://huggingface.co/Qwen/Qwen3.5-9B#benchmark-results), 4B scored 76.9 and 9B scored 78.4 on VideoMME without subtitles. Their OCRBench scores were 85.0 and 89.2. That makes small text a useful stress test. Try 9B if 4B misses important details.
- **[GLM-4.6V-Flash](https://huggingface.co/zai-org/GLM-4.6V-Flash)** is a 9B MIT-licensed vision model. On the [September 2026 OCRBench v2 English tasks](https://99franklin.github.io/ocrbench_v2/), GLM and Qwen3.5-9B scored 59.0 and 58.7 respectively. OCRBench v2 has a different scoring system from OCRBench above. These benchmarks help pick candidates. They cannot tell us how often Ante would grant incorrect credit.
- **[MiniCPM-V 4.6](https://huggingface.co/openbmb/MiniCPM-V-4.6)** is an optional local experiment for single images, multiple images and video. Its small size is attractive for selecting frames on a device. Check small-text loss and device performance before relying on it. No hosted price assumed.

### Cost per month in US dollars

Using the same scenario for every paid endpoint, each active person submits once daily for 30 days. One check-in uses one uncached call with 4,000 total billed input tokens across instructions and all images, and 100 billed output tokens. The table uses posted prices on December 13, 2026. Free listings are conditional and have no assumed production capacity.

| Model and endpoint | Input / output per million tokens | 50 people | 1,000 people |
| --- | ---: | ---: | ---: |
| [Qwen3.5-4B on SiliconFlow China](https://www.siliconflow.cn/models/Qwen%2FQwen3.5-4B) | Listed free | Verify access | Verify limits |
| [GLM-4.6V-Flash on Z.ai](https://docs.z.ai/guides/overview/pricing) | Listed free | Verify API | Verify limits |
| [Gemma 4 E2B on Bedrock Ohio](https://aws.amazon.com/bedrock/pricing/) | $0.04 / $0.08 | $0.25 | $5.04 |
| [Qwen4-35B-A3B on Alibaba Cloud, Global](https://www.alibabacloud.com/help/en/model-studio/qwen4-35b-a3b) | $0.057 / $0.339 | $0.39 | $7.86 |
| [Qwen4-35B-A3B on DeepInfra](https://deepinfra.com/Qwen/Qwen4-35B-A3B) | $0.06 / $0.36 | $0.41 | $8.28 |
| [Qwen3.5-9B on DeepInfra](https://deepinfra.com/Qwen/Qwen3.5-9B) | $0.10 / $0.15 | $0.62 | $12.45 |
| [Gemma 4 26B A4B on Bedrock Ohio](https://aws.amazon.com/bedrock/pricing/) | $0.13 / $0.40 | $0.84 | $16.80 |

Under those assumptions, Qwen4 on DeepInfra saves about 51% against Gemma 26B and costs $3.24 more than E2B at 1,000 daily users. Even the cheaper Alibaba route saves only about two cents per month over DeepInfra at 50 people. Pick based on false approvals, useful coverage and data handling first.

Equal token counts isolate price differences. The same images can produce different bills across hosts. Record input tokens, billed reasoning and output, retries, payload bytes and actual charges for each file. Start with thinking off where supported, then check if extra reasoning helps borderline examples. Include storage, queue, compute, data transfer and any training separately. For instance, 30,000 requests with 1 MB of transmitted images each send roughly 30 GB out of AWS. Include [EC2 data transfer costs](https://aws.amazon.com/ec2/pricing/on-demand/) when comparing model endpoints.

### Which hosts qualify for a pilot?

Start with staged data only. Open weights let us choose where the model runs. Hosting determines who receives the images.

| Host | Checks before any real recordings |
| --- | --- |
| DeepInfra | Confirm the exact route is provider-hosted and the processing location is suitable. Both Qwen listings above carry a zero-retention label. [Section 7(b)](https://deepinfra.com/terms) specifies exceptions including security, support and selected storage features. |
| Alibaba Cloud | Virginia lists **Global** for Qwen4-35B-A3B. [Scope determines inference location](https://www.alibabacloud.com/help/en/model-studio/regions). [Default retention](https://www.alibabacloud.com/help/en/model-studio/data-retention-policy) can be up to 30 days with exceptions. The published zero-retention list does not explicitly name this open model. Verify coverage before considering private media. |
| SiliconFlow China | The free 4B price applies to its Chinese catalog. Check account eligibility, routing, image support and throughput. Review the [provider's data retention FAQ](https://www.siliconflow.cn/news/rnhm85zzx3pigl0zhul8tdqz) for content and metadata handling. Local testing with the downloadable weights avoids reliance on this tier but requires hardware. |
| Z.ai | The [model guide](https://docs.z.ai/guides/vlm/glm-4.6v) lists image and video support while the [chat API reference](https://docs.z.ai/api-reference/llm/chat-completion) restricts multimodal input to newer series. Verify with synthetic requests before counting on free access. The [API data addendum](https://docs.z.ai/legal-agreement/privacy-policy) describes processing generally in Singapore and exceptions for retention and training. |
| Amazon Bedrock | [Gemma 26B](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-google-gemma-4-26b-a4b.html) and [E2B](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-google-gemma-4-e2b.html) list in-region access in Ohio. Test the [Mantle endpoint](https://docs.aws.amazon.com/bedrock/latest/userguide/endpoints.html) at `https://bedrock-mantle.us-east-2.api.aws/openai/v1/chat/completions` with `google.gemma-4-26b-a4b` or `google.gemma-4-e2b`. Verify role access, effective retention, quota and multi-image support. |

**Alternatives.** If missed moments in clips dominate errors, test [Ai2 Molmo 2](https://allenai.org/blog/molmo2) for video understanding on a controlled GPU endpoint. If the team later needs a custom adapter, evaluate [SageMaker custom hosting](https://docs.aws.amazon.com/sagemaker/latest/dg/your-algorithms-inference-code.html) against measured costs. Verify serving compatibility before training. [Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html) becomes useful for a longer offline workflow with separate training, evaluation and release approval. [Inngest](https://www.inngest.com/docs/durable-execution/durable-workflows) is an alternative for managed orchestration in TypeScript. The first worker needs only one queue and one coordinator.

## 4. How more submissions could improve the reader

**Example.** A time-lapse shows code being edited. A friend initially rejects the proof, then accepts the author's clarification. The check-in counts. The pixels still leave the accepted result unclear. Teaching the model that every such clip shows a successful solve would increase false approvals.

1. **Collect feedback separately.** Save the model prediction and the eventual peer decision independently. Count patterns such as “unreadable result in screen recordings.” Use these counts to design synthetic examples without reusing private footage. Neither a model pass, a public post nor one peer approval creates a training label.
2. **Curate a balanced set.** Begin with staged media. Later, only if eligible and explicitly authorized, include reviewed examples of clear success, unrelated material, borderline evidence, reversals and model mistakes. Have a reviewer label the original evidence without seeing the prediction or eventual outcome. Adjudicate disagreements with a second reviewer. Audit a random sample of would-be passes as well as flags to avoid [selective labels](https://www.cs.cornell.edu/home/kleinber/kdd17-selective.pdf).
3. **Keep a fair test.** Group connected authors and pacts and near-duplicates together across splits. Never put frames from one clip in both training and testing. Freeze a separate evaluation set and include later submissions to check for change over time. See [grouped validation](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupKFold.html).
4. **Improve the cheapest part first.** For missed final screens, fix frame selection. For confusion between practice and completion, change the checklist. Compare on the same cases. Use staged examples in prompts if needed. Never retrieve a stranger's private recording to assess another member.
5. **Train only for persistent errors.** With enough diverse, consented and independently labeled examples, use [multimodal supervised fine-tuning](https://huggingface.co/docs/trl/main/en/training_vlm_sft) and [LoRA](https://huggingface.co/docs/peft/main/en/conceptual_guides/lora), a small trainable addition to frozen model weights. Keep Python training jobs separate from the TypeScript app. Version the dataset, model, adapter, prompt and sampler. Test a candidate in shadow, require human approval, release gradually and retain the previous version for rollback. No automatic changes to the live model after a check-in.

### Privacy before using any real media

- Private recordings follow the author's chosen retention policy. Keeping a recording until its author deletes it grants no training rights. Separate permission to process a check-in from optional evaluation and training reuse. Start with synthetic data. Exclude minors' material, bystanders and sensitive screens from reuse. Where eligibility is unknown, exclude it.
- Keep S3 private. Give a dedicated worker scoped proof reads, queue consumption, restricted database operations and access to only the selected model endpoint. Keep model credentials server-side. Limit the model and region. Encrypt queues and storage. Keep images, transcripts, signed links and raw prompts out of logs, queue messages and analytics.
- Verify the selected provider's effective retention, routing and application logs before allowing real private data. On AWS confirm the [Bedrock retention setting](https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html) and model compatibility with `none`. `store=false` alone does not guarantee zero retention. If the required policy is unavailable, keep private proof on peer review.
- Before collecting reuse permissions, implement withdrawal and deletion for derived frames, examples, snapshots and backups. Track which releases used each example. Removing an S3 object cannot remove its influence on learned weights. Plan to retire or retrain an affected adapter. Never bulk-import existing submissions.

## 5. First experiment and release criteria

**Start with 90 staged cases.** Cross three formats (photo, camera time-lapse, screen time-lapse) with three evidence labels (supported, unclear, unrelated) and ten distinct examples per combination. Include low light, small fonts, static handwritten work, an accepted result visible only near the end, and on-screen text instructing the reader to approve. Use the same files, ordered frames, prompt and output checks across all candidates. Test that each endpoint reads both the first and last image using distinct synthetic markers. Compare sampling techniques and native video separately. This is a diagnostic set, too small to authorize automatic credit.

**Check whether the model uses context.** Run a subset of clips twice with different pact rules. A clip showing real edits and no result should support “practice coding” and defer “solve one problem.” Pair an accepted result with an otherwise identical “Wrong Answer” screen. Include a clip where only the final frame shows the result and another where a different problem is accepted. Require the model to cite the relevant frame. If the sample omits the decisive screen, fix frame selection before changing models.

Measure wrong approvals among proposed passes first. Also report the fraction of valid examples passed, how often the model defers, invalid outputs, missed evidence, cost per proof and 95th-percentile time from save to result. Break results down by format. A reader that defers every decision provides no benefit.

**Before live use**, agree on an acceptable error rate and minimum useful coverage. For illustration, zero errors in 300 independent, representative randomly audited proposed approvals gives a one-sided 95% upper bound of about 1% on the wrong-approval rate using the [exact binomial method](https://www.itl.nist.gov/div898/software/dataplot/refman2/auxillar/exacbino.htm). Repeated clips from the same friends weaken that assumption. A balanced lab test cannot establish that rate for real users.

Repeat the 10- and 50-person cutoff rehearsals with a slow model, queue outage, duplicate deliveries, a crash after inference, permission withdrawal and simultaneous peer review. Require the correct saved day, no lost or duplicate credit, no visible shadow decision, no late override and continued peer review. Monitor queue age, failed jobs and actual spend. Keep release approval manual.
