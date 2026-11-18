import { DEMO_STEPS, STEPS_PER_DAY, RULES, MOMENTS, MODE_LABEL, makeDataset, buildForecast, evaluate,
  Replay, isoAt, summarize, impact, comparisonCsv, evolve, fixedCommand } from './model.mjs';
import { createRoomScene } from './room-scene.mjs';

const $ = (id) => document.getElementById(id);
const fixed = (value, digits = 1) => value == null ? '—' : value.toFixed(digits);
const signed = (value, digits = 1) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${fixed(Math.abs(value), digits)}`;
const money = (value) => `AED ${new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', weekday: 'short', day: 'numeric', month: 'short' });
const dayLabel = (tick) => dateFormat.format(new Date(isoAt(tick)));
const timeLabel = (tick) => isoAt(tick).slice(11, 16);
const timeMark = (tick) => `<time datetime="${isoAt(tick)}">${dayLabel(tick)} · ${timeLabel(tick)}</time>`;
const items = [
  { name: 'Room sensors', qty: 6, price: 275 }, { name: 'Gateway', qty: 1, price: 700 },
  { name: 'Installation per room', qty: 6, price: 200 }, { name: 'Commissioning / integration', qty: 1, price: 1200 },
  { name: 'Annual maintenance', qty: 1, price: 850, annual: true },
];
const assumptions = { tariff: 0.30, grid: 0.40, days: 220 };
const band = { min: 22, max: 25 };
let dataset, predict, replay, timer;
let selected = 0, activeMoment = 0;
const scenes = [['fixed', 'Fixed schedule'], ['adaptive', 'CampusCool control']].map(([id, name]) => ({
  id, name, draw: createRoomScene($(`${id}-canvas`)),
}));
const stories = [
  { label: 'Class no-show', title: 'The class never arrived', intro: 39 },
  { label: 'Warm room', title: 'Cool the lab before class', intro: MOMENTS[1].tick },
  { label: 'Study group', title: 'An unbooked room fills up', intro: MOMENTS[2].tick - 1 },
  { label: 'Sensor dropout', title: 'The occupancy signal drops', intro: MOMENTS[3].tick },
];
const milestones = [
  'Vacancy confirmed', 'Pre-cooling window', 'Group arrives', 'Sensor offline',
].map((label, i) => ({ label, tick: MOMENTS[i].tick, moment: i }));
milestones.push({ label: 'Replay ends', tick: DEMO_STEPS });
const themeKey = 'campuscool-presentation-theme';

function showTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('theme').setAttribute('aria-pressed', dark);
  $('theme-icon').textContent = dark ? '☀' : '☾';
  $('theme-label').textContent = dark ? 'Light' : 'Dark';
  $('theme').title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  $('theme-color').content = dark ? '#0b121c' : '#eef2f6';
}

let dark = true;
try { dark = localStorage.getItem(themeKey) !== 'light'; } catch { /* Storage can be disabled. */ }
showTheme(dark);
$('theme').onclick = () => {
  dark = !dark;
  showTheme(dark);
  try { localStorage.setItem(themeKey, dark ? 'dark' : 'light'); } catch { /* The current tab still switches. */ }
};

