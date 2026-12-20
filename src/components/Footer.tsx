/** @file @brief Shared save and document status. */
/** @brief Show the current host message and item count. */
export function Footer({message, count}: {message: string; count: number}) {
  return <footer role="status"><span className="footer-status">{message}</span> <span>{count} 項目</span> <span>Ver.{import.meta.env.PACKAGE_VERSION} · <a href="https://github.com/chuta2323/totonou/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT License</a></span></footer>;
}
