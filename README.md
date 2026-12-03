# Spikes to Cursor

An interactive, in-browser lesson on the signal processing behind brain–computer interfaces (BCIs): from raw electrode voltage to a decoded cursor. Built for a class lesson in BIOE 538.

**[Live demo →](https://westondeatley.github.io/Spikes-to-cursor/)**

![Decoding a cursor from 96 simulated motor-cortex neurons, with a live spike raster](docs/demo.gif)

Everything is simulated in plain JavaScript, with no build step and nothing to install. Because the recordings are synthetic, the app knows the true spike times and scores every stage of the pipeline against ground truth.

![Spike detection and sorting, scored against ground truth](docs/preview.png)

## The lesson

| Stage | Question | What students do |
|---|---|---|
| 00 · Bandwidth | Why can't an implant stream everything? | Compare raw voltage, spike waveforms, spike events and binned counts against a ~1 Mb/s radio, drawn as a unit chart where one square is one radio's capacity |
| 01 · Raw signal & filtering | Where are the spikes? | Tune a Butterworth band-pass, watch the power spectrum, and compare causal (implant) with zero-phase (offline) filtering |
| 02 · Detection & sorting | Which neuron fired? | Drag a threshold, watch recall and precision trade off, run PCA and an animated k-means, and reveal ground truth |
| 03 · Decoding intent | How do neurons encode movement? | Move the mouse as intent, watch a live spike raster sorted by preferred direction and one neuron's raw and filtered electrode signal, compare population vector, linear and Kalman decoders, and simulate 30 days of drift |
| 04 · Webgrid challenge | Can you control it? | A 30-second closed-loop grid task (6 × 6, 8 × 8 or 12 × 12, default 12 × 12) scored in bits per second, with a live spike raster, a choice of decoder, neuron count and calibration age, and separate BCI and mouse leaderboards shared across laptops |
| 05 · What's still hard | What's next? | Drift, power and heat, electrode longevity, speech and handwriting BCIs |

Each stage opens with a short list of key points, including an "in the field" note on what Neuralink and clinical BCI groups actually use, with sources. Technical terms can be clicked for a definition, and the equations are marked optional.

## What's implemented

- **Synthetic extracellular recording** (`js/core/recording.js`): LFP, 60 Hz mains pickup, thermal noise, 48 background neurons, and three nearby neurons with known spike times and refractory periods.
- **DSP** (`js/core/dsp.js`): Butterworth band-pass as cascaded biquads (second-order sections), causal and zero-phase filtering, frequency response, radix-2 FFT, Welch PSD, and the median-based noise estimate σ = median(|x|)/0.6745.
- **Spike sorting** (`js/core/sorting.js`): threshold detection with dead time, snippet extraction, PCA via Jacobi eigendecomposition, k-means++ with restarts, and scoring against ground truth.
- **Shared pipeline** (`js/core/pipeline.js`): a filter choice in Stage 1 carries through to detection and sorting in Stage 2, the way it would on an implant.
- **Motor cortex and decoders** (`js/core/decoding.js`): cosine-tuned Poisson neurons in 20 ms bins, center-out calibration with minimum-jerk reaches, a weighted population vector, ridge regression, and a steady-state Kalman filter (gain computed once via the matrix inversion lemma, so each step is O(neurons)). Day-to-day drift rotates tuning, shifts baselines and drops neurons.
- **Live electrode** (`js/core/electrode.js`): streams a selected neuron's spikes onto LFP, line noise, thermal noise and background units 20 ms at a time, then band-pass filters it with a stateful streaming filter, so the decoder's spike counts can be seen as a voltage signal.
- **Signals panel** (`js/ui/signals-panel.js`): a scrolling raster sorted by preferred direction, shaded where each neuron fires above its baseline, so the band of neurons tuned to the current movement stands out.
- **Webgrid** (`js/sections/webgrid.js`): pointer-locked closed-loop control and the achieved bitrate, B = log₂(N − 1) · max(0, correct − wrong) / t.
- **Game feedback** (`js/ui/sound.js`): 8-bit style hit, miss, countdown and end-of-round sounds synthesized with the Web Audio API, plus a green flash on correct selections and a red flash on wrong ones.
- **Difficulty scoring** (`js/core/scoring.js`): the leaderboard score is bits per second × (96 / neurons)^¼ × (1 + 3.6 (days since calibration / 30)^2.5). Both factors were fit to how much the simulated player's bitrate drops with fewer neurons and older calibrations.
- **Leaderboard** (`js/core/leaderboard.js`): posts scores to a Supabase table through its REST API, polls for new scores, and falls back to browser storage when no database is configured or it can't be reached.

## Results worth discussing

From the tests (96 neurons, held-out reaches):

| Decoder | Variance explained (offline) | Lag | Jitter at rest |
|---|---|---|---|
| Population vector | 67% | 0 ms | highest |
| Linear regression | 77% | 0 ms | medium |
| Kalman filter | 83% | ~100 ms | lowest |

In a simulated closed-loop player (`tests/closedloop.test.mjs`), the Kalman filter's lag costs more than its smoothness gains, so the simpler decoders score more bits per second. Offline accuracy is not the same as online controllability, the gap ReFIT (Gilja et al., 2012) was designed to close. A Kalman decoder calibrated on day 0 falls from 83% to about 30% variance explained by day 30 until it is recalibrated.

The `core/` modules have no DOM dependencies and are tested in Node:

```bash
node tests/core.test.mjs        # filters, detection, PCA, k-means against ground truth
node tests/decoding.test.mjs    # decoder accuracy vs. neuron count, drift
node tests/electrode.test.mjs   # streaming filter matches batch filtering; spikes detectable
node tests/closedloop.test.mjs  # simulated Webgrid player for each decoder
```

## Running locally

The app uses ES modules, which browsers won't load from `file://`. Serve the folder instead:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

## Shared class leaderboard (optional)

Without setup, Webgrid scores are saved in each browser. To give a class one live board:

1. Create a free project at [supabase.com](https://supabase.com).
2. In the project's **SQL Editor**, paste `supabase/leaderboard.sql` and run it. This creates a `scores` table that anyone can read and add to, but not edit or delete. The script is safe to re-run, and re-running it adds any columns a newer version needs.
3. Open **Settings → API Keys** (or the **Connect** dialog), copy the project URL and the publishable key, and paste them into `js/config.js`.

The board shows scores from the last 12 hours. Delete practice rows in the **Table Editor**. On the presenting computer, "Start fresh on this screen" hides earlier scores, and the × on a row hides one entry, both only on that screen.

## Presenting

- `←` / `→` or a presentation clicker (PageUp / PageDown) moves between stages.
- The theme button switches light and dark; light usually reads better on a projector.
- Webgrid needs a mouse or trackpad (it uses pointer lock), so students should play on laptops rather than phones.

## References

- Neuralink Compression Challenge specs (1,024 electrodes, 20 kHz, 10-bit samples, ~1 Mb/s wireless, < 10 mW), as summarized by neurotech-berkeley. <https://github.com/neurotech-berkeley/neural_lossless_compression>
- Neuralink's implant detects spikes on chip and sends binned counts for cursor control. *IEEE Spectrum* (2021). <https://spectrum.ieee.org/elon-musk-brain-neuralink>
- Quiroga, Nadasdy & Ben-Shaul (2004). Unsupervised spike detection and sorting with wavelets and superparamagnetic clustering. *Neural Computation*.
- Trautmann et al. (2019). Accurate estimation of neural population dynamics without spike sorting. *Neuron*. <https://pmc.ncbi.nlm.nih.gov/articles/7002296>
- Georgopoulos et al. (1982, 1986). Cosine tuning and the population vector in motor cortex.
- Wu et al. (2003). Neural decoding of cursor motion using a Kalman filter. *NeurIPS*.
- Gilja et al. (2012). A high-performance neural prosthesis enabled by control algorithm design. *Nature Neuroscience*.
- Gilja et al. (2015). Clinical translation of a high-performance neural prosthesis. *Nature Medicine*. <https://pmc.ncbi.nlm.nih.gov/articles/PMC4805425>
- Nuyujukian et al. (2015). A high-performance keyboard neural prosthesis enabled by task optimization. *IEEE TBME*.
- Neuralink Webgrid. <https://neuralink.com/webgrid>
