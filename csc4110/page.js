{
  const $ = (q, e = document) => e.querySelector(q),
    $$ = (q, e = document) => [...e.querySelectorAll(q)];
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v)),
    mix = (a, b, t) => a + (b - a) * t;
  const calm = matchMedia('(prefers-reduced-motion: reduce)'),
    scene = $('#semester'),
    layer = $('.deck');
  const BEAD = 240,
    INSET = 0.07, // a picture's natural size, and its margin inside the circle
    BLEED = -0.035; // a photo reaches beyond the circle, so that it can lean

  // ========== the 3D pictures ==========
  // pics/<id>.webp   every state of a picture side by side, and below each state its depth map (white = near)
  // pics/<id>-s.webp the state shown at rest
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
        [d.colour[i], d.colour[j], d.depth[i], d.depth[j]].forEach((k, n) => {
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
          d.pen.drawImage(d.colour[k], at + d.x * size * 0.02, at + d.y * size * 0.02, size, size);
        }
    },
  });
  let paint;
  const pictures = [],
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
  // s is the state it shows (2.5 = halfway between the third and the fourth), to is where it is going; x and y are how far it leans.
  const picture = (box, inset) => {
    const { sheet, cells, rest } = box.dataset,
      d = {
        box,
        sheet,
        cells: +cells,
        rest: +rest,
        inset,
        size: 0,
        s: +rest,
        to: +rest,
        v: 0,
        x: 0,
        y: 0,
        toX: 0,
        toY: 0,
        colour: [],
        depth: [],
      };
    pictures.push(d);
    return d;
  };
  const desk = document.createElement('canvas'),
    cutter = desk.getContext('2d');
  const cut = (im, cell, k, row, px) => {
    const grey = row === 1;
    desk.width = desk.height = px;
    cutter.imageSmoothingQuality = 'high';
    cutter.drawImage(im, k * cell, row * cell, cell, cell, 0, 0, px, px);
    return paint.texture(desk, grey);
  };
  const forget = (d) => {
    for (const list of [d.colour, d.depth]) {
      list.forEach((t) => t && paint.free(t));
      list.length = 0;
    }
    turning.delete(d);
    d.cv?.remove();
    d.cv = d.ready = null;
    d.s = d.to = d.rest;
    d.v = d.x = d.y = d.toX = d.toY = 0;
  };
  const turning = new Set();
  let spinning = false,
    before = 0;
  const draw = (d) => {
    if (!d.cv) return;
    const s = clamp(d.s, 0, d.cells - 1),
      i = Math.floor(s),
      w = d.cv.width,
      at = Math.round(w * d.inset);
    paint.draw(d, w, i, Math.min(i + 1, d.cells - 1), s - i, at, w - 2 * at);
    d.cv.style.visibility = '';
  };
  const wake = (d) => {
    if (d.ready) return d.ready;
    const mine = image(d.sheet)
      .then((im) => {
        if (d.ready !== mine) return;
        const hex = getComputedStyle(d.box).getPropertyValue('--g').trim(),
          full = hex.length < 5 ? hex.replace(/[^#]/g, '$&$&') : hex,
          cell = im.naturalWidth / d.cells,
          wide = Math.max(d.size, d.box.clientWidth || BEAD),
          px = Math.round(Math.min(cell, wide * clamp(devicePixelRatio, 1.3, 2)));
        d.ground = [1, 3, 5].map((k) => parseInt(full.slice(k, k + 2), 16) / 255);
        for (let k = 0; k < d.cells; k++) {
          d.colour[k] = cut(im, cell, k, 0, px);
          d.depth[k] = cut(im, cell, k, 1, px);
        }
        d.cv = document.createElement('canvas');
        d.cv.width = d.cv.height = px;
        d.cv.setAttribute('aria-hidden', 'true');
        d.cv.style.visibility = 'hidden';
        d.pen = d.cv.getContext('2d', { alpha: false });
        d.box.append(d.cv);
      })
      .catch((e) => {
        if (d.ready !== mine) return;
        d.ready = null;
        if (e.name === 'SecurityError') {
          flatten();
          return wake(d);
        }
      }); // e.g. the page was opened from a disk
    return (d.ready = mine);
  };
  const turn = (now) => {
    const dt = clamp((now - before) / 1000, 0.001, 0.05),
      ease = 1 - Math.exp(-dt * 9);
    before = now;
    for (const d of turning) {
      d.v += ((d.to - d.s) * 150 - d.v * 21) * dt;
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
    FINE = new Set(['o', 'n', 'k', 'b', 'r', 'w', 'a', 'sx', 'sy', 'tx', 'team']);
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
    if (flying && layer.hidden && [...discs, ...books].every((p) => landed(p, now))) {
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

  // ---------- the pictures: the places on the line, and the projects ----------
  let W = 0,
    H = 0,
    NW = 90,
    FS = 13, // the width and size of the names
    nameless = false; // where a window is too low for names, the pictures stand without them: whoever points at one reads its name below
  const SIGN = 0.37, // the signs stand this far from the middle, sideways and down, and are larger on a larger picture
    sign = (d) => clamp(d / 92, 0.45, 1.5),
    below = (d) => d * 0.54 + 4, // the name begins this far below the middle
    above = (d) => -d / 2 - (nameless ? 13 : 3); // and a month stands this far above it where the line winds
  const sizes = ({ s: { now: n }, most: [a, b, c, m, clear] }) => {
    const d = Math.min(Math.max(n.d, 0), a);
    return [d, Math.min(sign(d) * Math.max(n.r, 0), b), Math.min(sign(d) * Math.max(n.w, 0), c), Math.min(1, m), clear];
  };
  const disc = (el, i) => {
    const box = $('.pic', el),
      name = $('.name', el),
      month = $('.month', el),
      read = $('.mark.read', el),
      work = $('.mark.work', el);
    const p = {
      el,
      i,
      lecture: el.classList.contains('lecture'),
      team: el.classList.contains('team'),
      wide: 1,
      box,
      name,
      month,
      read,
      work,
      id: el.dataset.id,
      deck: el.dataset.deck,
      link: $('.bead', el),
      file: $('.bead', el).getAttribute('href'),
      title: el.dataset.title,
      dates: el.dataset.dates,
      text: el.dataset.text,
      ideas: JSON.parse(el.dataset.ideas || '[]'),
      tasks: JSON.parse(el.dataset.tasks || '[]'),
      handout: el.dataset.handout,
      zone: null, // where it may grow, and how far
      lines: [], // where the letters of its name are, seen from the middle of the name's upper edge
      flag: null, // where its month is, seen from its middle, if it moves with the picture
      wall: null, // and if it stands on the line
      most: [Infinity, Infinity, Infinity, 1, 1], // how large the picture, its two signs and its month may be right now, and how clear its name
      drawn: [0, 0, 0, 1, 1], // and how they are
      fade: 1, // how clear its name is while a picture passes it
      assigned: read && !read.classList.contains('more'),
    };
    p.pic = picture(box, p.team ? BLEED : INSET);
    p.s = thing({ x: 0, y: 0, d: 0, o: 0, n: 0, k: 0, b: 0, r: 0, w: 0, px: 0, py: 0, tx: 1, mx: 0, my: 0 }, (n) => {
      el.style.transform = `translate(${n.x}px,${n.y}px)`;
      el.style.opacity = clamp(n.o);
      el.style.visibility = n.o < 0.02 ? 'hidden' : '';
      const size = Math.max(n.d, 0),
        [d, r, w, m, clear] = (p.drawn = sizes(p)),
        c = d * SIGN;
      box.style.transform = `scale(${d / BEAD})`;
      name.style.transform = `translate(${mix(mix((-NW * p.wide) / 2, 1, n.k), size / 2 + 13, n.b)}px,${mix(below(size), -FS * 1.15, n.b)}px) rotate(${n.k * 48}deg)`;
      name.style.opacity = clamp(n.n) * clear;
      if (read) read.style.transform = `translate(${-c}px,${c}px) scale(${r})`;
      if (work) work.style.transform = `translate(${c}px,${c}px) scale(${w})`;
      if (month)
        month.style.transform = main()
          ? `translate(${n.px - n.x + n.mx}px,${n.py - n.y + n.my}px) translate(0,-50%)`
          : `translate(${n.mx}px,${above(size)}px) translate(-50%,-50%) scale(${m})`;
    });
    return p;
  };
  const places = $$('.places .place').map(disc),
    teams = $$('.teams .place').map(disc),
    discs = [...places, ...teams],
    byId = { __proto__: null, ...Object.fromEntries(discs.map((p) => [p.id, p])) },
    lectures = places.filter((p) => p.lecture),
    stops = places.filter((p) => !p.lecture);
  const main = () => !scene.classList.contains('snake');
  const TURN = (64 * Math.PI) / 180, // a book turns so far, seen from this distance, and shows its cover
    EYE = 1500,
    COVER = 210;
  const spans = (w, turn) => {
    // how far a book of this width reaches to both sides of its middle when it is turned
    const [c, s] = [Math.cos(turn), Math.sin(turn)],
      seen = (x, z) => (x * EYE) / (EYE - z);
    return [seen((w / 2) * c, (-w / 2) * s), seen((w / 2) * c + COVER * s, (w / 2) * s - COVER * c)];
  };
  const books = $$('.shelf li').map((el, i) => {
    const link = $('.tome', el),
      b = {
        el,
        link,
        i,
        place: byId[el.dataset.id],
        further: link.classList.contains('further'),
        tall: 0.78 + (0.22 * ((i * 7 + 3) % 11)) / 10,
        most: 1, // how far it may be turned right now
        turned: 0, // and how far it is
      };
    b.s = thing({ x: 0, y: 0, sx: 1, sy: 1, a: 0, o: 0 }, (n) => {
      b.turned = clamp(n.a, 0, b.most);
      link.style.transform = `translate(${n.x}px,${n.y}px) perspective(${EYE}px) rotateY(${-b.turned}rad) scale(${n.sx},${n.sy})`;
      el.style.opacity = clamp(n.o);
      el.style.visibility = n.o < 0.02 ? 'hidden' : '';
      el.style.zIndex = n.a > 0.05 || n.sx > 1.02 ? 3 : '';
    });
    b.place.book = b;
    return b;
  });

  // ---------- no picture ever lies on a word ----------
  // Between two views the words are gone, because pictures would cross them; they come back when every picture has landed.
  // The same while a lecture lies on the page: it grows out of its picture over everything, and goes back into it.
  let flying = '';
  const fly = (how) => {
    if (!how && !layer.hidden) return;
    flying = how; // 'in' at the beginning, 'on' from one view to another, '' when all have landed
    scene.classList.toggle('flying', !!how);
    scene.classList.toggle('leaving', how === 'on');
  };
  const landed = ({ s: { now: n, to, wait }, h }, time) =>
    wait <= time &&
    (Math.max(n.o, to.o) < 0.05 ||
      Math.hypot(to.x - n.x, to.y - n.y) + Math.abs(h ? (to.sy - n.sy) * h : to.d - n.d) < 4) &&
    !(Math.abs(to.k - n.k) > 0.01); // and its name has turned
  // Where the letters of a picture's name are when it stands there with this size; where the line winds, its month's too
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
    page = null; // the words of an open project or assignment that stand where pictures still are
  // Whether a picture is in the way of these words: close to them, and closer than where it is going to stay
  const passes = ({ s: { now: n }, rest }) =>
    n.o > 0.05 && far(n.x, n.y, page) < Math.min(n.d * 0.54, rest.o ? far(rest.x, rest.y, page) - 4 : Infinity);
  const hush = () => {
    const wait = (!layer.hidden && !beneath) || (!!page && discs.some(passes));
    if (wait === views.classList.contains('waiting')) return;
    views.classList.toggle('waiting', wait);
    if (!wait) rise($('.view.on'));
  };
  // A page of paper comes up from below, over everything, so nothing that still moves behind it shows between its words.
  const rise = (el) => {
    const paper = el && !calm.matches && $('.open, .note', el);
    if (paper)
      paper.animate([{ transform: `translateY(${H}px)` }, { transform: 'none' }], {
        duration: 420,
        easing: 'cubic-bezier(.2,.9,.3,1)',
      });
  };
  // A book is turned only as far as the next one has made room for its cover.
  const hold = (b) => {
    const { x, a } = b.s.now,
      next = books[b.i + 1];
    b.most = TURN;
    if (a > 0.01 && next && next.at[1] === b.at[1]) {
      const free = next.s.now.x - spans(next.w * next.s.now.sx, next.turned)[0] - x - 2;
      while (b.most > 0 && spans(b.w, Math.min(a, b.most))[1] > free) b.most = Math.min(a, b.most) - 0.02;
    }
    return Math.abs(clamp(a, 0, b.most) - b.turned) > 0.002;
  };
  // Two names may meet while pictures change places: then the one that is not chosen fades until the other has passed.
  const passing = (p) => {
    let clear = 1;
    for (const [q, a, month] of words)
      if (q === p && !month)
        for (const [other, b, sign] of words)
          if (other !== p && (sign || other === large || other.i > p.i))
            clear = Math.min(clear, 1.3 - 0.3 * Math.min(a[2] - b[0], b[2] - a[0], a[3] - b[1], b[3] - a[1]));
    return clamp(clear);
  };
  const written = () => {
    // every word that stands on the scene right now
    const list = [];
    for (const p of flying ? [] : discs) {
      const n = p.s.now;
      if (n.o < 0.03 || (n.n < 0.03 && !nameless) || n.k > 0.01) continue;
      for (const [i, w] of letters(p, n, n.d).entries()) list.push([p, w, i >= p.lines.length]);
      if (p.wall) {
        const x = n.px + n.mx,
          y = n.py + n.my,
          [l, t, r, b] = p.wall;
        list.push([p, [x + l, y + t, x + r, y + b], true]);
      }
    }
    return list;
  };
  // How large a picture, its signs and its month may be right now, so that they touch no word of another picture
  const bound = (p) => {
    const n = p.s.now,
      full = n.d * p.rim,
      others = words.filter(([q]) => q !== p),
      room = (x, y) => Math.max(Math.min(...others.map(([, w]) => far(x, y, w))) - 1, 0);
    p.most = [Infinity, Infinity, Infinity, 1, 1];
    if (n.o < 0.03 || !words.length) return;
    // a picture may have to pass a name: then it gets no smaller than half, and the name fades until it is past
    if (full > 1)
      for (const [q, w, month] of others) {
        const free = Math.max(far(n.x, n.y, w) - 1, 0);
        p.most[0] = Math.min(p.most[0], Math.max(free, month ? 0 : full / 2) / p.rim);
        if (!month) q.fade = Math.min(q.fade, (free / full - 0.5) / 0.15);
      }
    const c = sizes(p)[0] * SIGN;
    if (p.read && n.r > 0.01) p.most[1] = room(n.x - c, n.y + c) / 17;
    if (p.work && n.w > 0.01) p.most[2] = room(n.x + c, n.y + c) / 17;
    if (p.flag && (n.n > 0.03 || nameless)) {
      const [x, y, [, , wide, high]] = [n.x + n.mx, n.y + above(n.d), p.flag];
      for (const [, [l, t, r, b]] of others)
        p.most[3] = Math.min(p.most[3], Math.max((l - x) / wide, (x - r) / wide, (t - y) / high, (y - b) / high, 0));
    }
  };
  // In every frame, a picture and its signs stay smaller than the way to the next word. Returns what has to be drawn anew.
  const limit = () => {
    words = written();
    hush();
    const anew = books.filter((b) => b.s.now.o > 0.02 && hold(b));
    for (const p of discs) p.fade = 1;
    for (const p of discs) bound(p);
    return anew.concat(
      discs.filter((p) => {
        if (words.length) p.most[4] = Math.min(clamp(p.fade), p === large ? 1 : passing(p));
        return sizes(p).some((v, i) => Math.abs(v - p.drawn[i]) > (i ? 0.002 : 0.05));
      }),
    );
  };

  // ---------- the drawn lines ----------
  const pen = Object.fromEntries($$('.lines path').map((p) => [p.getAttribute('class').replace('team ', ''), p]));
  const all = thing({ gap: 4, team: 0, o: 0, thick: 8, ring: 7 }, (n) => {
    pen.string.style.opacity = clamp(n.o) * 0.75;
    pen.ring.style.opacity = pen.tie.style.opacity = clamp(n.o);
    for (const k of ['t0', 't1', 't2']) pen[k].style.strokeOpacity = clamp(n.team);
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
  let shifts = 0; // how often anything has moved
  const trace = () => {
    shifts++;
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
        if (p.lecture) string += a;
        else tie += a;
        if (r > 0.5)
          ring += `M${f1(px - r)} ${f1(py)}a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0`;
      }
    }
    white += `L${f1(q.px + q.tx * ((q.tx > 0 ? W - q.px : q.px) + 30))} ${f1(q.py)}`;
    pen.white.setAttribute('d', white);
    pen.string.setAttribute('d', string || 'M0 0');
    pen.ring.setAttribute('d', ring || 'M0 0');
    pen.tie.setAttribute('d', tie || 'M0 0');
    if (all.now.team >= 0.01) traceTeams();
  };
  const traceTeams = () => {
    // twelve lines between every two project meetings
    const d = ['', '', ''],
      g = all.now.gap;
    for (let s = 0; s < 3; s++) {
      const { x: ax, y: ay } = stops[s].s.now,
        { x: bx, y: by } = stops[s + 1].s.now,
        c = Math.min((bx - ax) * 0.22, 26 + g * 2.6),
        P = (x, y) => `${f1(x)} ${f1(y)}`;
      for (let j = 0; j < 12; j++) {
        const o = (j - 5.5) * g;
        d[j % 3] +=
          `M${P(ax, ay)}C${P(ax + c * 1.1, ay)} ${P(ax + c * 0.7, ay + o)} ${P(ax + c * 1.8, ay + o)}L${P(bx - c * 1.8, by + o)}C${P(bx - c * 0.7, by + o)} ${P(bx - c * 1.1, by)} ${P(bx, by)}`;
      }
    }
    d.forEach((x, k) => pen['t' + k].setAttribute('d', x));
  };

  // ========== the views ==========
  // Each view says where every picture, book and photo belongs; the springs take them there.
  let now = { scene: 'home' },
    focus = null, // what somebody points at
    large = null, // and what has made itself large, a moment later
    widths = {};
  const intro = $('.intro'),
    caption = $('.caption'),
    views = $('.views');
  // Words are given as their widths at 1 px. How many lines they need if a line may be so long, how high these are at
  // a size (too high if a word is longer than a line), and the largest size that fits; 0 if none does.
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
  const high = (words, along, s) => (Math.max(...words) * s > along ? 1e4 : lines(words, along / s) * s * 1.1);
  const little = (fs) => Math.max(fs * 0.82, 9); // the letters of a date below a name of this size, as in page.css
  const fit = (most, fits) => {
    for (let s = most; s >= 6.5; s -= 0.5) if (fits(s)) return s;
    return 0;
  };
  const measure = () => {
    // widths of the names at 1 px, for choosing a size that fits
    const c = cutter;
    const wide = (t, weight = 800) => {
      c.font = `${weight} 100px Nunito, sans-serif`;
      return c.measureText(t).width / 100;
    };
    const kinds = { a: places, b: lectures, team: teams };
    for (const kind in kinds) {
      const part = kind === 'b' ? 'b' : 'a',
        list = kinds[kind].map((p) => {
          const t = $('.' + part, p.name).textContent;
          p[part] = wide(t);
          return t;
        });
      widths[kind] = {
        word: Math.max(...list.flatMap((t) => t.split(' ')).map((t) => wide(t))),
        line: Math.max(...list.map((t) => wide(t))),
      };
    }
    const split = (el, weight) =>
      [...el.childNodes].flatMap((n) => (n.data || '').split(/ |(?<=-)/).filter(Boolean)).map((t) => wide(t, weight));
    for (const t of teams) t.words = split($('.a', t.name));
    for (const b of books) {
      b.spine = [split($('.spine b', b.link), 900), split($('.spine span', b.link), 700)];
      b.front = [split($('.front b', b.link), 900), split($('.front span', b.link), 700)];
    }
  };
  const nameSize = (width, kind = 'a', most = 16) => {
    NW = Math.round(width);
    const fs = clamp(width / widths[kind].word, 9, most);
    FS = fs;
    scene.style.setProperty('--nw', NW + 'px');
    scene.style.setProperty('--fs', fs.toFixed(1) + 'px');
    return { fs, lines: Math.min(3, Math.ceil(((widths[kind].line * fs) / width) * 1.12)) };
  };
  const goal = (p, v) => {
    const wide = v.wide || 1;
    if (p.wide !== wide) {
      p.wide = wide;
      p.el.style.setProperty('--wide', wide);
    }
    delete v.wide;
    p.zone = v.zone || null;
    delete v.zone;
    p.rest = { x: 0, y: 0, d: 0, o: 0, n: 0, k: 0, b: 0, r: 0, w: 0, tx: 1, mx: 0, my: 0, ...v };
    p.rest.px = v.px ?? p.rest.x;
    p.rest.py = v.py ?? p.rest.y;
  };
  const hideRest = (list) => {
    let q;
    for (const p of places)
      if (!list.includes(p)) {
        const from = q || list[0];
        goal(p, {
          x: from.rest.x,
          y: from.rest.y,
          px: from.rest.px,
          py: from.rest.py,
          tx: from.rest.tx,
        });
      } else q = p;
  };
  const noBooks = () => {
    for (const b of books)
      b.rest = {
        ...b.s.to,
        a: 0,
        o: 0,
        ...(now.scene === 'home' && b.place.rest ? { x: b.place.rest.x, y: b.place.rest.y, sx: 0.3, sy: 0.1 } : {}),
      };
  };
  const noTeams = () => {
    for (const t of teams) goal(t, { ...t.s.to, d: 0, o: 0, n: 0 }); // each waits where it was
  };
  const noLine = () => {
    // the line and all that stands on it leave downwards
    for (const p of places) goal(p, { x: ((p.i + 0.5) * W) / places.length, y: H + 60 });
    Object.assign(all.to, { o: 0, team: 0, thick: 7, ring: 0 });
  };

  // rows of pictures: a line winds through them, for tall screens and for large pictures; the projects stand without it
  const rim = (list, d, fs) =>
    Math.max(d * 0.54 + 11, ...[list[0], list[list.length - 1]].map((p) => (p.a * fs) / 2 + 6)); // how far the first and the last picture stay from the edge
  const grid = (list, z, { small = () => 0, big = () => 1, kind = 'a' } = {}) => {
    let best = { d: 0 };
    const line = kind === 'a',
      word = widths[kind].word,
      most = Math.max(...list.map(big)),
      least = Math.min(z.w, z.h) < 520 ? 11 : 15,
      text = (p) => (p.shown === 'b' ? p.b : p.a),
      cap = line ? 190 : clamp(H * 0.4, 270, 400),
      high = (p, fs, wide) =>
        line
          ? Math.ceil(((text(p) * fs) / wide) * 1.1) + small(p, little(fs), wide) * (little(fs) / fs + 0.04)
          : lines(p.words, (wide * 0.98) / fs);
    const fill = () => {
      for (let c = line ? 3 : 1; c <= (nameless ? 15 : 12); c++) {
        const n = Math.ceil(list.length / c),
          cw = line ? z.w / c : Math.min(z.w / c, cap * 1.5),
          wide = cw - Math.min(line ? 6 : 24, cw * (line ? 0.04 : 0.1)),
          largest = clamp(wide / word, 9, line ? 17 : 20);
        // the name of a project may be smaller where that makes its picture clearly larger
        for (let fs = largest; fs === largest || (!line && !nameless && fs >= least); fs--) {
          const label = list.map((p) => (nameless ? 3 : high(p, fs, wide) * fs * 1.1 + 5)),
            rows = Array.from({ length: n }, (_, r) => {
              const part = [r * c, r * c + c]; // what a row needs above its pictures (more where a month stands on an edge) and below
              return [
                line && list.slice(...part).some((p) => p.month) ? (nameless ? 24 : 13) : 5,
                Math.max(...label.slice(...part)),
              ];
            }),
            tall = (z.h - rows.flat().reduce((a, b) => a + b)) / n,
            d = Math.max(nameless ? 9 : 0, Math.min(cw * 0.84, tall / 1.08, cap) / most), // a picture has a ring, and its name begins a little below it
            // fewer rows leave more room to grow, and may cost a little size
            need = fs < largest ? 1.04 : n < best.n && fs > best.fs * 0.95 ? 0.96 : 1;
          if (d > best.d * need && (nameless || word * fs <= wide + 1)) best = { d, n, c, cw, rows, fs, wide, tall };
        }
      }
    };
    fill();
    if (best.d < 28) {
      nameless = true;
      best = { d: 0 };
      fill();
    }
    const { d, c, cw, rows, fs, wide, tall } = best,
      middle = rows.map(([head], r) => {
        const above = rows.slice(0, r).reduce((sum, row) => sum + row[0] + row[1] + tall, 0);
        return z.y + above + head + tall / 2;
      });
    nameSize(wide, kind, fs);
    scene.classList.add('snake');
    const zone = { ...z, swell: clamp(d * 1.7, 120, line ? 250 : Math.max(250, d * 1.35)) };
    list.forEach((p, i) => {
      const row = Math.floor(i / c),
        k = i % c,
        dir = line && row % 2 ? -1 : 1,
        size = d * big(p),
        full = line ? c : Math.min(c, list.length - row * c); // without the line, the last row stands in the middle
      goal(p, {
        x: z.x + z.w / 2 + dir * (k - (full - 1) / 2) * cw,
        y: middle[row],
        d: size,
        o: 1,
        n: nameless ? 0 : 1,
        tx: dir,
        zone,
      });
      if (p.month) {
        const half = p.month.offsetWidth / 2 + 3;
        p.rest.mx = clamp(p.rest.x, half, W - half) - p.rest.x;
      }
    });
    if (line) {
      hideRest(list);
      Object.assign(all.to, { o: 0, team: 0, thick: d > 90 ? 9 : 7, ring: 0 });
    }
    return d;
  };
  const VIEW = {
    home() {
      const top = intro.offsetHeight + 8,
        low = caption.offsetHeight,
        signs = (d) => {
          for (const p of lectures) {
            p.rest.r = p.assigned ? 1 : 0;
            p.rest.w = p.handout ? 1 : 0;
          }
          scene.classList.toggle('signs', d < 84);
        };
      const side = Math.max(34, W * 0.037),
        unit = (W - 2 * side) / 28,
        dp = clamp(H * 0.105, 46, 92),
        most = clamp(H * 0.018, 16, 23),
        line = H - low - dp * 1.04 - most * 1.1 - 43,
        room = line - 22 - top;
      let best = { d: 0 }; // as many levels as make the pictures largest
      for (const levels of [2, 3, 4]) {
        const k = (0.92 * levels) / (lectures.length - 1),
          full = (k * (W - 30)) / (1 + k),
          wide = full / 0.92 - 7,
          fs = clamp(wide / widths.a.word, 10, most),
          lines = Math.min(3, Math.ceil(((widths.a.line * fs) / wide) * 1.12)),
          label = lines * fs * 1.1 + 5,
          d = Math.min((room / levels - label - 8) / 1.08, full, 230); // with its ring, and the name a little below it
        if (wide > 76 && d > best.d * 1.06) best = { d, levels, wide, label };
      }
      if (W < H * 1.15 || best.d < 56 || H < 430) {
        const d = grid(places, { x: 4, y: top + 6, w: W - 8, h: H - top - low - 10 });
        signs(d);
        noBooks();
        return;
      }
      scene.classList.remove('snake');
      const { d, levels, wide, label } = best,
        pitch = Math.min(room / levels, d + label + 30),
        upper = {
          x: 6,
          y: top - 4,
          w: W - 12,
          h: line - 16 - top,
          swell: clamp(Math.min(room * 0.6, W * 0.165), 150, 250),
        },
        lower = { x: 6, y: line + 8, w: W - 12, h: H - low - line - 8, swell: dp * 1.5 };
      let j = 0;
      nameSize(wide, 'a', most);
      const edge = rim(lectures, d, FS);
      for (const p of places) {
        const x = side + p.i * unit;
        if (p.lecture) {
          goal(p, {
            x: edge + (j * (W - 2 * edge)) / (lectures.length - 1),
            y: line - 24 - label - d / 2 - (j % levels) * pitch,
            d,
            o: 1,
            n: 1,
            px: x,
            py: line,
            zone: upper,
          });
          j++;
        } else
          goal(p, {
            x: Math.min(x, W - dp * 0.75),
            y: line + 37 + dp / 2, // below the names of the months
            d: dp,
            o: 1,
            n: 1,
            px: Math.min(x, W - dp * 0.75),
            py: line,
            zone: lower,
          });
        const right = places[p.i + 1]?.lecture !== false;
        p.rest.mx = right ? -4 : 4 - (p.month?.offsetWidth || 0);
        p.rest.my = 21; // the month's name keeps clear of the gold strings
      }
      signs(d);
      Object.assign(all.to, { o: 1, team: 1, gap: dp / 19, thick: 9, ring: 7 });
      noBooks();
    },
    lectures() {
      grid(
        lectures,
        { x: W * 0.01, y: 14, w: W * 0.98, h: H - caption.offsetHeight - 14 },
        { small: (p, fs, wide) => Math.ceil((p.dates.length * fs * 0.53) / wide) },
      );
      noBooks();
      scene.classList.add('signs');
    },
    assignments() {
      noBooks();
      scene.classList.add('signs');
      for (const p of lectures) if (p.handout) p.shown = 'b';
      const low = caption.offsetHeight,
        side = Math.max(34, W * 0.037),
        unit = (W - 2 * side) / 28,
        big = lectures.filter((p) => p.handout),
        small = lectures.filter((p) => !p.handout),
        D = Math.min(H * 0.34, (W / big.length) * 0.74, 270),
        line = D + 98,
        k = 1.84 / (small.length - 1),
        most = (k * (W - 20)) / (1 + k),
        wide = most / 0.92 - 7,
        { fs } = nameSize(wide),
        rows = Math.ceil(((Math.max(...small.map((p) => p.b)) * little(fs)) / wide) * 1.15),
        pitch = (H - low - line - 22) / 2,
        d = Math.min(pitch - fs * 1.1 * (1 + rows * (little(fs) / fs + 0.02)) - 14, most, 130);
      // the four with a handout stand large above the line; where that leaves too little for the others, all wind along it
      if (W < H * 1.15 || W < 900 || d < 44) {
        scene.classList.toggle('few', W < 560);
        grid(
          lectures,
          { x: 4, y: 12, w: W - 8, h: H - low - 12 },
          {
            small: (p, fs, wide) => (p.handout || W < 560 ? 0 : Math.ceil(((p.b * fs) / wide) * 1.1)),
            big: (p) => (p.handout ? 1.12 : 0.86),
          },
        );
        for (const p of lectures) p.box.classList.toggle('gold', !!p.handout);
        return;
      }
      scene.classList.remove('snake');
      const upper = { x: 6, y: 6, w: W - 12, h: line - 16, swell: D * 1.2 },
        lower = { x: 6, y: line + 10, w: W - 12, h: H - low - line - 12, swell: Math.max(d * 1.9, 150) };
      let from = 0;
      big.forEach((p, i) => {
        const px = side + p.i * unit,
          x = Math.min(Math.max(px, D / 2 + 26, from + D + 40), W - D / 2 - 26 - (big.length - 1 - i) * (D + 40));
        from = x;
        goal(p, { x, y: 24 + D / 2, d: D, o: 1, n: 1, px, py: line, wide: 2.2, zone: upper });
      });
      const edge = rim(small, d, fs);
      small.forEach((p, j) =>
        goal(p, {
          x: edge + (j * (W - 2 * edge)) / (small.length - 1),
          y: line + 24 + d / 2 + (j % 2) * pitch,
          d,
          o: 1,
          n: 1,
          px: side + p.i * unit,
          py: line,
          zone: lower,
        }),
      );
      const cuts = big.map(({ rest: q }) => {
        const k = (q.x - q.px) / (line - q.y);
        return [q.px + Math.min(k * 11, k * 31), q.px + Math.max(k * 11, k * 31)];
      });
      for (const p of lectures) {
        p.box.classList.toggle('gold', !!p.handout);
        p.rest.mx = -4;
        p.rest.my = -21;
        if (!p.month) continue;
        const w = p.month.offsetWidth; // a month's name moves until no string crosses it
        for (let s = 0; s <= 1; s += 0.1) {
          const mx = -4 - s * (w - 8),
            at = p.rest.px + mx;
          if (at > 4 && cuts.every(([a, b]) => b < at - 4 || a > at + w + 4)) {
            p.rest.mx = mx;
            break;
          }
        }
      }
      hideRest(lectures);
      for (const p of stops) Object.assign(p.rest, { x: side + p.i * unit, px: side + p.i * unit, y: line, py: line });
      Object.assign(all.to, { o: 1, team: 0, thick: 9, ring: 7 });
    },
    readings() {
      shelf(false);
    },
    read() {
      shelf(true);
      const page = $('.leaf:last-child', viewOf(now));
      shrink(page, () => page.scrollHeight <= page.clientHeight + 1);
    },
    work() {
      noBooks();
      const side = Math.max(26, W * 0.037),
        unit = (W - 2 * side) / 28,
        tall = strip();
      scene.classList.remove('snake');
      nameSize(90);
      for (const p of places)
        goal(p, {
          x: side + p.i * unit,
          y: H - tall / 2,
          d: !tall ? 0 : p === now.place ? Math.min(unit * 1.5, 62) : unit * 0.84,
          o: tall && p.lecture ? 1 : 0,
          py: tall ? H - tall / 2 : H + 40,
        });
      const from = views.getBoundingClientRect(),
        head = $('h2', viewOf(now)).getBoundingClientRect();
      page = [head.left - from.left, head.top - from.top, head.right - from.left, head.bottom - from.top];
      Object.assign(all.to, { o: 0, team: 0, thick: 5, ring: 0 });
    },
    projects() {
      noBooks();
      noLine();
      const z = { x: W * 0.01, y: 14, w: W * 0.98, h: H - caption.offsetHeight - 14 };
      const d = teams.length && grid(teams, z, { kind: 'team' });
      for (const t of teams) {
        sharpen(t, d);
        t.link.removeAttribute('title');
        t.el.classList.remove('large');
      }
    },
    project() {
      // the picture of one project, large, and what it is about beside or below it
      noBooks();
      noLine();
      scene.classList.remove('snake');
      const p = now.place,
        text = $('.brief', viewOf(now)),
        tall = teams.length > 1 ? strip() : 0,
        h = H - tall,
        side = clamp(W * 0.035, 16, 60),
        beside = W > h * 1.1;
      let d = Math.min(h * 0.8, W * 0.36, 560),
        gap = clamp(W * 0.045, 24, 76);
      const wide = beside ? Math.min(W - d - gap - 2 * side, 620) : Math.min(W - 2 * side, 540);
      Object.assign(text.style, { width: wide + 'px', maxHeight: '' });
      shrink(text, () => text.offsetHeight <= h - (beside ? 16 : 150)); // below the picture, it leaves that some room
      const high = text.offsetHeight;
      if (!beside) {
        d = clamp(h - high - 54, 60, Math.min(W * 0.7, h * 0.52));
        gap = clamp((h - high - d) * 0.45, 8, 24);
      }
      const x = beside ? (W - d - gap - wide) / 2 + d / 2 : W / 2,
        y = beside ? h / 2 : Math.max(8, (h - d - gap - high) / 2) + d / 2,
        pitch = Math.min((W - 40) / teams.length, 86);
      const top = beside ? Math.max(8, (h - high) / 2) : y + d / 2 + gap,
        left = beside ? x + d / 2 + gap : (W - wide) / 2;
      page = [left, top, left + wide, Math.min(top + high, h - 8)];
      Object.assign(text.style, {
        left: left + 'px',
        top: top + 'px',
        maxHeight: h - top - 8 + 'px',
        overflow: high > h - top - 8 ? 'auto' : '', // only then, because it would cut the ring of the focus
      });
      for (const t of teams) {
        t.el.classList.toggle('large', t === p);
        if (t === p) t.link.removeAttribute('title');
        else t.link.title = t.title;
        goal(
          t,
          t === p
            ? { x, y, d, o: 1 }
            : {
                x: W / 2 + (t.i - (teams.length - 1) / 2) * pitch,
                y: H - tall / 2,
                d: tall && pitch * 0.72,
                o: tall && 1,
              },
        );
      }
      sharpen(p, d);
    },
    about() {
      (VIEW[ground.slice(1)] || VIEW.home)(); // a note changes nothing on the view that it lies on
    },
  };
  const strip = () => {
    const tall = W > 900 && H > 660 && W > H * 1.1 ? 84 : 0;
    views.style.setProperty('--strip', tall + 'px');
    return tall;
  };
  // The photo of a project is drawn anew when it gets larger than it was drawn for.
  const sharpen = (p, d) => {
    if (d <= Math.max(p.pic.size, BEAD)) return;
    $('img', p.box).sizes = Math.ceil(d) + 'px';
    p.pic.size = d;
    forget(p.pic);
  };
  // Where a window is low, a text gets a little smaller, until all of it is there. If that is not enough, it scrolls.
  const shrink = (text, fits, last = 1) => {
    for (const k of [1, 0.95, 0.9, 0.85, 0.8, last]) {
      text.style.setProperty('--k', k);
      if (fits()) return;
    }
  };
  // How large a book is, and the largest letters in which its title and its author fit. A size of 0: they do not fit.
  const small = (s) => Math.min(s * 0.78, 13.5);
  const tome = (b, { w, h, one, bare }) => {
    const less = b.further && (one || h > 100),
      bw = less ? w * (one ? 0.8 : 0.9) : w,
      bh = Math.round(h * (one ? b.tall : mix(1, b.tall, 0.4)) * (less ? 0.88 : 1)),
      [title, by] = h > 170 && !one ? b.front : b.spine;
    if (one) {
      const ts = fit(19, (s) => high(title, (bh - 30) * 0.73, s) <= bw - 3); // the author stands below the title
      return { w: bw, h: bh, ts, by: fit(small(ts || 8), (s) => high(by, (bh - 30) * 0.235, s) <= bw - 3) };
    }
    const along = bw - (h > 170 ? 29 : 15),
      across = h > 170 ? (bh - 30) * 0.68 : bh - 23, // a cover also has a picture
      ts = bare ? 0 : fit(h > 170 ? 22 : 16, (s) => high(title, along, s) + high(by, along, small(s)) <= across);
    if (ts) return { w: bw, h: bh, ts, by: small(ts) };
    const alone = (more) => (s) => high(title, along + more, s) <= across + 4 + 2 * more; // the author gives way first
    return { w: bw, h: bh, ts: fit(bare ? 14 : 9, alone(0)) || fit(9, alone(1)), alone: true };
  };
  // Where one author would stand in letters under 7.5 px, all give way: a finger on a book, and the open book, name them.
  const bare = (shelf) => ({ ...shelf, bare: books.some((b) => !(tome(b, shelf).by >= 7.5)) });
  // What a shelf is worth: the average size of its letters. More than 11 px do not count.
  const worth = (shelf) =>
    books.reduce((sum, b) => {
      const { ts, alone } = tome(b, shelf);
      return sum + (ts ? Math.min(ts, 11) * (alone ? 0.5 : 1) : -6);
    }, 0) / books.length;
  // One shelf: every book stands on its lecture's place on the line. With a reading open it becomes a small row below it.
  const oneShelf = (open, tall, side, unit, { h, d, slant }) => {
    const line = open ? H - 13 : 14 + h;
    nameSize(90, 'a', clamp(unit * 0.3, 11, 15));
    for (const p of places) {
      const x = side + p.i * unit;
      goal(p, {
        x,
        y: line + (open ? 0 : 9 + d / 2),
        d: open ? 0 : d,
        o: open || !p.lecture ? 0 : 1,
        n: slant ? 1 : 0,
        k: 1,
        px: x,
        py: line,
      });
      if (p.book) p.book.at = [x, line];
    }
    if (open && !tall) for (const p of places) p.rest.py = H + 40;
  };
  // Several shelves in narrow and in low windows, with as many books on each as let the titles be read best.
  const shelves = (low) => {
    const [{ c, cw, ch, ...size }] = [12, 8, 6, 4]
      .map((c) => {
        const cw = (W - 12) / c,
          ch = (H - low - 4) / Math.ceil(books.length / c),
          size = bare({ w: Math.min(cw - 9, Math.max(ch * 0.9, 74)), h: ch - clamp(ch * 0.2, 12, 20) }); // low rows: more book, less air
        return { c, cw, ch, ...size, worth: worth(size) - 0.7 * (12 / c) };
      })
      .sort((a, b) => b.worth - a.worth);
    scene.classList.add('faces');
    scene.classList.toggle('covers', size.h > 170);
    books.forEach((b, i) => {
      const r = Math.floor(i / c),
        k = i % c,
        dir = r % 2 ? -1 : 1;
      b.at = [6 + (dir > 0 ? k + 0.5 : c - k - 0.5) * cw, 4 + (r + 1) * ch - 8];
      goal(b.place, { x: b.at[0], y: b.at[1], tx: dir });
    });
    hideRest(books.map((b) => b.place));
    return size;
  };
  const stand = (b, size, { open, tall }) => {
    const { w, h, ts, by, alone } = tome(b, size),
      on = open && b.place === now.place;
    Object.assign(b, { w, h });
    b.link.style.setProperty('--w', w + 'px');
    b.link.style.setProperty('--h', h + 'px');
    b.link.style.setProperty('--ts', (ts || 6.5).toFixed(1) + 'px');
    b.link.classList.toggle('alone', alone || by < 7.5);
    b.link.classList.toggle('plain', !ts && !open); // too small for its title: whoever points at it reads it below
    b.link.style.setProperty('--by', (by || 6).toFixed(1) + 'px');
    b.rest = {
      x: b.at[0],
      y: b.at[1] - 3 - (on ? 12 : 0),
      sx: on ? 1.25 : 1,
      sy: open ? (on ? 58 : 46 * b.tall) / h : 1,
      a: 0,
      o: open && !tall ? 0 : 1,
    };
  };
  const shelf = (open) => {
    const side = Math.max(30, W * 0.037),
      unit = (W - 2 * side) / 28,
      low = open ? 0 : caption.offsetHeight,
      tall = open ? strip() : 0,
      slant = !open && H > 520,
      d = Math.min(unit * 0.8, 42),
      one = { one: true, w: Math.min(unit - 4, 60), h: H - low - (slant ? 86 : 8) - d - 30, d, slant };
    scene.classList.remove('snake');
    let size = one;
    if (W >= H * 1.15 && unit > 27 && (open || worth(one) > 10.6)) oneShelf(open, tall, side, unit, one);
    else size = shelves(low);
    for (const b of books) stand(b, size, { open, tall });
    scene.classList.toggle('mini', open);
    Object.assign(all.to, { o: 0, team: 0, thick: 7, ring: 0 });
  };

  // ---------- what is chosen makes itself large ----------
  // A picture, its signs, its name and its month are one body. The bodies around the chosen one move aside and get a
  // little smaller, and it grows only as far as no picture and no sign touches a word or another picture.
  const NEAR = 4; // so close may they come to each other, or as close as they always are
  const lay = (a, x, y, d) => {
    // moves a body and all of its parts
    const c = d * SIGN;
    Object.assign(a, { x, y, d, r: d * a.p.rim });
    letters(a.p, a, d, a.words);
    for (const m of a.signs) {
      m[0] = x + m[3] * c;
      m[1] = y + c;
      m[2] = sign(d) * 17;
    }
    a.half = Math.max(a.r + 6, ...a.words.map((w) => Math.max(x - w[0], w[2] - x))); // how far it reaches sideways,
    a.top = y - a.r - (a.p.flag ? (nameless ? 19 : 9) : 0); // up
    a.low = Math.max(y + a.r, ...a.words.map((w) => w[3])); // and down
  };
  const body = (p, read = p.rest.r, work = p.rest.w) => {
    const a = { p, mx: p.rest.mx, words: [], signs: [] };
    if (read) a.signs.push([0, 0, 0, -1]);
    if (work) a.signs.push([0, 0, 0, 1]);
    lay(a, p.rest.x, p.rest.y, p.rest.d);
    return a;
  };
  // The space between two bodies, for each kind of parts, and the way from the first to the second
  const KINDS = 8,
    space = new Float64Array(KINDS),
    wayX = new Float64Array(KINDS),
    wayY = new Float64Array(KINDS);
  const note = (k, gap, x, y) => {
    if (gap >= space[k]) return;
    space[k] = gap;
    wayX[k] = x;
    wayY[k] = y;
  };
  const rounds = (k, x, y, r, X, Y, R) => {
    const l = Math.hypot(X - x, Y - y) || 1;
    note(k, l - r - R, (X - x) / l, (Y - y) / l);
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
    rounds(0, a.x, a.y, a.r, b.x, b.y, b.r);
    for (const w of b.words) roundWord(1, a.x, a.y, a.r, w, 1);
    for (const v of a.words) {
      roundWord(2, b.x, b.y, b.r, v, -1);
      for (const w of b.words) {
        const x = Math.max(w[0] - v[2], v[0] - w[2]),
          y = Math.max(w[1] - v[3], v[1] - w[3]);
        if (x > y) note(3, x, w[0] + w[2] > v[0] + v[2] ? 1 : -1, 0);
        else note(3, y, 0, w[1] + w[3] > v[1] + v[3] ? 1 : -1);
      }
      for (const m of b.signs) roundWord(5, m[0], m[1], m[2], v, -1);
    }
    for (const m of a.signs) {
      for (const w of b.words) roundWord(4, m[0], m[1], m[2], w, 1);
      rounds(6, m[0], m[1], m[2], b.x, b.y, b.r);
    }
    for (const m of b.signs) rounds(7, a.x, a.y, a.r, m[0], m[1], m[2]);
  };
  const apart = (a, b) => Math.abs(a.x - b.x) > a.half + b.half + NEAR || a.top > b.low + NEAR || b.top > a.low + NEAR;
  // The bodies of a zone, the months that stand on the line in it, and how close each two of them always are
  const census = (zone) => {
    const all = discs.filter((p) => p.zone === zone).map((p) => body(p)),
      walls = discs
        .filter((p) => p.wall && p.rest.o)
        .map(({ wall: [l, t, r, b], rest: { px, py, mx, my } }) => {
          const w = [px + mx + l, py + my + t, px + mx + r, py + my + b];
          return {
            x: (w[0] + w[2]) / 2,
            y: -1e6,
            r: -1e6,
            half: (w[2] - w[0]) / 2,
            top: w[1],
            low: w[3],
            words: [w],
            signs: [],
          };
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
      all = discs.filter((p) => p.zone === z).map((p) => (p === f ? body(p, !!p.read, !!p.work) : body(p))),
      me = all.find((a) => a.p === f),
      reach = (size - f.rest.d) / 2, // so far may it move without leaving the pointer
      others = all.filter((a) => a !== me),
      pairs = all.flatMap((a, i) => [
        ...all.slice(i + 1).map((b) => [a, b, need.get(a.p.i * 1000 + b.p.i)]),
        ...walls.map((b, j) => [a, b, need.get(a.p.i * 1000 + 500 + j)]),
      ]);
    const inside = (a) => {
      const { x, y } = a.p.rest,
        mine = a === me,
        half = Math.max(0, ...a.words.map((w) => Math.max(a.x - w[0], w[2] - a.x))) + 3,
        l = Math.max(z.x + a.r, half),
        r = Math.min(z.x + z.w - a.r, W - half),
        t = z.y + a.y - a.top,
        b = z.y + z.h - (a.low - a.y);
      if (mine) lay(a, clamp(a.x, l, Math.max(l, r)), clamp(a.y, t, Math.max(t, b)), a.d);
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
          less = (c, kinds) => (c !== me && kinds.includes(k) ? Math.max(c.d - short * 0.22, c.p.rest.d * 0.72) : c.d);
        lay(a, a.x - x * ka, a.y - y * ka, less(a, [0, 1, 7]));
        if (b.p) lay(b, b.x + x * (1 - ka), b.y + y * (1 - ka), less(b, [0, 2, 6]));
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
    if (best > rest.d) Object.assign(good.find(([p]) => p === f)[1], { r: f.read ? 1 : 0, w: f.work ? 1 : 0 });
    z.census.found.set(key, good);
    return good;
  };
  // Where the letters stand, seen from their picture, and where the months are. Only the browser knows how it broke the lines.
  const outline = () => {
    const range = document.createRange(),
      ink = (r, x, y) => [r.left - x, r.top - y + r.height * 0.18, r.right - x, r.bottom - y - r.height * 0.09]; // without the space above and below the letters
    for (const p of discs) p.name.style.transform = 'none';
    for (const p of discs) {
      p.rim = 0.5 + (p.box.classList.contains('gold') ? 14 : p.lecture || p.team ? 9 : 13) / BEAD;
      p.lines = [];
      p.flag = p.wall = null;
      if (!p.rest.o || !(p.rest.n || nameless)) continue;
      const at = p.name.getBoundingClientRect(),
        walk = document.createTreeWalker(p.name, NodeFilter.SHOW_TEXT);
      while (p.rest.n && walk.nextNode()) {
        range.selectNodeContents(walk.currentNode);
        for (const r of range.getClientRects()) if (r.width > 1) p.lines.push(ink(r, at.left + at.width / 2, at.top));
      }
      const w = p.month?.offsetWidth,
        h = p.month?.offsetHeight / 2;
      if (w && main()) p.wall = [0, -h * 0.7, w, h * 0.7];
      else if (w) p.flag = [-w / 2, -h, w / 2, h];
    }
    for (const p of discs) p.s.put(p.s.now);
  };
  // A book turns its cover to the front, and the books beside it move up.
  const turnBook = (book) => {
    const [before, after] = spans(book.w, TURN),
      extra = before + after - book.w + 8,
      row = books.filter((b) => b.at[1] === book.at[1]).sort((a, b) => a.at[0] - b.at[0]),
      L = Math.min(8, row[0].at[0]),
      R = W - L,
      x = book.at[0],
      half = book.w / 2 + 2,
      left = extra * clamp((x - L) / (R - L)),
      right = extra - left;
    // the books on each side get narrower, so that the last one stays where it is
    for (const b of row)
      if (b !== book) {
        const mine = b.at[0] < x,
          k = mine ? (x - half - left - L) / (x - half - L) : (R - x - half - right) / (R - x - half);
        b.s.to.x = mine ? L + (b.at[0] - L) * k : R - (R - b.at[0]) * k;
        b.s.to.sx = clamp(k, 0.5, 1);
      }
    Object.assign(book.s.to, { x: x - half - left + 4 + before, y: book.rest.y - 12, a: TURN });
  };
  const raiseBook = (book) => {
    const reach = book.w * 0.56 + 3;
    if (scene.classList.contains('faces')) {
      const k = Math.min(1.12, (book.rest.y + 11) / book.h), // the first row stays below the bar, and above the second
        y = Math.max(book.rest.y - 6, 3 + k * book.h);
      Object.assign(book.s.to, { x: clamp(book.rest.x, reach, W - reach), y, sx: k, sy: k });
    } else if (now.scene === 'readings') turnBook(book);
    else book.s.to.y -= 10;
  };
  const aim = () => {
    // what was chosen on the way to a view grows when all have landed; else the names would never come
    const f = flying && !calm.matches ? null : large;
    for (const x of [...discs, ...books]) Object.assign(x.s.to, x.rest);
    if (books.includes(f)) raiseBook(f);
    else if (f?.zone) for (const [p, at] of around(f)) Object.assign(p.s.to, at);
    for (const x of discs) x.el.style.zIndex = x === f ? 5 : '';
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
    for (const p of lectures) p.box.classList.remove('gold');
    for (const p of discs) p.shown = 'a';
    scene.classList.remove('signs', 'mini', 'few', 'faces', 'covers');
    nameless = false;
    views.style.setProperty('--strip', '0px');
    page = null;
    spot = null;
    noTeams();
    (VIEW[now.scene] || VIEW.home)();
    for (const { s, rest } of teams) if (s.now.o < 0.02) for (const k of ['x', 'y']) s.now[k] = rest[k]; // it grows where it belongs
    outline();
    spread();
  };

  // ---------- the words below ----------
  const say = $('.say'),
    legend = $('.legend');
  const HINT = {
    home: 'Click a picture to open its lecture',
    lectures: 'Click a picture to open its lecture',
    assignments: 'Click a picture to open its assignment',
    readings: 'Click a book to open it',
    projects: teams.length ? 'Click a picture to see its project' : '',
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
    $('i', say).textContent = side || '';
    const p = $('p', say);
    p.hidden = !text;
    $('u', p).textContent = key || '';
    p.lastChild.textContent = text || '';
    shrink(say, () => say.offsetTop >= 0, 0.7); // however long they are, they stay in their own place
  };
  const describe = () => {
    const f = focus;
    if (!f) return tell();
    if (books.includes(f))
      return tell($('.front b', f.link).textContent, f.place.title, '', $('.front span', f.link).textContent);
    if (f.team) return tell(f.title, '', 'Problem', f.text);
    if (over === f.read && over) return tell('Reading', f.title, '', f.read.title);
    if (over === f.work && over) return tell('Assignment', f.title, '', f.work.title);
    if (now.scene === 'assignments')
      return tell(
        f.handout || (f.tasks.length > 1 ? `${f.tasks.length} exercises` : f.tasks[0]?.[0]),
        f.title,
        '',
        f.handout ? f.el.dataset.what : f.tasks.length > 1 ? f.tasks.map((t) => t[0]).join(', ') : f.tasks[0]?.[1],
      );
    if (!f.lecture) return tell(f.title, f.dates, '', f.text);
    const idea = f.ideas[clamp(Math.round(f.pic.to) - (f.id === 'solid' ? 1 : 0), 0, f.ideas.length - 1)];
    tell(f.title, f.dates, idea?.[0], idea?.[1]);
  };

  // ========== pointing ==========
  // Nothing moves while the mouse is on its way, so all stays where somebody aims at it. A picture or a book gets large
  // when the mouse has rested on it; on a sign it does not, because the sign would slide away from under the pointer.
  const REST = 100, // ms without moving on
    SPOT = 6; // px around the pointer that are still the same spot
  let byTouch = false,
    over = null, // the sign under the pointer
    spot = null, // where the pointer is, and what was there when it came: a click counts for that
    aimed = null, // the same when the button or the finger went down
    halt = null, // where the mouse is, if it may be about to rest there
    slid = { until: 0 }, // where the signs were before a picture grew: somebody may have been on the way to one
    pressed = null,
    dragged = false,
    late = 0, // asks once more what is under a finger that has stopped
    seen = false;
  const zoomed = () => (window.visualViewport?.scale || 1) > 1.01; // with two fingers
  window.visualViewport?.addEventListener('resize', () => scene.classList.toggle('zoomed', zoomed()));
  const grow = () => {
    clearTimeout(halt?.timer);
    halt = null;
    if (large === focus) return;
    const signs = $$('.place .mark').map((m) => [m, m.getBoundingClientRect()]);
    slid = { since: performance.now(), until: performance.now() + 600, signs: signs.filter(([, r]) => r.width > 6) };
    large = focus;
    spread();
  };
  const choose = (f, waits) => {
    if (f !== focus) turnTo(f);
    if (waits) return;
    grow();
    slid.until = 0; // a finger, a key, or a mouse that has left: nobody is on the way to a sign
  };
  const turnTo = (f) => {
    const old = focus;
    focus = f;
    if (flying === 'in') for (const t of things) t.wait = 0; // whoever points at something need not wait for the rest
    if (old?.pic) {
      pose(old.pic, old.pic.rest);
      for (const m of [old.read, old.work]) if (m) m.tabIndex = -1;
    }
    if (f?.pic) {
      wake(f.pic);
      for (const m of [f.read, f.work]) if (m) m.tabIndex = 0;
      warm(f);
    }
    over = null;
    describe();
  };
  const itemOf = (el) => {
    const li = el?.closest?.('.place, .shelf li');
    return li && [...discs, ...books].find((x) => x.el === li);
  };
  const beside = (x, y) => {
    // along the line itself: the nearest place
    if (!main() || !['home', 'assignments', 'readings'].includes(now.scene)) return null;
    const r = scene.getBoundingClientRect();
    let best = null,
      near = 60;
    for (const p of places) {
      const far = Math.abs(p.rest.px - (x - r.left));
      if (p.rest.o && Math.abs(p.rest.py - (y - r.top)) < 26 && far < near) {
        near = far;
        best = p;
      }
    }
    return best && now.scene === 'readings' ? best.book : best;
  };
  const under = (x, y) => {
    // a picture or a book, and the sign if one is hit; a finger is too large for the signs of small pictures
    const el = document.elementFromPoint(x, y),
      f = itemOf(el) || beside(x, y),
      mark = el?.closest?.('.mark') || null,
      small = byTouch && f !== large && scene.classList.contains('signs'),
      on = ([, r]) => far(x, y, [r.left, r.top, r.right, r.bottom]) < 1,
      was = !mark && performance.now() < slid.until && slid.signs.find(on);
    if (was) return { f: itemOf(was[0]), mark: was[0], x, y, shifts: -1 };
    return { f, mark: small ? null : mark, x, y, shifts };
  };
  const reach = (x, y) => {
    // what was there when the pointer came to this spot, if things have moved since
    if (!spot?.f || spot.shifts === shifts || Math.hypot(x - spot.x, y - spot.y) > SPOT) spot = under(x, y);
    return spot;
  };
  const pause = (x, y) => {
    const time = performance.now();
    if (time < slid.until) slid.until = clamp(time + 250, slid.until, slid.since + 1500); // still on the way
    if (halt && Math.hypot(x - halt.x, y - halt.y) < SPOT) return;
    clearTimeout(halt?.timer);
    const mine = (halt = { x, y }),
      rested = () => {
        if (halt !== mine) return;
        halt = null;
        if (!over) grow();
      };
    // two frames later, because a busy browser may have moves in store that come first
    halt.timer = setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(rested)), REST);
  };
  const lean = (f, x, y) => {
    if (!f.pic || (calm.matches && !f.pic)) return;
    const r = scene.getBoundingClientRect(),
      t = f.s.to,
      dx = clamp((x - r.left - t.x) / t.d, -0.5, 0.5),
      dy = clamp((y - r.top - t.y) / t.d, -0.5, 0.5),
      d = f.pic;
    pose(
      d,
      f.lecture ? Math.min(Math.floor((dx + 0.5) * 0.999 * d.cells), d.cells - 1) : d.rest,
      dx * 2,
      byTouch ? 0.3 : dy * 2,
    );
  };
  const point = (e, again) => {
    clearTimeout(late);
    if (['deck', 'about'].includes(now.scene)) return;
    seen = true;
    byTouch = e.pointerType !== 'mouse';
    const { f, mark } = reach(e.clientX, e.clientY);
    if (f) {
      choose(f, !byTouch);
      over = mark;
      if (f.pic && !over && now.scene !== 'work' && (now.scene !== 'project' || f === now.place))
        lean(f, e.clientX, e.clientY);
      describe();
    } else if (!byTouch || dragged) {
      choose(null, !byTouch);
      if (byTouch && !again) late = setTimeout(() => pressed && point(e, true), 350); // what had moved aside is back by then
    }
    if (!byTouch) pause(e.clientX, e.clientY);
  };
  scene.addEventListener('pointermove', (e) => {
    if (pressed && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 9) dragged = true;
    if (e.pointerType === 'mouse' || (pressed && !zoomed())) point(e);
  });
  scene.addEventListener('pointerdown', (e) => {
    pressed = [e.clientX, e.clientY];
    dragged = false;
    byTouch = e.pointerType !== 'mouse';
    if (byTouch) spot = null;
    aimed = reach(e.clientX, e.clientY);
    if (e.target.hasPointerCapture?.(e.pointerId)) e.target.releasePointerCapture(e.pointerId);
  });
  for (const end of ['pointerup', 'pointercancel'])
    addEventListener(end, (e) => {
      pressed = null;
      if (e.pointerType !== 'mouse' && dragged)
        setTimeout(() => {
          if (byTouch) choose(null);
        }, 900);
    });
  scene.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return;
    spot = null;
    choose(null);
  });
  scene.addEventListener('dragstart', (e) => e.preventDefault());
  scene.addEventListener('focusin', (e) => {
    if (!e.target.matches(':focus-visible')) return;
    seen = true;
    byTouch = false;
    spot = null;
    const f = itemOf(e.target);
    if (f) {
      choose(f);
      over = e.target.closest('.mark');
      describe();
    }
  });
  scene.addEventListener('focusout', (e) => {
    if (!scene.contains(e.relatedTarget)) choose(null);
  });

  // ========== going somewhere ==========
  const TABS = { lectures: 'deck', readings: 'read', assignments: 'work', projects: 'project' },
    PAGES = ['read', 'work', 'project', 'about'], // what lies on a view or on a lecture, and can be closed
    address = (kind, p) => '#' + (['read', 'work'].includes(kind) ? kind + '-' : '') + p.id,
    origin = ({ scene: kind, place: p, slide }) => (p ? address(kind, p) + (slide ? '-' + slide : '') : '#' + kind);
  const parse = () => {
    let h = '';
    try {
      h = decodeURIComponent(location.hash.slice(1));
    } catch {
      // a broken address leads home
    }
    if (h === 'work-git') h = 'work-version-control';
    let m;
    if (h === 'ai') return { scene: 'about', card: h };
    if (['lectures', 'assignments', 'readings', 'projects', 'about'].includes(h)) return { scene: h };
    if ((m = /^(read|work)-(.+)$/.exec(h)) && byId[m[2]]?.[m[1]]) return { scene: m[1], place: byId[m[2]] };
    if (byId[h]?.team) return { scene: 'project', place: byId[h] };
    if (byId[h]?.lecture === false || h.startsWith('project-')) return { scene: 'projects' }; // a project may have left
    if ((m = /^(.+?)(?:-(s\d+))?$/.exec(h)) && byId[m[1]]?.lecture)
      return { scene: 'deck', place: byId[m[1]], slide: m[2] };
    return { scene: 'home' };
  };
  const kindOf = (mark) => {
    // what a click on a picture opens: the reading or the assignment on it, or what the open tab shows
    if (mark) return mark.matches('.read') ? 'read' : 'work';
    return { assignments: 'work', work: 'work', read: 'read' }[now.scene] || 'deck';
  };
  scene.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const pulled = dragged && e.detail; // Enter is a click, too, but nobody drags with it
    dragged = false;
    if (pulled) {
      e.preventDefault();
      return;
    }
    let f = itemOf(e.target) || (e.target.closest('a') ? null : under(e.clientX, e.clientY).f),
      mark = e.target.closest('.mark');
    if (e.detail && aimed?.f) ({ f, mark } = aimed);
    if (!f) return;
    e.preventDefault();
    if (books.includes(f)) location.hash = address('read', f.place);
    else if (f.lecture) location.hash = address(kindOf(mark), f);
    else location.hash = f.team ? f.id : 'projects';
  });

  const bar = {
    tabs: $$('.tabs a'),
    extra: $('.extra'),
    here: $('.here'),
    prev: $('.here .prev'),
    next: $('.here .next'),
  };
  const signs = () => {
    const { scene: kind, place: p } = beneath || now,
      inPlace = ['deck', 'read', 'work', 'project'].includes(kind);
    for (const a of bar.tabs) {
      const name = a.dataset.tab,
        on = name === kind || TABS[name] === kind;
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
      a.href =
        inPlace && p.lecture && !on && p[{ readings: 'read', assignments: 'work', lectures: 'link' }[name]]
          ? address(TABS[name], p)
          : '#' + name;
    }
    for (const a of $$('a', bar.extra))
      if (kind === 'about' && a.hash === '#' + (now.card || kind)) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    bar.extra.hidden = inPlace;
    bar.here.hidden = !inPlace;
    if (!inPlace) return;
    $('b', bar.here).textContent = p.title;
    $('span', bar.here).textContent = p.dates || '';
    const list = p.team ? teams : lectures.filter((x) => kind === 'deck' || x[kind]),
      i = list.indexOf(p);
    for (const [a, to, word] of [
      [bar.prev, list[i - 1], 'Previous'],
      [bar.next, list[i + 1], 'Next'],
    ])
      if (to) {
        a.href = address(kind, to);
        a.setAttribute('aria-label', `${word}: ${to.title}`);
        a.title = to.title;
      } else {
        a.removeAttribute('href');
        a.removeAttribute('title');
      }
  };

  // ---------- the lecture opens out of its picture ----------
  let frame = null,
    closing = null;
  const warm = (p) => {
    if (!p.lecture || p.warm || navigator.connection?.saveData) return;
    p.warm = setTimeout(() => {
      if (focus !== p) {
        p.warm = 0;
        return;
      }
      const l = document.createElement('link');
      l.rel = 'prefetch';
      l.href = p.file;
      document.head.append(l);
    }, 250);
  };
  const tone = (p) => [...p.el.classList].find((c) => /^t\d$/.test(c));
  const circle = (p) => {
    const b = p.s.now,
      d = b.o > 0.3 ? Math.max(b.d, 8) : 8,
      x = b.o > 0.3 ? b.x : W / 2,
      y = b.o > 0.3 ? b.y : H / 2;
    return [
      `circle(${d / 2}px at ${x}px ${y}px)`,
      `circle(${Math.hypot(Math.max(x, W - x), Math.max(y, H - y)) + 4}px at ${x}px ${y}px)`,
      `translate(${x - W / 2}px,${y - H / 2}px) scale(${(d * (1 - 2 * INSET)) / Math.min(480, Math.min(innerWidth, innerHeight) * 0.6)})`,
    ];
  };
  const openDeck = (p, slide) => {
    closing?.cancel();
    closing = null;
    const f = document.createElement('iframe'),
      first = !frame;
    f.title = `Lecture: ${p.title}`;
    f.allow = 'fullscreen';
    f.src = p.file + (slide ? '#' + slide : '');
    if (first) {
      const still = new Image();
      still.src = `pics/${p.id}-s.webp`;
      still.alt = '';
      layer.className = `deck ${tone(p)}`;
      layer.replaceChildren(still, f);
      layer.hidden = false;
      fly('on');
      hush();
      if (!calm.matches) {
        const [from, to, small] = circle(p),
          time = { duration: 560, easing: 'cubic-bezier(.35,.05,.15,1)' };
        layer.animate([{ clipPath: from }, { clipPath: to }], time);
        still.animate([{ transform: small }, { transform: 'none' }], time);
      }
    } else layer.append(f);
    frame = f;
    f.reveal = () => {
      if (f.shown) return;
      f.shown = true;
      setTimeout(
        () => {
          if (!f.isConnected) return;
          while (f.previousElementSibling.matches('iframe')) f.previousElementSibling.remove(); // the lecture before it
          layer.classList.add('begun'); // the picture leaves, then the slides come
          f.className = first ? 'on first' : 'on';
          if (frame === f) f.focus();
        },
        first && !calm.matches ? 420 : 0,
      );
    };
    f.addEventListener('load', () => setTimeout(f.reveal, 600));
  };
  const closeDeck = (p) => {
    if (!frame) return;
    frame = null;
    const end = () => {
      closing = null;
      layer.hidden = true;
      layer.replaceChildren();
      stir(); // and the words come back
    };
    if (calm.matches || !p) return end();
    const [from, to, small] = circle(p),
      still = $('img', layer),
      own = `pics/${p.id}-s.webp`;
    for (const f of $$('iframe', layer)) f.remove(); // the slides leave first, then the picture comes and goes to its place
    layer.className = `deck ${tone(p)}`;
    if (still.getAttribute('src') !== own) still.src = own;
    still.animate([{ transform: 'none' }, { transform: small }], {
      duration: 430,
      easing: 'cubic-bezier(.5,0,.3,1)',
      fill: 'forwards',
    });
    closing = layer.animate([{ clipPath: to }, { clipPath: from }], {
      duration: 430,
      easing: 'cubic-bezier(.5,0,.3,1)',
      fill: 'forwards',
    });
    closing.onfinish = () => {
      closing?.cancel();
      end();
    };
  };
  addEventListener('message', (e) => {
    const m = e.data;
    if (!m?.csc4110 || !frame || e.source !== frame.contentWindow) return;
    if (m.home !== undefined) location.hash = /^(ai$|work-|read-)/.test(m.home) ? m.home : 'home';
    else if (m.lecture) {
      const p = places.find((p) => `${p.deck}_interactive.html` === m.lecture);
      if (p) location.hash = p.id + (m.hash && m.hash !== '#s01' ? '-' + m.hash.slice(1) : '');
    } else if (m.at) {
      frame.reveal();
      const lecture = beneath || now,
        asked = parse(); // somebody may already be on the way to another place
      lecture.slide = m.at > 1 ? m.slide : undefined;
      const h = origin(lecture);
      try {
        if (asked.scene === 'deck' && asked.place === lecture.place && location.hash !== h)
          history.replaceState(null, '', h);
      } catch {
        // as in deck.js: too many slides in ten seconds
      }
    }
  });

  // ---------- the open book ----------
  let turned = null; // finishes a page that is still turning
  const show = (el, was) => {
    turned?.();
    for (const v of $$('.view.on')) if (v !== el) v.classList.remove('on');
    if (!el) return;
    el.classList.add('on');
    const a = $('.open', el),
      b = was && $('.open', was);
    if (a && b && innerWidth > 760 && !calm.matches) {
      // one leaf turns over: its front lifts off the old pages, its back comes down on them
      const list = $$('.view'),
        on = list.indexOf(el) > list.indexOf(was),
        [out, into] = on
          ? [$('.leaf:last-child', b), $('.leaf:first-child', a)]
          : [$('.leaf:first-child', b), $('.leaf:last-child', a)],
        way = on ? 1 : -1;
      let move;
      const still = 'visibility:visible;opacity:1;transition:none;';
      was.style.cssText = still + 'z-index:3';
      el.style.cssText = still + 'z-index:2';
      was.classList.add('bare');
      turned = () => {
        turned = null;
        move.onfinish = null;
        for (const m of [lift, move]) m.cancel(); // a leaf left on its edge would keep its page empty
        for (const v of [was, el]) {
          v.style.cssText = '';
          v.classList.remove('bare');
        }
        out.style.visibility = '';
      };
      const lift = out.animate([{ transform: 'none' }, { transform: `rotateY(${-90 * way}deg)` }], {
        duration: 240,
        easing: 'ease-in',
        fill: 'forwards',
      });
      move = lift;
      move.onfinish = () => {
        was.classList.remove('bare');
        el.classList.add('bare');
        was.style.zIndex = 1;
        out.style.visibility = 'hidden';
        move = into.animate([{ transform: `rotateY(${90 * way}deg)` }, { transform: 'none' }], {
          duration: 280,
          easing: 'ease-out',
        });
        move.onfinish = () => turned();
      };
    } else rise(el);
  };
  const plates = new Map();
  const plate = (el) => {
    const box = el && $('.plate .pic', el);
    if (!box) return;
    let d = plates.get(box);
    if (!d) {
      d = picture(box, 0);
      plates.set(box, d);
      const move = (e) => {
        const r = box.getBoundingClientRect(),
          x = (e.clientX - r.left) / r.width,
          y = (e.clientY - r.top) / r.height;
        pose(d, Math.floor(clamp(x, 0, 0.999) * d.cells), clamp(x * 2 - 1, -1, 1), clamp(y * 2 - 1, -1, 1));
      };
      box.addEventListener('pointermove', move);
      box.addEventListener('pointerleave', () => pose(d, d.rest));
    }
  };

  const title = document.title;
  // The hidden parts load their pictures only when somebody opens them.
  const need = (...parts) => {
    for (const e of parts) {
      if (!e || e.classList.contains('used')) continue;
      e.classList.add('used');
      void e.offsetWidth; // so that it can still fade in
    }
  };
  const viewOf = ({ scene: kind, place, card }) => {
    if (kind === 'about') return $('#' + (card || kind));
    if (kind === 'project') return $('#' + place.id);
    return kind === 'read' || kind === 'work' ? $(`#${kind}-${place.id}`) : null;
  };
  const titleOf = ({ scene: kind, place, card }) => {
    if (card) return `${$('h2', $('#' + card)).textContent} · CSC 4110`;
    if (place) return `${{ read: 'Reading: ', work: 'Assignment: ' }[kind] || ''}${place.title} · CSC 4110`;
    return kind === 'home' ? title : `${kind[0].toUpperCase() + kind.slice(1)} · CSC 4110`;
  };
  const toDeck = (next, first) => {
    openDeck(next.place, next.slide);
    if (!first) return;
    now = { scene: 'home' }; // the timeline stands ready behind the lecture
    plan();
    arrive();
    now = next;
  };
  const toTimeline = (next, was, lecture, first) => {
    if (next.scene !== was.scene) fly('on');
    plan();
    if (first) entrance();
    hush(); // at once: on a busy computer the first frame comes late, and the words would show in it
    if (lecture) {
      arrive(); // everything is in its place when the lecture uncovers it
      closeDeck(lecture.place);
    }
  };
  // ---------- what an open page lies on ----------
  let ground = '', // the address of the view or the slide that it was opened from; '' if there is none
    beneath = null, // the lecture that stays open under a note
    opened = 0; // when the page came
  const settleOn = (kind, from) => {
    if (from.scene !== kind) ground = PAGES.includes(from.scene) && kind !== 'about' ? '' : origin(from);
    ground = history.state?.from ?? ground; // the way back, or loading the page again
    try {
      history.replaceState({ from: ground }, '');
    } catch {
      // Safari allows only so many of them; then this page forgets it when it is loaded again
    }
    opened = performance.now();
  };
  // Closes the open page, or what lies open on a slide.
  const shut = () => {
    if (PAGES.includes(now.scene))
      location.hash = ground || Object.keys(TABS).find((name) => TABS[name] === now.scene) || 'home';
    else if (now.scene === 'deck') {
      frame.focus();
      frame.contentWindow.postMessage({ csc4110: true, shut: true }, '*');
    }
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
  const homeOf = (p, kind) => {
    // where a visitor who comes back from this place goes on
    if (kind === 'home') return p.team ? stops[stops.length - 1].link : p.link;
    if (document.activeElement.closest('.bar')) return null; // the tab itself keeps the focus
    if (p.team) return kind === 'projects' && p.link;
    return { lectures: p.link, assignments: p.link, readings: p.book?.link }[kind];
  };
  const go = (first) => {
    const next = parse(),
      was = now,
      lecture = frame && (beneath || was), // the one that is open
      kind = next.scene,
      deck = kind === 'deck',
      stays = lecture && (kind === 'about' || (deck && next.place === lecture.place && next.slide === lecture.slide)),
      el = viewOf(next),
      old = $('.view.on');
    focus = large = null;
    over = null;
    byTouch = false;
    drawing.close();
    clearTimeout(halt?.timer);
    halt = null;
    slid.until = 0;
    for (const p of discs) if (p.pic.to !== p.pic.rest || p.pic.toX) pose(p.pic, p.pic.rest);
    now = next;
    beneath = stays && !deck ? lecture : null;
    layer.inert = !!beneath;
    if (PAGES.includes(kind)) settleOn(kind, first ? next : lecture || was);
    if (lecture) hush(); // only a note shows above a lecture
    if (beneath) {
      views.style.setProperty('--strip', '0px');
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
    scene.dataset.scene = deck ? (first || was.scene === 'deck' ? 'home' : was.scene) : kind;
    scene.classList.toggle('quiet', PAGES.includes(kind));
    scene.inert = deck || kind === 'about';
    // the link of a picture is what a click on it opens, also for a new tab or a copy of its address
    for (const p of lectures) p.link.href = p.work && kindOf() === 'work' ? address('work', p) : p.file;
    tell();
    signs();
    need(el, ['readings', 'read'].includes(kind) && $('.shelf'), ['projects', 'project'].includes(kind) && $('.teams'));
    if (el !== old) {
      show(el, was.scene === 'read' && kind === 'read' ? old : null);
      plate(el);
    }
    if (stays) {
      if (deck) frame.focus();
    } else if (deck) toDeck(next, first);
    else toTimeline(next, was, lecture, first);
    fades();
    document.title = titleOf(next);
    if (deck) return;
    const from = (lecture || was).place,
      back = from && homeOf(from, kind);
    if (el) land($('h2', el));
    else if (back) land(back, { focusVisible: false });
  };
  addEventListener('hashchange', () => go());

  // ---------- a click beside an open page closes it ----------
  // Beside it is all that is not paper, a word, a picture or something to click, and not right next to something to click.
  const AROUND = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => [x * 8, y * 8]));
  const onText = (el, x, y) => {
    // the words of a project and some headings stand on the ground itself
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
    if (now.scene !== 'deck' && !PAGES.includes(now.scene)) return false;
    const el = document.elementFromPoint(x, y); // on a phone, the browser itself may name something close to it
    if (!el || el.closest('.open, .sheet, .note')) return false;
    if (AROUND.some(([a, b]) => document.elementFromPoint(x + a, y + b)?.closest('a[href], button'))) return false;
    const text = el.closest('.brief, .work h2, .work h3');
    return !text || !onText(text, x, y);
  };
  let held = null; // where the finger or the button went down, if that was beside the page
  for (const part of $$('.bar, .room')) {
    part.addEventListener('pointerdown', (e) => {
      const twice = performance.now() - opened < 500; // the second half of a double click that opened the page
      held = !e.button && !twice && aside(e) ? [e.clientX, e.clientY] : null;
    });
    part.addEventListener('click', (e) => {
      if (held && !e.target.closest('a[href], button')) shut();
      held = null;
    });
  }
  for (const end of ['pointerup', 'pointercancel'])
    addEventListener(end, (e) => {
      if (held && Math.hypot(e.clientX - held[0], e.clientY - held[1]) > 9) held = null; // it was pulled
    });

  addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || drawing.open) return;
    const turn = { ArrowRight: 1, ArrowLeft: -1 }[e.key],
      dir = turn || { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') {
      if (PAGES.includes(now.scene)) shut();
      else if (now.scene !== 'home') location.hash = 'home';
      else choose(null);
    } else if (dir && e.target.closest?.('[role=tablist]')) {
      const list = $$('[role=tab]', e.target.closest('[role=tablist]'));
      const to = list[(list.indexOf(e.target) + dir + list.length) % list.length];
      if (to) {
        e.preventDefault();
        to.focus();
        to.click();
      }
    } else if (PAGES.includes(now.scene)) {
      if (!turn || now.scene === 'about' || e.target.closest?.('pre')) return; // these arrows scroll
      const a = turn > 0 ? bar.next : bar.prev;
      if (a.hasAttribute('href')) {
        e.preventDefault();
        a.click();
      }
    } else if (dir && now.scene !== 'deck') {
      const list = now.scene === 'readings' ? books : discs.filter((p) => p.rest?.o),
        i = list.indexOf(focus || itemOf(document.activeElement)),
        to = list[i < 0 ? 0 : clamp(i + dir, 0, list.length - 1)];
      if (to) {
        e.preventDefault();
        to.link.focus({ focusVisible: true });
      }
    }
  });

  // ---------- what scrolls inside shows that more follows ----------
  const fade = (e) => {
    const { overflowY, paddingBottom } = getComputedStyle(e);
    e.style.setProperty('--foot', paddingBottom);
    e.classList.toggle('longer', /auto|scroll/.test(overflowY) && e.scrollHeight - e.clientHeight - e.scrollTop > 8);
  };
  const fades = () => $$('.view.on :is(.note, .open, .leaf, .sheet, .part, .brief, pre)').forEach(fade);
  views.addEventListener('scroll', (e) => fade(e.target), { capture: true, passive: true });

  // ---------- assignments: one step at a time, code to copy ----------
  for (const tabs of $$('[role=tablist]')) {
    const list = $$('[role=tab]', tabs),
      pick = (t) =>
        list.forEach((x) => {
          const on = x === t;
          x.setAttribute('aria-selected', on);
          x.tabIndex = on ? 0 : -1;
          document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
        });
    for (const t of list)
      t.addEventListener('click', () => {
        pick(t);
        fades();
      });
    pick(list[0]);
  }
  for (const b of $$('.copy'))
    b.addEventListener('click', async () => {
      const pre = b.nextElementSibling;
      try {
        await navigator.clipboard.writeText(pre.textContent);
        b.textContent = 'Copied';
      } catch {
        getSelection().selectAllChildren(pre);
        b.textContent = 'Selected';
      }
      setTimeout(() => {
        b.textContent = 'Copy';
      }, 1600);
    });

  // ---------- a diagram, large ----------
  // The browser closes it with Escape, too, and gives the focus back.
  const drawing = $('.magnified');
  let enlarged = 0;
  for (const b of $$('.draw'))
    b.addEventListener('click', () => {
      drawing.style.cssText = b.parentElement.style.cssText; // its size
      drawing.replaceChildren($('svg', b).cloneNode(true));
      drawing.showModal();
      enlarged = performance.now();
    });
  drawing.addEventListener('click', () => {
    if (performance.now() - enlarged > 400) drawing.close(); // before that it is the second half of a double click
  });

  // ========== the first seconds: the semester draws itself ==========
  const entrance = () => {
    arrive();
    if (calm.matches || document.hidden || now.scene !== 'home') return;
    fly('in');
    const t0 = performance.now(),
      flat = main();
    for (const p of places) {
      const n = p.s.now;
      Object.assign(n, { x: n.px, y: n.py, d: 0, o: 0, n: 0, r: 0, w: 0 });
      p.s.wait = t0 + 160 + p.i * 46;
      p.s.put(n);
    }
    all.now.team = 0;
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
      const list = flat ? [1, 6, 13] : [1, 6];
      for (const i of list) {
        if (seen || now.scene !== 'home') return;
        const p = places[i];
        choose(p);
        await new Promise((r) => setTimeout(r, 480));
        for (let k = 0; k < p.pic.cells && !seen && focus === p; k++) {
          pose(p.pic, k, k % 2 ? 0.5 : -0.5, 0.2);
          describe();
          await new Promise((r) => setTimeout(r, 420));
        }
        if (seen) {
          if (focus === p) return;
        } else choose(null);
      }
    }, 2600);
  };
  measure();
  go(true);
  new ResizeObserver(() => {
    const w = scene.clientWidth,
      h = scene.clientHeight;
    requestAnimationFrame(fades);
    if (now.scene === 'deck' || beneath || (w === W && h === H)) return; // behind a lecture nothing moves
    plan();
    describe();
    arrive();
  }).observe(scene);
  document.fonts?.ready.then(() => {
    measure();
    plan();
    fades();
  });
  addEventListener('load', async () => {
    if (navigator.connection?.saveData || !matchMedia('(hover: hover)').matches) return; // phones load a picture when it is needed
    await new Promise((r) => setTimeout(r, 3000));
    for (const p of lectures) {
      if (document.hidden) return;
      await image(`pics/${p.id}.webp`).catch(() => {});
    }
    need(...$$('.view, .shelf, .teams'));
  });
}
