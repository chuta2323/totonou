/** @file @brief MindmapのSVGから端末内でPNGを生成する。 */
const ImageExport = (() => {
  const MAX_SIDE = 4096;
  const MAX_PIXELS = 12_000_000;

  /** @brief Canvasの寸法を制限し、マップ全体の縦横比を維持する。
   * @param [in] width SVGの幅
   * @param [in] height SVGの高さ
   * @return 安全な画像寸法 */
  function rasterSize(width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw Error('画像の寸法が正しくありません。');
    const scale = Math.min(2,MAX_SIDE/Math.max(width,height),Math.sqrt(MAX_PIXELS/(width*height)));
    return {width:Math.max(1,Math.floor(width*scale)),height:Math.max(1,Math.floor(height*scale))};
  }

  /** @brief CanvasをPNGのBlobに変換する。
   * @param [in] canvas 描画済みCanvas
   * @return PNGのBlobのPromise */
  function encodeCanvas(canvas: HTMLCanvasElement): Promise<Blob> {
    return new Promise((resolve,reject) => {
      canvas.toBlob(blob => {
        if (blob && blob.type === 'image/png' && blob.size > 0) {
          resolve(blob);
        } else {
          reject(Error('画像の生成に失敗しました。'));
        }
      },'image/png');
    });
  }

  /** @brief 全体SVGを安全な寸法で描画してPNGを生成する。
   * @param [in] svg Tree.toSvgの出力
   * @return PNGのBlobのPromise */
  async function create(svg: string): Promise<Blob> {
    const size = svg.match(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="([\d.]+)" height="([\d.]+)"/);
    if (!size) throw Error('マップの寸法を取得できません。');
    const {width,height} = rasterSize(Number(size[1]),Number(size[2]));
    // viewBoxを維持し、SVGのデコード時点からメモリ使用量を制限する。
    const resized = svg.replace(size[0],'<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"');
    const url = URL.createObjectURL(new Blob([resized],{type:'image/svg+xml;charset=utf-8'}));
    const canvas = document.createElement('canvas');
    try {
      const image = new Image();
      await new Promise<void>((resolve,reject) => {
        image.onload = () => resolve();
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
      return await encodeCanvas(canvas);
    } finally {
      canvas.width = 1;
      canvas.height = 1;
      URL.revokeObjectURL(url);
    }
  }
  return {rasterSize,create};
})();

export default ImageExport;
