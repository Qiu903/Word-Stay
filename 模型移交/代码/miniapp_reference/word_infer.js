/**
 * 小程序端/JS 端单张词图推理参考实现。
 *
 * 覆盖：
 *   1. RGBA / 灰度图 → 32x128 浮点输入（与 Python dataset._resize_pad 对齐）
 *   2. CTC 贪心解码（对应 src/metrics.py greedy_decode_with_score）
 *   3. 词表纠错（对应 src/lexicon.py Lexicon）
 *
 * 注意：
 *   - 页面切分（去噪、倾斜校正、投影切行切词等）建议放在后端 Python，
 *     小程序端直接接收切好的词图或后端返回的词图 base64。
 *   - 这里的双线性缩放用 JS 实现，与 Pillow BILINEAR 在边缘像素上可能有 ±1 误差，
 *     对识别结果一般无影响。
 *   - runModel 需要由调用方接入微信小程序 wx.createInferenceSession，例如：
 *       async function runModel(tensor) {
 *         const out = await session.run([{ name: 'input', data: tensor, shape: [1, 1, 32, 128] }]);
 *         return out[0]; // Float32Array，长度 32*55
 *       }
 *     不同基础库版本的 wx.createInferenceSession 调用格式可能略有差异，以官方文档为准。
 */

const INPUT_HEIGHT = 32;
const INPUT_WIDTH = 128;

function rgbaToGray(rgba, width, height) {
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    gray[i] = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
  }
  return gray;
}

// 与 Pillow BILINEAR 对齐的可分离三角核权重（缩小时自动按比例抗锯齿）
function buildResizeCoeffs(inSize, outSize) {
  const scale = inSize / outSize;
  const filterscale = Math.max(1.0, scale);
  const support = filterscale; // bilinear 滤波器 support = 1
  const ss = 1.0 / filterscale;
  const starts = new Int32Array(outSize);
  const coeffs = [];
  for (let outIndex = 0; outIndex < outSize; outIndex++) {
    const center = (outIndex + 0.5) * scale;
    let xmin = Math.floor(center - support + 0.5);
    if (xmin < 0) xmin = 0;
    let xmax = Math.floor(center + support + 0.5);
    if (xmax > inSize) xmax = inSize;
    const count = Math.max(0, xmax - xmin);
    const weights = new Float64Array(count);
    let total = 0;
    for (let k = 0; k < count; k++) {
      const distance = Math.abs((k + xmin - center + 0.5) * ss);
      const weight = distance < 1.0 ? 1.0 - distance : 0.0;
      weights[k] = weight;
      total += weight;
    }
    if (total !== 0) {
      for (let k = 0; k < count; k++) weights[k] /= total;
    }
    starts[outIndex] = xmin;
    coeffs.push(weights);
  }
  return { starts, coeffs };
}

function resizeBilinear(gray, width, height, outWidth, outHeight) {
  const horizontal = buildResizeCoeffs(width, outWidth);
  const vertical = buildResizeCoeffs(height, outHeight);
  // 先水平再垂直
  const temp = new Float64Array(outWidth * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < outWidth; x++) {
      const start = horizontal.starts[x];
      const weights = horizontal.coeffs[x];
      let value = 0;
      for (let k = 0; k < weights.length; k++) {
        value += gray[y * width + start + k] * weights[k];
      }
      temp[y * outWidth + x] = value;
    }
  }
  const out = new Uint8Array(outWidth * outHeight);
  for (let y = 0; y < outHeight; y++) {
    const start = vertical.starts[y];
    const weights = vertical.coeffs[y];
    for (let x = 0; x < outWidth; x++) {
      let value = 0;
      for (let k = 0; k < weights.length; k++) {
        value += temp[(start + k) * outWidth + x] * weights[k];
      }
      out[y * outWidth + x] = Math.max(0, Math.min(255, Math.round(value)));
    }
  }
  return out;
}

/**
 * 把灰度词图变成模型输入 Float32Array，长度 1*1*32*128。
 * 规则与 Python 一致：按高度 32 等比缩放，宽度最多 128，不足右侧补白 255，再归一化到 [-1,1]。
 */
function prepareInput(gray, width, height) {
  const ratio = INPUT_HEIGHT / Math.max(1, height);
  const newWidth = Math.min(INPUT_WIDTH, Math.max(1, Math.round(width * ratio)));
  const resized = resizeBilinear(gray, width, height, newWidth, INPUT_HEIGHT);
  const canvas = new Uint8Array(INPUT_HEIGHT * INPUT_WIDTH);
  canvas.fill(255);
  for (let y = 0; y < INPUT_HEIGHT; y++) {
    for (let x = 0; x < newWidth; x++) {
      canvas[y * INPUT_WIDTH + x] = resized[y * newWidth + x];
    }
  }
  const tensor = new Float32Array(INPUT_HEIGHT * INPUT_WIDTH);
  for (let i = 0; i < tensor.length; i++) {
    tensor[i] = (canvas[i] / 255.0 - 0.5) / 0.5;
  }
  return { tensor, height: INPUT_HEIGHT, width: INPUT_WIDTH };
}

/**
 * CTC 贪心解码。
 * logits: Float32Array，按 [T, C] 排列，T=32，C=charset.length+1，blank 索引为 0。
 * 返回 { text, confidence }，confidence 为每步最大 softmax 概率的几何平均。
 */
