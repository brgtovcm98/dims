/** Public surface of the card generation module (B 4절, D 1절, I 3절). */
export {
  computeCards,
  extractSortText,
  type CardGenNote,
  type CardGenNoteVersion,
  type ComputedCard
} from './compute.js';
export { diffCards, type CardDiff, type ExistingCardState } from './diff.js';
export {
  clozeOrdinals,
  decodeHtmlEntities,
  hasFieldValue,
  hasValidMediaReference,
  plainText
} from './text.js';
