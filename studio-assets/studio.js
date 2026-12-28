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
      .map(([x, y, t]) =>
        B(
          '<i style="' +
            (x == y ? "height:24px" : "") +
            '"></i><span>' +
            t +
            hint(x ? x + " × " + y + " mm" : "Set size") +
            "</span>",
          x
            ? "w=" + x + ";h=" + y + ";custom=false;render()"
            : "custom=true;render()",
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
              '" step="0.1" onchange="' +
              (i ? "h" : "w") +
              '=Math.min(+this.max,Math.max(10,+this.value));render()"></label>',
          )
          .join("") +
        "</div>"
      : "") +
    row("<b>Replace background</b>", toggle("removeBg"), "line") +
    (removeBg
      ? '<div class="swatches">' +
        ["#ffffff", "#a9cdea", "#f3f3f3", "#e8eef5"]
          .map((c, i) =>
            B("", "bg=this.title;render()", bg == c ? "selected" : "").replace(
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
        '" onchange="bg=this.value;render()">' +
        hint(bg.toUpperCase()) +
        "</div>"
      : "") +
    row(
      "<b>Auto clarity</b>" + hint("Balance light and colour"),
      toggle("auto"),
      "line",
    ) +
    (n == 2
      ? B("↑　Choose photo", "pick()", "primary wide")
      : mainBtn("Preview " + q + " copies　→", 6) + go("Edit photo", 5))
  );
}
let custom = false;
function edit() {
  return (
    row(
      "<h2>Adjust photo</h2>",
      B("Reset", "vals=[0,0,0,16];render()", "flat purple"),
    ) +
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
          '" oninput="vals[' +
          i +
          "]=+this.value;this.parentNode.querySelector('output').value=this.value;adjust()\"></label>",
      )
      .join("") +
    B("Auto clarity", "vals=[4,8,4,24];render()") +
    B("✳　Enhance with AI", "enhance()", "selected") +
    hint(
      "Check facial details before printing. AI enhancement sends the photo to the configured provider.",
    ) +
    mainBtn("Preview A4 sheet　→", 6)
  );
}
function quantity(x) {
  q = Math.max(1, Math.min(80, Math.round(x) || 1));
  page = 1;
  render();
}
function updateCopies(input) {
  q = Math.max(1, Math.min(80, Math.round(+input.value) || 1));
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
function studio() {
  let max = Math.floor(193 / (w + 3)) * Math.floor(282 / (h + 5)),
    total = Math.ceil(q / max),
    dim = w + " × " + h + " mm",
    sheet = n == 6,
    first = n == 2;
  let visual = first
    ? '<div class="frame">' +
      photo("", true) +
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
    ? '<div class="centered"><h2>Drop your photo here</h2><p>JPG, PNG or WebP · Up to 15 MB</p></div>'
    : sheet
      ? '<div class="center">' +
        (page > 1 ? B("←", "page--;render()") : "") +
        "Page " +
        page +
        " of " +
        total +
        (page < total ? B("→", "page++;render()") : "") +
        "</div>"
      : B("↺　Change photo", "pick()");
  let side = sheet
    ? '<h2>How many copies?</h2><div class="qty">' +
      [4, 6, 8, 12, 16]
        .map((x) => B(x, "quantity(" + x + ")", q == x ? "selected" : ""))
        .join("") +
      "</div>" +
      row(
        B("−", "quantity(q-1)"),
        '<input aria-label="Copies" type=number min=1 max=80 style="width:45%;text-align:center" value="' +
          q +
          '" oninput="updateCopies(this)" onchange="this.value=q">' +
          B("+", "quantity(q+1)"),
      ) +
      row("Photo size", "<b>" + dim + "</b>", "line") +
      row("A4 sheets", "<b>" + total + "</b>") +
      row("File type", "<b>Word (.docx)</b>") +
      '<div class="note"><b>Print at 100% scale</b><br>Turn off “Fit to page” to keep the exact photo size.</div>' +
      B("↓　Download Word file", "downloadSheet(this)", "primary wide")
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
    (warning && removeBg ? '<p class="warning">' + esc(warning) + "</p>" : "") +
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
    (first ? 'style="cursor:pointer" onclick="pick()"' : "") +
    ">" +
    visual +
    "</div>" +
    foot +
    (first ? B("↑　Choose photo", "pick()", "primary mobile") : "") +
    '</section><section class="panel stack">' +
    side +
    "</section></div>"
  );
}
const MM_TO_EMU = 36000;
const MM_TO_TWIP = 56.69291338582677;
const DPI = 300;
function estimateBackgroundColor(ctx, w, h) {
  const margin = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  const rs = [],
    gs = [],
    bs = [];
  const stepX = Math.max(1, Math.round(w / 80));
  const stepY = Math.max(1, Math.round(h / 80));
  for (let x = 0; x < w; x += stepX) {
    let d = ctx.getImageData(x, margin, 1, 1).data;
    rs.push(d[0]);
    gs.push(d[1]);
    bs.push(d[2]);
    d = ctx.getImageData(x, h - 1 - margin, 1, 1).data;
    rs.push(d[0]);
    gs.push(d[1]);
    bs.push(d[2]);
  }
  for (let y = 0; y < h; y += stepY) {
    let d = ctx.getImageData(margin, y, 1, 1).data;
    rs.push(d[0]);
    gs.push(d[1]);
    bs.push(d[2]);
    d = ctx.getImageData(w - 1 - margin, y, 1, 1).data;
    rs.push(d[0]);
    gs.push(d[1]);
    bs.push(d[2]);
  }
  function median(arr) {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }
  return [median(rs), median(gs), median(bs)];
}

