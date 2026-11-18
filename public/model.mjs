export const DEMO_START = '2026-11-16';
export const STEPS_PER_DAY = 96;
export const DEMO_STEPS = 7 * STEPS_PER_DAY;
export const HOURS = 0.25;
export const RULES = { vacancySamples: 2, minimumSteps: 2, likely: 0.65, warmMargin: 0.7, cop: 2.8 };
export const MOMENTS = [
  { name: 'Scheduled no-show', room: 'R101', tick: 41, finish: 47, note: 'The 10:00 lecture is on the timetable. The 10:00 and 10:15 counts both read zero. Apply setback, then advance to see the comparison diverge.' },
  { name: 'Pre-cool before class', room: 'R310', tick: 128, finish: 133, note: 'The 09:00 practical is likely and the room is warm. Apply pre-cooling, step once to see its energy cost, then check comfort at 09:00 and 09:15.' },
  { name: 'Unscheduled study group', room: 'R405', tick: 268, finish: 272, note: 'Students have arrived after ordinary hours with no booking. Apply occupied comfort and lighting, then advance to see both policies respond.' },
  { name: 'Sensor dropout', room: 'R204', tick: 333, finish: 336, note: 'The occupancy feed is unavailable or stale. Scheduled settings take over until a valid sample returns.' },
];

const midnight = (date) => Date.parse(`${date}T00:00:00+04:00`);
const DEMO_MS = midnight(DEMO_START);
const QUARTER_MS = 900000;
export const isoAt = (tick) => `${new Date(DEMO_MS + tick * QUARTER_MS + 14400000).toISOString().slice(0, 16)}+04:00`;
const timeSlot = (clock) => Number(clock.slice(0, 2)) * 4 + Number(clock.slice(3, 5)) / 15;
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const intervalKwh = (kw) => kw * HOURS;

// Input CSVs have one record per line. Quoted commas and escaped quotes are supported.
export function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const fields = (line) => Array.from(line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g),
    (match) => match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
  const headers = fields(lines.shift());
  return lines.filter(Boolean).map((line) => Object.fromEntries(fields(line).map((value, i) => [headers[i], value])));
}

const numberOrNull = (value) => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);

export function makeDataset(roomText, timetableText, sensorText) {
  const rooms = parseCsv(roomText).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, ['room_id', 'display_name', 'room_type'].includes(key) ? value : Number(value)])));
  const timetable = new Map();
  for (const row of parseCsv(timetableText)) {
    const first = (midnight(row.local_date) - DEMO_MS) / QUARTER_MS + timeSlot(row.start_time);
    const slots = (timeSlot(row.end_time) - timeSlot(row.start_time));
    for (let i = first; i < first + slots; i++) timetable.set(`${i}:${row.room_id}`, row);
  }
  const booking = (tick, id) => timetable.get(`${tick}:${id}`);
  const records = new Map();
  for (const row of parseCsv(sensorText)) {
    const tick = (Date.parse(row.timestamp) - DEMO_MS) / QUARTER_MS;
    if (!Number.isInteger(tick) || tick >= DEMO_STEPS) continue;
    const { timestamp, room_id, quality_flag, ...values } = row;
    const data = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, numberOrNull(value)]));
    if (quality_flag !== 'valid' || data.occupancy_count < 0) data.occupancy_count = null;
    records.set(`${tick}:${room_id}`, { ...data, timestamp, room_id, quality_flag, tick });
  }
  const read = (tick, id) => records.get(`${tick}:${id}`);
  const frames = Array.from({ length: DEMO_STEPS }, (_, tick) => rooms.map(({ room_id }) => {
    const row = read(tick, room_id);
    if (!row) throw new Error(`Missing model inputs for ${room_id} at ${isoAt(tick)}`);
    return row;
  }));
  const training = Array.from(records.values()).filter((row) => row.tick < 0).sort((a, b) => a.tick - b.tick);
  return { rooms, booking, frames, read, training };
}

