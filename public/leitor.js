'use strict';

// Leitor de codigo de barras do Supermercado Simulator.
// Formas de leitura:
//  1. Leitor fisico USB ou Bluetooth (teclado): captura a sequencia rapida + Enter.
//  2. Camera do celular ou do computador (BarcodeDetector do navegador).
// A camera so e ligada quando o usuario pede e e liberada ao parar ou fechar.

const Leitor = (() => {
  let onCode = null;
  let onStatus = null;
  let keyboardReady = false;

  let buffer = '';
  let lastKey = 0;
  let gaps = [];
  let interceptTarget = null;
  let interceptValue = null;

  let dialog = null;
  let stream = null;
  let video = null;
  let detector = null;
  let timer = null;
  let reading = false;
  let deviceId = '';
  let lastRead = { value: '', at: 0 };

  // ---------- Leitor fisico (teclado) ----------

  function resetBuffer() {
    buffer = '';
    gaps = [];
    lastKey = 0;
    interceptTarget = null;
    interceptValue = null;
  }

  function bindKeyboard() {
    if (keyboardReady) return;
    keyboardReady = true;
    document.addEventListener('keydown', (event) => {
      if (!onCode || event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target;
      const editable = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable));
      const barcodeField = editable && target.dataset && target.dataset.barcodeInput === 'true';
      // Campo proprio de codigo: a digitacao segue no campo, como teclado normal.
      if (barcodeField) { resetBuffer(); return; }

      if (event.key === 'Enter') {
        const code = buffer.trim();
        const rapid = gaps.length >= 2 && gaps.reduce((a, b) => a + b, 0) / gaps.length <= 45;
        const restore = interceptTarget;
        const original = interceptValue;
        resetBuffer();
        if (code.length >= 3 && rapid) {
          // Leitura rapida em campo errado: devolve o valor anterior do campo.
          if (restore && original !== null && restore.isConnected) {
            restore.value = original;
            restore.dispatchEvent(new Event('input', { bubbles: true }));
          }
          event.preventDefault();
          accept(code, 'keyboard');
        }
        return;
      }

      if (event.key.length !== 1) return;
      if (!/[0-9A-Za-z-]/.test(event.key)) { resetBuffer(); return; }

      const now = performance.now();
      const gap = lastKey ? now - lastKey : 0;
      if (lastKey && gap > 250) {
        buffer = '';
        gaps = [];
        interceptTarget = null;
        interceptValue = null;
      } else if (lastKey) {
        gaps.push(gap);
      }
      if (buffer.length < 64) buffer += event.key;
      lastKey = now;

      if (editable) {
        if (gap === 0) {
          // Guarda o valor de antes do primeiro caractere para poder restaurar.
          interceptTarget = target;
          interceptValue = target.value;
        } else if (gap <= 40) {
          // Sequencia rapida de leitor: impede que o codigo entre no campo.
          if (!interceptTarget) {
            interceptTarget = target;
            interceptValue = target.value;
          }
          event.preventDefault();
        }
      }
    }, true);
  }

  // ---------- Dialogo da camera ----------

  function status(text, kind) {
    if (dialog) {
      const box = dialog.querySelector('#leitor-status');
      if (box) {
        box.textContent = text || '';
        box.className = `meta leitor-status${kind ? ` ${kind}` : ''}`;
      }
    }
    if (onStatus) onStatus(text || '', kind || '');
  }

  function dialogMessage(text) {
    if (!dialog) return;
    const box = dialog.querySelector('#leitor-message');
    box.textContent = text || '';
    box.hidden = !text;
  }

  function cameraSupported() {
    return typeof window.BarcodeDetector === 'function' &&
      Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  function buildDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'leitor-dialog';
    dialog.className = 'dialog leitor-dialog';
    dialog.setAttribute('aria-labelledby', 'leitor-title');
    dialog.innerHTML = `
      <div class="leitor-head">
        <p class="eyebrow">Leitura de código</p>
        <h2 id="leitor-title">Leitor de código de barras</h2>
        <p class="meta">Use a câmera ou um leitor físico USB/Bluetooth. A câmera só liga quando você pedir.</p>
      </div>
      <p id="leitor-message" class="message" role="alert" hidden></p>
      <div class="leitor-camera-field">
        <label for="leitor-camera">Câmera</label>
        <select id="leitor-camera" disabled><option value="">Verificando câmeras...</option></select>
      </div>
      <div class="leitor-stage" id="leitor-stage" hidden>
        <video id="leitor-video" playsinline muted></video>
        <span class="leitor-frame" aria-hidden="true"></span>
      </div>
      <p id="leitor-status" class="meta leitor-status" role="status"></p>
      <div class="dialog-actions">
        <button type="button" id="leitor-close" class="ghost">Fechar</button>
        <button type="button" id="leitor-stop" class="ghost" hidden data-icon="stop">Parar câmera</button>
        <button type="button" id="leitor-start" class="pdv-primary" data-icon="camera">Ligar câmera</button>
      </div>`;
    document.body.append(dialog);

    for (const el of dialog.querySelectorAll('[data-icon]')) {
      if (window.Shell && !el.querySelector('svg')) {
        el.insertAdjacentHTML('afterbegin', Shell.icon(el.dataset.icon));
      }
    }

    video = dialog.querySelector('#leitor-video');
    const select = dialog.querySelector('#leitor-camera');
    dialog.querySelector('#leitor-close').addEventListener('click', () => dialog.close());
    dialog.querySelector('#leitor-start').addEventListener('click', startCamera);
    dialog.querySelector('#leitor-stop').addEventListener('click', () => stopCamera('Câmera desligada.'));
    select.addEventListener('change', () => {
      deviceId = select.value;
      if (reading) startCamera();
    });
    dialog.addEventListener('close', () => stopCamera(''));
    dialog.addEventListener('cancel', () => stopCamera(''));
    return dialog;
  }

  async function listCameras() {
    const select = dialog.querySelector('#leitor-camera');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter((item) => item.kind === 'videoinput');
      const previous = select.value || deviceId;
      select.replaceChildren();
      if (!cameras.length) {
        select.append(new Option('Nenhuma câmera encontrada', ''));
        select.disabled = true;
        return;
      }
      cameras.forEach((camera, index) => {
        select.append(new Option(camera.label || `Câmera ${index + 1}`, camera.deviceId));
      });
      select.disabled = cameras.length < 2;
      if (previous && cameras.some((camera) => camera.deviceId === previous)) select.value = previous;
    } catch (err) {
      // Sem lista de dispositivos: usa a camera padrao.
    }
  }

  function cameraError(err) {
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return 'Permissão da câmera negada. Libere a câmera nas configurações do navegador e tente de novo.';
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      return 'Nenhuma câmera encontrada neste aparelho.';
    }
    if (name === 'NotReadableError') {
      return 'A câmera está em uso por outro aplicativo. Feche-o e tente de novo.';
    }
    return 'Não foi possível abrir a câmera. Confira a permissão do navegador.';
  }

  function selectCameraField(value) {
    const select = dialog.querySelector('#leitor-camera');
    if (value && select && [...select.options].some((option) => option.value === value)) {
      select.value = value;
    }
  }

  function setButtons(active) {
    if (!dialog) return;
    dialog.querySelector('#leitor-start').hidden = active;
    dialog.querySelector('#leitor-stop').hidden = !active;
  }

  async function startCamera() {
    dialogMessage('');
    if (!cameraSupported()) {
      dialogMessage('Este navegador não oferece leitura por câmera. Use um leitor físico USB/Bluetooth ou digite o código.');
      return;
    }
    stopCamera('');
    const select = dialog.querySelector('#leitor-camera');
    const chosen = select && select.value ? select.value : deviceId;

    const startButton = dialog.querySelector('#leitor-start');
    startButton.disabled = true;
    status('Abrindo câmera...');

    try {
      const constraints = {
        video: chosen ? { deviceId: { exact: chosen } } : { facingMode: 'environment' },
        audio: false
      };
      stream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = stream.getVideoTracks()[0];
      if (track && track.getSettings) {
        const settings = track.getSettings();
        if (settings.deviceId) {
          deviceId = settings.deviceId;
          selectCameraField(deviceId);
        }
      }

      await listCameras();
      dialog.querySelector('#leitor-camera').disabled = false;
      if (select.options.length === 1) select.disabled = true;

      video.srcObject = stream;
      dialog.querySelector('#leitor-stage').hidden = false;
      await video.play().catch(() => {});

      if (!detector) {
        const formats = typeof window.BarcodeDetector.getSupportedFormats === 'function'
          ? await window.BarcodeDetector.getSupportedFormats().catch(() => [])
          : [];
        const wanted = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code'];
        const use = formats.length ? wanted.filter((format) => formats.includes(format)) : [];
        detector = use.length ? new window.BarcodeDetector({ formats: use }) : new window.BarcodeDetector();
      }

      reading = true;
      setButtons(true);
      status('Aponte a câmera para o código de barras.');
      scanLoop();
    } catch (err) {
      stopCamera('');
      dialogMessage(cameraError(err));
    } finally {
      startButton.disabled = false;
    }
  }

  function scanLoop() {
    if (!reading) return;
    timer = setTimeout(async () => {
      if (!reading) return;
      try {
        if (video && video.readyState >= 2) {
          const codes = await detector.detect(video);
          const value = codes && codes.length && codes[0].rawValue ? String(codes[0].rawValue).trim() : '';
          if (value) {
            accept(value, 'camera');
            return;
          }
        }
      } catch (err) {
        // Quadro sem leitura: tenta de novo.
      }
      scanLoop();
    }, 220);
  }

  function stopCamera(text) {
    reading = false;
    clearTimeout(timer);
    timer = null;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    if (video) {
      try { video.pause(); } catch (err) { /* sem video */ }
      video.srcObject = null;
      video.removeAttribute('src');
    }
    if (dialog) {
      const stage = dialog.querySelector('#leitor-stage');
      if (stage) stage.hidden = true;
      setButtons(false);
    }
    if (text) status(text);
  }

  // ---------- Codigo reconhecido ----------

  function accept(value, source) {
    const code = String(value || '').trim();
    if (!code || code.length < 3) return;
    const now = Date.now();
    if (lastRead.value === code && now - lastRead.at < 1500) return;
    lastRead = { value: code, at: now };

    if (source === 'camera') {
      stopCamera('');
      if (dialog && dialog.open) dialog.close();
    }
    status(`Código lido: ${code}`, 'ok');
    if (onCode) onCode(code, source);
  }

  // ---------- Interface publica ----------

  function openCamera() {
    const box = buildDialog();
    dialogMessage('');
    if (!cameraSupported()) {
      status('');
    } else {
      status('A câmera está desligada. Clique em Ligar câmera para começar.');
    }
    if (!box.open) box.showModal();
    listCameras()
      .then(() => {
        if (!cameraSupported()) {
          dialogMessage('Este navegador não oferece leitura por câmera. Use um leitor físico USB/Bluetooth ou digite o código.');
          const start = box.querySelector('#leitor-start');
          if (start) start.disabled = true;
        }
      });
  }

  function configure(options) {
    onCode = options && typeof options.onCode === 'function' ? options.onCode : null;
    onStatus = options && typeof options.onStatus === 'function' ? options.onStatus : null;
    if (onCode) bindKeyboard();
    return api;
  }

  window.addEventListener('pagehide', () => stopCamera(''));

  const api = {
    configure,
    openCamera,
    stopCamera,
    supported: cameraSupported,
    isOpen: () => Boolean(dialog && dialog.open),
    isReading: () => reading
  };
  return api;
})();

window.Leitor = Leitor;
