// One inference per module worker. Terminating it releases the model heap.
import * as ort from "/vision/ort/ort.wasm.min.mjs";
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("/vision/ort/", self.location.origin).href;
self.onmessage = async ({ data: { width, height, data } }) => {
  try {
    const session = await ort.InferenceSession.create(
      "/studio-assets/models/modnet.onnx",
      { executionProviders: ["wasm"] },
    );
    const plane = width * height;
    const values = new Float32Array(plane * 3);
    for (let i = 0; i < plane; i++) {
      for (let channel = 0; channel < 3; channel++)
        values[channel * plane + i] = data[4 * i + channel] / 127.5 - 1;
    }
    const input = new ort.Tensor("float32", values, [1, 3, height, width]);
    const outputs = await session.run({ [session.inputNames[0]]: input });
    const matte = outputs[session.outputNames[0]].data;
    if (matte.length !== plane) throw Error("Bad mask dimensions");
    const alpha = new Uint8ClampedArray(plane);
    let count = 0;
    for (let i = 0; i < plane; i++) {
      alpha[i] = (255 * (matte[i] - 0.41)) / 0.52;
      if (alpha[i] > 127) count++;
    }
    if (count < plane * 0.012 || count > plane * 0.995)
      throw Error("Unusable mask");
    self.postMessage(alpha, [alpha.buffer]);
  } catch (error) {
    console.warn("Detailed cutout unavailable", error.message);
    self.postMessage(null);
  }
};