const dictionary = {
  'room.csv · zone configuration': {
    room_id: 'Synthetic zone identifier. One independently controlled zone per room.', display_name: 'Fictional room name.',
    room_type: 'Illustrative space category.', capacity: 'Nominal capacity (people).',
    cooling_electrical_kw: 'Rated compressor electrical input (kW). Thermal capacity is electrical input × COP 2.8.',
    lighting_kw: 'Full lighting electrical load (kW).', occupied_setpoint_c: 'Occupied thermostat setting (°C).',
    setback_setpoint_c: 'Relaxed thermostat setting (°C).', thermal_capacity_kwh_per_c: 'Effective thermal mass (kWh thermal/°C).',
    heat_exchange_kw_per_c: 'Conductance to outdoors (kW thermal/°C).', baseline_open_hour: 'Assumed weekday start (GST decimal hours).',
    baseline_close_hour: 'Assumed weekday end (GST decimal hours).', daylight_transmission: 'Unitless scale for daylight reaching the room.',
    task_lux: 'Illustrative task illuminance threshold (lx).',
  },
  'timetable.csv · stand-in for an official export': {
    room_id: 'Zone identifier from room.csv.', local_date: 'Class date (GST, YYYY-MM-DD).', start_time: 'Inclusive start (GST, HH:MM).',
    end_time: 'Exclusive end (GST, HH:MM).', session_label: 'Fictional activity.', expected_headcount: 'Scheduled people, independent of sensed attendance.',
  },
  'sensor_reading.csv · synthetic observations and scenario drivers': {
    timestamp: 'Start of a 15-minute interval (ISO 8601, UTC+04:00).', room_id: 'Zone identifier from room.csv.',
    occupancy_count: 'Sensed people. Blank means unknown. Training and control exclude invalid counts.',
    indoor_temp_c: 'Simulated fixed-policy temperature at the timestamp (°C). Used to initialize both policies, then displayed as observed evidence.',
    outdoor_temp_c: 'Generated weather at the interval start (°C). Both policies share it.', humidity_pct: 'Simulated relative humidity reading (%). Blank during feed dropout.',
    illuminance_lux: 'Simulated measured light (lx), including baseline fixtures. Blank during feed dropout.',
    hvac_kw: 'Observed average cooling electrical power across the previous interval (kW).',
    lighting_kw: 'Observed average lighting electrical power across the previous interval (kW).',
    quality_flag: 'Valid, stale, missing or dropout. Cleaning keeps the last duplicate and clears invalid occupancy.',
    available_daylight_lux: 'Exogenous daylight alone (lx). Tests the need for electric light under either policy.',
    actual_occupancy_count: 'Scenario truth (people). Used for heat loads and comfort accounting only.',
  },
};

function climateText(value, unit, digits = 1) {
  return value == null ? '—' : `${fixed(value, digits)} ${unit}`;
}

function forecastMarkup(room, tick) {
  if (tick >= DEMO_STEPS) return '<p class="fine">Forecasts ended with the held-out week.</p>';
  const start = Math.ceil(tick / 4) * 4;
  const forecasts = Array.from({ length: 6 }, (_, hour) => {
    const target = start + hour * 4;
    return target < DEMO_STEPS ? { target, ...predict(target, room.room_id, tick) } : { target };
  });
  let next;
  for (let target = tick; target < DEMO_STEPS; target++) {
    const data = predict(target, room.room_id, tick);
    if (data.probability >= RULES.likely) { next = { target, ...data }; break; }
  }
  const bars = forecasts.map(({ target, probability, samples, broader, booking }) => {
    if (probability == null) return `<div class="forecast-cell" title="Outside the supplied timetable"><b>—</b><div class="forecast-track" aria-hidden="true"></div><span>${timeLabel(target)}</span><small>n/a</small></div>`;
    const percent = Math.round(probability * 100);
    return `<div class="forecast-cell" title="${booking ? 'Booked' : 'Unbooked'} · ${broader} broader room samples">
      <b>${percent}%</b><div class="forecast-track" aria-hidden="true"><i class="forecast-fill ${probability >= RULES.likely ? 'likely' : ''}" style="--percent:${percent}%"></i></div>
      <span>${timeLabel(target)}</span><small>n=${samples}</small></div>`;
  }).join('');
  const sample = next ?? forecasts[0];
  const reason = sample.probability == null ? 'The supplied timetable ends at the replay boundary.' :
    `${sample.booking ? 'Booked' : 'Unbooked'} at ${timeLabel(sample.target)}. ${sample.samples} matching room observations inform the estimate, smoothed toward ${sample.broader} observations with the same booking status.`;
  return `<div class="forecast-title"><h3>Occupancy forecast</h3><span>Next likely occupancy (≥65%) · ${next ? timeMark(next.target) : 'None by replay end'}</span></div>
    <div class="forecast" aria-label="Probability of presence at six hourly timestamps">${bars}</div><p class="fine">${reason}</p>`;
}

