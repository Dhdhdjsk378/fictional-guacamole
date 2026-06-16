const form = document.getElementById('generatorForm');
const promptInput = document.getElementById('prompt');
const promptCount = document.getElementById('promptCount');
const aspectSelect = document.getElementById('aspect');
const durationRange = document.getElementById('duration');
const durationNumber = document.getElementById('durationNumber');
const styleSelect = document.getElementById('style');
const apiKeyInput = document.getElementById('apiKey');
const apiKeyField = document.getElementById('apiKeyField');
const fpsSelect = document.getElementById('fps');
const musicToggle = document.getElementById('music');
const captionsToggle = document.getElementById('captions');
const generateBtn = document.getElementById('generateBtn');
const stopBtn = document.getElementById('stopBtn');
const downloadLink = document.getElementById('downloadLink');
const canvas = document.getElementById('videoCanvas');
const ctx = canvas.getContext('2d');
const canvasWrap = document.getElementById('canvasWrap');
const progress = document.getElementById('progress');
const progressText = document.getElementById('progressText');
const statusText = document.getElementById('statusText');
const renderSize = document.getElementById('renderSize');
const timeline = document.getElementById('timeline');
const themePill = document.getElementById('themePill');
const generationMode = document.getElementById('generationMode');
const realProviderNotice = document.getElementById('realProviderNotice');
const resultVideo = document.getElementById('resultVideo');
const resultVideoWrap = document.getElementById('resultVideoWrap');
const clipList = document.getElementById('clipList');
const aiProviderPill = document.getElementById('aiProviderPill');

let recorder = null;
let chunks = [];
let animationId = null;
let stopRequested = false;
let audioContext = null;
let audioNodes = [];
let currentPlan = null;
let previewStart = performance.now();
let apiOnline = false;
let apiRequired = false;
let realAiAvailable = false;
let realAiProvider = null;
let realAiModel = null;
let maxRealClipSeconds = 5;
let maxAiSegments = 1;
let aiAbortController = null;

const THEMES = {
  space: {
    name: 'Space cinematic',
    colors: ['#08051f', '#111a44', '#511b75', '#06b6d4'],
    accent: '#a78bfa',
    keywords: ['space', 'star', 'stars', 'galaxy', 'moon', 'milky', 'astronomy', 'cosmic', 'planet', 'nebula', 'telescope', 'sky']
  },
  cyber: {
    name: 'Cyber neon',
    colors: ['#050816', '#0f172a', '#312e81', '#22d3ee'],
    accent: '#67e8f9',
    keywords: ['ai', 'future', 'futuristic', 'neon', 'cyber', 'tech', 'robot', 'digital', 'app', 'software']
  },
  nature: {
    name: 'Nature travel',
    colors: ['#03140e', '#064e3b', '#166534', '#bef264'],
    accent: '#86efac',
    keywords: ['nature', 'forest', 'mountain', 'travel', 'sunrise', 'hike', 'earth', 'green']
  },
  ocean: {
    name: 'Ocean cinematic',
    colors: ['#031425', '#075985', '#0891b2', '#bae6fd'],
    accent: '#7dd3fc',
    keywords: ['ocean', 'sea', 'water', 'wave', 'beach', 'blue', 'underwater']
  },
  city: {
    name: 'City commercial',
    colors: ['#111827', '#1f2937', '#7c2d12', '#fbbf24'],
    accent: '#fcd34d',
    keywords: ['city', 'street', 'business', 'commercial', 'brand', 'product', 'launch']
  },
  minimal: {
    name: 'Clean minimal',
    colors: ['#050505', '#111827', '#334155', '#f8fafc'],
    accent: '#f8fafc',
    keywords: ['clean', 'minimal', 'simple', 'premium', 'modern']
  }
};

const fillerPhrases = [
  'Built from your prompt',
  'Cinematic motion',
  'Fast visual story',
  'Designed for social video',
  'Ready to download',
  'Made in the browser'
];


