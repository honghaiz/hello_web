import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ORIGIN_LAT,
  ORIGIN_LNG,
  extractCoordsFromMapsUrl,
  haversineMiles,
  enrichDrivingTimes,
  normalizeSetting,
  normalizePriceTier,
  parseCourtCount,
  parseStartMinutes,
  parseLocationsHtml,
  parseCalendarHtml,
  prependPickleballChangelog,
} from './update_pickleball.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('extractCoordsFromMapsUrl prefers pin coords (!3d/!4d) and handles @lat,lng', () => {
  const pinUrl =
    'https://www.google.com/maps/place/Auburn+Community+%26+Event+Center/@47.299932,-122.2181885,17z/data=!3m1!4b1!4m5!3m4!1s0x5490f7d81cd9c5ed:0xac61432443f51e39!8m2!3d47.299932!4d-122.2170358?hl=en';
  assert.deepEqual(extractCoordsFromMapsUrl(pinUrl), { lat: 47.299932, lng: -122.2170358 });

  const atUrl = 'https://www.google.com/maps/@47.7623,-122.2054,15z';
  assert.deepEqual(extractCoordsFromMapsUrl(atUrl), { lat: 47.7623, lng: -122.2054 });

  assert.equal(extractCoordsFromMapsUrl('https://maps.app.goo.gl/abc123'), null);
});

test('haversineMiles computes distance from 98011 accurately', () => {
  assert.equal(haversineMiles(ORIGIN_LAT, ORIGIN_LNG, ORIGIN_LAT, ORIGIN_LNG), 0);
  // Auburn (~32 mi south of Bothell 98011)
  const miles = haversineMiles(ORIGIN_LAT, ORIGIN_LNG, 47.299932, -122.2170358);
  assert.ok(miles > 30 && miles < 34, `Expected ~32 miles, got ${miles}`);
});

test('normalizeSetting, normalizePriceTier, parseCourtCount, and parseStartMinutes handle real variants', () => {
  assert.equal(normalizeSetting('Indoor'), 'Indoor');
  assert.equal(normalizeSetting('Public outdoor dedicated pickleball courts'), 'Outdoor');
  assert.equal(normalizeSetting('Indoor AND Outdoor'), 'Both');
  assert.equal(normalizeSetting('Public outdoor courts Public indoor courts'), 'Both');

  assert.equal(normalizePriceTier('Free'), 'Free');
  assert.equal(normalizePriceTier('No fee as of July 2024'), 'Free');
  assert.equal(normalizePriceTier('$'), '$');
  assert.equal(normalizePriceTier('$5 per player as of September 2025'), '$');
  assert.equal(normalizePriceTier('$$'), '$$');
  assert.equal(normalizePriceTier('$$ As of August 2025, for non-Members: $25 per 3-hour open play'), '$$');
  assert.equal(normalizePriceTier('$$$'), '$$$');
  assert.equal(normalizePriceTier('Free for members, daily fee for non-members.'), '$');

  assert.equal(parseCourtCount('4 courts'), 4);
  assert.equal(parseCourtCount('3 outdoor, 3 indoor'), 6);
  assert.equal(parseCourtCount('Unknown'), null);

  assert.equal(parseStartMinutes('6:00 a.m. - 8:00 a.m.'), 360);
  assert.equal(parseStartMinutes('Noon - 2:00 p.m.'), 720);
  assert.equal(parseStartMinutes('6 - 8 p.m.'), 1080);
  assert.equal(parseStartMinutes('10 - 2 p.m.'), 600);
});

