#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  isValidIsoDate,
  addDaysIso,
  loadEventsFile,
  serializeEventsFile,
  isValidEventUrl,
  pruneExpiredEvents,
  isDuplicateEvent,
  applyEventVerifications,
  applyDiscoveredEvents,
  prependEventsChangelog,
} from './update_events.mjs';

function makeEventsFixture() {
  return {
    lastUpdated: '2026-12-12',
    windowStart: '2026-12-12',
    windowEnd: '2027-01-09',
    events: [
      {
        title: 'Winter Lantern Walk',
        kind: 'dated',
        startDate: '2026-12-10',
        endDate: '2026-12-11',
        dateDisplay: 'Dec 10–11, 2026',
        location: 'Green Lake Park, Seattle',
        region: 'seattle',
        admission: 'free',
        priceBadge: 'Free',
        categories: ['Holiday Lights'],
        description: 'Expired event.',
        costAndParking: 'Free.',
        url: 'https://seattle.gov/events/lanterns',
        linkLabel: 'Details',
        sources: 'seattle.gov',
        verified: true,
        note: '',
        lastChecked: '2026-12-10',
      },
      {
        title: 'Eastside Holiday Concert',
        kind: 'dated',
        startDate: '2026-12-12',
        endDate: '2026-12-12',
        dateDisplay: 'Sat, Dec 12, 2026',
        location: 'Meydenbauer Center, Bellevue',
        region: 'eastside',
        admission: 'paid',
        priceBadge: '$20',
        categories: ['Live Music'],
        description: 'Ends today.',
        costAndParking: '$20.',
        url: 'https://bellevue.com/concert',
        linkLabel: 'Tickets',
        sources: 'bellevue.com',
        verified: true,
        note: '',
        lastChecked: '2026-12-12',
      },
      {
        title: 'Seattle Art Museum Winter Show',
        kind: 'seasonal',
        startDate: '2026-12-12',
        endDate: '2027-01-15',
        dateDisplay: 'Wed–Sun 10 AM – 5 PM',
        location: 'Seattle Art Museum, Downtown Seattle',
        region: 'seattle',
        admission: 'paid',
        priceBadge: 'Ticketed',
        categories: ['Art'],
        description: 'Ongoing exhibit.',
        costAndParking: 'Under $50.',
        url: 'https://www.seattleartmuseum.org/',
        linkLabel: 'Visit SAM',
        sources: 'seattleartmuseum.org',
        verified: true,
        note: '',
        lastChecked: '2026-12-12',
      },
    ],
  };
}

test('isValidIsoDate and addDaysIso handle real dates and month boundaries', () => {
  assert.equal(isValidIsoDate('2026-12-12'), true);
  assert.equal(isValidIsoDate('2026-02-30'), false);
  assert.equal(isValidIsoDate('not-a-date'), false);
  assert.equal(addDaysIso('2026-12-12', 28), '2027-01-09');
});

test('pruneExpiredEvents removes strictly past events and keeps endDate === today', () => {
  const data = makeEventsFixture();
  const { kept, expired } = pruneExpiredEvents(data.events, '2026-12-12');
  assert.deepEqual(
    expired.map((e) => e.title),
    ['Winter Lantern Walk']
  );
  assert.deepEqual(
    kept.map((e) => e.title),
    ['Eastside Holiday Concert', 'Seattle Art Museum Winter Show']
  );
});

test('isDuplicateEvent catches overlapping titles and allows distinct dates for recurring dated shows', () => {
  const existing = [
    {
      title: 'Argosy Christmas Ship',
      kind: 'dated',
      startDate: '2026-12-12',
      endDate: '2026-12-12',
    },
    {
      title: 'Bellevue Ice Rink',
      kind: 'seasonal',
      startDate: '2026-12-12',
      endDate: '2027-01-18',
    },
  ];

  // Same title within 3 days -> duplicate
  assert.equal(
    isDuplicateEvent(
      { title: 'Argosy Christmas Ship (Kirkland)', kind: 'dated', startDate: '2026-12-13', endDate: '2026-12-13' },
      existing
    ),
    true
  );

  // Same title 11 days later -> allowed as separate dated event
  assert.equal(
    isDuplicateEvent(
      { title: 'Argosy Christmas Ship', kind: 'dated', startDate: '2026-12-23', endDate: '2026-12-23' },
      existing
    ),
    false
  );

  // Seasonal duplicate even with different dates
  assert.equal(
    isDuplicateEvent(
      { title: 'Bellevue Ice Rink 2026', kind: 'seasonal', startDate: '2026-12-20', endDate: '2027-01-10' },
      existing
    ),
    true
  );
});