async function loadServerConfig() {
  try {
    const response = await fetch('/api/config', { cache: 'no-store' });
    if (!response.ok) return;
    const config = await response.json();
    apiOnline = true;
    apiRequired = Boolean(config.apiRequired);
    realAiAvailable = Boolean(config.realAiAvailable);
    realAiProvider = config.realAiProvider || null;
    realAiModel = config.realAiModel || null;
    maxRealClipSeconds = Number(config.maxRealClipSeconds || 5);
    maxAiSegments = Number(config.maxAiSegments || 1);

    if (apiRequired && apiKeyField) {
      apiKeyField.classList.remove('hidden');
      statusText.textContent = 'Backend API protection is on. Paste your private key to generate.';
    }

    if (aiProviderPill) {
      aiProviderPill.textContent = realAiAvailable
        ? `Real AI: ${realAiProvider}${realAiModel ? ` / ${realAiModel}` : ''}`
        : 'Real AI: not connected';
    }
    if (realProviderNotice) {
      if (realAiAvailable) {
        realProviderNotice.textContent = `Realistic mode is connected to ${realAiProvider}. Provider clips are ${maxRealClipSeconds}s each; MAX_AI_SEGMENTS is ${maxAiSegments}.`;
      } else {
        realProviderNotice.textContent = 'Realistic mode needs RUNWAYML_API_SECRET or REPLICATE_API_TOKEN in .env. Browser animation mode still works without an AI provider.';
      }
    }
    if (generationMode && realAiAvailable) generationMode.value = 'real';
  } catch (_) {
    apiOnline = false;
    apiRequired = false;
    realAiAvailable = false;
    if (realProviderNotice) realProviderNotice.textContent = 'Backend is offline. Only browser animation mode can run from a static HTML page.';
    if (aiProviderPill) aiProviderPill.textContent = 'Backend offline';
  }
}

