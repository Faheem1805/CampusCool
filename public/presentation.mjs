import { STEPS_PER_DAY, buildForecast, Replay, impact, summarize } from './model.mjs';

export const SCENARIOS = [
  { tab: 'Campus empty', room: 'R101', start: 67, end: 71, title: 'No one on campus', action: 'Set back cooling', scope: 'Lecture hall view' },
  { tab: 'Arriving soon', room: 'R310', start: 128, end: 132, title: 'Class is arriving soon', action: 'Pre-cool the room', scope: 'Computing lab' },
  { tab: 'In class', room: 'R310', start: 132, end: 139, title: 'Class is in session', action: 'Maintain cooling', scope: 'Computing lab' },
  { tab: 'Lights left on', room: 'R310', start: 138, end: 144, title: 'Students leave the lab', action: 'Switch lights off', scope: 'Computing lab' },
];

export const PLAY_INTERVAL = 500;
export const LOOP_INTERVAL = 65;
export const LOOP_HOLD = 1300;
export const COMFORT = { min: 22, max: 25 };
const assumptions = { tariff: 0.30, days: 220, grid: 0.40 };
const pilotCosts = [
  { qty: 6, price: 275 }, // Room sensors
  { qty: 1, price: 700 }, // Gateway
  { qty: 6, price: 200, type: 'installation' },
  { qty: 1, price: 1200 }, // Commissioning
  { qty: 1, price: 850, annual: true },
];

export function makePresentation(dataset) {
  const replay = new Replay(dataset, buildForecast(dataset));
  replay.setAuto(true);
  const weekdays = 5 * STEPS_PER_DAY;
  replay.seek(weekdays);
  const week = summarize(replay.ledger, 0, weekdays, COMFORT);
  const estimate = impact(replay.ledger, weekdays, assumptions, pilotCosts, week, COMFORT);
  const installation = pilotCosts.find(({ type }) => type === 'installation');
  estimate.installation = installation.qty * installation.price;
  const roomIndexes = new Map(dataset.rooms.map((room, index) => [room.room_id, index]));

  function frameAt(tick, visibleTick, index, saved) {
    return {
      tick,
      visibleTick,
      state: replay.view(visibleTick).rooms[index],
      temperature: replay.snapshots[tick].rooms[index],
      saved,
    };
  }

  const scenes = SCENARIOS.map((scenario) => {
    const index = roomIndexes.get(scenario.room);
    const room = dataset.rooms[index];
    const frames = Array.from({ length: scenario.end - scenario.start + 1 }, (_, elapsed) => {
      const tick = scenario.start + elapsed;
      const saved = summarize(replay.ledger, scenario.start, tick, COMFORT, scenario.room).saved;
      return frameAt(tick, Math.min(tick, scenario.end - 1), index, saved);
    });
    return { ...scenario, room, frames };
  });
  const end = 2 * STEPS_PER_DAY;
  let cumulative = 0;
  const loop = Array.from({ length: end + 1 }, (_, tick) => {
    if (tick > 0) cumulative += summarize(replay.ledger, tick - 1, tick, COMFORT).saved;
    const sceneIndex = scenes.findLastIndex(({ start, end }) => tick >= start && tick < end);
    const scene = scenes[sceneIndex];
    const index = roomIndexes.get(scene?.room.room_id ?? (tick < STEPS_PER_DAY ? 'R101' : 'R310'));
    return { frame: frameAt(tick, Math.min(tick, end - 1), index, cumulative), room: dataset.rooms[index], sceneIndex };
  });
  return { scenes, loop, week, estimate, assumptions };
}
