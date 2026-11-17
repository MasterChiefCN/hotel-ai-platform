import type { AgentConfig } from '../../contracts/src/agent';
import { enabledAgentTools } from './config';

export function otaLayoutOnly(message: string) {
  return (
    /详情|长图|排版/.test(message) &&
    !/AI生图|ai生图|海报|宣传图|改图|生成.{0,8}(?:图片|照片)|调整.{0,8}图片/.test(message)
  );
}
// Advertise only relevant expensive tool families. Server authorization is checked independently.
export function visibleTools(
  config: AgentConfig,
  input: { message: string; webSearch: boolean; materialIds: string[] },
  hasOta = false,
) {
  const message = input.message;
  return enabledAgentTools(config).filter((name) => {
    if (['web_search', 'read_webpage'].includes(name)) return input.webSearch;
    if (name === 'analyze_ota' || name === 'read_ota')
      return hasOta || /差评|评价|评论|申诉|回复|异常|报备|备案|详情|长图|排版/.test(message);
    if (name === 'render_ota') return /长图|排版/.test(message);
    if (name === 'understand_material')
      return !!input.materialIds.length && /识别|识图|分析/.test(message);
    if (name === 'save_experience') return /保存|记住|存为|存成/.test(message);
    if (name === 'delete_experience') return /删除|移除|忘记/.test(message);
    if (name === 'update_profile' || name === 'update_preferences')
      return /记住|以后|长期|保存|修改|更新|改为|改成|删除|清空|替换|偏好|资料/.test(message);
    if (
      ['generate_image', 'revise_image', 'propose_action'].includes(name) &&
      otaLayoutOnly(message)
    )
      return false;
    return true;
  });
}