function increment(map, key, occupied) {
  const count = map.get(key) ?? { n: 0, hits: 0 };
  count.n++;
  count.hits += Number(occupied);
  map.set(key, count);
}

export function buildForecast(dataset, cutoff = 0) {
  const roomCounts = new Map();
  const groups = new Map();
  const hourKey = (tick) => {
    const iso = isoAt(tick);
    return `${weekday(iso.slice(0, 10))}:${iso.slice(11, 13)}`;
  };
  for (const row of dataset.training) {
    if (row.tick >= cutoff || row.occupancy_count == null) continue;
    const key = `${row.room_id}:${Number(Boolean(dataset.booking(row.tick, row.room_id)))}`;
    increment(roomCounts, key, row.occupancy_count > 0);
    increment(groups, `${key}:${hourKey(row.tick)}`, row.occupancy_count > 0);
  }
  return (tick, id, issuedAt = tick) => {
    if (issuedAt < cutoff || tick < issuedAt) throw new Error('Forecast predates its training cutoff or issue time');
    const booking = dataset.booking(tick, id);
    const key = `${id}:${Number(Boolean(booking))}`;
    const broader = roomCounts.get(key) ?? { n: 0, hits: 0 };
    const local = groups.get(`${key}:${hourKey(tick)}`) ?? { n: 0, hits: 0 };
    const prior = (broader.hits + 1) / (broader.n + 2);
    return { probability: (local.hits + 6 * prior) / (local.n + 6), samples: local.n, broader: broader.n, booking };
  };
}

export function evaluate(dataset, predict) {
  let n = 0, learned = 0, timetable = 0;
  for (const frame of dataset.frames) {
    for (const row of frame) {
      if (row.occupancy_count == null) continue;
      const forecast = predict(row.tick, row.room_id);
      const outcome = Number(row.occupancy_count > 0);
      n++;
      learned += (forecast.probability - outcome) ** 2;
      timetable += (Number(Boolean(forecast.booking)) - outcome) ** 2;
    }
  }
  return { n, learned: learned / n, timetable: timetable / n };
}

export function fixedCommand(room, tick) {
  const iso = isoAt(tick);
  const day = weekday(iso.slice(0, 10));
  const hour = timeSlot(iso.slice(11, 16)) / 4;
  const open = day >= 1 && day <= 5 && hour >= room.baseline_open_hour && hour < room.baseline_close_hour;
  return { setpoint: open ? room.occupied_setpoint_c : null, lights: open };
}

function commandFor(room, tick, row, mode) {
  if (mode === 'setback') return { setpoint: fixedCommand(room, tick).setpoint == null ? null : room.setback_setpoint_c, lights: false };
  if (mode === 'precool') return { setpoint: room.occupied_setpoint_c, lights: false };
  if (mode === 'occupied') return { setpoint: room.occupied_setpoint_c, lights: row.available_daylight_lux < room.task_lux };
  return fixedCommand(room, tick);
}

export function evolve(room, state, inputs, command) {
  let { temp, running } = state;
  let active = 0;
  for (let slice = 0; slice < 3; slice++) {
    running = command.setpoint != null && temp > command.setpoint + (running ? -0.25 : 0.25);
    active += Number(running);
    const gain = room.heat_exchange_kw_per_c * (inputs.outdoor_temp_c - temp) + 0.105 * inputs.actual_occupancy_count;
    temp += (gain - room.cooling_electrical_kw * RULES.cop * Number(running)) / 12 / room.thermal_capacity_kwh_per_c;
  }
  return { temp, running, hvac: intervalKwh(room.cooling_electrical_kw * active / 3), lights: intervalKwh(command.lights ? room.lighting_kw : 0) };
}

