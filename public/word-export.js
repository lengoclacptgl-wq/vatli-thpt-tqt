/* ============================================================================
   BỘ XUẤT FILE WORD (.DOCX) CHUẨN KHỔ A4 — FONT TIMES NEW ROMAN (12–13PT)
   Trường THPT Trần Quốc Tuấn - Phân hiệu Phú Thiện | Tổ Vật lí – Công nghệ CN
   Gồm 3 hàm chính:
     1. exportExamToWordDocx(exam)       -> De_Thi_[Mon]_[Khoi].docx
     2. exportMatrixToWordDocx(exam)     -> Ma_Tran_[Mon]_[Khoi].docx
     3. exportAnswerKeyToWordDocx(exam)  -> Dap_An_[Mon]_[Khoi].docx
   ============================================================================ */
(function (global) {
  "use strict";

  const FONT_FAMILY = "Times New Roman";
  const SIZE_13PT = 26; // docx half-points: 26 = 13pt
  const SIZE_12PT = 24; // 24 = 12pt
  const SIZE_11PT = 22; // 22 = 11pt

  function stripHtmlToPlain(str) {
    if (!str) return "";
    const div = document.createElement("div");
    div.innerHTML = String(str).replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n");
    return (div.textContent || div.innerText || "").replace(/\r\n/g, "\n").trim();
  }

  function isTechSubjectWord(subj) {
    const s = String(subj || "").toLowerCase();
    return s === "congnghe" || s === "congnghe_cn" || s === "congnghe_nn" || s.includes("congnghe");
  }

  function getSubjectDisplayName(subj) {
    const s = String(subj || "vatli").toLowerCase();
    if (s === "congnghe_nn") return "Công nghệ NN";
    if (s === "congnghe_cn" || s === "congnghe") return "Công nghệ CN";
    return "Vật lí";
  }

  function getSubjectFileSlug(subj) {
    const s = String(subj || "vatli").toLowerCase();
    if (s === "congnghe_nn") return "CongNgheNN";
    if (s === "congnghe_cn" || s === "congnghe") return "CongNgheCN";
    return "VatLi";
  }

  function getStructureFlags(subject, grade) {
    const isTech = isTechSubjectWord(subject);
    const g = String(grade || "12");
    return {
      isTech,
      hasPart1: true,
      hasPart2: true,
      hasPart3: !isTech, // QUY TẮC RIÊNG: Công nghệ (CN/NN) ẨN Phần III ở cả Khối 10, 11, 12
      hasPart4: g === "10" || g === "11" // Khối 10 & 11 (CV 7991) có Phần IV Tự luận; Khối 12 không có
    };
  }

  function fmtWordPts(n) {
    const v = Number(n || 0);
    return (Number.isInteger(v) ? v.toFixed(1) : Number(v.toFixed(2)).toString()).replace(".", ",");
  }

  function getWordScoringMeta(exam, flags) {
    const raw = (exam && typeof exam.scoringConfig === "object" && exam.scoringConfig) ? exam.scoringConfig : {};
    const p1PerQ = Number.isFinite(Number(raw.part1PerQuestion)) ? Number(raw.part1PerQuestion) : 0.25;
    const p2PerQ = Number.isFinite(Number(raw.part2PerQuestion)) ? Number(raw.part2PerQuestion) : 1.0;
    const p2Mode = raw.part2Mode === "equal" ? "equal" : "progressive";
    const p3PerQ = Number.isFinite(Number(raw.part3PerQuestion)) ? Number(raw.part3PerQuestion) : 0.25;

    const p1Count = Array.isArray(exam?.part1) ? exam.part1.length : 0;
    const p2Count = Array.isArray(exam?.part2) ? exam.part2.length : 0;
    const p3Count = flags.hasPart3 && Array.isArray(exam?.part3) ? exam.part3.length : 0;
    const p4List = flags.hasPart4 && Array.isArray(exam?.part4) ? exam.part4 : [];

    const p1Total = Number((p1Count * p1PerQ).toFixed(2));
    const p2Total = Number((p2Count * p2PerQ).toFixed(2));
    const p3Total = Number((p3Count * p3PerQ).toFixed(2));
    const p4Total = Number(p4List.reduce((acc, q) => acc + (Number(q?.points ?? 1.5) || 0), 0).toFixed(2));

    const p2RuleText = p2Mode === "equal"
      ? `Mỗi ý đúng ${fmtWordPts(p2PerQ / 4)}đ; tối đa ${fmtWordPts(p2PerQ)}đ/câu`
      : `1 ý: ${fmtWordPts(p2PerQ * 0.1)}đ; 2 ý: ${fmtWordPts(p2PerQ * 0.25)}đ; 3 ý: ${fmtWordPts(p2PerQ * 0.5)}đ; 4 ý: ${fmtWordPts(p2PerQ)}đ`;

    return { p1PerQ, p2PerQ, p2Mode, p3PerQ, p1Total, p2Total, p3Total, p4Total, p2RuleText };
  }

  function base64ToUint8Array(base64Str) {
    const binStr = atob(base64Str);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes;
  }

  // Chuẩn hóa mọi ảnh (Base64 dataURL hoặc URL) sang PNG/JPEG Uint8Array kèm kích thước tỉ lệ vừa khổ A4
  async function prepareImageForDocx(src, maxWidthPx = 440, maxHeightPx = 300) {
    if (!src || typeof src !== "string") return null;
    const trimmed = src.trim();
    if (!trimmed) return null;

    return new Promise((resolve) => {
      const img = new Image();
      if (!trimmed.startsWith("data:")) {
        img.crossOrigin = "anonymous";
      }
      img.onload = () => {
        try {
          const natW = img.naturalWidth || 400;
          const natH = img.naturalHeight || 260;
          const ratio = Math.min(maxWidthPx / natW, maxHeightPx / natH, 1);
          const outW = Math.max(40, Math.round(natW * ratio));
          const outH = Math.max(30, Math.round(natH * ratio));

          // Nếu đã là data:image/png hoặc data:image/jpeg thì lấy trực tiếp giữ độ nét gốc
          const directMatch = trimmed.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
          if (directMatch) {
            const imgType = directMatch[1].toLowerCase() === "png" ? "png" : "jpg";
            resolve({
              data: base64ToUint8Array(directMatch[2]),
              type: imgType,
              width: outW,
              height: outH
            });
            return;
          }

          // Các định dạng khác (webp, gif, URL) vẽ qua canvas -> PNG
          const canvas = document.createElement("canvas");
          canvas.width = natW;
          canvas.height = natH;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, natW, natH);
          const pngUrl = canvas.toDataURL("image/png");
          const b64 = pngUrl.split(",")[1];
          resolve({
            data: base64ToUint8Array(b64),
            type: "png",
            width: outW,
            height: outH
          });
        } catch (err) {
          console.warn("Không thể chuyển đổi ảnh sang Word:", err);
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = trimmed;
    });
  }

  function readLatexGroupWord(src, startIdx) {
    let i = startIdx;
    while (i < src.length && src[i] === " ") i++;
    if (i >= src.length) return { content: "", next: i };
    if (src[i] === "{") {
      let depth = 1;
      let j = i + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        j++;
      }
      return { content: src.slice(i + 1, j - 1), next: j };
    }
    if (src[i] === "\\") {
      const m = src.slice(i).match(/^\\[a-zA-Z]+|^\\./);
      const tok = m ? m[0] : src[i];
      return { content: tok, next: i + tok.length };
    }
    return { content: src[i], next: i + 1 };
  }

  function latexToOmmlNodes(D, expr) {
    const s = String(expr || "").trim();
    if (!s) return [];
    const symMap = {
      "\\Delta": "Δ", "\\delta": "δ", "\\mu": "μ", "\\pi": "π", "\\omega": "ω",
      "\\Omega": "Ω", "\\lambda": "λ", "\\alpha": "α", "\\beta": "β", "\\gamma": "γ",
      "\\varphi": "φ", "\\phi": "φ", "\\theta": "θ", "\\rho": "ρ", "\\sigma": "σ",
      "\\cdot": "·", "\\times": "×", "\\div": "÷", "\\pm": "±", "\\mp": "∓",
      "\\le": "≤", "\\leq": "≤", "\\ge": "≥", "\\geq": "≥", "\\ne": "≠", "\\neq": "≠",
      "\\approx": "≈", "\\to": "→", "\\rightarrow": "→", "\\Rightarrow": "⇒",
      "\\circ": "°", "\\infty": "∞", "\\%": "%", "\\,": " ", "\\;": " ", "\\ ": " ",
      "\\left": "", "\\right": "", "\\tan": "tan ", "\\sin": "sin ", "\\cos": "cos ",
      "\\cot": "cot ", "\\log": "log ", "\\ln": "ln "
    };

    const nodes = [];
    let textBuf = "";
    const flushBuf = () => {
      if (textBuf) {
        nodes.push(new D.MathRun(textBuf));
        textBuf = "";
      }
    };

    const popLastAtom = () => {
      if (textBuf.length > 0) {
        const lastCh = textBuf.slice(-1);
        textBuf = textBuf.slice(0, -1);
        flushBuf();
        return [new D.MathRun(lastCh)];
      }
      if (nodes.length > 0) return [nodes.pop()];
      return [new D.MathRun("")];
    };

    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\\") {
        const m = s.slice(i).match(/^\\[a-zA-Z]+|^\\[^a-zA-Z]/);
        const cmd = m ? m[0] : "\\";
        i += cmd.length;
        if (cmd === "\\frac" || cmd === "\\dfrac" || cmd === "\\tfrac") {
          flushBuf();
          const g1 = readLatexGroupWord(s, i);
          const g2 = readLatexGroupWord(s, g1.next);
          i = g2.next;
          nodes.push(new D.MathFraction({
            numerator: latexToOmmlNodes(D, g1.content),
            denominator: latexToOmmlNodes(D, g2.content)
          }));
        } else if (cmd === "\\sqrt") {
          flushBuf();
          let degNodes = null;
          while (i < s.length && s[i] === " ") i++;
          if (s[i] === "[") {
            const close = s.indexOf("]", i);
            if (close > i) {
              degNodes = latexToOmmlNodes(D, s.slice(i + 1, close));
              i = close + 1;
            }
          }
          const g = readLatexGroupWord(s, i);
          i = g.next;
          const radOpts = { children: latexToOmmlNodes(D, g.content) };
          if (degNodes && degNodes.length) radOpts.degree = degNodes;
          nodes.push(new D.MathRadical(radOpts));
        } else if (cmd === "\\vec") {
          flushBuf();
          const g = readLatexGroupWord(s, i);
          i = g.next;
          nodes.push(new D.MathRun(g.content.trim() + "\u20D7"));
        } else if (cmd === "\\overline" || cmd === "\\bar") {
          flushBuf();
          const g = readLatexGroupWord(s, i);
          i = g.next;
          nodes.push(new D.MathRun(g.content.trim() + "\u0304"));
        } else if (cmd === "\\text" || cmd === "\\mathrm" || cmd === "\\operatorname") {
          const g = readLatexGroupWord(s, i);
          i = g.next;
          textBuf += g.content;
        } else if (Object.prototype.hasOwnProperty.call(symMap, cmd)) {
          textBuf += symMap[cmd];
        } else {
          textBuf += cmd.slice(1);
        }
      } else if (ch === "_" || ch === "^") {
        const base = popLastAtom();
        let subContent = null;
        let supContent = null;
        while (i < s.length && (s[i] === "_" || s[i] === "^")) {
          const op = s[i];
          const g = readLatexGroupWord(s, i + 1);
          i = g.next;
          if (op === "_") subContent = g.content;
          else supContent = g.content;
        }
        if (supContent !== null && supContent.trim() === "\\circ" && subContent === null) {
          nodes.push(...base, new D.MathRun("°"));
        } else if (subContent !== null && supContent !== null && D.MathSubSuperScript) {
          nodes.push(new D.MathSubSuperScript({
            children: base,
            subScript: latexToOmmlNodes(D, subContent),
            superScript: latexToOmmlNodes(D, supContent)
          }));
        } else if (supContent !== null && D.MathSuperScript) {
          nodes.push(new D.MathSuperScript({
            children: base,
            superScript: latexToOmmlNodes(D, supContent)
          }));
        } else if (subContent !== null && D.MathSubScript) {
          nodes.push(new D.MathSubScript({
            children: base,
            subScript: latexToOmmlNodes(D, subContent)
          }));
        } else {
          nodes.push(...base);
        }
      } else if (ch === "{") {
        const g = readLatexGroupWord(s, i);
        i = g.next;
        if (g.content === ",") {
          textBuf += ",";
        } else {
          flushBuf();
          nodes.push(...latexToOmmlNodes(D, g.content));
        }
      } else if (ch === "}") {
        i++;
      } else if (ch === "-") {
        textBuf += "−";
        i++;
      } else {
        textBuf += ch;
        i++;
      }
    }
    flushBuf();
    return nodes.length ? nodes : [new D.MathRun(s)];
  }

  function makePlainRun(text, opts = {}) {
    const D = global.docx;
    return new D.TextRun({
      text: String(text ?? ""),
      font: FONT_FAMILY,
      size: opts.size || SIZE_13PT,
      bold: Boolean(opts.bold),
      italics: Boolean(opts.italics),
      underline: opts.underline ? {} : undefined,
      color: opts.color || "000000"
    });
  }

  function makeRunsOrMath(text, opts = {}) {
    const D = global.docx;
    const raw = String(text ?? "");
    if (!raw.includes("$") || !D || !D.Math) {
      return [makePlainRun(raw, opts)];
    }
    const parts = [];
    const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
    let lastIdx = 0;
    let m;
    while ((m = regex.exec(raw)) !== null) {
      if (m.index > lastIdx) {
        parts.push(makePlainRun(raw.slice(lastIdx, m.index), opts));
      }
      const expr = m[1] !== undefined ? m[1] : m[2];
      try {
        const ommlNodes = latexToOmmlNodes(D, expr);
        if (ommlNodes.length) {
          parts.push(new D.Math({ children: ommlNodes }));
        }
      } catch {
        parts.push(makePlainRun(expr, opts));
      }
      lastIdx = regex.lastIndex;
    }
    if (lastIdx < raw.length) {
      parts.push(makePlainRun(raw.slice(lastIdx), opts));
    }
    return parts.length ? parts : [makePlainRun(raw, opts)];
  }

  function makeRun(text, opts = {}) {
    const raw = String(text ?? "");
    if (raw.includes("$")) {
      return makeRunsOrMath(raw, opts);
    }
    return makePlainRun(raw, opts);
  }

  function makePara(runsOrText, opts = {}) {
    const D = global.docx;
    const children = Array.isArray(runsOrText)
      ? runsOrText.flat().filter(Boolean)
      : makeRunsOrMath(runsOrText, opts);
    return new D.Paragraph({
      children,
      alignment: opts.alignment || D.AlignmentType.LEFT,
      spacing: {
        before: opts.before ?? 60,
        after: opts.after ?? 80,
        line: opts.line ?? 276
      }
    });
  }

  async function buildImageParagraphs(imageSrc, caption, maxW = 420, maxH = 280) {
    const D = global.docx;
    const prepared = await prepareImageForDocx(imageSrc, maxW, maxH);
    if (!prepared) return [];
    const out = [
      new D.Paragraph({
        alignment: D.AlignmentType.CENTER,
        spacing: { before: 80, after: caption ? 40 : 100 },
        children: [
          new D.ImageRun({
            data: prepared.data,
            type: prepared.type,
            transformation: { width: prepared.width, height: prepared.height }
          })
        ]
      })
    ];
    if (caption && String(caption).trim()) {
      out.push(
        makePara(String(caption).trim(), {
          alignment: D.AlignmentType.CENTER,
          italics: true,
          size: SIZE_11PT,
          before: 0,
          after: 100
        })
      );
    }
    return out;
  }

  function buildTwoColumnHeaderTable(exam, rightTitleOverride) {
    const D = global.docx;
    const noBorder = { style: D.BorderStyle.NONE, size: 0, color: "FFFFFF" };
    const noBorders = {
      top: noBorder,
      bottom: noBorder,
      left: noBorder,
      right: noBorder,
      insideHorizontal: noBorder,
      insideVertical: noBorder
    };

    const subjectName = getSubjectDisplayName(exam.subject);
    const gradeStr = String(exam.grade || "12");
    const duration = Number(exam.durationMinutes) || (gradeStr === "12" ? 50 : 45);
    const rightHeading = rightTitleOverride || `ĐỀ KIỂM TRA ${(exam.title || "").toUpperCase()}`;

    return new D.Table({
      width: { size: 100, type: D.WidthType.PERCENTAGE },
      borders: noBorders,
      rows: [
        new D.TableRow({
          children: [
            new D.TableCell({
              width: { size: 48, type: D.WidthType.PERCENTAGE },
              borders: noBorders,
              children: [
                makePara("TRƯỜNG THPT TRẦN QUỐC TUẤN - PHÂN HIỆU", {
                  alignment: D.AlignmentType.CENTER,
                  bold: true,
                  size: SIZE_12PT,
                  before: 0,
                  after: 40
                }),
                makePara("TỔ VẬT LÍ – CÔNG NGHỆ CN", {
                  alignment: D.AlignmentType.CENTER,
                  bold: true,
                  underline: true,
                  size: SIZE_12PT,
                  before: 0,
                  after: 40
                }),
                makePara("Đề chính thức", {
                  alignment: D.AlignmentType.CENTER,
                  italics: true,
                  size: SIZE_11PT,
                  before: 20,
                  after: 0
                })
              ]
            }),
            new D.TableCell({
              width: { size: 52, type: D.WidthType.PERCENTAGE },
              borders: noBorders,
              children: [
                makePara(rightHeading, {
                  alignment: D.AlignmentType.CENTER,
                  bold: true,
                  size: SIZE_12PT,
                  before: 0,
                  after: 40
                }),
                makePara(`Môn: ${subjectName} – Khối ${gradeStr}`, {
                  alignment: D.AlignmentType.CENTER,
                  bold: true,
                  size: SIZE_12PT,
                  before: 0,
                  after: 40
                }),
                makePara(`Thời gian làm bài: ${duration} phút (không kể thời gian phát đề)`, {
                  alignment: D.AlignmentType.CENTER,
                  italics: true,
                  size: SIZE_11PT,
                  before: 0,
                  after: 0
                })
              ]
            })
          ]
        })
      ]
    });
  }

  function makeA4Document(children) {
    const D = global.docx;
    return new D.Document({
      styles: {
        default: {
          document: {
            run: {
              font: FONT_FAMILY,
              size: SIZE_13PT
            }
          }
        }
      },
      sections: [
        {
          properties: {
            page: {
              size: {
                width: D.convertMillimetersToTwip(210),
                height: D.convertMillimetersToTwip(297)
              },
              margin: {
                top: D.convertMillimetersToTwip(18),
                bottom: D.convertMillimetersToTwip(18),
                left: D.convertMillimetersToTwip(20),
                right: D.convertMillimetersToTwip(18)
              }
            }
          },
          children
        }
      ]
    });
  }

  async function downloadDocx(docObj, filename) {
    const D = global.docx;
    const blob = await D.Packer.toBlob(docObj);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 300);
  }

  function makeCell(text, opts = {}) {
    const D = global.docx;
    const border = { style: D.BorderStyle.SINGLE, size: 4, color: "334155" };
    return new D.TableCell({
      verticalAlign: D.VerticalAlign.CENTER,
      shading: opts.fill ? { type: D.ShadingType.CLEAR, color: "auto", fill: opts.fill } : undefined,
      borders: { top: border, bottom: border, left: border, right: border },
      margins: { top: 80, bottom: 80, left: 100, right: 100 },
      children: [
        makePara(text, {
          alignment: opts.alignment || D.AlignmentType.LEFT,
          bold: Boolean(opts.bold),
          italics: Boolean(opts.italics),
          size: opts.size || SIZE_12PT,
          before: 0,
          after: 0
        })
      ]
    });
  }

  /* ==========================================================================
     NÚT 1: XUẤT ĐỀ THI (.DOCX) -> De_Thi_[Mon]_[Khoi].docx
     ========================================================================== */
  async function exportExamToWordDocx(exam) {
    if (!global.docx) {
      throw new Error("Không tải được thư viện xuất Word (docx).");
    }
    const D = global.docx;
    const flags = getStructureFlags(exam.subject, exam.grade);
    const children = [];

    // 1. Tiêu đề 2 cột chuẩn hành chính
    children.push(buildTwoColumnHeaderTable(exam));

    // 2. Dòng điền Họ tên, Lớp, Mã đề
    children.push(
      makePara(
        [
          makeRun("Họ và tên thí sinh: ", { bold: true, size: SIZE_12PT }),
          makeRun("........................................................   ", { size: SIZE_12PT }),
          makeRun("Lớp: ", { bold: true, size: SIZE_12PT }),
          makeRun("...............   ", { size: SIZE_12PT }),
          makeRun("Mã đề: ", { bold: true, size: SIZE_12PT }),
          makeRun(exam.code || "001", { bold: true, size: SIZE_12PT })
        ],
        { before: 140, after: 140 }
      )
    );

    if (exam.subtitle && String(exam.subtitle).trim()) {
      children.push(
        makePara(stripHtmlToPlain(exam.subtitle), {
          italics: true,
          size: SIZE_12PT,
          before: 0,
          after: 100
        })
      );
    }

    if (exam.image) {
      const introImgs = await buildImageParagraphs(exam.image, exam.imageCaption);
      children.push(...introImgs);
    }

    const scMeta = getWordScoringMeta(exam, flags);

    // PHẦN I: TRẮC NGHIỆM NHIỀU LỰA CHỌN
    const p1 = Array.isArray(exam.part1) ? exam.part1 : [];
    if (p1.length > 0) {
      children.push(
        makePara(
          [
            makeRun(`PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn (${fmtWordPts(scMeta.p1Total)} điểm). `, { bold: true, size: SIZE_13PT }),
            makeRun(`Thí sinh trả lời từ câu 1 đến câu ${p1.length}. Mỗi câu hỏi thí sinh chỉ chọn một phương án (${fmtWordPts(scMeta.p1PerQ)}đ/câu).`, { italics: true, size: SIZE_12PT })
          ],
          { before: 160, after: 100 }
        )
      );

      for (let i = 0; i < p1.length; i++) {
        const q = p1[i];
        children.push(
          makePara(
            [
              makeRun(`Câu ${i + 1}: `, { bold: true }),
              makeRun(stripHtmlToPlain(q.question || ""))
            ],
            { before: 80, after: 40 }
          )
        );
        if (q.image) {
          children.push(...(await buildImageParagraphs(q.image, q.imageCaption)));
        }
        const opts = Array.isArray(q.options) ? q.options : [];
        const letters = ["A", "B", "C", "D"];
        for (let oi = 0; oi < opts.length; oi++) {
          children.push(
            makePara(
              [
                makeRun(`   ${letters[oi] || oi + 1}. `, { bold: true, size: SIZE_12PT }),
                makeRun(stripHtmlToPlain(opts[oi] || ""), { size: SIZE_12PT })
              ],
              { before: 10, after: 20 }
            )
          );
          if (q.optionImages && q.optionImages[oi]) {
            children.push(...(await buildImageParagraphs(q.optionImages[oi], "", 260, 170)));
          }
        }
      }
    }

    // PHẦN II: TRẮC NGHIỆM ĐÚNG / SAI
    const p2 = Array.isArray(exam.part2) ? exam.part2 : [];
    if (p2.length > 0) {
      children.push(
        makePara(
          [
            makeRun(`PHẦN II. Câu trắc nghiệm đúng sai (${fmtWordPts(scMeta.p2Total)} điểm). `, { bold: true, size: SIZE_13PT }),
            makeRun(`Thí sinh trả lời từ câu 1 đến câu ${p2.length}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai (${scMeta.p2RuleText}).`, { italics: true, size: SIZE_12PT })
          ],
          { before: 180, after: 100 }
        )
      );

      for (let i = 0; i < p2.length; i++) {
        const q = p2[i];
        children.push(
          makePara(
            [
              makeRun(`Câu ${i + 1}: `, { bold: true }),
              makeRun(stripHtmlToPlain(q.context || ""))
            ],
            { before: 80, after: 40 }
          )
        );
        if (q.image) {
          children.push(...(await buildImageParagraphs(q.image, q.imageCaption)));
        }
        const stmts = Array.isArray(q.statements) ? q.statements : [];
        const sLetters = ["a", "b", "c", "d"];
        for (let si = 0; si < stmts.length; si++) {
          const st = stmts[si];
          children.push(
            makePara(
              [
                makeRun(`   ${sLetters[si] || si + 1}) `, { bold: true, size: SIZE_12PT }),
                makeRun(stripHtmlToPlain(st.text || ""), { size: SIZE_12PT })
              ],
              { before: 15, after: 25 }
            )
          );
          if (st.image) {
            children.push(...(await buildImageParagraphs(st.image, st.imageCaption, 320, 210)));
          }
        }
      }
    }

    // PHẦN III: TRẮC NGHIỆM TRẢ LỜI NGẮN (CHỈ VẬT LÍ — TỰ ĐỘNG ẨN VỚI CÔNG NGHỆ CN/NN)
    const p3 = flags.hasPart3 && Array.isArray(exam.part3) ? exam.part3 : [];
    if (flags.hasPart3 && p3.length > 0) {
      children.push(
        makePara(
          [
            makeRun(`PHẦN III. Câu trắc nghiệm trả lời ngắn (${fmtWordPts(scMeta.p3Total)} điểm). `, { bold: true, size: SIZE_13PT }),
            makeRun(`Thí sinh trả lời từ câu 1 đến câu ${p3.length} (${fmtWordPts(scMeta.p3PerQ)}đ/câu).`, { italics: true, size: SIZE_12PT })
          ],
          { before: 180, after: 100 }
        )
      );

      for (let i = 0; i < p3.length; i++) {
        const q = p3[i];
        children.push(
          makePara(
            [
              makeRun(`Câu ${i + 1}: `, { bold: true }),
              makeRun(stripHtmlToPlain(q.question || ""))
            ],
            { before: 80, after: 40 }
          )
        );
        if (q.image) {
          children.push(...(await buildImageParagraphs(q.image, q.imageCaption)));
        }
      }
    }

    // PHẦN IV: TỰ LUẬN (CHỈ KHỐI 10 & 11 THEO CV 7991 — KHỐI 12 KHÔNG CÓ)
    const p4 = flags.hasPart4 && Array.isArray(exam.part4) ? exam.part4 : [];
    if (flags.hasPart4 && p4.length > 0) {
      const partRoman = flags.hasPart3 ? "PHẦN IV" : "PHẦN III";
      children.push(
        makePara(
          [
            makeRun(`${partRoman}. Tự luận (${fmtWordPts(scMeta.p4Total)} điểm). `, { bold: true, size: SIZE_13PT }),
            makeRun(`Thí sinh trình bày lời giải chi tiết từ câu 1 đến câu ${p4.length}.`, { italics: true, size: SIZE_12PT })
          ],
          { before: 180, after: 100 }
        )
      );

      for (let i = 0; i < p4.length; i++) {
        const q = p4[i];
        const ptsText = q.points ? ` (${q.points} điểm)` : "";
        children.push(
          makePara(
            [
              makeRun(`Câu ${i + 1}${ptsText}: `, { bold: true }),
              makeRun(stripHtmlToPlain(q.question || ""))
            ],
            { before: 80, after: 50 }
          )
        );
        if (q.image) {
          children.push(...(await buildImageParagraphs(q.image, q.imageCaption)));
        }
      }
    }

    children.push(
      makePara("------------------ HẾT ------------------", {
        alignment: D.AlignmentType.CENTER,
        bold: true,
        size: SIZE_12PT,
        before: 200,
        after: 40
      })
    );
    children.push(
      makePara("Thí sinh không được sử dụng tài liệu. Giám thị không giải thích gì thêm.", {
        alignment: D.AlignmentType.CENTER,
        italics: true,
        size: SIZE_11PT,
        before: 0,
        after: 0
      })
    );

    const filename = `De_Thi_${getSubjectFileSlug(exam.subject)}_Khoi${exam.grade || "12"}.docx`;
    await downloadDocx(makeA4Document(children), filename);
    return filename;
  }

  /* ==========================================================================
     NÚT 2: XUẤT MA TRẬN ĐẶC TẢ (.DOCX) -> Ma_Tran_[Mon]_[Khoi].docx
     ========================================================================== */
  async function exportMatrixToWordDocx(exam) {
    if (!global.docx) {
      throw new Error("Không tải được thư viện xuất Word (docx).");
    }
    const D = global.docx;
    const flags = getStructureFlags(exam.subject, exam.grade);
    const subjectName = getSubjectDisplayName(exam.subject);
    const gradeStr = String(exam.grade || "12");
    const stdLabel = gradeStr === "12" ? "Chuẩn cấu trúc TN THPT (QĐ 764)" : "Chuẩn Công văn 7991/BGDĐT-GDTrH";

    const countLevels = (items, defaultLevel) => {
      const c = { Biet: 0, Hieu: 0, VanDung: 0 };
      (items || []).forEach(it => {
        const lv = String(it.level || defaultLevel || "Biết");
        if (lv === "Biết") c.Biet++;
        else if (lv === "Hiểu") c.Hieu++;
        else c.VanDung++;
      });
      return c;
    };

    const p1 = Array.isArray(exam.part1) ? exam.part1 : [];
    const p2 = Array.isArray(exam.part2) ? exam.part2 : [];
    const p2Stmts = p2.flatMap(q => Array.isArray(q.statements) ? q.statements : []);
    const p3 = flags.hasPart3 && Array.isArray(exam.part3) ? exam.part3 : [];
    const p4 = flags.hasPart4 && Array.isArray(exam.part4) ? exam.part4 : [];

    const rowsSpec = [
      {
        label: "Phần I: Nhiều lựa chọn (A, B, C, D)",
        counts: countLevels(p1, "Biết"),
        totalQuestions: p1.length,
        totalUnits: p1.length
      },
      {
        label: "Phần II: Đúng / Sai (4 ý a, b, c, d)",
        counts: countLevels(p2Stmts, "Hiểu"),
        totalQuestions: p2.length,
        totalUnits: p2Stmts.length
      }
    ];

    if (flags.hasPart3) {
      rowsSpec.push({
        label: "Phần III: Trả lời ngắn",
        counts: countLevels(p3, "Vận dụng"),
        totalQuestions: p3.length,
        totalUnits: p3.length
      });
    }
    if (flags.hasPart4) {
      rowsSpec.push({
        label: flags.hasPart3 ? "Phần IV: Tự luận" : "Phần III: Tự luận",
        counts: countLevels(p4, "Vận dụng"),
        totalQuestions: p4.length,
        totalUnits: p4.length
      });
    }

    const grandUnits = rowsSpec.reduce((s, r) => s + r.totalUnits, 0) || 1;
    const grandQuestions = rowsSpec.reduce((s, r) => s + r.totalQuestions, 0);
    const sumB = rowsSpec.reduce((s, r) => s + r.counts.Biet, 0);
    const sumH = rowsSpec.reduce((s, r) => s + r.counts.Hieu, 0);
    const sumV = rowsSpec.reduce((s, r) => s + r.counts.VanDung, 0);

    const children = [];
    children.push(buildTwoColumnHeaderTable(exam, "MA TRẬN & BẢNG ĐẶC TẢ ĐỀ KIỂM TRA"));
    children.push(
      makePara(`Tên đề: ${exam.title || "Đề kiểm tra"} (${stdLabel})`, {
        bold: true,
        alignment: D.AlignmentType.CENTER,
        size: SIZE_13PT,
        before: 160,
        after: 60
      })
    );
    if (flags.isTech) {
      children.push(
        makePara("(Lưu ý chuyên môn: Môn Công nghệ không sử dụng dạng thức Trả lời ngắn theo quy định cấu trúc môn học)", {
          italics: true,
          alignment: D.AlignmentType.CENTER,
          size: SIZE_11PT,
          before: 0,
          after: 120
        })
      );
    }

    const tableRows = [
      new D.TableRow({
        tableHeader: true,
        children: [
          makeCell("TT", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
          makeCell("Chủ đề / Tên đề", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
          makeCell("Dạng câu hỏi", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
          makeCell("Biết", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
          makeCell("Hiểu", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
          makeCell("Vận dụng", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
          makeCell("Tổng số câu / lệnh", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
          makeCell("Tỉ lệ %", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" })
        ]
      })
    ];

    rowsSpec.forEach((r, idx) => {
      const pct = Math.round((r.totalUnits / grandUnits) * 100);
      const countText = r.totalQuestions === r.totalUnits
        ? `${r.totalQuestions} câu`
        : `${r.totalQuestions} câu (${r.totalUnits} ý)`;
      tableRows.push(
        new D.TableRow({
          children: [
            makeCell(String(idx + 1), { alignment: D.AlignmentType.CENTER }),
            makeCell(exam.title || `${subjectName} ${gradeStr}`),
            makeCell(r.label, { bold: true }),
            makeCell(String(r.counts.Biet), { alignment: D.AlignmentType.CENTER }),
            makeCell(String(r.counts.Hieu), { alignment: D.AlignmentType.CENTER }),
            makeCell(String(r.counts.VanDung), { alignment: D.AlignmentType.CENTER }),
            makeCell(countText, { alignment: D.AlignmentType.CENTER, bold: true }),
            makeCell(`${pct}%`, { alignment: D.AlignmentType.CENTER, bold: true })
          ]
        })
      );
    });

    // Dòng tổng cộng
    tableRows.push(
      new D.TableRow({
        children: [
          makeCell("", { fill: "EFF6FF" }),
          makeCell("TỔNG CỘNG TOÀN ĐỀ", { bold: true, fill: "EFF6FF" }),
          makeCell(`${rowsSpec.length} dạng thức`, { bold: true, fill: "EFF6FF" }),
          makeCell(`${sumB} (${Math.round((sumB / grandUnits) * 100)}%)`, { alignment: D.AlignmentType.CENTER, bold: true, fill: "EFF6FF" }),
          makeCell(`${sumH} (${Math.round((sumH / grandUnits) * 100)}%)`, { alignment: D.AlignmentType.CENTER, bold: true, fill: "EFF6FF" }),
          makeCell(`${sumV} (${Math.round((sumV / grandUnits) * 100)}%)`, { alignment: D.AlignmentType.CENTER, bold: true, fill: "EFF6FF" }),
          makeCell(`${grandQuestions} câu / ${grandUnits} lệnh`, { alignment: D.AlignmentType.CENTER, bold: true, fill: "EFF6FF" }),
          makeCell("100%", { alignment: D.AlignmentType.CENTER, bold: true, fill: "EFF6FF" })
        ]
      })
    );

    children.push(
      new D.Table({
        width: { size: 100, type: D.WidthType.PERCENTAGE },
        rows: tableRows
      })
    );

    children.push(
      makePara("Bảng tổng hợp mức độ nhận thức:", { bold: true, size: SIZE_12PT, before: 160, after: 40 })
    );
    children.push(
      makePara(`• Mức độ Biết (Nhận biết): ${sumB} lệnh hỏi (${Math.round((sumB / grandUnits) * 100)}%)`, { size: SIZE_12PT, before: 20, after: 20 })
    );
    children.push(
      makePara(`• Mức độ Hiểu (Thông hiểu): ${sumH} lệnh hỏi (${Math.round((sumH / grandUnits) * 100)}%)`, { size: SIZE_12PT, before: 20, after: 20 })
    );
    children.push(
      makePara(`• Mức độ Vận dụng: ${sumV} lệnh hỏi (${Math.round((sumV / grandUnits) * 100)}%)`, { size: SIZE_12PT, before: 20, after: 20 })
    );

    const filename = `Ma_Tran_${getSubjectFileSlug(exam.subject)}_Khoi${gradeStr}.docx`;
    await downloadDocx(makeA4Document(children), filename);
    return filename;
  }

  /* ==========================================================================
     NÚT 3: XUẤT ĐÁP ÁN & HƯỚNG DẪN CHẤM (.DOCX) -> Dap_An_[Mon]_[Khoi].docx
     ========================================================================== */
  async function exportAnswerKeyToWordDocx(exam) {
    if (!global.docx) {
      throw new Error("Không tải được thư viện xuất Word (docx).");
    }
    const D = global.docx;
    const flags = getStructureFlags(exam.subject, exam.grade);
    const gradeStr = String(exam.grade || "12");
    const letters = ["A", "B", "C", "D"];
    const sLetters = ["a", "b", "c", "d"];

    const children = [];
    children.push(buildTwoColumnHeaderTable(exam, "ĐÁP ÁN & HƯỚNG DẪN CHẤM"));
    children.push(
      makePara(`Đề: ${exam.title || ""}`, {
        bold: true,
        alignment: D.AlignmentType.CENTER,
        size: SIZE_13PT,
        before: 140,
        after: 100
      })
    );

    const scMeta = getWordScoringMeta(exam, flags);

    // PHẦN I
    const p1 = Array.isArray(exam.part1) ? exam.part1 : [];
    if (p1.length > 0) {
      children.push(
        makePara(`PHẦN I. Đáp án Trắc nghiệm nhiều lựa chọn (${fmtWordPts(scMeta.p1Total)} điểm — Mỗi câu đúng ${fmtWordPts(scMeta.p1PerQ)} điểm)`, {
          bold: true,
          size: SIZE_13PT,
          before: 120,
          after: 80
        })
      );
      const p1Rows = [
        new D.TableRow({
          tableHeader: true,
          children: [
            makeCell("Câu", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Đáp án", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Mức độ", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Giải thích ngắn gọn", { bold: true, fill: "DBEAFE" })
          ]
        })
      ];
      p1.forEach((q, idx) => {
        p1Rows.push(
          new D.TableRow({
            children: [
              makeCell(`Câu ${idx + 1}`, { alignment: D.AlignmentType.CENTER, bold: true }),
              makeCell(letters[q.answer] || "A", { alignment: D.AlignmentType.CENTER, bold: true }),
              makeCell(q.level || "Biết", { alignment: D.AlignmentType.CENTER }),
              makeCell(stripHtmlToPlain(q.explanation || ""))
            ]
          })
        );
      });
      children.push(new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, rows: p1Rows }));
    }

    // PHẦN II
    const p2 = Array.isArray(exam.part2) ? exam.part2 : [];
    if (p2.length > 0) {
      children.push(
        makePara(`PHẦN II. Đáp án Trắc nghiệm Đúng / Sai (${fmtWordPts(scMeta.p2Total)} điểm — ${scMeta.p2RuleText})`, {
          bold: true,
          size: SIZE_13PT,
          before: 160,
          after: 80
        })
      );
      const p2Rows = [
        new D.TableRow({
          tableHeader: true,
          children: [
            makeCell("Câu / Ý", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Đáp án", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Mức độ", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Hướng dẫn giải thích", { bold: true, fill: "DBEAFE" })
          ]
        })
      ];
      p2.forEach((q, qi) => {
        (q.statements || []).forEach((st, si) => {
          p2Rows.push(
            new D.TableRow({
              children: [
                makeCell(`Câu ${qi + 1} – ý ${sLetters[si] || si + 1})`, { alignment: D.AlignmentType.CENTER, bold: true }),
                makeCell(st.answer ? "Đúng" : "Sai", { alignment: D.AlignmentType.CENTER, bold: true }),
                makeCell(st.level || "Hiểu", { alignment: D.AlignmentType.CENTER }),
                makeCell(stripHtmlToPlain(st.explanation || ""))
              ]
            })
          );
        });
      });
      children.push(new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, rows: p2Rows }));
    }

    // PHẦN III (ẨN VỚI CÔNG NGHỆ)
    const p3 = flags.hasPart3 && Array.isArray(exam.part3) ? exam.part3 : [];
    if (flags.hasPart3 && p3.length > 0) {
      children.push(
        makePara(`PHẦN III. Đáp án Trắc nghiệm trả lời ngắn (${fmtWordPts(scMeta.p3Total)} điểm — Mỗi câu đúng ${fmtWordPts(scMeta.p3PerQ)} điểm)`, {
          bold: true,
          size: SIZE_13PT,
          before: 160,
          after: 80
        })
      );
      const p3Rows = [
        new D.TableRow({
          tableHeader: true,
          children: [
            makeCell("Câu", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Đáp án", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Mức độ", { bold: true, alignment: D.AlignmentType.CENTER, fill: "DBEAFE" }),
            makeCell("Lời giải tóm tắt", { bold: true, fill: "DBEAFE" })
          ]
        })
      ];
      p3.forEach((q, idx) => {
        const ansStr = q.unit ? `${q.answer || ""} (${q.unit})` : String(q.answer || "");
        p3Rows.push(
          new D.TableRow({
            children: [
              makeCell(`Câu ${idx + 1}`, { alignment: D.AlignmentType.CENTER, bold: true }),
              makeCell(ansStr, { alignment: D.AlignmentType.CENTER, bold: true }),
              makeCell(q.level || "Vận dụng", { alignment: D.AlignmentType.CENTER }),
              makeCell(stripHtmlToPlain(q.explanation || ""))
            ]
          })
        );
      });
      children.push(new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, rows: p3Rows }));
    }

    // PHẦN IV: TỰ LUẬN (KHỐI 10 & 11) + NHÚNG HÌNH ẢNH NẾU CÓ
    const p4 = flags.hasPart4 && Array.isArray(exam.part4) ? exam.part4 : [];
    if (flags.hasPart4 && p4.length > 0) {
      const partRoman = flags.hasPart3 ? "PHẦN IV" : "PHẦN III";
      children.push(
        makePara(`${partRoman}. Hướng dẫn chấm Tự luận (${fmtWordPts(scMeta.p4Total)} điểm)`, {
          bold: true,
          size: SIZE_13PT,
          before: 160,
          after: 80
        })
      );
      for (let i = 0; i < p4.length; i++) {
        const q = p4[i];
        const ptsText = q.points ? ` (${q.points} điểm — ${q.level || "Vận dụng"})` : ` (${q.level || "Vận dụng"})`;
        children.push(
          makePara(
            [
              makeRun(`Câu ${i + 1}${ptsText}: `, { bold: true }),
              makeRun(stripHtmlToPlain(q.question || ""))
            ],
            { before: 80, after: 40 }
          )
        );
        if (q.image) {
          children.push(...(await buildImageParagraphs(q.image, q.imageCaption, 380, 240)));
        }
        const guideLines = stripHtmlToPlain(q.guide || q.explanation || "Chấm theo thang điểm chi tiết của tổ chuyên môn.").split("\n");
        guideLines.forEach(line => {
          if (line.trim()) {
            children.push(makePara(`   • ${line.trim()}`, { size: SIZE_12PT, before: 15, after: 25 }));
          }
        });
      }
    }

    const filename = `Dap_An_${getSubjectFileSlug(exam.subject)}_Khoi${gradeStr}.docx`;
    await downloadDocx(makeA4Document(children), filename);
    return filename;
  }

  function getSampleTechExamText(grade = "10") {
    const g = String(grade) === "11" ? "11" : "10";
    if (g === "11") {
      return `[MÔN] Công nghệ CN
[KHỐI] 11
[KỲ THI] Cuối học kỳ I
[TÊN ĐỀ] Đề mẫu kiểm tra Cuối học kỳ I — Công nghệ Công nghiệp 11 (Chuẩn CV 7991 — 3 phần)
[THỜI GIAN] 45
[ĐỀ ÔN TẬP]
PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn
Câu 1: Cơ khí chế tạo có vai trò chính nào sau đây trong sản xuất và đời sống?
A. Chỉ dùng để chế biến thực phẩm
*B. Chế tạo công cụ, máy móc phục vụ các ngành kinh tế và đời sống
C. Chỉ sử dụng trong ngành nông nghiệp
D. Không liên quan đến tự động hóa
Giải thích: Cơ khí chế tạo tạo ra máy móc, thiết bị, công cụ lao động cho hầu hết các ngành sản xuất và đời sống.

Câu 2: Trong các loại vật liệu sau, vật liệu nào thuộc nhóm kim loại đen?
*A. Thép cacbon và gang
B. Hợp kim nhôm và đồng
C. Nhựa nhiệt dẻo và cao su
D. Gốm kĩ thuật và composite
Giải thích: Kim loại đen có thành phần chính là sắt (Fe) và cacbon (C), tiêu biểu là gang và thép.

Câu 3: Phương pháp gia công nào sau đây thuộc nhóm gia công không phoi?
A. Tiện trục trên máy tiện
B. Phay mặt phẳng
*C. Đúc kim loại trong khuôn cát
D. Khoan lỗ trên chi tiết
Giải thích: Đúc là phương pháp gia công không phoi (kim loại nóng chảy được rót vào khuôn để tạo hình).

Câu 4: Động cơ xăng 4 kì hoàn thành một chu trình công tác sau bao nhiêu vòng quay của trục khuỷu?
A. 1 vòng
*B. 2 vòng
C. 3 vòng
D. 4 vòng
Giải thích: Một chu trình gồm 4 hành trình (nạp, nén, cháy giãn nở, thải), tương ứng 2 vòng quay trục khuỷu.

PHẦN II. Câu trắc nghiệm đúng sai
Câu 1: Khi phân tích quy trình chế tạo một chi tiết trục bậc bằng thép C45 trong xưởng cơ khí:
a) Bước đầu tiên là đọc bản vẽ kĩ thuật và xác định yêu cầu kĩ thuật của chi tiết. (Đúng)
b) Thép C45 thuộc nhóm vật liệu phi kim loại. (Sai)
c) Máy tiện thường được dùng để gia công các bề mặt tròn xoay của trục bậc. (Đúng)
d) Kiểm tra chất lượng sản phẩm chỉ cần làm khi có sự cố hỏng hóc. (Sai)

Câu 2: Tìm hiểu về nguyên lí làm việc của động cơ đốt trong 4 kì (xăng và diesel):
a) Trong kì nạp, pít-tông đi từ điểm chết trên (ĐCT) xuống điểm chết dưới (ĐCD). (Đúng)
b) Ở động cơ diesel 4 kì, cuối kì nén nhiên liệu được phun vào xilanh và tự bốc cháy do nhiệt độ, áp suất khí nén cao. (Đúng)
c) Động cơ xăng 4 kì không cần bugi đánh lửa. (Sai)
d) Kì cháy – giãn nở là kì duy nhất sinh công cơ học trong chu trình 4 kì. (Đúng)

PHẦN III. Tự luận
Câu 1 (1.5 điểm): Trình bày ngắn gọn diễn biến 4 kì trong một chu trình làm việc của động cơ xăng 4 kì. (Mức độ: Hiểu)
Hướng dẫn chấm:
- Kì nạp (0,375đ): Xupáp nạp mở, xupáp thải đóng, pít-tông đi từ ĐCT xuống ĐCD hút hòa khí vào xilanh.
- Kì nén (0,375đ): Hai xupáp đóng, pít-tông đi từ ĐCD lên ĐCT nén hòa khí; cuối kì nén bugi bật tia lửa điện.
- Kì cháy – giãn nở (0,375đ): Hai xupáp đóng, hòa khí cháy giãn nở đẩy pít-tông đi xuống sinh công làm quay trục khuỷu.
- Kì thải (0,375đ): Xupáp thải mở, xupáp nạp đóng, pít-tông đi lên đẩy khí thải ra ngoài.

Câu 2 (1.5 điểm): Một động cơ diesel 4 kì có thể tích toàn phần Va = 800 cm³ và thể tích buồng cháy Vc = 40 cm³. Tính thể tích công tác Vh và tỉ số nén ε của động cơ. (Mức độ: Vận dụng)
Hướng dẫn chấm:
- Thể tích công tác: Vh = Va - Vc = 800 - 40 = 760 cm³ (0,75 điểm).
- Tỉ số nén: ε = Va / Vc = 800 / 40 = 20 (0,75 điểm).`;
    }

    return `[MÔN] Công nghệ CN
[KHỐI] 10
[KỲ THI] Cuối học kỳ I
[TÊN ĐỀ] Đề mẫu kiểm tra Cuối học kỳ I — Công nghệ Thiết kế & Công nghệ 10 (Chuẩn CV 7991 — 3 phần)
[THỜI GIAN] 45
[ĐỀ ÔN TẬP]
PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn
Câu 1: Tiêu chuẩn khổ giấy A4 trong vẽ kĩ thuật có kích thước (mm) là:
A. 420 × 297
*B. 297 × 210
C. 594 × 420
D. 210 × 148
Giải thích: Theo TCVN 7285:2003 (ISO 5457), khổ giấy A4 có kích thước 297 × 210 mm.

Câu 2: Trong bản vẽ kĩ thuật, nét đứt mảnh dùng để biểu diễn đối tượng nào sau đây?
A. Đường bao thấy, cạnh thấy
*B. Đường bao khuất, cạnh khuất
C. Đường tâm, đường trục đối xứng
D. Đường gióng kích thước
Giải thích: Nét đứt mảnh quy ước dùng để vẽ các cạnh khuất và đường bao khuất của vật thể.

Câu 3: Trong phương pháp chiếu góc thứ nhất (PPCG1), hình chiếu bằng được đặt ở vị trí nào so với hình chiếu đứng?
A. Bên trái hình chiếu đứng
B. Bên phải hình chiếu đứng
*C. Ở phía dưới hình chiếu đứng
D. Ở phía trên hình chiếu đứng
Giải thích: Theo PPCG1, hình chiếu bằng nằm ngay phía dưới hình chiếu đứng và hình chiếu cạnh nằm bên phải hình chiếu đứng.

Câu 4: Tỉ lệ 1 : 2 ghi trên khung tên bản vẽ kĩ thuật là loại tỉ lệ nào?
A. Tỉ lệ nguyên hình
*B. Tỉ lệ thu nhỏ
C. Tỉ lệ phóng to
D. Tỉ lệ quy ước tự do
Giải thích: Tỉ lệ 1 : 2 nghĩa là kích thước vẽ trên bản vẽ nhỏ bằng 1/2 kích thước thật của vật thể.

PHẦN II. Câu trắc nghiệm đúng sai
Câu 1: Quan sát quy định về ghi kích thước trên bản vẽ kĩ thuật cơ khí theo TCVN:
a) Đơn vị đo độ dài trên bản vẽ kĩ thuật cơ khí mặc định là milimét (mm) và không cần ghi kèm chữ mm sau con số. (Đúng)
b) Con số kích thước luôn được ghi theo kích thước thật của vật thể, không phụ thuộc vào tỉ lệ bản vẽ. (Đúng)
c) Đường kích thước được vẽ bằng nét liền đậm. (Sai)
d) Đường gióng kích thước vượt quá đường kích thước khoảng 2 – 4 mm. (Đúng)

Câu 2: Khi thực hiện quy trình thiết kế kĩ thuật một sản phẩm học tập (như giá đỡ điện thoại bằng gỗ/nhựa):
a) Bước xác định vấn đề và yêu cầu thiết kế cần thực hiện trước khi đề xuất các giải pháp. (Đúng)
b) Làm sản phẩm mẫu (nguyên mẫu) giúp kiểm chứng khả năng làm việc và phát hiện lỗi thiết kế. (Đúng)
c) Thiết kế kĩ thuật là quy trình một chiều, không bao giờ cần điều chỉnh lại giải pháp. (Sai)
d) Bản vẽ kĩ thuật là ngôn ngữ chung để trao đổi thông tin chế tạo sản phẩm chính xác. (Đúng)

PHẦN III. Tự luận
Câu 1 (1.5 điểm): Trình bày vị trí tương đối của 3 hình chiếu cơ bản (hình chiếu đứng, hình chiếu bằng, hình chiếu cạnh) trong phương pháp chiếu góc thứ nhất và nêu ý nghĩa của tỉ lệ bản vẽ 2 : 1. (Mức độ: Hiểu)
Hướng dẫn chấm:
- Vị trí 3 hình chiếu trong PPCG1 (1,0 điểm): Hình chiếu bằng đặt dưới hình chiếu đứng; hình chiếu cạnh đặt bên phải hình chiếu đứng.
- Ý nghĩa tỉ lệ 2 : 1 (0,5 điểm): Là tỉ lệ phóng to, kích thước vẽ trên bản vẽ gấp 2 lần kích thước thật của vật thể.

Câu 2 (1.5 điểm): Một chi tiết hình hộp chữ nhật có chiều dài 80 mm, chiều rộng 40 mm, chiều cao 30 mm, ở giữa mặt trên có khoét một rãnh suốt rộng 20 mm, sâu 10 mm. Hãy mô tả các bước lập bản vẽ 3 hình chiếu vuông góc cho chi tiết trên theo tỉ lệ 1 : 2. (Mức độ: Vận dụng)
Hướng dẫn chấm:
- Tính đúng kích thước vẽ theo tỉ lệ 1 : 2 (0,5 điểm): dài 40 mm, rộng 20 mm, cao 15 mm; rãnh rộng 10 mm, sâu 5 mm (vẫn ghi con số kích thước thật).
- Nêu đúng 4 bước lập bản vẽ (1,0 điểm): Phân tích hình dạng → Chọn tỉ lệ & bố trí khung vẽ → Vẽ mờ lần lượt 3 hình chiếu (chú ý nét đứt khuất nếu có) → Tô đậm, ghi kích thước và hoàn thiện khung tên.`;
  }

  async function exportSampleTechExamDocx(grade = "10") {
    const g = String(grade) === "11" ? "11" : "10";
    const D = global.docx;
    if (!D) throw new Error("Thư viện docx chưa sẵn sàng.");
    const text = getSampleTechExamText(g);
    const lines = text.split("\n");
    const children = [];

    children.push(
      makePara(`FILE MẪU ĐỀ KIỂM TRA MÔN CÔNG NGHỆ KHỐI ${g} (3 PHẦN — CHUẨN CÔNG VĂN 7991)`, {
        bold: true,
        size: SIZE_13PT,
        alignment: D.AlignmentType.CENTER,
        after: 60
      })
    );
    children.push(
      makePara("(Gồm Phần I: Trắc nghiệm nhiều lựa chọn • Phần II: Đúng/Sai • Phần III: Tự luận — Không có Trả lời ngắn. Giáo viên chỉnh sửa trực tiếp rồi nhập lên hệ thống.)", {
        italics: true,
        size: SIZE_12PT,
        alignment: D.AlignmentType.CENTER,
        after: 160
      })
    );

    lines.forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line) {
        children.push(makePara("", { before: 20, after: 40 }));
        return;
      }
      const isHeading = /^(PHẦN\s+(I|II|III)\b|\[[A-ZÀ-Ỹ\s]+\])/i.test(line);
      const isQuestion = /^Câu\s+\d+/i.test(line);
      const isGuide = /^(Hướng dẫn chấm|Giải thích):/i.test(line);
      children.push(
        makePara(line, {
          bold: isHeading || isQuestion,
          italics: isGuide,
          size: isHeading ? SIZE_13PT : SIZE_12PT,
          before: isHeading ? 120 : (isQuestion ? 70 : 15),
          after: isHeading ? 50 : 25
        })
      );
    });

    const filename = `Mau_De_CongNghe_Khoi${g}_3Phan.docx`;
    await downloadDocx(makeA4Document(children), filename);
    return filename;
  }

  global.WordExporter = {
    exportExamToWordDocx,
    exportMatrixToWordDocx,
    exportAnswerKeyToWordDocx,
    exportSampleTechExamDocx,
    getSampleTechExamText,
    getStructureFlags,
    getSubjectDisplayName,
    getSubjectFileSlug
  };
})(window);