async function authorizeVideoJob({ prompt, duration, aspect, style, fps }) {
  if (!apiOnline || !apiRequired) return true;
  const key = apiKeyInput.value.trim();
  if (!key) {
    statusText.textContent = 'Paste your private API key first.';
    apiKeyInput.focus();
    return false;
  }

  statusText.textContent = 'Checking API key...';
  try {
    const response = await fetch('/api/create-job', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${key}`
      },
      body: JSON.stringify({ prompt, duration, aspect, style, fps })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      statusText.textContent = data.error || 'API key rejected.';
      return false;
    }
    statusText.textContent = `API key accepted. Job ${data.jobId || 'created'}.`;
    return true;
  } catch (error) {
    statusText.textContent = 'Could not reach the API backend. Run npm start or use the static local mode.';
    return false;
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || min));
}

function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return Math.abs(hash >>> 0);
}

function seededRandom(seed) {
  let state = seed || 123456789;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function splitPrompt(text) {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const sentenceParts = cleaned.split(/[.!?]+/).map(s => s.trim()).filter(Boolean);
  const commaParts = cleaned.split(/[,;:]+/).map(s => s.trim()).filter(Boolean);
  const parts = sentenceParts.length >= 3 ? sentenceParts : commaParts;
  return parts.map(part => part.slice(0, 86));
}

function getTheme(prompt, selectedStyle) {
  if (selectedStyle !== 'auto') return THEMES[selectedStyle];
  const lower = prompt.toLowerCase();
  let best = THEMES.space;
  let bestScore = -1;
  Object.values(THEMES).forEach(theme => {
    const score = theme.keywords.reduce((sum, word) => sum + (lower.includes(word) ? 1 : 0), 0);
    if (score > bestScore) {
      best = theme;
      bestScore = score;
    }
  });
  return bestScore <= 0 ? THEMES.cyber : best;
}

function createPlan(prompt, duration, selectedStyle) {
  const theme = getTheme(prompt, selectedStyle);
  const parts = splitPrompt(prompt);
  const sceneCount = clamp(Math.ceil(duration / 12), 3, 14);
  const sceneLength = duration / sceneCount;
  const seed = hashText(prompt + duration + theme.name);
  const random = seededRandom(seed);
  const words = prompt.toLowerCase().match(/[a-z0-9]+/g) || [];
  const important = words
    .filter(w => w.length > 3 && !['with','that','this','from','your','make','video','about','into','have','will','want'].includes(w))
    .slice(0, 18);

  const scenes = Array.from({ length: sceneCount }, (_, index) => {
    const part = parts[index % Math.max(parts.length, 1)] || fillerPhrases[index % fillerPhrases.length];
    const key = important[index % Math.max(important.length, 1)] || 'video';
    return {
      index,
      start: index * sceneLength,
      end: (index + 1) * sceneLength,
      title: index === 0 ? 'Hook' : index === sceneCount - 1 ? 'Final CTA' : `Scene ${index + 1}`,
      text: index === sceneCount - 1 ? buildCTA(prompt) : cleanCaption(part, key),
      camera: random() > .5 ? 'push' : 'drift',
      particles: Math.floor(70 + random() * 150),
      offset: random() * 1000,
    };
  });
  return { prompt, duration, theme, scenes, seed };
}

function buildCTA(prompt) {
  const lower = prompt.toLowerCase();
  if (lower.includes('download')) return 'Download now';
  if (lower.includes('subscribe')) return 'Subscribe today';
  if (lower.includes('visit')) return 'Visit the website';
  if (lower.includes('app')) return 'Try the app today';
  return 'Create your next video';
}

function cleanCaption(text, key) {
  let caption = text.trim();
  if (caption.length < 18) caption = `A cinematic moment about ${key}`;
  return caption.charAt(0).toUpperCase() + caption.slice(1);
}

function setCanvasSize(aspect) {
  const isVertical = aspect === '9:16';
  canvas.width = isVertical ? 720 : 1280;
  canvas.height = isVertical ? 1280 : 720;
  canvasWrap.classList.toggle('landscape', !isVertical);
  renderSize.textContent = `${canvas.width} × ${canvas.height}`;
}

function drawPreview() {
  if (recorder && recorder.state === 'recording') return;
  const duration = clamp(durationNumber.value, 5, 300);
  const prompt = promptInput.value || promptInput.placeholder;
  currentPlan = createPlan(prompt, duration, styleSelect.value);
  themePill.textContent = currentPlan.theme.name;
  drawFrame((performance.now() - previewStart) / 1000, currentPlan, false);
  animationId = requestAnimationFrame(drawPreview);
}

function getScene(plan, t) {
  return plan.scenes.find(scene => t >= scene.start && t < scene.end) || plan.scenes[plan.scenes.length - 1];
}

function sceneProgress(scene, t) {
  return clamp((t - scene.start) / (scene.end - scene.start), 0, 1);
}

function drawFrame(timeSeconds, plan, useActualTime = true) {
  const t = useActualTime ? timeSeconds : timeSeconds % Math.max(8, plan.duration);
  const scene = getScene(plan, t);
  const p = sceneProgress(scene, t);
  const w = canvas.width;
  const h = canvas.height;
  const random = seededRandom(plan.seed + scene.index * 999);

  drawBackground(plan.theme, t, p, scene);
  drawThemeElements(plan.theme, t, p, scene, random);
  drawLightLeaks(plan.theme, t, p);
  drawFocusFrame(plan.theme, t);

  if (captionsToggle.checked) {
    drawText(scene, plan, p);
  }

  drawProgressBar(t / plan.duration);
}

function drawBackground(theme, t, p, scene) {
  const w = canvas.width;
  const h = canvas.height;
  const gradient = ctx.createLinearGradient(0, 0, w, h);
  const pulse = (Math.sin(t * .35 + scene.index) + 1) / 2;
  gradient.addColorStop(0, theme.colors[0]);
  gradient.addColorStop(.42 + pulse * .08, theme.colors[1]);
  gradient.addColorStop(1, theme.colors[2]);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  const radial = ctx.createRadialGradient(w * (.25 + .2 * Math.sin(t * .1)), h * (.25 + .25 * Math.cos(t * .12)), 10, w * .5, h * .45, Math.max(w, h) * .75);
  radial.addColorStop(0, hexToRgba(theme.colors[3], .24));
  radial.addColorStop(.45, hexToRgba(theme.accent, .09));
  radial.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, w, h);
}

function drawThemeElements(theme, t, p, scene, random) {
  if (theme === THEMES.space) drawSpace(t, p, scene, random);
  else if (theme === THEMES.ocean) drawOcean(t, p, scene, random);
  else if (theme === THEMES.nature) drawNature(t, p, scene, random);
  else if (theme === THEMES.city) drawCity(t, p, scene, random);
  else if (theme === THEMES.minimal) drawMinimal(t, p, scene, random);
  else drawCyber(t, p, scene, random);
}

function drawSpace(t, p, scene, random) {
  const w = canvas.width;
  const h = canvas.height;
  const zoom = 1 + p * .12;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(zoom, zoom);
  ctx.translate(-w / 2, -h / 2);

  for (let i = 0; i < scene.particles; i++) {
    const x = (random() * w + Math.sin(t * .05 + i) * 28) % w;
    const y = (random() * h + t * (10 + random() * 18)) % h;
    const r = random() * 2.2 + .3;
    const a = .35 + random() * .65;
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 3; i++) {
    const x = w * (.25 + i * .25) + Math.sin(t * .18 + i) * 70;
    const y = h * (.26 + .08 * i) + Math.cos(t * .13 + i) * 60;
    const g = ctx.createRadialGradient(x, y, 4, x, y, 160 + i * 80);
    g.addColorStop(0, i === 1 ? 'rgba(103,232,249,.82)' : 'rgba(167,139,250,.7)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 180 + i * 80, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawCyber(t, p, scene, random) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.save();
  ctx.globalAlpha = .42;
  ctx.strokeStyle = 'rgba(103,232,249,.55)';
  ctx.lineWidth = 2;
  const horizon = h * .64;
  for (let i = 0; i < 18; i++) {
    const y = horizon + Math.pow(i / 17, 2) * h * .45 + ((t * 48) % 42);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  for (let i = -12; i <= 12; i++) {
    const x = w / 2 + i * w * .08;
    ctx.beginPath();
    ctx.moveTo(w / 2, horizon);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  ctx.restore();

  for (let i = 0; i < 26; i++) {
    const x = (random() * w + Math.sin(t + i) * 20) % w;
    const y = random() * h * .7;
    const ww = 30 + random() * 120;
    const hh = 3 + random() * 10;
    ctx.fillStyle = random() > .5 ? 'rgba(139,92,246,.35)' : 'rgba(34,211,238,.35)';
    ctx.fillRect(x, y, ww, hh);
  }
}

function drawOcean(t, p, scene, random) {
  const w = canvas.width;
  const h = canvas.height;
  for (let layer = 0; layer < 6; layer++) {
    ctx.beginPath();
    const baseY = h * (.48 + layer * .085);
    ctx.moveTo(0, h);
    ctx.lineTo(0, baseY);
    for (let x = 0; x <= w; x += 18) {
      const y = baseY + Math.sin(x * .012 + t * (1 + layer * .15) + layer) * (20 + layer * 5);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = `rgba(186,230,253,${.07 + layer * .035})`;
    ctx.fill();
  }

  for (let i = 0; i < 60; i++) {
    const x = (random() * w + t * (20 + random() * 20)) % w;
    const y = h * .48 + random() * h * .42;
    ctx.fillStyle = 'rgba(255,255,255,.22)';
    ctx.fillRect(x, y, 10 + random() * 30, 2);
  }
}

function drawNature(t, p, scene, random) {
  const w = canvas.width;
  const h = canvas.height;
  for (let layer = 0; layer < 5; layer++) {
    ctx.beginPath();
    const base = h * (.48 + layer * .11);
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += w / 8) {
      const peak = base - (80 + layer * 34) - Math.sin(x * .01 + layer) * 55;
      ctx.lineTo(x, peak);
      ctx.lineTo(x + w / 16, base - 10);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = `rgba(${8 + layer * 12}, ${70 + layer * 18}, ${48 + layer * 12}, ${.42 + layer * .09})`;
    ctx.fill();
  }

  for (let i = 0; i < 80; i++) {
    const x = (random() * w + Math.sin(t * .2 + i) * 10) % w;
    const y = (random() * h + t * (12 + random() * 20)) % h;
    ctx.fillStyle = 'rgba(190,242,100,.2)';
    ctx.beginPath();
    ctx.ellipse(x, y, 2 + random() * 5, 8 + random() * 10, random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawCity(t, p, scene, random) {
  const w = canvas.width;
  const h = canvas.height;
  const ground = h * .76;
  for (let i = 0; i < 28; i++) {
    const bw = 24 + random() * 70;
    const bh = 80 + random() * h * .42;
    const x = (i / 28) * w + Math.sin(scene.index + i) * 20;
    const y = ground - bh;
    ctx.fillStyle = `rgba(15,23,42,${.66 + random() * .24})`;
    ctx.fillRect(x, y, bw, bh);
    ctx.fillStyle = 'rgba(251,191,36,.28)';
    for (let wy = y + 14; wy < ground - 14; wy += 28) {
      for (let wx = x + 8; wx < x + bw - 8; wx += 18) {
        if (random() > .48) ctx.fillRect(wx, wy, 6, 8);
      }
    }
  }
  ctx.fillStyle = 'rgba(251,191,36,.85)';
  ctx.beginPath();
  ctx.arc(w * .78 + Math.sin(t * .08) * 50, h * .2, Math.min(w, h) * .08, 0, Math.PI * 2);
  ctx.fill();
}

function drawMinimal(t, p, scene, random) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 8; i++) {
    const size = Math.min(w, h) * (.12 + random() * .28);
    const x = w * random() + Math.sin(t * .2 + i) * 50;
    const y = h * random() + Math.cos(t * .2 + i) * 50;
    ctx.strokeStyle = `rgba(248,250,252,${.08 + random() * .16})`;
    ctx.lineWidth = 2 + random() * 5;
    ctx.beginPath();
    ctx.roundRect(x - size / 2, y - size / 2, size, size, size * .18);
    ctx.stroke();
  }
  ctx.restore();
}

function drawLightLeaks(theme, t, p) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 2; i++) {
    const x = w * (.18 + i * .64) + Math.sin(t * .22 + i) * w * .1;
    const y = h * (.2 + i * .42) + Math.cos(t * .15 + i) * h * .08;
    const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * .42);
    g.addColorStop(0, hexToRgba(theme.accent, .18));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

function drawFocusFrame(theme, t) {
  const w = canvas.width;
  const h = canvas.height;
  const vignette = ctx.createRadialGradient(w/2, h/2, Math.min(w,h) * .18, w/2, h/2, Math.max(w,h) * .68);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,.52)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = hexToRgba(theme.accent, .18 + .05 * Math.sin(t));
  ctx.lineWidth = Math.max(2, Math.min(w, h) * .006);
  const pad = Math.min(w, h) * .045;
  ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
}

function drawText(scene, plan, p) {
  const w = canvas.width;
  const h = canvas.height;
  const isVertical = h > w;
  const safeX = isVertical ? w * .09 : w * .08;
  const maxWidth = w - safeX * 2;
  const titleSize = isVertical ? w * .085 : h * .085;
  const bodySize = isVertical ? w * .052 : h * .052;
  const yBase = isVertical ? h * .64 : h * .58;
  const ease = easeOutCubic(Math.min(1, p * 1.8));
  const y = yBase + (1 - ease) * 40;

  ctx.save();
  ctx.globalAlpha = ease;
  drawTextPlate(safeX - 16, y - titleSize * 1.2, maxWidth + 32, titleSize * 3.6);
  ctx.fillStyle = 'rgba(255,255,255,.96)';
  ctx.font = `900 ${titleSize}px Inter, system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.letterSpacing = '-1px';
  wrapText(scene.title, safeX, y - titleSize * .95, maxWidth, titleSize * 1.05, 2);

  ctx.fillStyle = 'rgba(255,255,255,.78)';
  ctx.font = `650 ${bodySize}px Inter, system-ui, sans-serif`;
  wrapText(scene.text, safeX, y + titleSize * .28, maxWidth, bodySize * 1.35, 3);
  ctx.restore();
}

function drawTextPlate(x, y, w, h) {
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.32)';
  ctx.shadowColor = 'rgba(0,0,0,.35)';
  ctx.shadowBlur = 28;
  roundedRect(ctx, x, y, w, h, 26);
  ctx.fill();
  ctx.restore();
}

function drawProgressBar(ratio) {
  const w = canvas.width;
  const h = canvas.height;
  const pad = Math.min(w, h) * .045;
  const barH = Math.max(5, Math.min(w, h) * .007);
  ctx.fillStyle = 'rgba(255,255,255,.16)';
  roundedRect(ctx, pad, h - pad - barH, w - pad * 2, barH, 999);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.78)';
  roundedRect(ctx, pad, h - pad - barH, (w - pad * 2) * clamp(ratio, 0, 1), barH, 999);
  ctx.fill();
}

