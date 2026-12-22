/** @file @brief Preserve node input focus, size and the iOS page scale while editing. */
import {useLayoutEffect, useRef, useState, type RefObject} from 'react';

/** @brief Keep viewport and input handling scoped to the lifetime of one inline editor.
 * @param [in] field Stable textarea reference.
 * @param [in] active Whether a node editor is mounted.
 * @param [in] value Current draft.
 * @param [in] maxWidth Maximum editor width before map scaling.
 * @param [in] advance Handles a software keyboard Return without a keydown.
 * @return Unscaled editor size. */
export function useInlineEditor(field: RefObject<HTMLTextAreaElement | null>, active: boolean, value: string, maxWidth: number, advance: (event: InputEvent) => void) {
  const [size, setSize] = useState({w: 64, h: 48});
  const canvas = useRef<HTMLCanvasElement | undefined>(undefined);
  const handler = useRef(advance);
  handler.current = advance;

  useLayoutEffect(() => {
    const editor = field.current;
    if (!active || !editor) return;
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const original = viewport?.content;
    const lock = viewport && appleTouch && window.matchMedia('(pointer: coarse)').matches && Math.abs((window.visualViewport?.scale ?? 1) - 1) <= .01;
    // Safari may magnify a transformed/small input even with a 16px font. Lock before focus,
    // but do not overwrite a page zoom the user deliberately set before editing.
    if (lock) {
      viewport.content = original + ',minimum-scale=1,maximum-scale=1';
    }
    /** @brief Receive Return on keyboards that only emit beforeinput. */
    function beforeInput(event: InputEvent) {
      handler.current(event);
    }
    editor.addEventListener('beforeinput', beforeInput);
    editor.focus({preventScroll: true});
    editor.select();
    return () => {
      editor.removeEventListener('beforeinput', beforeInput);
      if (lock && original !== undefined) {
        viewport.content = original;
      }
    };
  }, [active, field]);

  useLayoutEffect(() => {
    const editor = field.current;
    if (!active || !editor) return;
    const style = getComputedStyle(editor);
    canvas.current ??= document.createElement('canvas');
    const context = canvas.current.getContext('2d');
    let width = maxWidth;
    if (context) {
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const inset = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      let textWidth = 0;
      for (const line of value.split('\n')) {
        textWidth = Math.max(textWidth, context.measureText(line).width);
      }
      width = Math.max(64, Math.min(maxWidth, Math.ceil(textWidth + inset + 4)));
    }
    const previous = {height: editor.style.height, width: editor.style.width, flex: editor.style.flex};
    editor.style.flex = 'none';
    editor.style.width = width + 'px';
    editor.style.height = '0px';
    const border = editor.offsetHeight - editor.clientHeight;
    const height = Math.max(48, editor.scrollHeight + border);
    Object.assign(editor.style, previous);
    setSize(previous => previous.w === width && previous.h === height ? previous : {w: width, h: height});
  }, [active, field, value, maxWidth]);
  return size;
}