function historyMarkup(room, tick, index) {
  const now = Math.min(tick, DEMO_STEPS - 1);
  const first = Math.max(0, now - 31);
  const rows = Array.from({ length: now - first + 1 }, (_, i) => dataset.frames[first + i][index]);
  const cells = (observed) => rows.map((row) => {
    const booked = dataset.booking(row.tick, room.room_id);
    const count = row.occupancy_count;
    const state = observed ? (count == null ? 'unknown' : count > 0 ? 'occupied' : '') : (booked ? 'booked' : '');
    const label = observed ? (count == null ? 'Unknown occupancy' : `${count} sensed`) : (booked ? 'Booked' : 'Unbooked');
    return `<span class="${state}" title="${timeLabel(row.tick)} · ${label}"></span>`;
  }).join('');
  const occupied = rows.filter((row) => row.occupancy_count > 0).length;
  const unknown = rows.filter((row) => row.occupancy_count == null).length;
  return `<div class="history"><div class="history-title"><h3>Occupancy history</h3><span>${timeLabel(first)}–${timeLabel(now)} GST · 15 min per cell</span></div>
    <div class="history-labels"><span>Booked</span><div class="history-grid" aria-hidden="true">${cells(false)}</div></div>
    <div class="history-labels"><span>Sensed</span><div class="history-grid" aria-hidden="true">${cells(true)}</div></div>
    <p class="fine">${occupied} of ${rows.length} intervals occupied · ${unknown} unknown (striped)</p></div>`;
}

function renderRoom(view) {
  const room = dataset.rooms[selected];
  const state = view.rooms[selected];
  const { row, alert, command, recommended, eligible, manual, recommendation, trigger, demand } = state;
  const final = replay.tick === DEMO_STEPS;
  const booked = dataset.booking(row.tick, room.room_id);
  const badge = alert?.key === 'vacancy' ? 'Confirmed vacancy' : alert?.key === 'unexpected' ? 'Unscheduled occupancy' : alert?.key === 'dropout' ? 'Sensor unavailable' : 'Normal';
  const describe = (current) => `${current.setpoint == null ? 'Cooling off' : `${current.setpoint.toFixed(1)} °C setpoint`} · Lights ${current.lights ? 'on' : 'off'}`;
  $('room-detail').innerHTML = `
    <div class="room-heading"><div><p class="eyebrow">${esc(room.room_id)} · ${esc(room.room_type)}</p><h2 id="selected-room">${esc(room.display_name)}</h2></div>
      <span class="pill ${alert ? 'warn' : 'neutral'}">${final ? 'Replay complete' : badge}</span></div>
    <div class="observations" aria-label="Observed synthetic readings">
      <div class="observation"><span>Timetable <small class="sr-only">synthetic</small></span><b>${booked ? `${esc(booked.expected_headcount)} expected` : 'No booking'}</b><small>${booked ? `${esc(booked.session_label)} · ${esc(booked.start_time)}–${esc(booked.end_time)}` : 'Scheduled occupancy: 0 expected'}</small></div>
      <div class="observation"><span>Observed occupancy</span><b>${row.occupancy_count == null ? 'Unknown' : `${row.occupancy_count} sensed`}</b><small>${esc(row.quality_flag)} · ${timeLabel(row.tick)} GST</small></div>
      <div class="observation"><span>Observed room conditions</span><b>${climateText(row.indoor_temp_c, '°C')} · ${climateText(row.humidity_pct, '% RH', 0)}</b><small>${climateText(row.illuminance_lux, 'lx measured', 0)} · ${climateText(row.hvac_kw, 'kW HVAC')} + ${climateText(row.lighting_kw, 'kW lights')} prior interval</small></div>
    </div>
    <div class="decision"><span class="eyebrow">Facilities recommendation · simulated</span>
      <h3>${final ? 'Replay complete' : MODE_LABEL[recommendation]}</h3><p>${final ? 'Scrub back to inspect an earlier decision.' : esc(trigger)}</p>
      <div class="decision-foot"><p>${final ? 'Last command' : manual ? 'Operator applied' : 'Active command'} · ${describe(command)}${eligible && !view.auto && !manual ? `<br>Recommended · ${describe(recommended)}` : ''}</p>
      <p>Simulated indoor · Fixed ${fixed(state.baseline.temp)} °C / Controlled ${fixed(state.controlled.temp)} °C${final ? '' : `<br>Near-term cooling need · ${fixed(demand)} kW electrical`}</p></div>
    </div>
    ${forecastMarkup(room, replay.tick)}${historyMarkup(room, replay.tick, selected)}`;
}

