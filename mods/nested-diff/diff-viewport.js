import { div } from "gpui-kit";
import { Scrollbar, v_virtual_list } from "gpui-base";

const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Match the stock Changes view's tab spacing and wide-glyph width estimate.
export function prepareDiff(rows) {
  let width = 300;
  const measured = rows.map((row) => {
    const text = row.text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));
    let columns = text.length;
    for (const glyph of text.match(wideGlyph) ?? []) {
      if (glyph.length === 1) columns++;
    }
    width = Math.max(width, columns * 7 + 60);
    return { ...row, text };
  });
  return { rows: measured, width };
}

export function diffViewport(id, width, rows, rowHeight, renderRow) {
  const horizontal = id + "-horizontal";
  return div().absolute().inset_0()
    .child(div().id(horizontal).absolute().inset_0().bottom(10).right(10).overflow_x_scroll()
      .child(div().w_full().min_w(width).h_full().flex_none()
        .child(v_virtual_list(id, rows.length, rowHeight, (i) => String(i),
          (range) => rows.slice(range.start, range.end).map(renderRow)).size_full())))
    .child(Scrollbar.horizontal(horizontal).absolute().inset_0().right(10).mode("always").viewport_from_layout())
    .child(Scrollbar.vertical(id).absolute().inset_0().bottom(10).mode("always").viewport_from_layout());
}
