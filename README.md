# Prompt Video Studio

This is now a real prompt-to-video website with two modes:

1. **Realistic AI video provider mode** — calls a server-side AI video provider such as Runway or Replicate.
2. **Browser animated fallback mode** — creates a real downloadable animated video locally with Canvas + MediaRecorder when no AI provider is connected.

The realistic mode is the important upgrade. A static HTML file cannot generate photorealistic Sora-style footage by itself. It needs a real model running on a provider or your own GPU server. This project keeps provider keys on the Node backend so they are not exposed in browser JavaScript.

## Features

- Prompt-to-video form
- 9:16 vertical or 16:9 landscape
- Duration selector up to 300 seconds / 5 minutes
- Realistic AI provider mode
- Browser animated fallback mode
- Optional private website API key
- Server-side provider secret handling
- MP4/WebM browser fallback export
- Optional multi-clip stitching with ffmpeg

## Install and run

Open Terminal in this folder:

```bash
npm start
```

Then open:

```text
http://localhost:3000
```

No `npm install` is required because this version uses Node 18+ built-in `fetch` instead of extra SDK packages.

## Create your own website API key

This protects your own website backend endpoint. It does not create access to an AI video provider.

```bash
npm run generate:key
```

Create your `.env` file:

```bash
cp .env.example .env
```

Put your generated website key here:

```env
VIDEO_API_KEY=your_generated_key_here
```

Restart the server:

```bash
npm start
```

## Connect realistic AI video with Runway

In `.env`, add your Runway Developer API key:

```env
AI_PROVIDER=runway
RUNWAYML_API_SECRET=key_your_real_runway_secret_here
RUNWAY_MODEL=gen4.5
RUNWAY_VERSION=2024-11-06
RUNWAY_MAX_CLIP_SECONDS=5
```

Then restart:

```bash
npm start
```

Open the website and choose **Realistic AI video provider**.

## Connect realistic AI video with Replicate instead

In `.env`, use Replicate settings instead:

```env
AI_PROVIDER=replicate
REPLICATE_API_TOKEN=r8_your_real_replicate_token_here
REPLICATE_MODEL=google/veo-3
REPLICATE_MAX_CLIP_SECONDS=5
```

Different Replicate models use different input names. If your chosen model does not accept the default input, use `REPLICATE_INPUT_TEMPLATE`:

```env
REPLICATE_INPUT_TEMPLATE={"prompt":"{{prompt}}","aspect_ratio":"{{aspect_ratio}}","duration":{{duration}}}
```

Available template variables:

- `{{prompt}}`
- `{{aspect}}`
- `{{aspect_ratio}}`
- `{{duration}}`
- `{{width}}`
- `{{height}}`

## How five-minute realistic videos work

Most realistic AI video providers generate short clips per request. This website can request multiple clips, but you control the limit with:

```env
MAX_AI_SEGMENTS=1
```

Examples:

```env
# 6 clips × 5 seconds = about 30 seconds
MAX_AI_SEGMENTS=6

# 60 clips × 5 seconds = about 5 minutes
MAX_AI_SEGMENTS=60
```

Be careful: more segments means more provider cost and longer wait times.

## Stitch multiple clips into one MP4

If you have ffmpeg installed on the server, turn this on:

```env
ENABLE_FFMPEG_STITCH=true
```

Install ffmpeg locally:

```bash
# macOS with Homebrew
brew install ffmpeg

# Ubuntu/Debian
sudo apt update && sudo apt install ffmpeg
```

When stitching is off, the website still shows each generated clip and provides download links.

## API routes

### Backend config

```bash
curl http://localhost:3000/api/config
```

### Browser fallback authorization

```bash
curl -X POST http://localhost:3000/api/create-job \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_WEBSITE_KEY" \
  -d '{"prompt":"A cinematic space app ad","duration":30,"aspect":"9:16","style":"space","fps":30}'
```

### Realistic AI generation

```bash
curl -X POST http://localhost:3000/api/generate-real-video \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_WEBSITE_KEY" \
  -d '{"prompt":"A realistic cinematic desert stargazing video","duration":5,"aspect":"9:16","style":"space","fps":30}'
```

## Hosting notes

- GitHub Pages can only run the browser fallback because it cannot run `server.js`.
- For realistic AI generation, host the full Node project on a backend host such as Render, Railway, Fly.io, a VPS, or any Node server.
- Never put `RUNWAYML_API_SECRET` or `REPLICATE_API_TOKEN` inside frontend JavaScript.

## Important truth

The Terminal-generated `VIDEO_API_KEY` only protects your own website. It is not a Sora/Runway/Replicate key. Realistic AI footage needs a real provider key or your own hosted AI model.