function renderEnergy(now) {
  const room = dataset.rooms[selected];
  const roomTotal = summarize(replay.ledger, 0, replay.tick, band, room.room_id);
  const days = Array.from({ length: 7 }, (_, day) => {
    const first = day * STEPS_PER_DAY;
    return { first, total: summarize(replay.ledger, first, Math.min(replay.tick, first + STEPS_PER_DAY), band, room.room_id) };
  });
  const max = Math.max(1, ...days.flatMap(({ total }) => [total.baseline, total.controlled]));
  const bars = days.map(({ first, total }) => {
    const title = `${dayLabel(first)} · Fixed ${fixed(total.baseline)} kWh · Controlled ${fixed(total.controlled)} kWh`;
    return `<div class="energy-day" title="${title}"><div class="energy-columns" aria-label="${title}">
      <i class="energy-bar baseline" style="--percent:${total.baseline / max * 100}%"></i><i class="energy-bar controlled" style="--percent:${total.controlled / max * 100}%"></i></div>
      <strong>${dayLabel(first).split(' ')[0]} ${isoAt(first).slice(8, 10)}</strong><span>${replay.tick <= first ? '—' : `${fixed(total.baseline)}/${fixed(total.controlled)}`}</span></div>`;
  }).join('');
  const tableRow = (title, a, b, digits = 1) => `<tr><th scope="row">${title}</th><td>${fixed(a, digits)}</td><td>${fixed(b, digits)}</td></tr>`;
  $('energy').innerHTML = `<div class="energy-overview"><strong>${esc(room.display_name)}</strong> · <strong class="${roomTotal.saved < 0 ? 'negative' : ''}">${signed(roomTotal.saved)} kWh saved</strong> since Monday 00:00 GST. Campus total ${signed(now.saved)} kWh.</div>
    <div class="energy-legend"><span><i class="legend-color baseline"></i>Fixed</span><span><i class="legend-color controlled"></i>Controlled</span><span>kWh · fixed/controlled per day</span></div>
    <div class="energy-grid">${bars}</div>
    <table aria-label="Selected room comparison"><thead><tr><th>Selected-room total</th><th>Fixed</th><th>Controlled</th></tr></thead><tbody>
      ${tableRow('HVAC (kWh)', roomTotal.baselineHvac, roomTotal.controlledHvac)}
      ${tableRow('Lighting (kWh)', roomTotal.baselineLights, roomTotal.controlledLights)}
      ${tableRow(`Occupied outside ${band.min}–${band.max} °C (room-min)`, roomTotal.baselineOutside, roomTotal.controlledOutside, 0)}
    </tbody></table>`;
}

function renderImpact(now) {
  const value = impact(replay.ledger, replay.tick, assumptions, items, now, band);
  const lastDay = (value.complete - 1) * STEPS_PER_DAY;
  const range = value.complete ? `${dayLabel(0)}${lastDay ? `–${dayLabel(lastDay)}` : ''}, 2026` : 'No complete weekday yet';
  for (const [i, item] of items.entries()) $(`item-total-${i}`).textContent = money(item.qty * item.price);
  $('impact-results').innerHTML = `<section><h3>Elapsed replay</h3><p>Six rooms · ${timeMark(0)} to ${timeMark(replay.tick)} GST.</p>
    <p>Fixed ${fixed(now.baseline, 2)} kWh · Controlled ${fixed(now.controlled, 2)} kWh</p>
    <p><strong>${signed(now.saved, 2)} kWh saved</strong> · ${money(value.cost)} avoided · ${signed(value.emissions, 2)} kg CO₂e avoided</p>
    <p>Occupied outside band · ${now.baselineOutside} fixed / ${now.controlledOutside} controlled room-min</p></section>
    <section><h3>Annual estimate</h3><p>Complete representative weekdays in this replay · ${range}. The fixed policy uses the same intervals.</p>
    <p>Upfront ${money(value.upfront)} · Annual running ${money(value.running)}</p>
    ${value.complete ? `<p>${signed(value.mean, 2)} kWh/day × ${assumptions.days} days/year = ${signed(value.annualKwh, 2)} kWh/year</p>
      <p>${money(value.avoided)} avoided/year · ${signed(value.annualKwh * assumptions.grid, 2)} kg CO₂e avoided/year · ${money(value.net)} net/year</p>
      <p><strong>${value.payback == null ? 'No payback under these assumptions' : `${fixed(value.payback, 2)} years simple payback`}</strong></p>` : '<p>Advance through a full weekday to estimate annual impact.</p>'}</section>`;
}