function evidence(dataset, predict, room, tick, row, temp) {
  const { room_id: id, occupied_setpoint_c: setpoint } = room;
  const booked = dataset.booking(tick, id);
  let empty = 0;
  for (let i = tick; i >= tick - RULES.vacancySamples + 1; i--) {
    if (dataset.read(i, id)?.occupancy_count !== 0 || (booked && dataset.booking(i, id) !== booked)) break;
    empty++;
  }
  let arrival;
  for (let ahead = 1; ahead <= 4 && tick + ahead < DEMO_STEPS; ahead++) {
    const forecast = predict(tick + ahead, id, tick);
    if (forecast.probability >= RULES.likely) {
      arrival = { ...forecast, tick: tick + ahead, hours: ahead * HOURS };
      break;
    }
  }
  const horizon = arrival?.hours ?? 1;
  const exchange = room.heat_exchange_kw_per_c;
  const mass = room.thermal_capacity_kwh_per_c;
  const projected = row.outdoor_temp_c + (temp - row.outdoor_temp_c) * Math.exp(-exchange * horizon / mass);
  const demand = Math.max(0, (projected - setpoint) * mass / horizon / RULES.cop);
  const warm = projected > setpoint + RULES.warmMargin;
  const ordinary = fixedCommand(room, tick);
  let recommendation = 'fixed';
  let trigger = 'Waiting for two valid empty readings or a confirmed occupied reading.';
  if (row.occupancy_count == null) {
    trigger = `Occupancy is ${row.quality_flag}. Use ordinary scheduled settings until a valid count returns.`;
  } else if (row.occupancy_count > 0) {
    recommendation = 'occupied';
    trigger = `${row.occupancy_count} sensed occupants exceed the 0-person threshold. Daylight is ${row.available_daylight_lux} lx against a ${room.task_lux} lx task target.`;
  } else if (arrival && warm && (!booked || ordinary.setpoint == null)) {
    recommendation = 'precool';
    trigger = `${Math.round(arrival.probability * 100)}% arrival probability meets the ${RULES.likely * 100}% threshold. Projected ${projected.toFixed(1)} °C exceeds ${(setpoint + RULES.warmMargin).toFixed(1)} °C.`;
  } else if (empty >= RULES.vacancySamples && ordinary.lights) {
    recommendation = 'setback';
    trigger = `${empty} consecutive valid 0-person readings meet the ${RULES.vacancySamples}-sample vacancy threshold.`;
  } else if (!ordinary.lights) {
    trigger = 'Ordinary hours are closed. Cooling and lighting stay off until needed.';
  }
  return { recommendation, trigger, arrival, demand, projected, empty };
}

export const MODE_LABEL = { fixed: 'Follow ordinary schedule', occupied: 'Use occupied comfort', precool: 'Pre-cool before arrival', setback: 'Set back cooling and switch lights off' };

const ALERT_NAMES = {
  vacancy: 'Scheduled room confirmed empty',
  unexpected: 'Occupancy outside the timetable',
  dropout: 'Occupancy feed unavailable',
};

function alertKey(dataset, frame, room, tick, info) {
  if (frame.occupancy_count == null) return 'dropout';
  const booked = Boolean(dataset.booking(tick, room.room_id));
  if (booked && info.empty >= RULES.vacancySamples) return 'vacancy';
  if (!booked && frame.occupancy_count > 0) return 'unexpected';
  return null;
}

function equalCommand(first, second) {
  return first.setpoint === second.setpoint && first.lights === second.lights;
}

export class Replay {
  constructor(dataset, predict) {
    this.dataset = dataset;
    this.predict = predict;
    this.reset();
  }

  reset() {
    this.tick = 0;
    this.manual = new Map();
    this.auto = new Map();
    this.snapshots = [{ auto: false, rooms: this.dataset.frames[0].map((row) => ({
      baseline: { temp: row.indoor_temp_c, running: false },
      controlled: { temp: row.indoor_temp_c, running: false },
      mode: 'fixed', lastSwitch: -Infinity, alert: null,
    })) }];
    this.ledger = [];
    this.events = [];
  }

  seek(tick) {
    this.tick = Math.max(0, Math.min(DEMO_STEPS, Math.trunc(tick)));
    while (this.ledger.length < this.tick) this.advance(this.ledger.length);
  }

