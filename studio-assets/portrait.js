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
    let selfie;
    return {
      detector,
      fallback: () =>
        (selfie ??= ImageSegmenter.createFromOptions(files, {
          baseOptions: {
            modelAssetPath: "/studio-assets/models/selfie.tflite",
          },
          runningMode: "IMAGE",
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        }).catch((error) => {
          selfie = null;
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
  // Search overlapping regions at native image coordinates. A small face in
  // a group or a landscape shot can disappear in a single detector resize.
  async function findFaces(detector, img, signal) {
    const side = 256,
      sample = surface(side, side);
    const ctx = sample.getContext("2d", { willReadFrequently: true });
    const W = img.width,
      H = img.height,
      long = Math.max(W, H),
      short = Math.min(W, H);
    // Search a reduced copy, then sample the crop from the original.
    const factor = Math.min(1, 1600 / long);
    const probe = surface(W * factor, H * factor);
    probe.getContext("2d").drawImage(img, 0, 0, probe.width, probe.height);
    const found = [];
    let attempts = 0;
    function scan(cx, cy, size, angle) {
      const s = side / size;
      ctx.resetTransform();
      ctx.fillStyle = "#888";
      ctx.fillRect(0, 0, side, side);
      ctx.translate(side / 2, side / 2);
      ctx.scale(s, s);
      ctx.rotate(-angle);
      ctx.translate(-cx, -cy);
      const inverse = ctx.getTransform().inverse();
      ctx.drawImage(probe, 0, 0, W, H);
      const hits = [];
      for (const det of detector.detect(sample).detections) {
        const [l, r, nose, mouth] = det.keypoints.map((p) =>
          inverse.transformPoint({ x: p.x * side, y: p.y * side }),
        );
        const d = Math.hypot(r.x - l.x, r.y - l.y),
          x = (l.x + r.x) / 2,
          y = (l.y + r.y) / 2;
        const roll = Math.atan2(r.y - l.y, r.x - l.x);
        const down =
          ((mouth.y - y) * (r.x - l.x) - (mouth.x - x) * (r.y - l.y)) / (d * d);
        const yaw =
          Math.abs((nose.x - x) * (r.x - l.x) + (nose.y - y) * (r.y - l.y)) /
          (d * d);
        if (!(
          d >= 8 &&
          x > 0 &&
          x < W &&
          y > 0 &&
          y < H &&
          down > 0.35 &&
          down < 2 &&
          yaw < 0.85
        ))
          continue;
        hits.push({
          x,
          y,
          distance: d,
          angle: roll,
          yaw,
          score: det.categories[0].score,
        });
      }
      return hits;
    }
    function include(hit) {
      const index = found.findIndex(
        (f) =>
          Math.hypot(f.x - hit.x, f.y - hit.y) <
          Math.max(f.distance, hit.distance),
      );
      if (index < 0) found.push(hit);
      else if (found[index].score < hit.score) found[index] = hit;
    }
    // Rotate the search window rather than the original camera file.
    for (const size of [
      long,
      Math.min(long * 0.53, short),
      Math.min(long * 0.26, short * 0.7),
    ]) {
      const nx = Math.min(
        8,
        Math.ceil(Math.max(0, W - size) / (size * 0.62)) + 1,
      );
      const ny = Math.min(
        8,
        Math.ceil(Math.max(0, H - size) / (size * 0.62)) + 1,
      );
      for (const rotation of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
        for (let j = 0; j < ny; j++)
          for (let i = 0; i < nx; i++) {
            if (++attempts % 8 === 0) {
              await new Promise((resolve) => setTimeout(resolve, 0));
              signal.throwIfAborted();
            }
            const x = nx === 1 ? W / 2 : size / 2 + (i * (W - size)) / (nx - 1);
            const y = ny === 1 ? H / 2 : size / 2 + (j * (H - size)) / (ny - 1);
            for (const hit of scan(x, y, size, rotation)) include(hit);
            if (found.length > 1) return found;
          }
        if (found.length) break;
      }
      if (found.length) break;
    }
    if (found.length !== 1) return found;
    const f = found[0];
    // A beard can look like hair to the detector. Compare both orientations
    // around the same face before choosing a direction.
    function refine(angle, offset) {
      const near = [];
      for (const m of [5, 6.5, 8]) {
        for (const hit of scan(
          f.x - Math.sin(angle) * offset * f.distance,
          f.y + Math.cos(angle) * offset * f.distance,
          m * f.distance,
          angle,
        )) {
          if (
            Math.hypot(hit.x - f.x, hit.y - f.y) < f.distance * 1.55 &&
            Math.cos(hit.angle - angle) > 0.7
          )
            near.push(hit);
        }
      }
      return near;
    }
    const forward = refine(f.angle, 0.4);
    const reverse = refine(f.angle + Math.PI, -0.4);
    const score = (hits) => hits.reduce((v, h) => v + h.score, 0);
    const near = score(reverse) > score(forward) ? reverse : forward;
    if (near.length < 2) return f.score < 0.7 ? [] : found;
    const mean = (fn) => near.reduce((v, h) => v + fn(h), 0) / near.length;
    return [
      {
        x: mean((h) => h.x),
        y: mean((h) => h.y),
        distance: mean((h) => h.distance),
        yaw: mean((h) => h.yaw),
        angle: Math.atan2(
          mean((h) => Math.sin(h.angle)),
          mean((h) => Math.cos(h.angle)),
        ),
      },
    ];
  }

  // Cut a high-resolution working area before resizing or segmenting. Preserve
  // enough room for shoulders and manual adjustments on either side.
  function workingImage(img, face) {
    const turn = face ? Math.round(face.angle / (Math.PI / 2)) : 0;
    const swap = Math.abs(turn) % 2;
    const W = swap ? img.height : img.width,
      H = swap ? img.width : img.height;
    const matrix = new DOMMatrix()
      .translate(W / 2, H / 2)
      .rotate(-turn * 90)
      .translate(-img.width / 2, -img.height / 2);
    const center = face && matrix.transformPoint(face);
    const d = face?.distance;
    const width = face ? Math.min(W, Math.ceil(8 * d)) : W,
      height = face ? Math.min(H, Math.ceil(9 * d)) : H;
    const left = face
      ? limit(Math.round(center.x - width / 2), 0, W - width)
      : 0;
    const top = face
      ? limit(Math.round(center.y - 0.4 * height), 0, H - height)
      : 0;
    const scale = Math.min(1, 1900 / Math.max(width, height));
    const source = surface(width * scale, height * scale);
    const ctx = source.getContext("2d", { willReadFrequently: true });
    ctx.scale(source.width / width, source.height / height);
    ctx.translate(-left, -top);
    ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    ctx.drawImage(img, 0, 0);
    ctx.resetTransform();
    return {
      source,
      face: face
        ? {
            ...face,
            x: (center.x - left) * scale,
            y: (center.y - top) * scale,
            angle: face.angle - (turn * Math.PI) / 2,
            distance: d * scale,
          }
        : null,
    };
  }
  function silhouette(segmenter, source) {
    const scale = Math.min(1, 900 / Math.max(source.width, source.height));
    const input = surface(source.width * scale, source.height * scale);
    input.getContext("2d").drawImage(source, 0, 0, input.width, input.height);
    const result = segmenter.segment(input);
    try {
      const mask = result.confidenceMasks.at(-1),
        data = mask.getAsFloat32Array();
      const output = surface(mask.width, mask.height),
        ctx = output.getContext("2d");
      const pixels = ctx.createImageData(mask.width, mask.height);
      let count = 0;
      for (let i = 0; i < data.length; i++) {
        const v = limit((data[i] - 0.36) / 0.5, 0, 1);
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
  async function analyze(img, signal, cloud = false) {
    let faces = [],
      vision;
    try {
      vision = await withDeadline((engine ??= createVision()), 60000);
      faces = await findFaces(vision.detector, img, signal);
    } catch (error) {
      signal.throwIfAborted();
      console.warn("Face search unavailable", error);
      if (!vision) engine = null;
    }
    signal.throwIfAborted();
    const { source, face } = workingImage(
      img,
      faces.length === 1 ? faces[0] : null,
    );
    const result = {
      source,
      filtered: source,
      mask: null,
      face,
      notes: [],
    };
    if (cloud) {
      if (!face)
        throw Error("Could not frame the edited face. Local photo retained.");
      result.light = meter(source, face);
      return result;
    }
    const [cv] = await Promise.allSettled([denoise(source, signal)]);
    signal.throwIfAborted();
    if (vision) {
      try {
        if (faces.length > 1)
          result.notes.push("Multiple faces found. Choose a single portrait.");
        if (faces.length === 1) {
          const fallback = await withDeadline(vision.fallback(), 45000);
          signal.throwIfAborted();
          result.mask = silhouette(fallback, source);
          result.method = "MediaPipe";
        }
        if (result.mask && result.face)
          result.headHeight = headHeight(result.mask, result.face, source);
      } catch (error) {
        console.warn("Portrait analysis unavailable", error);
      }
    }
    if (face?.yaw > 0.32)
      result.notes.push(
        "Face the camera straight on for a better ID photo. Check both eyes before printing.",
      );
    if (result.face && result.face.distance < 80)
      result.notes.push(
        "Low face resolution. A closer photo will print more clearly.",
      );
    if (!result.face && faces.length < 2)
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
          data.headHeight
            ? (0.325 * H) / Math.min(data.headHeight, eye.distance * 2.35)
            : Infinity,
        )
      : cover;
    let scale =
      ((eye ? limit(target, cover * 0.72, cover * 12) : cover) * zoom) / 100;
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
          scale = Math.max(scale, Math.min(required, target * 1.12));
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