function storyBeat(moment, state, tick) {
  if (activeMoment === 0) {
    if (tick < 40) return ['The lecture is booked for 10:00.', 40];
    if (tick < moment.tick) return ['The class has started on paper. The first sensor reading shows zero people.', moment.tick];
    if (state.mode === 'setback') return ['CampusCool relaxes the setpoint and switches off the lights.', moment.finish];
    return ['Two valid empty readings confirm vacancy. Apply setback to see the rooms diverge.', moment.finish];
  }
  if (activeMoment === 1) {
    const arrival = moment.tick + 4;
    if (tick === moment.tick) return ['The 09:00 class is likely. Cooling now can improve comfort at arrival.', tick + 1];
    if (tick < arrival) return ['Pre-cooling can use extra energy before students arrive.', arrival];
    return [`At arrival, compare both temperatures with the ${band.min}–${band.max} °C comfort band.`, moment.finish];
  }
  if (activeMoment === 2) {
    if (tick < moment.tick) return ['The room is closed for the evening. Watch the doorway at 19:00.', moment.tick];
    if (state.mode === 'occupied') return ['CampusCool serves the occupied room after hours.', moment.finish];
    return ['The sensor detects a study group. Use occupied cooling and lights.', moment.finish];
  }
  return [tick < moment.finish ? 'CampusCool follows the schedule until a valid reading returns.' : 'The occupancy sensor is reporting again.', moment.finish];
}

function renderScene(view) {
  const { tick } = replay;
  const room = dataset.rooms[selected];
  const state = view.rooms[selected];
  const { row } = state;
  const moment = MOMENTS[activeMoment];
  const story = stories[activeMoment];
  const inStory = room.room_id === moment.room && tick >= story.intro && tick <= moment.finish;
  const finished = tick === DEMO_STEPS;
  const booked = dataset.booking(row.tick, room.room_id);
  const people = row.occupancy_count;
  const sensed = people == null ? 'Occupancy unknown' : `${people} sensed`;
  const start = inStory ? Math.min(moment.tick, tick) : 0;
  const result = summarize(replay.ledger, start, tick, band, room.room_id);
  $('title').textContent = inStory ? story.title : room.display_name;
  $('scene-room').textContent = `${room.display_name} · ${room.room_id}`;
  $('scene-facts').textContent = `${booked ? `${booked.expected_headcount} expected` : 'No booking'} · ${sensed}`;
  const [note, nextTick] = inStory ? storyBeat(moment, state, tick) : [finished ? 'The replay is complete.' : state.trigger, tick];
  $('moment-note').textContent = note;
  $('scene-kwh').textContent = `${signed(result.saved, 2)} kWh`;
  $('scene-kwh').classList.toggle('negative', result.saved < 0);
  $('scene-kwh-label').textContent = result.saved < 0 ? 'net savings · extra energy' : 'net savings';
  $('scene-kwh').parentElement.title = `Fixed minus controlled energy since ${dayLabel(start)} ${timeLabel(start)} GST`;
  $('moments').querySelectorAll('button').forEach((button, i) => button.setAttribute('aria-pressed', inStory && i === activeMoment));

  const apply = $('apply');
  const canApply = state.eligible && !view.auto;
  const commandText = { setback: 'Apply setback', precool: 'Start pre-cooling', occupied: 'Use occupied settings', fixed: 'Use scheduled settings' };
  apply.hidden = !state.manual && !canApply;
  apply.textContent = state.manual ? 'Undo recommendation' : commandText[state.recommendation] ?? '';
  apply.className = state.manual ? 'secondary' : 'primary';
  const next = $('moment-next');
  next.hidden = tick >= nextTick;
  next.dataset.tick = nextTick;
  next.textContent = `Advance to ${timeLabel(nextTick)}`;
  next.className = canApply && !state.manual ? 'secondary' : 'primary';

  for (const scene of scenes) {
    const baseline = scene.id === 'fixed';
    const policy = baseline ? state.baseline : state.controlled;
    const command = baseline ? fixedCommand(room, row.tick) : state.command;
    const cooling = !finished && evolve(room, policy, row, command).hvac > 0;
    const degrees = `${fixed(policy.temp)} °C`;
    const setpoint = command.setpoint == null ? 'Cooling off' : `${fixed(command.setpoint)} °C setpoint`;
    const lightText = `Lights ${command.lights ? 'on' : 'off'}`;
    const temp = $(`${scene.id}-temp`);
    temp.textContent = degrees;
    temp.classList.toggle('outside', policy.temp < band.min || policy.temp > band.max);
    $(`${scene.id}-status`).innerHTML = `<span class="${cooling ? 'is-cooling' : ''}">${setpoint}</span><span class="${command.lights ? 'is-on' : ''}">${lightText}</span>`;
    $(`${scene.id}-canvas`).setAttribute('aria-label', `${room.display_name}, ${scene.name}. ${degrees} indoors. ${setpoint}. ${lightText}. ${sensed}.`);
    scene.draw({ room: room.room_id, kind: room.room_type, cooling, lights: command.lights, occupants: people,
      daylight: row.available_daylight_lux, playing: Boolean(timer) });
  }
}

