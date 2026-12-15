const api = window.aquaDesktop;
const canvas = document.querySelector('#pet');
const problem = document.querySelector('#load-error');
const speechProblem = document.querySelector('#speech-error');
let instance;
let wanted;
let appliedForm;
let updating = false;
let currentSpeech;
let mouthTimer;
let speechWarning;
let baseActivity = 'idle';
let measurements;
let armedTouch;
let captureFrame;

async function applyState(value) {
  if (!value?.form) return;
  wanted = value;
  document.body.classList.toggle('pass-through', value.passThrough);
  if (!instance || updating || appliedForm === wanted.form) return;
  updating = true;
  try {
    while (appliedForm !== wanted.form) {
      const form = wanted.form;
      await instance.setForm(form);
      appliedForm = form;
      document.documentElement.dataset.form = form;
      problem.hidden = true;
      await api.request('ready');
    }
  } catch (error) {
    console.error('Avatar form failed to load', error);
    problem.hidden = false;
    await api.request('load-failed');
  } finally {
    updating = false;
  }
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
  instance?.setPose({ speech: null });
  instance?.setActivity(baseActivity);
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
  const voice = localVoice();
  if (!voice) { finishSpeech(job.token, true); return; }
  const utterance = new SpeechSynthesisUtterance(job.text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.onstart = () => {
    if (currentSpeech !== job.token) return;
    instance?.setActivity('speaking');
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
    case 'react': instance?.react(event.name); break;
    case 'speech': speak(event); break;
    case 'stop-speech':
      if (event.token === currentSpeech) finishSpeech(event.token, false, true);
      break;
    case 'activity':
      baseActivity = event.name === 'speaking' ? 'idle' : event.name;
      if (!currentSpeech) instance?.setActivity(baseActivity);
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

try {
  await applyState(await api.request('get'));
  const { mountDafeiyu } = await import('/characters/dafeiyu/index.mjs');
  const firstForm = wanted.form;
  const probe = wanted.verify ? {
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
  } : {};
  instance = await mountDafeiyu(canvas, {
    ...probe, form: firstForm, assetBase: new URL('/rig-assets/', location.href), pointer: true,
    onError(error) {
      console.error('Avatar renderer stopped', error);
      problem.hidden = false;
      void api.request('load-failed');
    },
  });
  appliedForm = firstForm;
  document.documentElement.dataset.form = firstForm;
  if (wanted.verify) {
    Object.defineProperty(window, 'aquaMeasure', { value: {
      start() { measurements = { frames: [], render: [], touch: [] }; },
      stop() { const result = measurements; measurements = undefined; return result; },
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
        return armedTouch?.accepted === true;
      },
    } });
  }
  await applyState(wanted);
  if (problem.hidden) await api.request('ready');
} catch (error) {
  console.error('Avatar renderer failed to initialize', error);
  problem.hidden = false;
  await api.request('load-failed');
}
