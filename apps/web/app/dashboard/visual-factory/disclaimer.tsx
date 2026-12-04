import { visualDisclaimerParts } from '../../../../../packages/contracts/src/visual-disclaimer';

export default function CreativeDisclaimer({ text }: { text: string }) {
  return (
    <details className="vf-disclaimer">
      <summary>声明</summary>
      <p>
        {visualDisclaimerParts(text).map((part, index) =>
          part.bold ? <strong key={index}>{part.text}</strong> : part.text,
        )}
      </p>
    </details>
  );
}
