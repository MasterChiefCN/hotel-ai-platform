export interface VisualDisclaimerPart {
  text: string;
  bold?: true;
}

// The record separator distinguishes formatted content from existing plain text.
const formattedPrefix = '\u001e';

export function visualDisclaimerParts(value: string): VisualDisclaimerPart[] {
  if (value.startsWith(formattedPrefix)) {
    try {
      const parts: unknown = JSON.parse(value.slice(formattedPrefix.length));
      if (
        Array.isArray(parts) &&
        parts.length > 0 &&
        parts.every(
          (part: unknown): part is VisualDisclaimerPart =>
            typeof part === 'object' &&
            part !== null &&
            'text' in part &&
            typeof part.text === 'string' &&
            (!('bold' in part) || part.bold === true),
        )
      ) {
        return parts;
      }
    } catch {
      // A value written as plain text may start with the same character.
    }
  }
  return value ? [{ text: value }] : [];
}

export function serializeVisualDisclaimer(parts: VisualDisclaimerPart[]): string {
  const text = parts.map((part) => part.text).join('');
  if (!text.trim()) return text;
  return parts.some((part) => part.bold) || text.startsWith(formattedPrefix)
    ? formattedPrefix + JSON.stringify(parts)
    : text;
}
