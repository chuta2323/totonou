/** @file @brief Shared save and document status. */
/** @brief Keep interactive map tools outside live status announcements.
 * @param [in] props Document status and optional map controls.
 * @return Editor footer.
 */
export function Footer({message, count, mapControls, zoom, changeZoom}: {
  message: string;
  count: number;
  mapControls: React.ReactNode;
  zoom: number;
  changeZoom: (value: number) => void;
}) {
  return <footer>
    <div role="status"><span className="footer-status">{message}</span> <span>{count} 項目</span> <span>Ver.{import.meta.env.PACKAGE_VERSION} · <a href="https://github.com/chuta2323/totonou/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT License</a></span></div>
    {mapControls && <div className="map-tools">
      {mapControls}
      <div className="zoom-control">
      <button className="actual-size" aria-label="等倍に戻す" title="等倍に戻す（100%）" onClick={() => changeZoom(1)}>{Math.round(zoom * 100)}%</button>
      <button aria-label="縮小" onClick={() => changeZoom(Math.max(.05, zoom - .1))}>−</button><input aria-label="倍率" type="range" min="5" max="200"
        value={Math.round(zoom * 100)} onChange={event => changeZoom(Number(event.target.value) / 100)}/>
      <button aria-label="拡大" onClick={() => changeZoom(Math.min(2, zoom + .1))}>＋</button></div>
    </div>}
  </footer>;
}
