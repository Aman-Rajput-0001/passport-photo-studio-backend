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
    const { FilesetResolver, FaceDetector, ImageSegmenter } =
      await import("/vision/tasks.mjs");
    const files = await FilesetResolver.forVisionTasks("/vision/wasm");
    const detector = await FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/studio-assets/models/face.tflite" },
      runningMode: "IMAGE",
      minDetectionConfidence: 0.55,
    });
    const loadMask = (name) =>
      ImageSegmenter.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: "/studio-assets/models/" + name + ".tflite",
        },
        runningMode: "IMAGE",
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
    let fallback;
    return {
      detector,
      fallback: () =>
        (fallback ??= loadMask("multiclass")
          .then((segmenter) => ({ segmenter, basic: false }))
          .catch(async () => ({
            segmenter: await loadMask("selfie"),
            basic: true,
          }))
          .catch((error) => {
            fallback = null;
            throw error;
          })),
    };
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
  function detailedMask(source, signal) {
    signal.throwIfAborted();
    const scale = Math.min(
      512 / Math.min(source.width, source.height),
      768 / Math.max(source.width, source.height),
    );
    const size = (v) => Math.max(32, Math.round((v * scale) / 32) * 32);
    const w = size(source.width),
      h = size(source.height);
    const canvas = surface(w, h),
      ctx = canvas.getContext("2d");
    ctx.drawImage(source, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h);
    return new Promise((resolve, reject) => {
      const worker = new Worker("/studio-assets/matte.js", { type: "module" });
      const timer = setTimeout(fail, 35000);
      function dispose() {
        clearTimeout(timer);
        signal.removeEventListener("abort", fail);
        worker.terminate();
      }
      function fail() {
        dispose();
        reject(Error("Detailed cutout unavailable"));
      }
      signal.addEventListener("abort", fail, { once: true });
      worker.onerror = fail;
      worker.onmessage = ({ data }) => {
        if (!data) return fail();
        dispose();
        const mask = ctx.createImageData(w, h);
        for (let i = 0; i < data.length; i++) mask.data[4 * i + 3] = data[i];
        ctx.putImageData(mask, 0, 0);
        resolve(canvas);
      };
      try {
        worker.postMessage(pixels, [pixels.data.buffer]);
      } catch {
        fail();
      }
    });
  }
  function silhouette({ segmenter, basic }, source) {
    // Six confidence planes at camera resolution can exhaust phone memory.
    const scale = Math.min(1, 900 / Math.max(source.width, source.height));
    const input = surface(source.width * scale, source.height * scale);
    input.getContext("2d").drawImage(source, 0, 0, input.width, input.height);
    const result = segmenter.segment(input);
    try {
      // Multiclass plane zero is the background. Retain all person classes.
      const mask =
          result.confidenceMasks[basic ? result.confidenceMasks.length - 1 : 0],
        data = mask.getAsFloat32Array();
      const output = surface(mask.width, mask.height),
        ctx = output.getContext("2d");
      const pixels = ctx.createImageData(mask.width, mask.height);
      let count = 0;
      for (let i = 0; i < data.length; i++) {
        const v = basic
          ? limit((data[i] - 0.36) / 0.5, 0, 1)
          : limit((1 - data[i] - 0.58) / 0.39, 0, 1);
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
  // Estimate headroom using several adjacent foreground pixels to ignore specks.
  function headHeight(mask, face, source) {
    const { width: w, height: h } = mask;
    const pixels = mask.getContext("2d").getImageData(0, 0, w, h).data;
    const scale = w / source.width;
    const left = Math.max(0, Math.floor((face.x - face.distance) * scale));
    const right = Math.min(w, Math.ceil((face.x + face.distance) * scale));
    for (let y = 0; y < (h * face.y) / source.height; y++) {
      let count = 0;
      for (let x = left; x < right; x++) {
        if (
          pixels[(y * w + x) * 4 + 3] > 127 &&
          ++count > 0.05 * (right - left)
        )
          return face.y - (y * source.height) / h;
      }
    }
    return 0;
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
  async function analyze(img, signal, detailed = true) {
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
    const [vision, cv, matte] = await Promise.allSettled([
      withDeadline((engine ??= createVision()), 60000),
      denoise(source, signal),
      detailed ? detailedMask(source, signal) : Promise.resolve(null),
    ]);
    signal.throwIfAborted();
    result.mask = matte.value || null;
    if (result.mask) result.method = "MODNet";
    if (vision.status === "fulfilled") {
      try {
        const faces = vision.value.detector.detect(source).detections;
        if (faces.length === 1)
          result.face = locate(faces[0], source.width, source.height);
        if (faces.length > 1)
          result.notes.push("Multiple faces found. Choose a single portrait.");
        if (!result.mask) {
          const fallback = await withDeadline(vision.value.fallback(), 45000);
          signal.throwIfAborted();
          result.mask = silhouette(fallback, source);
          result.method = "MediaPipe";
          if (fallback.basic || detailed)
            result.notes.push(
              "Lightweight cutout used. Check edges before printing.",
            );
        }
        if (result.mask && result.face)
          result.headHeight = headHeight(result.mask, result.face, source);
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
    const target = eye
      ? Math.min(
          Math.min(0.16 * H, 0.25 * W) / eye.distance,
          data.headHeight ? (0.325 * H) / data.headHeight : Infinity,
        )
      : cover;
    let scale =
      ((eye ? limit(target, cover * 0.88, cover * 4) : cover) * zoom) / 100;
    const x = eye ? eye.x : source.width / 2,
      y = eye ? eye.y : source.height / 2;
    const tx = W * (0.5 + panX / 100),
      ty =
        H *
        ((eye
          ? data.headHeight
            ? limit(0.085 + (data.headHeight * target) / H, 0.36, 0.41)
            : 0.39
          : 0.5) +
          panY / 100);
    // With the original background, keep every corner inside the source.
    if (
      eye &&
      !(opts.background && mask) &&
      zoom === 100 &&
      !panX &&
      !panY &&
      !rotation
    ) {
      const c = Math.cos(angle),
        s = Math.sin(angle);
      for (const u of [-tx, W - tx])
        for (const v of [-ty, H - ty]) {
          const dx = u * c + v * s,
            dy = -u * s + v * c;
          const required = Math.max(
            dx / Math.max(1, source.width - x),
            -dx / Math.max(1, x),
            dy / Math.max(1, source.height - y),
            -dy / Math.max(1, y),
          );
          scale = Math.max(scale, Math.min(required, cover * 4));
        }
    }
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
    if (opts.background && mask && eye) {
      // Neutralize reflected background colour in a narrow band of hair.
      const edge = ctx.getImageData(0, 0, W, H),
        p = edge.data;
      const r = Math.max(2, Math.round(H * 0.016));
      for (let y = 0; y < Math.min(H, ty); y++) {
        for (let x = 0; x < W; x++) {
          const i = 4 * (y * W + x);
          if (
            !p[i + 3] ||
            x < r ||
            x >= W - r ||
            y < r ||
            Math.min(p[i - 4 * r + 3], p[i + 4 * r + 3], p[i - 4 * r * W + 3]) >
              245
          )
            continue;
          const luma = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
          const amount =
            limit((165 - luma) / 70, 0, 0.8) *
            limit((ty + 0.035 * H - y) / (0.075 * H), 0, 1);
          for (let j = 0; j < 3; j++) p[i + j] += (luma - p[i + j]) * amount;
        }
      }
      ctx.putImageData(edge, 0, 0);
    }
    if (opts.auto) {
      const image = ctx.getImageData(0, 0, W, H),
        p = image.data;
      const [left, right] = data.light,
        avg = (left + right) / 2;
      const base = limit((160 - avg) * 0.42, -12, 32);
      const soft = surface(W, H).getContext("2d");
      soft.filter = "blur(" + Math.max(3, Math.round(H * 0.034)) + "px)";
      soft.drawImage(output, 0, 0);
      const blurred = soft.getImageData(0, 0, W, H).data;
      const balance = eye ? limit((left - right) * 0.48, -18, 18) : 0;
      for (let i = 0; i < p.length; i += 4) {
        if (!p[i + 3]) continue;
        const lum = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
        const weight = Math.min(1, lum / 60, Math.max(0, (247 - lum) / 85));
        const local =
          0.299 * blurred[i] + 0.587 * blurred[i + 1] + 0.114 * blurred[i + 2];
        const detail = limit((lum - local) * 0.15, -7, 7);
        const fill = limit((155 - local) * 0.24, -12, 24);
        const shadow = 10 * Math.max(0, 1 - Math.abs(lum - 96) / 96);
        // Feather fill light over the face, preserving texture and highlight detail.
        const px = (i / 4) % W,
          py = Math.floor(i / 4 / W);
        const radius = eye ? eye.distance * scale : 1;
        const faceWeight = eye
          ? limit(
              1.65 -
                ((px - tx) / (1.13 * radius)) ** 2 -
                ((py - ty - 0.32 * radius) / (1.47 * radius)) ** 2,
              0,
              1,
            )
          : 0;
        const diffuse =
          faceWeight *
          limit((190 - local) * 0.29, 0, 25) *
          Math.min(1, lum / 80, (255 - lum) / 80);
        const midtone =
          faceWeight *
          limit((avg - 155) / 60, 0, 1) *
          limit((165 - lum) * 0.24, -6, 18) *
          Math.min(1, lum / 62);
        const lift =
          midtone +
          diffuse +
          shadow +
          detail +
          fill * Math.min(1, lum / 55) +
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