test('parseLocationsHtml and parseCalendarHtml parse cards, strip comments, join court metadata, and exclude Any Day', async () => {
  const sampleLocHtml = `
    <wa-card class="locationTable2">
      <h4 id="BothellTest"><strong>Bothell Landing Park</strong> (Bothell)</h4>
      <table>
        <tr><td><i class="fa fa-globe" aria-label="Web Site"></i></td><td><a href="https://bothellwa.gov">bothellwa.gov</a></td></tr>
        <tr><td><i class="fa fa-phone" aria-label="Phone Number"></i></td><td><a href="tel:4255551234">(425) 555-1234</a></td></tr>
        <tr><td><i class="fa fa-map-marker" aria-label="Map"></i></td><td><a href="https://www.google.com/maps/place/Bothell/@47.7623,-122.2054,17z/data=!3d47.7623!4d-122.2054">9919 NE 180th St, Bothell, WA 98011</a></td></tr>
        <tr><td><i class="fa fa-people-roof" aria-label="Indoor or Outdoor:"></i></td><td>Indoor</td></tr>
        <tr><td><i class="fa-solid fa-hashtag"></i></td><td>6 courts</td></tr>
        <tr><td><i class="fa fa-usd" aria-label="Estimated Cost"></i></td><td><!-- old note --> Free</td></tr>
      </table>
    </wa-card>
  `;

  const courts = parseLocationsHtml(sampleLocHtml);
  assert.equal(courts.length, 1);
  assert.equal(courts[0].id, 'BothellTest');
  assert.equal(courts[0].name, 'Bothell Landing Park');
  assert.equal(courts[0].city, 'Bothell');
  assert.equal(courts[0].setting, 'Indoor');
  assert.equal(courts[0].priceTier, 'Free');
  assert.equal(courts[0].courtCount, 6);
  assert.equal(courts[0].distanceMiles, 0);
  assert.equal('directionsUrl' in courts[0], false);

  await enrichDrivingTimes(courts, '', {
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { durations: [[0, 420]], distances: [[0, 4828]] };
      },
    }),
  });
  assert.equal(courts[0].driveMinutes, 7);
  assert.equal(courts[0].driveMiles, 3);

  const sampleCalHtml = `
    <div id="accordionMonday">
      <table class="schedule">
        <tr>
          <td><a href="https://bothellwa.gov/sched">8:00&nbsp;a.m.&nbsp;-&nbsp;11:00&nbsp;a.m.</a></td>
          <td>
            <i class="fa fa-people-roof"></i>
            <span style="display:none">Indoor</span>
            <a href="Locations.html#BothellTest"><strong>Bothell Landing Park</strong> (Bothell)</a>
            <br /><font color="red">All levels welcome</font>
          </td>
        </tr>
      </table>
    </div>
    <div id="accordionSunday">
      <table class="schedule"></table>
    </div>
    <div id="accordionAnyDay">
      <table class="schedule">
        <tr>
          <td>Any time</td>
          <td><i class="fa fa-cloud-sun"></i><a href="Locations.html#BothellTest">Should Be Excluded</a></td>
        </tr>
      </table>
    </div>
  `;

  const byId = new Map([[courts[0].id, courts[0]]]);
  const sessions = parseCalendarHtml(sampleCalHtml, byId);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].day, 'Monday');
  assert.equal(sessions[0].startMinutes, 480);
  assert.equal(sessions[0].courtId, 'BothellTest');
  assert.equal(sessions[0].distanceMiles, 0);
  assert.equal(sessions[0].driveMinutes, 7);
  assert.equal(sessions[0].driveMiles, 3);
  assert.equal('directionsUrl' in sessions[0], false);
  assert.equal(sessions[0].priceTier, 'Free');
  assert.equal(sessions[0].notes, 'All levels welcome');

  const changelog = prependPickleballChangelog('# Changelog\n\n## 2026-12-25\n\n### Movies\n- ok\n', '2026-12-25', {
    courtCount: 200,
    withDistanceCount: 195,
    sessionCount: 400,
  });
  assert.ok(changelog.includes('### Pickleball'));
  assert.ok(changelog.includes('200 courts'));
});

test('generated pickleball JSON tables (if present) meet schema invariants', () => {
  const courtsPath = path.join(ROOT, 'data', 'pickleball_courts.json');
  const schedPath = path.join(ROOT, 'data', 'pickleball_schedule.json');
  if (!fs.existsSync(courtsPath) || !fs.existsSync(schedPath)) return;

  const courtsData = JSON.parse(fs.readFileSync(courtsPath, 'utf8'));
  const schedData = JSON.parse(fs.readFileSync(schedPath, 'utf8'));

  assert.ok(Array.isArray(courtsData.courts) && courtsData.courts.length >= 100);
  assert.equal(courtsData.originZip, '98011');
  for (const c of courtsData.courts) {
    assert.ok(c.id && c.name);
    assert.ok(['Indoor', 'Outdoor', 'Both', 'Unknown'].includes(c.setting));
    assert.ok(['Free', '$', '$$', '$$$', 'Other'].includes(c.priceTier));
  }

  assert.ok(Array.isArray(schedData.sessions) && schedData.sessions.length >= 100);
  for (const s of schedData.sessions) {
    assert.ok(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].includes(s.day));
    assert.ok(s.timeText && s.courtName);
  }
});
