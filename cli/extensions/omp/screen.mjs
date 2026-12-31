// One keyboard screen for every decision: a title, a few lines, options and an optional scrollable body (diff, plan).
// Drawn with OMP's plain-rows overlay; hosts without it get the same choices through select/confirm.
const ESC = "\x1b[";
const noColor = () => Boolean(process.env.NO_COLOR);
const paint = { dim: s => noColor() ? String(s) : ESC + "2m" + s + ESC + "0m", bold: s => noColor() ? String(s) : ESC + "1m" + s + ESC + "0m",
  green: s => noColor() ? String(s) : ESC + "32m" + s + ESC + "0m", red: s => noColor() ? String(s) : ESC + "31m" + s + ESC + "0m",
  cyan: s => noColor() ? String(s) : ESC + "36m" + s + ESC + "0m" };
export const clean = (value) => String(value ?? "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");

// Legacy and kitty (CSI-u) encodings of the few keys used here; key releases are ignored.
export function parseKey(data) {
  const text = String(data);
  if (/^\x1b\[[\d;]*:3[A-Za-z~]$/.test(text)) return null;
  const kitty = /^\x1b\[(\d+)(?:;\d+(?::\d+)?)?u$/.exec(text);
  const code = kitty ? String.fromCodePoint(Number(kitty[1])) : text;
  if (code === "\x1b") return "escape";
  if (code === "\r" || code === "\n") return "enter";
  const arrow = /^\x1b(?:O|\[(?:1;\d+(?::\d+)?)?)([ABHF])$/.exec(text)?.[1];
  if (arrow) return { A: "up", B: "down", H: "home", F: "end" }[arrow];
  if (/^\x1b\[5(?:;\d+)?~$/.test(text)) return "pageup";
  if (/^\x1b\[6(?:;\d+)?~$/.test(text)) return "pagedown";
  return /^[ -~]$/.test(code) ? code : null;
}

export function colorDiff(patch) {
  // Lines still owed by the current hunk. Inside it everything is content, even an added "++ x" that looks like a header.
  let before = 0, after = 0;
  return clean(patch).split("\n").map(line => {
    const text = line.replace(/\t/g, "  ");
    if (before > 0 || after > 0) {
      if (line.startsWith("+")) { after--; return paint.green(text); }
      if (line.startsWith("-")) { before--; return paint.red(text); }
      if (!line.startsWith("\\")) { before--; after--; }
      return text;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunk) { before = Number(hunk[1] ?? 1); after = Number(hunk[2] ?? 1); return paint.cyan(text); }
    if (/^(?:index |similarity |old mode|new mode)/.test(line)) return null;
    if (line.startsWith("diff --git ")) return "\n" + paint.bold(text.replace(/^diff --git a\/(.*) b\/\1$/, "$1"));
    if (/^(?:\+\+\+|---) /.test(line)) return null;
    return line.startsWith("+") ? paint.green(text) : line.startsWith("-") ? paint.red(text) : text;
  }).filter(line => line !== null).flatMap(line => line.split("\n"));
}

const cells = char => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]|\p{Emoji_Presentation}/u.test(char) ? 2 : /\p{Mark}|\ufe0f|\u200d/u.test(char) ? 0 : 1;
// Breaks a row at the terminal width; a row painted in one colour keeps it on every piece.
export function wrap(line, width) {
  const [, open, text] = /^((?:\x1b\[\d+m)?)([\s\S]*?)(?:\x1b\[0m)?$/.exec(line);
  const pieces = [];
  let piece = "", used = 0;
  for (const char of text) {
    const size = cells(char);
    if (used + size > width) {
      const space = piece.lastIndexOf(" ");
      const cut = open || space < piece.length / 2 ? piece.length : space + 1; // diff rows break exactly, sentences at a space
      pieces.push(piece.slice(0, cut)); piece = piece.slice(cut);
      used = [...piece].reduce((sum, item) => sum + cells(item), 0);
    }
    piece += char; used += size;
  }
  pieces.push(piece);
  return open ? pieces.map(item => open + item + ESC + "0m") : pieces;
}

// options: [{ key, label, desc? }] with optional { heading } section markers; the option with key
// "view" opens the body instead of closing. Resolves with a key or undefined (Esc).
// Headings are never selectable: cursor and Enter skip them, and they stay out of the legacy select.
export async function ask(ctx, { title, lines = [], options, body = [], start = 0, scrollMenu = false, escape = scrollMenu ? "volta" : "fecha" }) {
  const entries = options.map(entry => entry.heading ? { heading: clean(entry.heading) } :
    { key: entry.key, label: clean(entry.label), ...(entry.desc ? { desc: clean(entry.desc) } : {}) });
  const pickable = entries.map((entry, index) => entry.heading ? null : index).filter(index => index !== null);
  const cursorOf = at => pickable[Math.max(0, Math.min(pickable.length - 1, at))];
  if (typeof ctx.ui.custom !== "function") {
    const flat = entries.filter(entry => !entry.heading);
    const headings = entries.filter(entry => entry.heading).map(entry => entry.heading + ":");
    for (;;) {
      const label = await ctx.ui.select([title, ...lines, ...headings].map(clean).join("\n"), flat.map(option => option.label));
      const picked = flat.find(option => option.label === label)?.key;
      if (picked !== "view") return picked;
      await ctx.ui.confirm(title, body.join("\n").replace(/\x1b\[\d+m/g, ""));
    }
  }
  return ctx.ui.custom((ui, _theme, _keys, done) => {
    let cursor = cursorOf(start), viewing = false, top = 0, columns = 80;
    let menuTop = 0, menuLimit = 0, menuHeight = 1, followCursor = true, lost = false;
    const visibleChoices = new Set();
    const rows = () => ui.size?.().rows ?? 24;
    const heading = () => wrap(clean(title), columns - 2).slice(0, Math.max(1, rows() - 7));
    const capacity = keys => Math.max(1, rows() - heading().length - 2 - wrap(keys, columns - 2).length);
    const scrollKeys = (at, total) => "↑↓ rola · PgUp/PgDn página · Esc volta   " + at + "/" + total;
    const height = total => capacity(scrollKeys(total, total));
    const bodyRows = () => body.flatMap(line => wrap(line, columns - 2));
    const wide = () => columns >= 100; // descriptions only where the mockup shows them (120 columns)
    const pad = Math.min(Math.max(0, ...entries.filter(entry => !entry.heading).map(entry => [...entry.label].length)) + 2, 60);
    const optionRows = entry => {
      const rows = wrap(entry.label, columns - 4);
      if (!wide() || !entry.desc) return rows;
      const descRows = wrap(entry.desc, Math.max(8, columns - 4 - pad));
      return Array.from({ length: Math.max(rows.length, descRows.length) }, (_, i) =>
        (rows[i] ?? "") + " ".repeat(Math.max(0, pad - [...(rows[i] ?? "")].length)) + (descRows[i] ? paint.dim(descRows[i]) : ""));
    };
    // The host centres a short screen over a blank one: fill it, with the heading on top and the keys right below the content.
    const page = (content, keys) => {
      const rule = paint.dim("─".repeat(columns));
      const screen = [...heading().map(line => " " + paint.bold(line)), rule, ...content.map(line => " " + line), rule, ...wrap(keys, columns - 2).map(line => " " + paint.dim(line))];
      return [...screen, ...Array(Math.max(0, rows() - screen.length)).fill("")];
    };
    return {
      render(width) {
        columns = Math.max(20, Number(width) || 80);
        if (viewing) {
          const all = bodyRows();
          const count = height(all.length);
          top = Math.max(0, Math.min(top, all.length - count));
          const shown = all.slice(top, top + count);
          return page(shown, scrollKeys(top + shown.length, all.length));
        }
        const text = lines.flatMap(line => clean(line).split("\n")).flatMap(line => wrap(line, columns - 2));
        // Approval and result dialogs can overflow too, especially after a resize.
        const content = text.length ? [...text, ""] : [];
        const spans = [];
        entries.forEach((entry, index) => {
          if (entry.heading) {
            if (content.length) content.push("");
            content.push(...wrap(entry.heading, columns - 2).map(line => paint.bold(line)));
            return;
          }
          const pieces = optionRows(entry);
          spans[index] = { from: content.length, to: content.length + pieces.length };
          content.push(...pieces.map((p, j) => index === cursor ? paint.cyan((j ? "  " : "❯ ") + p) : "  " + p));
        });
        const caption = (lost ? "Opção fora da tela — use ↑↓ ou PgUp/PgDn   " : "") + "↑↓ escolhe · Enter confirma · Esc " + escape;
        const keys = content.length > capacity(caption) ? caption + " · PgUp/PgDn rola" : caption;
        menuHeight = capacity(keys);
        menuLimit = Math.max(0, content.length - menuHeight);
        if (followCursor) menuTop = Math.min(spans[cursor].from, Math.max(menuTop, spans[cursor].to - menuHeight));
        menuTop = Math.max(0, Math.min(menuTop, menuLimit));
        visibleChoices.clear();
        spans.forEach((span, i) => { if (span && span.from >= menuTop && span.to <= menuTop + menuHeight) visibleChoices.add(i); });
        return page(content.slice(menuTop, menuTop + menuHeight), keys);
      },
      handleInput(data) {
        const key = parseKey(data);
        if (!key) return;
        if (!viewing) {
          followCursor = key !== "pageup" && key !== "pagedown";
          lost = false;
          if (key === "enter" && !visibleChoices.has(cursor)) { lost = true; return ui.requestRender(); }
          if (!followCursor) {
            menuTop = Math.max(0, Math.min(menuLimit, menuTop + (key === "pageup" ? -1 : 1) * menuHeight));
            return ui.requestRender();
          }
        }
        if (viewing) {
          const total = bodyRows().length;
          const count = height(total);
          const last = Math.max(0, total - count);
          if (key === "escape" || key === "q") viewing = false;
          else top = Math.max(0, Math.min(last, key === "up" ? top - 1 : key === "down" ? top + 1 : key === "pageup" ? top - count : key === "pagedown" || key === " " ? top + count : key === "home" ? 0 : key === "end" ? last : top));
        } else if (key === "escape") return done(undefined);
        else if (key === "up" || key === "down") {
          const at = pickable.indexOf(cursor);
          cursor = pickable[(at + (key === "down" ? 1 : pickable.length - 1)) % pickable.length];
        }
        else if (key === "enter") {
          if (entries[cursor].key !== "view") return done(entries[cursor].key);
          viewing = true; top = 0;
        }
        ui.requestRender();
      }
    };
  }, { overlay: true, fullscreen: true });
}
