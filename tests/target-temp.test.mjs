// Zgłoszenie z Facebooka: kafelki pokoi pokazywały temperaturę zadaną zamiast rzeczywistej.
// Prośba: rzeczywista duża, zadana mniejszymi cyframi.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardWith} from './harness.mjs';
import {makeHass} from './fixtures.mjs';

const T = (id, name, state, device) => ({id, name, state, device, area:'l', attrs:{device_class:'temperature', unit_of_measurement:'°C', state_class:'measurement'}});
const thermostat = (attrs = {}, state = 'heat') => ({id:'climate.lr', name:'Living room thermostat', state, device:'th', area:'l', attrs:{current_temperature:19.4, temperature:21, hvac_modes:['off','heat'], supported_features:1, ...attrs}});
function room(entities, config = {}) {
  const c = cardWith(makeHass({areas:[{id:'l', name:'Living room'}], devices:[{id:'th', area:'l', name:'Thermostat'}], entities:[{id:'light.lr', name:'Living room light', state:'off', area:'l'}, ...entities]}), config);
  return {c, room:c.getModel().rooms.find(r => r.id === 'l')};
}
const text = h => String(h).replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('czujniki temperatury zadanej, korekty i kalibracji termostatu nie są temperaturą pokoju', () => {
  for (const [id, name] of [
    ['sensor.living_room_heating_setpoint', 'Living room heating setpoint'],
    ['sensor.living_room_target_temperature', 'Living room target temperature'],
    ['sensor.living_room_temperature_offset', 'Living room temperature offset'],
    ['sensor.living_room_local_temperature_calibration', 'Living room local temperature calibration'],
  ]) {
    const {room:r} = room([thermostat(), T(id, name, '0.5', 'th')]);
    assert.equal(r.cfg.temperature, 'climate.lr', id);
  }
});

test('kafelek: rzeczywista temperatura duża, zadana mniejszymi cyframi', () => {
  const {c, room:r} = room([thermostat()]);
  const html = c.roomTiles([r]);
  assert.match(html, /<span class="value">Zgaszone · 19,4 °C<small class="room-target"><span class="sep"> · <\/span>cel 21°<\/small>/);
});

test('bez temperatury zadanej: termostat wyłączony, z zakresem albo bez termostatu', () => {
  for (const ents of [[thermostat({}, 'off')], [thermostat({temperature:null, target_temp_low:18, target_temp_high:24}, 'heat_cool')], []]) {
    const {c, room:r} = room(ents);
    assert.doesNotMatch(c.roomTiles([r]), /room-target/);
  }
});

test('zwykły termostat ma pierwszeństwo przed klimatyzacją; zmiana z +/− widoczna od razu', () => {
  const ac = {id:'climate.ac', name:'AC', state:'cool', device:'th', area:'l', attrs:{current_temperature:23, temperature:24, hvac_modes:['off','cool'], supported_features:1}};
  const {c, room:r} = room([ac, thermostat()]);
  assert.equal(c.roomTarget(r), 21);
  c.targets.set('climate.lr', {value:21.5, at:Date.now()});
  assert.equal(c.roomTarget(r), 21.5);
});

test('Klimat: temperatura zadana w opisie kafelka pokoju', () => {
  const {c} = room([thermostat()]), html = {};
  c.setHTML = (sel, v) => { html[sel] = v; }; c.$ = () => ({});
  c.renderClimate(c.getModel().rooms);
  assert.match(text(html['#climate-body']), /Living room 19,4 °C cel 21°/);
});

test('Klimat: wykresy temperatur jak przy ogrzewaniu, z powiększeniem', () => {
  const {c} = room([thermostat()]), html = {};
  c.setHTML = (sel, v) => { html[sel] = v; }; c.$ = () => ({});
  c.ui = {...(c.ui || {}), page: 'climate'};
  const t0 = c.heatDayStart();
  const pts = [{t: t0 + 3600e3, v: 19}, {t: t0 + 7200e3, v: 19.4}];
  c.heatSparkSeries = {'climate.lr': pts};
  c.heatTempSeries = {'climate.lr': pts};
  c.renderClimate(c.getModel().rooms);
  assert.match(html['#climate-body'], /clim-temps/);
  assert.match(html['#climate-body'], /heat-day-panel/);
  assert.match(html['#climate-body'], /data-act="heat-log-day"/);
  assert.doesNotMatch(html['#climate-body'], /data-act="heat-range"/);
  assert.match(html['#climate-body'], /class="heat-spark"/);
  assert.match(html['#climate-body'], /data-act="heat-fs" data-kind="spark:climate\.lr"/);
  c.heatFs = 'spark:climate.lr';
  c.renderClimate(c.getModel().rooms);
  assert.match(html['#climate-body'], /tile clim-temp heat-fs/);
  assert.match(html['#climate-body'], /data-act="heat-fs" data-kind="spark:climate\.lr" aria-pressed="true"/);
  assert.match(html['#climate-body'], /heat-day-panel/);
  assert.match(html['#climate-body'], /data-act="heat-range" data-kind="temp" data-days="1"/);
  assert.match(html['#climate-body'], /data-act="heat-range" data-kind="temp" data-days="3"/);
  assert.match(html['#climate-body'], /data-act="heat-range" data-kind="temp" data-days="7"/);
  assert.match(html['#climate-body'], /data-act="heat-range" data-kind="temp" data-days="30"/);
  assert.match(html['#climate-body'], /heat-spark-plot/);
  assert.match(html['#climate-body'], /heat-spark-canvas/);
  assert.match(html['#climate-body'], /heat-guide heat-cursor/);
  assert.match(html['#climate-body'], /heat-spark-readout/);
  assert.match(html['#climate-body'], /heat-temp-y/);
  assert.match(html['#climate-body'], /heat-temp-x/);
});