function ctcGreedyDecode(logits, charset, timeSteps = 32) {
  const numClasses = charset.length + 1;
  const chars = [];
  let previous = -1;
  let logSum = 0;
  for (let t = 0; t < timeSteps; t++) {
    const base = t * numClasses;
    let bestIndex = 0;
    let bestValue = -Infinity;
    for (let c = 0; c < numClasses; c++) {
      const value = logits[base + c];
      if (value > bestValue) {
        bestValue = value;
        bestIndex = c;
      }
    }
    let expSum = 0;
    for (let c = 0; c < numClasses; c++) {
      expSum += Math.exp(logits[base + c] - bestValue);
    }
    const maxProb = 1 / expSum;
    logSum += Math.log(Math.max(maxProb, 1e-8));
    if (bestIndex !== previous && bestIndex !== 0) {
      chars.push(charset[bestIndex - 1]);
    }
    previous = bestIndex;
  }
  return {
    text: chars.join(''),
    confidence: Math.exp(logSum / Math.max(1, timeSteps)),
  };
}

function editDistance(left, right) {
  if (left === right) return 0;
  if (!left) return right.length;
  if (!right) return left.length;
  let previous = [];
  for (let j = 0; j <= right.length; j++) previous.push(j);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++) {
      const insert = current[j - 1] + 1;
      const del = previous[j] + 1;
      const replace = previous[j - 1] + (left[i - 1] !== right[j - 1] ? 1 : 0);
      current.push(Math.min(insert, del, replace));
    }
    previous = current;
  }
  return previous[right.length];
}

function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

class Lexicon {
  constructor(words) {
    const unique = Array.from(new Set(words.map((w) => String(w).trim().toLowerCase()).filter(Boolean)));
    unique.sort(compareStrings);
    this.words = unique;
    this.byLength = new Map();
    for (const word of this.words) {
      if (!this.byLength.has(word.length)) this.byLength.set(word.length, []);
      this.byLength.get(word.length).push(word);
    }
  }

  static distanceLimit(word, maxDistance) {
    if (word.length <= 3) return 0;
    if (word.length === 4) return Math.min(1, maxDistance);
    return maxDistance;
  }

  static restoreCase(original, candidate) {
    if (original.length > 1 && original === original.toUpperCase() && original !== original.toLowerCase()) {
      return candidate.toUpperCase();
    }
    if (original.length > 0 && original[0] === original[0].toUpperCase() && original[0] !== original[0].toLowerCase()) {
      return candidate[0].toUpperCase() + candidate.slice(1);
    }
    return candidate;
  }

  candidates(word, maxDistance = 2, topk = 3) {
    if (!word) return [];
    const limit = Lexicon.distanceLimit(word, maxDistance);
    const lowered = word.toLowerCase();
    const scored = [];
    for (let size = lowered.length - limit; size <= lowered.length + limit; size++) {
      const bucket = this.byLength.get(size);
      if (!bucket) continue;
      for (const candidate of bucket) {
        const distance = editDistance(lowered, candidate);
        if (distance > limit) continue;
        if (distance >= 2 && candidate.length !== lowered.length) continue;
        const lengthDiff = Math.abs(candidate.length - lowered.length);
        scored.push({ distance, lengthDiff, candidate });
      }
    }
    scored.sort((a, b) => {
      if (a.distance !== b.distance) return a.distance - b.distance;
      if (a.lengthDiff !== b.lengthDiff) return a.lengthDiff - b.lengthDiff;
      if (a.candidate.length !== b.candidate.length) return a.candidate.length - b.candidate.length;
      return compareStrings(a.candidate, b.candidate);
    });
    return scored.slice(0, topk).map((item) => [item.distance, item.candidate]);
  }

  correct(word, maxDistance = 2, topk = 3) {
    const candidates = this.candidates(word, maxDistance, topk);
    if (!candidates.length) {
      return { text: word, changed: false, candidates: [] };
    }
    const [distance, best] = candidates[0];
    const text = distance === 0 ? best : Lexicon.restoreCase(word, best);
    return { text, changed: text !== word, candidates };
  }
}

/**
 * 完整单张词图推理：灰度图 + 模型回调 → 识别结果。
 * @param {Uint8Array} gray 灰度像素
 * @param {number} width
 * @param {number} height
 * @param {(tensor: Float32Array) => Promise<Float32Array>} runModel
 * @param {string[]} charset 来自 model/charset.json
 * @param {Lexicon|null} lexicon
 */
async function predictWord(gray, width, height, runModel, charset, lexicon = null, maxDistance = 2, topk = 3) {
  const { tensor } = prepareInput(gray, width, height);
  const logits = await runModel(tensor);
  const decoded = ctcGreedyDecode(logits, charset);
  let corrected = decoded.text;
  let changed = false;
  let candidates = [];
  if (lexicon && decoded.text) {
    const result = lexicon.correct(decoded.text, maxDistance, topk);
    corrected = result.text;
    changed = result.changed;
    candidates = result.candidates;
  }
  return {
    text_raw: decoded.text,
    text: corrected,
    corrected: changed,
    confidence: decoded.confidence,
    candidates,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    INPUT_HEIGHT,
    INPUT_WIDTH,
    rgbaToGray,
    resizeBilinear,
    prepareInput,
    ctcGreedyDecode,
    editDistance,
    Lexicon,
    predictWord,
  };
}
