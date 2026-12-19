/** @file @brief Shared save and document status. */
/** @brief Show the current host message and item count. */
export function Footer({message, count}: {message: string; count: number}) {
  return <footer role="status">{message} <span>{count} 項目</span></footer>;
}
