let n = 2,
  w = 35,
  h = 45,
  q = 8,
  bg = "#ffffff",
  removeBg = true,
  auto = true,
  vals = [0, 0, 0, 16],
  maintenance = false,
  page = 1;
let settings = JSON.parse(decodeURIComponent(document.body.dataset.settings)),
  limits = settings.controls;
const banners = document.createElement("section");
banners.className = "broadcasts";
topbar.after(banners);
function broadcast() {
  banners.replaceChildren();
  const items = [...(settings.announcements || [])];
  if (settings.message && !settings.maintenance)
    items.unshift({ message: settings.message, kind: "Studio" });
  for (const item of items) {
    try {
      if (item.dismissible && localStorage.getItem("dismiss-" + item.id))
        continue;
    } catch {}
    const line = document.createElement("div");
    line.className = item.kind === "Warning" ? "warning" : "note";
    line.textContent = item.kind + " · " + item.message;
    if (item.dismissible) {
      const button = document.createElement("button");
      button.textContent = "Dismiss";
      button.className = "flat";
      button.onclick = () => {
        try {
          localStorage.setItem("dismiss-" + item.id, "1");
        } catch {}
        line.remove();
      };
      line.append(button);
    }
    banners.append(line);
  }
}
function track(data) {
  const body = {
    id: crypto.randomUUID(),
    width: w,
    height: h,
    device: matchMedia("(pointer:coarse)").matches ? "Mobile" : "Desktop",
    ...data,
  };
  api("activity", body).catch((error) => {
    if (error.status === 401) {
      resetPhoto();
      location.reload();
    }
  });
}
function setup() {
  return (
    '<h2>Photo size</h2><div class="duo">' +
    [
      [35, 45, "Passport"],
      [50, 50, "Square ID"],
      [30, 40, "Visa"],
      [25, 35, "Small ID"],
      [40, 50, "Large ID"],
      [0, 0, "Custom"],
    ]
      .filter(([x]) => x || limits.custom)
      .map(([x, y, t]) =>
        B(
          '<i style="' +
            (x == y ? "height:24px" : "") +
            '"></i><span>' +
            t +
            hint(x ? x + " × " + y + " mm" : "Set size") +
            "</span>",
          x ? "preset:" + x + "," + y : "custom",
          "choice " + ((custom ? !x : w == x && h == y) ? "on" : ""),
        ),
      )
      .join("") +
    "</div>" +
    (custom
      ? '<div class="duo">' +
        ["Width", "Height"]
          .map(
            (s, i) =>
              "<label>" +
              s +
              " (mm)<input type=number min=10 max=" +
              (i ? 140 : 100) +
              ' value="' +
              (i ? h : w) +
              '" step="0.1" data-dimension="' +
              i +
              '"></label>',
          )
          .join("") +
        "</div>"
      : "") +
    (limits.background && !localCopy
      ? row("<b>Replace background</b>", toggle("removeBg"), "line")
      : "") +
    (removeBg && !localCopy
      ? '<div class="swatches">' +
        ["#ffffff", "#a9cdea", "#f3f3f3", "#e8eef5"]
          .map((c, i) =>
            B("", "swatch", bg == c ? "selected" : "").replace(
              "<button",
              '<button aria-label="' +
                ["White", "Blue", "Grey", "Pale blue"][i] +
                '" title="' +
                c +
                '" style="background:' +
                c +
                '"',
            ),
          )
          .join("") +
        '<input type=color aria-label="Custom background" value="' +
        bg +
        '" data-background>' +
        hint(bg.toUpperCase()) +
        "</div>"
      : "") +
    (limits.clarity && !localCopy
      ? row(
          "<b>Studio lighting</b>" +
            hint("Balance facial shadows and sharpen detail"),
          toggle("auto"),
          "line",
        )
      : "") +
    (n === 4 ? enhancement() : "") +
    (n == 2
      ? B("↑　Choose photo", "pick", "primary wide")
      : mainBtn("Preview " + q + " copies　→", 6) + go("Edit photo", 5))
  );
}
let custom = false;
function enhancement() {
  if (localCopy) return B("Restore local photo", "restore", "selected");
  if (!gemini || !limits.background)
    return hint("Cloud removal and lighting unavailable. Using device tools.");
  if (!subject.face)
    return hint("Choose a single clear face for cloud editing.");
  return B("PhotoRoom cutout + Gemini lighting", "enhance", "flat purple");
}
function edit() {
  return (
    row("<h2>Adjust photo</h2>", B("Reset", "resetEdits", "flat purple")) +
    ["Brightness", "Contrast", "Colour", "Sharpness"]
      .map(
        (t, i) =>
          "<label>" +
          row(t, "<output>" + vals[i] + "</output>") +
          '<input type="range" min="' +
          [-30, -20, -20, 0][i] +
          '" max="' +
          [30, 20, 20, 40][i] +
          '" value="' +
          vals[i] +
          '" data-edit="' +
          i +
          '"></label>',
      )
      .join("") +
    framing() +
    enhancement() +
    mainBtn("Preview A4 sheet　→", 6)
  );
}
function quantity(x) {
  q = Math.max(1, Math.min(limits.maxCopies, Math.round(x) || 1));
  page = 1;
  render();
}
function updateCopies(input) {
  app.classList.remove("enter");
  q = Math.max(1, Math.min(limits.maxCopies, Math.round(+input.value) || 1));
  page = 1;
  const temp = document.createElement("div");
  temp.innerHTML = studio();
  document.querySelector(".stage").replaceWith(temp.querySelector(".stage"));
  document.querySelector(".qty").replaceWith(temp.querySelector(".qty"));
  const count = document.querySelectorAll(".panel .row b");
  if (count.length > 1)
    count[1].textContent =
      temp.querySelectorAll(".panel .row b")[1].textContent;
  paintPreview();
}
const saveControl = () =>
  B("Save to History", "savePhoto", "wide") +
  hint(
    "Keep this finished photo in your private studio history until you delete it. Your original is not saved.",
  );
