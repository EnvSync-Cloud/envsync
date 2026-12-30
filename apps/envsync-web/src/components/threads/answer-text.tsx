import { Fragment } from "react";

const PIECES = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/;

/** `code` and **bold**. Everything else, such as a link or a tag, stays the text it is. */
const Inline = ({ text }: { text: string }) =>
  text.split(PIECES).map((piece, index) => {
    if (index % 2 === 0) return <Fragment key={index}>{piece}</Fragment>;
    return piece.startsWith("`") ? <code key={index}>{piece.slice(1, -1)}</code> : <b key={index}>{piece.slice(2, -2)}</b>;
  });

/** What a model wrote, as plain text with a little of its formatting. It can't add markup to the page. */
export function AnswerText({ text }: { text: string }) {
  return text.split(/^```.*$/m).map((part, index) => {
    if (index % 2) {
      return (
        <pre key={index} className="snippet" tabIndex={0}>
          {part.trim()}
        </pre>
      );
    }
    return part
      .split(/\n{2,}/)
      .filter((one) => one.trim())
      .map((one, line) => (
        <p key={`${index}-${line}`} style={{ whiteSpace: "pre-wrap" }}>
          <Inline text={one.trim().replace(/^#{1,6} (.+)$/gm, "**$1**")} />
        </p>
      ));
  });
}
