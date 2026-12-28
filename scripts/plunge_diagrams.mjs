/**
 * Generates the animated diagrams of docs/plunge/ from the equations that drive the
 * plunge page. Usage: node scripts/plunge_diagrams.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({
  server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
});
const { Trajectory, cameraClock, cameraFrame, radialSpeed, L, TAU_END } =
    await server.ssrLoadModule('/src/plunge/trajectory.ts');
await server.close();

const OUT = 'docs/plunge';
mkdirSync(OUT, { recursive: true });

const W = 840;
const INK = '#e6edf3';
const MUTED = '#9da7b3';
const LINE = '#30363d';
const BLUE = '#3987e5';
const ORANGE = '#d95926';
const GREEN = '#199e70';

const trajectory = new Trajectory();
const n = (x) => +x.toFixed(1);
const range = (count, f) => Array.from({ length: count }, (_, i) => f(i));
const text = (x, y, s, { size = 16, fill = MUTED, anchor = 'start', extra = '' } = {}) =>
    `<text x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" ${extra}>${s}</text>`;
const path = (points, attributes) =>
    `<path d="M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}" fill="none" ${attributes}/>`;
const animate = (name, values, seconds, extra = '') =>
    `<animate attributeName="${name}" values="${values.join(';')}" dur="${seconds}s" repeatCount="indefinite" ${extra}/>`;

/** Shows one of several texts at a time. The one at `still` shows without animation. */
function flipbook(items, seconds, still, render) {
  return items.map((item, i) => {
    const on = items.map((_, j) => (i === j ? 1 : 0));
    return `<g opacity="${i === still ? 1 : 0}">${render(item)}${
        animate('opacity', on, seconds, 'calcMode="discrete"')}</g>`;
  }).join('');
}

function save(name, height, title, description, body) {
  writeFileSync(`${OUT}/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" role="img" aria-labelledby="t d" font-family="-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif">
<title id="t">${title}</title>
<desc id="d">${description}</desc>
<rect width="${W}" height="${height}" rx="10" fill="#0d1117"/>
${text(28, 40, title, { size: 21, fill: INK, extra: 'font-weight="600"' })}
${body}
</svg>
`);
}

// ---------------------------------------------------------------------------------------
// Light rays. The angle is swept away from the camera, so rays are traced backwards.

/** Integrates u'' = -u + 3/2 u² from u0, u'0. Returns [r, angle] points and the outcome. */
function traceRay(u, w, maxAngle = 6 * Math.PI, farthest = 60) {
  const h = 0.004;
  const f = (x) => x * (1.5 * x - 1);
  const points = [[1 / u, 0]];
  for (let a = h; a < maxAngle; a += h) {
    const l1 = f(u), k2 = w + h / 2 * l1, l2 = f(u + h / 2 * w);
    const k3 = w + h / 2 * l2, l3 = f(u + h / 2 * k2), k4 = w + h * l3, l4 = f(u + h * k3);
    u += h / 6 * (w + 2 * k2 + 2 * k3 + k4);
    w += h / 6 * (l1 + 2 * l2 + 2 * l3 + l4);
    if (u > 1) return { points, captured: true };
    if (u < 1 / farthest) return { points, captured: false };
    points.push([1 / u, a]);
  }
  return { points, captured: false };
}

/** Starting slope of an inward ray with impact parameter b at radius r. */
const inward = (r, b) => Math.sqrt(1 / (b * b) - (1 - 1 / r) / (r * r));