function wrapText(text, x, y, maxWidth, lineHeight, maxLines) {
  const words = text.split(' ');
  let line = '';
  let lines = [];
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines - 1) break;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  lines = lines.slice(0, maxLines);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s+\S*$/, '') + '…';
  }
  lines.forEach((lineText, i) => ctx.fillText(lineText, x, y + i * lineHeight));
}

function roundedRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

function hexToRgba(hex, alpha) {
  const normalized = hex.replace('#', '');
  const bigint = parseInt(normalized, 16);
  const r = (bigint >> 16) & 255;
  const g = (bigint >> 8) & 255;
  const b = bigint & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function easeOutCubic(x) { return 1 - Math.pow(1 - x, 3); }

function updateTimeline(plan) {
  timeline.innerHTML = '';
  plan.scenes.forEach(scene => {
    const item = document.createElement('div');
    item.className = 'sceneChip';
    item.innerHTML = `<strong>${scene.title}</strong><span>${scene.text}</span>`;
    timeline.appendChild(item);
  });
}

function createAudioTrack(duration, theme) {
  audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();
  const master = audioContext.createGain();
  master.gain.value = .05;
  master.connect(destination);

  const baseFreq = theme === THEMES.space ? 110 : theme === THEMES.ocean ? 146.83 : theme === THEMES.nature ? 196 : theme === THEMES.city ? 164.81 : 130.81;
  const intervals = [1, 1.25, 1.5, 2];
  intervals.forEach((interval, index) => {
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    osc.type = index % 2 ? 'triangle' : 'sine';
    osc.frequency.value = baseFreq * interval;
    gain.gain.value = .025 / (index + 1);
    osc.connect(gain);
    gain.connect(master);
    osc.start();
    osc.stop(audioContext.currentTime + duration + .5);
    audioNodes.push(osc, gain);
  });

  const lfo = audioContext.createOscillator();
  const lfoGain = audioContext.createGain();
  lfo.frequency.value = .08;
  lfoGain.gain.value = .018;
  lfo.connect(lfoGain);
  lfoGain.connect(master.gain);
  lfo.start();
  lfo.stop(audioContext.currentTime + duration + .5);
  audioNodes.push(lfo, lfoGain, master);
  return destination.stream.getAudioTracks()[0];
}

async function startRecording(plan, fps) {
  stopRequested = false;
  chunks = [];
  downloadLink.classList.add('hidden');
  URL.revokeObjectURL(downloadLink.href);
  progress.value = 0;
  progressText.textContent = '0%';
  statusText.textContent = 'Generating video...';
  generateBtn.disabled = true;
  stopBtn.disabled = false;

  if (animationId) cancelAnimationFrame(animationId);

  const stream = canvas.captureStream(fps);
  if (musicToggle.checked) {
    try {
      const audioTrack = createAudioTrack(plan.duration, plan.theme);
      stream.addTrack(audioTrack);
    } catch (error) {
      console.warn('Audio could not be created:', error);
    }
  }

  const mimeType = getBestMimeType();
  recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 5500000 } : { videoBitsPerSecond: 5500000 });
  recorder.ondataavailable = event => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };

  const finished = new Promise(resolve => {
    recorder.onstop = resolve;
  });

  recorder.start(1000);
  const start = performance.now();

  function render(now) {
    const elapsed = (now - start) / 1000;
    const ratio = clamp(elapsed / plan.duration, 0, 1);
    drawFrame(Math.min(elapsed, plan.duration), plan, true);
    progress.value = ratio * 100;
    progressText.textContent = `${Math.round(ratio * 100)}%`;

    if (!stopRequested && elapsed < plan.duration) {
      animationId = requestAnimationFrame(render);
    } else {
      if (recorder && recorder.state === 'recording') recorder.stop();
      stream.getTracks().forEach(track => track.stop());
    }
  }

  animationId = requestAnimationFrame(render);
  await finished;

  cleanupAudio();
  const format = getFormatFromMime(mimeType);
  const blob = new Blob(chunks, { type: mimeType || format.mime });
  const url = URL.createObjectURL(blob);
  downloadLink.href = url;
  downloadLink.download = `prompt-video-${Date.now()}.${format.extension}`;
  downloadLink.textContent = `Download finished ${format.label}`;
  downloadLink.classList.remove('hidden');

  const fallbackNote = format.extension === 'webm'
    ? ' Your browser does not support MP4 recording, so it exported WebM. Open this site in Safari/iPhone for MP4, or convert the WebM to MP4.'
    : ' MP4 is best for iPhone, QuickTime, Instagram, TikTok, and YouTube.';
  statusText.textContent = (stopRequested ? 'Stopped. Partial video ready.' : 'Finished. Video ready to download.') + fallbackNote;
  progress.value = stopRequested ? progress.value : 100;
  progressText.textContent = stopRequested ? progressText.textContent : '100%';
  generateBtn.disabled = false;
  stopBtn.disabled = true;
  recorder = null;
  previewStart = performance.now();
  drawPreview();
}

