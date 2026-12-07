function renderResultCanvases(resultData) {
  const W = 1240;
  const H = 1754;
  const participants = resultData.participants || [];
  const rowsPerPage = 20;
  const totalPages = Math.max(1, Math.ceil(participants.length / rowsPerPage));
  const canvases = [];

  for (let page = 0; page < totalPages; page++) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#09090b';
    ctx.beginPath();
    ctx.roundRect(64, 58, W - 128, 150, 28);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(String(resultData.challengeName || 'Challenge Results').slice(0, 42), 104, 125);

    ctx.fillStyle = '#d4d4d8';
    ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const dateStr = resultData.finishedAt ? new Date(resultData.finishedAt).toLocaleString() : '';
    const subtitle = resultData.studentOnly
      ? `Personal Result   •   ${dateStr}`
      : `${participants.length} Participants   •   ${dateStr}`;
    ctx.fillText(subtitle, 104, 172);

    let y = 265;
    ctx.fillStyle = '#71717a';
    ctx.font = 'bold 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText('RANK', 96, y);
    ctx.fillText('PARTICIPANT', 220, y);
    ctx.fillText('CORRECT', 770, y);
    ctx.fillText('POINTS', 1020, y);

    ctx.strokeStyle = '#e4e4e7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(64, y + 18);
    ctx.lineTo(W - 64, y + 18);
    ctx.stroke();

    y += 42;
    const slice = participants.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

    slice.forEach((p, idx) => {
      const rowY = y + idx * 66;
      ctx.fillStyle = p.rank <= 3 ? '#f4f4f5' : '#fafafa';
      ctx.strokeStyle = p.rank === 1 ? '#09090b' : '#e4e4e7';
      ctx.lineWidth = p.rank === 1 ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(64, rowY, W - 128, 54, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#09090b';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const rankLabel = p.rank === 1 ? '#1 (1st)' : p.rank === 2 ? '#2 (2nd)' : p.rank === 3 ? '#3 (3rd)' : `#${p.rank}`;
      ctx.fillText(rankLabel, 90, rowY + 35);

      ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText(String(p.name || '').slice(0, 32), 220, rowY + 35);

      ctx.fillStyle = '#52525b';
      ctx.fillText(`${p.correctCount} / ${p.totalQuestions}`, 770, rowY + 35);

      ctx.fillStyle = p.disconnected ? '#ef4444' : '#09090b';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const ptsText = p.disconnected ? 'Disconnected' : `${p.points} pts`;
      ctx.fillText(ptsText, 1020, rowY + 35);
    });

    if (resultData.studentOnly && slice[0] && Array.isArray(slice[0].wrongQuestions) && slice[0].wrongQuestions.length > 0) {
      let wy = y + 96;
      ctx.fillStyle = '#09090b';
      ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText('Questions Missed:', 64, wy);
      wy += 26;
      slice[0].wrongQuestions.slice(0, 8).forEach(w => {
        wy += 28;
        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillText(`Q${w.questionNumber}: ${String(w.questionText).slice(0, 75)}`, 64, wy);
        wy += 26;
        ctx.fillStyle = '#52525b';
        ctx.font = '500 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillText(`Chosen: ${String(w.chosen).slice(0, 40)}   |   Correct: ${String(w.correct).slice(0, 40)}`, 64, wy);
        wy += 16;
      });
    }

    ctx.fillStyle = '#71717a';
    ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(`Made by Knight (Eques)   •   Page ${page + 1} of ${totalPages}`, 64, H - 48);

    canvases.push(canvas);
  }

  return canvases;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 400);
}

function exportResultsAsJpeg(resultData) {
  const canvases = renderResultCanvases(resultData);
  const safeName = (resultData.challengeName || 'results').replace(/[^a-z0-9_-]+/gi, '_');
  canvases.forEach((canvas, idx) => {
    canvas.toBlob(blob => {
      if (!blob) return;
      const suffix = canvases.length > 1 ? `_page_${idx + 1}` : '';
      downloadBlob(blob, `${safeName}${suffix}.jpg`);
    }, 'image/jpeg', 0.92);
  });
}

function base64ToUint8Array(base64) {
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

function exportResultsAsPdf(resultData) {
  const canvases = renderResultCanvases(resultData);
  const safeName = (resultData.challengeName || 'results').replace(/[^a-z0-9_-]+/gi, '_');
  const encoder = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const offsets = [0];

  function pushStr(str) {
    const bytes = encoder.encode(str);
    chunks.push(bytes);
    offset += bytes.length;
  }

  function pushBytes(bytes) {
    chunks.push(bytes);
    offset += bytes.length;
  }

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const pageCount = canvases.length;
  const pageIds = [];
  for (let i = 0; i < pageCount; i++) pageIds.push(3 + i * 3);

  offsets[1] = offset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = offset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj\n`);

  canvases.forEach((canvas, i) => {
    const pageId = 3 + i * 3;
    const contId = 4 + i * 3;
    const imgId = 5 + i * 3;

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const jpegBytes = base64ToUint8Array(dataUrl.split(',')[1]);
    const streamCmd = `q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n`;

    offsets[pageId] = offset;
    pushStr(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contId} 0 R >>\nendobj\n`);

    offsets[contId] = offset;
    pushStr(`${contId} 0 obj\n<< /Length ${streamCmd.length} >>\nstream\n${streamCmd}endstream\nendobj\n`);

    offsets[imgId] = offset;
    pushStr(`${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
    pushBytes(jpegBytes);
    pushStr('\nendstream\nendobj\n');
  });

  const xrefOffset = offset;
  const totalObjs = 2 + pageCount * 3;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= totalObjs; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  const pdfBlob = new Blob(chunks, { type: 'application/pdf' });
  downloadBlob(pdfBlob, `${safeName}.pdf`);
}