test('applyEventVerifications skips when groundingQueries empty, requires 2 domains to cancel, and updates on high confidence', () => {
  const data = makeEventsFixture();
  const noSearch = applyEventVerifications({
    data,
    todayIso: '2026-12-12',
    apiResult: { groundingQueries: [], parsed: { results: [] } },
  });
  assert.equal(noSearch.warnings.length, 1);
  assert.equal(data.events.length, 3);

  const res = applyEventVerifications({
    data,
    todayIso: '2026-12-13',
    apiResult: {
      groundingQueries: ['Eastside Holiday Concert canceled', 'Seattle Art Museum hours'],
      parsed: {
        results: [
          {
            title: 'Winter Lantern Walk',
            status: 'canceled',
            startDate: '',
            endDate: '',
            dateDisplay: '',
            location: '',
            costAndParking: '',
            url: '',
            note: '',
            evidenceDomains: ['seattletimes.com', 'seattle.gov'],
            confidence: 'high',
          },
          {
            title: 'Eastside Holiday Concert',
            status: 'canceled',
            startDate: '',
            endDate: '',
            dateDisplay: '',
            location: '',
            costAndParking: '',
            url: '',
            note: '',
            evidenceDomains: ['bellevue.com'], // only 1 domain -> do NOT cancel
            confidence: 'high',
          },
          {
            title: 'Seattle Art Museum Winter Show',
            status: 'active',
            startDate: '2026-12-12',
            endDate: '2027-01-20',
            dateDisplay: 'Wed–Sun 10 AM – 5 PM; Thu until 8 PM',
            location: '',
            costAndParking: '',
            url: '',
            note: '',
            evidenceDomains: ['seattleartmuseum.org'],
            confidence: 'high',
          },
        ],
      },
    },
  });

  assert.deepEqual(
    res.canceled.map((c) => c.title),
    ['Winter Lantern Walk']
  );
  const concert = data.events.find((e) => e.title === 'Eastside Holiday Concert');
  assert.ok(concert);
  assert.equal(concert.verified, false);
  assert.match(concert.note, /Possible cancellation/);

  const sam = data.events.find((e) => e.title === 'Seattle Art Museum Winter Show');
  assert.equal(sam.endDate, '2027-01-20');
  assert.equal(sam.dateDisplay, 'Wed–Sun 10 AM – 5 PM; Thu until 8 PM');
});

