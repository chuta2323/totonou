/** @file @brief Existing SVG to PNG renderer interface. */
declare const ImageExport: {create(svg: string): Promise<Blob>};
export default ImageExport;
