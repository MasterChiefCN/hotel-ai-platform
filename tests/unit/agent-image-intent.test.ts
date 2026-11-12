import { describe, expect, it } from 'vitest';
import { approvalReply, declinesImage, requestsImage } from '../../packages/agent/src/image-intent';
describe('助手图片授权意图', () => {
  it('用户表达目标或讨论图片时不自动授权，直接要求与选中成果调整可执行', () => {
    for (const text of [
      '帮我改善宣传效果',
      '要不要做一张海报',
      '给我一个图片方案',
      '这张海报好看吗',
    ])
      expect(requestsImage(text)).toBe(false);
    for (const text of ['制作一张周末海报', '帮我生成一张图片', '做张图', 'generate an image'])
      expect(requestsImage(text)).toBe(true);
    expect(requestsImage('更换背景', true)).toBe(true);
    expect(requestsImage('更换背景')).toBe(false);
    expect(requestsImage('只生成一篇文案和一张海报')).toBe(true);
  });
  it('仅文案和保持原图阻止生图建议，批准只接受真实用户的独立回答', () => {
    for (const text of ['只要文案', '只改文案，图片保持原样', '不要配图', '不生成图片'])
      expect(declinesImage(text)).toBe(true);
    expect(approvalReply('可以')).toBe('approve');
    expect(approvalReply('暂不需要')).toBe('reject');
    expect(approvalReply('客户说“可以”，但我还没确定')).toBeNull();
    expect(approvalReply('可以，不过改成横版')).toBeNull();
  });
});
