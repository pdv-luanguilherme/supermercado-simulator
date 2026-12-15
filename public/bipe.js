'use strict';

// Sinais sonoros curtos do sistema, gerados pelo proprio navegador (Web Audio).
// Nao usa arquivos externos. O audio so toca depois de uma interacao do usuario,
// conforme a politica de reproducao automatica dos navegadores.

const Bipe = (() => {
  let ctx = null;

  function context() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try { ctx = new AudioCtx(); } catch (err) { return null; }
    }
    return ctx;
  }

  function unlock() {
    const audio = context();
    if (audio && audio.state === 'suspended') audio.resume().catch(() => {});
  }

  for (const type of ['pointerdown', 'keydown', 'touchstart']) {
    window.addEventListener(type, unlock, { passive: true });
  }

  function tone(audio, freq, start, duration, wave, volume) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = wave || 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume || 0.06, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(start);
    osc.stop(start + duration + 0.03);
  }

  const SOUNDS = {
    // Codigo reconhecido: um tom curto e claro.
    ok: (audio, now) => tone(audio, 880, now, 0.09, 'sine', 0.06),
    // Produto adicionado/operacao confirmada: dois tons ascendentes.
    add: (audio, now) => {
      tone(audio, 988, now, 0.07, 'sine', 0.055);
      tone(audio, 1319, now + 0.08, 0.1, 'sine', 0.055);
    },
    // Erro: tom grave, diferente dos demais.
    erro: (audio, now) => {
      tone(audio, 196, now, 0.16, 'triangle', 0.07);
      tone(audio, 165, now + 0.17, 0.2, 'triangle', 0.06);
    }
  };

  function emit(kind) {
    const audio = context();
    const sound = SOUNDS[kind];
    if (!audio || !sound) return;
    if (audio.state === 'suspended') {
      audio.resume().then(() => sound(audio, audio.currentTime + 0.01)).catch(() => {});
      return;
    }
    sound(audio, audio.currentTime + 0.01);
  }

  return {
    play(kind) {
      if (kind === 'off') return;
      emit(SOUNDS[kind] ? kind : 'ok');
    },
    unlock
  };
})();

window.Bipe = Bipe;