function studio() {
  let max = Math.floor(193 / (w + 3)) * Math.floor(282 / (h + 5)),
    total = Math.ceil(q / max),
    dim = w + " × " + h + " mm",
    sheet = n == 6,
    first = n == 2;
  let visual = first
    ? '<div class="frame">' +
      photo() +
      '<span class="pill tag">300 DPI</span></div>'
    : sheet
      ? '<div class="paper"><div class="sheet">' +
        preview("width:" + w / 2.1 + "cqw;height:" + h / 2.1 + "cqw").repeat(
          Math.min(max, q - (page - 1) * max),
        ) +
        "</div></div>"
      : '<div class="portrait" style="aspect-ratio:' +
        w +
        "/" +
        h +
        ";width:min(74%," +
        Math.min(300, (350 * w) / h) +
        'px)">' +
        preview() +
        "</div>";
  let foot = first
    ? '<div class="centered"><h2>Drop your photo here</h2><p>JPG, PNG or WebP · Up to ' +
      limits.maxMB +
      " MB</p></div>"
    : sheet
      ? '<div class="center">' +
        (page > 1 ? B("←", "prev") : "") +
        "Page " +
        page +
        " of " +
        total +
        (page < total ? B("→", "next") : "") +
        "</div>"
      : B("↺　Change photo", "pick");
  let side = sheet
    ? '<h2>How many copies?</h2><div class="qty">' +
      [4, 6, 8, 12, 16]
        .filter((x) => x <= limits.maxCopies)
        .map((x) => B(x, "copies:" + x, q == x ? "selected" : ""))
        .join("") +
      "</div>" +
      row(
        B("−", "minus"),
        '<input aria-label="Copies" type=number min=1 max="' +
          limits.maxCopies +
          '" style="width:45%;text-align:center" value="' +
          q +
          '" data-copies>' +
          B("+", "plus"),
      ) +
      row("Photo size", "<b>" + dim + "</b>", "line") +
      row("A4 sheets", "<b>" + total + "</b>") +
      row("File type", "<b>Word (.docx)</b>") +
      '<div class="note"><b>Print at 100% scale</b><br>Turn off “Fit to page” to keep the exact photo size.</div>' +
      (limits.download
        ? B("↓　Download Word file", "download", "primary wide")
        : "Word downloads are paused.") +
      saveControl()
    : n == 5
      ? edit()
      : setup();
  return (
    title(
      first
        ? 'Make passport photos<span class="purple">.</span>'
        : sheet
          ? "Check your print sheet."
          : n == 5
            ? "Fine-tune your photo."
            : "Check your photo.",
      first
        ? "Choose a portrait, set the size and get a print-ready Word file."
        : sheet
          ? "Review the size and number of copies before downloading."
          : "Check the framing and background before printing.",
    ) +
    (warning ? '<p class="warning">' + esc(warning) + "</p>" : "") +
    '<div class="layout"><section class="stage">' +
    row(
      '<span class="micro">' +
        (first
          ? "01 / Portrait"
          : sheet
            ? "A4 / 210 × 297 mm"
            : "Photo preview") +
        "</span>",
      '<span class="pill">' + dim + "</span>",
      "wide",
    ) +
    '<div class="art" ' +
    (first ? 'style="cursor:pointer" data-action="pick"' : "") +
    ">" +
    visual +
    "</div>" +
    foot +
    (first ? B("↑　Choose photo", "pick", "primary mobile") : "") +
    '</section><section class="panel stack">' +
    side +
    "</section></div>"
  );
}
const MM_TO_EMU = 36000;
const MM_TO_TWIP = 56.69291338582677;
const DPI = 300;

let frame = [100, 0, 0, 0],
  align = true,
  gemini = false,
  localCopy = null;
