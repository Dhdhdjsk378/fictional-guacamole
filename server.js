const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const RENDERS_DIR = path.join(ROOT, 'renders');
const TMP_DIR = path.join(ROOT, '.tmp');

loadEnvFile(path.join(ROOT, '.env'));

const VIDEO_API_KEY = process.env.VIDEO_API_KEY || '';
const RUNWAYML_API_SECRET = process.env.RUNWAYML_API_SECRET || '';
const RUNWAY_MODEL = process.env.RUNWAY_MODEL || 'gen4.5';
const RUNWAY_VERSION = process.env.RUNWAY_VERSION || '2024-11-06';
const RUNWAY_MAX_CLIP_SECONDS = clampNumber(process.env.RUNWAY_MAX_CLIP_SECONDS || 5, 2, 10);

const REPLICATE_API_TOKEN = process.env.REPLICATE_API_TOKEN || '';
const REPLICATE_MODEL = process.env.REPLICATE_MODEL || '';
const REPLICATE_VERSION = process.env.REPLICATE_VERSION || '';
const REPLICATE_MAX_CLIP_SECONDS = clampNumber(process.env.REPLICATE_MAX_CLIP_SECONDS || 5, 2, 20);

const MAX_AI_SEGMENTS = clampNumber(process.env.MAX_AI_SEGMENTS || 1, 1, 60);
const ENABLE_FFMPEG_STITCH = /^true$/i.test(process.env.ENABLE_FFMPEG_STITCH || 'false');
const AI_PROVIDER = chooseProvider();
const MAX_BODY_BYTES = 100_000;
const generatedUrls = new Set();

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ico': 'image/x-icon'
};

ensureDir(RENDERS_DIR).catch(() => {});
ensureDir(TMP_DIR).catch(() => {});

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === '/api/config' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        apiRequired: Boolean(VIDEO_API_KEY),
        maxDurationSeconds: 300,
        supportedAspectRatios: ['9:16', '16:9'],
        realAiAvailable: Boolean(AI_PROVIDER),
        realAiProvider: AI_PROVIDER,
        realAiModel: AI_PROVIDER === 'runway' ? RUNWAY_MODEL : (AI_PROVIDER === 'replicate' ? (REPLICATE_MODEL || 'version:' + REPLICATE_VERSION.slice(0, 8)) : null),
        maxRealClipSeconds: AI_PROVIDER === 'runway' ? RUNWAY_MAX_CLIP_SECONDS : REPLICATE_MAX_CLIP_SECONDS,
        maxAiSegments: MAX_AI_SEGMENTS,
        ffmpegStitchingEnabled: ENABLE_FFMPEG_STITCH
      });
    }

    if (url.pathname === '/api/create-job' && req.method === 'POST') {
      if (VIDEO_API_KEY && !isAuthorized(req)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid or missing API key.' });
      }
      const body = await readJson(req);
      const validated = validateVideoInput(body, { minDuration: 5, maxDuration: 300 });
      if (!validated.ok) return sendJson(res, 400, validated);
      const jobId = crypto.randomUUID();
      return sendJson(res, 200, {
        ok: true,
        jobId,
        message: 'Video job authorized.',
        settings: validated.settings
      });
    }

    if (url.pathname === '/api/generate-real-video' && req.method === 'POST') {
      if (VIDEO_API_KEY && !isAuthorized(req)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid or missing website API key.' });
      }

      if (!AI_PROVIDER) {
        return sendJson(res, 501, {
          ok: false,
          error: 'Realistic AI video is not connected yet. Add RUNWAYML_API_SECRET or REPLICATE_API_TOKEN to your .env file, then restart the server.'
        });
      }

      const body = await readJson(req);
      const validated = validateVideoInput(body, { minDuration: 2, maxDuration: 300 });
      if (!validated.ok) return sendJson(res, 400, validated);

      const { prompt, duration, aspect, style } = validated.settings;
      const jobId = crypto.randomUUID();
      const clipSeconds = AI_PROVIDER === 'runway' ? RUNWAY_MAX_CLIP_SECONDS : REPLICATE_MAX_CLIP_SECONDS;
      const requestedSegments = Math.ceil(duration / clipSeconds);
      const segmentCount = Math.min(requestedSegments, MAX_AI_SEGMENTS);
      const actualDuration = Math.min(duration, segmentCount * clipSeconds);
      const clips = [];

      for (let index = 0; index < segmentCount; index++) {
        const segmentPrompt = buildSegmentPrompt(prompt, style, aspect, index, segmentCount);
        const result = AI_PROVIDER === 'runway'
          ? await generateRunwayClip({ prompt: segmentPrompt, aspect, duration: Math.min(clipSeconds, Math.max(2, duration - index * clipSeconds)) })
          : await generateReplicateClip({ prompt: segmentPrompt, aspect, duration: Math.min(clipSeconds, Math.max(2, duration - index * clipSeconds)) });
        if (result.outputUrl) generatedUrls.add(result.outputUrl);
        clips.push({ index: index + 1, ...result });
      }

      let stitched = null;
      let stitchError = null;
      if (clips.length > 1 && ENABLE_FFMPEG_STITCH) {
        try {
          stitched = await stitchClips(jobId, clips.map(clip => clip.outputUrl));
        } catch (error) {
          stitchError = error.message || 'Could not stitch clips.';
        }
      }

      const outputUrl = stitched ? stitched.url : clips[0]?.outputUrl;
      if (outputUrl) generatedUrls.add(outputUrl);

      return sendJson(res, 200, {
        ok: true,
        jobId,
        provider: AI_PROVIDER,
        model: AI_PROVIDER === 'runway' ? RUNWAY_MODEL : (REPLICATE_MODEL || REPLICATE_VERSION),
        requestedDuration: duration,
        generatedDuration: stitched ? actualDuration : Math.min(actualDuration, clipSeconds),
        aspect,
        outputUrl,
        downloadUrl: outputUrl && outputUrl.startsWith('http') ? `/api/download-video?url=${encodeURIComponent(outputUrl)}` : outputUrl,
        clips,
        stitched: Boolean(stitched),
        stitchError,
        note: requestedSegments > MAX_AI_SEGMENTS
          ? `Your provider clip limit is ${clipSeconds}s and MAX_AI_SEGMENTS is ${MAX_AI_SEGMENTS}, so this run created ${actualDuration}s instead of ${duration}s. Increase MAX_AI_SEGMENTS to create longer videos.`
          : clips.length > 1 && !stitched
            ? 'Multiple realistic clips were generated. Set ENABLE_FFMPEG_STITCH=true and install ffmpeg if you want the backend to combine them into one MP4.'
            : 'Realistic AI video generated successfully.'
      });
    }

    if (url.pathname === '/api/download-video' && req.method === 'GET') {
      const remoteUrl = url.searchParams.get('url');
      if (!remoteUrl || !generatedUrls.has(remoteUrl)) {
        return sendJson(res, 403, { ok: false, error: 'This URL was not generated by this server session.' });
      }
      return proxyDownload(remoteUrl, res);
    }

    if (url.pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, error: 'API route not found.' });
    }

    return serveStatic(url.pathname, res);
  } catch (error) {
    console.error(error);
    return sendJson(res, 500, { ok: false, error: error.message || 'Server error.' });
  }
});