  branch() {
    for (const history of [this.manual, this.auto]) {
      for (const tick of history.keys()) if (tick > this.tick) history.delete(tick);
    }
    this.ledger.length = this.tick;
    this.snapshots.length = this.tick + 1;
    this.events = this.events.filter((event) => event.tick < this.tick);
  }

  setAuto(value) {
    if (this.tick >= DEMO_STEPS) return;
    this.branch();
    this.auto.set(this.tick, value);
  }

  apply(roomIndex) {
    if (this.tick >= DEMO_STEPS) return false;
    const room = this.view().rooms[roomIndex];
    if (!room.eligible || room.manual) return false;
    this.branch();
    const decisions = this.manual.get(this.tick) ?? new Map();
    decisions.set(roomIndex, room.recommendation);
    this.manual.set(this.tick, decisions);
    return true;
  }

  undo(roomIndex) {
    const decisions = this.manual.get(this.tick);
    if (!decisions?.has(roomIndex)) return false;
    this.branch();
    decisions.delete(roomIndex);
    if (!decisions.size) this.manual.delete(this.tick);
    return true;
  }

  view(tick = this.tick) {
    const state = this.snapshots[tick];
    const auto = this.auto.get(tick) ?? state.auto;
    if (tick === DEMO_STEPS) return { auto, rooms: state.rooms.map((room, i) => ({
      ...room, row: this.dataset.frames[tick - 1][i], eligible: false,
      command: commandFor(this.dataset.rooms[i], tick - 1, this.dataset.frames[tick - 1][i], room.mode),
    })), events: [] };
    const events = [];
    const rooms = state.rooms.map((previous, i) => {
      const room = this.dataset.rooms[i];
      const row = this.dataset.frames[tick][i];
      const info = evidence(this.dataset, this.predict, room, tick, row, previous.controlled.temp);
      const nextAlert = alertKey(this.dataset, row, room, tick, info);
      const oldAlert = previous.alert;
      const alert = nextAlert ? { key: nextAlert, start: nextAlert === oldAlert?.key ? oldAlert.start : tick } : null;
      const log = (kind, title, detail, start) => events.push({ tick, room: i, kind, title, detail, start });
      if (oldAlert && oldAlert.key !== nextAlert) log('Resolved', ALERT_NAMES[oldAlert.key], 'Trigger cleared.', oldAlert.start);
      if (nextAlert && oldAlert?.key !== nextAlert) {
        const detail = nextAlert === 'vacancy' ? `${info.empty} valid 0-person readings since the booking started.` : info.trigger;
        log('Alert', ALERT_NAMES[nextAlert], detail, tick);
      }
      let { mode, lastSwitch } = previous;
      const sensorsLost = row.occupancy_count == null;
      const occupancyReturned = row.occupancy_count > 0 && mode === 'setback';
      const expired = (mode === 'occupied' || mode === 'precool') && info.recommendation !== mode;
      const setbackInvalid = mode === 'setback' && (!fixedCommand(room, tick).lights || info.empty < RULES.vacancySamples);
      // A vacant override cannot persist into confirmed occupancy or sensor loss.
      if (sensorsLost || occupancyReturned || expired || setbackInvalid) {
        if (mode !== 'fixed') {
          lastSwitch = tick;
          log('Fallback', MODE_LABEL.fixed, sensorsLost ? info.trigger : 'The previous override ended.');
        }
        mode = 'fixed';
      }
      const recommended = commandFor(room, tick, row, info.recommendation);
      const comfortOverride = info.recommendation === 'occupied';
      const hold = !comfortOverride && tick - lastSwitch < RULES.minimumSteps;
      const changesCommand = !equalCommand(commandFor(room, tick, row, mode), recommended);
      const eligible = !sensorsLost && !hold && changesCommand;
      const manual = this.manual.get(tick)?.get(i);
      if (manual || (auto && eligible)) {
        mode = manual || info.recommendation;
        lastSwitch = tick;
        log(manual ? 'Operator' : 'Auto', MODE_LABEL[mode], info.trigger);
      }
      const command = commandFor(room, tick, row, mode);
      return { ...previous, row, ...info, alert, mode, lastSwitch, eligible, hold, manual, command, recommended };
    });
    return { auto, rooms, events };
  }