test('applyDiscoveredEvents rejects invalid dates, redirect URLs, missing domains, and duplicates', () => {
  const data = makeEventsFixture();
  assert.equal(isValidEventUrl('https://vertexaisearch.cloud.google.com/redirect/123'), false);
  assert.equal(isValidEventUrl('https://visitseattle.org/events'), true);

  const res = applyDiscoveredEvents({
    data,
    todayIso: '2026-12-12',
    windowEndIso: '2027-01-09',
    apiResult: {
      groundingQueries: ['seattle events december 2026 january 2027'],
      parsed: {
        newEvents: [
          {
            title: 'Past Event',
            kind: 'dated',
            startDate: '2026-12-01',
            endDate: '2026-12-10',
            dateDisplay: 'Dec 1–10',
            location: 'Seattle',
            region: 'seattle',
            admission: 'free',
            priceBadge: 'Free',
            categories: ['Art'],
            description: 'In the past.',
            costAndParking: 'Free',
            url: 'https://seattle.gov/past',
            linkLabel: 'Details',
            evidenceDomains: ['seattle.gov'],
            confidence: 'high',
          },
          {
            title: 'Redirect Link Event',
            kind: 'dated',
            startDate: '2026-12-20',
            endDate: '2026-12-20',
            dateDisplay: 'Dec 20',
            location: 'Tacoma',
            region: 'south',
            admission: 'paid',
            priceBadge: '$15',
            categories: ['Comedy'],
            description: 'Bad URL.',
            costAndParking: '$15',
            url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
            linkLabel: 'Tickets',
            evidenceDomains: ['tacomacomedy.com'],
            confidence: 'high',
          },
          {
            title: 'Inverted Dates Event',
            kind: 'dated',
            startDate: '2026-12-25',
            endDate: '2026-12-20',
            dateDisplay: 'Dec 25',
            location: 'Kirkland',
            region: 'eastside',
            admission: 'free',
            priceBadge: 'Free',
            categories: ['Music'],
            description: 'End before start.',
            costAndParking: 'Free',
            url: 'https://kirkland.example.com',
            linkLabel: 'Info',
            evidenceDomains: ['kirkland.example.com'],
            confidence: 'high',
          },
          {
            title: 'Seattle Art Museum Winter Show',
            kind: 'seasonal',
            startDate: '2026-12-12',
            endDate: '2027-01-15',
            dateDisplay: 'Daily',
            location: 'Seattle',
            region: 'seattle',
            admission: 'paid',
            priceBadge: '$20',
            categories: ['Art'],
            description: 'Duplicate seasonal.',
            costAndParking: '$20',
            url: 'https://seattleartmuseum.org',
            linkLabel: 'Visit',
            evidenceDomains: ['seattleartmuseum.org'],
            confidence: 'high',
          },
          {
            title: 'New Year Polar Bear Plunge',
            kind: 'dated',
            startDate: '2027-01-01',
            endDate: '2027-01-01',
            dateDisplay: 'Fri, Jan 1, 2027 • 12:00 PM',
            location: 'Matthews Beach Park, Seattle',
            region: 'seattle',
            admission: 'free',
            priceBadge: 'Free',
            categories: ['Outdoor', 'Tradition'],
            description: 'Annual New Year cold plunge into Lake Washington.',
            costAndParking: 'Free admission and park parking.',
            url: 'https://seattle.gov/parks',
            linkLabel: 'Seattle Parks',
            evidenceDomains: ['seattle.gov', 'everout.com'],
            confidence: 'high',
          },
        ],
      },
    },
  });

  assert.equal(res.added.length, 1);
  assert.equal(res.added[0].title, 'New Year Polar Bear Plunge');
});

test('loadEventsFile and serializeEventsFile round-trip real data/seattle_events.js cleanly', () => {
  const realPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'seattle_events.js');
  const { data, headerComment } = loadEventsFile(realPath);
  assert.ok(data.events.length >= 18);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev-test-'));
  const tmpFile = path.join(tmpDir, 'seattle_events.js');
  fs.writeFileSync(tmpFile, serializeEventsFile(data, headerComment), 'utf8');

  const reloaded = loadEventsFile(tmpFile);
  assert.equal(reloaded.data.events.length, data.events.length);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('prependEventsChangelog creates dated heading and appends cleanly alongside Asian Businesses', () => {
  const existing = '# Changelog\n\nAll notable changes.\n\n## 2026-12-16\n\n### Asian Businesses\n- **Verified:** Checked 25 entries.\n';
  const report = {
    expired: [{ title: 'Old Show' }],
    canceled: [],
    updated: [],
    added: [{ title: 'Polar Bear Plunge', kind: 'dated', startDate: '2027-01-01', endDate: '2027-01-01', domains: ['seattle.gov'] }],
  };

  const mergedSameDay = prependEventsChangelog(existing, '2026-12-16', report);
  assert.equal(mergedSameDay.split('## 2026-12-16').length - 1, 1);
  assert.match(mergedSameDay, /### Asian Businesses/);
  assert.match(mergedSameDay, /### Seattle Events/);
  assert.match(mergedSameDay, /Polar Bear Plunge/);

  const newDay = prependEventsChangelog(existing, '2026-12-23', report);
  assert.ok(newDay.indexOf('## 2026-12-23') < newDay.indexOf('## 2026-12-16'));
});
