/** @file @brief Convert a local image into the document's bounded embedded format. */
import {Tree} from '../../domain/document.ts';

const MAX_FILE_BYTES = 20_000_000;
const MAX_SIDE = 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** @brief Resize supported images locally and preserve the existing document size limit.
 * @param [in] file Selected, captured or pasted image.
 * @return Embedded image URL.
 */
export async function prepareImage(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES || !IMAGE_TYPES.includes(file.type)) {
    throw Error('PNG・JPEG・WebP（20 MB以内）を選択してください。');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
    if (!longestSide) throw Error('画像を読み込めません。');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw Error('画像の変換に対応していません。');
    let scale = Math.min(1, MAX_SIDE / longestSide);
    for (let attempt = 0; attempt < 10; attempt++) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL('image/webp', 0.82);
      if (Tree.imageInfo('![](' + src + ')')) return src;
      scale *= 0.75;
    }
    throw Error('画像を埋め込み可能な容量まで縮小できません。');
  } finally {
    URL.revokeObjectURL(url);
  }
}
