// A source quote proves provenance, not authorization. Require an affirmative current-user command.
export function memoryCommand(message: string, sourceQuote: string, action: 'save' | 'delete') {
  if (
    !message.includes(sourceQuote) ||
    /假设|假如|如果|案例|举例|不要|不需要|无需|不用|不想|别保存|别记住|别删|什么意思|什么含义|是否|要不要/.test(
      message,
    )
  )
    return false;
  const verbs = action === 'save' ? '(?:保存|记住|存为|存成)' : '(?:删除|移除|忘记)';
  const command = new RegExp(
    '(?:^|[，,。；;！!]\\s*)(?:请|帮我|麻烦)?(?:(?:把|将)[^，。！？]{1,120})?' + verbs,
  );
  return command.test(message) && command.test(sourceQuote);
}
