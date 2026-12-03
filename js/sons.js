// Sons discretos gerados na hora (Web Audio): clique nos botões e zumbido de servo
// enquanto um motor está ligado. Começa no mudo; a escolha fica salva no navegador.
(() => {
  'use strict';

  const CHAVE = 'hydro-som';
  let ligado = localStorage.getItem(CHAVE) === 'ligado';
  let ctx = null;
  let servo = null;

  function audio() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function clique() {
    if (!ligado) return;
    const c = audio();
    const t = c.currentTime;
    const osc = c.createOscillator();
    const ganho = c.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1900, t);
    osc.frequency.exponentialRampToValueAtTime(900, t + 0.03);
    ganho.gain.setValueAtTime(0.045, t);
    ganho.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    osc.connect(ganho).connect(c.destination);
    osc.start(t);
    osc.stop(t + 0.05);
  }

  function pararServo() {
    if (!servo) return;
    const t = ctx.currentTime;
    servo.ganho.gain.cancelScheduledValues(t);
    servo.ganho.gain.setValueAtTime(servo.ganho.gain.value, t);
    servo.ganho.gain.linearRampToValueAtTime(0, t + 0.08);
    servo.osc.stop(t + 0.1);
    servo.lfo.stop(t + 0.1);
    servo = null;
  }

  function motor(ativo) {
    if (!ativo || !ligado) {
      pararServo();
      return;
    }
    if (servo) return;
    const c = audio();
    const t = c.currentTime;
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 92;
    const lfo = c.createOscillator();
    lfo.frequency.value = 9;
    const lfoGanho = c.createGain();
    lfoGanho.gain.value = 5;
    lfo.connect(lfoGanho).connect(osc.frequency);
    const filtro = c.createBiquadFilter();
    filtro.type = 'lowpass';
    filtro.frequency.value = 520;
    const ganho = c.createGain();
    ganho.gain.setValueAtTime(0, t);
    ganho.gain.linearRampToValueAtTime(0.03, t + 0.06);
    osc.connect(filtro).connect(ganho).connect(c.destination);
    osc.start(t);
    lfo.start(t);
    servo = { osc, lfo, ganho };
  }

  function alternar() {
    ligado = !ligado;
    localStorage.setItem(CHAVE, ligado ? 'ligado' : 'mudo');
    if (ligado) clique();
    else pararServo();
    return ligado;
  }

  window.hydroSons = {
    clique,
    motor,
    alternar,
    get ligado() { return ligado; }
  };
})();
