const WIDTH = 640;
const HEIGHT = 320;
const ROOM_WIDTH = 10.8;
const ROOM_DEPTH = 7.6;
const WALL = 3.05;

const point = (x, y, z = 0) => [182 + x * 39 - y * 19.5, 114 + x * 6.5 + y * 15.3 - z * 34];
const mix = (a, b, t) => a + (b - a) * t;
function color(from, to, amount) {
  return `rgb(${from.map((value, i) => Math.round(mix(value, to[i], amount))).join(',')})`;
}

function path(ctx, vertices) {
  ctx.beginPath();
  for (const [i, [x, y]] of vertices.entries()) {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function plane(ctx, vertices, fill, stroke) {
  path(ctx, vertices);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
}

function line(ctx, points, stroke, width = 1) {
  ctx.beginPath();
  for (const [i, [x, y]] of points.entries()) {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
}

function block(ctx, x, y, z, w, d, h, colors) {
  const top = [point(x, y, z + h), point(x + w, y, z + h), point(x + w, y + d, z + h), point(x, y + d, z + h)];
  plane(ctx, [top[3], top[2], point(x + w, y + d, z), point(x, y + d, z)], colors[1]);
  plane(ctx, [top[1], top[2], point(x + w, y + d, z), point(x + w, y, z)], colors[2]);
  plane(ctx, top, colors[0]);
}

function backPanel(ctx, x, z, w, h, fill, outline) {
  plane(ctx, [point(x, 0.025, z + h), point(x + w, 0.025, z + h), point(x + w, 0.025, z), point(x, 0.025, z)], fill, outline);
}

function roomShell(ctx, light, daylight) {
  const floor = [point(0, 0), point(ROOM_WIDTH, 0), point(ROOM_WIDTH, ROOM_DEPTH), point(0, ROOM_DEPTH)];
  const floorGlow = ctx.createLinearGradient(170, 80, 480, 318);
  floorGlow.addColorStop(0, color([48, 64, 82], [108, 114, 119], light));
  floorGlow.addColorStop(1, color([24, 37, 54], [70, 88, 104], light));
  plane(ctx, floor.map(([x, y]) => [x + 9, y + 12]), '#03091288');
  block(ctx, 0, 0, -0.24, ROOM_WIDTH, ROOM_DEPTH, 0.24, [floorGlow, '#27394c', '#3c526a']);
  ctx.save();
  path(ctx, floor);
  ctx.clip();
  for (let x = 0; x <= ROOM_WIDTH; x += 0.7) line(ctx, [point(x, 0), point(x, ROOM_DEPTH)], '#c0d4ec1d');
  for (let y = 0; y <= ROOM_DEPTH; y += 0.78) line(ctx, [point(0, y), point(ROOM_WIDTH, y)], '#c0d4ec1a');
  const dayPool = ctx.createRadialGradient(354, 146, 0, 354, 146, 155);
  dayPool.addColorStop(0, `rgba(132,204,244,${daylight * 0.26})`);
  dayPool.addColorStop(1, '#84ccf400');
  ctx.fillStyle = dayPool;
  ctx.fillRect(175, 77, 355, 245);
  if (light > 0.01) {
    for (const x of [1.8, 4.3, 6.8, 9.3]) {
      const [px, py] = point(x, 4.3);
      const pool = ctx.createRadialGradient(px, py, 0, px, py, 76);
      pool.addColorStop(0, `rgba(255,222,168,${0.34 * light})`);
      pool.addColorStop(1, '#ffdea800');
      ctx.fillStyle = pool;
      ctx.fillRect(px - 76, py - 76, 152, 152);
    }
  }
  ctx.restore();

  const rear = ctx.createLinearGradient(180, 15, 525, 165);
  rear.addColorStop(0, color([49, 66, 87], [115, 126, 138], light));
  rear.addColorStop(1, color([33, 52, 72], [77, 95, 112], light));
  plane(ctx, [point(0, 0, WALL), point(ROOM_WIDTH, 0, WALL), point(ROOM_WIDTH, 0), point(0, 0)], rear, '#889fb666');
  plane(ctx, [point(0, 0, WALL), point(0, ROOM_DEPTH, WALL), point(0, ROOM_DEPTH), point(0, 0)], color([30, 46, 67], [66, 83, 101], light), '#889fb655');
  const trim = '#8197ae';
  line(ctx, [point(0, ROOM_DEPTH, WALL), point(0, 0, WALL), point(ROOM_WIDTH, 0, WALL)], trim, 2.8);
  line(ctx, [point(0, ROOM_DEPTH), point(ROOM_WIDTH, ROOM_DEPTH), point(ROOM_WIDTH, 0)], '#7e9bb97a', 1.8);
  line(ctx, [point(0, 0, 0.09), point(ROOM_WIDTH, 0, 0.09)], '#24364a', 3);

  backPanel(ctx, 0.73, 0.04, 1.42, 2.23, '#1c2c42', '#7792ac');
  backPanel(ctx, 0.91, 1.18, 0.51, 0.82, '#425d78', '#718faa');
  line(ctx, [point(1.72, 0.06, 0.94), point(1.97, 0.06, 0.94)], '#d5e3f0', 2.4);
  for (const x of [3.0, 5.04, 7.08]) {
    backPanel(ctx, x, 0.99, 1.83, 1.5, '#263a53', '#8aabc7');
    backPanel(ctx, x + 0.11, 1.1, 1.61, 1.26, color([26, 52, 81], [119, 179, 213], daylight), '#b1cfe0a8');
    plane(ctx, [point(x + 0.14, 0.07, 1.13), point(x + 1.68, 0.07, 1.13), point(x + 1.68, 0.07, 1.47), point(x + 0.14, 0.07, 1.32)], '#8db2b544');
    line(ctx, [point(x + 0.86, 0.075, 1.1), point(x + 0.86, 0.075, 2.37)], '#a1b6c9', 1.3);
  }
  plane(ctx, [point(0.025, 2.1, 2.45), point(0.025, 5.42, 2.45), point(0.025, 5.42, 1.03), point(0.025, 2.1, 1.03)], '#21364a', '#7292ab');
  for (let z = 1.44; z < 2.2; z += 0.25) line(ctx, [point(0.045, 2.62, z), point(0.045, 4.63, z)], '#80a8bf55');
}

function fixtures(ctx, light, cooling, phase) {
  const body = ['#567087', '#2b4056', '#435c74'];
  for (const x of [2.42, 5.38, 8.34]) {
    block(ctx, x, 0.13, 2.64, 1.47, 0.29, 0.26, body);
    line(ctx, [point(x + 0.14, 0.432, 2.7), point(x + 1.32, 0.432, 2.7)], '#141f30', 2.7);
    const [ledX, ledY] = point(x + 1.31, 0.44, 2.82);
    ctx.fillStyle = cooling ? '#61d7ff' : '#829bb3';
    ctx.fillRect(ledX, ledY, 3.4, 2.1);
    if (!cooling) continue;
    for (let ribbon = 0; ribbon < 3; ribbon++) {
      const trail = Array.from({ length: 24 }, (_, i) => {
        const travel = i / 23;
        return point(x + 0.29 + 0.42 * ribbon + Math.sin(4 * travel + phase) * travel * 0.25,
          0.49 + travel * (2.3 + ribbon * 0.23), 2.63 - 1.21 * travel + Math.sin(travel * 5 + phase) * travel * 0.08);
      });
      line(ctx, trail, '#62d9ff8f', 1.4);
      const [px, py] = trail[Math.floor(((phase / 5.7 + ribbon * 0.31) % 1) * trail.length)];
      ctx.fillStyle = '#bdeeff';
      ctx.fillRect(px, py, 2, 2);
    }
  }
  ctx.save();
  ctx.shadowColor = light > 0.1 ? '#fff0a9' : 'transparent';
  ctx.shadowBlur = 12 * light;
  for (const y of [2.25, 5.0]) {
    for (const x of [2.0, 5.55, 8.75]) {
      line(ctx, [point(x - 0.88, y, 2.87), point(x + 0.88, y, 2.87)], color([91, 113, 136], [255, 242, 194], light), 3.3);
      // Short suspension stems indicate the position of each strip fixture in the cutaway.
      for (const end of [x - 0.7, x + 0.7]) {
        const [px, stem] = point(end, y, 2.87);
        line(ctx, [[px, stem - 7], [px, stem]], '#93a9bf8c');
      }
    }
  }
  ctx.restore();
}

function furniture(kind) {
  const items = [];
  if (kind === 'Study room' || kind === 'Office') {
    for (const x of [2.05, 5.8, 8.4]) {
      for (const y of [2.0, 4.7]) {
        items.push({ x, y, w: 1.66, shared: true });
      }
    }
  } else {
    const columns = kind === 'Lecture hall' ? [1.55, 3.2, 4.85, 7.0, 8.65] : [1.85, 4.3, 6.78, 9.03];
    for (const y of [1.75, 3.12, 4.48, 5.86]) {
      for (const x of columns) items.push({ x, y, w: kind === 'Lecture hall' ? 1.24 : 1.47, computer: kind === 'Lab' });
    }
  }
  return items.sort((a, b) => (a.y - b.y) + 0.32 * (a.x - b.x));
}

function desk(ctx, { x, y, w, computer }, light) {
  const wood = [color([81, 104, 127], [157, 166, 173], light), '#4a6078', '#374e66'];
  const frame = ['#5b7289', '#23394f', '#3c566e'];
  block(ctx, x + 0.07, y + 0.06, 0, 0.12, 0.12, 0.73, frame);
  block(ctx, x + w - 0.19, y + 0.54, 0, 0.12, 0.12, 0.73, frame);
  block(ctx, x, y, 0.69, w, 0.67, 0.09, wood);
  if (computer) {
    block(ctx, x + 0.43, y + 0.22, 0.76, 0.55, 0.26, 0.07, frame);
    block(ctx, x + 0.36, y + 0.16, 0.84, 0.69, 0.10, 0.36, ['#41586d', '#75afc9', '#294156']);
  }
}

function chair(ctx, x, y) {
  block(ctx, x + 0.1, y + 0.04, 0, 0.33, 0.28, 0.39, ['#516982', '#294157', '#3b566e']);
  block(ctx, x, y, 0.39, 0.53, 0.39, 0.1, ['#4b7b88', '#315361', '#3d6474']);
  block(ctx, x, y + 0.32, 0.47, 0.53, 0.08, 0.34, ['#528b96', '#335865', '#426c7a']);
}

const peopleColors = ['#52a9aa', '#c38f5c', '#809ce4', '#b47ba4', '#a5b67b', '#6f9cb8'];

function person(ctx, px, py, i, seated) {
  const [x, y] = point(px, py, seated ? 0.68 : 0.82);
  ctx.fillStyle = '#101f30';
  ctx.fillRect(x - 3, y + 10, 6, seated ? 7 : 15);
  ctx.fillStyle = peopleColors[i % peopleColors.length];
  ctx.beginPath();
  ctx.roundRect(x - 5.5, y - 2, 11, 14, 3.6);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y - 7, 4.4, 0, Math.PI * 2);
  ctx.fillStyle = ['#e6b58c', '#ac795c', '#db9e76'][i % 3];
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y - 8, 4.4, Math.PI, 2 * Math.PI);
  ctx.fillStyle = '#252c37';
  ctx.fill();
}

export function createRoomScene(canvas) {
  const ctx = canvas.getContext('2d');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame, layout = [], raf = 0, last = 0, transition = 0, startLight = 0, startPeople = 0;
  let shownLight = 0, shownPeople = 0;

  function draw(now) {
    raf = 0;
    if (!frame || !ctx) return;
    const bounds = canvas.getBoundingClientRect();
    const ratio = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(bounds.width * ratio), h = Math.round(bounds.height * ratio);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const progress = reducedMotion.matches ? 1 : Math.min(1, (now - transition) / 480);
    shownLight = mix(startLight, Number(frame.lights), progress);
    shownPeople = mix(startPeople, frame.people, progress);
    const scale = Math.min(w / WIDTH, h / HEIGHT);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(scale, 0, 0, scale, (w - WIDTH * scale) / 2, (h - HEIGHT * scale) / 2);
    const daylight = Math.min(1, frame.daylight / 400);
    roomShell(ctx, shownLight, daylight);
    let seatIndex = 0;
    for (const item of layout) {
      desk(ctx, item, shownLight);
      const chairs = item.shared ? [item.x + 0.17, item.x + 0.95] : [item.x + 0.31];
      for (const x of chairs) {
        chair(ctx, x, item.y + 0.78);
        const progress = Math.max(0, Math.min(1, shownPeople - seatIndex));
        if (progress > 0) {
          ctx.globalAlpha = Math.min(1, progress * 2);
          person(ctx, mix(1.8, x + 0.26, progress), mix(0.6, item.y + 0.98, progress), seatIndex, progress > 0.94);
          ctx.globalAlpha = 1;
        }
        seatIndex++;
      }
    }
    fixtures(ctx, shownLight, frame.cooling, frame.playing && !reducedMotion.matches ? now / 450 : 0);
    if (!reducedMotion.matches && (progress < 1 || (frame.playing && frame.cooling))) {
      raf = requestAnimationFrame((time) => {
        if (time - last >= 33) { last = time; draw(time); }
        else raf = requestAnimationFrame(draw);
      });
    }
  }

  new ResizeObserver(() => {
    cancelAnimationFrame(raf);
    draw(performance.now());
  }).observe(canvas);
  return (next) => {
    const seats = next.kind === 'Lecture hall' ? 20 : next.kind === 'Study room' || next.kind === 'Office' ? 12 : 16;
    const visualCount = Math.min(seats, next.occupants ?? 0);
    if (!frame || frame.kind !== next.kind || frame.room !== next.room) {
      layout = furniture(next.kind);
      startLight = shownLight = Number(next.lights);
      startPeople = shownPeople = visualCount;
    } else if (frame.lights !== next.lights || frame.people !== visualCount) {
      startLight = shownLight;
      startPeople = shownPeople;
      transition = performance.now();
    }
    frame = { ...next, people: visualCount };
    cancelAnimationFrame(raf);
    draw(performance.now());
  };
}
