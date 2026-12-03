// Tiny DOM helper used by the side panels and the guide.
//
//   h('button', { class: 'btn', onclick: go }, 'Label')
//
// attrs: 'class', 'html' (innerHTML), 'on…' (event listeners), 'value',
// 'checked', anything else becomes an attribute (true = present, null/false =
// left off). Children can be strings, elements, arrays, or null (skipped).
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

// True on phones and tablets (the main pointer is a finger), for wording like
// "tap" vs "click" and for hiding keyboard shortcuts.
export const isTouch = () => matchMedia('(pointer: coarse)').matches;

// True when the window is narrow enough for the phone layout: parts, details and
// the wiring check become panels you open from the tab bar at the bottom.
// Keep the width in sync with the @media rule in css/app.css.
export const isPhoneLayout = () => matchMedia('(max-width: 900px)').matches;
