import { glob } from 'node:fs/promises';
import { basename, dirname } from 'node:path';

export async function migrationFolders() {
  const folders: string[] = [];
  // 只加载实际 SQL，忽略本地尚未写入迁移文件的空目录。
  for await (const file of glob('prisma/migrations/*/migration.sql')) {
    const folder = basename(dirname(file));
    if (/^\d/.test(folder)) folders.push(folder);
  }
  return folders.sort();
}