function chromaKeyReplace(ctx, w, h, bgColor) {
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const [br, bgc, bb] = bgColor;

  const lowT = 32,
    highT = 95;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i],
      g = d[i + 1],
      b = d[i + 2];
    const dist = Math.sqrt(
      (r - br) * (r - br) + (g - bgc) * (g - bgc) + (b - bb) * (b - bb),
    );
    let alpha;
    if (dist <= lowT) alpha = 0;
    else if (dist >= highT) alpha = 1;
    else alpha = (dist - lowT) / (highT - lowT);
    d[i + 3] = Math.round(d[i + 3] * alpha);
  }
  ctx.putImageData(imgData, 0, 0);
}
function processPhoto(img) {
  if (!img) return;
  const canvas = document.createElement("canvas");
  const pxW = Math.round((w * DPI) / 25.4);
  const pxH = Math.round((h * DPI) / 25.4);
  canvas.width = pxW;
  canvas.height = pxH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  const targetAspect = pxW / pxH;
  const srcAspect = img.width / img.height;
  let sx, sy, sw, sh;
  if (srcAspect > targetAspect) {
    sh = img.height;
    sw = sh * targetAspect;
    sy = 0;
    sx = (img.width - sw) / 2;
  } else {
    sw = img.width;
    sh = sw / targetAspect;
    sx = 0;
    const excess = img.height - sh;
    sy = excess * 0.18;
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, pxW, pxH);
  if (removeBg && fallback)
    chromaKeyReplace(ctx, pxW, pxH, estimateBackgroundColor(ctx, pxW, pxH));
  autoEnhance(ctx, pxW, pxH);
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = removeBg ? bg : "#fff";
  ctx.fillRect(0, 0, pxW, pxH);
  return canvas;
}
function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function autoEnhance(ctx, w, h) {
  if (auto) {
    let imgData = ctx.getImageData(0, 0, w, h);
    let d = imgData.data;

    let total = 0;
    const hist = new Array(256).fill(0);
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      total++;
      const luminance = Math.round(
        0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2],
      );
      hist[luminance]++;
    }
    const clip = total * 0.006;
    function bounds() {
      let sum = 0,
        lo = 0,
        hi = 255;
      for (let v = 0; v < 256; v++) {
        sum += hist[v];
        if (sum >= clip) {
          lo = v;
          break;
        }
      }
      sum = 0;
      for (let v = 255; v >= 0; v--) {
        sum += hist[v];
        if (sum >= clip) {
          hi = v;
          break;
        }
      }
      if (hi <= lo) {
        lo = 0;
        hi = 255;
      }
      return [lo, hi];
    }
    const [low, high] = bounds();

    const contrast = 1.04;
    const saturation = 1.06;
    for (let i = 0; i < d.length; i += 4) {
      const originalLuminance =
        0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const normalized = clamp255(
        ((originalLuminance - low) * 255) / (high - low || 1),
      );
      const targetLuminance = (normalized - 128) * contrast + 128;
      const lift = Math.max(
        -22,
        Math.min(22, targetLuminance - originalLuminance),
      );
      let r = d[i] + lift,
        g = d[i + 1] + lift,
        b = d[i + 2] + lift;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = lum + (r - lum) * saturation;
      g = lum + (g - lum) * saturation;
      b = lum + (b - lum) * saturation;
      d[i] = clamp255(r);
      d[i + 1] = clamp255(g);
      d[i + 2] = clamp255(b);
    }
    ctx.putImageData(imgData, 0, 0);
  }
  const manualBrightness = vals[0];
  const manualContrast = vals[1];
  const manualSaturation = vals[2];
  const manualData = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < manualData.data.length; i += 4) {
    const p = manualData.data;
    const lum = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    const factor = 1 + manualContrast / 100;
    p[i] = clamp255(
      (p[i] - lum) * (1 + manualSaturation / 100) +
        lum * factor +
        manualBrightness,
    );
    p[i + 1] = clamp255(
      (p[i + 1] - lum) * (1 + manualSaturation / 100) +
        lum * factor +
        manualBrightness,
    );
    p[i + 2] = clamp255(
      (p[i + 2] - lum) * (1 + manualSaturation / 100) +
        lum * factor +
        manualBrightness,
    );
  }
  ctx.putImageData(manualData, 0, 0);
  sharpenCanvas(ctx, w, h, vals[3] / 100);
}

