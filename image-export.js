/** @file @brief MindmapのSVGから端末内でPNG・画像PDFを生成する。 */
'use strict';
const ImageExport = (() => {
  const MAX_SIDE = 4096;
  const MAX_PIXELS = 12_000_000;
  const JPEG_QUALITY = .95;
  const POINTS_PER_PIXEL = .75;

  /** @brief Canvasの寸法を制限し、マップ全体の縦横比を維持する。
   * @param [in] width SVGの幅
   * @param [in] height SVGの高さ
   * @return 安全な画像寸法 */
  function rasterSize(width,height) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw Error('画像の寸法が正しくありません。');
    const scale = Math.min(2,MAX_SIDE/Math.max(width,height),Math.sqrt(MAX_PIXELS/(width*height)));
    return {width:Math.max(1,Math.floor(width*scale)),height:Math.max(1,Math.floor(height*scale))};
  }

  /** @brief 指定の画像形式でCanvasをBlobに変換する。
   * @param [in] canvas 描画済みCanvas
   * @param [in] type MIMEタイプ
   * @param [in] quality JPEG品質
   * @return 画像BlobのPromise */
  function encodeCanvas(canvas,type,quality) {
    return new Promise((resolve,reject) => {
      canvas.toBlob(blob => {
        if (blob && blob.type === type && blob.size > 0) {
          resolve(blob);
        } else {
          reject(Error('画像の生成に失敗しました。'));
        }
      },type,quality);
    });
  }

  /** @brief JPEGを1ページの画像PDFとして格納する。文字・画像・線を一枚の図として維持する。
   * @param [in] jpeg JPEG画像のバイト列
   * @param [in] width 画像幅
   * @param [in] height 画像高さ
   * @return PDFのBlob */
  function jpegPdf(jpeg,width,height) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE || jpeg.length < 4 || jpeg[0] !== 255 || jpeg[1] !== 216 || jpeg[jpeg.length-2] !== 255 || jpeg[jpeg.length-1] !== 217) throw Error('PDF用画像が正しくありません。');
    const encoder = new TextEncoder();
    const parts = [], offsets = [0];
    let length = 0;
    /** @brief PDFのASCII文字列またはバイト列を追加する。
     * @param [in] part 追加内容 */
    function append(part) {
      const bytes = typeof part === 'string' ? encoder.encode(part) : part;
      parts.push(bytes);
      length += bytes.byteLength;
    }
    /** @brief 間接オブジェクトとクロスリファレンス用の位置を記録する。
     * @param [in] id オブジェクト番号
     * @param [in] content オブジェクト本体の配列 */
    function object(id,content) {
      offsets[id] = length;
      append(id+' 0 obj\n');
      for (const part of content) append(part);
      append('\nendobj\n');
    }
    const pageWidth = width*POINTS_PER_PIXEL, pageHeight = height*POINTS_PER_PIXEL;
    append('%PDF-1.4\n');
    append(new Uint8Array([37,226,227,207,211,10]));
    object(1,['<< /Type /Catalog /Pages 2 0 R >>']);
    object(2,['<< /Type /Pages /Kids [3 0 R] /Count 1 >>']);
    object(3,['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+pageWidth+' '+pageHeight+'] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>']);
    object(4,['<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.byteLength+' >>\nstream\n',jpeg,'\nendstream']);
    const content = 'q\n'+pageWidth+' 0 0 '+pageHeight+' 0 0 cm\n/Im0 Do\nQ\n';
    object(5,['<< /Length '+encoder.encode(content).byteLength+' >>\nstream\n',content,'endstream']);
    const xref = length;
    append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
    for (const offset of offsets.slice(1)) append(String(offset).padStart(10,'0')+' 00000 n \n');
    append('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
    return new Blob(parts,{type:'application/pdf'});
  }

  /** @brief 全体SVGを安全な寸法で描画してPNGまたはPDFを生成する。
   * @param [in] svg Tree.toSvgの出力
   * @param [in] format pngまたはpdf
   * @return 出力BlobのPromise */
  async function create(svg,format) {
    if (!['png','pdf'].includes(format)) throw Error('画像の出力形式が正しくありません。');
    const size = svg.match(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="([\d.]+)" height="([\d.]+)"/);
    if (!size) throw Error('マップの寸法を取得できません。');
    const {width,height} = rasterSize(Number(size[1]),Number(size[2]));
    // viewBoxを維持し、SVGのデコード時点からメモリ使用量を制限する。
    const resized = svg.replace(size[0],'<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"');
    const url = URL.createObjectURL(new Blob([resized],{type:'image/svg+xml;charset=utf-8'}));
    const canvas = document.createElement('canvas');
    try {
      const image = new Image();
      await new Promise((resolve,reject) => {
        image.onload = resolve;
        image.onerror = () => reject(Error('マップ画像を生成できません。'));
        image.src = url;
      });
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d',{alpha:false});
      if (!context) throw Error('画像の変換に対応していません。');
      context.fillStyle = '#FAF8F2';
      context.fillRect(0,0,width,height);
      context.drawImage(image,0,0,width,height);
      if (format === 'png') return await encodeCanvas(canvas,'image/png');
      const jpeg = await encodeCanvas(canvas,'image/jpeg',JPEG_QUALITY);
      return jpegPdf(new Uint8Array(await jpeg.arrayBuffer()),width,height);
    } finally {
      canvas.width = 1;
      canvas.height = 1;
      URL.revokeObjectURL(url);
    }
  }
  return {rasterSize,jpegPdf,create};
})();
