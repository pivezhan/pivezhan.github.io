{
  const $ = (q, e = document) => e.querySelector(q),
    $$ = (q, e = document) => [...e.querySelectorAll(q)];
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v)),
    mix = (a, b, t) => a + (b - a) * t;
  const calm = matchMedia('(prefers-reduced-motion: reduce)'),
    scene = $('#life'),
    dense = () => clamp(devicePixelRatio, 1.3, 2);
  const BEAD = 240,
    INSET = 0.07; // a picture's natural size, and its margin inside the circle

  // ========== the 3D pictures ==========
  // pics/<id>.webp    every state of a picture side by side, and below each state its depth map (white = near)
  // pics/<id>-l.webp  the same, larger, for the open picture
  // One hidden WebGL canvas draws all of them. For each pixel it follows the line of sight into the depth map, so near parts move more than far ones.
  const LEAN = 0.07,
    image = async (url) => {
      const im = new Image();
      im.src = url;
      await im.decode();
      return im;
    };
  const VERTEX = `attribute vec2 v; varying vec2 p; void main() { p = vec2(v.x, -v.y) * .5 + .5; gl_Position = vec4(v, 0., 1.); }`;
  const FRAGMENT = `precision highp float;
varying vec2 p;
uniform sampler2D ca, cb, za, zb;     // two states and their depth maps
uniform vec4 box;                     // where the picture is in the canvas
uniform vec2 lean; uniform float t; uniform vec3 ground;
float depth(sampler2D z, vec2 u) { return texture2D(z, clamp(u, .004, .996)).r; }
vec2 seen(sampler2D z, vec2 u) {
  vec2 q0 = u - lean * .5; float e0 = depth(z, q0) - 1.;
  for (int i = 1; i <= 24; i++) {
    float h = 1. - float(i) / 24.; vec2 q = u - lean * (h - .5); float e = depth(z, q) - h;
    if (e >= 0.) return mix(q, q0, clamp(e / max(e - e0, .0001), 0., 1.));
    e0 = e; q0 = q;
  }
  return q0;
}
vec3 state(sampler2D c, sampler2D z, vec2 u, float size) {
  vec2 q = seen(z, (u - .5) / size + .5), s = vec2(.0035, 0.);
  vec3 col = texture2D(c, clamp(q, .001, .999)).rgb;
  vec2 slope = vec2(depth(z, q + s.xy) - depth(z, q - s.xy), depth(z, q + s.yx) - depth(z, q - s.yx));
  col *= 1. + smoothstep(.06, .18, distance(col, ground)) * clamp(dot(slope, lean) * -45., -.2, .2);
  vec2 d = min(q, 1. - q);
  return mix(ground, col, smoothstep(0., .01, min(d.x, d.y)));
}
void main() {
  vec2 u = (p - box.xy) / box.zw; vec3 c;
  if (t < .001) c = state(ca, za, u, 1.);
  else c = mix(state(ca, za, u, 1. - .05 * t), state(cb, zb, u, .95 + .05 * t), smoothstep(0., 1., t));
  gl_FragColor = vec4(c, 1.);
}`;
  const make3d = () => {
    const cv = document.createElement('canvas'),
      gl = cv.getContext('webgl', { antialias: false, alpha: false, depth: false, failIfMajorPerformanceCaveat: true });
    if (!gl) return null;
    const pr = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(pr, s);
    }
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const v = gl.getAttribLocation(pr, 'v');
    gl.enableVertexAttribArray(v);
    gl.vertexAttribPointer(v, 2, gl.FLOAT, false, 0, 0);
    const U = {};
    for (const n of ['ca', 'cb', 'za', 'zb', 'box', 'lean', 't', 'ground']) U[n] = gl.getUniformLocation(pr, n);
    ['ca', 'cb', 'za', 'zb'].forEach((n, i) => gl.uniform1i(U[n], i));
    cv.addEventListener('webglcontextlost', flatten);
    return {
      texture(source, grey) {
        const f = grey ? gl.LUMINANCE : gl.RGB,
          t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [n, x] of [
          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
          [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
          [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
          [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        ])
          gl.texParameteri(gl.TEXTURE_2D, n, x);
        gl.texImage2D(gl.TEXTURE_2D, 0, f, f, gl.UNSIGNED_BYTE, source);
        return t;
      },
      free(t) {
        gl.deleteTexture(t);
      },
      draw(d, w, i, j, t, at, size) {
        if (cv.width < w) cv.width = cv.height = w;
        [d.color[i], d.color[j], d.depth[i], d.depth[j]].forEach((k, n) => {
          gl.activeTexture(gl.TEXTURE0 + n);
          gl.bindTexture(gl.TEXTURE_2D, k);
        });
        gl.viewport(0, cv.height - w, w, w);
        gl.uniform4f(U.box, at / w, at / w, size / w, size / w);
        gl.uniform2f(U.lean, d.x * LEAN, d.y * LEAN);
        gl.uniform1f(U.t, t);
        gl.uniform3f(U.ground, ...d.ground);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        d.pen.drawImage(cv, 0, 0, w, w, 0, 0, w, w);
      },
    };
  };
  // Without WebGL: the same states, faded into each other and shifted a little.
  const make2d = () => ({
    texture(source, grey) {
      if (grey) return null;
      const c = document.createElement('canvas');
      c.width = c.height = source.width;
      c.getContext('2d').drawImage(source, 0, 0);
      return c;
    },
    free() {},
    draw(d, w, i, j, t, at, size) {
      d.pen.globalAlpha = 1;
      d.pen.fillStyle = `rgb(${d.ground.map((c) => c * 255)})`;
      d.pen.fillRect(0, 0, w, w);
      for (const [k, o] of [
        [i, 1],
        [j, t],
      ])
        if (o > 0) {
          d.pen.globalAlpha = o;
          d.pen.drawImage(d.color[k], at + d.x * size * 0.02, at + d.y * size * 0.02, size, size);
        }
    },
  });
  let paint;
  const pictures = [],
    turning = new Set(),
    flatten = () => {
      paint = make2d();
      pictures.forEach(forget);
    };
  try {
    paint = make3d();
  } catch {
    paint = null;
  }
  paint ||= make2d();
  // s is the state it shows (0.5 = halfway between the problem and the result), to is where it is going, rest is the last
  // one; x and y are how far it leans.
  const picture = (box) => {
    const cells = +box.dataset.states,
      d = {
        box,
        cells,
        rest: cells - 1,
        s: cells - 1,
        to: cells - 1,
        v: 0,
        x: 0,
        y: 0,
        toX: 0,
        toY: 0,
        px: 0,
        color: [],
        depth: [],
      };
    pictures.push(d);
    return d;
  };
  const desk = document.createElement('canvas'),
    cutter = desk.getContext('2d');
  const cut = (im, cell, k, row, px) => {
    desk.width = desk.height = px;
    cutter.imageSmoothingQuality = 'high';
    cutter.drawImage(im, k * cell, row * cell, cell, cell, 0, 0, px, px);
    return paint.texture(desk, row === 1);
  };
  const empty = (d) => {
    for (const list of [d.color, d.depth]) {
      list.forEach((t) => t && paint.free(t));
      list.length = 0;
    }
  };
  const forget = (d) => {
    empty(d);
    turning.delete(d);
    d.cv?.remove();
    d.cv = d.ready = null;
    d.px = 0;
    d.s = d.to = d.rest;
    d.v = d.x = d.y = d.toX = d.toY = 0;
  };
  const draw = (d) => {
    if (!d.cv) return;
    const s = clamp(d.s, 0, d.cells - 1),
      i = Math.floor(s),
      w = d.cv.width,
      at = Math.round(w * INSET);
    paint.draw(d, w, i, Math.min(i + 1, d.cells - 1), s - i, at, w - 2 * at);
    d.cv.style.visibility = '';
  };
  // Loads the states of a picture for a size on the screen. A larger one takes the place of the one that is there.
  const wake = (d, size = BEAD) => {
    const px = Math.round(Math.min(size * dense(), 1120));
    if (d.ready && px <= d.px * 1.1) return d.ready;
    d.px = px;
    const mine = image(px > 520 ? d.box.dataset.large : d.box.dataset.sheet)
      .then((im) => {
        if (d.ready !== mine) return;
        const hex = getComputedStyle(d.box).getPropertyValue('--g').trim(),
          full = hex.length < 5 ? hex.replace(/[^#]/g, '$&$&') : hex,
          cell = im.naturalWidth / d.cells;
        empty(d);
        d.ground = [1, 3, 5].map((k) => parseInt(full.slice(k, k + 2), 16) / 255);
        for (let k = 0; k < d.cells; k++) {
          d.color[k] = cut(im, cell, k, 0, Math.min(cell, px));
          d.depth[k] = cut(im, cell, k, 1, Math.min(cell, px));
        }
        const cv = document.createElement('canvas');
        cv.width = cv.height = Math.min(cell, px);
        cv.setAttribute('aria-hidden', 'true');
        if (!d.cv || d.cv.style.visibility) cv.style.visibility = 'hidden';
        d.pen = cv.getContext('2d', { alpha: false });
        d.box.append(cv);
        d.cv?.remove();
        d.cv = cv;
        if (!cv.style.visibility) draw(d);
      })
      .catch((e) => {
        if (d.ready !== mine) return;
        d.ready = null;
        d.px = 0;
        if (e.name === 'SecurityError') {
          flatten(); // the page was opened from a disk
          return wake(d, size);
        }
      });
    return (d.ready = mine);
  };
  let spinning = false,
    before = 0;
  const turn = (now) => {
    const dt = clamp((now - before) / 1000, 0.001, 0.05),
      ease = 1 - Math.exp(-dt * 9);
    before = now;
    for (const d of turning) {
      d.v += ((d.to - d.s) * 60 - d.v * 14) * dt;
      d.s += d.v * dt;
      d.x += (d.toX - d.x) * ease;
      d.y += (d.toY - d.y) * ease;
      const still =
        Math.abs(d.to - d.s) + Math.abs(d.v) * 0.1 < 0.004 && Math.abs(d.toX - d.x) + Math.abs(d.toY - d.y) < 0.004;
      if (still) {
        d.s = d.to;
        d.v = 0;
        d.x = d.toX;
        d.y = d.toY;
        turning.delete(d);
      }
      draw(d);
      if (still && d.to === d.rest && !d.x && !d.y && d.cv) d.cv.style.visibility = 'hidden'; // the still picture below is the same
    }
    spinning = turning.size > 0;
    if (spinning) requestAnimationFrame(turn);
  };
  const pose = (d, to, x = 0, y = 0) => {
    if (calm.matches) {
      if (to !== d.rest || d.ready) {
        d.s = d.to = Math.round(to);
        wake(d).then(() => draw(d));
      }
      return;
    }
    if (d.to === to && d.toX === x && d.toY === y) return;
    d.to = to;
    d.toX = x;
    d.toY = y;
    wake(d).then(() => {
      if (!d.cv) return;
      turning.add(d);
      if (!spinning) {
        spinning = true;
        before = performance.now();
        requestAnimationFrame(turn);
      }
    });
  };

  // ========== what moves: every number goes to its goal on a spring ==========
  const things = [],
    FINE = new Set(['o', 'n', 'tx', 'line']);
  const thing = (start, put) => {
    const t = { now: { ...start }, to: { ...start }, v: {}, wait: 0, put };
    for (const k in start) t.v[k] = 0;
    things.push(t);
    return t;
  };
  const arrive = () => {
    // everything is at its goal at once
    fly('');
    aim();
    for (const t of things) {
      Object.assign(t.now, t.to);
      for (const k in t.v) t.v[k] = 0;
      t.wait = 0;
    }
    limit();
    for (const t of things) t.put(t.now);
    trace();
  };
  let going = false,
    last = 0;
  const run = (now) => {
    const dt = clamp((now - last) / 1000, 0.001, 0.034),
      moved = new Set();
    last = now;
    let busy = false;
    for (const t of things) {
      if (t.wait > now) {
        busy = true;
        continue;
      }
      for (const k in t.to) {
        const gap = t.to[k] - t.now[k],
          small = FINE.has(k) ? 0.003 : 0.06;
        if (!gap && !t.v[k]) continue;
        moved.add(t);
        if (Math.abs(gap) < small && Math.abs(t.v[k]) < small * 12) {
          t.now[k] = t.to[k];
          t.v[k] = 0;
        } else {
          t.v[k] += (gap * 170 - t.v[k] * 22) * dt;
          t.now[k] += t.v[k] * dt;
        }
      }
    }
    if (flying && places.every((p) => landed(p, now))) {
      fly('');
      aim();
      busy = true;
    }
    for (const p of limit()) moved.add(p.s);
    for (const t of moved) t.put(t.now);
    if (busy || moved.size) {
      trace();
      requestAnimationFrame(run);
    } else {
      going = false;
      scene.classList.remove('moving');
    }
  };
  const stir = () => {
    if (calm.matches || document.hidden) arrive();
    else if (!going) {
      going = true;
      scene.classList.add('moving');
      last = performance.now();
      requestAnimationFrame(run);
    }
  };

  // ---------- the pictures: projects and courses, in the order of their dates ----------
  let W = 0,
    H = 0,
    NW = 90,
    FS = 13, // the width and the size of the names
    nameless = false; // where a window is too low for names, the pictures stand without them: whoever points at one reads its name below
  const winding = () => scene.classList.contains('snake'),
    below = (d) => d * 0.54 + 4, // the name begins this far below the middle
    above = (d) => -d / 2 - 3, // and a year stands this far above it where the line winds
    sizes = ({ s: { now: n }, most: [a, b, clear] }) => [Math.min(Math.max(n.d, 0), a), Math.min(1, b), clear];
  const places = $$('.place').map((el, i) => {
    const box = $('.pic', el),
      name = $('.name', el),
      year = $('.year', el),
      p = {
        el,
        i,
        box,
        name,
        year,
        ...el.dataset,
        course: el.classList.contains('course'),
        wide: 1,
        zone: null, // where it may grow, and how far
        lines: [], // where the letters of its name are, seen from the middle of the name's upper edge
        flag: null, // where its year is, seen from its middle, if it moves with the picture
        wall: null, // and if it stands on the line
        most: [Infinity, 1, 1], // how large the picture and its year may be right now, and how clear its name
        drawn: [0, 1, 1], // and how they are
        fade: 1, // how clear its name is while a picture passes it
      };
    p.link = $('.bead', el);
    p.pic = picture(box);
    p.s = thing({ x: 0, y: 0, d: 0, o: 0, n: 0, px: 0, py: 0, tx: 1, mx: 0, my: 0 }, (n) => {
      el.style.transform = `translate(${n.x}px,${n.y}px)`;
      el.style.opacity = clamp(n.o);
      el.style.visibility = n.o < 0.02 ? 'hidden' : '';
      const size = Math.max(n.d, 0),
        [d, y, clear] = (p.drawn = sizes(p));
      box.style.transform = `scale(${d / BEAD})`;
      name.style.transform = `translate(${(-NW * p.wide) / 2}px,${below(size)}px)`;
      name.style.opacity = clamp(n.n) * clear;
      if (year)
        year.style.transform = winding()
          ? `translate(${n.mx}px,${above(size)}px) translate(-50%,-50%) scale(${y})`
          : `translate(${n.px - n.x + n.mx}px,${n.py - n.y + n.my}px) translate(0,-50%)`;
    });
    return p;
  });
  const projects = places.filter((p) => !p.course),
    courses = places.filter((p) => p.course),
    byId = { __proto__: null, ...Object.fromEntries(places.map((p) => [p.id, p])) };

  // ---------- no picture ever lies on a word ----------
  // Between two views the words are gone, because pictures would cross them; they come back when every picture has landed.
  let flying = '';
  const fly = (how) => {
    flying = how; // 'in' at the beginning, 'on' from one view to another, '' when all have landed
    scene.classList.toggle('flying', !!how);
    scene.classList.toggle('leaving', how === 'on');
  };
  const landed = ({ s: { now: n, to, wait } }, time) =>
    wait <= time && (Math.max(n.o, to.o) < 0.05 || Math.hypot(to.x - n.x, to.y - n.y) + Math.abs(to.d - n.d) < 4);
  // Where the letters of a picture's name are when it stands there with this size; where the line winds, its year's too
  const letters = (p, { x, y, mx }, d, out = []) => {
    let i = 0;
    const add = ([l, t, r, b], a, c) => {
      const w = (out[i++] ||= [0, 0, 0, 0]);
      w[0] = a + l;
      w[1] = c + t;
      w[2] = a + r;
      w[3] = c + b;
    };
    for (const line of p.lines) add(line, x, y + below(d));
    if (p.flag) add(p.flag, x + mx, y + above(d));
    return out;
  };
  const far = (x, y, [l, t, r, b]) => Math.hypot(Math.max(l - x, 0, x - r), Math.max(t - y, 0, y - b)); // from a point to a word
  let words = [], // every word on the scene at this moment: whose it is, and where
    page = null; // the place of an open page
  // Whether a picture is in the way of an open page: close to it, and closer than where it is going to stay
  const passes = ({ s: { now: n }, rest }) =>
    n.o > 0.05 && far(n.x, n.y, page) < Math.min(n.d * 0.55, rest.o ? far(rest.x, rest.y, page) - 4 : Infinity);
  // Two names may meet while pictures change places: then the one that is not chosen fades until the other has passed.
  const passing = (p) => {
    let clear = 1;
    for (const [q, a, year] of words)
      if (q === p && !year)
        for (const [other, b, sign] of words)
          if (other !== p && (sign || other === focus || other.i > p.i))
            clear = Math.min(clear, 1.3 - 0.3 * Math.min(a[2] - b[0], b[2] - a[0], a[3] - b[1], b[3] - a[1]));
    return clamp(clear);
  };
  // In every frame, a picture stays smaller than the way to the next word. Returns what has to be drawn anew.
  const limit = () => {
    words = [];
    if (!flying)
      for (const p of places) {
        const n = p.s.now;
        if (n.o < 0.03 || (n.n < 0.03 && !nameless)) continue;
        for (const [i, w] of letters(p, n, n.d).entries()) words.push([p, w, i >= p.lines.length]);
        if (p.wall) {
          const x = n.px + n.mx,
            y = n.py + n.my,
            [l, t, r, b] = p.wall;
          words.push([p, [x + l, y + t, x + r, y + b], true]);
        }
      }
    views.parentNode.classList.toggle('waiting', !!page && places.some(passes));
    for (const p of places) p.fade = 1;
    for (const p of places) {
      const n = p.s.now,
        full = n.d * p.rim;
      p.most = [Infinity, 1, 1];
      if (n.o > 0.03)
        for (const [q, w, year] of words)
          if (q !== p) {
            // a picture may have to pass a name: then it gets no smaller than half, and the name fades until it is past
            if (full > 1) {
              const free = Math.max(far(n.x, n.y, w) - 1, 0);
              p.most[0] = Math.min(p.most[0], Math.max(free, year ? 0 : full / 2) / p.rim);
              if (!year) q.fade = Math.min(q.fade, (free / full - 0.5) / 0.15);
            }
            if (p.flag && (n.n > 0.03 || nameless)) {
              const [x, y, [, , wide, high]] = [n.x + n.mx, n.y + above(n.d), p.flag],
                [l, t, r, b] = w;
              p.most[1] = Math.min(
                p.most[1],
                Math.max((l - x) / wide, (x - r) / wide, (t - y) / high, (y - b) / high, 0),
              );
            }
          }
    }
    return places.filter((p) => {
      if (words.length) p.most[2] = Math.min(clamp(p.fade), p === focus || p.s.now.o < 0.03 ? 1 : passing(p));
      return sizes(p).some((v, i) => Math.abs(v - p.drawn[i]) > (i ? 0.002 : 0.05));
    });
  };

  // ---------- the drawn lines ----------
  const pen = Object.fromEntries($$('.lines path').map((p) => [p.getAttribute('class'), p]));
  const all = thing({ o: 0, line: 0, thick: 8, ring: 7 }, (n) => {
    pen.string.style.opacity = clamp(n.o) * 0.75;
    pen.ring.style.opacity = pen.tie.style.opacity = clamp(n.o);
    pen.white.style.opacity = clamp(n.line);
    pen.white.style.strokeWidth = n.thick;
  });
  const f1 = (v) => v.toFixed(1);
  // The way from one point to another, without the parts that would cross a word
  const thread = (x, y, X, Y) => {
    const gaps = [];
    for (const [, [l, t, r, b]] of words) {
      let from = 0,
        to = 1;
      for (const [a, by, low, high] of [
        [x, X - x || 1e-6, l - 4, r + 4],
        [y, Y - y || 1e-6, t - 3, b + 3],
      ]) {
        from = Math.max(from, Math.min((low - a) / by, (high - a) / by));
        to = Math.min(to, Math.max((low - a) / by, (high - a) / by));
      }
      if (from < to) gaps.push([from, to]);
    }
    let path = '',
      at = 0;
    const point = (k) => `${f1(mix(x, X, k))} ${f1(mix(y, Y, k))}`;
    for (const [from, to] of [...gaps.sort((a, b) => a[0] - b[0]), [1, 1]]) {
      if (from > at + 0.01) path += `M${point(at)}L${point(from)}`;
      at = Math.max(at, to);
    }
    return path;
  };
  const trace = () => {
    let white = '',
      string = '',
      ring = '',
      tie = '',
      q;
    const r = all.now.ring;
    for (const p of places) {
      const n = p.s.now,
        { px, py, tx } = n;
      if (!q) {
        white = `M${f1(px - tx * ((tx > 0 ? px : W - px) + 30))} ${f1(py)}L${f1(px)} ${f1(py)}`;
      } else {
        const long = Math.hypot(px - q.px, py - q.py);
        if (long > 0.5) {
          const h = long * mix(0.34, 0.62, clamp((1 - tx * q.tx) / 2));
          white += `C${f1(q.px + q.tx * h)} ${f1(q.py)} ${f1(px - tx * h)} ${f1(py)} ${f1(px)} ${f1(py)}`;
        }
      }
      q = n;
      const dx = px - n.x,
        dy = py - n.y,
        off = Math.hypot(dx, dy),
        rim = p.drawn[0] / 2;
      if (off > rim + 6 && n.o > 0.05) {
        const a = thread(px, py, n.x + (dx / off) * rim, n.y + (dy / off) * rim);
        if (p.course) tie += a;
        else string += a;
        ring += `M${f1(px - r)} ${f1(py)}a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0`;
      }
    }
    white += `L${f1(q.px + q.tx * ((q.tx > 0 ? W - q.px : q.px) + 30))} ${f1(q.py)}`;
    pen.white.setAttribute('d', white);
    pen.string.setAttribute('d', string || 'M0 0');
    pen.ring.setAttribute('d', ring || 'M0 0');
    pen.tie.setAttribute('d', tie || 'M0 0');
  };

  // ========== the views ==========
  // Each view says where every picture belongs; the springs take them there.
  let now = { scene: 'home' },
    focus = null;
  const caption = $('.caption'),
    views = $('.views');
  // Words are given as their widths at 1 px. How many lines they need if a line may be so long.
  const lines = (words, along) => {
    let n = 1,
      x = 0;
    for (const w of words)
      if (x && x + 0.26 + w > along) {
        n++;
        x = w;
      } else x += (x ? 0.26 : 0) + w;
    return n;
  };
  const measure = () => {
    const split = (text, weight) => {
      cutter.font = `${weight} 100px Nunito, sans-serif`;
      return text
        .replace(/-/g, '- ')
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => cutter.measureText(t).width / 100);
    };
    for (const p of places) {
      p.words = split(p.name.firstChild.data, 800);
      p.dates = split(p.when, 600);
      p.long = p.words.reduce((a, b) => a + b + 0.26);
    }
  };
  const longest = (list) => Math.max(...list.flatMap((p) => p.words));
  // How high the text below a picture is, in letters of this size; with dates, these stand below the name.
  const label = (p, along, fs, dates) =>
    lines(p.words, (along * 0.98) / fs) * fs * 1.1 +
    (dates ? (lines(p.dates, along / fs / 0.84) * 0.9 + 0.12) * fs : 0) +
    5;
  const nameSize = (width, fs) => {
    NW = Math.round(width);
    FS = fs;
    scene.style.setProperty('--nw', NW + 'px');
    scene.style.setProperty('--fs', fs.toFixed(1) + 'px');
  };
  const goal = (p, { wide = 1, zone = null, ...v }) => {
    if (p.wide !== wide) {
      p.wide = wide;
      p.el.style.setProperty('--wide', wide);
    }
    p.zone = zone;
    p.rest = { x: 0, y: 0, d: 0, o: 0, n: 0, tx: 1, mx: 0, my: 0, ...v };
    p.rest.px = v.px ?? p.rest.x;
    p.rest.py = v.py ?? p.rest.y;
  };
  const leave = (list) => {
    for (const p of list) goal(p, { x: p.s.to.x, y: p.s.to.y, tx: p.s.to.tx }); // each goes where it stands
    Object.assign(all.to, { o: 0, line: 0 });
  };

  // Rows of pictures, as large as the room allows. With a line, it winds through them.
  const grid = (list, z, line = false) => {
    let best = { d: 0 };
    const word = longest(list),
      largest = line ? 16 : clamp(H * 0.021, 16, 30),
      least = line ? (W < 350 ? 9.5 : 11.5) : Math.min(z.w, z.h) < 520 ? 13 : 16,
      most = clamp(H * 0.42, 270, 520);
    const fill = () => {
      for (let c = line ? 3 : 1; c <= 12; c++) {
        const n = Math.ceil(list.length / c),
          cw = line ? z.w / c : Math.min(z.w / c, most * 1.5),
          along = cw - Math.min(line ? 6 : 24, cw * (line ? 0.04 : 0.08));
        const start = clamp(along / word, 9, largest);
        for (let fs = start; fs === start || (!nameless && fs >= least); fs--) {
          const tall = list.map((p) => (nameless ? 3 : label(p, along, fs, !line))),
            row = Array.from({ length: n }, (_, r) => Math.max(...tall.slice(r * c, r * c + c))),
            left = z.h - row.reduce((a, b) => a + b),
            d = Math.max(
              nameless ? 9 : 0,
              Math.min(cw * 0.86, (left / n - (line ? 16 : 10)) / (line ? 1.05 : 1.13), most),
            ); // the names stand a little below the pictures, and the chosen one gets larger
          // fewer rows if they cost little; smaller names and longer rows only where the pictures get clearly larger
          const need = start < least ? 1.15 : fs === start && n < best.n ? 0.97 : fs < start || c > best.c ? 1.03 : 1;
          if (d > best.d * need && (nameless || word * fs <= along + 1))
            best = { d, n, c, cw, fs, along, row, space: left / n - 1.05 * d };
        }
      }
    };
    fill();
    if (best.d < 24) {
      nameless = true;
      best = { d: 0 };
      fill();
    }
    const { d, c, cw, fs, along, row, space } = best;
    nameSize(along, fs);
    scene.classList.toggle('snake', line);
    const zone = { ...z, swell: clamp(d * 1.5, 120, 260) };
    list.forEach((p, i) => {
      const r = Math.floor(i / c),
        k = i % c,
        dir = line && r % 2 ? -1 : 1,
        full = line ? c : Math.min(c, list.length - r * c); // without the line, the last row stands in the middle
      goal(p, {
        x: z.x + z.w / 2 + dir * (k - (full - 1) / 2) * cw,
        y: z.y + row.slice(0, r).reduce((a, b) => a + b + 1.05 * d + space, 0) + space * (line ? 0.9 : 0.5) + d / 2, // above it may stand a year
        d,
        o: 1,
        n: nameless ? 0 : 1,
        tx: dir,
        zone,
      });
      if (p.year && line) {
        const half = p.year.offsetWidth / 2 + 3;
        p.rest.mx = clamp(p.rest.x, half, W - half) - p.rest.x;
      }
    });
    for (const p of list) still(p, d);
    return d;
  };
  // The still picture that fits a size
  const still = (p, d) => {
    $('img', p.box).sizes = Math.ceil(d * 0.86) + 'px';
  };
  const strip = () => {
    const tall = W > 900 && H > 640 && W > H * 1.1 ? 84 : 0;
    views.style.setProperty('--strip', tall + 'px');
    return tall;
  };
  // Where a window is low, a text gets a little smaller, until all of it is there. If that is not enough, it scrolls.
  const shrink = (text, fits, sizes = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.88]) => {
    for (const k of sizes) {
      text.style.setProperty('--k', k);
      if (fits()) return;
    }
  };
  // A page that scrolls can be reached with the keyboard.
  const reach = (page) => {
    if (page.scrollHeight > page.clientHeight + 1) page.tabIndex = 0;
    else page.removeAttribute('tabindex');
  };
  const VIEW = {
    home() {
      // the brief biography, with the portrait above the name
      leave(places);
      page = [0, 0, W, H];
      const bio = viewOf(now),
        words = $('.words', bio);
      bio.style.setProperty('--k', 1);
      const size = parseFloat(getComputedStyle(words).fontSize), // smaller where the window is low, but always readable
        sizes = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6].filter((k) => k * size > 13.6);
      shrink(bio, () => bio.scrollHeight <= bio.clientHeight + 1, [...sizes, 0.9]);
      reach(bio);
    },
    projects() {
      // the line of years: projects above it, courses below
      const YEARS = 33, // so high are the years below the line, with some room
        top = clamp(H * 0.03, 12, 40),
        low = caption.offsetHeight,
        side = Math.max(34, W * 0.037),
        unit = (W - 2 * side) / (places.length - 1),
        large = clamp(H * 0.0195, 13, 24),
        wordP = longest(projects),
        wordC = longest(courses);
      // with courses of this size, as many rows of projects as make these largest
      const sizes = (wish) => {
        const each = (W - 16) / courses.length, // the courses stand side by side
          dc = Math.min(wish, each - 24),
          along = Math.min(each - 8, Math.max(wordC * large + 4, dc * 1.24)),
          line = H - low - YEARS - dc * 1.18 - Math.max(...courses.map((p) => label(p, along, large))),
          room = line - 22 - top;
        let best = { d: 0 };
        for (const rows of [1, 2, 3, 4]) {
          const k = (0.92 * rows) / (projects.length - 1),
            full = (k * (W - 30)) / (1 + k);
          let w = full / 0.92 - 7,
            d = 0,
            fs = 0,
            tall = 0;
          for (let n = 0; n < 3; n++) {
            fs = clamp(w / wordP, 10, large);
            tall = Math.max(...projects.map((p) => label(p, w, fs)));
            d = Math.min((room / rows - tall - 10) / 1.04, full, 400); // some room stays for the one that is chosen
            w = Math.min(w, (rows * (W - 2 * (d * 0.54 + 47))) / (projects.length - 1) - 3); // no name is wider than the way to the next one
          }
          if (w > 76 && d > best.d * 1.05) best = { d, rows, w, fs, tall };
        }
        return { ...best, dc, along, line, room };
      };
      let best = sizes(clamp(H * 0.125, 54, 170));
      for (const k of [0.14, 0.155, 0.17, 0.185]) {
        const more = sizes(H * k); // the courses take the room that the projects cannot use
        if (more.d > 60 && more.d > best.d * 0.99) best = more;
      }
      if (W < H * 1.15 || best.d < 60 || H < 430) {
        grid(places, { x: 4, y: top, w: W - 8, h: H - top - low - 3 }, true);
        Object.assign(all.to, { o: 0, line: 1, thick: H > 700 ? 8 : 6, ring: 0 });
        return;
      }
      scene.classList.remove('snake');
      const { d, rows, w, fs, tall, dc, along, line, room } = best,
        pitch = Math.min(room / rows, d + tall + clamp(H * 0.05, 34, 70)),
        edge = Math.max(
          d * 0.54 + 47, // the first and the last one can give way, too
          ...[projects[0], projects[projects.length - 1]].map((p) => Math.min(w, p.long * fs) / 2 + 6),
        ),
        above = {
          x: 6,
          y: top - 4,
          w: W - 12,
          h: line - 16 - top,
          swell: Math.max(clamp(d * 1.45, 150, 290), d * 1.25),
        },
        below = { x: 6, y: line + 12, w: W - 12, h: H - low - line - 8, swell: dc * 1.36 };
      nameSize(w, fs);
      projects.forEach((p, j) => {
        goal(p, {
          x: edge + (j * (W - 2 * edge)) / (projects.length - 1),
          y: line - 24 - tall - d / 2 - (j % rows) * pitch,
          d,
          o: 1,
          n: 1,
          px: side + p.i * unit,
          py: line,
          zone: above,
        });
        still(p, d);
      });
      // the courses stand below their dates and move apart where these are close together
      const at = courses.map((p) => side + p.i * unit),
        ends = [Math.max(dc, along) / 2 + 8, W - Math.max(dc, along) / 2 - 8],
        far = Math.max(dc + 22, along + 8);
      for (let n = 0; n < 60; n++) {
        for (let j = 1; j < at.length; j++) {
          const over = far - (at[j] - at[j - 1]);
          if (over > 0) {
            at[j] += over / 2;
            at[j - 1] -= over / 2;
          }
        }
        at.forEach((x, j) => (at[j] = clamp(x, ...ends)));
      }
      courses.forEach((p, j) => {
        goal(p, {
          x: at[j],
          y: line + YEARS + dc * 0.55,
          d: dc,
          o: 1,
          n: 1,
          px: side + p.i * unit,
          py: line,
          zone: below,
          wide: along / NW,
        });
        still(p, dc);
      });
      // a year stands below its first place and moves until no gold line crosses it
      const cuts = courses.map(({ rest: q }) => {
        const k = (q.x - q.px) / (q.y - q.py);
        return [q.px + Math.min(k * 9, k * 32), q.px + Math.max(k * 9, k * 32)];
      });
      let free = 3;
      for (const p of places) {
        if (!p.year) continue;
        const width = p.year.offsetWidth,
          clear = (x) => x > free && cuts.every(([a, b]) => b < x - 4 || a > x + width + 4);
        let x = p.rest.px - width / 2;
        for (let far = 0; far < 60 && !clear(x); far += 2)
          for (const way of [1, -1]) if (!clear(x)) x = p.rest.px - width / 2 + way * far;
        if (!clear(x)) x = Math.max(p.rest.px - width / 2, free + 1); // then the gold line stops at it
        Object.assign(p.rest, { mx: x - p.rest.px, my: 21 });
        free = x + width + 7;
      }
      Object.assign(all.to, { o: 1, line: 1, thick: 9, ring: 7 });
    },
    teaching() {
      leave(projects);
      grid(courses, { x: W * 0.02, y: 10, w: W * 0.96, h: H - caption.offsetHeight - 10 });
    },
    item() {
      // one picture, large, and beside or below it what it is about
      leave(places);
      scene.classList.remove('snake');
      const p = now.place,
        text = $('.brief', viewOf(now)),
        tall = strip(),
        h = H - tall,
        side = clamp(W * 0.035, 16, 60),
        beside = W > h * 1.1;
      let d = Math.min(h * 0.82, W * 0.38, Math.max(620, h * 0.62)),
        gap = clamp(W * 0.045, 24, 80);
      const wide = beside ? Math.min(W - d - gap - 2 * side, Math.max(640, W * 0.4)) : Math.min(W - 2 * side, 560);
      Object.assign(text.style, { width: wide + 'px', maxHeight: '' });
      shrink(text, () => text.offsetHeight <= h - (beside ? 16 : clamp(h * 0.3, 130, 260))); // below the picture, it leaves that some room
      const high = text.offsetHeight;
      if (!beside) {
        d = clamp(h - high - 44, Math.min(h * 0.26, 150), Math.min(W * 0.76, h * 0.56));
        gap = clamp((h - high - d) * 0.4, 8, 26);
      }
      const x = beside ? (W - d - gap - wide) / 2 + d / 2 : W / 2,
        y = beside ? h / 2 : Math.max(10, (h - d - gap - high) / 2) + d / 2,
        top = beside ? Math.max(8, (h - high) / 2) : y + d / 2 + gap,
        pitch = Math.min((W - 40) / places.length, 78);
      Object.assign(text.style, {
        left: (beside ? x + d / 2 + gap : (W - wide) / 2) + 'px',
        top: top + 'px',
        maxHeight: h - top - 6 + 'px',
        overflow: high > h - top - 6 ? 'auto' : '', // only then, because it would cut the ring of the focus
      });
      const left = beside ? x + d / 2 + gap : (W - wide) / 2;
      page = [left - 4, top - 4, left + wide + 4, Math.min(top + high, h) + 4];
      for (const q of places) {
        q.link.title = q === p ? '' : q.title;
        goal(
          q,
          q === p
            ? { x, y, d, o: 1 }
            : {
                x: W / 2 + (q.i - (places.length - 1) / 2) * pitch,
                y: H - tall / 2,
                d: tall && pitch * 0.72,
                o: tall && 1,
              },
        );
      }
      still(p, d);
      if (d * dense() > 520 || p.pic.cells > 1) wake(p.pic, d);
    },
    text() {
      // all parts of a page have the same letters: a little smaller where that makes everything fit
      leave(places);
      page = [0, 0, W, H];
      const text = $('.page', viewOf(now)),
        parts = $$('section', text),
        open = parts.map((x) => x.hidden),
        whole = () => text.scrollHeight <= text.clientHeight + 1;
      shrink(text, () => {
        const good = parts.length
          ? parts.every((x) => {
              for (const y of parts) y.hidden = x !== y;
              return whole();
            })
          : whole();
        parts.forEach((x, i) => (x.hidden = open[i]));
        return good;
      }, [1, 0.96, 0.92, 0.88, 1]);
      reach(text);
    },
  };

  // ---------- what is chosen makes itself large ----------
  // A picture, its name and its year are one body. The bodies around the chosen one move aside and get a little smaller,
  // and it grows only as far as no picture touches a word or another picture.
  const NEAR = 4; // so close may they come to each other, or as close as they always are
  const lay = (a, x, y, d) => {
    // moves a body and all of its parts
    Object.assign(a, { x, y, d, r: d * a.p.rim });
    letters(a.p, a, d, a.words);
    a.half = Math.max(a.r + 6, ...a.words.map((w) => Math.max(x - w[0], w[2] - x))); // how far it reaches sideways,
    a.top = y - a.r - (a.p.flag ? 9 : 0); // up
    a.low = Math.max(y + a.r, ...a.words.map((w) => w[3])); // and down
  };
  const body = (p) => {
    const a = { p, mx: p.rest.mx, words: [] };
    lay(a, p.rest.x, p.rest.y, p.rest.d);
    return a;
  };
  // The space between two bodies, for each kind of parts, and the way from the first to the second
  const KINDS = 4,
    space = new Float64Array(KINDS),
    wayX = new Float64Array(KINDS),
    wayY = new Float64Array(KINDS);
  const note = (k, gap, x, y) => {
    if (gap >= space[k]) return;
    space[k] = gap;
    wayX[k] = x;
    wayY[k] = y;
  };
  const roundWord = (k, x, y, r, w, turn) => {
    const dx = clamp(x, w[0], w[2]) - x,
      dy = clamp(y, w[1], w[3]) - y,
      l = Math.hypot(dx, dy);
    if (l) note(k, l - r, (turn * dx) / l, (turn * dy) / l);
    else {
      const up = y - w[1],
        down = w[3] - y;
      note(k, -r - Math.min(up, down), 0, up < down ? turn : -turn);
    }
  };
  const between = (a, b) => {
    space.fill(Infinity);
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    note(0, l - a.r - b.r, (b.x - a.x) / l, (b.y - a.y) / l);
    for (const w of b.words) roundWord(1, a.x, a.y, a.r, w, 1);
    for (const v of a.words) {
      roundWord(2, b.x, b.y, b.r, v, -1);
      for (const w of b.words) {
        const x = Math.max(w[0] - v[2], v[0] - w[2]),
          y = Math.max(w[1] - v[3], v[1] - w[3]);
        if (x > y) note(3, x, w[0] + w[2] > v[0] + v[2] ? 1 : -1, 0);
        else note(3, y, 0, w[1] + w[3] > v[1] + v[3] ? 1 : -1);
      }
    }
  };
  const apart = (a, b) => Math.abs(a.x - b.x) > a.half + b.half + NEAR || a.top > b.low + NEAR || b.top > a.low + NEAR;
  // The bodies of a zone, the years that stand on the line in it, and how close each two of them always are
  const census = (zone) => {
    const all = places.filter((p) => p.zone === zone).map(body),
      walls = places
        .filter((p) => p.wall && p.rest.o)
        .map(({ wall: [l, t, r, b], rest: { px, py, mx, my } }) => {
          const w = [px + mx + l, py + my + t, px + mx + r, py + my + b];
          return { x: (w[0] + w[2]) / 2, y: -1e6, r: -1e6, half: (w[2] - w[0]) / 2, top: w[1], low: w[3], words: [w] };
        }),
      need = new Map();
    for (const [i, a] of all.entries())
      for (const b of [...all.slice(i + 1), ...walls]) {
        between(a, b);
        need.set(
          a.p.i * 1000 + (b.p ? b.p.i : 500 + walls.indexOf(b)),
          space.map((gap) => Math.min(NEAR, gap)),
        );
      }
    return { walls, need, found: new Map() };
  };
  // Tries whether there is room for the chosen picture at a size, so far above its own place. If so, returns where every body goes.
  const settle = (f, size, lift) => {
    const z = f.zone,
      { walls, need } = z.census,
      all = places.filter((p) => p.zone === z).map(body),
      me = all.find((a) => a.p === f),
      reach = (size - f.rest.d) / 2, // so far may it move without leaving the pointer
      others = all.filter((a) => a !== me),
      pairs = all.flatMap((a, i) => [
        ...all.slice(i + 1).map((b) => [a, b, need.get(a.p.i * 1000 + b.p.i)]),
        ...walls.map((b, j) => [a, b, need.get(a.p.i * 1000 + 500 + j)]),
      ]);
    const inside = (a) => {
      const { x, y } = a.p.rest,
        half = Math.max(0, ...a.words.map((w) => Math.max(a.x - w[0], w[2] - a.x))) + 3,
        l = Math.max(z.x + a.r, half),
        r = Math.min(z.x + z.w - a.r, W - half),
        t = z.y + a.y - a.top,
        b = z.y + z.h - (a.low - a.y);
      if (a === me) lay(a, clamp(a.x, l, Math.max(l, r)), clamp(a.y, t, Math.max(t, b)), a.d);
      else {
        const near = Math.min(1, Math.max(56, a.p.rest.d * 0.8) / (Math.hypot(a.x - x, a.y - y) || 1)); // nobody goes far
        lay(
          a,
          clamp(mix(x, a.x, near), Math.min(l, x), Math.max(r, x)),
          clamp(mix(y, a.y, near), Math.min(t, y), Math.max(b, y)),
          a.d,
        );
      }
    };
    lay(me, f.rest.x, f.rest.y - lift, size);
    if (me.low - me.top > z.h) return null;
    inside(me);
    const { x: X, y: Y } = me;
    for (let n = 0; n < 80; n++) {
      if (n < 30)
        for (const a of others)
          lay(a, mix(a.x, a.p.rest.x, 0.05), mix(a.y, a.p.rest.y, 0.05), mix(a.d, a.p.rest.d, 0.06));
      let worst = 0;
      for (const [a, b, least] of pairs) {
        if (apart(a, b)) continue;
        between(a, b);
        let k = -1,
          short = 0.05;
        for (let i = 0; i < KINDS; i++)
          if (least[i] - space[i] > short) {
            short = least[i] - space[i];
            k = i;
          }
        if (k < 0) continue;
        worst = Math.max(worst, short);
        // both give way, the chosen one hardly; a picture that is in the way also gets a little smaller
        const ka = !b.p ? 1 : a === me ? 0.12 : b === me ? 0.88 : 0.5,
          x = wayX[k] * short,
          y = wayY[k] * short,
          less = (c, own) => (c !== me && k < 3 && k !== own ? Math.max(c.d - short * 0.22, c.p.rest.d * 0.72) : c.d);
        lay(a, a.x - x * ka, a.y - y * ka, less(a, 2));
        if (b.p) lay(b, b.x + x * (1 - ka), b.y + y * (1 - ka), less(b, 1));
      }
      if (worst < 0.3 && n >= 30) return all.map((a) => [a.p, { x: a.x, y: a.y, d: a.d }]);
      lay(me, clamp(me.x, X - reach, X + reach), clamp(me.y, Y - reach, Y + reach), size);
      for (const a of all) inside(a);
    }
    return null;
  };
  const around = (f) => {
    const { zone: z, rest } = f,
      key = f.i + (byTouch ? 1000 : 0);
    z.census ||= census(z);
    const known = z.census.found.get(key);
    if (known) return known;
    let good = [[f, {}]],
      best = rest.d;
    for (const lift of byTouch ? [0.42, 0.2, 0] : [0]) {
      // a finger lies on the picture, so it goes up if it can
      let low = best,
        high = Math.max(z.swell, rest.d * 1.12);
      for (let n = 0, size = high; n < 6 && high - low > 2; n++, size = (low + high) / 2) {
        const found = settle(f, size, lift * size);
        if (found) {
          good = found;
          low = size;
        } else high = size;
      }
      best = low;
      if (best > rest.d * 1.3) break;
    }
    z.census.found.set(key, good);
    return good;
  };
  // Where the letters stand, seen from their picture, and where the years are. Only the browser knows how it broke the lines.
  const outline = () => {
    const range = document.createRange(),
      ink = (r, x, y) => [r.left - x, r.top - y + r.height * 0.18, r.right - x, r.bottom - y - r.height * 0.09]; // without the space above and below the letters
    for (const p of places) p.name.style.transform = 'none';
    for (const p of places) {
      p.rim = 0.5 + (now.scene === 'teaching' ? 7 : p.course ? 11 : 9) / BEAD;
      p.lines = [];
      p.flag = p.wall = null;
      if (!p.rest.o || !(p.rest.n || nameless)) continue;
      const at = p.name.getBoundingClientRect(),
        walk = document.createTreeWalker(p.name, NodeFilter.SHOW_TEXT);
      while (p.rest.n && walk.nextNode()) {
        range.selectNodeContents(walk.currentNode);
        for (const r of range.getClientRects()) if (r.width > 1) p.lines.push(ink(r, at.left + at.width / 2, at.top));
      }
      if (!p.year || now.scene !== 'projects') continue;
      const w = p.year.offsetWidth,
        h = p.year.offsetHeight / 2;
      if (winding()) p.flag = [-w / 2, -h, w / 2, h];
      else p.wall = [0, -h * 0.7, w, h * 0.7];
    }
    for (const p of places) p.s.put(p.s.now);
  };
  const aim = () => {
    // what was chosen on the way to a view grows when all have landed; else the names would never come
    const f = flying && !calm.matches ? null : focus;
    for (const p of places) Object.assign(p.s.to, p.rest);
    if (f?.zone) for (const [p, at] of around(f)) Object.assign(p.s.to, at);
    for (const p of places) p.el.style.zIndex = p === f ? 5 : '';
  };
  const spread = () => {
    aim();
    stir();
  };
  const plan = () => {
    W = scene.clientWidth;
    H = scene.clientHeight;
    if (!W || !H) return;
    $('.lines').setAttribute('viewBox', `0 0 ${W} ${H}`);
    views.style.setProperty('--strip', '0px');
    page = null;
    nameless = false;
    VIEW[now.scene]();
    for (const { s, rest } of places) if (s.now.o < 0.02) for (const k of ['x', 'y', 'px', 'py']) s.now[k] = rest[k]; // it grows where it belongs
    for (const p of places) p.el.classList.toggle('large', p === now.place);
    outline();
    spread();
  };

  // ---------- the words below ----------
  const say = $('.say'),
    legend = $('.legend'),
    HINT = {
      projects: 'Click a picture to open it',
      teaching: 'Click a picture to see the course',
    };
  let said = '';
  const tell = (title, side, key, text) => {
    const all = [W, H, now.scene, title, side, key, text].join('|');
    if (all === said) return;
    said = all;
    say.hidden = !title;
    legend.hidden = !!title;
    if (!title) {
      $('b', legend).textContent = HINT[now.scene] || '';
      return;
    }
    $('b', say).textContent = title;
    $('i', say).textContent = side;
    $('u', say).textContent = key;
    $('p', say).lastChild.textContent = text;
    shrink(say, () => say.offsetTop >= 0, [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7]); // however long they are, they stay in their own place
  };
  const describe = () => {
    const f = focus;
    if (!f?.zone) return tell();
    const end = Math.round(f.pic.to) === f.pic.rest;
    tell(
      f.title,
      W < 760 ? f.when : `${f.when}, ${f.place}`,
      f.course ? f.key : end ? 'Result' : 'Problem',
      f.course || !end ? f.text : f.result,
    );
  };

  // ---------- the open picture tells its story: first the problem, then the result ----------
  let story = 0;
  const show = (state, x = 0, y = 0) => {
    const p = now.place;
    for (const row of $$('[data-state]', viewOf(now))) row.classList.toggle('now', +row.dataset.state === state);
    pose(p.pic, state, x, y);
  };
  const begin = () => {
    clearTimeout(story);
    const p = now.place;
    if (p.pic.cells < 2) return;
    if (calm.matches) return show(p.pic.rest);
    show(0);
    story = setTimeout(() => show(1), 2800);
  };

  // ========== pointing ==========
  let byTouch = false,
    pressed = null,
    dragged = false,
    seen = false;
  const choose = (f) => {
    if (f === focus) return;
    const old = focus;
    focus = f;
    if (flying === 'in') for (const t of things) t.wait = 0; // whoever points at something need not wait for the rest
    if (old) pose(old.pic, old === now.place ? old.pic.to : old.pic.rest);
    if (f) wake(f.pic);
    describe();
    spread();
  };
  const itemOf = (el) => {
    const li = el?.closest?.('.place');
    return li && places.find((p) => p.el === li);
  };
  const beside = (x, y) => {
    // along the line itself: the nearest place
    if (winding() || now.scene !== 'projects') return null;
    const r = scene.getBoundingClientRect();
    let best = null,
      near = 60;
    for (const p of places) {
      const far = Math.abs(p.rest.px - (x - r.left));
      if (Math.abs(p.rest.py - (y - r.top)) < 26 && far < near) {
        near = far;
        best = p;
      }
    }
    return best;
  };
  const under = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return itemOf(el) || (scene.contains(el) ? beside(x, y) : null);
  };
  // On the left half of a picture is the problem, on the right half the result.
  const lean = (f, x, y) => {
    const r = scene.getBoundingClientRect(),
      t = f.s.to,
      dx = clamp((x - r.left - t.x) / t.d, -0.5, 0.5),
      dy = clamp((y - r.top - t.y) / t.d, -0.5, 0.5),
      state = f.pic.cells > 1 && dx < 0 ? 0 : f.pic.rest;
    if (f === now.place) {
      clearTimeout(story);
      show(state, dx * 2, dy * 2);
    } else pose(f.pic, state, dx * 2, byTouch ? 0.3 : dy * 2);
  };
  const point = (e) => {
    if (now.scene === 'text') return;
    seen = true;
    byTouch = e.pointerType !== 'mouse';
    const f = under(e.clientX, e.clientY);
    if (f) {
      choose(f);
      if (now.scene !== 'item' || f === now.place) lean(f, e.clientX, e.clientY);
      describe();
    } else if (!byTouch || dragged) choose(null);
  };
  scene.addEventListener('pointermove', (e) => {
    if (pressed && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 9) dragged = true;
    if (e.pointerType === 'mouse' || pressed) point(e);
  });
  scene.addEventListener('pointerdown', (e) => {
    pressed = [e.clientX, e.clientY];
    dragged = false;
    if (e.target.hasPointerCapture?.(e.pointerId)) e.target.releasePointerCapture(e.pointerId);
  });
  addEventListener('pointerup', (e) => {
    pressed = null;
    if (e.pointerType !== 'mouse' && dragged)
      setTimeout(() => {
        if (byTouch) choose(null);
      }, 900);
  });
  scene.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') choose(null);
  });
  scene.addEventListener('dragstart', (e) => e.preventDefault());
  // With the keyboard, a picture goes from the problem to the result on its own.
  const play = async (f, wait = 1500) => {
    choose(f);
    if (f.pic.cells < 2 || calm.matches) return;
    pose(f.pic, 0, -0.6, 0.2);
    describe();
    await new Promise((r) => setTimeout(r, wait));
    if (focus !== f || now.scene === 'item') return;
    pose(f.pic, 1, 0.6, 0.2);
    describe();
  };
  scene.addEventListener('focusin', (e) => {
    if (!e.target.matches(':focus-visible')) return;
    seen = true;
    byTouch = false;
    const f = itemOf(e.target);
    if (f?.zone) play(f, 2200);
  });
  scene.addEventListener('focusout', (e) => {
    if (!scene.contains(e.relatedTarget)) choose(null);
  });

  // ========== going somewhere ==========
  const TEXTS = $$('.view.text').map((v) => v.id);
  const parse = () => {
    let h = '';
    try {
      h = decodeURIComponent(location.hash.slice(1));
    } catch {
      // a broken address leads home
    }
    if (h === 'projects' || h === 'teaching') return { scene: h };
    if (TEXTS.includes(h)) return { scene: 'text', text: h };
    if (byId[h]) return { scene: 'item', place: byId[h] };
    return { scene: 'home' };
  };
  scene.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const pulled = dragged && e.detail; // Enter is a click, too, but nobody drags with it
    dragged = false;
    if (pulled) {
      e.preventDefault();
      return;
    }
    const f = itemOf(e.target) || (e.target.closest('a') ? null : under(e.clientX, e.clientY));
    if (!f) return;
    e.preventDefault();
    location.hash = f.id;
  });

  const bar = { tabs: $$('.tabs a'), here: $('.here'), prev: $('.here .prev'), next: $('.here .next') };
  const signs = () => {
    const p = now.place,
      name = now.text || (p ? (p.course ? 'teaching' : 'projects') : now.scene);
    for (const a of bar.tabs)
      if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    bar.here.hidden = !p;
    if (!p) return;
    $('b', bar.here).textContent = p.name.firstChild.data;
    $('span', bar.here).textContent = innerWidth < 760 ? p.when.match(/\d{4}/g).join(' to ') : p.when; // on a phone the years are enough
    for (const [a, to, word] of [
      [bar.prev, places[p.i - 1], 'Previous'],
      [bar.next, places[p.i + 1], 'Next'],
    ])
      if (to) {
        a.href = '#' + to.id;
        a.setAttribute('aria-label', `${word}: ${to.title}`);
        a.title = to.title;
      } else for (const x of ['href', 'title', 'aria-label']) a.removeAttribute(x);
  };

  const title = document.title,
    viewOf = ({ scene: kind, text, place }) => document.getElementById(text || place?.id || kind);
  const titleOf = ({ scene: kind, text, place }) => {
    if (kind === 'home') return title;
    const name = place ? place.title : text ? $('h2', viewOf(now)).textContent : kind[0].toUpperCase() + kind.slice(1);
    return `${name} · ${title}`;
  };
  // The focus follows the visitor. What is still fading in takes it a moment later, unless somebody was faster.
  let landing = 0;
  const land = (e, how) => {
    const mine = ++landing,
      from = document.activeElement;
    const trial = (until) => {
      if (mine !== landing || ![from, document.body].includes(document.activeElement)) return;
      e.focus({ preventScroll: true, ...how });
      if (document.activeElement !== e && performance.now() < until) requestAnimationFrame(() => trial(until));
    };
    const start = () => trial(performance.now() + 900);
    // At the end of loading the browser goes to the address itself and would take the focus away again.
    if (document.readyState === 'complete') start();
    else addEventListener('load', () => setTimeout(start), { once: true });
  };
  // One level up: from an open page to where it was opened, and from everything else to the first page
  let from = ''; // the pictures, or the text with a link to this project; '' if there is none
  const up = () => {
    const p = now.place;
    if (!p) return (now.text && from) || 'home';
    return from || (p.course ? 'teaching' : 'projects');
  };
  const settleOn = (was, first) => {
    if (was.text && now.place) from = was.text;
    else if (was.place && now.text && TEXTS.includes(from)) from = '';
    else if (!first && !was.text && !was.place) from = was.scene;
    from = history.state?.from ?? from; // the way back, or loading the page again
    try {
      history.replaceState({ from }, '');
    } catch {
      // Safari allows only so many of them; then this page forgets it when it is loaded again
    }
    opened = performance.now();
  };
  const go = (first) => {
    const was = now,
      old = $('.view.on');
    focus = null;
    byTouch = false;
    clearTimeout(story);
    for (const p of places) if (p.pic.to !== p.pic.rest || p.pic.toX) pose(p.pic, p.pic.rest);
    now = parse();
    const el = viewOf(now);
    scene.dataset.scene = now.scene;
    scene.classList.toggle('quiet', !!el);
    scene.inert = now.scene === 'text' || now.scene === 'home';
    tell();
    signs();
    if (el !== old) {
      old?.classList.remove('on');
      if (el) {
        el.classList.add('used'); // only now it loads its photos
        void el.offsetWidth; // so that it can still fade in
        el.classList.add('on');
      }
    }
    if (now.scene !== was.scene) fly('on');
    views.parentNode.classList.toggle('pictures', !scene.inert);
    plan();
    if (first) arrive();
    if (!scene.inert) stock();
    if (now.scene === 'projects' && !drawn) entrance();
    if (now.place || now.text) settleOn(was, first);
    if (now.place) begin();
    document.title = titleOf(now);
    if (el && !(first && now.scene === 'home')) land($('h1, h2', el));
    else if (was.place && !document.activeElement.closest('.bar')) land(was.place.link, { focusVisible: false }); // where the visitor came from
  };
  addEventListener('hashchange', () => go());

  // ---------- a click beside an open page closes it ----------
  // Beside it is all that is not paper, a word, a picture or something to click, and not right next to something to click.
  const AROUND = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => [x * 8, y * 8]));
  const onText = (el, x, y) => {
    // the words of a project stand on the ground itself
    const range = document.createRange(),
      walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT),
      block = [Infinity, Infinity, -Infinity, -Infinity];
    while (walk.nextNode()) {
      range.selectNodeContents(walk.currentNode);
      for (const r of range.getClientRects()) {
        block[0] = Math.min(block[0], r.left);
        block[1] = Math.min(block[1], r.top);
        block[2] = Math.max(block[2], r.right);
        block[3] = Math.max(block[3], r.bottom);
      }
    }
    return far(x, y, block) < 8;
  };
  const aside = ({ clientX: x, clientY: y }) => {
    const el = document.elementFromPoint(x, y); // on a phone, the browser itself may name something close to it
    if ((!now.text && !now.place) || !el || el.closest('.page, [data-state]')) return false;
    if (AROUND.some(([a, b]) => document.elementFromPoint(x + a, y + b)?.closest('a[href], button'))) return false;
    const text = el.closest('.brief');
    return !text || !onText(text, x, y);
  };
  let opened = 0, // when the page came
    held = null; // where the finger or the button went down, if that was beside the page
  for (const part of $$('.bar, .room')) {
    part.addEventListener('pointerdown', (e) => {
      const twice = performance.now() - opened < 500; // the second half of a double click that opened the page
      held = !e.button && !twice && aside(e) ? [e.clientX, e.clientY] : null;
    });
    part.addEventListener('click', (e) => {
      if (held && !e.target.closest('a[href], button, summary')) location.hash = up();
      held = null;
    });
  }
  for (const end of ['pointerup', 'pointercancel'])
    addEventListener(end, (e) => {
      if (held && Math.hypot(e.clientX - held[0], e.clientY - held[1]) > 9) held = null; // it was pulled
    });

  addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || photo.open) return;
    const turn = { ArrowRight: 1, ArrowLeft: -1 }[e.key],
      dir = turn || { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') location.hash = up();
    else if (now.scene === 'item') {
      const a = turn && (turn > 0 ? bar.next : bar.prev);
      if (a && a.hasAttribute('href')) {
        e.preventDefault();
        a.click();
      }
    } else if (dir && !scene.inert) {
      const list = places.filter((p) => p.zone),
        i = list.indexOf(focus || itemOf(document.activeElement)),
        to = list[i < 0 ? 0 : clamp(i + dir, 0, list.length - 1)];
      e.preventDefault();
      to.link.focus({ focusVisible: true });
    }
  });

  // ========== the text pages: one part at a time ==========
  for (const p of projects) {
    const view = viewOf({ place: p });
    p.result = $('[data-state="1"] dd', view).textContent;
    for (const row of $$('[data-state]', view)) {
      const tellIt = () => {
        clearTimeout(story);
        show(+row.dataset.state);
      };
      row.addEventListener('click', tellIt);
      row.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse' && e.movementX + e.movementY) tellIt();
      });
    }
  }
  const make = (tag, set, ...inside) => {
    const e = Object.assign(document.createElement(tag), set);
    e.append(...inside);
    return e;
  };
  for (const page of $$('.view.text .page')) {
    for (const a of $$('a[href]', page)) {
      const to = a.getAttribute('href');
      if (/^https?:/.test(to)) {
        a.target = '_blank';
        a.rel = 'noopener';
      } else if (TEXTS.includes(to.replace(/^.*\//, ''))) a.setAttribute('href', '#' + to.replace(/^.*\//, ''));
    }
    // a line followed by a list becomes a line that opens the list
    for (const p of $$('p + ul', page).map((ul) => ul.previousElementSibling))
      if ($('strong:first-child', p) && $('em:last-child', p)) {
        const list = p.nextElementSibling,
          job = make('details', { name: page.parentNode.id }, make('summary', {}, ...p.childNodes), list);
        p.replaceWith(job);
      }
    const heads = $$('h3', page);
    if (heads.length < 3) continue;
    const chips = make('div', { className: 'chips' });
    const parts = heads.map((h) => {
      const part = make('section', {});
      let e = h.nextElementSibling;
      while (e && !e.matches('h3')) {
        const next = e.nextElementSibling;
        part.append(e);
        e = next;
      }
      const chip = make('button', { type: 'button' }, h.textContent);
      chip.addEventListener('click', () => pick(part));
      chips.append(chip);
      h.replaceWith(part);
      part.setAttribute('aria-label', h.textContent);
      return part;
    });
    const pick = (part) => {
      parts.forEach((x, i) => {
        x.hidden = x !== part;
        chips.children[i].setAttribute('aria-pressed', x === part);
      });
      page.scrollTop = 0;
      reach(page);
    };
    page.addEventListener('toggle', () => reach(page), true); // a job that opens
    parts[0].before(chips);
    pick(parts[0]);
  }
  // a paper leads to its project
  for (const p of projects)
    for (const a of $$('.go a', viewOf({ place: p })))
      for (const paper of $$('#publications li a, #publications p a'))
        if (paper.href === a.href && !$('.seen', paper.parentNode))
          paper.parentNode.append(make('a', { className: 'seen', href: '#' + p.id }, p.name.firstChild.data));
  // a photo opens large
  const photo = $('.photo');
  for (const im of $$('.shots img')) {
    const b = make('button', { type: 'button' });
    b.setAttribute('aria-label', `Enlarge: ${im.alt}`);
    im.replaceWith(b);
    b.append(im);
    b.addEventListener('click', () => {
      const large = $('img', photo);
      large.src = im.src;
      large.alt = im.alt;
      $('p', photo).textContent = b.nextElementSibling?.textContent || '';
      photo.showModal();
    });
  }
  photo.addEventListener('click', (e) => {
    if (e.target !== $('p', photo)) photo.close();
  });

  // ========== the first time at the projects: the line draws itself ==========
  let drawn = false;
  const entrance = () => {
    drawn = true;
    if (calm.matches || document.hidden) return;
    arrive();
    fly('in');
    const t0 = performance.now(),
      wide = !winding();
    for (const p of places) {
      const n = p.s.now;
      Object.assign(n, { x: n.px, y: n.py, d: 0, o: 0, n: 0 });
      p.s.wait = t0 + 160 + p.i * 62;
      p.s.put(n);
    }
    all.now.o = 0;
    all.wait = t0 + 500;
    all.put(all.now);
    trace();
    const long = pen.white.getTotalLength();
    pen.white.animate([{ strokeDasharray: `0 ${long}` }, { strokeDasharray: `${long} ${long}` }], {
      duration: 1500,
      easing: 'cubic-bezier(.4,.1,.4,1)',
    });
    stir();
    setTimeout(async () => {
      for (const id of wide ? ['parahist', 'hidvfs', 'vehicle-health'] : ['parahist', 'hidvfs']) {
        if (seen || now.scene !== 'projects' || document.hidden) return;
        await play(byId[id], 1700);
        await new Promise((r) => setTimeout(r, 1700));
        if (!seen && focus === byId[id]) choose(null);
      }
    }, 2800);
  };
  // With a mouse, a picture should move at once, so all of them are fetched ahead. Phones load one when it is needed.
  let stocked = false;
  const stock = async () => {
    if (stocked || navigator.connection?.saveData || !matchMedia('(hover: hover)').matches) return;
    stocked = true;
    await new Promise((r) => setTimeout(r, 3000));
    for (const p of places) {
      if (document.hidden) return;
      await image(p.box.dataset.sheet).catch(() => {});
    }
  };
  measure();
  go(true);
  new ResizeObserver(() => {
    if (scene.clientWidth === W && scene.clientHeight === H) return;
    plan();
    describe();
    arrive();
  }).observe(scene);
  document.fonts?.ready.then(() => {
    measure();
    plan();
  });
}
