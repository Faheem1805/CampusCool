import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MOMENTS, DEMO_STEPS, Replay, buildForecast, comparisonCsv, evaluate, impact, intervalKwh,
  makeDataset, parseCsv, summarize } from '../public/model.mjs';

const csv = (name) => readFileSync(new URL(`../public/data/${name}.csv`, import.meta.url), 'utf8');
const dataset = makeDataset(csv('room'), csv('timetable'), csv('sensor_reading'));
const predict = buildForecast(dataset);
const band = { min: 22, max: 25 };
const replay = () => new Replay(dataset, predict);
const roomIndex = (id) => dataset.rooms.findIndex((room) => room.room_id === id);
const totals = (run, room) => summarize(run.ledger, 0, run.tick, band, room);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1e-9, `${actual} vs ${expected}`);

test('15-minute kWh integration and fixed-policy parity', () => {
  assert.equal(intervalKwh(5), 1.25);
  const run = replay();
  run.seek(DEMO_STEPS);
  assert.equal(totals(run).saved, 0);
  for (const frame of run.ledger) for (const row of frame) assert.deepEqual(row.controlled, row.baseline);
  assert.ok(totals(run).baselineOutside > 0);
});

test('forecast training excludes future and invalid observations', () => {
  const target = MOMENTS[1].tick + 4;
  const id = MOMENTS[1].room;
  const before = predict(target, id, target - 4);
  const full = { ...dataset, training: [...dataset.training,
    { tick: -1, room_id: id, occupancy_count: null },
    { tick: 0, room_id: id, occupancy_count: 18 },
    { tick: target, room_id: id, occupancy_count: 26 }] };
  assert.deepEqual(buildForecast(full)(target, id, target - 4), before);
  assert.throws(() => predict(0, id, -1));
  assert.throws(() => predict(4, id, 5));
  const score = evaluate(dataset, predict);
  assert.equal(score.n, DEMO_STEPS * 6 - 3);
  assert.ok(score.learned > 0 && score.learned < 1 && score.timetable > 0 && score.timetable < 1);
});

test('named moments produce real control actions and a single dropout episode', () => {
  const run = replay();
  const [noShow, warm, study, dropout] = MOMENTS;
  const hall = roomIndex(noShow.room);
  run.seek(noShow.tick - 1);
  assert.equal(run.view().rooms[hall].empty, 1);
  assert.notEqual(run.view().rooms[hall].recommendation, 'setback');
  run.seek(noShow.tick);
  assert.equal(run.view().rooms[hall].recommendation, 'setback');
  assert.equal(run.apply(hall), true);
  assert.equal(run.view().rooms[hall].command.lights, false);
  run.seek(noShow.finish);
  close(totals(run, noShow.room).saved, 6.6);
  assert.notEqual(run.view().rooms[hall].baseline.temp, run.view().rooms[hall].controlled.temp);

  const lab = roomIndex(warm.room);
  run.seek(warm.tick);
  assert.equal(run.view().rooms[lab].recommendation, 'precool');
  assert.equal(run.apply(lab), true);
  run.seek(warm.tick + 1);
  close(summarize(run.ledger, warm.tick, run.tick, band, warm.room).saved, -2.05);
  run.seek(warm.tick + 4);
  assert.ok(run.view().rooms[lab].row.occupancy_count > 0);
  assert.ok(run.view().rooms[lab].baseline.temp > band.max);
  assert.ok(run.view().rooms[lab].controlled.temp <= band.max);

  const studio = roomIndex(study.room);
  run.seek(study.tick);
  assert.equal(dataset.booking(study.tick, study.room), undefined);
  assert.equal(run.view().rooms[studio].recommendation, 'occupied');
  assert.equal(run.apply(studio), true);
  assert.equal(run.view().rooms[studio].command.lights, true);

  const seminar = roomIndex(dropout.room);
  run.seek(dropout.tick - 1);
  assert.ok(run.view().rooms[seminar].row.occupancy_count > 0);
  for (let tick = dropout.tick; tick < dropout.finish; tick++) {
    run.seek(tick);
    const state = run.view().rooms[seminar];
    assert.equal(state.row.occupancy_count, null);
    assert.equal(state.recommendation, 'fixed');
    assert.equal(state.empty, 0);
    assert.equal(run.apply(seminar), false);
  }
  run.seek(dropout.finish);
  const log = run.visibleEvents().filter((e) => e.room === seminar && e.tick >= dropout.tick);
  assert.deepEqual(log.map((e) => e.kind), ['Alert', 'Resolved']);
});

test('Auto, replay, undo and reset keep one consistent ledger', () => {
  const run = replay();
  const [vacancy, warm] = MOMENTS;
  run.seek(vacancy.tick);
  assert.equal(run.apply(roomIndex(vacancy.room)), true);
  run.seek(warm.tick);
  run.setAuto(true);
  run.seek(480);
  const snapshot = comparisonCsv(run.ledger, run.tick);
  assert.ok(run.visibleEvents().some(({ kind }) => kind === 'Auto'));
  run.seek(vacancy.tick);
  assert.equal(totals(run).saved, 0);
  assert.ok(!run.visibleEvents().some(({ tick }) => tick > run.tick));
  run.seek(480);
  assert.equal(comparisonCsv(run.ledger, run.tick), snapshot);
  run.seek(vacancy.tick);
  assert.equal(run.undo(roomIndex(vacancy.room)), true);
  run.seek(480);
  assert.equal(run.view().auto, false);
  assert.equal(totals(run).saved, 0);
  assert.ok(!run.visibleEvents().some(({ kind }) => kind === 'Operator' || kind === 'Auto'));
  run.reset();
  run.seek(vacancy.tick);
  assert.equal(run.view().rooms[roomIndex(vacancy.room)].eligible, true);
});

test('room sums, interval CSV and annual impact reproduce unrounded values', () => {
  const run = replay();
  run.setAuto(true);
  run.seek(487);
  const now = totals(run);
  const byRoom = dataset.rooms.reduce((sum, room) => sum + totals(run, room.room_id).saved, 0);
  const rows = parseCsv(comparisonCsv(run.ledger, run.tick));
  assert.equal(rows.length, 487 * 6);
  close(now.saved, byRoom);
  close(now.saved, rows.reduce((sum, row) => sum + Number(row.saved_kwh), 0));
  assert.ok(now.controlledOutside > 0);
  const settings = { days: 220, tariff: 0.3, grid: 0.4 };
  const costs = [{ qty: 6, price: 300 }, { qty: 1, price: 1000000, annual: true }];
  const calc = impact(run.ledger, run.tick, settings, costs, now, band);
  const doubled = impact(run.ledger, run.tick, { ...settings, tariff: 0.6 }, costs, now, band);
  assert.equal(calc.complete, 5);
  close(calc.mean, summarize(run.ledger, 0, 480, band).saved / 5);
  close(calc.annualKwh, doubled.annualKwh);
  close(calc.cost * 2, doubled.cost);
  close(calc.avoided * 2, doubled.avoided);
  assert.equal(calc.payback, null);
  assert.ok(calc.net < 0);
  assert.equal(impact(run.ledger, 95, settings, costs, now, band).annualKwh, null);
});
