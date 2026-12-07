import test from 'node:test';
import assert from 'node:assert/strict';
import {cardWith} from './harness.mjs';
import {makeHass} from './fixtures.mjs';

const COMP = 'binary_sensor.kotlownia_lg_therma_v_compressor';
const DEF = 'binary_sensor.kotlownia_lg_therma_v_defrosting';
const OUT = 'sensor.outside_air_temperature';
const FLOW = 'sensor.water_outlet_temperature';
const RET = 'sensor.water_inlet_temperature';

function heatCard(history = {}, extra = {}) {
  const hass = makeHass({
    entities: [
      {id: 'climate.salon', name: 'Termostat', state: 'heat', attrs: {hvac_action: 'heating', current_temperature: 21, temperature: 22, hvac_modes: ['heat', 'off']}},
      {id: COMP, name: 'Kompresor LG', state: 'on'},
      {id: DEF, name: 'Odmrażanie LG', state: 'off'},
      {id: OUT, name: 'Na zewnątrz', state: '1.1', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
      {id: FLOW, name: 'Zasilanie', state: '42', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
      {id: RET, name: 'Powrót', state: '35.7', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
    ],
  });
  hass.callWS = async ({entity_ids}) => {
    const out = {};
    for (const id of entity_ids) out[id] = history[id] || [];
    return out;
  };
  return cardWith(hass, {
    heating_page: {
      source: 'climate.salon',
      compressor: COMP,
      defrost: DEF,
      outdoor: OUT,
      outlet: FLOW,
      inlet: RET,
      rooms: [{name: 'Salon', climate: 'climate.salon'}],
      ...extra,
    },
  });
}

test('heatTracks reads compressor and defrost from heating_page', () => {
  const card = heatCard();
  const tracks = card.heatTracks();
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0].id, COMP);
  assert.equal(tracks[0].key, 'compressor');
  assert.equal(tracks[1].id, DEF);
  assert.equal(tracks[1].key, 'defrost');
});

test('heatSegs builds on-segments and runtime from history points', () => {
  const card = heatCard();
  const start = Date.parse('2026-12-05T00:00:00Z');
  const end = Date.parse('2026-12-05T12:00:00Z');
  const list = [
    {s: 'off', lu: start / 1000},
    {s: 'on', lu: Date.parse('2026-12-05T02:00:00Z') / 1000},
    {s: 'off', lu: Date.parse('2026-12-05T04:00:00Z') / 1000},
    {s: 'on', lu: Date.parse('2026-12-05T10:00:00Z') / 1000},
  ];
  const {segs, ms} = card.heatSegs(list, 'binary_sensor', start, end);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].t0, Date.parse('2026-12-05T02:00:00Z'));
  assert.equal(segs[0].t1, Date.parse('2026-12-05T04:00:00Z'));
  assert.equal(segs[1].t0, Date.parse('2026-12-05T10:00:00Z'));
  assert.equal(segs[1].t1, end);
  assert.equal(ms, 4 * 3600e3);
});

test('heatTimelineChart renders lanes after history load', async () => {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const t0 = start.getTime() / 1000;
  const card = heatCard({
    [COMP]: [{s: 'on', lu: t0}, {s: 'off', lu: t0 + 3600}],
    [DEF]: [{s: 'off', lu: t0}, {s: 'on', lu: t0 + 7200}, {s: 'off', lu: t0 + 7800}],
    'climate.salon': [{s: 'heat', lu: t0, a: {hvac_action: 'heating'}}],
  });
  card.heatHistAt = 0;
  await card.heatHistory();
  const html = card.heatTimelineChart();
  const dayPanel = card.heatDayPanelHtml();
  assert.match(html, /heat-chart/);
  assert.match(dayPanel, /heat-day-panel/);
  assert.match(dayPanel, /heat-log-nav/);
  assert.match(dayPanel, /data-act="heat-log-day"/);
  assert.ok(!html.includes('heat-log-nav'));
  assert.match(html, /heat-plot/);
  assert.match(html, /heat-axis-row/);
  assert.match(html, /data-key="compressor"/);
  assert.match(html, /data-key="defrost"/);
  assert.match(html, /heat-lane-track/);
  assert.match(html, /data-edge="start"/);
  assert.match(html, /24:00/);
  assert.match(html, /data-t0=/);
  assert.ok(card.heatTimeline[COMP].segs.length >= 1);
  assert.ok(card.heatTimeline[DEF].segs.length >= 1);
});

