import { createPrivateKey, createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ownerId } from '../lib/access.ts';
import { paragraphText, readWeeks, type DocContent } from '../lib/coach-doc.ts';
import { docsConfiguration, type DocsConfig } from '../lib/google.ts';
import { productionProgramme, productionStore } from '../lib/neon.ts';
import { reviewProgramme } from '../lib/programme-review.ts';
import { revisionCovering } from '../lib/prescription.ts';
import { programmeWeek, weekPlans } from '../lib/weeks.ts';
import { todayKey, weekStart } from '../lib/insights.ts';

const issuer = 'https://oauth2.googleapis.com/token';

function b64(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

async function serviceToken(config: DocsConfig, scope: string) {
  const timestamp = Math.floor(Date.now() / 1000);
  const assertion = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: config.clientEmail, scope, aud: issuer, iat: timestamp, exp: timestamp + 300 })}`;
  const signature = createSign('RSA-SHA256').update(assertion).sign(createPrivateKey(config.privateKey), 'base64url');
  const form = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${assertion}.${signature}` });
  const response = await fetch(issuer, { method: 'POST', body: form, cache: 'no-store' });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.access_token !== 'string') throw new Error(`Google auth failed (${response.status}).`);
  return result.access_token as string;
}

function cellText(cell: { content?: DocContent[] }) {
  return (cell.content ?? []).map(paragraphText).join('').trim();
}

function loadEnv(path: string) {
  const text = readFileSync(path, 'utf8');
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || line.trimStart().startsWith('#')) continue;
    names.push(match[1]);
    if (process.env[match[1]]) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    process.env[match[1]] = value.replace(/\\n/g, '\n');
  }
  return names;
}

const envNames = loadEnv(new URL('../.env.local', import.meta.url));
const extraEnv = ['../.env.neon-preview', '../../rise-gym/.env'].flatMap((path) => {
  try { return loadEnv(new URL(path, import.meta.url)); } catch { return [`missing:${path}`]; }
});
const today = todayKey();
const config = docsConfiguration();
if (!config) {
  const store = productionStore();
  const programme = await productionProgramme().load(ownerId);
  const { data } = await store.load(ownerId);
  const live = revisionCovering(programme.state, today);
  console.log(JSON.stringify({
    error: 'Google Docs is not configured in this environment.',
    hasDocId: Boolean(process.env.GOOGLE_DOC_ID),
    hasServiceAccount: Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_JSON),
    envNames,
    extraEnv,
    today,
    startedOn: data.startedOn ?? null,
    docs: data.docs ?? null,
    savedWeekNumbers: Object.keys(data.weeks ?? {}),
    revisionCount: programme.state.revisions.length,
    revisions: programme.state.revisions.map((revision) => ({
      effectiveFrom: revision.effectiveFrom,
      savedAt: revision.savedAt,
      summary: revision.summary,
      weekNote: revision.weekNote,
      deload: revision.deload,
    })),
    live: live ? {
      effectiveFrom: live.effectiveFrom,
      weekNote: live.weekNote,
      days: live.days.map((day) => ({
        day: day.day,
        title: day.title,
        type: day.type,
        note: day.note,
        options: day.options,
        exercises: day.exercises.map((exercise) => `${exercise.name} · ${exercise.sets} × ${exercise.target}`),
      })),
    } : null,
  }, null, 2));
  process.exit(0);
}

const token = await serviceToken(config, 'https://www.googleapis.com/auth/documents');
const docResponse = await fetch(
  `https://docs.googleapis.com/v1/documents/${encodeURIComponent(config.documentId)}?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS`,
  { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
);
if (!docResponse.ok) throw new Error(`Doc read failed (${docResponse.status}).`);
const doc = await docResponse.json() as {
  title?: string;
  tabs?: { tabProperties?: { tabId?: string; title?: string }; documentTab?: { body?: { content?: DocContent[] } }; childTabs?: unknown[] }[];
};

function findTab(tabs: NonNullable<typeof doc.tabs>, tabId: string): (typeof tabs)[number] | undefined {
  for (const tab of tabs) {
    if (tab.tabProperties?.tabId === tabId) return tab;
    const child = findTab((tab.childTabs ?? []) as NonNullable<typeof doc.tabs>, tabId);
    if (child) return child;
  }
}

const tab = findTab(doc.tabs ?? [], config.tabId);
const content = tab?.documentTab?.body?.content ?? [];
const blocks: string[] = [];
for (const item of content) {
  const text = paragraphText(item).trim();
  if (text) blocks.push(text);
  const rows = item.table?.tableRows?.map((row) => row.tableCells.map(cellText).filter(Boolean).join(' | '));
  if (rows?.length) blocks.push(rows.join('\n'));
}

let comments: unknown = 'not-requested';
try {
  const driveToken = await serviceToken(config, 'https://www.googleapis.com/auth/drive.readonly');
  const commentsResponse = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(config.documentId)}/comments?fields=comments(content,resolved,createdTime,modifiedTime,quotedFileContent,author/displayName)&pageSize=100`,
    { headers: { Authorization: `Bearer ${driveToken}` }, cache: 'no-store' },
  );
  comments = commentsResponse.ok ? await commentsResponse.json() : { status: commentsResponse.status };
} catch (error) {
  comments = error instanceof Error ? error.message : 'comments unavailable';
}

const store = productionStore();
const programme = await productionProgramme().load(ownerId);
const { data } = await store.load(ownerId);
const weekNumber = programmeWeek(today, data.startedOn ?? weekStart(today));
const weeks = readWeeks(content, weekNumber, new Date().toISOString());
const review = reviewProgramme(weeks, data, { documentId: config.documentId, tabId: config.tabId });
const live = revisionCovering(programme.state, today);
const livePlans = weekPlans(data, today, weekStart(today), programme);

const summarisePlan = (plans: { day: number; name: string; exercises: { name: string; sets: number; target: string; rest: number; cue: string; coachWeight?: string; coachKg?: number }[] }[]) =>
  plans.map((plan) => ({
    day: plan.day,
    name: plan.name,
    exercises: plan.exercises.map((exercise) => ({
      name: exercise.name,
      sets: exercise.sets,
      target: exercise.target,
      rest: exercise.rest,
      weight: exercise.coachWeight ?? (exercise.coachKg == null ? '' : `${exercise.coachKg} kg`),
      cue: exercise.cue,
    })),
  }));

console.log(JSON.stringify({
  today,
  weekStart: weekStart(today),
  startedOn: data.startedOn ?? null,
  programmeWeek: weekNumber,
  docTitle: doc.title ?? '',
  tabTitle: tab?.tabProperties?.title ?? '',
  savedWeekNumbers: Object.keys(data.weeks ?? {}),
  revisionCount: programme.state.revisions.length,
  liveRevision: live ? { effectiveFrom: live.effectiveFrom, savedAt: live.savedAt, summary: live.summary, weekNote: live.weekNote, deload: live.deload } : null,
  reviewChanges: review.changes,
  docWeeks: weeks.map((week) => ({ number: week.number, notes: week.notes ?? [], plans: summarisePlan(week.plans) })),
  livePlans: summarisePlan(livePlans),
  docText: blocks.join('\n\n'),
  comments,
}, null, 2));
