// The OpenCV build uses dynamic bindings. Keep them in a dedicated worker
// with no DOM access and no network connections. Messages contain pixels only.
importScripts("/vision/opencv.js");
self.onmessage = async ({ data }) => {
  const mats = [];
  const keep = (m) => {
    mats.push(m);
    return m;
  };
  try {
    const cv = await self.cv;
    const rgba = keep(cv.matFromImageData(data)),
      rgb = keep(new cv.Mat()),
      smooth = keep(new cv.Mat());
    cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
    cv.bilateralFilter(rgb, smooth, 5, 18, 3, cv.BORDER_DEFAULT);
    cv.addWeighted(rgb, 0.45, smooth, 0.55, 0, rgb);
    cv.cvtColor(rgb, rgba, cv.COLOR_RGB2RGBA);
    const image = new ImageData(
      new Uint8ClampedArray(rgba.data),
      data.width,
      data.height,
    );
    self.postMessage(image, [image.data.buffer]);
  } catch (error) {
    console.warn("Filter failed", String(error));
    self.postMessage(null);
  } finally {
    for (const mat of mats) mat.delete();
  }
};
