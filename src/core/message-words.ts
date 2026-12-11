// The code filters that read a message without the model (acknowledgement.ts, greeting.ts)
// match by words, not by phrases: a message passes only when every word is in the filter's
// vocabulary, so one word of content ("boiler", "Thursday") sends it to the model. This is the
// one tokeniser they share, so both read "Hi!!" and "hi" the same way. Pure: no IO.

const EMOJI = /\p{Extended_Pictographic}/gu;
const APOSTROPHES = /['’]/g;
const NOT_A_WORD = /[^\p{L}\p{N}]+/gu;
/** A subject that only marks a reply ("Re: Your repair") says nothing new. */
const REPLY_SUBJECT = /^\s*(?:re|fwd?)\s*:/i;

/** Lower-case words with punctuation, apostrophes and emoji dropped: "That's it 👍" → thats, it. */
export function wordsOf(text: string): string[] {
  const plain = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(EMOJI, " ")
    .replace(APOSTROPHES, "")
    .replace(NOT_A_WORD, " ");
  return plain.split(" ").filter((word) => word !== "");
}

export function isReplySubject(subject: string): boolean {
  return REPLY_SUBJECT.test(subject);
}