// Reuse the print raster across navigation and copy-count changes.
let rasterKey, rasterSubject, thumbnail, previewFrame, settleTimer;
function printPhoto() {
  const key = [w, h, auto, align, removeBg, bg, ...frame, ...vals].join(",");
  if (!canvas || rasterSubject !== subject || key !== rasterKey) {
    canvas = processPhoto();
    rasterSubject = subject;
    rasterKey = key;
    thumbnail = null;
  }
  return canvas;
}
function processPhoto(maxSide = Infinity) {
  const scale = Math.min(DPI, (maxSide * 25.4) / Math.max(w, h));
  const pxW = Math.round((w * scale) / 25.4),
    pxH = Math.round((h * scale) / 25.4);
  const out = Portrait.draw(subject, pxW, pxH, {
    auto: auto && !localCopy,
    align,
    background: removeBg,
    frame,
  });
  const ctx = out.getContext("2d", { willReadFrequently: true });
  manualEdits(ctx, pxW, pxH);
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = removeBg && subject.mask ? bg : "#fff";
  ctx.fillRect(0, 0, pxW, pxH);
  return out;
}
function manualEdits(ctx, w, h) {
  const [brightness, contrast, saturation, sharpness] = vals;
  const adjustColor = brightness || contrast || saturation;
  if (!adjustColor && !sharpness) return;
  const image = ctx.getImageData(0, 0, w, h);
  const p = image.data;
  if (adjustColor) {
    const factor = 1 + contrast / 100;
    const color = 1 + saturation / 100;
    for (let i = 0; i < p.length; i += 4) {
      const lum = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
      const delta = (lum - 128) * factor;
      for (let j = i; j < i + 3; j++)
        p[j] = (p[j] - lum) * color + delta + 128 + brightness;
    }
  }
  if (sharpness) {
    // The four diagonal coefficients are zero. Keep alpha and edges intact.
    const src = p.slice();
    const amount = sharpness / 100,
      stride = w * 4;
    for (let y = 1; y < h - 1; y++) {
      const end = (y + 1) * stride - 4;
      for (let i = y * stride + 4; i < end; i += 4) {
        for (let j = i; j < i + 3; j++) {
          const sum =
            5 * src[j] -
            src[j - stride] -
            src[j - 4] -
            src[j + 4] -
            src[j + stride];
          p[j] = src[j] * (1 - amount) + sum * amount;
        }
      }
    }
  }
  ctx.putImageData(image, 0, 0);
}

function mmEmu(mm) {
  return Math.round(mm * MM_TO_EMU);
}
function mmTwip(mm) {
  return Math.round(mm * MM_TO_TWIP);
}

async function buildDocx(
  imageArrayBuffer,
  quantity,
  photoWidthMm,
  photoHeightMm,
) {
  const pageWmm = 210,
    pageHmm = 297;
  const marginXmm = 10,
    marginYmm = 10,
    gapXmm = 3,
    gapYmm = 5;
  const availWmm = pageWmm - 2 * marginXmm;
  const availHmm = pageHmm - 2 * marginYmm;
  const cols = Math.max(
    1,
    Math.floor((availWmm + gapXmm) / (photoWidthMm + gapXmm)),
  );
  const rows = Math.max(
    1,
    Math.floor((availHmm + gapYmm) / (photoHeightMm + gapYmm)),
  );
  const perPage = cols * rows;

  let drawingsXml = "";
  let docPrId = 100;

  for (let i = 0; i < quantity; i++) {
    const pageIndex = Math.floor(i / perPage);
    const posOnPage = i % perPage;
    const col = posOnPage % cols;
    const row = Math.floor(posOnPage / cols);
    const xMM = marginXmm + col * (photoWidthMm + gapXmm);
    const yMM = marginYmm + row * (photoHeightMm + gapYmm);
    const isFirstOnPage = posOnPage === 0;
    const pageBreakXml =
      isFirstOnPage && pageIndex > 0
        ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
        : "";
    docPrId++;

    drawingsXml +=
      `${pageBreakXml}<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="1" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:noProof/></w:rPr><w:drawing>` +
      `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${251658240 + docPrId}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">` +
      `<wp:simplePos x="0" y="0"/>` +
      `<wp:positionH relativeFrom="page"><wp:posOffset>${mmEmu(xMM)}</wp:posOffset></wp:positionH>` +
      `<wp:positionV relativeFrom="page"><wp:posOffset>${mmEmu(yMM)}</wp:posOffset></wp:positionV>` +
      `<wp:extent cx="${mmEmu(photoWidthMm)}" cy="${mmEmu(photoHeightMm)}"/>` +
      `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `<wp:wrapNone/>` +
      `<wp:docPr id="${docPrId}" name="Photo ${docPrId}"/>` +
      `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
      `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:nvPicPr><pic:cNvPr id="0" name="Photo ${docPrId}"/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr bwMode="auto"><a:xfrm><a:off x="0" y="0"/><a:ext cx="${mmEmu(photoWidthMm)}" cy="${mmEmu(photoHeightMm)}"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
      `<a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:prstDash val="solid"/></a:ln></pic:spPr>` +
      `</pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>`;
  }

  const totalPages = Math.max(1, Math.ceil(quantity / perPage));

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14 wp14">
<w:body>
${drawingsXml}
<w:sectPr>
<w:pgSz w:w="${mmTwip(pageWmm)}" w:h="${mmTwip(pageHmm)}"/>
<w:pgMar w:top="${mmTwip(marginYmm)}" w:right="${mmTwip(marginXmm)}" w:bottom="${mmTwip(marginYmm)}" w:left="${mmTwip(marginXmm)}" w:header="0" w:footer="0" w:gutter="0"/>
</w:sectPr>
</w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
</w:styles>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>Passport Photo Sheet</dc:title>
</cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
<Application>Passport Photo Studio</Application>
<Pages>${totalPages}</Pages>
</Properties>`;

  if (!window.JSZip) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/studio-assets/jszip.min.js";
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }
  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypesXml);
  zip.folder("_rels").file(".rels", rootRelsXml);
  const wordFolder = zip.folder("word");
  wordFolder.file("document.xml", documentXml);
  wordFolder.file("styles.xml", stylesXml);
  wordFolder.folder("_rels").file("document.xml.rels", docRelsXml);
  wordFolder.folder("media").file("image1.png", imageArrayBuffer);
  const docProps = zip.folder("docProps");
  docProps.file("core.xml", coreXml);
  docProps.file("app.xml", appXml);

  return {
    blob: await zip.generateAsync({
      type: "blob",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }),
    cols,
    rows,
    perPage,
    totalPages,
  };
}