  advance(tick) {
    const view = this.view(tick);
    const rows = [];
    const rooms = view.rooms.map((active, i) => {
      const room = this.dataset.rooms[i];
      const baseline = evolve(room, active.baseline, active.row, fixedCommand(room, tick));
      const controlled = evolve(room, active.controlled, active.row, active.command);
      rows.push({ tick, id: room.room_id, occupants: active.row.actual_occupancy_count, baseline, controlled, mode: active.mode });
      return { baseline, controlled, mode: active.mode, lastSwitch: active.lastSwitch, alert: active.alert };
    });
    this.ledger.push(rows);
    this.events.push(...view.events);
    this.snapshots.push({ auto: view.auto, rooms });
  }

  visibleEvents(view = this.view()) {
    return [...this.events.filter((event) => event.tick < this.tick), ...view.events];
  }
}

export function summarize(ledger, from, to, band, roomId) {
  const totals = { baselineHvac: 0, baselineLights: 0, controlledHvac: 0, controlledLights: 0, baselineOutside: 0, controlledOutside: 0 };
  const outside = (temp) => temp < band.min || temp > band.max;
  for (let tick = from; tick < Math.min(to, ledger.length); tick++) {
    for (const row of ledger[tick]) {
      if (roomId && row.id !== roomId) continue;
      totals.baselineHvac += row.baseline.hvac;
      totals.baselineLights += row.baseline.lights;
      totals.controlledHvac += row.controlled.hvac;
      totals.controlledLights += row.controlled.lights;
      if (row.occupants > 0) {
        totals.baselineOutside += outside(row.baseline.temp) ? 15 : 0;
        totals.controlledOutside += outside(row.controlled.temp) ? 15 : 0;
      }
    }
  }
  const baseline = totals.baselineHvac + totals.baselineLights;
  const controlled = totals.controlledHvac + totals.controlledLights;
  return { ...totals, baseline, controlled, saved: baseline - controlled, percent: baseline ? 100 * (baseline - controlled) / baseline : 0 };
}

export function impact(ledger, tick, assumptions, items, now, band) {
  const complete = Math.min(5, Math.floor(tick / STEPS_PER_DAY));
  const mean = complete ? summarize(ledger, 0, complete * STEPS_PER_DAY, band).saved / complete : null;
  const annualKwh = mean == null ? null : mean * assumptions.days;
  const avoided = annualKwh == null ? null : annualKwh * assumptions.tariff;
  const upfront = items.filter((item) => !item.annual).reduce((sum, item) => sum + item.qty * item.price, 0);
  const running = items.filter((item) => item.annual).reduce((sum, item) => sum + item.qty * item.price, 0);
  const net = avoided == null ? null : avoided - running;
  return { complete, mean, annualKwh, avoided, upfront, running, net,
    payback: net > 0 ? upfront / net : null, cost: now.saved * assumptions.tariff, emissions: now.saved * assumptions.grid };
}

export function comparisonCsv(ledger, tick) {
  const lines = ['interval_start_gst,interval_end_gst,room_id,mode,simulated_occupants,baseline_hvac_kwh,baseline_lighting_kwh,controlled_hvac_kwh,controlled_lighting_kwh,baseline_end_temp_c,controlled_end_temp_c,saved_kwh'];
  for (const frame of ledger.slice(0, tick)) {
    for (const row of frame) lines.push([isoAt(row.tick), isoAt(row.tick + 1), row.id, row.mode, row.occupants,
      row.baseline.hvac, row.baseline.lights, row.controlled.hvac, row.controlled.lights, row.baseline.temp, row.controlled.temp,
      row.baseline.hvac + row.baseline.lights - row.controlled.hvac - row.controlled.lights].join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
