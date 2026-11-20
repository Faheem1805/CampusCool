import { STEPS_PER_DAY, evolve, fixedCommand, isoAt, makeDataset } from './model.mjs';
import { LOOP_HOLD, LOOP_INTERVAL, PLAY_INTERVAL, SCENARIOS, makePresentation } from './presentation.mjs';
import { createRoomScene } from './room-scene.mjs';

const element = (id) => document.getElementById(id);
const money = (value, digits = 0) => `AED ${value.toLocaleString('en-AE', {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
})}`;

const roomViews = ['fixed', 'adaptive'].map((id) => ({
  canvas: element(`${id}-canvas`),
  temperature: element(`${id}-temp`),
  status: element(`${id}-status`),
  fullscreen: element(`${id}-fullscreen`),
  draw: createRoomScene(element(`${id}-canvas`)),
}));

let presentation;
let activeTab = 0;
let frameIndex = 0;
let timer;
const loopTab = SCENARIOS.length;

function createNetwork(canvas) {
  const ctx = canvas.getContext('2d');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const columns = [
    [[32, 43], [32, 84], [32, 125]],
    [[109, 29], [109, 65], [109, 103], [109, 139]],
    [[185, 55], [185, 113]],
  ];
  const routes = [[0, 2, 0], [1, 0, 0], [2, 1, 0], [0, 3, 1]];
  let current = 0;
  let engaged = true;
  let animation = 0;

  function line(from, to, stroke) {
    ctx.strokeStyle = stroke;
    ctx.beginPath();
    ctx.moveTo(...from);
    ctx.lineTo(...to);
    ctx.stroke();
  }

  function draw(now) {
    const route = routes[current].map((node, column) => columns[column][node]);
    const color = !engaged ? '#b0beca' : current === 3 ? '#eabb76' : '#72e8cd';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = 1;
    for (let i = 0; i < columns.length - 1; i++) {
      for (const from of columns[i]) for (const to of columns[i + 1]) line(from, to, '#2a424f');
      ctx.lineWidth = 1.6;
      line(route[i], route[i + 1], color);
      ctx.lineWidth = 1;
    }
    for (const column of columns) {
      for (const point of column) {
        const active = route.includes(point);
        ctx.beginPath();
        ctx.arc(...point, active ? 6 : 4, 0, Math.PI * 2);
        ctx.fillStyle = active ? color : '#476575';
        ctx.fill();
      }
    }
    if (engaged && !motion.matches) {
      const beat = (now % 1450) / 1450 * 2;
      const segment = Math.floor(beat);
      const phase = beat - segment;
      const [from, to] = route.slice(segment, segment + 2);
      ctx.beginPath();
      ctx.arc(from[0] + (to[0] - from[0]) * phase, from[1] + (to[1] - from[1]) * phase, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#f7fffc';
      ctx.fill();
    }
  }

  function animate(now) {
    draw(now);
    animation = motion.matches ? 0 : requestAnimationFrame(animate);
  }
  return (scene, active) => {
    if (!ctx) return;
    current = scene;
    engaged = active;
    if (!engaged || motion.matches) {
      cancelAnimationFrame(animation);
      animation = 0;
      draw(0);
    } else if (!animation) {
      animation = requestAnimationFrame(animate);
    }
  };
}

const showNetwork = createNetwork(element('network'));

function renderRoom(view, room, frame, baseline) {
  const { row, command: adaptive } = frame.state;
  const command = baseline ? fixedCommand(room, frame.visibleTick) : adaptive;
  const track = baseline ? 'baseline' : 'controlled';
  const degrees = `${frame.temperature[track].temp.toFixed(1)} °C`;
  const cooling = evolve(room, frame.state[track], row, command).hvac > 0;
  const climate = command.setpoint == null ? 'Cooling off' : command.setpoint === room.setback_setpoint_c
    ? `Setback ${command.setpoint}°` : `Target ${command.setpoint}°`;
  const lights = `Lights ${command.lights ? 'on' : 'off'}`;
  view.temperature.textContent = degrees;
  const climateLabel = document.createElement('span');
  const lightLabel = document.createElement('span');
  climateLabel.textContent = climate;
  climateLabel.classList.toggle('cooling', cooling);
  lightLabel.textContent = lights;
  lightLabel.classList.toggle('lit', command.lights);
  view.status.replaceChildren(climateLabel, lightLabel);
  view.canvas.setAttribute('aria-label', `${degrees} indoors. ${climate}. ${lights}. ${row.occupancy_count > 0 ? 'Room occupied.' : 'Room empty.'}`);
  view.draw({ room: room.room_id, kind: room.room_type, cooling, lights: command.lights,
    occupants: row.occupancy_count, daylight: row.available_daylight_lux, playing: timer !== undefined });
}

function showImpact() {
  const { week, estimate, assumptions } = presentation;
  const max = Math.max(week.baseline, week.controlled, 1);
  for (const [id, kwh] of [['fixed', week.baseline], ['adaptive', week.controlled]]) {
    element(`${id}-energy`).textContent = `${kwh.toFixed(1)} kWh`;
    element(`${id}-bar`).style.width = `${100 * kwh / max}%`;
  }
  element('percent').textContent = `${week.percent.toFixed(1)}%`;
  element('annual').textContent = money(estimate.net);
  element('payback').textContent = estimate.payback == null ? '—' : `${estimate.payback.toFixed(1)} yr`;
  element('assumptions').textContent = `${money(assumptions.tariff, 2)}/kWh · ${assumptions.days} days/yr · ${money(estimate.upfront)} setup · ${money(estimate.running)}/yr upkeep`;
  const values = [
    ['Equipment and commissioning', money(estimate.upfront - estimate.installation)],
    ['Installation labor', money(estimate.installation)],
    ['Total upfront cost', money(estimate.upfront)],
    ['Annual maintenance', money(estimate.running)],
    ['Annual electricity savings', money(estimate.avoided)],
    ['Annual net savings', money(estimate.net)],
    ['Simple payback', estimate.payback == null ? 'No payback' : `${estimate.payback.toFixed(1)} years`],
  ];
  element('financial-values').replaceChildren(...values.map(([label, value]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const amount = document.createElement('dd');
    term.textContent = label;
    amount.textContent = value;
    row.append(term, amount);
    return row;
  }));
  element('financial-basis').textContent = `Modeled electricity savings at ${money(assumptions.tariff, 2)}/kWh across ${assumptions.days} operating days per year.`;
}

const isLoop = () => activeTab === loopTab;
const lastFrame = () => (isLoop() ? presentation.loop : presentation.scenes[activeTab].frames).length - 1;

function render() {
  const loop = isLoop();
  const entry = loop ? presentation.loop[frameIndex] : null;
  const sceneIndex = entry?.sceneIndex ?? activeTab;
  const scene = presentation.scenes[sceneIndex];
  const frame = entry?.frame ?? scene.frames[frameIndex];
  const room = entry?.room ?? scene.room;
  const { state, saved, tick } = frame;
  const departing = sceneIndex === 3;
  const switchedOff = departing && !state.command.lights;
  let action = scene?.action ?? ({
    precool: 'Pre-cool the room',
    setback: 'Set back cooling',
  }[state.mode] ?? (state.command.setpoint == null ? 'Cooling off' : 'Maintain cooling'));
  if (sceneIndex === 1 && state.mode !== 'precool') action = 'Ready for class';
  if (departing && !switchedOff) action = state.row.occupancy_count > 0 ? 'Maintain cooling' : 'Check for vacancy';
  const event = [
    'Cooling reduced across the empty campus',
    state.mode === 'precool' ? 'Pre-cooling started before class' : 'Room ready for class',
    'Thermostat maintains the classroom target',
    switchedOff ? 'CampusCool switched off the lights automatically'
      : state.row.occupancy_count > 0 ? 'Class is finishing' : 'Room empty · Lights still on',
  ][sceneIndex] ?? 'Automatic cooling and lighting';

  element('title').textContent = scene?.title ?? 'Campus operations';
  element('scene-room').textContent = scene?.scope ?? room.display_name;
  element('action').textContent = action;
  const clock = loop && tick === 2 * STEPS_PER_DAY
    ? 'Day 2 · 24:00'
    : `Day ${Math.floor(tick / STEPS_PER_DAY) + 1} · ${isoAt(tick).slice(11, 16)}`;
  element('clock').textContent = clock;
  element('progress').hidden = loop;
  const slider = element('loop-slider');
  slider.hidden = !loop;
  if (loop) {
    slider.value = frameIndex;
    slider.setAttribute('aria-valuetext', clock);
  } else {
    element('progress').max = lastFrame();
    element('progress').value = frameIndex;
  }
  element('log-label').textContent = loop ? 'Two-day log' : 'Scene log';
  element('event').textContent = event;
  const extra = saved < -0.005;
  element('scene-savings').textContent = `${Math.abs(saved).toFixed(2)} kWh ${extra ? 'extra' : 'saved'} · ${money(Math.abs(saved) * presentation.assumptions.tariff, 2)}`;
  element('scene-savings').classList.toggle('extra', extra);
  element('play-icon').textContent = timer !== undefined ? 'Ⅱ' : '▶';
  element('play-label').textContent = timer !== undefined ? 'Pause' : !loop && frameIndex === lastFrame() ? 'Replay' : 'Play';
  for (const button of element('moments').children) {
    button.setAttribute('aria-pressed', Number(button.dataset.tab) === activeTab);
  }
  roomViews.forEach((view, index) => renderRoom(view, room, frame, index === 0));
  const networkScene = sceneIndex >= 0 ? sceneIndex : state.mode === 'precool' ? 1 : state.row.occupancy_count > 0 ? 2 : 0;
  showNetwork(networkScene, !departing || switchedOff);
}

function pause() {
  clearTimeout(timer);
  timer = undefined;
}

function scheduleStep() {
  const loop = isLoop();
  const finished = frameIndex === lastFrame();
  if (finished && !loop) {
    pause();
    return;
  }
  const delay = finished ? LOOP_HOLD : loop && presentation.loop[frameIndex].sceneIndex < 0 ? LOOP_INTERVAL : PLAY_INTERVAL;
  timer = setTimeout(() => {
    frameIndex = finished ? 0 : frameIndex + 1;
    scheduleStep();
    render();
  }, delay);
}

function selectTab(index) {
  pause();
  activeTab = index;
  frameIndex = 0;
  if (index === loopTab) scheduleStep();
  render();
}

function bindFullscreen(view) {
  const button = view.fullscreen;
  const panel = button.closest('.comparison');
  const dialog = element('room-fullscreen');
  const label = button.getAttribute('aria-label');
  const update = () => {
    const expanded = document.fullscreenElement === panel || dialog.contains(panel);
    button.setAttribute('aria-label', expanded ? 'Exit fullscreen' : label);
    button.title = expanded ? 'Exit fullscreen' : 'Fullscreen';
    button.setAttribute('aria-pressed', expanded);
  };
  document.addEventListener('fullscreenchange', update);
  update();
  button.onclick = async () => {
    if (document.fullscreenElement === panel) {
      await document.exitFullscreen();
    } else if (dialog.contains(panel)) {
      dialog.close();
    } else {
      if (document.fullscreenEnabled) {
        try {
          await panel.requestFullscreen();
          return;
        } catch {
          // Embedded browsers can deny native fullscreen.
        }
      }
      const position = document.createComment('room position');
      panel.before(position);
      dialog.append(panel);
      dialog.addEventListener('close', () => {
        position.replaceWith(panel);
        update();
        button.focus();
      }, { once: true });
      dialog.showModal();
      update();
    }
  };
}

async function init() {
  const files = await Promise.all(['room', 'timetable', 'sensor_reading'].map(async (name) => {
    const response = await fetch(`./data/${name}.csv`);
    if (!response.ok) throw new Error(`${name}.csv returned HTTP ${response.status}`);
    return response.text();
  }));
  presentation = makePresentation(makeDataset(...files));
  const tabs = [...SCENARIOS.map((scene) => scene.tab), 'Fast loop'];
  element('moments').replaceChildren(...tabs.map((label, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.tab = index;
    button.onclick = () => selectTab(index);
    return button;
  }));
  element('play').onclick = () => {
    if (timer !== undefined) {
      pause();
    } else {
      if (!isLoop() && frameIndex === lastFrame()) frameIndex = 0;
      scheduleStep();
    }
    render();
  };
  const slider = element('loop-slider');
  slider.max = presentation.loop.length - 1;
  slider.oninput = () => {
    if (!isLoop()) return;
    pause();
    frameIndex = slider.valueAsNumber;
    render();
  };
  roomViews.forEach(bindFullscreen);
  element('financial-open').onclick = () => element('financial').showModal();
  element('workflow').hidden = false;
  element('load-state').hidden = true;
  element('dashboard').setAttribute('aria-busy', 'false');
  showImpact();
  selectTab(0);
}

init().catch((error) => {
  element('load-state').textContent = 'CampusCool could not load the simulation.';
  element('dashboard').setAttribute('aria-busy', 'false');
  console.error(error);
});