function initTimeline() {
  $('timeline').max = DEMO_STEPS;
  for (const milestone of milestones) {
    const position = `${100 * milestone.tick / DEMO_STEPS}%`;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = milestone.label;
    button.title = `${dayLabel(milestone.tick)} · ${timeLabel(milestone.tick)} GST`;
    button.style.setProperty('--at', position);
    button.onclick = () => milestone.moment == null ? move(milestone.tick) : selectMoment(milestone.moment);
    const mark = document.createElement('span');
    mark.style.setProperty('--at', position);
    $('timeline-milestones').append(button);
    $('timeline-track').append(mark);
    Object.assign(milestone, { button, mark });
  }
}

function renderTimeline(tick) {
  $('timeline').value = tick;
  $('timeline').setAttribute('aria-valuetext', `${dayLabel(tick)} ${timeLabel(tick)} GST`);
  $('timeline-control').style.setProperty('--progress', `${100 * tick / DEMO_STEPS}%`);
  const current = milestones.findLastIndex((milestone) => milestone.tick <= tick);
  for (const [i, { button, mark }] of milestones.entries()) {
    mark.dataset.state = button.dataset.state = i < current ? 'passed' : i === current ? 'current' : 'upcoming';
    if (i === current) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  }
}

function render() {
  const { tick } = replay;
  const view = replay.view();
  const clock = $('clock');
  clock.dateTime = isoAt(tick);
  clock.textContent = `${dayLabel(tick)} · ${timeLabel(tick)}`;
  $('play-state').textContent = timer ? 'Playing' : 'Paused';
  $('play').textContent = timer ? 'Ⅱ' : '▶';
  $('play').title = timer ? 'Pause simulation' : 'Play simulation';
  $('play').setAttribute('aria-label', $('play').title);
  renderTimeline(tick);
  $('auto').checked = view.auto;
  for (const id of ['play', 'step', 'auto']) $(id).disabled = tick >= DEMO_STEPS;
  renderScene(view);
  if (!$('analytics').hidden) renderDetails(view);
  if ($('impact').open) renderImpact(summarize(replay.ledger, 0, tick, band));
}

