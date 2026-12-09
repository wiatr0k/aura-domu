import test from 'node:test';
import assert from 'node:assert/strict';
import {cardWith} from './harness.mjs';
import {makeHass} from './fixtures.mjs';

test('karta Maszyna HA w Teraz wykrywa CPU, RAM i zajętą pamięć oraz pomija temperaturę, wolne miejsce i telefon', () => {
  const hass = makeHass({
    language: 'pl',
    entities: [
      {id:'sensor.processor_temperature', name:'Temperatura CPU', state:'52', platform:'systemmonitor', attrs:{unit_of_measurement:'°C', device_class:'temperature'}},
      {id:'sensor.processor_use', name:'Użycie procesora', state:'18', platform:'systemmonitor', attrs:{unit_of_measurement:'%'}},
      {id:'sensor.memory_free', name:'Wolny RAM', state:'3.2', platform:'systemmonitor', attrs:{unit_of_measurement:'GiB', device_class:'data_size'}},
      {id:'sensor.memory_use_percent', name:'RAM', state:'64', platform:'systemmonitor', attrs:{unit_of_measurement:'%'}},
      {id:'sensor.memory_use', name:'Użyty RAM', state:'5120', platform:'systemmonitor', attrs:{unit_of_measurement:'MiB', device_class:'data_size'}},
      {id:'sensor.disk_free_percent', name:'Wolne miejsce', state:'51', platform:'systemmonitor', attrs:{unit_of_measurement:'%'}},
      {id:'sensor.disk_use_percent', name:'Zajęta pamięć', state:'49', platform:'systemmonitor', attrs:{unit_of_measurement:'%'}},
      {id:'sensor.disk_use', name:'Zajęty dysk', state:'57.6', platform:'systemmonitor', attrs:{unit_of_measurement:'GiB', device_class:'data_size'}},
      {id:'sensor.phone_disk_use', name:'Telefon pamięć', state:'92', platform:'mobile_app', attrs:{unit_of_measurement:'%'}},
    ],
  });
  const c = cardWith(hass, {});
  const html = c.overview(c.getModel().rows, c.getModel().rooms);
  assert.match(html, /data-card="system"/);
  assert.match(html, /Maszyna HA/);
  assert.match(html, /Użyty CPU<\/span><b>18 %<\/b>/);
  assert.match(html, /RAM<\/span><b><small class="sys-gb">5 GB · <\/small>64 %<\/b>/);
  assert.match(html, /Zajęta pamięć<\/span><b><small class="sys-gb">57,6 GB · <\/small>49 %<\/b>/);
  assert.doesNotMatch(html, />(92 %|52 °C|51 %|3,2 GB)</);
  assert.doesNotMatch(html, /class="tile card active" data-card="system"/);
});

test('karta Maszyna HA oznacza stan ostrzegawczy/krytyczny przy wysokim obciążeniu i obsługuje brak danych', () => {
  const empty = cardWith(makeHass({language:'pl', entities:[]}), {});
  const emptyHtml = empty.overview(empty.getModel().rows, empty.getModel().rooms);
  assert.match(emptyHtml, /data-card="system"/);
  assert.match(emptyHtml, /Użyty CPU<\/span><b>—<\/b>/);
  assert.match(emptyHtml, /RAM<\/span><b>—<\/b>/);
  assert.match(emptyHtml, /Zajęta pamięć<\/span><b>—<\/b>/);

  const hot = cardWith(makeHass({
    language: 'en',
    entities: [
      {id:'sensor.system_monitor_processor_use', name:'Processor use', state:'91', platform:'systemmonitor', attrs:{unit_of_measurement:'%'}},
      {id:'sensor.system_monitor_memory_usage', name:'Memory usage', state:'78', platform:'systemmonitor', attrs:{unit_of_measurement:'%'}},
      {id:'sensor.system_monitor_disk_usage', name:'Disk usage', state:'40', platform:'systemmonitor', attrs:{unit_of_measurement:'%'}},
    ],
  }), {});
  const hotHtml = hot.overview(hot.getModel().rows, hot.getModel().rooms);
  assert.match(hotHtml, /class="tile card active" data-card="system"/);
  assert.match(hotHtml, /HA host/);
  assert.match(hotHtml, /CPU used<\/span><b>91 %<\/b>/);
  assert.match(hotHtml, /Storage used<\/span><b>40 %<\/b>/);
  assert.match(hotHtml, /data-tone="bad".*91\.0%/);
  assert.match(hotHtml, /data-tone="warn".*78\.0%/);
});

test('okno Maszyna HA i ręczny wybór czujników z uiPrefs / YAML', () => {
  const hass = makeHass({
    language: 'pl',
    entities: [
      {id:'sensor.custom_cpu', name:'Mój CPU', state:'25', attrs:{unit_of_measurement:'%'}},
      {id:'sensor.custom_ram', name:'Mój RAM', state:'8.4', attrs:{unit_of_measurement:'GiB', device_class:'data_size'}},
      {id:'sensor.custom_disk', name:'Mój Dysk', state:'55', attrs:{unit_of_measurement:'%'}},
    ],
  });
  const c = cardWith(hass, {system:{cpu:'sensor.custom_cpu', ram:'sensor.custom_ram', disk:'sensor.custom_disk'}});
  const html = {};
  c.setHTML = (sel, v) => { html[sel] = v; };
  c.$ = sel => sel === '.aura-dialog' ? {open:false, showModal(){}, close(){}} : null;
  c.openGroup('system');
  assert.match(html['.aura-dialog'], /Maszyna HA/);
  assert.match(html['.aura-dialog'], /25 %/);
  assert.match(html['.aura-dialog'], /8,4 GB/);
  assert.match(html['.aura-dialog'], /55 %/);
  assert.match(html['.aura-dialog'], /data-pick="ui" data-id="system_cpu"/);
  assert.match(html['.aura-dialog'], /data-pick="ui" data-id="system_ram_size"/);
  assert.match(html['.aura-dialog'], /data-pick="ui" data-id="system_disk_size"/);
  assert.match(html['.aura-dialog'], /data-act="ed-ha" data-val="sensor\.custom_cpu"/);
  assert.ok(c.pickOptions('ui', 'system_cpu').options.some(([v]) => v === 'sensor.custom_cpu'));
  assert.ok(c.pickOptions('ui', 'system_ram').options.some(([v]) => v === 'sensor.custom_ram'));
  assert.ok(c.pickOptions('ui', 'system_ram_size').options.some(([v]) => v === 'sensor.custom_ram'));
  assert.ok(c.pickOptions('ui', 'system_disk').options.some(([v]) => v === 'sensor.custom_disk'));
});