let user, original, subject, canvas, job;
let warning = "",
  failure = "",
  busy = "",
  statusMessage = "",
  previous = 2;
const picker = document.getElementById("picker");

function switchValue(k) {
  return k === "auto" ? auto : k === "align" ? align : removeBg;
}
function flip(k) {
  if (k === "auto") auto = !auto;
  else if (k === "align") align = !align;
  else removeBg = !removeBg;
  render();
  app.querySelector('.switch[name="' + k + '"]')?.classList.add("switched");
}
function show(i) {
  if (!user && i > 1 && i !== 9) i = 0;
  if ([4, 5, 6].includes(i) && !subject) i = 2;
  const entering = n !== i || !app.hasChildNodes();
  n = i;
  page = 1;
  notify("");
  render(entering);
  window.scrollTo(0, 0);
}
function resetPhoto() {
  picker.value = "";
  stopPreview();
  rasterSubject = thumbnail = null;
  original = subject = localCopy = canvas = null;
  frame = [100, 0, 0, 0];
  align = true;

  warning = "";
  vals = [0, 0, 0, 16];
}
async function signOut() {
  clearHistoryView();
  app.replaceChildren();
  job?.abort();
  Portrait.release();
  resetPhoto();
  try {
    await api("auth/logout", {});
    location.replace("/");
  } catch {
    show(maintenance ? 9 : 2);
    notify("Could not sign out. Retry before leaving this device.");
  }
}
async function checkSession() {
  try {
    const data = await api("auth/me");
    user = data;
    if (data.settings) applyState(data.settings);
    if (maintenance) return false;
    return true;
  } catch (error) {
    if (error.status === 401) {
      resetPhoto();
      location.reload();
    } else notify("Could not verify your session. Retry.");
    return false;
  }
}
function pick() {
  picker.value = "";
  picker.click();
}
picker.onchange = () => {
  if (picker.files[0]) prepare(picker.files[0]);
};
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  document.querySelector(".stage")?.classList.add("drag");
});
window.addEventListener("dragleave", () =>
  document.querySelector(".stage")?.classList.remove("drag"),
);
window.addEventListener("drop", (e) => {
  e.preventDefault();
  document.querySelector(".stage")?.classList.remove("drag");
  if (
    user &&
    !app.inert &&
    [2, 4, 5, 6].includes(n) &&
    e.dataTransfer.files.length
  )
    prepare(e.dataTransfer.files[0]);
});
async function decode(blob) {
  const url = URL.createObjectURL(blob),
    img = new Image();
  try {
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error(
      "This image could not be opened. Choose a different JPG, PNG or WebP.",
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
function cancel() {
  job?.abort();
  job = null;
  show(previous);
}

function restoreLocal() {
  subject = localCopy;
  localCopy = null;
  show(5);
}
async function prepare(file, ai = false) {
  if (!(await checkSession())) return;
  if (job || maintenance) return;
  let code, processing;
  if (ai) {
    if (
      !gemini ||
      !limits.background ||
      !subject?.face ||
      !confirm(
        "Send the framed portrait to PhotoRoom, then send only its white-background cutout to Google Gemini for lighting and texture? This uses API credits. Review facial details before printing.",
      )
    )
      return;
    code = prompt("Enter the studio access code");
    if (!code) return;
  }
  previous = subject ? (n === 8 ? 4 : n) : 2;
  const started = performance.now(),
    input = file;
  const record = (status) =>
    track({
      kind: "job",
      status,
      mode: ai
        ? processing === "photoroom-gemini"
          ? "Gemini"
          : "PhotoRoom"
        : "local",
      bytes: Math.min(input.size, 2147483647),
      format: ["image/jpeg", "image/png", "image/webp"].includes(input.type)
        ? input.type
        : "other",
      background: ai ? "#ffffff" : removeBg ? bg : "original",
      duration: Math.round(performance.now() - started),
    });
  const task = (job = new AbortController());
  busy = ai
    ? "Removing background, then editing with Gemini…"
    : "Framing and lighting…";
  show(3);
  try {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      throw Error("Choose a JPG, PNG or WebP image.");
    if (file.size > limits.maxMB * 1024 * 1024)
      throw Error("This file exceeds " + limits.maxMB + " MB.");
    if (ai) {
      const form = new FormData();
      const portrait = await new Promise((resolve) =>
        subject.source.toBlob(resolve, "image/jpeg", 0.96),
      );
      if (!portrait) throw Error("Unable to prepare the portrait.");
      form.append("image", portrait, "portrait.jpg");
      const edited = await api(
        "ai-enhance",
        form,
        { "X-Studio-Code": code },
        AbortSignal.any([task.signal, AbortSignal.timeout(105000)]),
      );
      file = edited.blob;
      processing = edited.processing;
    }
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const head = String.fromCharCode(...bytes);
    const valid =
      file.type === "image/png"
        ? head.startsWith("\x89PNG\r\n\x1a\n")
        : file.type === "image/jpeg"
          ? head.startsWith("\xff\xd8\xff")
          : head.startsWith("RIFF") && head.slice(8) === "WEBP";
    if (!valid) throw Error("Image contents do not match the file type.");
    const image = await decode(file);
    if (
      image.width * image.height > 50000000 ||
      Math.min(image.width, image.height) < 48
    )
      throw Error(
        "Choose an image between 48 pixels per side and 50 megapixels.",
      );
    task.signal.throwIfAborted();
    const result = await Portrait.analyze(image, task.signal, ai);
    task.signal.throwIfAborted();
    if (ai) {
      if (!result.face)
        throw Error(
          "Cloud result could not be framed safely. Local photo retained.",
        );
      result.processing = processing;
      localCopy = localCopy || subject;
    } else {
      resetPhoto();
      original = file;
    }
    subject = result;
    record("completed");
    show(ai || !result.face ? 5 : 4);
  } catch (error) {
    if (task.signal.aborted) return;
    record("failed");
    if (ai) {
      show(previous);
      notify(error.message || "Gemini unavailable. Your local photo is safe.");
      return;
    }
    failure = error.message;
    show(8);
  } finally {
    if (job === task) job = null;
  }
}
function framing() {
  return (
    '<details class="crop" ' +
    (!subject.face ? "open" : "") +
    "><summary>Framing & rotation</summary>" +
    (subject.face ? row("<b>Auto-align eyes</b>", toggle("align")) : "") +
    ["Zoom %", "Horizontal", "Vertical", "Rotation °"]
      .map(
        (label, i) =>
          "<label>" +
          row(label, "<output>" + frame[i] + "</output>") +
          '<input aria-label="' +
          label +
          '" type="range" min="' +
          [60, -200, -200, -180][i] +
          '" max="' +
          [800, 200, 200, 180][i] +
          '" step="' +
          (i === 3 ? 0.5 : 1) +
          '" value="' +
          frame[i] +
          '" data-frame="' +
          i +
          '"></label>',
      )
      .join("") +
    B("Reset framing", "resetFrame", "flat purple") +
    "</details>"
  );
}
function stopPreview() {
  cancelAnimationFrame(previewFrame);
  clearTimeout(settleTimer);
  previewFrame = null;
}
function adjust() {
  if (!subject || n !== 5) return;
  if (!previewFrame) {
    previewFrame = requestAnimationFrame(() => {
      previewFrame = null;
      paintPreview(processPhoto(320));
    });
  }
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    stopPreview();
    paintPreview(printPhoto());
  }, 140);
}
function paintPreview(source = canvas) {
  const sheet = n === 6;
  const scale = Math.min(
    1,
    (sheet ? 180 : 650) / Math.max(source.width, source.height),
  );
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  if (sheet && !thumbnail) {
    thumbnail = document.createElement("canvas");
    thumbnail.width = width;
    thumbnail.height = height;
    thumbnail.getContext("2d").drawImage(source, 0, 0, width, height);
  }
  for (const target of app.querySelectorAll(".portrait canvas,.sheet canvas")) {
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
    target
      .getContext("2d")
      .drawImage(sheet ? thumbnail : source, 0, 0, width, height);
  }
}
function preview(style = "") {
  return (
    '<canvas aria-label="Photo preview" class="photo" style="' +
    style +
    '"></canvas>'
  );
}
async function downloadSheet(button) {
  button.disabled = true;
  button.textContent = "Preparing Word file…";
  app.inert = true;
  topbar.inert = true;
  try {
    if (!(await checkSession()) || n !== 6 || !limits.download) return;
    const png = await new Promise((resolve) =>
      printPhoto().toBlob(resolve, "image/png"),
    );
    const { blob } = await buildDocx(await png.arrayBuffer(), q, w, h);
    if (n !== 6 || !user || !limits.download || maintenance) return;
    downloadFile(blob, "passport-photos-" + w + "x" + h + ".docx");
    track({ kind: "export", copies: q });
    show(7);
  } catch {
    notify("Could not create the Word file. Please try again.");
  } finally {
    app.inert = false;
    topbar.inert = false;
    button.disabled = false;
    button.textContent = "Download Word file";
  }
}
function render(entering = false) {
  clearHistoryView();
  stopPreview();
  // Only animate navigation, never a settings change or a preview redraw.
  app.classList.toggle("enter", entering);
  app.classList.toggle("processing", n === 3);
  app.classList.toggle("complete", n === 7);
  const active = !!user;
  const steps = [2, 4, 5, 6].includes(n)
    ? '<div class="steps">' +
      ["Photo", "Edit", "Print sheet"]
        .map((x, i) =>
          go(
            "<b>" + (i + 1) + "</b>" + x,
            [subject ? 4 : 2, 5, 6][i],
            (n === 5 ? 1 : n === 6 ? 2 : 0) === i ? "on" : "",
          ).replace("<button", i && !subject ? "<button disabled" : "<button"),
        )
        .join("") +
      "</div>"
    : "";
  topbar.innerHTML =
    logo +
    steps +
    (active
      ? '<div class="center">' +
        (document.body.dataset.console
          ? '<a class="console-link" href="' +
            esc(document.body.dataset.console) +
            '">Admin</a>'
          : "") +
        (!maintenance && n !== 3
          ? B("History", "history", n === 10 ? "flat on" : "flat")
          : "") +
        B("Sign out", "signout", "flat") +
        '<span class="avatar" title="' +
        esc(user.name) +
        '">' +
        esc(user.name.slice(0, 2).toUpperCase()) +
        "</span></div>"
      : "");
  if (n === 10) void renderHistory();
  else if (n === 3)
    app.innerHTML = hero(
      "✳",
      busy,
      busy.includes("Gemini")
        ? "Keep this window open."
        : "First use downloads the local tools. Please keep this window open.",
      B("Cancel", "cancel"),
    );
  else if (n === 7)
    app.innerHTML = hero(
      "✓",
      "Your sheet is ready.",
      q + " copies · " + w + " × " + h + " mm · A4. Print at 100% scale.",
      B("Start another photo", "restart", "primary") +
        go("Back to print preview", 6) +
        saveControl(),
    );
  else if (n === 8)
    app.innerHTML = hero(
      "!",
      "Could not open photo",
      failure,
      B("Choose another photo", "pick", "primary") +
        go("Back", subject ? 4 : 2),
    );
  else if (n === 9) {
    app.innerHTML = hero(
      "✳",
      "Back soon.",
      statusMessage || "The studio is undergoing maintenance.",
      B("Try again", "reload", "primary"),
    );
    if (limits.end)
      app.querySelector("p").textContent +=
        " Scheduled return " + new Date(limits.end).toLocaleString();
  } else {
    if (subject) {
      warning = [
        ...subject.notes,
        !localCopy && removeBg && !subject.mask
          ? "Background retained. Check the photo or select another portrait."
          : "",
        localCopy
          ? subject.processing === "photoroom-gemini"
            ? "Gemini edit. Review identity or restore the local photo."
            : (subject.processing === "photoroom-quota"
                ? "Gemini quota reached. "
                : "Gemini lighting unavailable. ") +
              "PhotoRoom cutout ready for printing."
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      printPhoto();
    }
    app.innerHTML =
      studio() + footer + '<small id="usage" class="centered"></small>';
    if (subject) paintPreview();
    document.getElementById("usage").textContent = localCopy
      ? subject.processing === "photoroom-gemini"
        ? "PhotoRoom cutout · Gemini lighting · Review before printing"
        : "PhotoRoom cutout · No Gemini edits"
      : subject
        ? [
            "On device",
            subject.face && align ? "Eyes aligned" : "Manual framing",
            removeBg && subject.mask
              ? subject.method + " cutout"
              : "Original background",
            auto ? "Light balanced" : "Manual lighting",
            "300 DPI",
          ].join(" · ")
        : "Local preview first. Cloud editing requires your confirmation.";
  }
}
async function checkStatus() {
  try {
    applyState(await api("status", undefined, {}, AbortSignal.timeout(10000)));
  } catch (error) {
    if (error.status === 401) {
      resetPhoto();
      location.reload();
    } else throw error;
  }
}
function applyState(state) {
  if (state.historySession && state.historySession !== document.body.dataset.history) {
    clearHistoryView();
    resetPhoto();
    app.replaceChildren();
    location.reload();
    return;
  }
  if (Date.parse(state.updatedAt) < Date.parse(settings.updatedAt)) return;
  const changed =
    gemini !== state.gemini ||
    JSON.stringify(limits) !== JSON.stringify(state.controls);
  limits = state.controls;
  settings = state;
  gemini = state.gemini;
  if (!limits.background) removeBg = false;
  if (!limits.clarity) auto = false;
  if (!limits.custom && custom) {
    custom = false;
    w = 35;
    h = 45;
  }
  q = Math.min(q, limits.maxCopies);
  if (changed) page = 1;
  broadcast();
  const messageChanged = statusMessage !== state.message;
  statusMessage = state.message;
  if (state.maintenance) {
    if (!maintenance) {
      maintenance = true;
      job?.abort();
      show(9);
    } else if (changed || messageChanged) {
      render();
    }
  } else if (maintenance) {
    maintenance = false;
    show(user ? (subject ? 4 : 2) : 0);
  } else if (changed && app.hasChildNodes() && [2, 4, 5, 6, 10].includes(n))
    render();
}
async function start() {
  const name = document.body.dataset.account;
  if (name) user = { name: decodeURIComponent(name) };
  else if (!(await checkSession())) return;
  applyState(settings);
  if (!maintenance) show(2);
  async function poll() {
    if (!document.hidden) await checkStatus().catch(() => {});
    setTimeout(poll, maintenance ? 5000 : 30000);
  }
  setTimeout(poll, 30000);
  window.addEventListener("online", () => checkStatus().catch(() => {}));
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      checkSession();
    }
  });
}
let returnStep = 2,
  historyPage = 0,
  historyRequest;