function renderDetails(view) {
  const { tick } = replay;
  const now = summarize(replay.ledger, 0, tick, band);
  const events = replay.visibleEvents(view);
  const resolved = new Map(events.filter((event) => event.kind === 'Resolved').map((event) => [`${event.room}:${event.start}`, event.tick]));
  const episodes = events.filter((event) => event.kind === 'Alert' && (resolved.get(`${event.room}:${event.start}`) ?? tick + 1) > tick - 96);
  const occupied = view.rooms.filter(({ row }) => row.occupancy_count > 0).length;
  const unknown = view.rooms.filter(({ row }) => row.occupancy_count == null).length;
  const metrics = [['Savings %', `${signed(now.percent)}%`], ['kWh saved', signed(now.saved)],
    ['Occupied rooms now', tick === DEMO_STEPS ? '—' : `${occupied} / 6${unknown ? ` · ${unknown} unknown` : ''}`], ['Distinct alert episodes · last 24 h', episodes.length]];
  $('metrics').innerHTML = metrics.map(([label, value], i) => `<div class="metric panel"><p class="metric-label">${label}</p><strong class="${i < 2 && now.saved < 0 ? 'negative' : ''}">${value}</strong></div>`).join('');
  $('room-list').innerHTML = dataset.rooms.map((room, i) => {
    const state = view.rooms[i];
    return `<button type="button" class="room-button" data-room="${i}" aria-pressed="${i === selected}"><span class="name">${esc(room.display_name)}</span>
      <span class="presence ${state.alert ? 'warn' : ''}">${state.row.occupancy_count == null ? '? Unknown' : state.alert?.key === 'vacancy' ? '⚠ Empty' : `${state.row.occupancy_count} sensed`}</span>
      <span class="type">${esc(room.room_id)} · ${esc(room.room_type)}</span></button>`;
  }).join('');
  renderRoom(view);
  renderEnergy(now);
  $('activity').innerHTML = events.length ? `<ul class="activity-list">${events.slice().reverse().map((event) =>
    `<li><button type="button" data-event-room="${event.room}"><span class="pill ${event.kind === 'Alert' ? 'warn' : 'neutral'}">${event.kind}</span>${timeMark(event.tick)}
      <strong>${esc(dataset.rooms[event.room].display_name)} · ${esc(event.title)}</strong><small>${esc(event.detail)}</small></button></li>`).join('')}</ul>` : '<p class="fine">No alert or action episodes yet.</p>';
}

function pause() {
  clearInterval(timer);
  timer = undefined;
}

function move(tick) {
  pause();
  replay.seek(tick);
  render();
}

function start() {
  timer = setInterval(() => {
    replay.seek(replay.tick + 1);
    if (replay.tick === DEMO_STEPS) pause();
    render();
  }, Number($('speed').value));
}

function selectMoment(index, beforeStart = false) {
  const moment = MOMENTS[index];
  activeMoment = index;
  selected = dataset.rooms.findIndex((room) => room.room_id === moment.room);
  move(beforeStart ? stories[index].intro : moment.tick);
}

function reset() {
  replay.reset();
  selectMoment(0);
}

