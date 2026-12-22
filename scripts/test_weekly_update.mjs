#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  MAX_AUTO_REMOVALS,
  loadDataFile,
  serializeDataFile,
  normalizeDomain,
  uniqueValidDomains,
  isDuplicateName,
  extractAllowedCity,
  isIndianOrSouthAsian,
  isChineseOrTaiwanese,
  resolveCategory,
  isSeasonalOrEvent,
  selectBatchCandidates,
  applyVerificationResults,
  buildDiscoveryPrompt,
  filterNewOpenings,
  prependChangelog,
  parseAgyStreamJson,
} from './weekly_update.mjs';

function makeFixtureData() {
  return {
    lastUpdated: '2026-12-12',
    categories: ['Restaurants & Cafés', 'Grocery & Markets', 'Education & Culture'],
    businesses: [
      {
        name: 'Multi Bakery',
        category: 'Restaurants & Cafés',
        subcategory: 'Bakery',
        culture: 'Taiwanese',
        knownFor: 'Taro buns.',
        price: '$',
        website: 'https://multibakery.example.com',
        locations: [
          {
            area: 'Bellevue',
            neighborhood: 'Downtown Bellevue',
            address: '100 Main St, Bellevue, WA 98004',
            phone: '(425) 555-0100',
          },
          {
            area: 'Redmond',
            neighborhood: 'Overlake, Redmond',
            address: '200 148th Ave NE, Redmond, WA 98052',
            phone: '(425) 555-0200',
          },
        ],
        sources: 'multibakery.example.com',
        verified: true,
        note: '',
        lastChecked: '2026-11-01',
      },
      {
        name: 'Solo Noodle',
        category: 'Restaurants & Cafés',
        subcategory: 'Noodles',
        culture: 'Chinese',
        knownFor: 'Hand-pulled noodles.',
        price: '$$',
        website: 'https://solonoodle.example.com',
        locations: [
          {
            area: 'Chinatown-ID',
            neighborhood: 'Chinatown-ID, Seattle',
            address: '500 S King St, Seattle, WA 98104',
            phone: '(206) 555-0300',
          },
        ],
        sources: 'solonoodle.example.com',
        verified: true,
        note: '',
        lastChecked: '2026-11-02',
      },
      {
        name: 'Seattle Japanese Garden',
        category: 'Education & Culture',
        subcategory: 'Japanese garden & teahouse',
        culture: 'Japanese',
        knownFor: 'Stroll garden.',
        price: '$',
        website: 'https://www.seattlejapanesegarden.org',
        locations: [
          {
            area: 'Madison Park',
            neighborhood: 'Washington Park Arboretum, Seattle',
            address: '1075 Lake Washington Blvd E, Seattle, WA 98112',
            phone: '(206) 684-4725',
          },
        ],
        sources: 'seattlejapanesegarden.org',
        verified: true,
        note: 'Seasonal — usually closed Dec–Feb.',
        lastChecked: '2026-11-03',
      },
      {
        name: 'Dough Zone Dumpling House',
        category: 'Restaurants & Cafés',
        subcategory: 'Dumplings',
        culture: 'Chinese',
        knownFor: 'Soup dumplings.',
        price: '$$',
        website: 'https://doughzonedumplinghouse.com',
        locations: [
          {
            area: 'Bellevue',
            neighborhood: 'Old Main, Bellevue',
            address: '10360 Main St, Bellevue, WA 98004',
            phone: '',
          },
        ],
        sources: 'doughzonedumplinghouse.com',
        verified: true,
        note: '',
        lastChecked: '2026-12-01',
      },
    ],
    excluded: [
      {
        name: "Xi'an Noodles (U District)",
        reason: 'closed',
        detail: 'Reported temporarily closed over a lease dispute — recheck.',
      },
    ],
  };
}

test('normalizeDomain strips www, parses URLs, rejects redirect/search hosts', () => {
  assert.equal(normalizeDomain('https://www.SeattleTimes.com/life/food/'), 'seattletimes.com');
  assert.equal(normalizeDomain('WWW.uwajimaya.com'), 'uwajimaya.com');
  assert.equal(normalizeDomain('vertexaisearch.cloud.google.com'), '');
  assert.equal(normalizeDomain('https://vertexaisearch.cloud.google.com/redirect/abc'), '');
  assert.equal(normalizeDomain('google.com'), '');
  assert.equal(normalizeDomain('notadomain'), '');
  assert.deepEqual(
    uniqueValidDomains([
      'https://www.seattletimes.com/a',
      'seattletimes.com',
      'vertexaisearch.cloud.google.com',
      'king5.com',
    ]),
    ['seattletimes.com', 'king5.com']
  );
});

