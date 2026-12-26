// The drawings that play: the board game of Lecture 2 with its chat room, the trip of Lecture 3, the two maps of
// Lecture 5 and the house plan of Lecture 6.
// The squares, the rules, the tosses and the chance cards stand in the slide; this file tosses the dice and moves the
// tokens, the cars and the walker.
// The lecture player tells a slide about its steps with the event "step": { step, live, chosen }. The last one is the
// step that somebody has picked: it plays again, and what the later steps have shown stays.
{
  const $ = (q, e = document) => e.querySelector(q),
    $$ = (q, e = document) => [...e.querySelectorAll(q)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const wait = (ms) => new Promise((done) => setTimeout(done, calm.matches ? 0 : ms));
  const press = (el, act) => {
    el.addEventListener('click', act);
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      act();
    });
  };
  const again = (el, name) => {
    // starts the animation of a class from its beginning
    el.classList.remove(name);
    el.getBoundingClientRect();
    el.classList.add(name);
  };
  const ride = (car, road, share, face = 180) => {
    // puts a car on its road, as far along as the share says; the car in the picture looks to the left
    const long = road.getTotalLength(),
      p = road.getPointAtLength(long * share),
      q = road.getPointAtLength(Math.min(long, long * share + 2)),
      o = road.getPointAtLength(Math.max(0, long * share - 2));
    const turn = (Math.atan2(q.y - o.y, q.x - o.x) * 180) / Math.PI + face;
    car.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${turn})`);
    return [p.x, p.y];
  };
  const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) ** 2); // slow at the start and at the end
  const view = (part, last = part) => {
    // on a phone the slide moves until this part of it is in sight, or all from this part to the last one
    const card = part.closest('.reveal'),
      b = card.getBoundingClientRect(),
      { top } = part.getBoundingClientRect(),
      { bottom } = last.getBoundingClientRect(),
      up = top - b.top - 8,
      down = bottom - b.bottom + 8;
    if (up > 0 && down < 0) return;
    card.scrollBy({ top: up < 0 || bottom - top > b.height ? up : down, behavior: calm.matches ? 'auto' : 'smooth' });
  };

  // ---------- the chat room: whatever is not on the list of allowed signs is refused, and the reason shows ----------
  const chatroom = (box, refused) => {
    const log = $('.log', box),
      form = $('form', box),
      field = $('input', form),
      speaker = $('.speaker', form),
      why = $('.why', box),
      allowed = /[\p{L}\p{M}\p{N} .,:;!?'’"“”()$%+–—…-]/u;
    const fault = (text) => {
      if (!text.trim()) return 'the message is empty';
      if (text.length > 80) return `${text.length} letters, 80 are allowed`;
      const odd = [...text].find((sign) => !allowed.test(sign));
      return odd ? `the sign ${odd} is not allowed` : '';
    };
    const add = (name, text) => {
      const line = document.createElement('p');
      line.dataset.name = name;
      line.textContent = text; // as text, never as a part of the page
      log.append(line);
      log.scrollTop = log.scrollHeight;
    };
    const send = (text) => {
      const wrong = fault(text);
      why.textContent = wrong && `refused: ${wrong}`;
      field.value = wrong ? text : '';
      if (!wrong) add(speaker.textContent, text.trim());
      else {
        again(form, 'no');
        refused(speaker.textContent, wrong);
      }
      return wrong;
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      send(field.value);
    });
    field.addEventListener('keydown', (e) => e.key === 'Escape' && field.blur());
    $$('[data-say]', box).forEach((b) =>
      b.addEventListener('click', () => send(b.dataset.say.repeat(+b.dataset.times || 1))),
    );
    return {
      send,
      note: (text) => add('', text),
      listen: (name) => (speaker.textContent = name),
      clear: () => {
        log.textContent = why.textContent = field.value = '';
        add('Red', 'Ready?');
        add('Blue', 'Ready. You start!');
      },
    };
  };

  // ---------- the board: two players, twenty-four squares, and one requirement after the other ----------
  // The dice are seeded: they fall the same way in every visit, and each toss stops where the next requirement applies.
  // An arrow leads to the next requirement or back to the one before; the game then plays it from where it was.
  const six = () => 1 + Math.floor(Math.random() * 6); // only for the dice while they roll
  const board = (svg) => {
    const slide = svg.closest('section'),
      cells = $$('.cell', svg),
      flags = cells.map((c) => c.dataset.owner), // who owns what at the start
      gain = $('.gain', svg),
      leap = $('.leap', svg), // the way that a token did not walk
      sky = $('.sky', svg),
      flyer = $('.flyer', svg),
      cards = $$('.luck'), // one pile of chance cards for both slides
      dice = $('.dice', svg),
      arrows = $$('.turn', svg),
      rules = $$('.rule', svg), // the card of each requirement
      count = Math.max(...rules.map((r) => +r.dataset.no)),
      list = $$('ul li:not(.more)', slide), // their sentences beside the board
      more = $('.more', slide), // the sentence of a requirement that is not in the list
      watch = $('.watch', svg), // where a stopwatch runs, a token does not walk: it has its new square at once
      chat = watch && chatroom($('.chat', slide), (name, why) => busy || refused('chat', `${name} writes:`, why)),
      tries = watch && $$('[data-say]', slide).slice(1), // the inputs that the chat room refuses
      players = $$('.player', svg).map((el, i) => ({ el, i, name: el.dataset.name, token: $$('.token', svg)[i] }));
    // What one touch after the other shows: a toss, and beside the chat room also a player out of turn and a bad input.
    const plays = svg.dataset.tosses.split(' ').flatMap((toss, i) => {
      const faces = toss.split(',').map(Number);
      return watch ? [{ faces }, { eager: true }, { bad: tries[i % tries.length] }] : [{ faces }];
    });
    let run = 0, // counts the plays: what still moves stops when a new one begins
      now = 0, // the play on show
      at = 0, // where the requirement on show stands among the plays; somebody may have acted in between
      quiet = false, // whether the board only shows where everything ends
      busy = false,
      turn, // whose turn it is
      top, // the number of the chance card on top
      times; // what the stopwatch measured
    const pause = (ms) => (quiet ? null : wait(ms));
    const hold = (on) => svg.setAttribute('aria-busy', (busy = on));
    const hush = (on) => {
      quiet = on;
      if (!on) svg.getBoundingClientRect(); // the tokens stand where they belong before they walk again
      svg.classList.toggle('still', on);
    };
    const spot = (i, p) => cells[i].dataset.at.split(' ')[p.i].split(',');
    const put = (p, i) => {
      p.at = i;
      p.token.style.transform = `translate(${spot(i, p).join('px, ')}px)`;
    };
    const beside = (way) => (way > 0 ? (at % plays.length) + 1 : at > 1 ? at - 1 : plays.length); // the next play, or the one before
    const lead = (k) => {
      // the arrows, and the dice, lead on from here
      at = k;
      for (const a of arrows) {
        const way = +a.dataset.way,
          goal = svg.dataset.name + (((beside(way) - 1) % count) + 1);
        $('text', a).textContent = goal;
        a.setAttribute('aria-label', `${way > 0 ? 'On' : 'Back'} to ${goal}`);
      }
    };
    const light = (name) => {
      // the card of this requirement, its sentence beside the board, and where the arrows lead
      const card = rules.find((r) => r.dataset.rule === name),
        no = +card.dataset.no,
        round = now ? now - 1 - ((now - 1) % count) : 0; // the plays before the first requirement of this round
      rules.forEach((r) => r.classList.toggle('on', r === card));
      list.forEach((li, i) => li.classList.toggle('now', i + 1 === no));
      lead(no && round + no);
      if (!more) return;
      more.hidden = no <= list.length;
      if (more.hidden) return;
      more.classList.add('now');
      $('b', more).textContent = `${$('text', card).textContent.replace(/\s+/g, ' ')}:`;
      $('span', more).textContent = card.dataset.says;
    };
    const fill = (box, texts) => {
      for (const [name, text] of Object.entries(texts)) $(`.${name}`, box).textContent = text;
    };
    const effect = (p, does, sum) => {
      const box = $('.effect', svg);
      box.dataset.name = p.name;
      fill(box, { who: p.name, does, sum });
    };
    const refused = (rule, what, reason) => {
      light(rule);
      fill($('.rule.on', svg), { what, reason });
    };
    const purses = () =>
      players.forEach((p) => ($('.cash', p.el).textContent = `${p.money < 0 ? '−' : ''}$${Math.abs(p.money)}`));
    const pay = (p, sum, other) => {
      // to the other player or to the bank; the bank pays a sum below zero
      p.money -= sum;
      if (other) other.money += sum;
      purses();
      $('text', gain).textContent = `${sum > 0 ? '−' : '+'}$${Math.abs(sum)}`;
      gain.setAttribute('transform', `translate(${cells[p.at].dataset.tag})`); // on a picture, never on a word
      if (!quiet) again(gain, 'show');
    };
    const tell = (name, p, does, sum, lit = [cells[p.at]]) => {
      // the requirement that applies, and what it does this time
      if (watch) chat.note(`${p.name} ${p.sum ? `tossed ${p.sum} and ` : ''}${does} ${sum}`);
      else {
        light(name);
        effect(p, does, sum);
      }
      p.sum = 0;
      if (!quiet) lit.forEach((c) => again(c, 'hit'));
    };
    const seats = () => {
      players.forEach((p) => {
        const on = p.i === turn;
        p.el.classList.toggle('on', on);
        p.token.classList.toggle('on', on);
        if (!watch) return;
        p.el.setAttribute('aria-disabled', !on);
        $('.state', p.el).textContent = on ? 'your turn' : 'wait';
      });
      chat?.listen(players[turn].name);
    };
    let grain; // the smallest time that the clock of this browser can tell
    const measure = (p, ms) => {
      if (!grain) {
        const from = performance.now();
        let to = from;
        while (to === from) to = performance.now();
        grain = Math.max(0.1, +(to - from).toFixed(1));
      }
      const say = (t) => (t < grain * 0.9 ? `< ${grain} ms` : `${+t.toFixed(1)} ms`);
      times.push(ms);
      const most = `slowest of ${times.length}: ${say(Math.max(...times))}`;
      fill(watch, { what: `${p.name} tossed ${p.sum}:`, result: say(ms), most });
      watch.classList.toggle('late', ms > 1);
      if (!quiet) again(watch, 'hit');
    };
    const go = async (p, n, mine) => {
      const from = p.at,
        next = (k) => (from + k + cells.length) % cells.length;
      if (watch) {
        const drop = performance.now();
        put(p, next(n));
        measure(p, performance.now() - drop);
        const way = [...Array(Math.abs(n) + 1).keys()].map((k) => spot(next(k * Math.sign(n)), p));
        leap.setAttribute('d', `M${way.join('L')}`);
        leap.dataset.name = p.name;
        if (!quiet) again(leap, 'show');
        if (n > 0 && p.at < from) pay(p, -100);
        await pause(500);
        return;
      }
      for (let k = 1; k <= Math.abs(n); k++) {
        put(p, next(k * Math.sign(n)));
        if (n > 0 && !p.at) pay(p, -100); // past START
        await pause(n > 7 ? 160 : 200);
        if (mine !== run) return;
      }
    };
    const fly = async (p, mine) => {
      const to = cells.findIndex((c, i) => c.dataset.kind === 'airport' && i !== p.at),
        out = p.at > to; // the way in the sky begins at the later airport
      p.token.classList.add('gone'); // it sits in the plane
      put(p, to);
      if (!quiet && !calm.matches) {
        flyer.classList.add('on');
        await new Promise((done) => {
          const from = performance.now();
          const tick = (time) => {
            if (mine !== run) return done();
            const k = Math.min(1, (time - from) / 1700);
            ride(flyer, sky, out ? ease(k) : 1 - ease(k), out ? 0 : 180);
            if (k < 1) requestAnimationFrame(tick);
            else done();
          };
          tick(from);
        });
        if (mine !== run) return;
        flyer.classList.remove('on');
      }
      p.token.classList.remove('gone');
    };
    const luck = async (p, mine) => {
      const card = cards[top],
        { cash, move, to, text } = card.dataset;
      top = (top + 1) % cards.length;
      if (!watch) card.classList.add('on');
      tell('chance', p, watch ? 'turns a card:' : 'turns the', watch ? text : 'top card');
      if (cash) pay(p, -cash);
      if (!move && !to) return;
      await pause(1500); // time to read the card
      if (mine !== run) return;
      const kinds = [...cells.slice(p.at + 1), ...cells].map((c) => c.dataset.kind);
      await go(p, move ? +move : 1 + kinds.indexOf(to), mine);
      if (mine === run) await stop(p, mine);
    };
    const stop = async (p, mine) => {
      const cell = cells[p.at],
        { kind, set, price, owner } = cell.dataset,
        other = players[1 - p.i],
        family = kind === 'home' ? cells.filter((c) => c.dataset.set === set) : [cell];
      if (kind === 'chance') await luck(p, mine);
      if (kind === 'start') tell('start', p, 'gets a wage:', '$100');
      if (kind === 'park') tell('park', p, 'may toss', 'again');
      if (kind === 'road') {
        pay(p, 20);
        tell('road', p, 'pays a toll:', '$20');
      }
      if (kind === 'airport') {
        pay(p, 50);
        tell('airport', p, 'flies for', '$50');
        await fly(p, mine);
      }
      if (!price) return;
      if (owner === undefined && p.money < price) tell('home', p, 'does not have', `$${price}`);
      else if (owner === undefined) {
        cell.dataset.owner = p.i;
        pay(p, +price);
        tell('home', p, watch ? 'buys the square for' : 'buys it for', `$${price}`);
      } else if (+owner === p.i) tell('own', p, 'pays', 'nothing');
      else {
        const all = kind === 'home' && family.every((c) => c.dataset.owner === owner),
          sum = kind === 'station' ? 25 : (price / 10) * (all ? 2 : 1);
        pay(p, sum, other);
        tell(kind === 'station' ? kind : all ? 'set' : 'rent', p, `pays ${other.name}`, `$${sum}`, all ? family : [cell]);
      }
    };
    const toss = async (p, faces, mine) => {
      const both = $$('.die', dice);
      cards.forEach((c) => watch || c.classList.remove('on'));
      if (!quiet) again(dice, 'rolled');
      for (let k = 0; k < 6; k++) {
        both.forEach((d) => (d.dataset.face = six()));
        await pause(100);
        if (mine !== run) return;
      }
      both.forEach((d, i) => (d.dataset.face = faces[i])); // the dice drop
      p.sum = faces[0] + faces[1];
      if (!watch) effect(p, 'tosses', p.sum);
      await go(p, p.sum, mine);
      if (mine === run) await stop(p, mine);
      if (mine !== run) return;
      turn = cells[p.at].dataset.kind === 'park' ? p.i : 1 - p.i;
      seats();
    };
    const refuse = (p) => {
      // only the player whose turn it is can toss
      const state = $('.state', p.el);
      refused('turn', `${p.name} wants to toss:`, `it is ${players[turn].name}’s turn`);
      if (quiet) return;
      state.textContent = 'not your turn';
      again(p.el, 'no');
      setTimeout(() => {
        p.el.classList.remove('no');
        if (state.textContent === 'not your turn') seats();
      }, 1800);
    };
    const does = ({ faces, eager, bad }, mine) => {
      if (faces) return toss(players[turn], faces, mine);
      if (eager) return refuse(players[1 - turn]);
      const why = chat.send(bad.dataset.say.repeat(+bad.dataset.times || 1));
      refused('chat', `${players[turn].name} writes ${bad.textContent}:`, why);
    };
    const reset = () => {
      const places = svg.dataset.start.split(' ');
      top = 0;
      times = [];
      turn = +svg.dataset.turn;
      cells.forEach((c, i) => (flags[i] ? (c.dataset.owner = flags[i]) : delete c.dataset.owner));
      flyer.classList.remove('on');
      players.forEach((p) => {
        p.money = +svg.dataset.money;
        p.token.classList.remove('gone');
        put(p, +places[p.i]);
      });
      cards.forEach((c) => watch || c.classList.remove('on'));
      purses();
      seats();
      light(rules.find((r) => r.dataset.no === (watch ? '1' : '0')).dataset.rule);
      lead(0);
      if (!watch) return effect(players[turn], 'tosses', 'first');
      fill(watch, { what: 'once the dice drop:', result: '? ms', most: 'measured in this browser' });
      chat.clear();
    };
    const play = async (k, live) => {
      // the game goes on from where it is; for a step back, or a leap, it begins anew and gets there at once
      const mine = ++run,
        on = live && !busy && k > now && plays.slice(now, k - 1).every((p) => !p.faces);
      hold(true);
      if (!on) {
        hush(true);
        reset();
        for (const p of plays.slice(0, Math.max(0, k - 1))) {
          await does(p, mine);
          if (mine !== run) return;
        }
      }
      now = k;
      hush(!live);
      if (k) {
        const { faces } = plays[k - 1];
        if (faces) light(watch ? 'watch' : rules[k - 1].dataset.rule); // the card comes before the dice drop
        await does(plays[k - 1], mine);
        if (mine !== run) return;
      }
      hush(false);
      if (live) await pause(900); // time to read what happened, before the next step plays
      if (mine === run) hold(false);
    };
    const touch = (k) => {
      // somebody plays: the slide stops playing by itself
      slide.dispatchEvent(new CustomEvent('taken', { bubbles: true, detail: ((k - 1) % count) + 1 }));
      play(k, true);
      // The dice stay under the finger: on a phone the slide shows as much of the board above them as there is room for.
      const { bottom } = dice.getBoundingClientRect(),
        room = svg.closest('.reveal').clientHeight - 16,
        parts = [svg, $('.rule.on .pad', svg), $('.effect', svg)];
      view(parts.find((p) => p && bottom - p.getBoundingClientRect().top < room) || dice, dice);
    };
    press(dice, () => touch(beside(1)));
    arrows.forEach((a) => press(a, () => touch(beside(+a.dataset.way))));
    if (more) press(more, () => touch(at));
    if (watch)
      players.forEach((p) =>
        press(p.el, () => {
          if (busy) return;
          if (p.i !== turn) return refuse(p);
          const next = plays.findIndex((q, i) => i >= now && q.faces);
          touch(next < 0 ? 1 : next + 1);
        }),
      );
    slide.addEventListener('step', ({ detail: { step, live, chosen } }) => {
      play(chosen || step, live);
      if (chosen) view($('.rule.on .pad', svg));
    });
    play(0, false);
  };

  // ---------- the trip: a car drives the route that somebody picks, with its hours and miles ----------
  const trip = (svg) => {
    const slide = svg.closest('section'),
      car = $('.car', svg),
      meter = $('.meter', svg),
      reading = $('text', meter),
      stops = $$('.stop', svg);
    let run = 0,
      going = ''; // the route that the car is on right now
    const time = (min) => `${Math.floor(Math.round(min) / 60)} h ${String(Math.round(min) % 60).padStart(2, '0')} min`;
    const hold = (on) => svg.setAttribute('aria-busy', on); // the next step waits until the car is there
    // how far along a road a town lies: never, if the road does not pass it
    const reach = (road, stop) => {
      const [x, y] = stop.dataset.at.split(',').map(Number),
        long = road.getTotalLength();
      let near = 9,
        share = Infinity;
      for (let k = 0; k <= 1; k += 0.005) {
        const p = road.getPointAtLength(long * k),
          far = Math.hypot(p.x - x, p.y - y);
        if (far < near) [near, share] = [far, k];
      }
      return share;
    };
    const picked = (name) =>
      $$('[data-route]', slide).forEach((e) => e.classList.toggle('on', e.dataset.route === name));
    const drive = (name, ms = 4200) => {
      const mine = ++run,
        road = $(`path[data-route="${name}"]`, svg),
        { min, mi } = road.dataset,
        due = stops.map((s) => reach(road, s)),
        from = performance.now();
      going = name;
      hold(true);
      picked(name);
      car.classList.remove('wet');
      meter.classList.toggle('show', !!min);
      const tick = (now) => {
        if (mine !== run) return;
        const k = calm.matches ? 1 : Math.min(1, (now - from) / ms),
          share = ease(k);
        ride(car, road, share);
        if (min) reading.textContent = `${time(min * share)} · ${Math.round(mi * share)} mi`;
        stops.forEach((s, i) => s.classList.toggle('passed', share >= due[i]));
        if (k < 1) requestAnimationFrame(tick);
        else {
          going = '';
          hold(false);
          car.classList.toggle('wet', name === 'west');
        }
      };
      requestAnimationFrame(tick);
    };
    const park = (name, share) => {
      run++;
      going = '';
      hold(false);
      picked('');
      car.classList.remove('wet');
      meter.classList.remove('show');
      ride(car, $(`path[data-route="${name}"]`, svg), share);
      stops.forEach((s) => s.classList.toggle('passed', share === 1));
    };
    $$('.pick', slide).forEach((b) => b.addEventListener('click', () => drive(b.dataset.route)));
    slide.addEventListener('step', ({ detail: { step, live, chosen } }) => {
      const k = chosen || step;
      if (!k) park('fast', 0);
      else if (!live) park('fast', 1);
      else if (k === 1) drive('west', 1900);
      else if (k === 2) drive('fast');
      else if (k === 3 && going !== 'fast') drive('fast', 3200); // once more, past the checkpoints
    });
    park('fast', 0);
  };

  // ---------- the two maps: each car drives the road of its map when its step comes, and again on a click ----------
  const town = (svg) => {
    const maps = $$('.drive', svg).map((map) => {
      const road = $('.way', map),
        car = $('.car', map);
      let run = 0,
        left = false; // whether the car has left the start
      const spot = (share) => {
        ride(car, road, share);
        car.classList.toggle('wet', 'river' in map.dataset && share === 1);
      };
      const hold = (on) => map.setAttribute('aria-busy', on); // the next step waits until the car is there
      const go = () => {
        const mine = ++run,
          from = performance.now();
        left = true;
        hold(true);
        const tick = (now) => {
          if (mine !== run) return;
          const k = calm.matches ? 1 : Math.min(1, (now - from) / 3400);
          spot(ease(k));
          if (k < 1) requestAnimationFrame(tick);
          else hold(false);
        };
        requestAnimationFrame(tick);
      };
      const stay = (share) => {
        run++;
        left = share > 0;
        hold(false);
        spot(share);
      };
      const pass = () => left || stay(1); // somebody jumped over its step
      press(map, go);
      stay(0);
      return { due: +map.dataset.step, go, stay, pass };
    });
    svg.closest('section').addEventListener('step', ({ detail: { step, live, chosen } }) => {
      for (const { due, go, stay, pass } of maps) {
        if (live && (chosen || step) === due) go();
        else if (step < due) stay(0);
        else if (live) pass();
        else stay(1);
      }
    });
  };

  // ---------- the house: somebody walks through its doors to the room that is picked, and two lines measure it ----------
  const house = (svg) => {
    const { metre, walls, spots, ways } = JSON.parse(svg.dataset.plan),
      rooms = $$('.room', svg),
      first = $('[data-room="bed 4"]', svg), // where the first walk goes
      walker = $('.walker', svg),
      trail = $('.trail', svg),
      lines = $$('.size', svg), // under the plan and beside it
      years = $$('.year', svg); // the house on the day it is built, and later
    let turn = 0, // counts the steps and clicks
      left, // whether somebody has left the front door
      here, // where the walker is
      near, // the two spots around the walker
      last, // the spots of the latest walk
      shown, // the walls that the lines measure: x, y, x, y
      year = years.length - 1,
      film = 0; // counts the changes of the house, as turn does the walks
    const mover = () => {
      // plays one movement at a time: a new one takes the place of the one before
      let run = 0;
      return (ms, draw) => {
        const mine = ++run,
          from = performance.now();
        const tick = (now) => {
          if (mine !== run) return;
          const k = ms && !calm.matches ? Math.min(1, (now - from) / ms) : 1;
          draw(ease(k));
          if (k < 1) requestAnimationFrame(tick);
        };
        tick(from);
      };
    };
    const walk = mover(),
      glide = mover();
    const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const measure = ([x0, y0, x1, y1]) => {
      shown = [x0, y0, x1, y1];
      const reach = [x0, x1, -y1, -y0];
      lines.forEach((line, i) => {
        const [a, b] = reach.slice(2 * i),
          half = (b - a) / 2,
          [rule, ends] = $$('path', line);
        line.setAttribute('transform', `translate(${a + half})`);
        rule.setAttribute('d', `M${-half},0H${half}`);
        ends.setAttribute('d', `M${-half},-5v10M${half},-5v10`);
        $('text', line).textContent = `${+((b - a) / metre).toFixed(1)} m`;
      });
    };
    const between = () => {
      // finds them, wherever on the latest walk somebody picks another room
      let least = Infinity,
        found = near;
      last.forEach((b, i) => {
        if (!i) return;
        const [p, q] = [spots[last[i - 1]], spots[b]],
          detour = far(p, here) + far(here, q) - far(p, q);
        if (detour < least) [least, found] = [detour, i === 1 ? near : [last[i - 1], b]];
      });
      return found;
    };
    const route = (goal) => {
      // the shortest way through the doors, as a list of spots
      const long = { here: 0 },
        over = {},
        links = [...ways, ...near.map((s) => ['here', s])],
        steps = [...links, ...links.map(([a, b]) => [b, a])];
      for (let k = 0; k < links.length; k++)
        for (const [a, b] of steps) {
          const more = long[a] + far(spots[a], spots[b]);
          if (more < (long[b] ?? Infinity)) [long[b], over[b]] = [more, a];
        }
      const list = [goal];
      while (list[0] !== 'here') list.unshift(over[list[0]]);
      return list;
    };
    const bend = (points) =>
      // a line through the points, with round corners
      points
        .filter((p, i) => !i || far(p, points[i - 1]) > 0.5)
        .map((p, i, all) => {
          const toward = (q) => p.map((v, k) => v + (q[k] - v) * Math.min(0.5, 7 / far(p, q)));
          if (!i || i === all.length - 1) return `${i ? 'L' : 'M'}${p}`;
          return `L${toward(all[i - 1])}Q${p} ${toward(all[i + 1])}`;
        })
        .join('');
    const pick = (room, jump) => {
      // a room, or nothing: then the lines measure the whole house again
      const start = shown,
        end = room ? room.dataset.walls.split(',').map(Number) : walls;
      turn++;
      left = true;
      rooms.forEach((r) => r.setAttribute('aria-pressed', r === room));
      glide(jump ? 0 : 500, (k) => measure(start.map((v, i) => v + (end[i] - v) * k)));
      if (!room) return;
      near = between();
      spots.here = here;
      last = route(room.dataset.room);
      trail.setAttribute('d', bend(last.map((s) => spots[s])));
      const long = trail.getTotalLength();
      if (long) walk(jump ? 0 : Math.min(3000, 500 + long * 7.5), (k) => (here = ride(walker, trail, k, 0)));
    };
    const change = (to) => {
      year = to % years.length;
      years.forEach((y, i) => y.classList.toggle('now', i === year));
    };
    const age = async () => {
      const mine = ++film;
      for (const i of years.keys()) {
        change(i);
        await wait(1500);
        if (mine !== film) return;
      }
    };
    const stand = () => {
      turn++;
      left = false;
      near = last = ['out', 'out'];
      rooms.forEach((r) => r.setAttribute('aria-pressed', false));
      trail.setAttribute('d', '');
      glide(0, () => measure(walls));
      walk(0, () => {
        here = spots.out;
        walker.setAttribute('transform', `translate(${here}) rotate(90)`);
      });
    };
    rooms.forEach((r) => press(r, () => pick(r.matches('[aria-pressed=true]') ? null : r)));
    press($('.years', svg), () => {
      film++;
      change(year + 1);
    });
    svg.closest('section').addEventListener('step', async ({ detail: { step, live, chosen } }) => {
      const k = chosen || step;
      if (live && k === 4) age();
      if (!k || chosen === 1) stand();
      if (!k || left) return;
      left = true;
      const mine = ++turn;
      if (live && k === 1) await wait(800); // time to read the size of the whole house
      if (mine === turn) pick(first, !live || k > 1);
    });
    stand();
  };

  const play = { board, trip, town, house };
  $$('[data-scene]').forEach((svg) => {
    const kind = svg.dataset.scene;
    play[kind](svg);
    if (kind !== 'board') svg.closest('section').addEventListener('step', (e) => e.detail.chosen && view(svg));
  });
}
