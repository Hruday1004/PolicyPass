// Pure zero-dependency 3D Perspective Projection Canvas Engine
// Renders an interactive 3D rotating icosahedron vault, orbital rings, and floating node field.

export function init3DScene(canvas) {
  if (!canvas) return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let rafId = 0;
  let angleY = 0;
  let angleX = 0.35;
  let targetMouseX = 0;
  let targetMouseY = 0;
  let mouseX = 0;
  let mouseY = 0;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Generate 3D Icosahedron vertices & edges
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
  ];
  const verts = rawVerts.map(([x, y, z]) => {
    const len = Math.hypot(x, y, z);
    return { x: x / len, y: y / len, z: z / len };
  });
  const edges = [];
  for (let i = 0; i < verts.length; i += 1) {
    for (let j = i + 1; j < verts.length; j += 1) {
      const dist = Math.hypot(
        verts[i].x - verts[j].x,
        verts[i].y - verts[j].y,
        verts[i].z - verts[j].z
      );
      if (dist < 1.15) edges.push([i, j]);
    }
  }

  // Floating 3D background stars / compliance nodes
  const stars = Array.from({ length: 85 }, (_, i) => ({
    x: (Math.sin(i * 12.9898) * 43758.5453 % 1) * 2.6 - 1.3,
    y: (Math.sin(i * 78.233) * 43758.5453 % 1) * 2.2 - 1.1,
    z: (Math.abs(Math.sin(i * 39.425)) * 1.8) + 0.4,
    r: 1 + (i % 3) * 0.85,
    hue: i % 3 === 0 ? '#22d3ee' : i % 3 === 1 ? '#818cf8' : '#34d399',
  }));

  // Orbital ring points
  const makeRing = (count, radius, tiltX, tiltZ) =>
    Array.from({ length: count }, (_, i) => {
      const t = (i / count) * Math.PI * 2;
      let x = Math.cos(t) * radius;
      let y = Math.sin(t) * radius;
      let z = 0;
      // Tilt X
      const y1 = y * Math.cos(tiltX) - z * Math.sin(tiltX);
      const z1 = y * Math.sin(tiltX) + z * Math.cos(tiltX);
      // Tilt Z
      const x2 = x * Math.cos(tiltZ) - y1 * Math.sin(tiltZ);
      const y2 = x * Math.sin(tiltZ) + y1 * Math.cos(tiltZ);
      return { x: x2, y: y2, z: z1 };
    });

  const ringA = makeRing(56, 1.48, 1.15, 0.3);
  const ringB = makeRing(56, 1.72, -0.95, -0.5);

  function rotate(p, rx, ry) {
    // Rotate Y
    const x1 = p.x * Math.cos(ry) - p.z * Math.sin(ry);
    const z1 = p.x * Math.sin(ry) + p.z * Math.cos(ry);
    // Rotate X
    const y2 = p.y * Math.cos(rx) - z1 * Math.sin(rx);
    const z2 = p.y * Math.sin(rx) + z1 * Math.cos(rx);
    return { x: x1, y: y2, z: z2 };
  }

  function project(p, cx, cy, scale, fov = 3.8) {
    const depth = fov + p.z;
    const factor = fov / Math.max(0.6, depth);
    return {
      x: cx + p.x * scale * factor,
      y: cy + p.y * scale * factor,
      z: p.z,
      factor,
    };
  }

  function drawRing(points, cx, cy, scale, rx, ry, color) {
    ctx.beginPath();
    points.forEach((pt, idx) => {
      const rp = project(rotate(pt, rx, ry), cx, cy, scale);
      if (idx === 0) ctx.moveTo(rp.x, rp.y);
      else ctx.lineTo(rp.x, rp.y);
    });
    ctx.closePath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  function drawFrame() {
    ctx.clearRect(0, 0, width, height);

    mouseX += (targetMouseX - mouseX) * 0.05;
    mouseY += (targetMouseY - mouseY) * 0.05;

    if (!reduced) {
      angleY += 0.0045;
      angleX = 0.35 + Math.sin(angleY * 0.6) * 0.16;
    }

    const isLogin = window.location.pathname === '/login';
    const cx = isLogin ? width * (width > 920 ? 0.3 : 0.5) : width * 0.84;
    const cy = isLogin ? height * 0.5 : height * 0.36;
    const scale = Math.min(width, height) * (isLogin ? 0.25 : 0.19);
    const rx = angleX + mouseY * 0.35;
    const ry = angleY + mouseX * 0.55;

    // 1. Background 3D floating node cloud
    const projectedStars = stars.map((s) => {
      const p = rotate({ x: s.x, y: s.y, z: s.z - 0.9 }, mouseY * 0.18, angleY * 0.15 + mouseX * 0.25);
      return { ...project(p, width * 0.5, height * 0.5, Math.max(width, height) * 0.48, 4.4), r: s.r, hue: s.hue };
    });

    for (let i = 0; i < projectedStars.length; i += 1) {
      const a = projectedStars[i];
      for (let j = i + 1; j < projectedStars.length; j += 1) {
        const b = projectedStars[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < 120) {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = `rgba(99, 102, 241, ${(1 - d / 120) * 0.16})`;
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.r * a.factor, 0, Math.PI * 2);
      ctx.fillStyle = a.hue;
      ctx.globalAlpha = Math.max(0.2, Math.min(0.85, a.factor * 0.72));
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // 2. Glowing core halo behind 3D polyhedron
    const halo = ctx.createRadialGradient(cx, cy, scale * 0.1, cx, cy, scale * 1.9);
    halo.addColorStop(0, 'rgba(99, 102, 241, 0.28)');
    halo.addColorStop(0.5, 'rgba(34, 211, 238, 0.1)');
    halo.addColorStop(1, 'rgba(5, 8, 20, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, scale * 1.9, 0, Math.PI * 2);
    ctx.fill();

    // 3. Orbital rings
    drawRing(ringA, cx, cy, scale, rx * 0.8, ry * 1.15, 'rgba(34, 211, 238, 0.34)');
    drawRing(ringB, cx, cy, scale, -rx * 0.9, -ry * 0.85, 'rgba(139, 92, 246, 0.32)');

    // 4. 3D Wireframe Icosahedron
    const pVerts = verts.map((v) => project(rotate(v, rx, ry), cx, cy, scale));
    for (const [i, j] of edges) {
      const a = pVerts[i];
      const b = pVerts[j];
      const avgDepth = (a.z + b.z) * 0.5;
      const alpha = Math.max(0.18, Math.min(0.95, 0.62 - avgDepth * 0.35));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = avgDepth < 0
        ? `rgba(103, 232, 249, ${alpha})`
        : `rgba(129, 140, 248, ${alpha * 0.68})`;
      ctx.lineWidth = avgDepth < 0 ? 1.8 : 1.05;
      ctx.stroke();
    }

    // 5. Glowing vertices
    for (const v of pVerts) {
      const radius = Math.max(2, 4.4 * v.factor);
      ctx.beginPath();
      ctx.arc(v.x, v.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = v.z < 0 ? '#a5f3fc' : '#818cf8';
      ctx.shadowColor = v.z < 0 ? '#22d3ee' : '#6366f1';
      ctx.shadowBlur = v.z < 0 ? 14 : 6;
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    if (!reduced) {
      rafId = requestAnimationFrame(drawFrame);
    }
  }

  const onMove = (e) => {
    targetMouseX = (e.clientX / Math.max(1, width) - 0.5) * 2;
    targetMouseY = (e.clientY / Math.max(1, height) - 0.5) * 2;
  };

  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', onMove);
  resize();
  drawFrame();

  return () => {
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onMove);
  };
}