test('isIndianOrSouthAsian filters Indian/South Asian while allowing other Asian cultures', () => {
  assert.equal(isIndianOrSouthAsian({ culture: 'Indian', subcategory: 'Curry', name: 'A' }), true);
  assert.equal(isIndianOrSouthAsian({ culture: 'South Asian', subcategory: 'Film', name: 'B' }), true);
  assert.equal(isIndianOrSouthAsian({ culture: 'Pan-Asian', subcategory: 'Temple', name: 'Hindu Temple' }), true);
  assert.equal(isIndianOrSouthAsian({ culture: 'Taiwanese', subcategory: 'Hot pot', name: 'Boiling Point' }), false);
  assert.equal(isIndianOrSouthAsian({ culture: 'Malaysian', subcategory: 'Street food', name: 'Kedai Makan' }), false);
});

test('extractAllowedCity checks city field in address and rejects outside cities', () => {
  assert.equal(extractAllowedCity('500 S King St, Seattle, WA 98104'), 'Seattle');
  assert.equal(extractAllowedCity('7850 NE Bothell Way, Kenmore, WA 98028'), 'Kenmore');
  assert.equal(extractAllowedCity('14515 NE 20th St, Bellevue, WA 98007'), 'Bellevue');
  assert.equal(extractAllowedCity('1368 Southcenter Mall, Tukwila, WA 98188'), null);
  assert.equal(extractAllowedCity('18230 E Valley Hwy, Kent, WA 98032'), null);
  assert.equal(extractAllowedCity('22511 Highway 99, Edmonds, WA 98026'), null);
  assert.equal(extractAllowedCity('123 Bothell Way, Tukwila, WA 98188'), null);
  assert.equal(extractAllowedCity(''), null);
});

test('selectBatchCandidates rotates oldest first, cools down recent unknown, and backfills', () => {
  const data = makeFixtureData();
  const state = {
    attempts: {
      'Multi Bakery': { lastAttempted: '2026-12-10', lastOutcome: 'unknown' }, // in 14d cooldown
      'Solo Noodle': { lastAttempted: '2026-11-20', lastOutcome: 'unknown' }, // >14d ago, eligible
    },
  };
  const picked3 = selectBatchCandidates(data.businesses, state, '2026-12-12', 3);
  assert.deepEqual(
    picked3.map((b) => b.name),
    ['Seattle Japanese Garden', 'Solo Noodle', 'Dough Zone Dumpling House']
  );

  // Backfill when limit exceeds non-cooldown count
  const pickedAll = selectBatchCandidates(data.businesses, state, '2026-12-12', 4);
  assert.equal(pickedAll[3].name, 'Multi Bakery');
});

test('applyVerificationResults skips all mutations when groundingQueries is empty', () => {
  const data = makeFixtureData();
  const state = { attempts: {} };
  const res = applyVerificationResults({
    data,
    batch: [data.businesses[1]],
    apiResult: {
      groundingQueries: [],
      parsed: {
        results: [
          {
            name: 'Solo Noodle',
            website: '',
            locations: [{ locationIndex: 0, status: 'closed', address: '', phone: '', note: '' }],
            newLocations: [],
            evidenceDomains: ['seattletimes.com', 'king5.com'],
            evidenceSummary: 'Closed',
            confidence: 'high',
          },
        ],
      },
    },
    todayIso: '2026-12-12',
    state,
  });

  assert.equal(data.businesses.length, 4);
  assert.equal(res.removed.length, 0);
  assert.equal(res.warnings.length, 1);
});

