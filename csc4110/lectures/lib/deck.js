// The lecture player: one file for all 25 lectures. Nothing here knows what a slide says; it only makes the pictures move.
//   steps    every slide builds itself step by step; the bar below it goes back to any step
//   links    pointing at a sentence lights up its part of the drawing, and the other way round; a click plays that part
//   camera   a click on a drawing, photo, tile or terminal zooms in; drag and wheel move around in it
//   photos   lean with the pointer, using a depth map of each photo
//   terminal commands type themselves, and the output follows
{
  const $ = (q, e = document) => e.querySelector(q),
    $$ = (q, e = document) => [...e.querySelectorAll(q)];
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v)),
    make = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };
  const body = document.body,
    stage = $('#stage'),
    card = $('.reveal'),
    plane = $('.slides'),
    slides = $$('.slides > section'),
    N = slides.length;
  const calm = matchMedia('(prefers-reduced-motion: reduce)'),
    inside = window.parent !== window;
  const tell = (m) => window.parent.postMessage({ csc4110: true, ...m }, '*');

  // ---------- steps ----------
  const stepOf = new Map(),
    plan = slides.map((s) => {
      const parts = $$('.fragment', s),
        marks = [...new Set(parts.map((p) => +(p.dataset.fragmentIndex ?? 0)))].sort((a, b) => a - b);
      parts.forEach((p) => stepOf.set(p, marks.indexOf(+(p.dataset.fragmentIndex ?? 0)) + 1));
      return { parts, n: marks.length };
    });
  let at = -1,
    step = 0,
    auto = !calm.matches,
    timer = 0;
  const words = (k) =>
    plan[at].parts
      .filter((p) => stepOf.get(p) === k && !p.closest('svg'))
      .reduce((n, p) => n + p.textContent.trim().length, 0);
  const draw = (part) => {
    // lines draw themselves, everything else fades in
    if (calm.matches || !part.animate) return;
    let i = 0;
    for (const e of $$('line,path,polyline,polygon,rect,circle,ellipse', part).slice(0, 46)) {
      if (
        e.closest('defs,marker,.who') ||
        e.hasAttribute('stroke-dasharray') ||
        e.classList.contains('sweep') ||
        e.classList.contains('ticker')
      )
        continue;
      const c = getComputedStyle(e);
      if (c.stroke === 'none' || !parseFloat(c.strokeWidth)) continue;
      let l;
      try {
        l = e.getTotalLength();
      } catch {
        continue;
      }
      if (!l || l > 4000) continue;
      e.animate(
        [
          { strokeDasharray: `${l} ${l}`, strokeDashoffset: l, fillOpacity: 0 },
          { strokeDasharray: `${l} ${l}`, strokeDashoffset: 0, fillOpacity: 0, offset: 0.7 },
          { strokeDasharray: `${l} ${l}`, strokeDashoffset: 0 },
        ],
        { duration: 520, delay: Math.min(i++ * 26, 620), easing: 'ease-out', fill: 'backwards' },
      );
    }
  };
  const said = (live, chosen = 0) =>
    slides[at].dispatchEvent(new CustomEvent('step', { detail: { step, live, chosen } })); // for lib/scenes.js
  const setStep = (k, live = true, heard = false) => {
    const { parts, n } = plan[at];
    release();
    k = clamp(k, 0, n);
    const up = k > step;
    for (const p of parts) {
      const s = stepOf.get(p),
        on = s <= k,
        was = p.classList.contains('visible');
      p.classList.toggle('visible', on);
      p.classList.toggle('current-fragment', s === k);
      if (on && !was && live && !p.classList.contains('fade-out')) {
        if (p.closest('svg')) draw(p);
        $$('.term', p)
          .concat(p.matches('.term') ? [p] : [])
          .forEach(type);
      }
    }
    step = k;
    marks();
    if (!heard) said(live && up);
    if (live && up && rolls() && !cam) follow(k);
  };
  const stop = () => {
    clearTimeout(timer);
    timer = 0;
    marks();
  };
  const replay = (k) => {
    // what this step shows builds itself once more
    for (const p of plan[at].parts)
      if (stepOf.get(p) === k && p.classList.contains('visible') && !p.classList.contains('fade-out')) {
        if (p.closest('svg')) draw(p);
        for (const a of $$('.topple, .sweep', p).flatMap((e) => e.getAnimations())) {
          a.currentTime = 0;
          a.play();
        }
        $$('.term', p)
          .concat(p.matches('.term') ? [p] : [])
          .forEach(type);
      }
    said(k > 0, k);
  };
  const walk = (k) => {
    // to a step that somebody chose: it plays, also on the way back
    stop();
    k = clamp(k, 0, plan[at].n);
    const again = k <= step;
    setStep(k, true, true);
    if (!again) return said(true, k);
    replay(k);
    if (rolls() && !cam) follow(k);
  };
  plane.addEventListener('taken', ({ detail: k }) => {
    // somebody plays with a drawing: the slide stops playing by itself, and shows the sentences up to this one
    stop();
    if (k > step) setStep(k, true, true);
  });
  const play = (ms) => {
    clearTimeout(timer);
    if (step >= plan[at].n) {
      timer = 0;
      marks();
      return;
    }
    timer = setTimeout(
      () => {
        const moving = $('[aria-busy="true"]', slides[at]); // a drawing that plays is not cut short
        if (!moving) setStep(step + 1);
        play(moving && 200);
      },
      ms || (step ? clamp(500 + words(step) * 17, 800, 2300) : 550),
    );
    marks();
  };

  // ---------- people and things: whatever is pointed at comes closer ----------
  const person = new Map();
  let met = null;
  const figure = (w) => {
    if (!person.has(w)) {
      const [x, y, wide, high] = ['x', 'y', 'width', 'height'].map((k) => +w.getAttribute(k));
      person.set(w, { f: 1, side: [0.5, 1], x, y, w: wide, h: high, run: 0 });
    }
    return person.get(w);
  };
  // It never grows over a word: it gets as large as the free room next to it allows, upwards from its feet if it can,
  // else to another side. The point that stays where it is, as a share of its width and height:
  const SIDES = [0.5, 0.25, 0.75, 0, 1].map((x) => [x, 1]);
  for (const y of [0.75, 0.5, 0.25, 0]) SIDES.push([0.5, y], [0, y], [1, y]);
  const wordsBeside = (el) => {
    // where the words of the slide are on the screen, without those in the element itself
    const words = [],
      range = document.createRange(),
      walk = document.createTreeWalker(slides[at], NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (!n.data.trim() || el.contains(n)) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects())
        words.push([r.left - 2, r.top + r.height * 0.2 - 1, r.right + 2, r.bottom - r.height * 0.12 + 1]);
    }
    return words;
  };
  const room = (w) => {
    const p = figure(w),
      thing = w.classList.contains('thing'),
      m = w.parentNode.getScreenCTM(),
      edge = stage.getBoundingClientRect(),
      words = wordsBeside(w);
    const onScreen = (x, y, wide, high) => {
      const spots = [x, x + wide].flatMap((u) =>
        [y, y + high].map((v) => [m.a * u + m.c * v + m.e, m.b * u + m.d * v + m.f]),
      );
      return [Math.min, Math.max].flatMap((end) => [0, 1].map((k) => end(...spots.map((q) => q[k]))));
    };
    const free = (f, [sx, sy]) => {
      const [wide, high] = [p.w * f, p.h * f],
        [x, y] = [p.x - sx * (wide - p.w), p.y - sy * (high - p.h)],
        [l, t, r, b] = onScreen(x, y, wide, high),
        parts = thing
          ? [onScreen(x - wide * 0.05, y - high * 0.05, wide * 1.1, high * 1.1)] // a thing also moves a little
          : [
              onScreen(x + wide * 0.08, y, wide * 0.84, high), // above the shoulders a figure is narrower than its box
              onScreen(x, y + high * 0.75, wide, high * 0.25),
            ];
      return (
        Math.min(l - edge.left, t - edge.top, edge.right - r, edge.bottom - b) > 0 &&
        !words.some((q) => parts.some((a) => a[2] > q[0] && a[0] < q[2] && a[3] > q[1] && a[1] < q[3]))
      );
    };
    for (let f = thing ? 2.2 : 1.55; f > 1.04; f -= 0.05) for (const side of SIDES) if (free(f, side)) return [f, side];
    return [1, SIDES[0]];
  };
  const lean = (w, to, side) => {
    const p = figure(w);
    cancelAnimationFrame(p.run);
    const a = p.f,
      [sx, sy] = (p.side = side || p.side),
      t0 = performance.now(),
      ms = calm.matches ? 1 : 200;
    const tick = (t) => {
      const k = clamp((t - t0) / ms),
        e = 1 - (1 - k) ** 3,
        f = (p.f = a + (to - a) * e);
      w.setAttribute('width', p.w * f);
      w.setAttribute('height', p.h * f);
      w.setAttribute('x', p.x - p.w * (f - 1) * sx);
      w.setAttribute('y', p.y - p.h * (f - 1) * sy);
      if (k < 1) p.run = requestAnimationFrame(tick);
    };
    p.run = requestAnimationFrame(tick);
  };
  stage.addEventListener('pointerover', (e) => {
    const w = e.target.closest?.('.who') || null;
    if (w === met) return;
    if (met) lean(met, 1);
    met = w;
    if (w) lean(w, ...room(w));
  });
  stage.addEventListener('pointerleave', () => {
    if (met) lean(met, 1);
    met = null;
  });

  // ---------- the bars ----------
  const list = $('.list'),
    foot = $('.foot'),
    marksBox = $('.marks'),
    less = $('.less'), // one step back
    onward = $('.onward'), // one step on
    count = $('.count'),
    playBtn = $('.play'),
    nextBtn = $('.next'),
    prevBtn = $('.prev'),
    tip = $('.tip');
  const names = slides.map((s, i) => {
    const b = make('button');
    b.type = 'button';
    b.append(make('i', '', i + 1), make('span', '', $('h2', s).textContent));
    b.addEventListener('click', () => {
      unlist();
      near();
      show(i);
    });
    list.append(b);
    return b;
  });
  // What lies open on a slide: the list in a narrow window (in a wide one it always has its place), or an enlarged picture
  const listed = () => body.classList.contains('listed') && !!$('.lister').offsetParent,
    unlist = () => body.classList.remove('listed');
  const shut = () => {
    if (listed()) unlist();
    else if (cam) near();
    else return false;
    return true;
  };
  // A click beside it closes it, also on a free part of the bars, but not right next to a button.
  const AROUND = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => [x * 8, y * 8]));
  for (const part of [$('.top'), foot, list])
    part.addEventListener('click', (e) => {
      if (e.target.closest('button, a') || (part === list && listed())) return;
      if (!AROUND.some(([x, y]) => document.elementFromPoint(e.clientX + x, e.clientY + y)?.closest('button, a')))
        shut();
    });
  addEventListener('message', (e) => {
    if (inside && e.source === window.parent && e.data?.csc4110 && e.data.shut) shut(); // a click on the page's own bar
  });
  const marks = () => {
    const n = plan[at].n;
    if (marksBox.children.length !== n) {
      marksBox.replaceChildren(
        ...Array.from({ length: n }, (_, i) => {
          const b = make('button');
          b.type = 'button';
          b.setAttribute('aria-label', `Step ${i + 1} of ${n}`);
          b.addEventListener('click', () => walk(i + 1));
          return b;
        }),
      );
    }
    less.disabled = step < 2;
    onward.disabled = step >= n;
    [...marksBox.children].forEach((b, i) => {
      b.className = i < step ? 'done' : '';
      if (i === step - 1) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
    });
    const busy = !!timer;
    playBtn.classList.toggle('busy', busy);
    playBtn.hidden = !n;
    playBtn.setAttribute('aria-label', busy ? 'Pause' : step < n ? 'Play the steps' : 'Play the steps again');
  };
  playBtn.addEventListener('click', () => {
    if (timer) {
      auto = false;
      stop();
    } else {
      auto = true;
      if (step >= plan[at].n) setStep(0, false);
      play();
    }
  });
  const forward = () => {
    if (step < plan[at].n && (timer || !auto)) {
      if (timer) {
        stop();
        setStep(plan[at].n);
      } else setStep(step + 1);
    } else if (at < N - 1) show(at + 1);
    else if (body.dataset.next) open(body.dataset.next);
  };
  const back = () => {
    if (!auto && step > 0) setStep(step - 1);
    else if (at > 0) show(at - 1, !auto);
  };
  less.addEventListener('click', () => walk(step - 1));
  onward.addEventListener('click', () => walk(step + 1));
  nextBtn.addEventListener('click', () => forward());
  prevBtn.addEventListener('click', () => back());
  $('.lister').addEventListener('click', () => {
    body.classList.toggle('listed');
    names[at].scrollIntoView({ block: 'center' });
  });
  $('.full').addEventListener('click', () => {
    const d = document;
    if (d.fullscreenElement) d.exitFullscreen();
    else d.documentElement.requestFullscreen?.().catch(() => {});
  });
  if (!document.fullscreenEnabled) $('.full').hidden = true;
  if (inside) {
    body.classList.add('inside');
    foot.prepend($('.lister'));
    foot.append($('.full'));
  } // the page around it has the title and the way home

  // ---------- moving between slides, lectures and the timeline ----------
  const label = (i, from) => {
    // the list, the counter and the two buttons
    const last = i === N - 1,
      next = last && body.dataset.next ? body.dataset.nextName : '',
      r = names[i];
    names.forEach((b, k) => {
      if (k === i) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    if (r.offsetParent)
      list.scrollTo({
        top: r.offsetTop - list.clientHeight / 2 + 20,
        behavior: from < 0 || calm.matches ? 'auto' : 'smooth',
      });
    count.textContent = `${i + 1} / ${N}`;
    prevBtn.disabled = i === 0;
    nextBtn.classList.toggle('on', !!next);
    $('span', nextBtn).textContent = next;
    nextBtn.setAttribute('aria-label', next ? 'Next lecture: ' + next : 'Next slide');
    nextBtn.disabled = last && !next;
  };
  const show = (i, whole = false) => {
    i = clamp(i, 0, N - 1);
    if (i === at) return;
    near();
    lens.off();
    unlink();
    clearTimeout(timer);
    timer = 0;
    const from = at;
    slides[at]?.classList.remove('present');
    at = i;
    step = 0;
    slides[i].classList.add('present');
    fit();
    plan[i].parts.forEach((p) => p.classList.remove('visible', 'current-fragment'));
    card.scrollTop = 0;
    $$('.pan', slides[i]).forEach((p) => (p.scrollLeft = 0));
    label(i, from);
    if (!calm.matches && from >= 0)
      slides[i].animate(
        [
          { opacity: 0, transform: `translateX(${i > from ? 26 : -26}px)` },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 260, easing: 'ease-out' },
      );
    $$('.term', slides[i]).forEach((t) => {
      fitTerm(t);
      if (!t.closest('.fragment:not(.fade-out)')) type(t);
    });
    if (whole || calm.matches) setStep(plan[i].n, false);
    else {
      marks();
      said(false);
      if (auto) play();
    }
    const h = '#' + slides[i].id;
    try {
      if (location.hash !== h) history.replaceState(null, '', h);
    } catch {
      // Safari allows only so many in ten seconds, and a held arrow key asks for more: the next slide writes its address
    }
    if (inside) tell({ at: i + 1, slide: slides[i].id });
  };
  const open = (file, hash = '') => {
    if (inside) tell({ lecture: file, hash });
    else location.href = file + hash;
  };
  const home = (to) => {
    if (inside) tell({ home: to || body.dataset.id });
    else location.href = '../index.html' + (to ? '#' + to : '');
  };
  document.addEventListener('click', (e) => {
    if (listed() && !e.target.closest('.list, .lister')) unlist();
    const a = e.target.closest('a[href]');
    if (!a) return;
    const h = a.getAttribute('href');
    if (/^\.\.\/index\.html/.test(h)) {
      e.preventDefault();
      home(h.split('#')[1]);
    } else if (/^Lecture_/.test(h)) {
      e.preventDefault();
      const [f, x] = h.split('#');
      if (location.pathname.endsWith('/' + f)) show(slides.findIndex((s) => s.id === x));
      else open(f, x ? '#' + x : '');
    }
  });
  addEventListener('hashchange', () => {
    const i = slides.findIndex((s) => '#' + s.id === location.hash);
    if (i >= 0) show(i);
  });
  const down = (dir) => {
    if (rolls()) card.scrollBy({ top: dir * 160, behavior: calm.matches ? 'auto' : 'smooth' });
    else walk(step + dir);
  };
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.target.closest('textarea,input')) return;
    const k = e.key;
    if (k === 'Escape') {
      if (!shut()) home();
      return;
    }
    if (k === ' ' && e.target.closest('button,a')) return;
    if (/^Arrow(Left|Right)$/.test(k) && e.target.matches('.pan')) {
      e.preventDefault(); // the keys move the large drawing
      e.target.scrollBy({ left: k === 'ArrowLeft' ? -120 : 120, behavior: calm.matches ? 'auto' : 'smooth' });
      return;
    }
    const f = {
      ArrowRight: forward,
      PageDown: forward,
      ' ': forward,
      ArrowLeft: back,
      PageUp: back,
      ArrowDown: () => down(1),
      ArrowUp: () => down(-1),
      Home: () => show(0),
      End: () => show(N - 1),
      '+': () => zoomBy(1.25),
      '=': () => zoomBy(1.25),
      '-': () => zoomBy(0.8),
      p: () => playBtn.click(),
    }[k];
    if (f) {
      e.preventDefault();
      f();
    }
  });

  // ---------- size: a 1000 by 750 card where there is room for it, one column of text and pictures on a phone ----------
  let flow = false,
    low = false,
    scale = 1,
    cam = null;
  const SMALL = 0.62, // at a smaller scale the words of a drawing are hard to read
    rolls = () => flow || low; // the slide may be higher than its window
  for (const s of slides)
    for (const e of s.children) {
      const w = parseFloat(e.style.width);
      if (
        w &&
        w < 330 &&
        (e.matches('img, svg') || e.querySelector('svg.fig, img')) &&
        !e.querySelector('li, .pywin, .term')
      ) {
        e.style.setProperty('--w', w);
        e.classList.add('small');
      }
    } // a small picture stays small on a phone
  const paper = () => (flow ? [plane.offsetWidth, plane.offsetHeight] : [1000, 750]); // a slide before anything is enlarged
  const place = (smooth = false) => {
    const W = stage.clientWidth,
      H = stage.clientHeight,
      [pw, ph] = paper();
    scale = flow ? 1 : low ? Math.min(W / pw, 0.8) : Math.min(W / pw, H / ph);
    card.style.transition = plane.style.transition = smooth && !calm.matches ? '' : 'none';
    const w = cam ? W : pw * scale,
      h = cam ? H : Math.min(H, ph * scale);
    card.style.width = flow ? '' : w + 'px';
    card.style.height = flow ? '' : h + 'px';
    if (cam) {
      const k = scale * cam.k,
        x = clamp(w / 2 - cam.x * k, Math.min(0, w - pw * k), Math.max(0, w - pw * k)),
        y = clamp(h / 2 - cam.y * k, Math.min(0, h - ph * k), Math.max(0, h - ph * k));
      cam.x = (w / 2 - x) / k;
      cam.y = (h / 2 - y) / k;
      plane.style.transform = `translate(${x}px,${y + card.scrollTop}px) scale(${k})`;
    } else plane.style.transform = flow ? '' : `scale(${scale})`;
  };
  const moves = (box, on, label) => {
    // what scrolls can be reached with the keyboard, and says what it is
    for (const [name, value] of Object.entries({ tabindex: 0, role: 'region', 'aria-label': label }))
      if (on) box.setAttribute(name, value);
      else box.removeAttribute(name);
  };
  const fit = () => {
    const W = stage.clientWidth,
      H = stage.clientHeight,
      small = Math.min(W / 1000, H / 750) < SMALL,
      fine = slides[at]?.classList.contains('column'), // its drawing has small words: it gets the whole width
      f = W < 700 ? small || H > W * 1.02 : small && fine,
      l = small && !f;
    if (f !== flow || l !== low) {
      near();
      flow = f;
      low = l;
      body.classList.toggle('flow', f);
      body.classList.toggle('low', l);
      moves(card, f || l, 'Slide'); // there a slide scrolls
      $$('.pan').forEach((p) => moves(p, f, 'A large drawing, it moves sideways'));
    }
    place();
    if (at >= 0) $$('.term', slides[at]).forEach(fitTerm);
  };
  const seek = (parts) => {
    // moves the slide until these parts of it are in sight
    if ($('[data-scene]', slides[at])) return; // a drawing that plays stays in sight
    const behavior = calm.matches ? 'auto' : 'smooth',
      b = card.getBoundingClientRect(),
      seen = parts.map((p) => [p, p.getBoundingClientRect()]).filter(([, r]) => r.width && r.height);
    if (!seen.length) return;
    const [first, r] = seen[0], // the first of them; of a high one, its beginning
      room = b.height - 56;
    if (r.top < b.top + 8 || Math.min(r.bottom, r.top + room) > b.bottom - 16)
      card.scrollBy({ top: r.height > room ? r.top - b.top - 24 : r.bottom - b.bottom + 40, behavior });
    const pan = first.closest('.pan');
    if (pan) {
      const p = pan.getBoundingClientRect();
      if (r.left < p.left || r.right > p.right)
        pan.scrollBy({ left: r.left + Math.min(r.width, p.width) / 2 - p.left - p.width / 2, behavior });
    }
  };
  const follow = (k) => seek(plan[at].parts.filter((p) => stepOf.get(p) === k && !p.classList.contains('fade-out')));

  // ---------- camera ----------
  const outer = (e) => {
    let s = e.closest('svg');
    while (s && s.parentElement.closest('svg')) s = s.parentElement.closest('svg');
    return s;
  };
  const target = (e) => {
    if (!e.closest || !e.closest('.slides') || e.closest('a,button,textarea,.pywin,.no-zoom')) return null;
    if (flow && e.closest('.pan')) return null; // it is large already, and moves under the finger
    const photo = e.closest('img, svg image:not(.who image)');
    if (photo && !photo.closest('.who')) return photo;
    const box = e.closest('.term, .tile');
    if (box) return box;
    const s = outer(e);
    return s && s.viewBox.baseVal && s.viewBox.baseVal.width >= 60 ? s : null;
  };
  const goTo = (el, x, y) => {
    const r = el.getBoundingClientRect(),
      b = plane.getBoundingClientRect(),
      s = stage.getBoundingClientRect(),
      whole = Math.min(s.width / r.width, s.height / r.height) / 1.05,
      wide = rolls() && whole < 1.6, // on a phone most drawings are as wide as the screen already:
      k = wide ? clamp(1000 / s.width, 1.6, 3) : clamp(whole, 1.2, 5); // they open as large as on a full slide
    // What comes to the middle of the window: the middle of the picture. Of a wide one, the part that keeps the spot
    // under the finger where it is and shows as much of the picture as possible.
    const middle = (from, size, finger, off, room) => {
      const ends = [from + room / 2, from + size - room / 2];
      return wide ? clamp(finger - off / k, Math.min(...ends), Math.max(...ends)) : from + size / 2;
    };
    cam = {
      x: middle(r.left - b.left, r.width, x - b.left, x - s.left - s.width / 2, s.width / k) / scale,
      y: middle(r.top - b.top, r.height, y - b.top, y - s.top - s.height / 2, s.height / k) / scale,
      k,
    };
    body.classList.add('zoomed');
    place(true);
  };
  const near = () => {
    if (!cam) return;
    cam = null;
    body.classList.remove('zoomed');
    place(true);
  };
  const zoomBy = (f, x, y) => {
    if (rolls() && !cam) return; // there the browser's own pinch enlarges the words, too
    const r = card.getBoundingClientRect();
    x ??= r.left + r.width / 2;
    y ??= r.top + r.height / 2;
    const b = plane.getBoundingClientRect(),
      k0 = b.width / paper()[0],
      px = (x - b.left) / k0,
      py = (y - b.top) / k0,
      k = clamp((k0 / scale) * f, 1, 6);
    if (k <= 1.02) {
      near();
      return;
    }
    const first = !cam;
    cam = { k, x: 0, y: 0 };
    body.classList.add('zoomed');
    const W = stage.clientWidth,
      H = stage.clientHeight,
      s = stage.getBoundingClientRect();
    cam.x = px + (s.left + W / 2 - x) / (scale * k);
    cam.y = py + (s.top + H / 2 - y) / (scale * k);
    place(first);
  };
  let press = null;
  const fingers = new Map();
  stage.addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest('textarea,button,a')) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      press = { pinch: Math.hypot(a[0] - b[0], a[1] - b[1]) };
      return;
    }
    const pan = flow && !!e.target.closest('.pan'); // there a finger moves the drawing, and never the slides
    press = { x: e.clientX, y: e.clientY, cx: cam?.x, cy: cam?.y, moved: false, el: target(e.target), pan };
    if (!press.el) press.say = e.target.closest('.shows.visible');
  });
  addEventListener('pointermove', (e) => {
    if (!press) return;
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (press.pinch) {
      if (fingers.size < 2) return;
      const [a, b] = [...fingers.values()],
        d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (Math.abs(d / press.pinch - 1) > 0.03) {
        zoomBy(d / press.pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        press.pinch = d;
      }
      return;
    }
    const dx = e.clientX - press.x,
      dy = e.clientY - press.y;
    if (Math.hypot(dx, dy) > 7) press.moved = true;
    if (press.moved && cam) {
      cam.x = press.cx - dx / (scale * cam.k);
      cam.y = press.cy - dy / (scale * cam.k);
      place();
      lens.off();
    }
  });
  const tap = (p) => {
    if (cam) near();
    else if (p.el) {
      rest();
      goTo(p.el, p.x, p.y);
    } else if (p.say && (asked !== p.say || !linked)) hold(p.say);
    else release();
  };
  const swipe = (dx) => {
    if (dx > 0) {
      if (at > 0) show(at - 1);
      return;
    }
    if (step < plan[at].n) {
      stop();
      setStep(plan[at].n);
    }
    if (at < N - 1) show(at + 1);
  };
  const lift = (e) => {
    fingers.delete(e.pointerId);
    const p = press;
    if (!fingers.size) press = null;
    if (!p || p.pinch || e.type === 'pointercancel') return;
    if (listed()) {
      unlist();
      return;
    }
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y,
      sideways = Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.6;
    if (!p.moved) tap(p);
    else if (sideways && e.pointerType !== 'mouse' && !cam && !p.pan) swipe(dx);
  };
  addEventListener('pointerup', lift);
  addEventListener('pointercancel', lift);
  stage.addEventListener(
    'wheel',
    (e) => {
      if (rolls() || e.target.closest('.pywin')) return;
      if (!cam && !e.ctrlKey) return;
      e.preventDefault();
      lens.off();
      zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)), e.clientX, e.clientY);
    },
    { passive: false },
  );
  stage.addEventListener('dragstart', (e) => e.preventDefault());

  // ---------- links between the words and the drawing ----------
  let linked = 0,
    held = 0, // the step whose sentence somebody has clicked: its light stays
    asked = null, // that sentence; a second one may belong to the same step
    wish = 0,
    rewound = false;
  const drawn = (p) => p.closest('svg, .term') || p.matches('img') || p.querySelector('svg.fig, img, .term'); // a part of a picture, not a sentence
  const later = (k, parts) => parts.filter((p) => p.matches('.fade-out') && stepOf.get(p) > k && drawn(p)); // they go after step k
  const rewind = (k) =>
    plan[at].parts.forEach((p) => {
      if (drawn(p)) p.classList.toggle('visible', stepOf.get(p) <= k);
    }); // the drawings as they were at step k; the sentences stay
  const unlink = () => {
    clearTimeout(wish);
    if (!linked) return;
    linked = 0;
    if (rewound) {
      rewound = false;
      rewind(step);
    }
    const s = slides[at];
    s?.classList.remove('linked');
    $$('.lit', s).forEach((p) => p.classList.remove('lit'));
    $$('.dim', s).forEach((p) => p.classList.remove('dim'));
  };
  const link = (k) => {
    if (linked === k) return;
    unlink();
    const s = slides[at],
      stood = later(k, plan[at].parts);
    if (k < step && stood.some((p) => stepOf.get(p) <= step)) {
      rewound = true;
      rewind(k);
    }
    const seen = plan[at].parts.filter((p) => p.classList.contains('visible') && !p.classList.contains('fade-out')),
      mine = seen.filter((p) => stepOf.get(p) === k),
      shown = (p) => !p.matches('.visible') && !p.parentElement.closest('.fragment:not(.visible, .fade-out)');
    if (!mine.some(drawn)) mine.push(...stood.filter(shown).slice(0, 1)); // the sentence speaks of what stands there
    const rest = seen.filter((p) => stepOf.get(p) !== k && !mine.some((m) => m.contains(p) || p.contains(m)));
    if (!mine.length || (!rewound && (!rest.length || !mine.some((p) => drawn(p) || p.matches('.tile')))))
      return;
    linked = k;
    s.classList.add('linked');
    mine.forEach((p) => p.classList.add('lit'));
    rest.forEach((p) => p.classList.add('dim'));
  };
  const leave = () => {
    if (held) link(held);
    else unlink();
  };
  const release = () => {
    held = 0;
    asked = null;
    unlink();
  };
  const hold = (say) => {
    // a click on a sentence: its part of the drawing lights up and builds itself once more
    const k = stepOf.get(say);
    stop();
    link(k);
    held = k;
    asked = say;
    replay(k);
    $$('.lit.fade-out .term, .term.lit.fade-out', slides[at]).forEach(type);
    if (rolls())
      seek(linked ? $$('.lit', slides[at]).filter(drawn) : plan[at].parts.filter((p) => stepOf.get(p) === k && drawn(p)));
  };
  slides.forEach((s, i) => {
    // the sentences whose click shows something in the drawing; one that holds a button has its own answer
    const plays = $('[data-scene]', s),
      inside = new Set(plan[i].parts.filter(drawn).map((p) => stepOf.get(p)));
    for (const p of plan[i].parts) {
      const k = stepOf.get(p);
      p.classList.toggle(
        'shows',
        !drawn(p) && !$('button', p) && (!!plays || inside.has(k) || !!later(k, plan[i].parts).length),
      );
    }
  });
  stage.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || press?.moved || at < 0) return;
    const p = e.target.closest?.('.fragment');
    clearTimeout(wish);
    if (!p || !slides[at].contains(p) || !p.classList.contains('visible')) {
      wish = setTimeout(leave, 120);
      return;
    }
    const k = stepOf.get(p);
    wish = setTimeout(() => link(k), linked ? 40 : 110);
  });
  stage.addEventListener('pointerleave', () => {
    clearTimeout(wish);
    wish = setTimeout(leave, 120);
  });

  // ---------- photos that lean ----------
  // For each pixel the shader follows the line of sight into the depth map, so near parts move more than far ones.
  const lens = (() => {
    let gl,
      cv,
      U,
      loop = 0,
      live = null;
    const pics = new Map(),
      pointer = [0, 0],
      lean = [0, 0];
    const start = () => {
      cv = make('canvas', 'lens');
      gl = cv.getContext('webgl', { antialias: false, alpha: false, depth: false, preserveDrawingBuffer: false });
      if (!gl) return false;
      const pr = gl.createProgram();
      const V = 'attribute vec2 v;varying vec2 p;void main(){p=vec2(v.x,-v.y)*.5+.5;gl_Position=vec4(v,0.,1.);}',
        F = `precision highp float;varying vec2 p;uniform sampler2D c,z;uniform vec2 lean;uniform vec4 crop;
      float d(vec2 u){return texture2D(z,clamp(u,.003,.997)).r;}
      void main(){vec2 u=crop.xy+p*crop.zw;u=(u-.5)/1.06+.5;vec2 q0=u-lean*.5;float e0=d(q0)-1.;vec2 q=q0;for(int i=1;i<=26;i++){float h=1.-float(i)/26.;vec2 r=u-lean*(h-.5);float e=d(r)-h;if(e>=0.){q=mix(r,q0,clamp(e/max(e-e0,.0001),0.,1.));break;}e0=e;q0=r;q=r;}
      vec2 s=vec2(.004,0.);vec2 g=vec2(d(q+s.xy)-d(q-s.xy),d(q+s.yx)-d(q-s.yx));vec3 k=texture2D(c,clamp(q,.001,.999)).rgb;k*=1.+clamp(dot(g,lean)*-26.,-.14,.14);gl_FragColor=vec4(k,1.);}`;
      for (const [t, s] of [
        [gl.VERTEX_SHADER, V],
        [gl.FRAGMENT_SHADER, F],
      ]) {
        const x = gl.createShader(t);
        gl.shaderSource(x, s);
        gl.compileShader(x);
        gl.attachShader(pr, x);
      }
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return false;
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const v = gl.getAttribLocation(pr, 'v');
      gl.enableVertexAttribArray(v);
      gl.vertexAttribPointer(v, 2, gl.FLOAT, false, 0, 0);
      U = {};
      for (const n of ['c', 'z', 'lean', 'crop']) U[n] = gl.getUniformLocation(pr, n);
      gl.uniform1i(U.c, 0);
      gl.uniform1i(U.z, 1);
      cv.addEventListener('webglcontextlost', (e) => {
        // the browser took it away: the next photo starts afresh
        off();
        e.target.remove();
        gl = null;
        pics.clear();
      });
      document.body.append(cv);
      return true;
    };
    const load = async (url) => {
      const im = new Image();
      im.src = url;
      await im.decode();
      return im;
    };
    const tex = (im) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [n, x] of [
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      ])
        gl.texParameteri(gl.TEXTURE_2D, n, x);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
      return t;
    };
    const frame = () => {
      const l = live;
      if (!l?.crop) return; // none, or the next one is still loading
      lean[0] += (pointer[0] - lean[0]) * 0.16;
      lean[1] += (pointer[1] - lean[1]) * 0.16;
      gl.viewport(0, 0, cv.width, cv.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, l.c);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, l.z);
      gl.uniform2f(U.lean, lean[0] * 0.065, lean[1] * 0.065);
      gl.uniform4f(U.crop, ...l.crop);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      cv.style.opacity = 1;
      loop = requestAnimationFrame(frame);
    };
    // where a photo of this shape (width by height) stands in its element, and which part of it shows
    const spot = (el, shape) => {
      const r = el.getBoundingClientRect(),
        b = r.width / r.height,
        svg = el.namespaceURI.includes('svg'),
        par = el.getAttribute('preserveAspectRatio') || '',
        fitted = getComputedStyle(el).objectFit,
        cover = svg ? /slice/.test(par) : fitted === 'cover',
        fill = svg ? par === 'none' : fitted === 'fill',
        at = { x: r.left, y: r.top, w: r.width, h: r.height, crop: [0, 0, 1, 1] };
      if (cover) at.crop = shape > b ? [(1 - b / shape) / 2, 0, b / shape, 1] : [0, (1 - shape / b) / 2, 1, shape / b];
      else if (!fill && shape > b) {
        at.h = r.width / shape;
        at.y += (r.height - at.h) / 2;
      } else if (!fill) {
        at.w = r.height * shape;
        at.x += (r.width - at.w) / 2;
      }
      return at;
    };
    const corners = (el) => {
      const id = ((el.closest('[clip-path]') || el).getAttribute('clip-path') || '').match(/#([\w-]+)/)?.[1],
        shape = id && document.getElementById(id)?.firstElementChild;
      if (!shape) return getComputedStyle(el).borderRadius;
      return shape.tagName === 'circle' ? '50%' : '4px';
    };
    // Something may be written on a photo. The leaning copy lies above the whole slide, so such a photo stays still.
    const writtenOn = (el) => {
      const r = el.getBoundingClientRect();
      return wordsBeside(el).some(
        ([x, y, X, Y]) => X > r.left + 3 && x < r.right - 3 && Y > r.top + 3 && y < r.bottom - 3,
      );
    };
    const on = async (el) => {
      if (live?.el === el || calm.matches || !el.dataset.z) return;
      if (writtenOn(el)) return off();
      const mine = (live = { el });
      let p = pics.get(el);
      try {
        if (!gl && !start()) {
          live = null;
          return;
        }
        if (!p) {
          const [a, b] = await Promise.all([
            load(el.getAttribute('src') || el.getAttribute('href')),
            load(el.dataset.z),
          ]);
          gl.activeTexture(gl.TEXTURE0);
          p = { c: tex(a), z: tex(b), r: a.naturalWidth / a.naturalHeight };
          pics.set(el, p);
        }
      } catch {
        if (live === mine) live = null;
        delete el.dataset.z;
        return;
      }
      if (live !== mine) return;
      const { x, y, w, h, crop } = spot(el, p.r),
        k = Math.min(devicePixelRatio || 1, 2);
      Object.assign(cv.style, {
        left: x + 'px',
        top: y + 'px',
        width: w + 'px',
        height: h + 'px',
        borderRadius: corners(el),
      });
      cv.width = Math.round(w * k);
      cv.height = Math.round(h * k);
      Object.assign(mine, p, { crop });
      lean[0] = lean[1] = 0;
      cancelAnimationFrame(loop);
      frame();
    };
    const off = () => {
      if (!live) return;
      live = null;
      if (cv) cv.style.opacity = 0;
    };
    const aim = (e) => {
      const el = live?.el;
      if (!el) return;
      const r = el.getBoundingClientRect();
      pointer[0] = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1);
      pointer[1] = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1);
    };
    return { on, off, aim };
  })();
  let card3 = null; // portraits and screenshots tilt as a whole, so no face is ever bent
  const flat = () => {
    if (card3) {
      card3.style.transform = '';
      card3 = null;
    }
  };
  const tilt = (e) => {
    const p = e.target.closest?.('img:not([data-z]):not(.no-zoom)');
    if (p !== card3) flat();
    if (!p || calm.matches || cam) return;
    card3 = p;
    const r = p.getBoundingClientRect();
    p.style.transform = `perspective(900px) rotateY(${((e.clientX - r.left) / r.width - 0.5) * 16}deg) rotateX(${(0.5 - (e.clientY - r.top) / r.height) * 12}deg) scale(1.03)`;
  };
  stage.addEventListener('pointermove', (e) => {
    const p = e.target.closest?.('[data-z]');
    if (!p) lens.off();
    else if (!press?.moved || e.pointerType !== 'mouse') {
      lens.on(p);
      lens.aim(e);
    }
    if (e.pointerType === 'mouse') tilt(e);
  });
  const rest = () => {
    lens.off();
    flat();
  };
  stage.addEventListener('pointerleave', rest);
  addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse') rest();
  });
  addEventListener('blur', rest);
  card.addEventListener('scroll', rest, { passive: true });

  // ---------- terminals ----------
  const typing = new WeakMap();
  const fitTerm = (t) => {
    const p = $('pre', t);
    if (!p.clientHeight) return;
    let f = 19;
    p.style.fontSize = f + 'px';
    if (flow) {
      p.style.fontSize = '12px';
      return;
    }
    while (f > 8 && (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1))
      p.style.fontSize = (f -= 0.5) + 'px';
  };
  const type = async (t) => {
    if (calm.matches) return;
    const me = {},
      p = $('pre', t);
    typing.set(t, me);
    const lines = $$('.row', p);
    lines.forEach((l) => {
      l.hidden = false;
      l.style.opacity = 0;
    });
    const ok = () => typing.get(t) === me,
      wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const l of lines) {
      if (!ok()) return;
      l.style.opacity = '';
      if (l.classList.contains('cmd')) {
        const c = $('b', l),
          s = (c.dataset.t ||= c.textContent),
          d = Math.min(26, 900 / s.length);
        c.textContent = '';
        l.classList.add('now');
        const t0 = performance.now();
        for (;;) {
          const k = Math.ceil((performance.now() - t0) / d);
          c.textContent = s.slice(0, k);
          if (k >= s.length) break;
          await wait(16);
          if (!ok()) {
            c.textContent = s;
            l.classList.remove('now');
            return;
          }
        }
        l.classList.remove('now');
        await wait(180);
      } else await wait(34);
    }
  };
  for (const t of $$('.term')) {
    const pre = $('pre', t),
      name = t.dataset.title,
      head = make('div', 'th'),
      rows = pre.innerHTML.split('\n');
    pre.replaceChildren(
      ...rows.map((h) => {
        const r = make('span', 'row');
        r.innerHTML = h || '&nbsp;';
        const c = $('.cmd', r);
        if (c) {
          r.className = 'row cmd';
          const text = c.textContent;
          r.replaceChildren(make('i', 'at', name + ' % '), make('b', '', text));
        }
        return r;
      }),
    );
    const again = make('button', '', 'Replay'),
      copy = make('button', '', 'Copy commands');
    again.type = copy.type = 'button';
    again.addEventListener('click', () => type(t));
    copy.addEventListener('click', async () => {
      const s = $$('.cmd b', pre)
        .map((b) => b.dataset.t || b.textContent)
        .join('\n');
      try {
        await navigator.clipboard.writeText(s);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Not allowed here';
      }
      setTimeout(() => (copy.textContent = 'Copy commands'), 1500);
    });
    head.append(make('u'), make('u'), make('u'), make('span', '', name), again, copy);
    t.prepend(head);
    for (const a of ['role', 'aria-label']) {
      // the text is the picture; the two buttons stand beside it
      pre.setAttribute(a, t.getAttribute(a));
      t.removeAttribute(a);
    }
  }
  for (const s of $$('svg[role=img]:has(a)')) s.setAttribute('role', 'group'); // a drawing that holds links

  // ---------- the Python editor ----------
  const KW = new Set(
      'False None True and as assert async await class def del global in is lambda nonlocal not or'.split(' '),
    ),
    CTL = new Set(
      'if elif else for while break continue return try except finally raise with pass yield import from'.split(' '),
    ),
    BI = new Set(
      'print len range int str float bool list dict set tuple isinstance super object type input sorted reversed enumerate zip map filter sum min max abs open repr hasattr getattr setattr Exception ValueError TypeError KeyError ABC abstractmethod'.split(
        ' ',
      ),
    );
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const paint = (src) => {
    const re =
      /(#[^\n]*)|("{3}[\s\S]*?"{3}|'{3}[\s\S]*?'{3}|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(@\w+)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|(\s+)|([^\w\s])/g;
    let out = '',
      m,
      prev = '';
    const span = (c, s) => `<span class="tk-${c}">${s}</span>`;
    while ((m = re.exec(src))) {
      const [, cm, str, dec, num, id, ws, op] = m;
      if (ws) {
        out += ws;
        continue;
      }
      if (cm) out += span('cm', esc(cm));
      else if (str) out += span('str', esc(str));
      else if (dec) out += span('dec', esc(dec));
      else if (num) out += span('num', num);
      else if (id) {
        const c = KW.has(id)
          ? 'kw'
          : CTL.has(id)
            ? 'ctl'
            : id === 'self' || id === 'cls'
              ? 'self'
              : BI.has(id)
                ? 'bi'
                : prev === 'def'
                  ? 'fn'
                  : prev === 'class' || /^[A-Z]/.test(id)
                    ? 'cls'
                    : /^\s*\(/.test(src.slice(re.lastIndex))
                      ? 'fn'
                      : '';
        out += c ? span(c, id) : id;
        prev = id;
        continue;
      } else out += esc(op);
      prev = '';
    }
    return out
      .replace(
        /<span class="(tk-\w+)">([^<]*?)\n([^<]*?)<\/span>/g,
        (_, c, a, b) => `<span class="${c}">${a}</span>\n<span class="${c}">${b}</span>`,
      )
      .split('\n')
      .map((l) => `<div class="ln">${l}</div>`)
      .join('');
  };
  let python = null,
    ready = false;
  const runtime = (say) => {
    if (!ready) say('loading the Python runtime … first run only, a few seconds\n', 'note');
    return (python ||= new Promise((ok, no) => {
      const s = make('script'),
        u = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
      s.src = u + 'pyodide.js';
      const fail = () => {
        python = null;
        no(new Error('The Python runtime could not be loaded here. The code still shows; run it in a terminal.'));
      };
      s.onerror = fail;
      s.onload = () =>
        loadPyodide({ indexURL: u }).then((py) => {
          ready = true;
          ok(py);
        }, fail);
      document.head.append(s);
    }));
  };
  for (const win of $$('.pywin')) {
    const text = (q) => {
        const e = $(q, win);
        return e ? e.textContent.replace(/^\n/, '').trimEnd() : null; // no empty last line with a number of its own
      },
      first = text('.pysrc'),
      done = text('.pysol');
    let mine = null,
      busy = false;
    win.innerHTML = `<div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span><span class="tab">${esc(win.dataset.file || 'main.py')}</span><button class="btn run" type="button">▶ Run</button>${done ? '<button class="btn solution" type="button">Solution</button>' : ''}<button class="btn ghost reset" type="button">Reset</button></div><div class="ed"><div class="gut" aria-hidden="true"></div><div class="body"><pre class="hl" aria-hidden="true" tabindex="-1"></pre><textarea aria-label="Python code" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="soft"></textarea></div></div><div class="console"><div class="th">TERMINAL · Python · ⌘↩ or Ctrl+Enter runs, Esc leaves</div><pre class="out"></pre></div>`;
    const ta = $('textarea', win),
      pre = $('pre.hl', win),
      gut = $('.gut', win),
      out = $('.out', win),
      sol = $('.solution', win),
      say = (s, c) => {
        out.append(make('span', c, s));
        out.scrollTop = out.scrollHeight;
      };
    const render = () => {
        pre.innerHTML = paint(ta.value);
        const lh = parseFloat(getComputedStyle(pre).lineHeight) || 23;
        gut.textContent = $$('.ln', pre)
          .map((d, i) => i + 1 + '\n' + '↳\n'.repeat(Math.max(0, Math.round(d.offsetHeight / lh) - 1))) // ↳ the same line goes on
          .join('');
        move();
      },
      move = () => {
        pre.scrollTop = ta.scrollTop;
        pre.scrollLeft = ta.scrollLeft;
        gut.style.marginTop = -ta.scrollTop + 'px';
      };
    const reach = () => rolls() && seek([$('.console', win)]); // on a phone the answer comes into sight
    const settle = () => {
      // somebody works with the code: the slide shows all its sentences at once, and stays where it is
      if (!timer) return;
      stop();
      setStep(plan[at].n, false);
    };
    const run = async () => {
      if (busy) return;
      busy = true;
      settle();
      out.textContent = '';
      try {
        const answer = runtime(say);
        reach();
        const py = await answer;
        out.textContent = '';
        py.setStdout({ batched: (s) => say(s + '\n') });
        py.setStderr({ batched: (s) => say(s + '\n', 'err') });
        await py.loadPackagesFromImports(ta.value);
        await py.runPythonAsync(ta.value);
        if (!out.textContent) say('(no output)\n', 'note');
      } catch (e) {
        say(String(e.message || e) + '\n', 'err');
      }
      busy = false;
      reach();
    };
    ta.value = first;
    win.render = render;
    ta.addEventListener('input', render);
    ta.addEventListener('scroll', move);
    ta.addEventListener('focus', settle);
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      const a = ta.selectionStart,
        b = ta.selectionEnd,
        v = ta.value;
      if (e.key === 'Escape') ta.blur();
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        ta.value = v.slice(0, a) + '    ' + v.slice(b);
        ta.selectionStart = ta.selectionEnd = a + 4;
        render();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (e.metaKey || e.ctrlKey) {
          run();
          return;
        }
        const l = v.slice(0, a).split('\n').pop(),
          ind = l.match(/^\s*/)[0] + (/:\s*$/.test(l) ? '    ' : '');
        ta.value = v.slice(0, a) + '\n' + ind + v.slice(b);
        ta.selectionStart = ta.selectionEnd = a + 1 + ind.length;
        render();
      }
    });
    $('.run', win).addEventListener('click', run);
    $('.reset', win).addEventListener('click', () => {
      ta.value = first;
      out.textContent = '';
      mine = null;
      if (sol) sol.textContent = 'Solution';
      render();
      ta.focus();
    });
    sol?.addEventListener('click', () => {
      if (mine === null) {
        mine = ta.value;
        ta.value = done;
        sol.textContent = 'Back to mine';
      } else {
        ta.value = mine;
        mine = null;
        sol.textContent = 'Solution';
      }
      render();
      ta.scrollTop = 0;
    });
  }

  // ---------- start ----------
  body.classList.add('ready');
  new ResizeObserver(() => requestAnimationFrame(fit)).observe(stage);
  fit();
  show(
    Math.max(
      0,
      slides.findIndex((s) => '#' + s.id === location.hash),
    ),
  );
  document.fonts?.ready.then(() => {
    $$('.term', slides[at]).forEach(fitTerm);
    $$('.pywin').forEach((w) => w.render());
  });
  $$('.pywin').forEach((w) =>
    new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && w.render())).observe(w),
  );
  setTimeout(() => tip.classList.add('gone'), 9000);
}