function getBestMimeType() {
  if (!window.MediaRecorder) return '';

  // Prefer MP4/H.264 first because Apple Photos, QuickTime, Instagram, TikTok,
  // and YouTube handle MP4 much more reliably than WebM. Browser support varies,
  // so the site falls back to WebM only when MP4 recording is unavailable.
  const types = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4;codecs=h264,aac',
    'video/mp4;codecs=h264',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm'
  ];
  return types.find(type => MediaRecorder.isTypeSupported(type)) || '';
}

function getFormatFromMime(mimeType) {
  if (mimeType && mimeType.toLowerCase().startsWith('video/mp4')) {
    return { extension: 'mp4', label: 'MP4', mime: 'video/mp4' };
  }
  return { extension: 'webm', label: 'WebM', mime: 'video/webm' };
}

function cleanupAudio() {
  audioNodes.forEach(node => {
    try { if (node.stop) node.stop(); } catch (_) {}
    try { if (node.disconnect) node.disconnect(); } catch (_) {}
  });
  audioNodes = [];
  if (audioContext) {
    try { audioContext.close(); } catch (_) {}
    audioContext = null;
  }
}

async function startRealAiGeneration({ prompt, duration, aspect, style, fps }) {
  if (!apiOnline) {
    statusText.textContent = 'Realistic AI mode needs the Node backend. Run npm start, then open http://localhost:3000.';
    return;
  }
  if (!realAiAvailable) {
    statusText.textContent = 'Realistic AI is not connected. Add RUNWAYML_API_SECRET or REPLICATE_API_TOKEN to .env, restart the server, then try again.';
    return;
  }

  const key = apiRequired ? apiKeyInput.value.trim() : '';
  if (apiRequired && !key) {
    statusText.textContent = 'Paste your private website API key first.';
    apiKeyInput.focus();
    return;
  }

  if (animationId) cancelAnimationFrame(animationId);
  cleanupAudio();
  downloadLink.classList.add('hidden');
  clipList.innerHTML = '';
  resultVideoWrap.classList.add('hidden');
  resultVideo.removeAttribute('src');
  resultVideo.load();

  const totalPossible = Math.min(duration, maxRealClipSeconds * maxAiSegments);
  const willBeShorter = totalPossible < duration;
  progress.value = 7;
  progressText.textContent = 'Starting';
  statusText.textContent = willBeShorter
    ? `Generating realistic AI video. Current backend settings can create about ${totalPossible}s from this provider. Increase MAX_AI_SEGMENTS for longer output.`
    : 'Generating realistic AI video with the provider. This can take several minutes.';
  generateBtn.disabled = true;
  stopBtn.disabled = false;
  stopBtn.textContent = 'Cancel';
  aiAbortController = new AbortController();

  let fakeProgress = 7;
  const progressTimer = setInterval(() => {
    fakeProgress = Math.min(92, fakeProgress + Math.max(1, (100 - fakeProgress) * 0.035));
    progress.value = fakeProgress;
    progressText.textContent = `${Math.round(fakeProgress)}%`;
  }, 1800);

  try {
    const response = await fetch('/api/generate-real-video', {
      method: 'POST',
      signal: aiAbortController.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { 'Authorization': `Bearer ${key}` } : {})
      },
      body: JSON.stringify({ prompt, duration, aspect, style, fps })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || 'Realistic AI generation failed.');

    clearInterval(progressTimer);
    progress.value = 100;
    progressText.textContent = '100%';

    resultVideo.src = data.outputUrl;
    resultVideoWrap.classList.remove('hidden');
    downloadLink.href = data.downloadUrl || data.outputUrl;
    downloadLink.download = `real-ai-video-${Date.now()}.mp4`;
    downloadLink.textContent = data.stitched ? 'Download stitched MP4 video' : 'Download realistic AI video';
    downloadLink.classList.remove('hidden');

    if (Array.isArray(data.clips) && data.clips.length > 1) {
      clipList.innerHTML = data.clips.map(clip => `
        <a href="${escapeHtml(clip.outputUrl)}" target="_blank" rel="noopener">Clip ${clip.index}: open video</a>
      `).join('');
    }

    statusText.textContent = data.note || 'Finished. Realistic AI video ready.';
    if (data.stitchError) statusText.textContent += ` Stitch note: ${data.stitchError}`;
  } catch (error) {
    clearInterval(progressTimer);
    if (error.name === 'AbortError') {
      statusText.textContent = 'Cancelled the browser request. The provider may still finish the task in your provider account.';
    } else {
      statusText.textContent = error.message || 'Realistic AI generation failed.';
    }
    progressText.textContent = 'Error';
  } finally {
    aiAbortController = null;
    generateBtn.disabled = false;
    stopBtn.disabled = true;
    stopBtn.textContent = 'Stop';
    previewStart = performance.now();
    drawPreview();
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[char]));
}

