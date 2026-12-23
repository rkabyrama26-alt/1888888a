export async function convertImageFileToAppIcon(file: File, size = 256): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = setTimeout(() => {
        el.onload = null;
        el.onerror = null;
        reject(new Error('decode_timeout'));
      }, 8000);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('decode_failed'));
      };
      el.src = objectUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('no_canvas');
    }

    const minDim = Math.min(img.naturalWidth || size, img.naturalHeight || size);
    const sx = Math.max(0, Math.floor(((img.naturalWidth || size) - minDim) / 2));
    const sy = Math.max(0, Math.floor(((img.naturalHeight || size) - minDim) / 2));

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);

    return canvas.toDataURL('image/png');
  } catch {
    if (file.size > 6 * 1024 * 1024) {
      throw new Error('تعذر معالجة الصورة محلياً بسبب حجمها أو صيغتها. يرجى المحاولة مرة أخرى.');
    }
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('تعذر قراءة الصورة.'));
      reader.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
      reader.readAsDataURL(file);
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