test('applyVerificationResults drops only closed branch of multi-location business', () => {
  const data = makeFixtureData();
  const state = { attempts: {} };
  const multi = data.businesses[0];

  const res = applyVerificationResults({
    data,
    batch: [multi],
    apiResult: {
      groundingQueries: ['Multi Bakery Redmond closed'],
      parsed: {
        results: [
          {
            name: 'Multi Bakery',
            website: '',
            locations: [
              { locationIndex: 0, status: 'open', address: '100 Main St, Bellevue, WA 98004', phone: '', note: '' },
              { locationIndex: 1, status: 'closed', address: '', phone: '', note: '' },
            ],
            newLocations: [
              { area: 'Kirkland', neighborhood: 'Downtown Kirkland', address: '300 Park Ln, Kirkland, WA 98033', phone: '(425) 555-0999' },
              { area: 'Tukwila', neighborhood: 'Southcenter', address: '999 Mall Dr, Tukwila, WA 98188', phone: '' },
            ],
            evidenceDomains: ['seattletimes.com', 'multibakery.example.com'],
            evidenceSummary: 'Redmond closed; Kirkland opened',
            confidence: 'high',
          },
        ],
      },
    },
    todayIso: '2026-12-12',
    state,
  });

  assert.equal(multi.locations.length, 2); // Bellevue kept + Kirkland added; Redmond removed, Tukwila rejected
  assert.deepEqual(multi.locations.map((l) => l.area), ['Bellevue', 'Kirkland']);
  assert.equal(multi.locations[0].phone, '(425) 555-0100'); // populated phone not blanked by ''
  assert.equal(res.removed.length, 1);
  assert.equal(res.removed[0].name, 'Multi Bakery (Overlake, Redmond)');
  assert.ok(data.excluded.some((e) => e.name === 'Multi Bakery (Overlake, Redmond)'));
});

test('applyVerificationResults requires 2 domains for whole-business closure and protects seasonal sites', () => {
  const data = makeFixtureData();
  const state = { attempts: {} };
  const solo = data.businesses[1];
  const garden = data.businesses[2];

  assert.equal(isSeasonalOrEvent(garden), true);

  const res = applyVerificationResults({
    data,
    batch: [solo, garden],
    apiResult: {
      groundingQueries: ['Solo Noodle closed', 'Seattle Japanese Garden winter hours'],
      parsed: {
        results: [
          {
            name: 'Solo Noodle',
            website: '',
            locations: [{ locationIndex: 0, status: 'closed', address: '', phone: '', note: '' }],
            newLocations: [],
            evidenceDomains: ['reddit.com'], // only 1 domain -> must NOT delete
            evidenceSummary: 'One post says closed',
            confidence: 'high',
          },
          {
            name: 'Seattle Japanese Garden',
            website: '',
            locations: [{ locationIndex: 0, status: 'closed', address: '', phone: '', note: '' }],
            newLocations: [],
            evidenceDomains: ['seattlejapanesegarden.org', 'visitseattle.org'],
            evidenceSummary: 'Closed for winter season',
            confidence: 'high',
          },
        ],
      },
    },
    todayIso: '2026-12-12',
    state,
  });

  assert.equal(res.removed.length, 0);
  assert.equal(data.businesses.length, 4);
  assert.equal(solo.verified, false);
  assert.match(solo.note, /Possible closure reported/);
  assert.match(garden.note, /Seasonal\/event schedule/);
});

test('applyVerificationResults flags > MAX_AUTO_REMOVALS for safety stop', () => {
  const data = makeFixtureData();
  const extra1 = structuredClone(data.businesses[1]);
  extra1.name = 'Place A';
  const extra2 = structuredClone(data.businesses[1]);
  extra2.name = 'Place B';
  const extra3 = structuredClone(data.businesses[1]);
  extra3.name = 'Place C';
  data.businesses.push(extra1, extra2, extra3);

  const batch = [data.businesses[1], extra1, extra2, extra3];
  const res = applyVerificationResults({
    data,
    batch,
    apiResult: {
      groundingQueries: ['closed places'],
      parsed: {
        results: batch.map((b) => ({
          name: b.name,
          website: '',
          locations: [{ locationIndex: 0, status: 'closed', address: '', phone: '', note: '' }],
          newLocations: [],
          evidenceDomains: ['seattletimes.com', 'eater.com'],
          evidenceSummary: 'Closed',
          confidence: 'high',
        })),
      },
    },
    todayIso: '2026-12-12',
    state: { attempts: {} },
  });

  const totalRemovals = res.removed.reduce((s, r) => s + r.count, 0);
  assert.ok(totalRemovals > MAX_AUTO_REMOVALS);
});