server.listen(PORT, () => {
  console.log(`Prompt Video Studio running at http://localhost:${PORT}`);
  console.log(VIDEO_API_KEY ? 'Website API key protection: ON' : 'Website API key protection: OFF');
  console.log(AI_PROVIDER ? `Real AI provider: ${AI_PROVIDER}` : 'Real AI provider: OFF');
});

function chooseProvider() {
  const requested = String(process.env.AI_PROVIDER || '').toLowerCase().trim();
  if (requested === 'runway' && RUNWAYML_API_SECRET) return 'runway';
  if (requested === 'replicate' && REPLICATE_API_TOKEN && (REPLICATE_MODEL || REPLICATE_VERSION)) return 'replicate';
  if (RUNWAYML_API_SECRET) return 'runway';
  if (REPLICATE_API_TOKEN && (REPLICATE_MODEL || REPLICATE_VERSION)) return 'replicate';
  return null;
}

function validateVideoInput(body, { minDuration, maxDuration }) {
  const prompt = String(body.prompt || '').trim();
  const duration = Number(body.duration || 0);
  const aspect = String(body.aspect || '9:16');
  const style = String(body.style || 'auto');
  const fps = Number(body.fps || 30);

  if (prompt.length < 3) return { ok: false, error: 'Prompt must be at least 3 characters.' };
  if (prompt.length > 1200) return { ok: false, error: 'Prompt is too long. Maximum is 1200 characters.' };
  if (!Number.isFinite(duration) || duration < minDuration || duration > maxDuration) {
    return { ok: false, error: `Duration must be between ${minDuration} and ${maxDuration} seconds.` };
  }
  if (!['9:16', '16:9'].includes(aspect)) return { ok: false, error: 'Aspect ratio must be 9:16 or 16:9.' };
  if (![24, 30].includes(fps)) return { ok: false, error: 'FPS must be 24 or 30.' };
  return { ok: true, settings: { prompt, duration, aspect, style, fps } };
}