function sharpenCanvas(ctx, w, h, amount) {
  if (amount <= 0) return;
  const src = ctx.getImageData(0, 0, w, h);
  const dst = ctx.createImageData(w, h);
  const sd = src.data,
    dd = dst.data;
  const k = [0, -1, 0, -1, 5, -1, 0, -1, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        dd[idx] = sd[idx];
        dd[idx + 1] = sd[idx + 1];
        dd[idx + 2] = sd[idx + 2];
        dd[idx + 3] = sd[idx + 3];
        continue;
      }
      for (let c = 0; c < 3; c++) {
        let sum = 0,
          ki = 0;
        for (let ky = -1; ky <= 1; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            sum += sd[((y + ky) * w + (x + kx)) * 4 + c] * k[ki++];
          }
        }
        dd[idx + c] = clamp255(sd[idx + c] * (1 - amount) + sum * amount);
      }
      dd[idx + 3] = sd[idx + 3];
    }
  }
  ctx.putImageData(dst, 0, 0);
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

let token = localStorage.getItem("passport_auth_token"),
  user,
  original,
  subject,
  cutout,
  canvas,
  job,
  googleId;
let warning = "",
  failure = "",
  fallback = false,
  busy = "",
  statusMessage = "",
  previous = 2;
const picker = document.getElementById("picker");
const bearer = () => token ? { Authorization: "Bearer " + token } : {};
function switchValue(k) {
  return k === "auto" ? auto : removeBg;
}
function flip(k) {
  if (k === "auto") auto = !auto;
  else {
    removeBg = !removeBg;
    if (removeBg && subject && !cutout && !fallback)
      return prepare(original, false, true);
  }
  render();
}
function show(i) {
  if (!user && i > 1 && i !== 9) i = 0;
  if ([4, 5, 6].includes(i) && !subject) i = 2;
  n = i;
  page = 1;
  notify("");
  render();
  window.scrollTo(0, 0);
}
function resetPhoto() {
  original = subject = cutout = canvas = null;
  fallback = false;
  warning = "";
  vals = [0, 0, 0, 16];
}
function signOut() {
  job?.abort();
  job = null;
  resetPhoto();
  token = user = null;
  localStorage.removeItem("passport_auth_token");
  localStorage.removeItem("passport_user_data");
  window.google?.accounts.id.disableAutoSelect();
  show(0);
}
async function login(data) {
  const mode = n;
  const result = await api(
    "auth/" + (data.credential ? "google" : mode === 1 ? "signup" : "login"),
    data,
  );
  if (n !== mode) return;
  user = result.user;
  token = result.access_token;
  localStorage.setItem("passport_auth_token", token);
  localStorage.setItem("passport_user_data", JSON.stringify(user));
  show(2);
}
function googleButton() {
  const target = document.getElementById("google");
  if (!googleId || !target || !window.google?.accounts) return;
  google.accounts.id.initialize({
    client_id: googleId,
    callback: (r) =>
      login({ credential: r.credential }).catch((e) => notify(e.message)),
  });
  google.accounts.id.renderButton(target, {
    theme: "outline",
    size: "large",
    width: Math.min(340, target.offsetWidth),
  });
}
async function googleConfig() {
  try {
    googleId = (await api("auth/config")).google_client_id;
    if (!googleId) return;
    const script = document.createElement("script");
    script.onload = googleButton;
    script.src = "https://accounts.google.com/gsi/client";
    document.head.append(script);
  } catch {}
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
function enhance() {
  prepare(original, true);
}
async function prepare(file, ai = false, reuse = false) {
  if (job) return;
  previous = subject ? (n === 8 ? 4 : n) : 2;
  const task = (job = new AbortController());
  busy = ai ? "Enhancing your photo…" : "Preparing your photo…";
  show(3);
  const request = async (path, input, timeout) => {
    const data = new FormData();
    data.append("image", input);
    data.append("widthMm", w);
    data.append("heightMm", h);
    data.append("quantity", q);
    return api(
      path,
      data,
      bearer(),
      AbortSignal.any([task.signal, AbortSignal.timeout(timeout)]),
    );
  };
  try {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      throw new Error("Choose a JPG, PNG or WebP image.");
    if (file.size > 15 * 1024 * 1024)
      throw new Error("This file exceeds 15 MB. Choose a smaller image.");
    if (ai) {
      const enhanced = await request("ai-enhance", file, 120000);
      file = new File(
        [enhanced],
        enhanced.type === "image/jpeg" ? "enhanced.jpg" : "enhanced.png",
        { type: enhanced.type || "image/png" },
      );
    }
    const image = reuse ? subject : await decode(file);
    if (task.signal.aborted) return;
    let mask = null,
      local = false;
    if (removeBg) {
      busy = "Removing background…";
      render();
      try {
        mask = await decode(await request("remove-bg", file, 37000));
        usageTime = 0;
      } catch (error) {
        if (task.signal.aborted) return;
        if (error.status === 503 && /maintenance/i.test(error.message)) {
          await checkStatus();
          if (maintenance) return;
        }
        local = true;
      }
    }
    if (task.signal.aborted) return;
    if (!ai && !reuse) resetPhoto();
    original = file;
    subject = image;
    cutout = mask;
    fallback = local;
    warning = local
      ? "Using local background cleanup. Check the edges or turn off Replace background."
      : "";
    show(ai ? 5 : 4);
  } catch (error) {
    if (task.signal.aborted) return;
    if (ai) {
      show(5);
      notify("Enhancement failed. Your previous photo is still available.");
      return;
    }
    failure = error.message;
    show(8);
  } finally {
    if (job === task) job = null;
  }
}
function adjust() {
  if (!subject) return;
  canvas = processPhoto(removeBg && cutout ? cutout : subject);

  paintPreview();
}
function paintPreview() {
  document
    .querySelectorAll(".portrait canvas,.sheet canvas")
    .forEach((target) => {
      const scale = Math.min(
        1,
        (target.closest(".sheet") ? 180 : 650) /
          Math.max(canvas.width, canvas.height),
      );
      target.width = Math.max(1, Math.round(canvas.width * scale));
      target.height = Math.max(1, Math.round(canvas.height * scale));
      target
        .getContext("2d")
        .drawImage(canvas, 0, 0, target.width, target.height);
    });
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
    const png = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    const { blob } = await buildDocx(await png.arrayBuffer(), q, w, h);
    if (n !== 6 || !user) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "passport-photos-" + w + "x" + h + ".docx";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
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
function render() {
  const active = !nodeService && user && n !== 9;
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
        B("Sign out", "signOut()", "flat hide") +
        '<span class="avatar" title="' +
        esc(user.name) +
        '">' +
        esc(user.name.slice(0, 2).toUpperCase()) +
        "</span></div>"
      : "");
  if (n < 2) {
    app.innerHTML = authView(n) + footer;
    bindLogin(login);
    googleButton();
    return;
  }
  if (n === 3)
    app.innerHTML = hero(
      "✳",
      busy,
      "Please keep this window open.",
      B("Cancel", "cancel()"),
    );
  else if (n === 7)
    app.innerHTML = hero(
      "✓",
      "Your sheet is ready.",
      q + " copies · " + w + " × " + h + " mm · A4. Print at 100% scale.",
      B("Start another photo", "resetPhoto();show(2)", "primary") +
        go("Back to print preview", 6),
    );
  else if (n === 8)
    app.innerHTML = hero(
      "!",
      "Could not open photo",
      failure,
      B("Choose another photo", "pick()", "primary") +
        go("Back", subject ? 4 : 2),
    );
  else if (n === 9)
    app.innerHTML = hero(
      "✳",
      "Back soon.",
      statusMessage || "The studio is undergoing maintenance.",
      B("Try again", "location.reload()", "primary"),
    );
  else {
    if (subject) canvas = processPhoto(removeBg && cutout ? cutout : subject);
    app.innerHTML =
      studio() + footer + '<small id="usage" class="centered"></small>';
    if (subject) paintPreview();
    displayUsage();
  }
}
async function checkStatus() {
  const state = await api("status");
  statusMessage = state.message;
  if (state.maintenance) {
    maintenance = true;
    job?.abort();
    show(9);
  } else if (maintenance) {
    maintenance = false;
    show(user ? (subject ? 4 : 2) : 0);
  } else if (statusMessage) notify(statusMessage);
}
async function start() {
  if (nodeService) {
    token = null;
    user = { name: "Guest" };
  } else if (token) {
    try {
      user = await api("auth/me", undefined, bearer());
    } catch (e) {
      if (e.status === 401) signOut();
      else
        try {
          user = JSON.parse(localStorage.getItem("passport_user_data"));
        } catch {}
    }
  }
  show(user ? 2 : 0);
  if (!nodeService) googleConfig();
  checkStatus().catch(() => {});
  setInterval(() => checkStatus().catch(() => {}), 60000);
}
let usageText = "",
  usageTime = 0;
async function displayUsage() {
  if (Date.now() - usageTime > 60000) {
    usageTime = Date.now();
    try {
      const { removeBg: data } = await api("usage");
      usageText = data.error
        ? ""
        : "remove.bg · " +
          data.used +
          " / " +
          data.limit +
          " used · " +
          data.remaining +
          " left";
    } catch {
      usageText = "";
    }
  }
  const output = document.getElementById("usage");
  if (output) output.textContent = usageText;
}
start();