function syncDuration(source) {
  const value = clamp(source.value, 5, 300);
  durationRange.value = value;
  durationNumber.value = value;
}

promptInput.addEventListener('input', () => {
  promptCount.textContent = promptInput.value.length;
  currentPlan = createPlan(promptInput.value || promptInput.placeholder, clamp(durationNumber.value, 5, 300), styleSelect.value);
  themePill.textContent = currentPlan.theme.name;
  updateTimeline(currentPlan);
});

durationRange.addEventListener('input', () => {
  syncDuration(durationRange);
  currentPlan = createPlan(promptInput.value || promptInput.placeholder, clamp(durationNumber.value, 5, 300), styleSelect.value);
  updateTimeline(currentPlan);
});

durationNumber.addEventListener('input', () => {
  syncDuration(durationNumber);
  currentPlan = createPlan(promptInput.value || promptInput.placeholder, clamp(durationNumber.value, 5, 300), styleSelect.value);
  updateTimeline(currentPlan);
});

aspectSelect.addEventListener('change', () => setCanvasSize(aspectSelect.value));
styleSelect.addEventListener('change', () => {
  currentPlan = createPlan(promptInput.value || promptInput.placeholder, clamp(durationNumber.value, 5, 300), styleSelect.value);
  themePill.textContent = currentPlan.theme.name;
  updateTimeline(currentPlan);
});

