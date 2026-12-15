const api = window.aquaDesktop;
const canvas = document.querySelector('#pet');
const problem = document.querySelector('#load-error');
const speechProblem = document.querySelector('#speech-error');
let instance;
let wanted;
let appliedForm;
let reportedForm;
let failedForm;
let updating = false;
let disposing = false;
let currentSpeech;
let mouthTimer;
let speechWarning;
let speechNeedsReset = false;
let baseActivity = 'idle';
let measurements;
let armedTouch;
let captureFrame;

async function applyState(value) {
  if (disposing || !value?.form) return;
  if (value.form !== wanted?.form) {
    reportedForm = undefined;
    failedForm = undefined;
  }
  wanted = value;
  document.body.classList.toggle('pass-through', value.passThrough);
  if (!value.rendering) {
    if (instance?.playing) instance.pause();
    return;
  }
  if (updating || failedForm === value.form) return;
  if (instance && appliedForm === value.form) {
    reportReady();
    resumePlayback();
    return;
  }
  updating = true;
  let target = wanted.form;
  try {
    if (!instance) {
      const { mountDafeiyu } = await import('/characters/dafeiyu/index.mjs');
      if (!wanted.rendering) return;
      target = wanted.form;
      const controller = await mountDafeiyu(canvas, {
        ...(wanted.verify ? probe : {}), form: target, assetBase: new URL('/rig-assets/', location.href),
        autoplay: false, pointer: true, reuseBoundForms: wanted.reuseBoundForms === true,
        onError(error) { reportFailure(error, appliedForm); },
      });
      if (disposing) { controller.dispose(); return; }
      instance = controller;
      markForm(target);
    }
    while (!disposing && wanted.rendering && appliedForm !== wanted.form) {
      target = wanted.form;
      await instance.setForm(target);
      if (disposing) return;
      markForm(target);
    }
    if (wanted.rendering) resumePlayback();
  } catch (error) {
    if (!disposing && wanted.form === target) reportFailure(error, target);
  } finally {
    updating = false;
    if (!disposing && wanted.rendering && wanted.form !== target) void applyState(wanted);
  }
}

function markForm(form) {
  appliedForm = form;
  document.documentElement.dataset.form = form;
  reportReady();
}

function reportReady() {
  if (appliedForm !== wanted?.form || appliedForm === reportedForm) return;
  problem.hidden = true;
  reportedForm = appliedForm;
  void api.request('ready', { form: appliedForm });
}

function reportFailure(error, form) {
  console.error('Avatar renderer failed', error);
  failedForm = form;
  reportedForm = undefined;
  instance?.pause();
  problem.hidden = false;
  void api.request('load-failed', { form });
}

function resumePlayback() {
  if (!instance || instance.playing) return;
  instance.resume();
  if (speechNeedsReset) {
    instance.setPose({ speech: null });
    speechNeedsReset = false;
  }
  if (!currentSpeech) instance.setActivity(baseActivity);
}

function localVoice() {
  const voices = speechSynthesis.getVoices().filter(({ localService }) => localService);
  return voices.find(({ lang }) => /^zh([-_](TW|CN))?$/i.test(lang)) ?? voices[0];
}

function finishSpeech(token, failed = false, cancel = false) {
  if (currentSpeech !== token) return;
  currentSpeech = undefined;
  if (cancel) speechSynthesis.cancel();
  clearInterval(mouthTimer);
  speechNeedsReset = !instance?.playing;
  if (instance?.playing) {
    instance.setPose({ speech: null });
    instance.setActivity(baseActivity);
  }
  void api.request('speech-finished', { token });
  if (failed) {
    speechProblem.textContent = '没有可用的 Windows 本地语音。';
    speechProblem.hidden = false;
    clearTimeout(speechWarning);
    speechWarning = setTimeout(() => { speechProblem.hidden = true; }, 4000);
  }
}

function speak(job) {
  currentSpeech = job.token;
  if (!instance?.playing) { finishSpeech(job.token); return; }
  const voice = localVoice();
  if (!voice) { finishSpeech(job.token, true); return; }
  const utterance = new SpeechSynthesisUtterance(job.text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.onstart = () => {
    if (currentSpeech !== job.token) return;
    if (!instance?.playing) { finishSpeech(job.token, false, true); return; }
    instance.setActivity('speaking');
    let phase = 0;
    mouthTimer = setInterval(() => instance?.setPose({ speech: .22 + .52 * Math.abs(Math.sin(phase++ * 1.9)) }), 80);
  };
  utterance.onend = () => finishSpeech(job.token);
  utterance.onerror = () => finishSpeech(job.token, true);
  speechSynthesis.speak(utterance);
}

api.subscribe((event) => {
  switch (event.type) {
    case 'state': void applyState(event.data); break;
    case 'react': if (instance?.playing) instance.react(event.name); break;
    case 'speech': speak(event); break;
    case 'stop-speech':
      if (event.token === currentSpeech) finishSpeech(event.token, false, true);
      break;
    case 'activity':
      baseActivity = event.name === 'speaking' ? 'idle' : event.name;
      if (!currentSpeech && instance?.playing) instance.setActivity(baseActivity);
      break;
  }
});

document.querySelector('#settings').addEventListener('click', () => void api.request('panel'));
document.querySelector('#pet-action').addEventListener('click', () => void api.request('react'));
canvas.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void api.request('react'); }
});
canvas.addEventListener('pointerup', (event) => {
  if (event.pointerType === 'touch' && instance && !event.isPrimary) event.preventDefault();
});

const probe = {
  onInteraction() {
    if (measurements && armedTouch?.start !== undefined) armedTouch.accepted = true;
  },
  onFrame({ dt, renderMs }) {
    if (captureFrame) {
      const finish = captureFrame;
      captureFrame = undefined;
      finish(canvas.toDataURL('image/png'));
    }
    if (!measurements) return;
    if (dt > 0) measurements.frames.push(dt * 1000);
    measurements.render.push(renderMs);
    if (armedTouch?.accepted) {
      measurements.touch.push(performance.now() - armedTouch.start);
      armedTouch = null;
    }
  },
};

window.addEventListener('pagehide', () => {
  disposing = true;
  clearInterval(mouthTimer);
  clearTimeout(speechWarning);
  if (currentSpeech !== undefined) {
    currentSpeech = undefined;
    speechSynthesis.cancel();
  }
  instance?.dispose();
}, { once: true });

try {
  const initial = await api.request('get');
  if (initial.verify) {
    Object.defineProperty(window, 'aquaMeasure', { value: {
      start() { measurements = { frames: [], render: [], touch: [] }; },
      stop() { const result = measurements; measurements = undefined; return result; },
      playback() { return { form: appliedForm ?? null, playing: instance?.playing ?? false, time: instance?.time ?? 0 }; },
      capture() {
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => { captureFrame = undefined; reject(new Error('No Avatar frame captured')); }, 4000);
          captureFrame = (image) => { clearTimeout(timeout); resolve(image); };
          instance.seek(instance.time);
        });
      },
      touch() {
        const bounds = canvas.getBoundingClientRect();
        const event = { button: 0, isPrimary: true, pointerId: 1, pointerType: 'touch', bubbles: true,
          clientX: bounds.left + bounds.width * .48, clientY: bounds.top + bounds.height * .42 };
        armedTouch = { start: performance.now(), accepted: false };
        canvas.dispatchEvent(new PointerEvent('pointerdown', event));
        canvas.dispatchEvent(new PointerEvent('pointerup', event));
      },
    } });
  }
  await applyState(wanted ?? initial);
} catch (error) {
  if (!disposing) reportFailure(error, wanted?.form);
}
