import { execFile } from 'node:child_process';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { VIDEO_RESULT_MAX_BYTES } from '../../contracts/src/video-tools';
import { BillingError } from '../../billing/src/calendar';
import { inspectImage } from './images';

const run = promisify(execFile);

async function decodeVideo(
  video: Buffer,
  output: string[],
  timeout: number,
  inputOptions: string[] = [],
) {
  const directory = await mkdtemp(join(tmpdir(), 'hotel-video-'));
  const input = join(directory, 'input.mp4');
  try {
    await writeFile(input, video, { mode: 0o600 });
    return await run(
      process.env.FFMPEG_PATH || 'ffmpeg',
      [
        '-hide_banner',
        '-nostdin',
        '-loglevel',
        'error',
        '-max_alloc',
        '134217728',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        'mov',
        '-enable_drefs',
        '0',
        '-threads',
        '1',
        '-filter_threads',
        '1',
        ...inputOptions,
        '-i',
        input,
        ...output,
      ],
      { encoding: 'buffer', timeout, maxBuffer: 1024 * 1024, windowsHide: true },
    );
  } finally {
    await rm(input, { force: true });
    await rmdir(directory);
  }
}

export async function extractVideoCover(video: Buffer) {
  const { stdout } = await decodeVideo(
    video,
    [
      '-map',
      '0:V:0',
      '-frames:v',
      '1',
      '-vf',
      'scale=480:360:force_original_aspect_ratio=decrease',
      '-threads',
      '1',
      '-c:v',
      'png',
      '-f',
      'image2pipe',
      'pipe:1',
    ],
    15_000,
  );
  return (await inspectImage(stdout)).thumbnail;
}

function invalid(): never {
  throw new BillingError(502, '模型输出不是有效的 MP4 视频');
}

function readBoxes(bytes: Buffer, start = 0, end = bytes.length) {
  const boxes: { type: string; data: number; end: number }[] = [];
  for (let offset = start; offset < end;) {
    if (end - offset < 8 || boxes.length >= 8192) invalid();
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    let size = bytes.readUInt32BE(offset);
    let header = 8;
    if (size === 1) {
      if (end - offset < 16) invalid();
      const extended = bytes.readBigUInt64BE(offset + 8);
      if (extended > BigInt(end - offset)) invalid();
      size = Number(extended);
      header = 16;
    } else if (size === 0) size = end - offset;
    if (size < header || size > end - offset) invalid();
    boxes.push({ type, data: offset + header, end: offset + size });
    offset += size;
  }
  return boxes;
}

function inspectVideo(bytes: Buffer) {
  if (bytes.length > VIDEO_RESULT_MAX_BYTES)
    throw new BillingError(502, '成片超过视频存储大小限制');
  const boxes = readBoxes(bytes);
  const fileType = boxes[0];
  const movie = boxes.find((box) => box.type === 'moov');
  if (
    fileType?.type !== 'ftyp' ||
    fileType.end - fileType.data < 8 ||
    bytes.toString('ascii', fileType.data, fileType.data + 4) === 'qt  ' ||
    !movie ||
    !boxes.some((box) => box.type === 'mdat' && box.end > box.data)
  )
    invalid();
  const tracks = readBoxes(bytes, movie.data, movie.end).filter((box) => box.type === 'trak');
  for (const track of tracks) {
    const children = readBoxes(bytes, track.data, track.end);
    const media = children.find((box) => box.type === 'mdia');
    const header = children.find((box) => box.type === 'tkhd');
    if (!media || !header || header.end - header.data < 84) continue;
    const handler = readBoxes(bytes, media.data, media.end).find((box) => box.type === 'hdlr');
    if (
      !handler ||
      handler.end - handler.data < 12 ||
      bytes.toString('ascii', handler.data + 8, handler.data + 12) !== 'vide'
    )
      continue;
    const width = bytes.readUInt32BE(header.end - 8) >>> 16;
    const height = bytes.readUInt32BE(header.end - 4) >>> 16;
    if (width >= 1 && height >= 1 && width <= 8192 && height <= 8192 && width * height <= 16777216)
      return { width, height };
  }
  return invalid();
}

export async function validateVideo(bytes: Buffer) {
  const dimensions = inspectVideo(bytes);
  const { stderr } = await decodeVideo(
    bytes,
    [
      '-xerror',
      '-abort_on',
      'empty_output_stream',
      '-map',
      '0:V:0',
      '-map',
      '0:a:0?',
      '-fps_mode',
      'passthrough',
      '-threads',
      '1',
      '-f',
      'null',
      '-',
    ],
    60_000,
    ['-err_detect', 'explode'],
  ).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && typeof error.code === 'number') invalid();
    throw error;
  });
  // 部分版本会输出解码错误但仍返回 0。
  if (stderr.length) invalid();
  return dimensions;
}
