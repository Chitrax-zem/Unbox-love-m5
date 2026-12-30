(() => {
  const newYear = Date.parse('2027-01-01T00:00:00+05:30');
  const words = ['love', 'smiles', 'surprises', 'hugs', 'love'];
  let index = 0;

  window.UL.heroEffects = (hero, refresh = false) => {
    if (!hero) return;
    if (!refresh) index = 0;
    const events = new AbortController();
    const on = (node, type, fn) => node.addEventListener(type, fn, { signal: events.signal, passive: true });
    const find = selector => hero.querySelector(selector);
    const frame = find('.frame');
    const word = find('.hero-word');
    const clock = find('.hero-clock');
    const petals = find('.hero-petals');
    const helper = find('.hero-helper button');
    const message = find('.hero-helper span');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const desktop = matchMedia('(min-width: 861px) and (hover: hover) and (pointer: fine)');
    let rotation, greeting, tick, lastTrail = 0;
    const moving = () => !reduce.matches;

    function countdown() {
      const left = newYear - Date.now();
      if (left <= -86400000) {
        clock.remove();
        return;
      }
      clock.hidden = false;
      if (left <= 0) {
        clock.textContent = 'Happy New Year';
        tick = setTimeout(countdown, left + 86400000);
        return;
      }
      const seconds = Math.ceil(left / 1000);
      const pad = n => String(n).padStart(2, '0');
      const time = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
      clock.textContent = 'New Year in ' + Math.floor(seconds / 86400) + 'd ' + time.map(pad).join(':');
      tick = setTimeout(countdown, left % 1000 || 1000);
    }

    for (let i = 0; i < 14; i++) {
      const petal = document.createElement('span');
      petal.textContent = ['♥', '♡', '❀', '✿'][i % 4];
      petal.style.setProperty('--x', (2 + i * 7.25) + '%');
      petal.style.setProperty('--y', (9 + i * 37 % 82) + '%');
      petal.style.animationDelay = -i * 1.7 + 's';
      petals.append(petal);
    }

    function rotate() {
      word.textContent = words[index];
      if (moving() && index < words.length - 1) {
        rotation = setTimeout(() => { index++; rotate(); }, 2100);
      }
    }
    function resetTilt() { frame.style.removeProperty('transform'); }
    function syncMotion() {
      clearTimeout(rotation);
      if (reduce.matches) index = words.length - 1;
      hero.classList.toggle('hero-still', !moving());
      frame.disabled = !moving();
      if (!moving()) {
        resetTilt();
        helper.getAnimations().forEach(a => a.cancel());
        hero.querySelectorAll('.hero-heart').forEach(el => el.remove());
      }
      rotate();
    }
    on(reduce, 'change', syncMotion);
    on(desktop, 'change', resetTilt);
    on(hero, 'pointerleave', resetTilt);

    function heart(x, y, dx, dy) {
      const el = document.createElement('span');
      el.className = 'hero-heart';
      el.setAttribute('aria-hidden', 'true');
      el.textContent = '♥';
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.style.setProperty('--dx', dx + 'px');
      el.style.setProperty('--dy', dy + 'px');
      el.onanimationend = () => el.remove();
      hero.append(el);
    }
    on(hero, 'pointermove', event => {
      if (!moving() || !desktop.matches || event.pointerType !== 'mouse') return;
      const rect = hero.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      frame.style.transform = 'perspective(900px) rotate(2deg) rotateX(' + (0.5-y/rect.height)*7 +
        'deg) rotateY(' + (x/rect.width-0.5)*8 + 'deg)';
      if (event.timeStamp - lastTrail > 95) {
        lastTrail = event.timeStamp;
        heart(x, y, 8, -32);
      }
    });
    on(frame, 'click', event => {
      if (!moving()) return;
      const box = frame.getBoundingClientRect(), rect = hero.getBoundingClientRect();
      const x = (event.detail ? event.clientX : box.left + box.width/2) - rect.left;
      const y = (event.detail ? event.clientY : box.top + box.height/2) - rect.top;
      for (let i = 0; i < 10; i++) {
        const angle = i * Math.PI / 5;
        heart(x, y, 78 * Math.cos(angle), 78 * Math.sin(angle) - 20);
      }
    });

    const notes = ['Hi, I’m Pip!', 'A little note makes it yours ♡', 'Sending you a bunny hug!'];
    let note = 0;
    on(helper, 'click', () => {
      clearTimeout(greeting);
      message.textContent = notes[note++ % notes.length];
      if (moving()) helper.animate([{transform:'translateY(0)'}, {transform:'translateY(-16px) rotate(7deg)'},
        {transform:'translateY(0)'}], 410);
      greeting = setTimeout(() => { message.textContent = ''; }, 3200);
    });
    countdown();
    syncMotion();
    return () => {
      events.abort();
      clearTimeout(rotation);
      clearTimeout(greeting);
      clearTimeout(tick);
      helper.getAnimations().forEach(a => a.cancel());
    };
  };
})();