test('filterNewOpenings enforces scope rules, deduplicates chains, and records reopened flags', () => {
  const data = makeFixtureData();
  assert.equal(isDuplicateName('Dough Zone (Bothell)', ['Dough Zone Dumpling House']), true);

  const res = filterNewOpenings({
    data,
    todayIso: '2026-12-12',
    apiResult: {
      groundingQueries: ['new asian restaurants bellevue 2026'],
      parsed: {
        reopenedChecks: [
          {
            name: "Xi'an Noodles (U District)",
            status: 'reopened',
            evidenceDomains: ['xiannoodles.com'],
            evidenceSummary: 'Reopened at 5259 University Way NE',
            confidence: 'high',
          },
        ],
        newOpenings: [
          {
            name: 'New Indian Bistro',
            category: 'Restaurants & Cafés',
            subcategory: 'Indian',
            culture: 'Indian',
            knownFor: 'Curries',
            price: '$$',
            website: 'https://indian.example.com',
            area: 'Bellevue',
            neighborhood: 'Bellevue',
            address: '100 NE 8th St, Bellevue, WA 98004',
            phone: '',
            evidenceDomains: ['bellevue.com'],
            confidence: 'high',
          },
          {
            name: 'Dough Zone (Bothell)',
            category: 'Restaurants & Cafés',
            subcategory: 'Dumplings',
            culture: 'Chinese',
            knownFor: 'Dumplings',
            price: '$$',
            website: '',
            area: 'Bothell',
            neighborhood: 'Bothell',
            address: '100 Main St, Bothell, WA 98011',
            phone: '',
            evidenceDomains: ['doughzonedumplinghouse.com'],
            confidence: 'high',
          },
          {
            name: 'Kent Hot Pot',
            category: 'Restaurants & Cafés',
            subcategory: 'Hot pot',
            culture: 'Chinese',
            knownFor: 'Hot pot',
            price: '$$',
            website: '',
            area: 'Kent',
            neighborhood: 'Kent',
            address: '100 Valley Hwy, Kent, WA 98032',
            phone: '',
            evidenceDomains: ['kent.example.com'],
            confidence: 'high',
          },
          {
            name: 'Taipei Tea House',
            category: 'Restaurants & Cafés',
            subcategory: 'Tea house',
            culture: 'Taiwanese',
            knownFor: 'Oolong and Taiwanese snacks.',
            price: '$$',
            website: 'https://taipeiteahouse.example.com',
            area: 'Redmond',
            neighborhood: 'Downtown Redmond',
            address: '16000 Redmond Way, Redmond, WA 98052',
            phone: '(425) 555-7777',
            evidenceDomains: ['taipeiteahouse.example.com', 'seattlemet.com'],
            confidence: 'high',
          },
        ],
      },
    },
  });

  assert.equal(res.added.length, 1);
  assert.equal(res.added[0].name, 'Taipei Tea House');
  assert.equal(res.reopenedFlags.length, 1);
  assert.equal(data.excluded.length, 1); // reopened does not blindly mutate excluded
});