async function historyFetch(path = "", options = {}) {
  const response = await fetch("/api/history" + path, {
    cache: "no-store",
    ...options,
    headers: {
      "X-History-Session": document.body.dataset.history,
      ...options.headers,
    },
  });
  if (response.status === 401) {
    resetPhoto();
    location.reload();
  }
  if (!response.ok) throw Object.assign(Error(), { status: response.status });
  return response;
}
async function savePhoto(button) {
  const output = printPhoto(),
    size = "?width=" + w + "&height=" + h;
  button.disabled = true;
  button.textContent = "Saving…";
  try {
    const png = await new Promise((resolve) =>
      output.toBlob(resolve, "image/png"),
    );
    if (!png) throw Error();
    await historyFetch(size, {
      method: "POST",
      body: png,
      signal: AbortSignal.timeout(30000),
    });
    button.textContent = "✓ Saved to History";
  } catch (error) {
    button.disabled = false;
    button.textContent = "Save to History";
    if (button.isConnected)
      notify(
        error.status === 409
          ? "History is full. Delete a saved photo to make room."
          : "Photo was not saved. Please try again.",
      );
  }
}
function clearHistoryView() {
  historyRequest?.abort();
  for (const img of app.querySelectorAll(".saved-grid img"))
    URL.revokeObjectURL(img.src);
}
async function renderHistory() {
  const { signal } = (historyRequest = new AbortController());
  app.innerHTML =
    title(
      "Photo history",
      "Only photos you choose to save appear here. Sign in with the same Google account on any device.",
    ) +
    '<div class="row">' +
    B("← Back to studio", "backStudio") +
    '<small id="savedCount"></small></div><section class="saved-grid" aria-live="polite">Loading photos…</section><div class="center" id="savedPages"></div>';
  const grid = app.querySelector(".saved-grid");
  try {
    const { photos } = await (await historyFetch("", { signal })).json();
    if (signal.aborted) return;
    app.querySelector("#savedCount").textContent =
      photos.length + " of 20 saved";
    if (!photos.length) {
      grid.innerHTML =
        '<div class="panel centered"><h2>No saved photos yet</h2><p>Choose Save to History on the print screen to keep a finished photo here.</p></div>';
      return;
    }
    const pages = Math.ceil(photos.length / 4);
    historyPage = Math.min(historyPage, pages - 1);
    app.querySelector("#savedPages").innerHTML =
      pages > 1
        ? (historyPage ? B("← Previous", "older:-1") : "") +
          " Page " +
          (historyPage + 1) +
          " of " +
          pages +
          " " +
          (historyPage + 1 < pages ? B("Next →", "older:1") : "")
        : "";
    grid.replaceChildren();
    for (const p of photos.slice(historyPage * 4, historyPage * 4 + 4)) {
      const card = document.createElement("article");
      card.className = "panel";
      const size = p.width + " × " + p.height + " mm";
      card.innerHTML =
        '<div class="saved-frame">Preparing preview…</div><h2>' +
        esc(size) +
        "</h2><small>" +
        esc(new Date(p.created_at).toLocaleString()) +
        '</small><div class="saved-actions"></div>';
      const controls = card.querySelector(".saved-actions"),
        frame = card.firstChild;
      const del = document.createElement("button");
      del.textContent = "Delete";
      del.className = "flat";
      del.onclick = async () => {
        if (
          !confirm(
            "Delete this saved photo from your account? This cannot be undone.",
          )
        )
          return;
        del.disabled = true;
        try {
          await historyFetch("/" + p.id, { method: "DELETE", signal });
          if (!signal.aborted) render();
        } catch {
          if (!signal.aborted) {
            del.disabled = false;
            notify("Could not delete this photo. Please retry.");
          }
        }
      };
      controls.append(del);
      grid.append(card);
      if (!limits.download) {
        frame.textContent = "Downloads paused";
        continue;
      }
      historyFetch("/" + p.id, { signal })
        .then((r) => r.blob())
        .then((blob) => {
          if (signal.aborted) return;
          const img = new Image();
          img.src = URL.createObjectURL(blob);
          img.alt = "Saved passport photo, " + size;
          frame.replaceChildren(img);
          const png = document.createElement("button"),
            word = document.createElement("button");
          png.textContent = "PNG";
          word.textContent = "Word";
          word.className = "on";
          png.onclick = () =>
            downloadFile(blob, "passport-" + p.width + "x" + p.height + ".png");
          word.onclick = async () => {
            const count = prompt(
              "Number of copies (1–" + limits.maxCopies + ")",
              String(Math.min(8, limits.maxCopies)),
            );
            if (count === null) return;
            const copies = Number(count);
            if (
              !Number.isInteger(copies) ||
              copies < 1 ||
              copies > limits.maxCopies
            )
              return notify("Choose a valid number of copies.");
            word.disabled = true;
            try {
              const sheet = await buildDocx(
                await blob.arrayBuffer(),
                copies,
                p.width,
                p.height,
              );
              if (
                signal.aborted ||
                !(await checkSession()) ||
                signal.aborted ||
                !limits.download ||
                copies > limits.maxCopies
              )
                return;
              downloadFile(
                sheet.blob,
                "passport-" + p.width + "x" + p.height + ".docx",
              );
              track({
                kind: "export",
                copies,
                width: p.width,
                height: p.height,
              });
            } catch {
              notify("Could not create the Word file. Please retry.");
            } finally {
              word.disabled = false;
            }
          };
          controls.prepend(png, word);
        })
        .catch(() => {
          if (!signal.aborted) frame.textContent = "Preview unavailable";
        });
    }
  } catch {
    if (!signal.aborted)
      grid.innerHTML =
        "<div>Could not load photos. " + B("Retry", "history") + "</div>";
  }
}
function downloadFile(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

const actions = {
  savePhoto,
  history: () => {
    if (n !== 10) returnStep = n;
    historyPage = 0;
    show(10);
  },
  backStudio: () => show(returnStep),
  older: (_, v) => {
    historyPage += Number(v);
    show(10);
  },
  pick,
  cancel,
  signout: signOut,
  restore: restoreLocal,
  restart: () => {
    Portrait.release();
    resetPhoto();
    show(2);
  },
  reload: () =>
    checkStatus().catch(() => notify("Could not reconnect. Please try again.")),
  swatch: (button) => {
    bg = button.title;
    render();
  },
  custom: () => {
    custom = true;
    render();
  },
  preset: (_, param) => {
    [w, h] = param.split(",").map(Number);
    custom = false;
    render();
  },
  plus: () => quantity(q + 1),
  minus: () => quantity(q - 1),
  copies: (_, param) => quantity(+param),
  prev: () => {
    page--;
    render();
  },
  next: () => {
    page++;
    render();
  },
  download: downloadSheet,
  enhance: () => prepare(original, true),
  resetEdits: () => {
    vals = [0, 0, 0, 16];
    render();
  },
  resetFrame: () => {
    frame = [100, 0, 0, 0];
    align = true;
    render();
  },
};
app.addEventListener("input", ({ target }) => {
  const data = target.dataset;
  if ("copies" in data) updateCopies(target);
  if ("edit" in data || "frame" in data) {
    if ("edit" in data) vals[+data.edit] = +target.value;
    else frame[+data.frame] = +target.value;
    target.closest("label").querySelector("output").value = target.value;
    adjust();
  }
});
app.addEventListener("change", ({ target }) => {
  const data = target.dataset;
  if ("copies" in data) target.value = q;
  if ("background" in data) {
    bg = target.value;
    render();
  }
  if ("dimension" in data) {
    const value = Math.min(
      +target.max,
      Math.max(10, Math.round(+target.value * 10) / 10),
    );
    if (+data.dimension) h = value;
    else w = value;
    render();
  }
});
start();