async function generateRunwayClip({ prompt, aspect, duration }) {
  const ratio = aspect === '9:16' ? '720:1280' : '1280:720';
  const requestBody = {
    model: RUNWAY_MODEL,
    promptText: prompt,
    ratio,
    duration: Math.round(duration)
  };

  const createResponse = await fetch('https://api.dev.runwayml.com/v1/image_to_video', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${RUNWAYML_API_SECRET}`,
      'Content-Type': 'application/json',
      'X-Runway-Version': RUNWAY_VERSION
    },
    body: JSON.stringify(requestBody)
  });

  const task = await parseProviderJson(createResponse, 'Runway create task failed');
  const taskId = task.id;
  if (!taskId) throw new Error(`Runway did not return a task id: ${JSON.stringify(task)}`);

  const completed = await pollRunwayTask(taskId);
  const outputUrl = extractOutputUrl(completed.output);
  if (!outputUrl) throw new Error(`Runway finished but returned no video URL: ${JSON.stringify(completed)}`);
  return { taskId, outputUrl, providerStatus: completed.status || 'SUCCEEDED' };
}

async function pollRunwayTask(taskId) {
  const maxAttempts = 160;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await sleep(attempt === 0 ? 2000 : 5000 + Math.floor(Math.random() * 1000));
    const response = await fetch(`https://api.dev.runwayml.com/v1/tasks/${encodeURIComponent(taskId)}`, {
      headers: {
        'Authorization': `Bearer ${RUNWAYML_API_SECRET}`,
        'X-Runway-Version': RUNWAY_VERSION
      }
    });
    const task = await parseProviderJson(response, 'Runway task polling failed');
    const status = String(task.status || '').toUpperCase();
    if (status === 'SUCCEEDED') return task;
    if (['FAILED', 'CANCELED', 'CANCELLED'].includes(status)) {
      throw new Error(`Runway task ${status.toLowerCase()}: ${JSON.stringify(task)}`);
    }
  }
  throw new Error('Runway generation timed out before a completed video was returned.');
}

async function generateReplicateClip({ prompt, aspect, duration }) {
  const input = buildReplicateInput({ prompt, aspect, duration });
  const useVersion = Boolean(REPLICATE_VERSION);
  const endpoint = useVersion
    ? 'https://api.replicate.com/v1/predictions'
    : `https://api.replicate.com/v1/models/${REPLICATE_MODEL}/predictions`;
  const requestBody = useVersion ? { version: REPLICATE_VERSION, input } : { input };

  const createResponse = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${REPLICATE_API_TOKEN}`,
      'Content-Type': 'application/json',
      'Prefer': 'wait=5'
    },
    body: JSON.stringify(requestBody)
  });

  let prediction = await parseProviderJson(createResponse, 'Replicate prediction failed');
  const predictionId = prediction.id;
  if (!predictionId) throw new Error(`Replicate did not return a prediction id: ${JSON.stringify(prediction)}`);

  if (!isReplicateDone(prediction.status)) {
    prediction = await pollReplicatePrediction(predictionId);
  }

  if (String(prediction.status).toLowerCase() !== 'succeeded') {
    throw new Error(`Replicate prediction did not succeed: ${JSON.stringify(prediction)}`);
  }

  const outputUrl = extractOutputUrl(prediction.output);
  if (!outputUrl) throw new Error(`Replicate finished but returned no video URL: ${JSON.stringify(prediction)}`);
  return { taskId: predictionId, outputUrl, providerStatus: prediction.status };
}

async function pollReplicatePrediction(predictionId) {
  const maxAttempts = 160;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await sleep(attempt === 0 ? 2500 : 5000 + Math.floor(Math.random() * 1000));
    const response = await fetch(`https://api.replicate.com/v1/predictions/${encodeURIComponent(predictionId)}`, {
      headers: { 'Authorization': `Bearer ${REPLICATE_API_TOKEN}` }
    });
    const prediction = await parseProviderJson(response, 'Replicate polling failed');
    if (isReplicateDone(prediction.status)) return prediction;
  }
  throw new Error('Replicate generation timed out before a completed video was returned.');
}

function buildReplicateInput({ prompt, aspect, duration }) {
  const width = aspect === '9:16' ? 720 : 1280;
  const height = aspect === '9:16' ? 1280 : 720;
  const template = process.env.REPLICATE_INPUT_TEMPLATE;
  if (template) {
    const parsed = JSON.parse(template);
    return replaceTemplateValues(parsed, {
      prompt,
      aspect,
      aspect_ratio: aspect,
      duration: Math.round(duration),
      width,
      height
    });
  }
  return {
    prompt,
    aspect_ratio: aspect,
    duration: Math.round(duration),
    width,
    height
  };
}

function replaceTemplateValues(value, replacements) {
  if (typeof value === 'string') {
    return value.replace(/\{\{(prompt|aspect|aspect_ratio|duration|width|height)\}\}/g, (_, key) => String(replacements[key]));
  }
  if (Array.isArray(value)) return value.map(item => replaceTemplateValues(item, replacements));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, replaceTemplateValues(child, replacements)]));
  }
  return value;
}