test('loadDataFile and serializeDataFile round-trip real data/asian_businesses.js cleanly', () => {
  const realPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'asian_businesses.js');
  const { data, headerComment } = loadDataFile(realPath);
  assert.ok(data.categories.length >= 9);
  assert.ok(data.businesses.length >= 108);
  assert.ok(data.excluded.length >= 12);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-test-'));
  const tmpFile = path.join(tmpDir, 'asian_businesses.js');
  fs.writeFileSync(tmpFile, serializeDataFile(data, headerComment), 'utf8');

  const reloaded = loadDataFile(tmpFile);
  assert.equal(reloaded.data.businesses.length, data.businesses.length);
  assert.equal(reloaded.data.excluded.length, data.excluded.length);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('prependChangelog inserts new dated section and appends to existing date section', () => {
  const initial = '# Changelog\n\nAll notable changes.\n\n## 2026-12-12\n\n### Asian Businesses\n- **Initial:** setup.\n';
  const report = {
    added: [{ name: 'Taipei Tea House', category: 'Restaurants & Cafés', address: '16000 Redmond Way, Redmond, WA', domains: ['seattlemet.com'] }],
    removed: [],
    updated: [],
    reopenedFlags: [],
    checkedCount: 25,
  };

  const withNewDate = prependChangelog(initial, '2026-12-16', report);
  assert.ok(withNewDate.indexOf('## 2026-12-16') < withNewDate.indexOf('## 2026-12-12'));
  assert.match(withNewDate, /Taipei Tea House/);

  const sameDate = prependChangelog(withNewDate, '2026-12-16', {
    added: [],
    removed: [{ name: 'Old Shop', type: 'business', summary: 'Closed', domains: ['king5.com'] }],
    updated: [],
    reopenedFlags: [],
    checkedCount: 5,
  });
  assert.equal(sameDate.split('## 2026-12-16').length - 1, 1);
  assert.match(sameDate, /Old Shop/);
});

test('parseAgyStreamJson extracts structured_output and live search_web queries', () => {
  const ndjson = [
    JSON.stringify({ event: 'init', conversation_id: 'c1', init: { cwd: '/tmp' } }),
    JSON.stringify({
      event: 'step_update',
      step_update: {
        step_index: 1,
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'search_web',
        tool_info: { name: 'search_web', parameters: { query: 'Uwajimaya Seattle hours 2026' } },
      },
    }),
    JSON.stringify({
      event: 'result',
      result: {
        conversation_id: 'c1',
        status: 'SUCCESS',
        response: '{"results":[]}',
        structured_output: { results: [{ name: 'Uwajimaya' }] },
      },
    }),
  ].join('\n');

  const out = parseAgyStreamJson(ndjson);
  assert.deepEqual(out.parsed, { results: [{ name: 'Uwajimaya' }] });
  assert.deepEqual(out.groundingQueries, ['Uwajimaya Seattle hours 2026']);
  assert.equal(out.conversationId, 'c1');
});

test('parseAgyStreamJson returns empty groundingQueries when no web search tool ran', () => {
  const ndjson = [
    JSON.stringify({ event: 'init', conversation_id: 'c2' }),
    JSON.stringify({
      event: 'result',
      result: {
        conversation_id: 'c2',
        status: 'SUCCESS',
        structured_output: { results: [] },
      },
    }),
  ].join('\n');

  const out = parseAgyStreamJson(ndjson);
  assert.deepEqual(out.groundingQueries, []);
});

test('parseAgyStreamJson flags authentication required errors as isAuthError and noRetry', () => {
  const ndjson = JSON.stringify({
    event: 'result',
    result: {
      conversation_id: 'c3',
      status: 'ERROR',
      error: 'authentication required: run agy interactively to sign in',
    },
  });

  assert.throws(
    () => parseAgyStreamJson(ndjson),
    (err) => err.isAuthError === true && err.noRetry === true && /authentication required/i.test(err.message)
  );
});

test('parseAgyStreamJson falls back to JSON.parse(result.response) when structured_output is absent', () => {
  const ndjson = JSON.stringify({
    event: 'result',
    result: {
      conversation_id: 'c4',
      status: 'SUCCESS',
      response: '{"results":[{"name":"KOBO"}]}',
    },
  });

  const out = parseAgyStreamJson(ndjson);
  assert.deepEqual(out.parsed, { results: [{ name: 'KOBO' }] });
});

test('buildDiscoveryPrompt includes scope, 9 categories, and >= 50% Chinese/Taiwanese rule with live counts', () => {
  const data = makeFixtureData(); // 3 Restaurants & Cafés (Multi Bakery Taiwanese, Solo Noodle Chinese, Dough Zone Chinese)
  const prompt = buildDiscoveryPrompt({
    data,
    recheckExcluded: [],
    todayIso: '2026-12-12',
  });
  assert.match(prompt, /International District, Capitol Hill, Beacon Hill, Bellevue, Kirkland, Bothell, Kenmore, Redmond, Lynnwood, and Renton/);
  assert.match(prompt, /currently 3 of 3 are Chinese or Taiwanese/);
  assert.match(prompt, /1\. Restaurants & Cafés/);
  assert.match(prompt, /9\. Entertainment/);
  assert.match(prompt, /add others if you find businesses that don't fit/);
});

test('resolveCategory matches accent differences without duplicating and accepts clean new categories', () => {
  const cats = ['Restaurants & Cafés', 'Grocery & Markets'];
  assert.equal(resolveCategory('Restaurants & Cafes', cats), 'Restaurants & Cafés');
  assert.equal(cats.length, 2);

  assert.equal(resolveCategory('Pop-Up Markets', cats), 'Pop-Up Markets');
  assert.deepEqual(cats, ['Restaurants & Cafés', 'Grocery & Markets', 'Pop-Up Markets']);

  assert.equal(resolveCategory('Bad;Script<tag>', cats), null);
  assert.equal(cats.length, 3);
});

test('filterNewOpenings enforces >= 50% Chinese/Taiwanese rule in Restaurants & Cafés and isolates categories on rejection', () => {
  const data = makeFixtureData();
  // Remove Dough Zone so Restaurants & Cafés has 2 CT out of 2 (100%).
  data.businesses = data.businesses.filter((b) => b.name !== 'Dough Zone Dumpling House');
  // Add 2 non-CT restaurants so CT is 2 / 4 (exactly 50%).
  data.businesses.push(
    {
      name: 'Pho One',
      category: 'Restaurants & Cafés',
      subcategory: 'Pho',
      culture: 'Vietnamese',
      knownFor: 'Pho',
      price: '$',
      website: '',
      locations: [{ area: 'Bellevue', neighborhood: 'Bellevue', address: '1 Main St, Bellevue, WA 98004', phone: '' }],
      sources: 'phoone.example.com',
      verified: true,
      note: '',
      lastChecked: '2026-12-12',
    },
    {
      name: 'Sushi Two',
      category: 'Restaurants & Cafés',
      subcategory: 'Sushi',
      culture: 'Japanese',
      knownFor: 'Sushi',
      price: '$$',
      website: '',
      locations: [{ area: 'Redmond', neighborhood: 'Redmond', address: '2 Main St, Redmond, WA 98052', phone: '' }],
      sources: 'sushitwo.example.com',
      verified: true,
      note: '',
      lastChecked: '2026-12-12',
    }
  );

  // Batch has Korean restaurant listed BEFORE Taiwanese restaurant; sorting must accept Taiwanese first
  // (3/5), then allow Korean (3/6 = 50%), then reject a second Korean restaurant (3/7 < 50%),
  // while rejecting a bad-address new category without polluting data.categories and accepting a valid new category.
  const res = filterNewOpenings({
    data,
    todayIso: '2026-12-12',
    apiResult: {
      groundingQueries: ['new bellevue restaurants 2026'],
      parsed: {
        reopenedChecks: [],
        newOpenings: [
          {
            name: 'Seoul Grill',
            category: 'Restaurants & Cafes',
            subcategory: 'Korean BBQ',
            culture: 'Korean',
            knownFor: 'BBQ',
            price: '$$',
            website: '',
            area: 'Bellevue',
            neighborhood: 'Bellevue',
            address: '10 NE 8th St, Bellevue, WA 98004',
            phone: '',
            evidenceDomains: ['seoulgrill.example.com'],
            confidence: 'high',
          },
          {
            name: 'Busan Tofu',
            category: 'Restaurants & Cafés',
            subcategory: 'Korean',
            culture: 'Korean',
            knownFor: 'Soft tofu stew',
            price: '$$',
            website: '',
            area: 'Lynnwood',
            neighborhood: 'Lynnwood',
            address: '20 196th St SW, Lynnwood, WA 98036',
            phone: '',
            evidenceDomains: ['busantofu.example.com'],
            confidence: 'high',
          },
          {
            name: 'Formosa Bistro',
            category: 'Restaurants & Cafés',
            subcategory: 'Taiwanese',
            culture: 'Taiwanese',
            knownFor: 'Braised pork rice',
            price: '$$',
            website: '',
            area: 'Bellevue',
            neighborhood: 'Bellevue',
            address: '30 Main St, Bellevue, WA 98004',
            phone: '',
            evidenceDomains: ['formosa.example.com'],
            confidence: 'high',
          },
          {
            name: 'Rejected New Cat',
            category: 'Should Not Pollute',
            subcategory: 'Pop-up',
            culture: 'Japanese',
            knownFor: 'Pop-up',
            price: '$',
            website: '',
            area: 'Tukwila',
            neighborhood: 'Tukwila',
            address: '99 Mall Dr, Tukwila, WA 98188',
            phone: '',
            evidenceDomains: ['popup.example.com'],
            confidence: 'high',
          },
          {
            name: 'Bellevue Night Market',
            category: 'Night Markets',
            subcategory: 'Night market',
            culture: 'Pan-Asian',
            knownFor: 'Outdoor night market',
            price: '$',
            website: '',
            area: 'Bellevue',
            neighborhood: 'Downtown Bellevue',
            address: '50 Bellevue Way NE, Bellevue, WA 98004',
            phone: '',
            evidenceDomains: ['bellevuenightmarket.example.com'],
            confidence: 'high',
          },
        ],
      },
    },
  });

  assert.equal(isChineseOrTaiwanese({ culture: 'Taiwanese' }), true);
  assert.deepEqual(
    res.added.map((a) => a.name),
    ['Formosa Bistro', 'Seoul Grill', 'Bellevue Night Market']
  );
  assert.equal(res.added[0].category, 'Restaurants & Cafés');
  assert.equal(res.added[1].category, 'Restaurants & Cafés');
  assert.ok(data.categories.includes('Night Markets'));
  assert.equal(data.categories.includes('Should Not Pollute'), false);
  assert.ok(res.warnings.some((w) => w.includes('Busan Tofu')));
});
