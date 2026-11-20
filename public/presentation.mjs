import { STEPS_PER_DAY, buildForecast, Replay, impact, summarize } from './model.mjs';

export const SCENARIOS = [
  { tab: 'Campus empty', room: 'R101', start: 67, end: 71, title: 'No one on campus', action: 'Set back cooling', scope: 'Lecture hall view' },
  { tab: 'Arriving soon', room: 'R310', start: 128, end: 132, title: 'Class is arriving soon', action: 'Pre-cool the room', scope: 'Computing lab' },
  { tab: 'In class', room: 'R310', start: 132, end: 139, title: 'Class is in session', action: 'Maintain cooling', scope: 'Computing lab' },
  { tab: 'Lights left on', room: 'R310', start: 138, end: 144, title: 'Students leave the lab', action: 'Switch lights off', scope: 'Computing lab' },
];

export const PLAY_INTERVAL = 500;
export const LOOP_HOLD = 1300;
export const COMFORT = { min: 22, max: 25 };
const assumptions = { tariff: 0.30, days: 220, grid: 0.40 };
const pilotCosts = [
  { qty: 6, price: 275 }, // Room sensors
  { qty: 1, price: 700 }, // Gateway
  { qty: 6, price: 200 }, // Installation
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
  const scenes = SCENARIOS.map((scenario) => {
    const index = dataset.rooms.findIndex((room) => room.room_id === scenario.room);
    const room = dataset.rooms[index];
    const frames = Array.from({ length: scenario.end - scenario.start + 1 }, (_, elapsed) => {
      const tick = scenario.start + elapsed;
      const visibleTick = Math.min(tick, scenario.end - 1);
      return {
        tick,
        visibleTick,
        state: replay.view(visibleTick).rooms[index],
        temperature: replay.snapshots[tick].rooms[index],
        saved: summarize(replay.ledger, scenario.start, tick, COMFORT, scenario.room).saved,
      };
    });
    return { ...scenario, room, frames };
  });
  return { scenes, week, estimate, assumptions };
}
