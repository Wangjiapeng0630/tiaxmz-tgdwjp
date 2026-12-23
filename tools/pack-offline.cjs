// Regenerate the browser-only dependencies. See README for versions and inputs.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

const dir = path.resolve(process.argv[2] || '.');
const out = path.resolve(__dirname, '../wizard/vendor');
const modules = path.join(dir, 'node_modules');
const {unzipSync} = require(path.join(modules, 'fflate'));
fs.mkdirSync(out, {recursive:true});
const read = name => fs.readFileSync(path.join(modules, name));
const b64 = buf => Buffer.from(buf).toString('base64');
function packageFile(name, key, data) {
  // Classic scripts also work for file://. No model server, CDN or browser extensions required.
  fs.writeFileSync(path.join(out, name), 'globalThis.' + key + '=' + JSON.stringify(data) + ';\n');
}
const zip = fs.readFileSync(path.join(dir,'ppocr.zip'));
if (createHash('sha256').update(zip).digest('hex') !== 'd0f37e8f301c873bd568c310df8b157049575f92201662a4c6cc4d2293fcda44')
  throw Error('Expected the PP-OCRv5 mobile release listed in README');
const models = unzipSync(zip);
packageFile('ocr.bin.js', 'IO_OCR', {
  ort: b64(read('onnxruntime-web/dist/ort.wasm.min.mjs')),
  runtime: b64(read('onnxruntime-web/dist/ort-wasm-simd-threaded.mjs')),
  wasm: b64(read('onnxruntime-web/dist/ort-wasm-simd-threaded.wasm')),
  pipeline: b64(read('esearch-ocr/dist/esearch-ocr.js')),
  det: b64(models['ppocr_v5_mobile_det.onnx']),
  rec: b64(models['ppocr_v5_mobile_rec.onnx']),
  dict: b64(models['ppocrv5_dict.txt'])
});
packageFile('pdf.bin.js', 'IO_PDF', {
  core: b64(read('pdfjs-dist/build/pdf.min.mjs')),
  worker: b64(read('pdfjs-dist/build/pdf.worker.min.mjs'))
});
fs.writeFileSync(path.join(out,'fflate.js'), read('fflate/umd/index.js'));
for(const pkg of ['esearch-ocr', 'pdfjs-dist', 'fflate'])
  fs.writeFileSync(path.join(out,pkg+'-LICENSE.txt'),read(pkg+'/LICENSE'));
for(const file of ['ort-license.txt','paddle-license.txt'])
  fs.copyFileSync(path.join(dir,file),path.join(out,file));
