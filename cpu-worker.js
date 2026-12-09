'use strict';
// Loaded by the page; serialized into a Blob so workers also work on file://.
function cpuWorkerMain() {
  'use strict';
  self.onmessage = ({data:{kind, index, workers, size}}) => {
    let task, check, bytes = 0, work;
    try {
      if (kind === 'copy') {
        const src = new Float32Array(size / 4), dst = new Float32Array(src.length);
        src.fill(index + 1);
        task = () => dst.set(src);
        check = () => dst[dst.length - 1] === index + 1;
        bytes = size * 2;
        work = bytes;
      } else if (kind === 'decode') {
        const cols = 4096, rows = Math.ceil(8192 / workers), stride = cols / 8;
        const weights = new Uint32Array(rows * stride), x = new Float32Array(cols), y = new Float32Array(rows);
        const scales = new Float32Array(weights.length / 4);
        weights.fill(0x87654321); x.fill(0.125); scales.fill(0.0625);
        task = () => {
          for (let row = 0; row < rows; row++) {
            let sum = 0;
            let w = row * stride;
            for (let c = 0; c < cols; c += 32) {
              let block = 0;
              for (let j = c; j < c + 32; j += 8, w++) {
                const p = weights[w];
                block += ((p & 15) - 8) * x[j] + (((p >>> 4) & 15) - 8) * x[j + 1] +
                  (((p >>> 8) & 15) - 8) * x[j + 2] + (((p >>> 12) & 15) - 8) * x[j + 3] +
                  (((p >>> 16) & 15) - 8) * x[j + 4] + (((p >>> 20) & 15) - 8) * x[j + 5] +
                  (((p >>> 24) & 15) - 8) * x[j + 6] + ((p >>> 28) - 8) * x[j + 7];
              }
              sum += block * scales[(w - 1) >>> 2];
            }
            y[row] = sum;
          }
        };
        check = () => Math.abs(y[0] + 112) < 0.005 && Math.abs(y[rows - 1] + 112) < 0.005;
        bytes = weights.byteLength + x.byteLength + y.byteLength + scales.byteLength;
        work = rows * cols;
      } else if (kind === 'matmul') {
        const n = 320, rows = Math.ceil(n / workers);
        const a = new Float32Array(n * rows), b = new Float32Array(n * n), out = new Float32Array(n * rows);
        a.fill(0.5); b.fill(0.25);
        task = () => {
          for (let row = 0; row < rows; row++) {
            for (let c = 0; c < n; c++) {
              let sum = 0;
              for (let k = 0; k < n; k++) sum += a[row * n + k] * b[c * n + k];
              out[row * n + c] = sum;
            }
          }
        };
        check = () => out[0] === 40 && out[out.length - 1] === 40;
        bytes = a.byteLength + b.byteLength + out.byteLength;
        work = 2 * rows * n * n;
      } else {
        const queries = 128, context = 1024, dim = 64;
        const start = Math.floor(index * queries / workers), end = Math.floor((index + 1) * queries / workers);
        const keys = new Float32Array(context * dim), values = new Float32Array(context * dim);
        const q = new Float32Array(queries * dim), scores = new Float32Array(context);
        const out = new Float32Array((end - start) * dim);
        keys.fill(0.25); q.fill(0.125);
        for (let i = 0; i < values.length; i++) values[i] = Math.floor(i / dim) / context;
        task = () => {
          for (let row = start; row < end; row++) {
            const used = context - queries + row + 1, base = (row - start) * dim;
            let maxScore = -Infinity;
            for (let k = 0; k < used; k++) {
              let score = 0;
              for (let d = 0; d < dim; d++) score += q[row * dim + d] * keys[k * dim + d];
              scores[k] = score / 8;
              maxScore = Math.max(maxScore, scores[k]);
            }
            let sum = 0;
            out.fill(0, base, base + dim);
            for (let k = 0; k < used; k++) {
              const weight = Math.exp(scores[k] - maxScore);
              sum += weight;
              for (let d = 0; d < dim; d++) out[base + d] += weight * values[k * dim + d];
            }
            for (let d = 0; d < dim; d++) out[base + d] /= sum;
          }
        };
        check = () => Math.abs(out[0] - (context - queries + start) / (2 * context)) < 0.001 &&
          Math.abs(out[out.length - 1] - (context - queries + end - 1) / (2 * context)) < 0.001;
        bytes = keys.byteLength + values.byteLength + q.byteLength + scores.byteLength + out.byteLength;
        work = end - start;
      }
      task();
      if (!check()) throw new Error('CPU tensor check failed.');
      postMessage({type:'ready', bytes});
      self.onmessage = ({data: repeats}) => {
        for (let i = 0; i < repeats; i++) task();
        postMessage({type:'done', work: work * repeats});
      };
    } catch (error) {
      postMessage({type:'error', message:error.message});
    }
  };
}
