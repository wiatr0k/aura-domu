import test from 'node:test';
import assert from 'node:assert/strict';
import {cardWith} from './harness.mjs';
import {makeHass} from './fixtures.mjs';

const COMP = 'binary_sensor.kotlownia_lg_therma_v_compressor';
const DEF = 'binary_sensor.kotlownia_lg_therma_v_defrosting';
const ERR = 'binary_sensor.kotlownia_lg_therma_v_error';
const OUT = 'sensor.outside_air_temperature';
const FLOW = 'sensor.water_outlet_temperature';
const RET = 'sensor.water_inlet_temperature';
const RATE = 'sensor.water_flow_rate';
const FREQ = 'sensor.compressor_frequency';
const COP = 'sensor.heat_pump_cop';
const SW = 'switch.heating_cooling';

function baseEntities() {
  return [
    {id: 'climate.salon', name: 'Termostat', state: 'heat', attrs: {hvac_action: 'heating', current_temperature: 21, temperature: 22, hvac_modes: ['heat', 'off']}},
    {id: 'climate.circuit', name: 'Podłogówka', state: 'heat', attrs: {hvac_action: 'heating', current_temperature: 42, temperature: 28, hvac_modes: ['heat', 'off']}},
    {id: COMP, name: 'Kompresor LG', state: 'on'},
    {id: DEF, name: 'Odmrażanie LG', state: 'off'},
    {id: ERR, name: 'Błąd', state: 'off', attrs: {device_class: 'problem'}},
    {id: OUT, name: 'Na zewnątrz', state: '1.1', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
    {id: FLOW, name: 'Zasilanie', state: '42', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
    {id: RET, name: 'Powrót', state: '35.7', attrs: {unit_of_measurement: '°C', device_class: 'temperature'}},
    {id: RATE, name: 'Przepływ', state: '16.1', attrs: {unit_of_measurement: 'L/min'}},
    {id: FREQ, name: 'Częstotliwość', state: '38', attrs: {unit_of_measurement: 'Hz'}},
    {id: COP, name: 'COP', state: '3.3'},
    {id: SW, name: 'Ogrzewanie', state: 'on'},
  ];
}

function applyPatches(entities, patches) {
  return entities.map(e => {
    const patch = patches[e.id];
    if (!patch) return e;
    return {...e, ...patch, attrs: {...(e.attrs || {}), ...(patch.attrs || {})}};
  });
}

function pumpCard(entityPatches = {}, cfgExtra = {}) {
  const hass = makeHass({entities: applyPatches(baseEntities(), entityPatches)});
  return cardWith(hass, {
    heating_page: {
      source: 'climate.salon',
      compressor: COMP,
      defrost: DEF,
      error: ERR,
      outdoor: OUT,
      outlet: FLOW,
      inlet: RET,
      flow: RATE,
      frequency: FREQ,
      cop: COP,
      rooms: [{name: 'Podłogówka', climate: 'climate.circuit', switch: SW}],
      ...cfgExtra,
    },
  });
}

test('heatMonitor returns null for boiler-only heating_page', () => {
  const hass = makeHass({
    entities: [
      {id: 'climate.salon', name: 'Termostat', state: 'heat', attrs: {hvac_action: 'heating', current_temperature: 21, temperature: 22, hvac_modes: ['heat', 'off']}},
    ],
  });
  const card = cardWith(hass, {
    heating_page: {
      source: 'climate.salon',
      rooms: [{name: 'Salon', climate: 'climate.salon'}],
    },
  });
  assert.equal(card.heatIsPump(), false);
  assert.equal(card.heatMonitor(), null);
  assert.equal(card.heatMonitorPanel(), '');
});

test('heatMonitor is ok when parameters look healthy', () => {
  const card = pumpCard();
  const mon = card.heatMonitor();
  assert.ok(mon);
  assert.equal(mon.level, 'ok');
  assert.ok(mon.score >= 80);
  assert.equal(mon.checks.find(c => c.id === 'error')?.level, 'ok');
  assert.equal(mon.checks.find(c => c.id === 'delta_t')?.level, 'ok');
  assert.equal(mon.checks.find(c => c.id === 'cop')?.level, 'ok');
  assert.match(card.heatMonitorPanel(), /heat-monitor/);
  assert.match(card.heatMonitorPanel(), /data-level="ok"/);
});

test('heatMonitor alarms when error sensor is on', () => {
  const card = pumpCard({[ERR]: {state: 'on'}});
  const mon = card.heatMonitor();
  assert.equal(mon.level, 'alarm');
  assert.ok(mon.score <= 60);
  assert.equal(mon.checks.find(c => c.id === 'error')?.level, 'alarm');
  assert.match(card.heatMonitorPanel(), /data-level="alarm"/);
});

test('heatMonitor warns on low delta T while heating', () => {
  const card = pumpCard({
    [FLOW]: {state: '36.2'},
    [RET]: {state: '35.7'},
  });
  const mon = card.heatMonitor();
  const delta = mon.checks.find(c => c.id === 'delta_t');
  assert.equal(delta?.level, 'warn');
  assert.equal(mon.level, 'warn');
  assert.ok(mon.score < 100);
});

test('heatMonitor alarms when compressor runs without flow', () => {
  const card = pumpCard({[RATE]: {state: '0.2'}});
  const mon = card.heatMonitor();
  assert.equal(mon.checks.find(c => c.id === 'flow')?.level, 'alarm');
  assert.equal(mon.level, 'alarm');
});

test('heatMonitor warns on short compressor cycling from history', () => {
  const card = pumpCard();
  const now = Date.now();
  const segs = Array.from({length: 6}, (_, i) => {
    const t0 = now - (6 - i) * 10 * 60000;
    return {t0, t1: t0 + 5 * 60000};
  });
  card.heatTimeline = {
    [COMP]: {segs, ms: segs.reduce((s, x) => s + (x.t1 - x.t0), 0)},
  };
  const mon = card.heatMonitor();
  assert.equal(mon.checks.find(c => c.id === 'short_cycle')?.level, 'warn');
  assert.ok(['warn', 'alarm'].includes(mon.level));
});

test('heatMonitorThresholds merges YAML overrides', () => {
  const card = pumpCard({}, {monitor: {delta_t_min: 5, cop_warn: 3.5}});
  const th = card.heatMonitorThresholds();
  assert.equal(th.delta_t_min, 5);
  assert.equal(th.cop_warn, 3.5);
  assert.equal(th.flow_min, 1);
});

test('heatMonitorExplain returns thresholds and method text', () => {
  const card = pumpCard({}, {monitor: {delta_t_min: 2.5, delta_t_max: 9}});
  const delta = card.heatMonitorExplain('delta_t');
  assert.ok(delta);
  assert.match(delta.title, /ΔT|temperatur/i);
  assert.ok(delta.body.length > 40);
  assert.ok(delta.limits.some(l => /2[,.]5/.test(l.value)));
  assert.ok(delta.limits.some(l => String(l.value).includes('9')));
  const score = card.heatMonitorExplain('score');
  assert.ok(score.limits.some(l => l.value.includes('−40') || l.value.includes('-40')));
});

test('heatMonitorPanel expands explain on heatMonOpen', () => {
  const card = pumpCard();
  card.heatMonTab = 'overview';
  assert.doesNotMatch(card.heatMonitorPanel(), /heat-monitor-explain/);
  card.heatMonOpen = 'delta_t';
  const html = card.heatMonitorPanel();
  assert.match(html, /heat-monitor-explain/);
  assert.match(html, /data-explain="delta_t"/);
  assert.match(html, /aria-expanded="true"/);
  card.heatMonOpen = 'score';
  assert.match(card.heatMonitorPanel(), /data-explain="score"/);
});

test('heatMonitorPanel has tabs and fullscreen control', () => {
  const card = pumpCard();
  const html = card.heatMonitorPanel();
  assert.match(html, /data-act="heat-monitor-tab"/);
  assert.match(html, /data-val="overview"/);
  assert.match(html, /data-val="checks"/);
  assert.match(html, /data-val="history"/);
  assert.match(html, /data-val="guide"/);
  assert.match(html, /data-act="heat-fs"[^>]*data-kind="monitor"/);
  card.heatMonTab = 'checks';
  assert.match(card.heatMonitorPanel(), /heat-monitor-checks/);
  assert.match(card.heatMonitorPanel(), /heat-check/);
  card.heatMonTab = 'guide';
  assert.match(card.heatMonitorPanel(), /heat-monitor-guide/);
  assert.match(card.heatMonitorPanel(), /data-explain="score"/);
  card.heatFs = 'monitor';
  assert.match(card.heatMonitorPanel(), /heat-fs/);
});

test('heatMonitor history tab lists only threshold breaches', () => {
  const card = pumpCard();
  const day = card.heatDayStart();
  const long0 = day + 1 * 3600e3, long1 = day + 3 * 3600e3;
  const shortSegs = Array.from({length: 6}, (_, i) => {
    const t0 = day + (4 + i) * 3600e3;
    return {t0, t1: t0 + 5 * 60000};
  });
  card.heatTimeline = {
    [COMP]: {segs: [{t0: long0, t1: long1}, ...shortSegs], ms: (long1 - long0) + shortSegs.length * 5 * 60000},
    [DEF]: {segs: [{t0: day + 2 * 3600e3, t1: day + 2.3 * 3600e3}], ms: 0.3 * 3600e3},
  };
  const events = card.heatMonitorLogEvents();
  assert.ok(events.every(e => e.level === 'warn' || e.level === 'alarm'));
  assert.ok(events.some(e => e.kind === 'short_cycle'));
  assert.equal(events.filter(e => e.kind === 'short_cycle').length, 6);
  assert.ok(!events.some(e => e.kind === 'short_cycle' && e.t === long0));
  assert.ok(events.some(e => e.kind === 'cop' || e.kind === 'delta_t' || e.kind === 'frequency' || e.kind === 'short_cycle'));
  card.heatMonTab = 'history';
  const html = card.heatMonitorPanel();
  assert.match(html, /heat-monitor-log/);
  assert.match(html, /data-kind="short_cycle"/);
  assert.match(html, /data-level="warn"|data-level="alarm"/);
});

test('heatTempMonitorRow pairs temperature chart with pump monitor', () => {
  const card = pumpCard();
  const html = card.heatTempMonitorRow();
  assert.match(html, /heat-pair/);
  assert.match(html, /heat-temp-chart/);
  assert.match(html, /heat-monitor/);
  const boiler = cardWith(makeHass({
    entities: [
      {id: 'climate.salon', name: 'Termostat', state: 'heat', attrs: {hvac_action: 'heating', current_temperature: 21, temperature: 22, hvac_modes: ['heat', 'off']}},
    ],
  }), {
    heating_page: {source: 'climate.salon', rooms: [{name: 'Salon', climate: 'climate.salon'}]},
  });
  assert.equal(boiler.heatTempMonitorRow(), '');
});

test('climateRange for DHW allows below HA-reported 40°C min', () => {
  const hass = makeHass({
    entities: [
      {id: 'climate.dhw', name: 'LG Therma V Ciepła woda', state: 'heat', attrs: {min_temp: 40, max_temp: 55, temperature: 45, current_temperature: 40, hvac_modes: ['heat']}},
    ],
  });
  const card = cardWith(hass, {
    heating_page: {
      source: 'climate.dhw',
      rooms: [{name: 'Ciepła woda', climate: 'climate.dhw', switch: 'switch.dhw', sub: 'Zasobnik CWU'}],
    },
  });
  const range = card.climateRange(card.row('climate.dhw'));
  assert.equal(range.max, 55);
  assert.ok(range.min <= 15, `expected min <= 15, got ${range.min}`);
});

test('heatPower turning DHW on switches silent mode off', async () => {
  const calls = [];
  const hass = makeHass({
    entities: [
      {id: 'climate.circuit', name: 'Podłogówka', state: 'heat', attrs: {hvac_action: 'heating', hvac_modes: ['heat', 'off']}},
      {id: 'climate.dhw', name: 'Ciepła woda', state: 'heat', attrs: {hvac_action: 'idle', hvac_modes: ['heat'], min_temp: 40, max_temp: 55}},
      {id: 'switch.dhw', name: 'CWU', state: 'off'},
      {id: 'switch.silent', name: 'Tryb cichy', state: 'on'},
    ],
  });
  hass.callService = async (domain, service, data) => { calls.push({domain, service, data}); };
  const card = cardWith(hass, {
    heating_page: {
      source: 'climate.circuit',
      silent: 'switch.silent',
      rooms: [
        {name: 'Podłogówka', climate: 'climate.circuit'},
        {name: 'Ciepła woda', climate: 'climate.dhw', switch: 'switch.dhw', sub: 'Zasobnik CWU'},
      ],
    },
  });
  card.call = async (key, domain, service, data) => {
    calls.push({key, domain, service, data});
    if (domain === 'switch' && service === 'turn_on' && data.entity_id === 'switch.dhw') hass.states['switch.dhw'].state = 'on';
    if (domain === 'switch' && service === 'turn_off' && data.entity_id === 'switch.silent') hass.states['switch.silent'].state = 'off';
    return true;
  };
  await card.heatPower('switch.dhw');
  assert.ok(calls.some(c => c.service === 'turn_on' && (c.data?.entity_id === 'switch.dhw' || c.key === 'switch.dhw')));
  assert.ok(calls.some(c => c.service === 'turn_off' && (c.data?.entity_id === 'switch.silent' || c.key === 'switch.silent')));
  assert.equal(hass.states['switch.silent'].state, 'off');
});
