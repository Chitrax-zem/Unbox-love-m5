// Loaded only when someone saves a card. All text and artwork stay on this device.
function wrap(ctx, text, width) {
  const lines = [];
  const segmenter = typeof Intl.Segmenter === 'function' && new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const trial = line ? line + ' ' + word : word;
      if (ctx.measureText(trial).width <= width) { line = trial; continue; }
      if (line) lines.push(line);
      line = '';
      const parts = segmenter ? Array.from(segmenter.segment(word), x => x.segment) : Array.from(word);
      for (const part of parts) {
        if (line && ctx.measureText(line + part).width > width) { lines.push(line); line = ''; }
        line += part;
      }
    }
    lines.push(line);
  }
  return lines;
}

export async function downloadCard(paper, to, text) {
  const style = getComputedStyle(paper);
  const colour = name => style.getPropertyValue('--' + name).trim();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = 'italic 56px Georgia, serif';
  const bold = 'bold italic 55px Georgia, serif';
  ctx.font = bold;
  const greeting = to ? wrap(ctx, to, 830) : [];
  ctx.font = font;
  const words = wrap(ctx, text, 830);
  const block = (greeting.length + words.length) * 77 + (to ? 36 : 0);
  const h = Math.max(1350, block + 565);
  canvas.width = 1080;
  canvas.height = h;
  ctx.fillStyle = colour('stock');
  ctx.fillRect(0, 0, 1080, h);
  ctx.strokeStyle = colour('accent');
  ctx.lineWidth = 4;
  ctx.strokeRect(43, 43, 994, h - 86);
  ctx.setLineDash([4, 12]);
  ctx.lineWidth = 2;
  ctx.strokeRect(60, 60, 960, h - 120);
  ctx.textAlign = 'center';
  ctx.fillStyle = colour('accent');
  ctx.font = '52px Georgia, serif';
  ctx.fillText('✦   ♡   ✦', 540, 178);
  ctx.fillStyle = colour('ink-card');
  let y = 238 + (h - 565 - block) / 2 + 56;
  ctx.font = bold;
  for (const line of greeting) { ctx.fillText(line, 540, y, 840); y += 77; }
  if (to) y += 36;
  ctx.font = font;
  for (const line of words) { ctx.fillText(line, 540, y, 840); y += 77; }
  const pip = paper.querySelector('img');
  try {
    await pip.decode();
    ctx.drawImage(pip, 425, h - 369, 230, 230);
  } catch { /* The card still works if the optional illustration failed. */ }
  ctx.font = 'bold 33px Georgia, serif';
  ctx.fillText('Unbox Love', 540, h - 91);
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png || !paper.isConnected) throw new Error('Card unavailable');
  const link = document.createElement('a');
  link.download = 'Unbox-Love-card.png';
  link.href = URL.createObjectURL(png);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