test('heatTimelineChart day selector switches compressor data', () => {
  const card = heatCard();
  const today = card.heatDayStart();
  const yesterday = today - 86400e3;
  const todaySeg = today + 3600e3;
  const ydaySeg = yesterday + 1800e3;
  card.heatTimeline = {
    [COMP]: {segs: [{t0: todaySeg, t1: todaySeg + 3600e3}], ms: 3600e3},
  };
  card.heatLogTimeline = {
    [COMP]: {segs: [{t0: ydaySeg, t1: ydaySeg + 3600e3}], ms: 3600e3},
  };
  card.heatLogDay = 0;
  assert.match(card.heatDayPanelHtml(), /Dziś|Today/);
  const todayHtml = card.heatTimelineChart();
  assert.ok(todayHtml.includes(`data-t0="${todaySeg}"`));

  card.heatLogDay = 1;
  assert.match(card.heatDayPanelHtml(), /Wczoraj|Yesterday/);
  const ydayHtml = card.heatTimelineChart();
  assert.ok(ydayHtml.includes(`data-t0="${ydaySeg}"`));
  assert.ok(!ydayHtml.includes(`data-t0="${todaySeg}"`));
  assert.match(card.heatStatsBlock(), /Czas pracy|Runtime/);
});

test('heat day selector anchors temp energy and COP windows', () => {
  const card = heatCard();
  const today = card.heatDayStart();
  card.heatLogDay = 0;
  assert.equal(card.heatTempWindowStart(), today);
  assert.equal(card.heatCopWindowStart(), today - 6 * 86400e3);
  assert.deepEqual(card.heatEnergyDays().at(-1), today);
  assert.equal(card.heatViewEnd(), Math.min(today + 86400e3, Date.now()));

  card.heatLogDay = 2;
  const selected = today - 2 * 86400e3;
  assert.equal(card.heatLogDayStart(), selected);
  assert.equal(card.heatTempWindowStart(), selected);
  assert.equal(card.heatCopWindowStart(), selected - 6 * 86400e3);
  assert.equal(card.heatEnergyDays().at(-1), selected);
  assert.equal(card.heatViewEnd(), selected + 86400e3);
  assert.match(card.heatRangeOneLabel(), /\d|Wczoraj|Yesterday|Ieri/);
});

