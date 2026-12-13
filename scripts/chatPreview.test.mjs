import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CARDS, SPECIALTY_EN } from '../apps/pages/lib/chatPreview.js';
import { SPECIALTIES, cardList } from './chatPreviewCards.mjs';

// Four lists name the same specialties: the shared package (CHAT_PREVIEW_CARDS), the Pages library (CARDS, SPECIALTY_EN), the card generator (SPECIALTIES) and the web app's public names
// (SPECIALTY_NAMES). A specialty added in one and not in the others would get no card or the wrong words.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

const sharedCards = [...read('packages/shared/src/chatPreview.ts').match(/CHAT_PREVIEW_CARDS = \[([^\]]*)\]/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
const webNames = Object.fromEntries([...read('apps/web/src/features/portfolio/specialtyNames.ts').matchAll(/^\s+([a-z]+): \{ en: '([^']*)', ar: '([^']*)' \}/gm)].map((m) => [m[1], { en: m[2], ar: m[3] }]));

test('the shared package, the Pages library, the card maker and the web app list the same specialties', () => {
  assert.deepEqual(CARDS, sharedCards);
  assert.deepEqual(Object.keys(SPECIALTIES), sharedCards);
  assert.deepEqual(Object.keys(webNames), sharedCards);
  assert.deepEqual(Object.keys(SPECIALTY_EN), sharedCards);
});

test('the names on the ready-made cards are the web app\'s names in both languages', () => {
  for (const card of sharedCards) {
    assert.equal(SPECIALTIES[card].en, webNames[card].en, card);
    assert.equal(SPECIALTIES[card].ar, webNames[card].ar, card);
    assert.equal(SPECIALTY_EN[card], webNames[card].en, card);
  }
});

test('the card maker draws every specialty, the patient page and the landing page in both languages', () => {
  const names = cardList().map(([name]) => name).sort();
  const want = ['en', 'ar'].flatMap((lang) => [...sharedCards, 'patient', 'default'].map((c) => `${c}-${lang}.jpg`)).sort();
  assert.deepEqual(names, want);
});

test('the static page carries a complete generic card for every chat app (title, description, picture with its size, twitter card, theme colour, touch icon)', () => {
  const html = read('apps/web/index.html');
  const head = html.slice(0, html.indexOf('</head>'));
  const has = (re) => assert.match(head, re);
  has(/<title>CaseCapture — Dental case presentations<\/title>/);
  has(/name="description" content="[^"]{60,160}"/);
  has(/property="og:type" content="website"/);
  has(/property="og:site_name" content="CaseCapture"/);
  has(/property="og:title"/);
  has(/property="og:description" content="[^"]{60,200}"/);
  has(/property="og:image" content="https:\/\/casecapture\.pro\/og\/default-en\.jpg"/);
  has(/property="og:image:width" content="1200"/);
  has(/property="og:image:height" content="630"/);
  has(/name="twitter:card" content="summary_large_image"/);
  has(/name="twitter:image" content="https:\/\/casecapture\.pro\/og\/default-en\.jpg"/);
  has(/name="theme-color"/);
  has(/rel="apple-touch-icon"/);
});
