export type ImagePasteEvent = Pick<
  ClipboardEvent,
  'clipboardData' | 'defaultPrevented' | 'preventDefault'
>;

export function handleImagePaste(
  event: ImagePasteEvent,
  onImages: (images: File[]) => void,
): boolean {
  const clipboard = event.clipboardData;
  if (event.defaultPrevented || !clipboard) return false;

  const images = Array.from(clipboard.items)
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  const files = images.length
    ? images
    : Array.from(clipboard.files).filter((file) => file.type.startsWith('image/'));

  if (!files.length) return false;
  event.preventDefault();
  onImages(files);
  return true;
}
