// Only handle bytes explicitly selected by the person. Rasterizing strips filenames and metadata.
export async function preparePhoto(file) {
  if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error('请选择 PNG、JPEG 或 WebP 图片。');
  if (!file.size || file.size > 12 * 1024 * 1024) throw Error('请选择 12 MiB 以内的图片。');
  let frame;
  try {
    frame = await createImageBitmap(file);
    const longest = Math.max(frame.width, frame.height);
    if (!longest || frame.width * frame.height > 42_000_000) throw Error('图片像素过多，请先裁剪。');
    const canvas = document.createElement('canvas');
    for (let side = Math.min(960, longest); side >= 1; side = Math.floor(side * 0.75)) {
      canvas.width = Math.max(1, Math.round(frame.width * side / longest));
      canvas.height = Math.max(1, Math.round(frame.height * side / longest));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw Error('图片无法读取。');
      if (blob.size <= 512 * 1024) {
        const url = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(Error('图片无法读取。'));
          reader.readAsDataURL(blob);
        });
        return { url, data: url.slice(url.indexOf(',') + 1) };
      }
    }
    throw Error('图片无法缩小到发送上限。');
  } finally { frame?.close(); }
}
