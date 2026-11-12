// These only recognize direct user requests. Model/tool/history text cannot approve an action.
export function declinesImage(message: string) {
  const explicit =
    /(图片|配图|原图).{0,8}(保持原样|保持不变|不变|不改|不动|不用改|不要改)|不(?:要|用|需要|生成|制作|画|做).{0,5}(图片|配图|生图|海报)/.test(
      message,
    );
  const onlyCopy = /(?:只|仅)(?:要|需|需要|改|修改|调整|生成|写).{0,5}(?:文案|文字|文本)/.test(
    message,
  );
  return explicit || (onlyCopy && !/(配图|海报|宣传图|图片|封面|插画|图像|照片)/.test(message));
}
export function requestsImage(message: string, selectedImage = false) {
  if (declinesImage(message)) return false;
  if (
    /要不要|是否|(?:先|仅|只)(?:建议|推荐|规划|分析)|(?:提出|给我|给出).{0,5}(?:建议|方案)|(?:图片|海报|配图).{0,8}(?:怎么样|好看吗|合适吗)/.test(
      message,
    )
  )
    return false;
  return (
    /(?:生成|制作|设计|画|做|来|出|配).{0,24}(?:配图|海报|宣传图|图片|封面|插画|图像|照片|横版|竖版|一张图|张图|个图|图文)|(?:generate|create|make|draw).{0,24}(?:image|poster|picture)/i.test(
      message,
    ) ||
    /^(?:配图|海报|宣传图|图片|封面|插画|生图|图像|照片)(?:[，,:：\s]|$)/.test(message) ||
    (selectedImage && /(改|调整|换|移除|去掉|添加|加上|放大|缩小)/.test(message))
  );
}
export function approvalReply(message: string): 'approve' | 'reject' | null {
  if (
    /^(?:可以|好|好的|同意|批准|生成吧|开始吧|按这个生成|按你说的做|就这样)[。！!\s]*$/.test(
      message.trim(),
    )
  )
    return 'approve';
  if (/^(?:暂不需要|不用了|先不用|不需要图片|不要配图|跳过)[。！!\s]*$/.test(message.trim()))
    return 'reject';
  return null;
}
