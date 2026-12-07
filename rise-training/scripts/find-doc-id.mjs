import { readFileSync } from 'node:fs';

const html = readFileSync(process.argv[2], 'utf8');
const grab = (pattern) => [...html.matchAll(pattern)].map((match) => match[1]);
console.log(JSON.stringify({
  bytes: html.length,
  documentIds: [...new Set(grab(/documentId\\?":\\?"([^"\\]+)/g))],
  tabIds: [...new Set(grab(/tabId\\?":\\?"([^"\\]+)/g))],
  urls: [...new Set(grab(/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]+)/g))],
  docsReady: /docsReady\\?":\s*true/.test(html) || html.includes('"docsReady":true'),
}, null, 2));