test('heatRoomSpark stays on today when day selector moves', () => {
  const card = heatCard();
  const today = card.heatDayStart();
  const yesterday = today - 86400e3;
  const room = card.heatRooms()[0];
  const id = card.heatRoomTempId(room);
  card.heatSparkSeries = {
    [id]: [
      {t: today + 3600e3, v: 21},
      {t: today + 7200e3, v: 22},
    ],
  };
  card.heatTempSeries = {
    [id]: [
      {t: yesterday + 3600e3, v: 18},
      {t: yesterday + 7200e3, v: 19},
    ],
  };
  card.heatLogDay = 1;
  const html = card.heatRoomSpark(room);
  assert.match(html, /Temperatura dziś|Today'?s temperature/);
  assert.ok(html.includes('heat-spark'));
  assert.ok(html.includes('series'));
});

test('heatOnAt reads segments for scrubbing', () => {
  const card = heatCard();
  const a = Date.parse('2026-12-05T02:00:00Z'), b = Date.parse('2026-12-05T04:00:00Z');
  card.heatTimeline = {[COMP]: {segs: [{t0: a, t1: b}], ms: b - a}};
  assert.equal(card.heatOnAt(COMP, a + 1000), true);
  assert.equal(card.heatOnAt(COMP, b), false);
  assert.equal(card.heatOnAt(COMP, a - 1000), false);
});

test('heatStatsBlock shows runtime cycles and share', () => {
  const card = heatCard();
  const a = Date.parse('2026-12-05T02:00:00Z');
  const b = Date.parse('2026-12-05T04:00:00Z');
  const c = Date.parse('2026-12-05T10:00:00Z');
  const d = Date.parse('2026-12-05T10:30:00Z');
  card.heatTimeline = {
    [COMP]: {segs: [{t0: a, t1: b}, {t0: c, t1: d}], ms: (b - a) + (d - c)},
    [DEF]: {segs: [{t0: c, t1: d}], ms: d - c},
  };
  const html = card.heatStatsBlock();
  assert.match(html, /heat-stats/);
  assert.match(html, /Czas pracy dziś|Runtime today/);
  assert.match(html, /2 /); // two compressor cycles
  assert.match(html, /%/)
  const st = card.heatPackStats(card.heatTimeline[COMP]);
  assert.equal(st.cycles, 2);
  assert.equal(st.longest, b - a);
});

test('without compressor/defrost the timeline chart stays empty', () => {
  const card = cardWith(makeHass({
    entities: [{id: 'climate.salon', name: 'Termostat', state: 'heat', attrs: {hvac_action: 'idle', current_temperature: 21, temperature: 21}}],
  }), {heating_page: {source: 'climate.salon', rooms: [{name: 'Salon', climate: 'climate.salon'}]}});
  assert.equal(card.heatTracks().length, 0);
  assert.equal(card.heatTimelineChart(), '');
});

test('heatDefrost follows the defrost binary sensor', () => {
  const off = heatCard();
  assert.equal(off.heatDefrost(), false);
  const on = cardWith(makeHass({
    entities: [
      {id: 'climate.salon', name: 'Termostat', state: 'heat', attrs: {hvac_action: 'heating', current_temperature: 21, temperature: 22}},
      {id: COMP, name: 'Kompresor LG', state: 'off'},
      {id: DEF, name: 'Odmrażanie LG', state: 'on'},
    ],
  }), {
    heating_page: {
      source: 'climate.salon',
      compressor: COMP,
      defrost: DEF,
      rooms: [{name: 'Salon', climate: 'climate.salon'}],
    },
  });
  assert.equal(on.heatDefrost(), true);
});

test('heatTempTracks and chart use outdoor supply and return', async () => {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const t0 = start.getTime() / 1000;
  const card = heatCard({
    [OUT]: [{s: '2', lu: t0}, {s: '1.1', lu: t0 + 3600}],
    [FLOW]: [{s: '38', lu: t0}, {s: '42', lu: t0 + 1800}],
    [RET]: [{s: '33', lu: t0}, {s: '35.7', lu: t0 + 1800}],
  });
  const tracks = card.heatTempTracks();
  assert.equal(tracks.length, 3);
  assert.equal(tracks[0].key, 'outdoor');
  assert.equal(tracks[1].key, 'outlet');
  assert.equal(tracks[2].key, 'inlet');
  card.heatHistAt = 0;
  await card.heatHistory();
  assert.ok(card.heatTempSeries[OUT].length >= 2);
  assert.equal(card.heatTempAt(FLOW, start.getTime() + 2000e3), 42);
  const html = card.heatTempChart();
  assert.match(html, /heat-temp-chart/);
  assert.match(html, /heat-temp-svg/);
  assert.match(html, /data-key="outlet"/);
  assert.doesNotMatch(html, /Przesuń po osi/);
});

test('heatTempTracks includes DHW from dhw_temp or DHW room', async () => {
  const DHW = 'sensor.dhw_tank_temperature';
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const t0 = start.getTime() / 1000;
  const hass = makeHass({
    entities: [
      {id: 'climate.salon', name: 'Termostat', state: 'heat', attrs: {hvac_action: 'heating', current_temperature: 21, temperature: 22, hvac_modes: ['heat', 'off']}},
      {id: 'climate.dhw', name: 'Ciepła woda', state: 'heat', attrs: {current_temperature: 48, temperature: 50, hvac_modes: ['heat', 'off']}},
      {id: COMP, name: 'Kompresor LG', state: 'on'},
      {id: DEF, name: 'Odmrażanie LG', state: 'off'},
      {id: OUT, name: 'Na zewnątrz', state: '1.1', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
      {id: FLOW, name: 'Zasilanie', state: '42', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
      {id: RET, name: 'Powrót', state: '35.7', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
      {id: DHW, name: 'CWU', state: '48', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
    ],
  });
  hass.callWS = async ({entity_ids}) => {
    const out = {};
    for (const id of entity_ids) out[id] = id === DHW ? [{s: '45', lu: t0}, {s: '48', lu: t0 + 1800}] : [];
    return out;
  };
  const card = cardWith(hass, {
    heating_page: {
      source: 'climate.salon',
      compressor: COMP,
      defrost: DEF,
      outdoor: OUT,
      outlet: FLOW,
      inlet: RET,
      dhw_temp: DHW,
      rooms: [
        {name: 'Salon', climate: 'climate.salon'},
        {name: 'Ciepła woda', climate: 'climate.dhw', sub: 'Zasobnik CWU'},
      ],
    },
  });
  const tracks = card.heatTempTracks();
  assert.equal(tracks.at(-1)?.key, 'dhw');
  assert.equal(tracks.at(-1)?.id, DHW);
  card.heatHistAt = 0;
  await card.heatHistory();
  const html = card.heatTempChart();
  assert.match(html, /data-key="dhw"/);
});