if (generationMode) {
  generationMode.addEventListener('change', () => {
    if (generationMode.value === 'real') {
      statusText.textContent = realAiAvailable
        ? 'Realistic AI mode selected. The backend will call the connected provider.'
        : 'Realistic AI mode selected, but no provider key is connected yet.';
    } else {
      statusText.textContent = 'Browser animation mode selected. This works without an AI provider.';
    }
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const prompt = promptInput.value.trim();
  if (!prompt) {
    promptInput.focus();
    statusText.textContent = 'Enter a prompt first.';
    return;
  }
  const duration = clamp(durationNumber.value, 5, 300);
  const aspect = aspectSelect.value;
  const style = styleSelect.value;
  const fps = Number(fpsSelect.value);

  setCanvasSize(aspect);

  if (generationMode && generationMode.value === 'real') {
    await startRealAiGeneration({ prompt, duration, aspect, style, fps });
    return;
  }

  const authorized = await authorizeVideoJob({ prompt, duration, aspect, style, fps });
  if (!authorized) return;
  const plan = createPlan(prompt, duration, style);
  updateTimeline(plan);
  themePill.textContent = plan.theme.name;
  await startRecording(plan, fps);
});

stopBtn.addEventListener('click', () => {
  if (aiAbortController) {
    aiAbortController.abort();
    statusText.textContent = 'Cancelling request...';
    return;
  }
  stopRequested = true;
  statusText.textContent = 'Stopping...';
});

loadServerConfig();
setCanvasSize(aspectSelect.value);
currentPlan = createPlan(promptInput.placeholder, clamp(durationNumber.value, 5, 300), styleSelect.value);
updateTimeline(currentPlan);
drawPreview();
