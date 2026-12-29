// All default processing stays in this browser. Models are served from this origin.
const Portrait = (() => {
  const limit = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function surface(width, height) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(width));
    c.height = Math.max(1, Math.round(height));
    return c;
  }
  let engine;
  function withDeadline(promise, ms) {
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("Model download timed out")), ms);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
  }
  async function createVision() {
    const { FilesetResolver, FaceDetector, ImageSegmenter } = await import(
      "/vision/tasks.mjs"
    );
    const files = await FilesetResolver.forVisionTasks("/vision/wasm");
    const detector = await FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/studio-assets/models/face.tflite" },
      runningMode: "IMAGE",
      minDetectionConfidence: 0.55,
    });
    const segmenter = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/studio-assets/models/selfie.tflite" },
      runningMode: "IMAGE",
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
    return { detector, segmenter };
  }

  // Reuse the compiled OpenCV worker for consecutive photos, then free its heap.
  let idleWorker, idleTimer;
  function release() {
    clearTimeout(idleTimer);
    idleWorker?.terminate();
    idleWorker = null;
  }
  function denoise(source, signal) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const worker = idleWorker || new Worker("/vision/cv-worker.js");
      idleWorker = null;
      clearTimeout(idleTimer);
      const timer = setTimeout(fail, 60000);
      function dispose() {
        worker.onerror = worker.onmessage = null;
        clearTimeout(timer);
        signal.removeEventListener("abort", fail);
      }
      function fail() {
        dispose();
        worker.terminate();
        reject(Error("Filter unavailable"));
      }
      signal.addEventListener("abort", fail, { once: true });
      worker.onerror = fail;
      worker.onmessage = ({ data }) => {
        if (!data) return fail();
        dispose();
        release();
        idleWorker = worker;
        idleTimer = setTimeout(release, 30000);
        const output = surface(data.width, data.height);
        output.getContext("2d").putImageData(data, 0, 0);
        resolve(output);
      };
      const image = source
        .getContext("2d")
        .getImageData(0, 0, source.width, source.height);
      worker.postMessage(image, [image.data.buffer]);
    });
  }
  function locate(detection, W, H) {
    const eyes = detection.keypoints
      .slice(0, 2)
      .map((p) => ({ x: p.x * W, y: p.y * H }))
      .sort((a, b) => a.x - b.x);
    const [l, r] = eyes,
      dx = r.x - l.x,
      dy = r.y - l.y;
    const distance = Math.hypot(dx, dy),
      angle = Math.atan2(dy, dx);
    if (distance < 12 || Math.abs(angle) > 0.55) return null;
    return { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2, distance, angle };
  }
  function silhouette(segmenter, source) {
    const result = segmenter.segment(source);
    try {
      const mask = result.confidenceMasks.at(-1),
        data = mask.getAsFloat32Array();
      const output = surface(mask.width, mask.height),
        ctx = output.getContext("2d");
      const pixels = ctx.createImageData(mask.width, mask.height);
      let count = 0;
      for (let i = 0; i < data.length; i++) {
        const v = limit((data[i] - 0.32) / 0.48, 0, 1);
        pixels.data[4 * i + 3] = 255 * v * v * (3 - 2 * v);
        if (v > 0.5) count++;
      }
      if (count < data.length * 0.012 || count > data.length * 0.995)
        return null;
      ctx.putImageData(pixels, 0, 0);
      return output;
    } finally {
      result.close();
    }
  }
  // Meter the cheeks separately. Limit shadow lift and protect bright highlights.
  function meter(source, face) {
    const ctx = source.getContext("2d", { willReadFrequently: true });
    const { width: W, height: H } = source;
    const x = face?.x ?? W * 0.5,
      y = face?.y ?? H * 0.4,
      d = face?.distance ?? W * 0.18;
    const sides = [[], []];
    const x0 = Math.max(0, Math.round(x - 0.88 * d));
    const y0 = Math.max(0, Math.round(y + 0.17 * d));
    const x1 = Math.min(W, Math.ceil(x + 0.88 * d));
    const y1 = Math.min(H, Math.ceil(y + 0.63 * d));
    if (x1 <= x0 || y1 <= y0) return [142, 142];
    const pixels = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    for (let j = y0; j < y1; j += 2) {
      for (let i = x0; i < x1; i += 2) {
        if (Math.abs(i - x) < 0.3 * d) continue;
        const k = ((j - y0) * (x1 - x0) + i - x0) * 4;
        sides[Number(i > x)].push(
          0.299 * pixels[k] + 0.587 * pixels[k + 1] + 0.114 * pixels[k + 2],
        );
      }
    }
    return sides.map((arr) => {
      arr.sort((a, b) => a - b);
      return arr[Math.floor(arr.length * 0.55)] ?? 142;
    });
  }
  async function analyze(img, signal) {
    const scale = Math.min(1, 1900 / Math.max(img.width, img.height));
    const source = surface(img.width * scale, img.height * scale);
    const ctx = source.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, source.width, source.height);
    const result = {
      source,
      filtered: source,
      mask: null,
      face: null,
      notes: [],
    };
    const [vision, cv] = await Promise.allSettled([
      withDeadline((engine ??= createVision()), 60000),
      denoise(source, signal),
    ]);
    signal.throwIfAborted();
    if (vision.status === "fulfilled") {
      try {
        const faces = vision.value.detector.detect(source).detections;
        if (faces.length === 1)
          result.face = locate(faces[0], source.width, source.height);
        if (faces.length > 1)
          result.notes.push("Multiple faces found. Choose a single portrait.");
        result.mask = silhouette(vision.value.segmenter, source);
      } catch (error) {
        console.warn("Portrait analysis unavailable", error);
      }
    } else {
      console.warn("Local models unavailable", vision.reason);
      engine = null;
    }
    if (result.face && result.face.distance < 80)
      result.notes.push(
        "Low face resolution. A closer photo will print more clearly.",
      );
    if (!result.face && !result.notes.length)
      result.notes.push(
        "Face not detected. Adjust framing in Edit or use a clearer portrait.",
      );
    if (cv.status === "fulfilled") result.filtered = cv.value;
    if (result.filtered === source)
      result.notes.push("Noise reduction unavailable.");
    result.light = meter(source, result.face);
    return result;
  }
  function draw(data, W, H, opts) {
    const output = surface(W, H),
      ctx = output.getContext("2d", { willReadFrequently: true });
    const { source, filtered, mask, face } = data;
    const [zoom, panX, panY, rotation] = opts.frame;
    const eye = opts.align && face;
    const angle = (rotation * Math.PI) / 180 - (eye ? eye.angle : 0);
    const cover = Math.max(W / source.width, H / source.height);
    // Eye spacing is a framing guide, not an official size guarantee.
    const target = eye ? Math.min(0.184 * H, 0.284 * W) / eye.distance : cover;
    const scale =
      ((eye ? limit(target, cover * 0.88, cover * 4) : cover) * zoom) / 100;
    const x = eye ? eye.x : source.width / 2,
      y = eye ? eye.y : source.height / 2;
    const tx = W * (0.5 + panX / 100),
      ty = H * ((eye ? 0.43 : 0.5) + panY / 100);
    ctx.imageSmoothingQuality = "high";
    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    ctx.translate(-x, -y);
    ctx.drawImage(opts.auto ? filtered : source, 0, 0);
    if (opts.background && mask) {
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(mask, 0, 0, source.width, source.height);
    }
    ctx.restore();
    if (opts.auto) {
      const image = ctx.getImageData(0, 0, W, H),
        p = image.data;
      const [left, right] = data.light,
        avg = (left + right) / 2;
      const base = limit((150 - avg) * 0.52, -10, 30);
      const balance = eye ? limit((left - right) * 0.35, -16, 16) : 0;
      for (let i = 0; i < p.length; i += 4) {
        if (!p[i + 3]) continue;
        const lum = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
        const weight = Math.min(1, lum / 60, Math.max(0, (247 - lum) / 85));
        const lift =
          (base + balance * limit((((i / 4) % W) - tx) / (0.2 * W), -1, 1)) *
          weight;
        for (let j = 0; j < 3; j++) p[i + j] += lift;
      }
      ctx.putImageData(image, 0, 0);
    }
    return output;
  }
  return { analyze, draw, release };
})();
