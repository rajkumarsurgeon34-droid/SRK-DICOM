import dicomParser from 'dicom-parser';
import { Decoder as LosslessDecoder } from 'jpeg-lossless-decoder-js';
import jpegDecode from 'jpeg-js/lib/decoder.js';
import JpegImage12 from './cdil/package/dist/esm/codecs/jpeg.js';
import { inflateSync, unzipSync } from 'fflate';
window.SRKV = { dicomParser, LosslessDecoder, jpegDecode, JpegImage12, inflateSync, unzipSync };
