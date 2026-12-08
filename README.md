<div align="center">

# SRK DICOM

**A DICOM medical image viewer for Android and Windows — by Dr. M. Rajkumar, MBBS, DNB General Surgery**

Open CT, MR, X-ray, ultrasound and other DICOM images on your phone or PC.
Everything stays on your device — nothing is uploaded.

### ⬇️ [Download the latest build](../../releases/latest)

**Android:** `SRK-DICOM.apk` · **Windows 11:** setup `.exe` or `SRK-DICOM-Portable.exe`

</div>

---

## Features

- Opens single files, whole folders, CD exports and **.zip** files
- Compressed images: JPEG baseline & 12-bit extended, JPEG Lossless, JPEG-LS, JPEG 2000 (and HTJ2K where supported), RLE, Deflate
- Enhanced multi-frame CT/MR, colour (RGB / YBR / palette) and ultrasound images
- Window / level by drag + presets (abdomen, liver, lung, bone, brain, subdural, stroke, angio…)
- Zoom, pan, rotate, flip, invert, stack scrolling, cine loop
- Measurements: length (mm), angle, ellipse ROI (mean / SD / min / max HU, area), point HU
- **MPR** — axial, coronal and sagittal reformats with colour cross-reference lines
- 1, 2 or 4 view layouts, orientation markers (R/L, A/P, H/F)
- DICOM tag browser with search
- Export the current view as PNG, hide patient details for teaching
- Touch: pinch to zoom, double-tap to fit

> **Not for primary diagnosis.** For education, review and second-look use.

## Building

The whole app is one web page (`www/index.html`) built from `src/` and `vendor/`:

```
python3 build.py        # rebuilds www/index.html
```

Every push to `main` runs GitHub Actions, which builds the Android APK (Capacitor) and the
Windows installer + portable exe (Electron) and publishes them on the **latest** release.

## Credits & licences

Inspired by **[Weasis](https://github.com/nroduit/Weasis)** by Nicolas Roduit (EPL 2.0 / Apache 2.0) —
SRK DICOM is a new, independent implementation and contains no Weasis code.

Uses [dicomParser](https://github.com/cornerstonejs/dicomParser) (MIT),
[jpeg-lossless-decoder-js](https://github.com/rii-mango/JPEGLosslessDecoderJS) (MIT),
[jpeg-js](https://github.com/jpeg-js/jpeg-js) (BSD-3), [fflate](https://github.com/101arrowz/fflate) (MIT),
the pdf.js-derived 12-bit JPEG decoder from cornerstone (Apache 2.0),
and the Cornerstone [OpenJPEG](https://github.com/cornerstonejs/codecs) and [CharLS](https://github.com/cornerstonejs/codecs) WebAssembly codecs (BSD).

SRK DICOM itself: © Dr. M. Rajkumar, Apache 2.0.
