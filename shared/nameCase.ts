/**
 * Title case for people's names, used by the screens (when you leave a name box) and by the server (before saving,
 * so CSV imports, public forms and webhooks follow the same rule).
 *
 *  - Typed all small or all capitals ("sahil sagvekar", "SAHIL SAGVEKAR") -> "Sahil Sagvekar".
 *  - Typed with its own capitals ("Ronald McDonald", "AK Sharma", "Ravi III") -> kept: only all-small words get a
 *    capital, and shouted words of three letters or more are calmed down ("Sahil SAGVEKAR" -> "Sahil Sagvekar").
 *  - A letter after a space, hyphen, apostrophe, dot, bracket or slash starts a new part ("d'souza" -> "D'Souza").
 *  - Extra spaces are removed. Anything that looks like an email address is left alone.
 *  - Scripts without capitals (such as Devanagari) are not changed.
 */
const ROMAN = /^(II|III|IV|VI|VII|VIII)$/;
const SEPARATORS = /([-'’.()/])/;

const capitalise = (word: string) =>
  word.split(SEPARATORS).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');

export function toNameCase(input: string): string {
  const text = String(input ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text.includes('@')) return text;
  const oneCase = text === text.toLowerCase() || text === text.toUpperCase();
  return text
    .split(' ')
    .map((word) => {
      if (oneCase) return capitalise(word.toLowerCase());
      if (word === word.toLowerCase()) return capitalise(word);
      const letters = word.replace(/[^\p{L}]/gu, '');
      if (letters.length >= 3 && word === word.toUpperCase() && !ROMAN.test(letters)) return capitalise(word.toLowerCase());
      return word;
    })
    .join(' ');
}
