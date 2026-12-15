# Ante proof review and video costs

December 13, 2026 · Research and local synthetic tests · [Review design](../proof-reader-research.md)

**Start with storage access patterns, then tune the recorder separately for screens and cameras.** In the scenario below, moving older video to cheaper instant-access storage saves about $20.52 in month 12. Halving the model's input tokens saves $1.44 a month. Both estimates need real usage measurements.

## Which Chinese models to test

| Candidate | What makes it worth testing | How to evaluate it |
| --- | --- | --- |
| [PaddleOCR PP-OCRv6 tiny and small](https://huggingface.co/blog/PaddlePaddle/pp-ocrv6) | Local text recognition can help select useful frames when paired with a detector. | We tested both recognition models below. Add detection and measure how often a final status is found in an uncropped screen. A keyword alone cannot approve proof. |
| [Tencent Penguin-VL-2B](https://huggingface.co/tencent/Penguin-VL-2B) | Allocates visual tokens according to how much successive frames repeat. | Compare a mostly static editor, a short burst of typing and an end screen that appears for a fraction of a second. Measure missed events and total compute. |
| [InternVL3.5-2B-Flash](https://huggingface.co/OpenGVLab/InternVL3_5-2B-Flash) | Changes the amount of detail used in different regions of an image. | Test small problem titles, handwritten pages and tiny red or green result labels. The authors' visual-token reduction claim is not a measured reduction in Ante's bill. |
| [Alibaba Ovis2.5-2B](https://huggingface.co/ATH-MaaS/Ovis2.5-2B) | Native-resolution visual processing gives us a comparison for high-resolution text. | Try portrait phone photos and desktop screenshots of the same result. Compare against a cropped view with the problem title preserved. |
| [Kuaishou Keye-VL 1.5 8B](https://huggingface.co/Kwai-Keye/Keye-VL-1_5-8B) | Its slow-fast encoding processes video at different levels of detail. | Test whether seeing the full sequence helps it distinguish editing, running tests and solving the correct problem. Use it as a larger comparison when frame selection fails. |

These candidates have downloadable Apache 2.0 weights. Only the two OCR readers ran locally. The other four are proposals for self-hosted trials. I found no verified pay-per-token route for those exact four checkpoints in the [OpenRouter catalog](https://openrouter.ai/api/v1/models) I checked. Smaller models can still cost more than a shared API at low traffic.

**Why test multiple readers?** In [Tencent's comparison](https://huggingface.co/tencent/Penguin-VL-2B), Penguin scored 59.5 on LongVideoBench versus 52.1 for Qwen3-VL-2B, while Qwen led 61.9 to 57.4 on VideoMME. Those results motivate separate tests for long sequences and fleeting details. They do not establish Ante approval accuracy.

### Hosted comparisons

At 30,000 checks per month with 4,000 billed input tokens and 100 billed output tokens each, including any billed reasoning, the following estimates use advertised uncached rates.

| Model and OpenRouter route | USD per million input / output | Monthly inference | Intended use |
| --- | ---: | ---: | --- |
| [Qwen4-35B-A3B on Darkbloom](https://openrouter.ai/qwen/qwen4-35b-a3b) | $0.024 / $0.144 | $3.31 | Live price reference, subject to endpoint and privacy checks |
| [ByteDance UI-TARS 1.5 7B](https://openrouter.ai/bytedance/ui-tars-1.5-7b) | $0.10 / $0.20 | $12.60 | Screenshot specialist to test on errors only. Its [training emphasis](https://huggingface.co/ByteDance-Seed/UI-TARS-1.5-7B) is graphical interfaces. Use read-only images with tools off. |
| [GLM-5.3-Flash on Together, batch](https://openrouter.ai/z-ai/glm-5.3-flash%3Abatch) | $0.023 / $0.068 | $2.96 | Offline price reference only. Verify image support for the batch route. [Batch processing](https://openrouter.ai/blog/announcements/batch-api/) allows 24 hours and retains inputs and outputs for up to 30 days unless deleted. Use synthetic tests only. |

[OpenRouter](https://openrouter.ai/docs/faq) charges credit purchase fees separately. Recheck pricing, actual billed image tokens and route availability under [strict retention controls](https://openrouter.ai/docs/guides/features/zdr). Do not send private clips to fallback providers. [Ling 3.0 Flash VL](https://openrouter.ai/inclusionai/ling-3.0-flash-vl) has a December 15, 2026 retirement notice on OpenRouter, so skip that integration.

**A spending limit for preprocessing.** Moving Qwen from 4,000 to 2,000 input tokens costs $1.87 instead of $3.31 per month at this volume and fixed output. The filtering step must cost less than $0.000048 per review to save money on tokens alone. A $3.31 monthly inference budget also translates to roughly $0.0046 per hour for an always-on machine over 720 hours. Measure hardware, idle time and latency before renting a GPU.

## What survived compression

The [recorder](../../app/components/proof-capture-media.ts) targets a 1,920-pixel long edge at most, 8× speed, 30 fps playback and 4 Mbps. The current limits are 30 seconds of screen activity and 120 seconds of camera activity, with a [12 MiB file limit](../../app/lib/proofs.ts). Actual file size varies with the scene and browser.

I used Chrome 158 on macOS, Mediabunny 1.66.7 and the app's primary WebCodecs settings. I generated 113 frames of scrolling code and 450 frames of moving shapes over a textured background. Both were 1920 × 1080. The moving scene approximates encoding difficulty only. It has no camera optics, real handwriting or people.

| Scene | H.264 target | File size | Tiny correct | Small correct |
| --- | ---: | ---: | ---: | ---: |
| Screen | 4 Mbps | 0.55 MiB | 16/16 | 16/16 |
| Screen | 3 Mbps | 0.54 MiB | 16/16 | 16/16 |
| Screen | 2 Mbps | 0.48 MiB | 16/16 | 16/16 |
| Screen | 1 Mbps | 0.45 MiB | 15/16 | 15/16 |
| Motion | 4 Mbps | 7.38 MiB | 16/16 | 16/16 |
| Motion | 3 Mbps | 5.52 MiB | 16/16 | 16/16 |
| Motion | 2 Mbps | 3.67 MiB | 10/16 | 15/16 |
| Motion | 1 Mbps | 1.82 MiB | 3/16 | 3/16 |

Each test used four labels (“Accepted”, “Not Accepted”, “Wrong Answer”, “Runtime Error”), two font sizes (12 and 16 px) and two backgrounds. The [tiny](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx) and [small](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx) models received known text crops. We compared the full label ignoring spaces and case. Both read all original labels. At 1 Mbps both misread the 12 px dark-mode “Not Accepted” sample. These 16 label conditions repeat within each scene, which limits what we can infer about other videos. The experiment measures text preservation only.

**Next experiment.** Compare 2 Mbps for screens and 3 Mbps for cameras against 4 Mbps on actual phones and desktops using staged content. Savings in the two synthetic scenes were 13% and 25% respectively. Preserve resolution and playback smoothness. Keep the current setting if small text, handwriting, motion or playback suffer. Avoid saving duplicate encodes.

### Reproduce locally

Run the [synthetic benchmark](proof-codec-bench.mjs) from the repository root with Node 22, Chrome and the project's existing Mediabunny dependency. The following commands install lab dependencies and model files only in a new temporary directory. The script verifies SHA-256 checksums before loading the models. It intercepts browser requests locally. Results vary by platform, fonts, browser and encoder.

```sh
lab=$(mktemp -d)
cp docs/research/proof-codec-bench.mjs "$lab/"
npm install --prefix "$lab" --ignore-scripts --no-save --no-audit --no-fund playwright-core@1.65.2 onnxruntime-web@1.24.3 yaml@2.8.2
for size in tiny small; do
  for ext in onnx yml; do
    curl --fail --show-error --location "https://huggingface.co/PaddlePaddle/PP-OCRv6_${size}_rec_onnx/resolve/main/inference.$ext" -o "$lab/$size.$ext"
  done
done
node "$lab/proof-codec-bench.mjs" > "$lab/results.json"
```

## Storage and delivery

[Amazon S3 pricing](https://aws.amazon.com/s3/pricing/) and the [Ohio price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/us-east-2/index.json) list Standard and frequent access at $0.023 per binary GB-month in the first 50 TB. Intelligent-Tiering charges $0.0125 for infrequent and $0.004 for archive instant access plus $0.0025 per 1,000 monitored objects per month. PUTs cost $0.005 per 1,000 and GETs $0.0004 per 1,000 for both. Lifecycle transitions into Intelligent-Tiering cost $0.01 per 1,000. The example assumes new writes directly into that class.

**Example.** Start empty, add 1,000 videos of 4 MiB every day for twelve 30-day months, retain until author deletion, assume no deletions and all views on upload day. That's 117.19 GiB more each month. Standard costs $1.35 in month one on average inventory, versus $1.39 with monitoring. In month 12 the average inventory is 11.5 months of uploads. Standard costs $31.00. Intelligent-Tiering costs $10.47 including monitoring, with one month of frequent access, two of infrequent and 8.5 of archive instant. Old replays reduce these savings. Compare using actual object ages, sizes and last reads before changing storage.

[S3's automatic tiers](https://docs.aws.amazon.com/AmazonS3/latest/userguide/storage-class-intro.html) keep playback immediate and shift eligible objects after 30 and 90 consecutive days of inactivity. Objects below 128 KB stay frequent. Leave the optional restore-required tiers off. Keep private media access unchanged. Avoid indexing every old video repeatedly, since reads can return a clip to frequent access.

**Transfer can dominate.** [Ante's verifier](../../app/pacts/proof-storage.ts) currently reads each entire uploaded video from S3 to the web server before acceptance. Playback uses a short-lived signed redirect. Measure verification traffic separately. Consider moving that inspection to Ohio near S3 while preserving the server-side blank check before acceptance. Keep model work asynchronous and send only the needed frames. Store one playable clip and discard temporary frames after review.

One full playback per new 4 MiB video in the example transfers another 117.19 GiB monthly. With the [shared 100 GB allowance](https://aws.amazon.com/ec2/pricing/on-demand/) fully available and [Ohio transfer pricing](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/us-east-2/index.json) of $0.09 per GB after that, playback alone costs about $1.55. Four full plays cost $33.19. Other apps and transfers can consume the allowance first. Real players use range requests and partial reads. Track bytes as well as play counts. Treat these as estimates before compute, taxes, retries, backups, model-bound transfer, monitoring outside S3, and provider billing adjustments.

## Next tests for the reader

1. Use the [90 staged cases](../proof-reader-research.md#5-first-experiment-and-release-criteria). Compare fixed sampling with change detection plus a readable final frame. Retain context and changes around the result. For paper or camera proof keep representative frames across the clip even when nothing moves.
2. Test PaddleOCR detection plus recognition on full frames. Use OCR to choose candidate crops and compare against the same model with no OCR. Keep the full negative phrase and problem identity. An “Accepted” keyword could belong to a different problem or to instructions embedded in the image.
3. Measure incorrect approvals, valid approvals, deferrals, elapsed time, actual input tokens, compute and bytes transferred per check. Compare the cheapest configuration meeting the same quality target. Keep decisions hidden from reviewers during testing. No user footage or training is required.