// ---------------------------------------------------------------------------------------
{
  const H = 470, cx = 250, cy = 262, s = 27, seconds = 16;
  const first = 3098, last = 4040, steps = 240;
  const states = range(steps, (i) => trajectory.at(cameraClock(first + (last - first) * i / (steps - 1))));
  const at = ({ r, phi }) => [cx + s * r * Math.cos(phi), cy - s * r * Math.sin(phi)];
  // Points evenly fine along the curve for drawing; time only enters the animation.
  const start = states[0].tau, end = trajectory.at(1e9).tau;
  const curve = [];
  for (let tau = start; tau < end - 1e-3;) {
    const c = trajectory.at(tau);
    curve.push({ ...c, p: at(c) });
    tau += 42.64 * Math.min(0.08, 0.06 * c.r) / Math.hypot(radialSpeed(1 / c.r), L / c.r);
  }
  const lengths = [0];
  for (let i = 1; i < curve.length; ++i) {
    lengths.push(lengths[i - 1] + Math.hypot(curve[i].p[0] - curve[i - 1].p[0], curve[i].p[1] - curve[i - 1].p[1]));
  }
  const total = lengths.at(-1);
  const lengthAt = (tau) => lengths[Math.max(0, curve.findLastIndex((c) => c.tau <= tau))];
  const dots = states.map(at);
  const turns = (curve.at(-1).phi - curve[0].phi) / (2 * Math.PI);
  const labels = range(32, (i) => states[Math.round(i * (steps - 1) / 31)]);
  const x = 520;
  const clock = (t) => t === null ? '∞' : `${Math.floor(t / 3600)}:${String(Math.floor(t / 60 % 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  save('fall', H, 'The fall: one geodesic, no engine',
    `The camera falls in from the right, whirls around the hole near two horizon radii, and crosses the horizon. It turns ${turns.toFixed(1)} times around the hole from the edge of this picture.`,
    `<clipPath id="c"><rect x="20" y="60" width="470" height="${H - 80}"/></clipPath><g clip-path="url(#c)">
<path d="M${cx - 12.5 * s} ${cy}H${cx - 3 * s}M${cx + 3 * s} ${cy}H${cx + 12.5 * s}" stroke="${ORANGE}" stroke-width="4"/>
<circle cx="${cx}" cy="${cy}" r="${2 * s}" fill="none" stroke="${MUTED}" stroke-dasharray="3 5"/>
<circle cx="${cx}" cy="${cy}" r="${s}" fill="#000" stroke="${INK}" stroke-width="1.5"/>
${path(curve.map((c) => c.p), `stroke="${BLUE}" stroke-opacity="0.3" stroke-width="2"`)}
${path(curve.map((c) => c.p), `stroke="${BLUE}" stroke-width="2.5" stroke-dasharray="${n(total)}"`).replace('/>', `>${animate('stroke-dashoffset', states.map((c) => n(total - lengthAt(c.tau))), seconds)}</path>`)}
<circle cx="${n(dots[120][0])}" cy="${n(dots[120][1])}" r="6" fill="${INK}" stroke="#0d1117" stroke-width="2">${animate('cx', dots.map((d) => n(d[0])), seconds)}${animate('cy', dots.map((d) => n(d[1])), seconds)}</circle>
${text(cx - 7.8 * s, cy - 12, 'gas disk, edge-on')}</g>
${flipbook(labels, seconds, 16, (c) => text(x, 112, c.r > 1 ? 'Falling' : 'Inside the horizon', { size: 18, fill: INK }) +
    text(x + 290, 150, `${c.r.toFixed(2)} Rₛ`, { fill: INK, anchor: 'end' }) +
    text(x + 290, 178, clock(c.tau), { fill: INK, anchor: 'end' }) +
    text(x + 290, 206, clock(c.external), { fill: INK, anchor: 'end' }))}
${text(x, 150, 'Distance')}${text(x, 178, 'Camera’s clock')}${text(x, 206, 'Far-away clock')}
<circle cx="${x + 8}" cy="262" r="7" fill="#000" stroke="${INK}" stroke-width="1.5"/>${text(x + 26, 267, 'Event horizon, r = 1 Rₛ')}
<circle cx="${x + 8}" cy="292" r="7" fill="none" stroke="${MUTED}" stroke-dasharray="3 3"/>${text(x + 26, 297, 'Unstable circular orbit, r = 2 Rₛ')}
<path d="M${x} 322h16" stroke="${BLUE}" stroke-width="3"/>${text(x + 26, 327, 'Camera’s path')}
${text(x, 372, `With l just under 2, the camera lingers at`)}${text(x, 394, `the unstable orbit: ${turns.toFixed(1)} turns on this map,`)}${text(x, 416, 'then it tips over the edge.')}`);
}

// ---------------------------------------------------------------------------------------
{
  const H = 450, cx = 300, cy = 246, s = 24, camera = 19, seconds = 4;
  const critical = Math.sqrt(27) / 2;
  const rays = [-8, -6, -4.6, -3.6, -2.9, -2.62, -2.2, -1.1, 0.01, 1.1, 2.2, 2.62, 2.9, 3.6, 4.6, 6, 8].map((b) => {
    const { points, captured } = traceRay(1 / camera, inward(camera, Math.abs(b)));
    const xy = points.map(([r, a]) => [cx + s * r * Math.cos(a), cy - Math.sign(b) * s * r * Math.sin(a)]);
    return { xy: xy.filter((_, i) => i % 12 === 0 || i === xy.length - 1), captured };
  });
  const draw = ({ xy, captured }) => {
    const color = captured ? ORANGE : BLUE;
    // Dashes run from the source towards the camera: that is the way light travels.
    const back = [...xy].reverse();
    return path(back, `stroke="${color}" stroke-opacity="0.35" stroke-width="1.5"`) + (captured ? '' :
        path(back, `stroke="${color}" stroke-width="2.5" stroke-dasharray="14 66" stroke-linecap="round"`)
          .replace('/>', `>${animate('stroke-dashoffset', [80, 0], seconds / 3)}</path>`));
  };
  save('light', H, 'Why the shadow is bigger than the hole',
    'Rays traced backwards from the camera. Those that pass closer than 2.6 horizon radii end at the horizon and look black. The others bend around the hole and reach the stars.',
    `<clipPath id="c"><rect x="20" y="60" width="800" height="${H - 120}"/></clipPath><g clip-path="url(#c)">
${rays.map(draw).join('\n')}
<circle cx="${cx}" cy="${cy}" r="${1.5 * s}" fill="none" stroke="${MUTED}" stroke-dasharray="3 5"/>
<circle cx="${cx}" cy="${cy}" r="${s}" fill="#000" stroke="${INK}" stroke-width="1.5"/></g>
<circle cx="${cx + camera * s}" cy="${cy}" r="6" fill="${INK}"/>${text(cx + camera * s + 12, cy + 32, 'camera', { fill: INK, anchor: 'middle' })}
<path d="M28 ${H - 32}h22" stroke="${BLUE}" stroke-width="3"/>${text(58, H - 27, 'Reaches the camera from the sky')}
<path d="M318 ${H - 32}h22" stroke="${ORANGE}" stroke-width="3"/>${text(348, H - 27, `Ends at the horizon: black (b &lt; ${critical.toFixed(2)} Rₛ)`)}
<circle cx="700" cy="${H - 32}" r="7" fill="none" stroke="${MUTED}" stroke-dasharray="3 3"/>${text(714, H - 27, 'r = 1.5 Rₛ')}`);
}

// ---------------------------------------------------------------------------------------
{
  const H = 470, cx = 400, cy = 262, s = 27, seconds = 9;
  const camera = 11, elevation = 20 * Math.PI / 180, target = 5;
  const spot = (r, a) => [cx + s * r * Math.cos(a), cy - s * r * Math.sin(a)];
  // Rays over the top meet the disk plane after sweeping π - elevation, then every π.
  // Rays underneath meet it after sweeping elevation, then every π.
  const hit = (b, over, count) => {
    const sweep = over ? Math.PI - elevation + count * Math.PI : elevation + (count + 1) * Math.PI;
    const { points } = traceRay(1 / camera, inward(camera, b), sweep + 0.002, 400);
    return { r: points.at(-1)[1] > sweep - 0.01 ? points.at(-1)[0] : (points.at(-1)[0] > 20 ? 1e3 : 0), points };
  };
  const solve = (over, count) => {
    let lo = 2.6, hi = 9;
    for (let i = 0; i < 60; ++i) {
      const mid = (lo + hi) / 2;
      if (hit(mid, over, count).r > target) hi = mid; else lo = mid;
    }
    const b = (lo + hi) / 2;
    return { b, xy: hit(b, over, count).points.map(([r, a]) => spot(r, over ? elevation + a : elevation - a)) };
  };
  const images = [
    { ...solve(true, 0), color: BLUE, name: 'Direct image', note: 'over the top' },
    { ...solve(false, 0), color: GREEN, name: 'Second image', note: 'under the hole, half a turn more' },
    { ...solve(true, 1), color: ORANGE, name: 'Photon ring', note: 'one more half turn' },
  ];
  const at = spot(camera, elevation);
  const third = (i) => {
    const xy = images[i].xy.filter((_, k, all) => k % 10 === 0 || k === all.length - 1).reverse();
    let length = 0;
    for (let k = 1; k < xy.length; ++k) length += Math.hypot(xy[k][0] - xy[k - 1][0], xy[k][1] - xy[k - 1][1]);
    const a = i / 3, b = (i + 0.85) / 3;
    const times = `keyTimes="0;${a.toFixed(4)};${b.toFixed(4)};1"`;
    return path(xy, `stroke="${images[i].color}" stroke-opacity="0.35" stroke-width="2"`) +
      path(xy, `stroke="${images[i].color}" stroke-width="3" stroke-dasharray="${n(length)}"`)
        .replace('/>', `>${animate('stroke-dashoffset', [n(length), n(length), 0, 0], seconds, times)}</path>`);
  };
  save('images', H, 'One disk, many images',
    'Side view. Light from the same ring of gas reaches the camera over the top of the hole, underneath it, and after looping around it.',
    `<path d="M${cx - 12.5 * s} ${cy}H${cx - 3 * s}M${cx + 3 * s} ${cy}H${cx + 12.5 * s}" stroke="${MUTED}" stroke-width="5" stroke-opacity="0.55"/>
<circle cx="${cx}" cy="${cy}" r="${s}" fill="#000" stroke="${INK}" stroke-width="1.5"/>
${[0, 1, 2].map(third).join('\n')}
<circle cx="${cx - target * s}" cy="${cy}" r="5" fill="${INK}"/><circle cx="${cx + target * s}" cy="${cy}" r="5" fill="${INK}"/>
<circle cx="${n(at[0])}" cy="${n(at[1])}" r="6" fill="${INK}"/>${text(at[0], at[1] - 14, 'camera', { fill: INK, anchor: 'middle' })}
${text(cx - 12.5 * s, cy + 28, 'gas disk, side view')}
${images.map(({ color, name, note, b }, i) => `<path d="M${28 + i * 268} 412h22" stroke="${color}" stroke-width="3"/>` +
    text(58 + i * 268, 417, `${name}, b = ${b.toFixed(3)}`, { fill: INK }) + text(58 + i * 268, 440, note)).join('')}`);
  console.log('disk images', images.map((i) => i.b.toFixed(4)));
}

// ---------------------------------------------------------------------------------------
{
  const H = 500, x0 = 90, y0 = 440, sx = 170, seconds = 12;
  const rMax = 2.7;
  // t* = v - r, measured back from the singularity.
  const last = trajectory.at(1e9);
  const T = (c) => (c.v - c.r) - (last.v - last.r);
  const line = [];
  for (let tau = TAU_END; tau > TAU_END - 150; tau -= 0.05) line.push(trajectory.at(tau));
  const span = 4.6, sy = 74;
  const place = (r, t) => [x0 + sx * r, y0 - sy * (t + span - 0.35)];
  const visible = line.filter((c) => T(c) > -span + 0.4);
  const cone = (c) => {
    const u = 1 / c.r, dt = 0.62;
    const dr = dt * (1 - u) / (1 + u); // outgoing edge
    const [x, y] = place(c.r, T(c));
    return [x, y, x - sx * Math.min(dt, c.r), y - sy * Math.min(dt, c.r), x + sx * Math.max(dr, -c.r), y - sy * dt];
  };
  const moving = range(60, (i) => {
    // Evenly spaced in height, stopping just short of the singularity.
    const goal = T(visible.at(-1)) + (-0.12 - T(visible.at(-1))) * i / 59;
    return visible.reduce((a, b) => (Math.abs(T(b) - goal) < Math.abs(T(a) - goal) ? b : a));
  });
  const triangle = (p) => `M${n(p[0])} ${n(p[1])}L${n(p[2])} ${n(p[3])}L${n(p[4])} ${n(p[5])}Z`;
  const ghosts = [2, 14, 26, 38, 48].map((i) => triangle(cone(moving[i])));
  const cones = moving.map((c) => triangle(cone(c)));
  const top = 78;
  save('horizon', H, 'Nothing happens at the horizon, except to the future',
    'Space-time diagram in Eddington–Finkelstein coordinates. Light cones tip towards the hole as the camera falls. Inside the horizon the whole cone points to the singularity.',
    `<rect x="${x0}" y="${top}" width="${sx}" height="${y0 - top}" fill="#000"/>
<path d="M${x0} ${top}V${y0}" stroke="${INK}" stroke-width="3"/><path d="M${x0 + sx} ${top}V${y0}" stroke="${INK}" stroke-dasharray="6 5"/>
<path d="M${x0} ${y0}H${x0 + sx * rMax}" stroke="${LINE}"/>
${[0, 1, 2].map((r) => text(x0 + sx * r, y0 + 24, r, { anchor: 'middle' })).join('')}${text(x0 + sx * rMax, y0 + 24, 'r / Rₛ', { anchor: 'end' })}
${text(x0 - 14, 300, 'singularity', { anchor: 'middle', extra: `transform="rotate(-90 ${x0 - 14} 300)"` })}${text(x0 + sx + 8, top + 16, 'horizon')}
${text(44, 120, 'time', { anchor: 'middle' })}<path d="M44 102V80M39 87l5-7l5 7" stroke="${MUTED}" fill="none"/>
${path(visible.map((c) => place(c.r, T(c))), `stroke="${BLUE}" stroke-width="2.5"`)}
${ghosts.map((d) => `<path d="${d}" fill="${ORANGE}" fill-opacity="0.13" stroke="${ORANGE}" stroke-opacity="0.45"/>`).join('')}
<path d="${cones[34]}" fill="${ORANGE}" fill-opacity="0.45" stroke="${ORANGE}" stroke-width="2">${animate('d', cones, seconds)}</path>
<circle cx="${n(cone(moving[34])[0])}" cy="${n(cone(moving[34])[1])}" r="6" fill="${INK}" stroke="#0d1117" stroke-width="2">${animate('cx', moving.map((c) => n(cone(c)[0])), seconds)}${animate('cy', moving.map((c) => n(cone(c)[1])), seconds)}</circle>
${flipbook(range(20, (i) => moving[i * 3 + 1]), seconds, 11, (c) => text(580, 122, c.r > 1 ? 'Outside the horizon' : 'Inside the horizon', { size: 18, fill: INK }) +
    text(580, 150, `r = ${c.r.toFixed(2)} Rₛ`, { fill: INK }) +
    (c.r > 1 ? text(580, 178, 'Light can still get away.') : text(580, 178, 'All light falls inwards.')))}
<path d="M580 250h22" stroke="${BLUE}" stroke-width="3"/>${text(612, 255, 'Camera’s path')}
<path d="M580 288l22 0l-11 -16z" transform="rotate(180 591 280)" fill="${ORANGE}" fill-opacity="0.45" stroke="${ORANGE}"/>${text(612, 286, 'Its possible future')}
${text(580, 330, 'The equations stay smooth')}${text(580, 352, 'in these coordinates, so')}${text(580, 374, 'the simulation can cross.')}`);
}

// ---------------------------------------------------------------------------------------
{
  const H = 480, cx = 270, cy = 268, R = 178, wedges = 72, steps = 44, seconds = 14;
  const radii = range(steps, (i) => 25 * Math.pow(0.06 / 25, i / (steps - 1)));
  /** Received / emitted frequency of starlight from an angle above the direction of travel. */
  const starlight = (r, angle) => {
    const f = cameraFrame(r), c = Math.cos(angle), s = Math.sin(angle);
    const energy = f.energy[0] + c * f.energy[1] + s * f.energy[2];
    if (energy <= 0) return 0;
    const radial = f.radial[0] - c * f.radial[1] - s * f.radial[2];
    const l = f.tangential[0] - c * f.tangential[1] - s * f.tangential[2];
    const wide = l * l > 6.75 * energy * energy;
    const lost = r > 1.5 ? radial > 0 && !wide : radial > 0 || wide;
    return lost ? 0 : 1 / energy;
  };
  const mix = (a, b, t) => '#' + a.map((x, i) => Math.round(x + (b[i] - x) * t).toString(16).padStart(2, '0')).join('');
  const color = (g) => {
    if (!g) return '#000000';
    const t = Math.max(-1, Math.min(Math.log2(g) / 2, 1));
    return t > 0 ? mix([110, 118, 129], [57, 135, 229], t) : mix([110, 118, 129], [224, 62, 62], -t);
  };
  const share = radii.map((r) => range(720, (i) => starlight(r, (i + 0.5) * Math.PI / 360)).filter(Boolean).length / 720);
  const behind = radii.map((r) => starlight(r, Math.PI));
  const still = 22;
  const wedge = (i) => {
    const a = (i - 0.5) * 2 * Math.PI / wedges, b = a + 2 * Math.PI / wedges;
    const p = (r, t) => `${n(cx + r * Math.cos(t))} ${n(cy - r * Math.sin(t))}`;
    const colors = radii.map((r) => color(starlight(r, i * 2 * Math.PI / wedges)));
    return `<path d="M${p(64, a)}L${p(R, a)}A${R} ${R} 0 0 0 ${p(R, b)}L${p(64, b)}A64 64 0 0 1 ${p(64, a)}Z" fill="${colors[still]}" stroke="#0d1117">${animate('fill', colors, seconds)}</path>`;
  };
  const x = 540;
  save('sky', H, 'The sky from the falling camera',
    'A cut through the camera’s field of view in its orbital plane. As it falls, the black part grows, and starlight ahead shifts to the blue while starlight behind shifts to the red.',
    `${range(wedges, wedge).join('\n')}
<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${LINE}"/>
<path d="M${cx - 16} ${cy - 9}h22v18h-22zM${cx + 6} ${cy - 3}l10 -6v18l-10 -6z" fill="${INK}"/>
${text(cx + R + 12, cy + 5, 'ahead')}${text(cx - R - 12, cy + 5, 'behind', { anchor: 'end' })}${text(cx, cy - R - 10, 'away from the hole', { anchor: 'middle' })}
${flipbook(radii.map((r, i) => ({ r, i })), seconds, still, ({ r, i }) =>
    text(x + 262, 142, `${r >= 10 ? r.toFixed(1) : r.toFixed(2)} Rₛ`, { fill: INK, anchor: 'end' }) +
    text(x + 262, 170, `${Math.round(share[i] * 100)}%`, { fill: INK, anchor: 'end' }) +
    text(x + 262, 198, `${behind[i].toFixed(2)} ×`, { fill: INK, anchor: 'end' }))}
${text(x, 142, 'Distance')}${text(x, 170, 'Sky in this slice')}${text(x, 198, 'Starlight from behind')}
<defs><linearGradient id="g">${range(9, (i) => `<stop offset="${i / 8}" stop-color="${color(Math.pow(4, i / 4 - 1))}"/>`).join('')}</linearGradient></defs>
<rect x="${x}" y="262" width="262" height="12" rx="3" fill="url(#g)"/>
${text(x, 296, '¼ ×')}${text(x + 131, 296, 'unshifted', { anchor: 'middle' })}${text(x + 262, 296, '4 ×', { anchor: 'end' })}
${text(x, 252, 'Frequency of starlight')}
<rect x="${x}" y="322" width="16" height="16" fill="#000" stroke="${MUTED}"/>${text(x + 26, 336, 'No light: the shadow')}`);
  console.log('sky share', share[0].toFixed(2), share.at(-1).toFixed(2), 'behind', behind.map((g) => g.toFixed(2)).join(' '));
}
