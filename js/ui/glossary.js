// Click-to-define glossary. Any <button class="term" data-term="key"> in the page shows
// a short definition, aimed at readers with a neuroscience background who may be new to
// the signal processing and machine learning terms.

export const GLOSSARY = {
  'band-pass': ['Band-pass filter', 'Passes frequencies between two cutoffs and attenuates the rest. Here it is a high-pass at about 300 Hz (removing LFP and line noise) followed by a low-pass at about 6 kHz.'],
  causal: ['Causal filter', 'A filter whose output depends only on current and past samples. Real-time systems must be causal, which introduces delay and some waveform distortion.'],
  spectrum: ['Power spectrum', 'Signal power as a function of frequency, here estimated with Welch’s method (averaged FFTs of overlapping windows).'],
  sigma: ['Noise estimate σ', 'median(|x|) / 0.6745. For Gaussian noise this equals the standard deviation, but unlike the standard deviation it is barely inflated by large spikes.'],
  recall: ['Recall', 'The fraction of true spikes that were detected. Missed spikes lower recall.'],
  precision: ['Precision', 'The fraction of detections that were true spikes. Noise crossings lower precision.'],
  pca: ['PCA', 'Principal component analysis. Projects each 32-sample waveform onto the directions of greatest variance across all waveforms, so each spike becomes a point in a low-dimensional space.'],
  kmeans: ['k-means', 'Clustering that alternates between assigning each point to its nearest centroid and moving each centroid to the mean of its points, minimizing within-cluster squared distance.'],
  tuning: ['Cosine tuning', 'Firing rate = baseline + depth × cos(angle between the movement and the neuron’s preferred direction). Described in monkey motor cortex by Georgopoulos et al. (1982).'],
  calibration: ['Calibration', 'Fitting the decoder on a short session where the intended movement is known, typically while the participant watches a cursor move to targets and imagines moving it.'],
  'population-vector': ['Population vector', 'Each neuron contributes a vector along its preferred direction, weighted by its firing relative to baseline. The sum estimates the intended movement direction.'],
  'linear-regression': ['Linear regression', 'Velocity is predicted as a weighted sum of all neurons’ spike counts, with weights fit by least squares on calibration data (with ridge regularization here).'],
  kalman: ['Kalman filter', 'Combines a model of how velocity evolves (smoothly) with a model of how spike counts depend on velocity, weighting each by its uncertainty. Smooth output, at the cost of some lag.'],
  r2: ['R² (variance explained)', 'The fraction of variance in the intended velocity accounted for by the decoded velocity, on reaches not used for fitting. 1 is perfect.'],
  drift: ['Drift', 'Gradual change in recorded signals over days, from electrode micromotion, tissue response and neural plasticity. A fixed decoder degrades unless it is recalibrated or adapts.'],
  bps: ['Bits per second', 'Information throughput. Selecting one of N targets carries log₂(N − 1) bits, and incorrect selections are subtracted from correct ones.'],
};

let tip;
let current = null;

function hide() {
  if (!tip) return;
  tip.hidden = true;
  current?.setAttribute('aria-expanded', 'false');
  current = null;
}

function show(btn) {
  const entry = GLOSSARY[btn.dataset.term];
  if (!entry) return;
  if (current === btn) return hide();
  hide();
  tip.innerHTML = '';
  const h = document.createElement('strong');
  h.textContent = entry[0];
  const p = document.createElement('span');
  p.textContent = entry[1];
  tip.append(h, p);
  tip.hidden = false;
  current = btn;
  btn.setAttribute('aria-expanded', 'true');
  btn.setAttribute('aria-describedby', 'glossary-tip');
  // Place below the term, kept inside the viewport.
  const r = btn.getBoundingClientRect();
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  const margin = 12;
  let left = r.left + r.width / 2 - tw / 2;
  left = Math.max(margin, Math.min(window.innerWidth - tw - margin, left));
  let top = r.bottom + 8;
  if (top + th > window.innerHeight - margin) top = r.top - th - 8;
  tip.style.left = `${left + window.scrollX}px`;
  tip.style.top = `${top + window.scrollY}px`;
}

export function initGlossary() {
  tip = document.createElement('div');
  tip.id = 'glossary-tip';
  tip.className = 'glossary-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);

  document.querySelectorAll('.term').forEach((btn) => {
    btn.type = 'button';
    btn.setAttribute('aria-expanded', 'false');
    if (!GLOSSARY[btn.dataset.term]) console.warn('Missing glossary term:', btn.dataset.term);
  });
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.term');
    if (btn) {
      e.preventDefault();
      show(btn);
    } else if (!e.target.closest('.glossary-tip')) {
      hide();
    }
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && hide());
  window.addEventListener('resize', hide);
  window.addEventListener('hashchange', hide);
}