function download() {
  const blob = new Blob([comparisonCsv(replay.ledger, replay.tick)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `campuscool-comparison-${isoAt(replay.tick).slice(0, 16).replace(':', '')}.csv`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function initPanels() {
  const scores = evaluate(dataset, predict);
  $('scores').textContent = `16–22 November 2026 · ${scores.n.toLocaleString('en-GB')} valid paired observations. Learned Brier ${fixed(scores.learned, 4)} / timetable-only ${fixed(scores.timetable, 4)}. ${scores.learned < scores.timetable ? 'Learned forecast scored lower.' : scores.learned > scores.timetable ? 'Timetable-only scored lower.' : 'The scores tied.'}`;
  $('dictionary').innerHTML = Object.entries(dictionary).map(([title, fields]) => `<h4>${title}</h4><dl>${Object.entries(fields).map(([key, note]) => `<dt>${key}</dt><dd>${note}</dd>`).join('')}</dl>`).join('');
  const field = (label, key, value, constraints = '') => `<label>${label}<input type="number" id="${key}" value="${value}" min="0" step="any" ${constraints}></label>`;
  $('assumptions').innerHTML = `<div class="assumption-grid">
    ${field('Tariff (AED/kWh)', 'tariff', assumptions.tariff)}${field('Grid factor (kg CO₂e/kWh)', 'grid', assumptions.grid)}
    ${field('Comparable operating days/year', 'days', assumptions.days, 'max="366"')}${field('Comfort minimum (°C)', 'min', band.min, 'max="40"')}${field('Comfort maximum (°C)', 'max', band.max, 'max="40"')}</div>
    <h3>Physical pilot costs</h3><table class="items"><thead><tr><th>Item</th><th>Qty</th><th>Unit (AED)</th><th>Total</th></tr></thead>
    <tbody>${items.map((item, i) => `<tr><th scope="row">${item.name}</th>
      <td><input aria-label="${item.name} quantity" type="number" min="0" step="1" value="${item.qty}" data-item="${i}" data-field="qty"></td>
      <td><input aria-label="${item.name} unit cost" type="number" min="0" step="any" value="${item.price}" data-item="${i}" data-field="price"></td><td id="item-total-${i}"></td></tr>`).join('')}</tbody></table>`;
  $('assumptions').addEventListener('input', ({ target }) => {
    const { valueAsNumber: value, id } = target;
    if (id === 'min' || id === 'max') target.setCustomValidity(value < 0 || (id === 'min' ? value >= band.max : value <= band.min) ? 'Enter an ordered comfort band.' : '');
    if (!Number.isFinite(value) || !target.validity.valid) return;
    if (id in assumptions) assumptions[id] = value;
    if (id in band) band[id] = value;
    if (target.hasAttribute('data-item')) items[Number(target.dataset.item)][target.dataset.field] = value;
    render();
  });
}

async function init() {
  const content = await Promise.all(['room', 'timetable', 'sensor_reading'].map(async (name) => {
    const response = await fetch(`./data/${name}.csv`);
    if (!response.ok) throw new Error(`${name}.csv returned HTTP ${response.status}`);
    return response.text();
  }));
  dataset = makeDataset(...content);
  predict = buildForecast(dataset);
  replay = new Replay(dataset, predict);
  $('moments').innerHTML = stories.map((story, i) => `<button type="button" data-moment="${i}">${story.label}</button>`).join('');
  initTimeline();
  initPanels();
  reset();
  $('load-state').hidden = true;
  $('workflow').hidden = false;
  $('dashboard').setAttribute('aria-busy', 'false');
  $('moment-next').onclick = () => move(Number($('moment-next').dataset.tick));
  $('moments').onclick = ({ target }) => {
    const button = target.closest('[data-moment]');
    if (button) selectMoment(Number(button.dataset.moment), true);
  };
  $('play').onclick = () => { if (timer) pause(); else start(); render(); };
  $('speed').onchange = () => { if (timer) { pause(); start(); } };
  $('step').onclick = () => move(replay.tick + 1);
  $('reset').onclick = reset;
  $('timeline').oninput = () => move(Number($('timeline').value));
  $('auto').onchange = () => { replay.setAuto($('auto').checked); render(); };
  $('export').onclick = download;
  $('room-list').onclick = ({ target }) => {
    const clicked = target.closest('[data-room]');
    if (!clicked) return;
    selected = Number(clicked.dataset.room);
    render();
    $('room-list').querySelector(`[data-room="${selected}"]`).focus();
  };
  $('activity').onclick = ({ target }) => {
    const clicked = target.closest('[data-event-room]');
    if (!clicked) return;
    selected = Number(clicked.dataset.eventRoom);
    render();
    $('room-detail').scrollIntoView({ block: 'start' });
    $('room-list').querySelector(`[data-room="${selected}"]`).focus({ preventScroll: true });
  };
  $('apply').onclick = () => { if (replay.undo(selected) || replay.apply(selected)) render(); };
  $('details-toggle').onclick = () => {
    const show = $('analytics').hidden;
    $('analytics').hidden = !show;
    $('details-toggle').setAttribute('aria-expanded', show);
    $('details-toggle').textContent = show ? 'Hide details' : 'Details';
    if (show) {
      renderDetails(replay.view());
      $('analytics-title').focus({ preventScroll: true });
      $('analytics').scrollIntoView({ block: 'start' });
    }
  };
  if (document.fullscreenEnabled) {
    $('fullscreen').hidden = false;
    $('fullscreen').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
    document.addEventListener('fullscreenchange', () => {
      $('fullscreen-label').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
    });
  }
  document.querySelectorAll('[data-open]').forEach((button) => {
    button.onclick = () => {
      if (button.dataset.open === 'impact') renderImpact(summarize(replay.ledger, 0, replay.tick, band));
      $(button.dataset.open).showModal();
    };
  });
}

init().catch((error) => {
  $('load-state').textContent = `CampusCool could not load the local data. ${error.message}`;
  $('dashboard').setAttribute('aria-busy', 'false');
  console.error(error);
});