function isReplicateDone(status) {
  return ['succeeded', 'failed', 'canceled', 'cancelled'].includes(String(status || '').toLowerCase());
}

function buildSegmentPrompt(prompt, style, aspect, index, total) {
  const motion = total > 1
    ? `This is clip ${index + 1} of ${total}; keep subject, lighting, location, and camera style consistent with the other clips.`
    : 'Create one complete realistic video clip.';
  const styleText = style && style !== 'auto' ? `Visual style: ${style}.` : 'Visual style: cinematic, photorealistic, natural lighting.';
  const framing = aspect === '9:16' ? 'vertical 9:16 social video framing' : 'landscape 16:9 cinematic framing';
  return `${prompt}\n\n${styleText}\n${motion}\nUse ${framing}. Realistic camera movement, natural physics, clean composition, no random text overlays, no distorted hands, no watermark.`;
}

async function stitchClips(jobId, urls) {
  const jobDir = path.join(TMP_DIR, jobId);
  await ensureDir(jobDir);
  const files = [];
  for (let i = 0; i < urls.length; i++) {
    const filePath = path.join(jobDir, `clip_${String(i + 1).padStart(3, '0')}.mp4`);
    await downloadToFile(urls[i], filePath);
    files.push(filePath);
  }

  const listPath = path.join(jobDir, 'list.txt');
  await fsp.writeFile(listPath, files.map(file => `file '${file.replace(/'/g, "'\\''")}'`).join('\n'));
  const outputPath = path.join(RENDERS_DIR, `${jobId}.mp4`);
  try {
    await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outputPath]);
  } catch (_) {
    await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-vf', 'format=yuv420p', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', outputPath]);
  }
  return { path: outputPath, url: `/renders/${jobId}.mp4` };
}

async function downloadToFile(url, filePath) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download generated clip ${response.status}`);
  const arrayBuffer = await response.arrayBuffer();
  await fsp.writeFile(filePath, Buffer.from(arrayBuffer));
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-1200)}`));
    });
  });
}

async function proxyDownload(remoteUrl, res) {
  const parsed = new URL(remoteUrl);
  if (parsed.protocol !== 'https:') {
    return sendJson(res, 400, { ok: false, error: 'Only HTTPS video URLs can be downloaded.' });
  }
  const response = await fetch(remoteUrl);
  if (!response.ok) return sendJson(res, 502, { ok: false, error: `Could not fetch generated video: ${response.status}` });
  const contentType = response.headers.get('content-type') || 'video/mp4';
  const ext = contentType.includes('webm') ? 'webm' : contentType.includes('quicktime') ? 'mov' : 'mp4';
  const buffer = Buffer.from(await response.arrayBuffer());
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Content-Disposition': `attachment; filename="real-ai-video-${Date.now()}.${ext}"`,
    'Cache-Control': 'no-store'
  });
  res.end(buffer);
}

async function parseProviderJson(response, label) {
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch (_) { data = { raw: text }; }
  if (!response.ok) {
    const message = data.error || data.message || data.detail || JSON.stringify(data);
    throw new Error(`${label}: ${response.status} ${message}`);
  }
  return data;
}

function extractOutputUrl(output) {
  if (!output) return '';
  if (typeof output === 'string') return output;
  if (Array.isArray(output)) {
    for (const item of output) {
      const found = extractOutputUrl(item);
      if (found) return found;
    }
  }
  if (typeof output === 'object') {
    return output.url || output.uri || output.video || output.video_url || output.output || '';
  }
  return '';
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    value = value.replace(/^['"]|['"]$/g, '');
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data, null, 2));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('Request body too large.'));
      }
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch (error) { reject(error); }
    });
    req.on('error', reject);
  });
}

function isAuthorized(req) {
  const auth = req.headers.authorization || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const xApiKey = String(req.headers['x-api-key'] || '').trim();
  const provided = bearer || xApiKey;
  return safeEqual(provided, VIDEO_API_KEY);
}

function safeEqual(a, b) {
  const aBuffer = Buffer.from(String(a));
  const bBuffer = Buffer.from(String(b));
  if (aBuffer.length !== bBuffer.length) return false;
  return crypto.timingSafeEqual(aBuffer, bBuffer);
}

function serveStatic(pathname, res) {
  const cleanPath = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const requestedPath = path.normalize(path.join(ROOT, cleanPath));
  if (!requestedPath.startsWith(ROOT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  fs.stat(requestedPath, (error, stat) => {
    if (error || !stat.isFile()) {
      const fallback = path.join(ROOT, 'index.html');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(fallback).pipe(res);
    }
    const ext = path.extname(requestedPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': contentTypes[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600'
    });
    fs.createReadStream(requestedPath).pipe(res);
  });
}

function clampNumber(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, number));
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
async function ensureDir(dir) { await fsp.mkdir(dir, { recursive: true }); }
