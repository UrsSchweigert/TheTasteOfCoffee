// Calls one fal.ai model and writes the images it returns.
// Usage: node scripts/art/fal.mjs <model> <request.json> <output-prefix>
//
// - No key is stored here. If the environment has FAL_KEY the script sends it; if not, it sends
//   no credential and relies on an outbound proxy that adds it (the agent sandbox does that).
//   The key is never printed.
// - Run with NODE_USE_ENV_PROXY=1 so Node's fetch uses HTTPS_PROXY (Node 22).
// - sync_mode is forced to true: the model then returns the image inline as a data: URI. In the
//   sandbox the fal.media hosts that serve normal result URLs are blocked, so without sync_mode
//   the download fails.
// - A value of image_url that starts with @ is read from that file and sent as a data: URI.
import { readFileSync, writeFileSync } from 'node:fs';

const [model, requestFile, prefix] = process.argv.slice(2);
if (!model || !requestFile || !prefix) {
  console.error('usage: node fal.mjs <model> <request.json> <output-prefix>');
  process.exit(2);
}
const body = JSON.parse(readFileSync(requestFile, 'utf8'));
body.sync_mode = true;
if (typeof body.image_url === 'string' && body.image_url.startsWith('@')) {
  const file = body.image_url.slice(1);
  const mime = file.endsWith('.png') ? 'image/png' : 'image/jpeg';
  body.image_url = `data:${mime};base64,${readFileSync(file).toString('base64')}`;
}
const headers = { 'Content-Type': 'application/json' };
if (process.env.FAL_KEY) headers.Authorization = `Key ${process.env.FAL_KEY}`;

const response = await fetch(`https://fal.run/${model}`, { method: 'POST', headers, body: JSON.stringify(body) });
const text = await response.text();
if (!response.ok) {
  console.log('ERR', response.status, text.slice(0, 600));
  process.exit(1);
}
const result = JSON.parse(text);
const images = result.images ?? (result.image ? [result.image] : []);
let i = 0;
for (const image of images) {
  const bytes = image.url.startsWith('data:')
    ? Buffer.from(image.url.split(',')[1], 'base64')
    : Buffer.from(await (await fetch(image.url)).arrayBuffer());
  const ext = (image.content_type ?? 'image/png').includes('png') ? 'png' : 'jpg';
  const file = `${prefix}${images.length > 1 ? `-${i}` : ''}.${ext}`;
  writeFileSync(file, bytes);
  console.log('OUT', file, bytes.length, image.width, image.height);
  i++;
}
console.log('seed', result.seed);
